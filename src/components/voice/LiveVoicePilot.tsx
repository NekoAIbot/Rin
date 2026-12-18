import { useLayoutEffect, useRef, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { makeLiveVoiceLifecycle, type LiveState } from "@/lib/liveVoiceLifecycle";
import type { LocalAudioTrack, RemoteAudioTrack } from "livekit-client";

const words: Record<LiveState, string> = {
  idle: "Microphone off",
  connecting: "Connecting to Rin. Microphone off.",
  permission: "Waiting for microphone permission…",
  joining: "Joining audio. Microphone on.",
  listening: "Rin is listening. Microphone on.",
  thinking: "Rin is thinking. Microphone on.",
  speaking: "Rin is speaking. You can interrupt. Microphone on.",
  ended: "Call ended. Microphone off.",
  unavailable: "Live voice couldn’t connect. Microphone off.",
};
export default function LiveVoicePilot() {
  const { user } = useAuth();
  const [state, setState] = useState<LiveState>("idle");
  const [needsSound, setNeedsSound] = useState(false);
  const playback = useRef<(() => Promise<void>) | null>(null);
  const lifecycle = useRef<ReturnType<typeof makeLiveVoiceLifecycle> | null>(null);

  useLayoutEffect(() => {
    const uid = user?.id;
    setState("idle");
    if (!uid) return;
    // SDK import/RTC signaling happen only after explicit Start and an issued server token.
    let sdk: typeof import("livekit-client") | undefined;
    const controller = makeLiveVoiceLifecycle({
      eligible: () => document.visibilityState === "visible",
      async issue(signal) {
        const { data, error } = await supabase.functions.invoke("live-voice-token", {
          method: "POST", headers: { "x-rin-live-voice": "start" }, signal, timeout: 8000,
        });
        if (error || typeof data?.serverUrl !== "string" || !data.serverUrl.startsWith("wss://")
          || typeof data?.participantToken !== "string" || !data.participantToken) throw new Error("Voice unavailable");
        return { serverUrl: data.serverUrl, participantToken: data.participantToken };
      },
      async room() {
        sdk = await import("livekit-client");
        const { Room, RoomEvent, Track, ParticipantKind } = sdk;
        const room = new Room();
        const attached = new Map<RemoteAudioTrack, HTMLAudioElement>();
        const agents = () => [...room.remoteParticipants.values()].filter(p => p.kind === ParticipantKind.AGENT);
        let localTrack: LocalAudioTrack | undefined;
        let closed = false;
        room.on(RoomEvent.TrackPublished, (pub, participant) => {
          if (!closed && participant.kind === ParticipantKind.AGENT && pub.kind === Track.Kind.Audio)
            pub.setSubscribed(true);
        });
        room.on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
          if (closed || participant.kind !== ParticipantKind.AGENT || track.kind !== Track.Kind.Audio) return;
          const audio = document.createElement("audio");
          audio.autoplay = true; audio.hidden = true;
          (track as RemoteAudioTrack).attach(audio);
          attached.set(track as RemoteAudioTrack, audio);
          document.body.append(audio);
        });
        room.on(RoomEvent.TrackUnsubscribed, (track) => {
          const audio = attached.get(track as RemoteAudioTrack);
          if (audio) { track.detach(audio); audio.remove(); attached.delete(track as RemoteAudioTrack); }
        });
        room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
          if (!closed) setNeedsSound(!room.canPlaybackAudio);
        });
        return {
          async connect(url, token) {
            await room.connect(url, token, { autoSubscribe: false });
            // End may have won while connect was pending; disconnect again after the asynchronous join.
            if (closed) { await room.disconnect(); return; }
            playback.current = () => room.startAudio();
            setNeedsSound(!room.canPlaybackAudio);
            for (const agent of agents())
              for (const pub of agent.audioTrackPublications.values()) pub.setSubscribed(true);
          },
          ready(callback) {
            const report = () => {
              const candidates = agents();
              callback(candidates.length === 1 ? candidates[0].attributes["lk.agent.state"] : undefined);
            };
            room.on(RoomEvent.ParticipantConnected, report);
            room.on(RoomEvent.ParticipantAttributesChanged, report);
            report();
            return () => { room.off(RoomEvent.ParticipantConnected, report); room.off(RoomEvent.ParticipantAttributesChanged, report); };
          },
          onEnd(callback) {
            const disconnected = (participant: { kind: typeof ParticipantKind.AGENT | number }) => {
              if (participant.kind === ParticipantKind.AGENT) callback();
            };
            room.on(RoomEvent.Disconnected, callback);
            room.on(RoomEvent.Reconnecting, callback);
            room.on(RoomEvent.ParticipantDisconnected, disconnected);
            return () => { room.off(RoomEvent.Disconnected, callback); room.off(RoomEvent.Reconnecting, callback);
              room.off(RoomEvent.ParticipantDisconnected, disconnected); };
          },
          async publish(mic) {
            localTrack = (mic as typeof mic & { track: LocalAudioTrack }).track;
            if (closed) throw new Error("Call ended");
            await room.localParticipant.publishTrack(localTrack, { source: Track.Source.Microphone });
          },
          disconnect() {
            if (!closed) {
              closed = true;
              localTrack?.stop();
              playback.current = null;
              setNeedsSound(false);
              for (const [track, audio] of attached) { track.detach(audio); audio.remove(); }
              attached.clear();
            }
            void room.disconnect().catch(() => {});
          },
        };
      },
      async microphone() {
        if (!sdk) throw new Error("Room not ready");
        const track = await sdk.createLocalAudioTrack({ echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 });
        return { track, stop: () => track.stop(),
          onEnd: (callback: () => void) => track.mediaStreamTrack.addEventListener("ended", callback, { once: true }) };
      },
      show: setState,
    });
    lifecycle.current = controller;
    const end = () => controller.end();
    const hidden = () => { if (document.visibilityState !== "visible") end(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", end);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", end);
      lifecycle.current = null;
      controller.dispose();
    };
  }, [user?.id]);

  const busy = !["idle", "ended", "unavailable"].includes(state);
  return (
    <section aria-label="Live voice pilot" className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
      <Button type="button" size="sm" variant="outline" disabled={!user}
        onClick={() => busy ? lifecycle.current?.end() : void lifecycle.current?.start()}>
        {busy ? "End live voice" : "Start live voice"}
      </Button>
      {busy && needsSound && <Button type="button" size="sm" onClick={() => void playback.current?.().catch(() => {})}>Enable sound</Button>}
      <span role="status" className="text-sm">{words[state]}</span>
      <p className="basis-full text-xs text-muted-foreground">Pilot: this call is separate from Chat history. Starting sends call audio to Rin’s voice server and transcription provider. Grant microphone access only if you want to start.</p>
    </section>
  );
}
