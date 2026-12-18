import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

export type DictationPhase = "idle" | "starting" | "recording" | "finishing" | "transcribing";

interface DictationOptions {
  enabled: boolean;
  scope: string;
  onResult: (transcript: string) => void;
}

type Session = {
  scope: string;
  abort: AbortController;
  phase: Exclude<DictationPhase, "idle">;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  removeTrackListeners?: () => void;
  timer?: ReturnType<typeof setTimeout>;
  chunks: Blob[];
  bytes: number;
};

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MAX_RECORDING_MS = 120_000;
const MAX_PROVIDER_WAIT_MS = 45_000;
const CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/ogg;codecs=opus"];

function stopTracks(stream?: MediaStream) {
  stream?.getTracks().forEach((track) => {
    try { track.stop(); } catch { /* release the other tracks too */ }
  });
}

function recordingFormat(mime: string): { mime: string; ext: string } | null {
  switch (mime.split(";")[0].trim().toLowerCase()) {
    case "audio/webm": return { mime: "audio/webm", ext: "webm" };
    case "audio/ogg": return { mime: "audio/ogg", ext: "ogg" };
    case "audio/mp4":
    case "audio/m4a":
    case "audio/x-m4a": return { mime: "audio/m4a", ext: "m4a" };
    case "audio/wav": return { mime: "audio/wav", ext: "wav" };
    case "audio/mpeg":
    case "audio/mp3": return { mime: "audio/mpeg", ext: "mp3" };
    default: return null;
  }
}

/** Single-owner push-to-dictate, not a live call. Only Finish can release a clip for upload. */
export function useSpeechRecognition({ enabled, scope, onResult }: DictationOptions) {
  const session = useRef<Session | null>(null);
  const view = useRef({ enabled: false, scope, onResult });
  const [phase, setPhase] = useState<DictationPhase>("idle");

  const allowed = useCallback(() => view.current.enabled && document.visibilityState === "visible", []);
  const isCurrent = useCallback((s: Session) =>
    session.current === s && s.scope === view.current.scope && allowed() && !s.abort.signal.aborted,
  [allowed]);

  const release = useCallback((s: Session) => {
    clearTimeout(s.timer);
    s.removeTrackListeners?.();
    const recorder = s.recorder;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      try { if (recorder.state !== "inactive") recorder.stop(); } catch { /* still release the tracks */ }
    }
    stopTracks(s.stream);
    s.stream = undefined;
    s.recorder = undefined;
    s.chunks = [];
  }, []);

  const dispose = useCallback((update: boolean) => {
    const s = session.current;
    session.current = null;
    if (s) {
      s.abort.abort();
      release(s);
    }
    if (update) setPhase("idle");
  }, [release]);

  const cancelRecognition = useCallback(() => dispose(true), [dispose]);

  useLayoutEffect(() => {
    view.current.onResult = onResult;
  }, [onResult]);

  useLayoutEffect(() => {
    view.current.enabled = enabled;
    view.current.scope = scope;
    setPhase("idle");
    const onVisibility = () => {
      if (document.visibilityState !== "visible") dispose(true);
    };
    const onPageHide = () => dispose(true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      view.current.enabled = false;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      dispose(false);
    };
  }, [dispose, enabled, scope]);

  const fail = useCallback((s: Session, message: string) => {
    if (session.current !== s) return;
    const shouldShow = isCurrent(s);
    dispose(true);
    if (shouldShow) toast.error(message);
  }, [dispose, isCurrent]);

  const startRecognition = useCallback(async () => {
    if (!allowed() || session.current) return;
    if (typeof navigator.mediaDevices?.getUserMedia !== "function" || typeof window.MediaRecorder !== "function") {
      toast.error("Dictation isn’t supported in this browser.");
      return;
    }

    const s: Session = { scope: view.current.scope, abort: new AbortController(), phase: "starting", chunks: [], bytes: 0 };
    session.current = s;
    setPhase("starting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      if (!isCurrent(s)) { stopTracks(stream); return; }
      s.stream = stream;
      const tracks = stream.getAudioTracks();
      if (!tracks.length || tracks.every((t) => t.readyState === "ended")) {
        fail(s, "The microphone is unavailable.");
        return;
      }
      const onTrackEnd = () => fail(s, "The microphone disconnected. Your draft is unchanged.");
      tracks.forEach((t) => t.addEventListener("ended", onTrackEnd));
      s.removeTrackListeners = () => tracks.forEach((t) => t.removeEventListener("ended", onTrackEnd));

      const mime = CANDIDATES.find((type) => window.MediaRecorder.isTypeSupported?.(type));
      const recorder = mime ? new window.MediaRecorder(stream, { mimeType: mime }) : new window.MediaRecorder(stream);
      s.recorder = recorder;
      recorder.ondataavailable = (event) => {
        if (!isCurrent(s) || !event.data.size) return;
        s.bytes += event.data.size;
        if (s.bytes > MAX_AUDIO_BYTES) {
          fail(s, "That recording was too large. Try a shorter clip.");
          return;
        }
        s.chunks.push(event.data);
      };
      recorder.onerror = () => fail(s, "Recording failed. Your draft is unchanged.");
      recorder.onstop = async () => {
        if (!isCurrent(s)) return;
        if (s.phase !== "finishing") {
          fail(s, "The microphone stopped. Your draft is unchanged.");
          return;
        }
        clearTimeout(s.timer);
        const format = recordingFormat(recorder.mimeType || s.chunks[0]?.type || "");
        const chunks = s.chunks;
        release(s);
        if (!format || !chunks.length) {
          fail(s, format ? "No audio was recorded. Try again." : "This recording format isn’t supported.");
          return;
        }
        const blob = new Blob(chunks, { type: format.mime });
        if (blob.size < 1500) {
          fail(s, "That recording was too short. Try again.");
          return;
        }

        s.phase = "transcribing";
        setPhase("transcribing");
        s.timer = setTimeout(() => fail(s, "Transcription timed out. Your draft is unchanged."), MAX_PROVIDER_WAIT_MS);
        try {
          const form = new FormData();
          form.append("audio", blob, `recording.${format.ext}`);
          if (!isCurrent(s)) return;
          const { data, error } = await supabase.functions.invoke<{ text?: string }>("transcribe", {
            body: form, signal: s.abort.signal,
          });
          if (!isCurrent(s)) return;
          const text = typeof data?.text === "string" ? data.text.trim() : "";
          if (error || !text) {
            fail(s, "Rin couldn’t transcribe that recording. Your draft is unchanged.");
            return;
          }
          dispose(true);
          view.current.onResult(text);
        } catch {
          fail(s, "Rin couldn’t transcribe that recording. Your draft is unchanged.");
        }
      };

      recorder.start(1000);
      s.phase = "recording";
      setPhase("recording");
      s.timer = setTimeout(() => fail(s, "The recording reached two minutes and was discarded."), MAX_RECORDING_MS);
    } catch (error: unknown) {
      const denied = (error as { name?: string } | null)?.name === "NotAllowedError";
      fail(s, denied ? "Microphone permission was denied." : "Rin couldn’t start the microphone.");
    }
  }, [allowed, dispose, fail, isCurrent, release]);

  const toggleRecognition = useCallback(() => {
    const s = session.current;
    if (!s) { void startRecognition(); return; }
    if (!isCurrent(s) || s.phase !== "recording" || !s.recorder || s.recorder.state !== "recording") {
      dispose(true);
      return;
    }
    s.phase = "finishing";
    setPhase("finishing");
    clearTimeout(s.timer);
    try {
      s.timer = setTimeout(() => fail(s, "Recording didn’t finish. Your draft is unchanged."), 2500);
      const recorder = s.recorder;
      s.removeTrackListeners?.();
      s.removeTrackListeners = undefined;
      recorder.stop();
      stopTracks(s.stream);
      s.stream = undefined;
    } catch {
      fail(s, "Recording didn’t finish. Your draft is unchanged.");
    }
  }, [dispose, fail, isCurrent, startRecognition]);

  return { phase, startRecognition, toggleRecognition, cancelRecognition };
}
