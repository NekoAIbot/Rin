export type LiveState = "idle" | "connecting" | "permission" | "joining" | "listening" | "thinking" | "speaking" | "ended" | "unavailable";
type Mic = { stop: () => void; onEnd: (callback: () => void) => void };
type Room = {
  connect: (url: string, token: string) => Promise<void>;
  ready: (callback: (agentState?: string) => void) => () => void;
  onEnd: (callback: () => void) => () => void;
  publish: (mic: Mic) => Promise<void>;
  disconnect: () => void;
};
type VoicePorts = {
  eligible: () => boolean;
  issue: (signal: AbortSignal) => Promise<{serverUrl: string; participantToken: string}>;
  room: () => Promise<Room>;
  microphone: () => Promise<Mic>;
  show: (state: LiveState) => void;
};
type Call = {
  controller: AbortController; room?: Room; mic?: Mic; off?: () => void; offReady?: () => void;
  limit?: ReturnType<typeof setTimeout>; opening?: boolean; live?: boolean; agentState?: string;
};
const usableState = (state?: string) => state === "listening" || state === "thinking" || state === "speaking";
export function makeLiveVoiceLifecycle(ports: VoicePorts) {
  let active: Call | undefined;
  let disposed = false;
  const valid = (call: Call) => !disposed && active === call && ports.eligible();

  function end(state: LiveState = "ended") {
    const call = active;
    active = undefined;
    if (!call) return;
    clearTimeout(call.limit);
    call.controller.abort();
    call.off?.();
    call.offReady?.();
    call.mic?.stop();
    call.room?.disconnect();
    if (!disposed) ports.show(state);
  }

  async function openMic(call: Call) {
    if (call.opening || !valid(call) || !call.room) return;
    call.opening = true;
    ports.show("permission");
    try {
      const mic = await ports.microphone();
      if (!valid(call)) { mic.stop(); if (active === call) end(); return; }
      call.mic = mic;
      mic.onEnd(() => { if (active === call) end("ended"); });
      ports.show("joining");
      await call.room.publish(mic);
      if (!valid(call)) { mic.stop(); if (active === call) end(); return; }
      call.live = true;
      clearTimeout(call.limit);
      call.limit = setTimeout(() => { if (active === call) end(); }, 10 * 60_000);
      ports.show(usableState(call.agentState) ? call.agentState as LiveState : "listening");
    } catch {
      if (active === call) end("unavailable");
    }
  }

  async function start() {
    if (disposed || active || !ports.eligible()) return;
    const call: Call = { controller: new AbortController() };
    active = call;
    ports.show("connecting");
    call.limit = setTimeout(() => { if (active === call) end("unavailable"); }, 25_000);
    try {
      const token = await ports.issue(call.controller.signal);
      if (!valid(call)) { if (active === call) end(); return; }
      const room = await ports.room();
      if (!valid(call)) { room.disconnect(); if (active === call) end(); return; }
      call.room = room;
      call.off = room.onEnd(() => { if (active === call) end(); });
      const onAgentState = (state?: string) => {
        if (active !== call) return;
        if (!usableState(state)) {
          if (call.opening) end("unavailable");
          return;
        }
        call.agentState = state;
        if (call.live) ports.show(state as LiveState);
        else void openMic(call);
      };
      // Register only when the local room join completes successfully.
      await room.connect(token.serverUrl, token.participantToken);
      if (!valid(call)) { room.disconnect(); if (active === call) end(); return; }
      call.offReady = room.ready(onAgentState);
    } catch {
      if (active === call) end("unavailable");
    }
  }
  return { start, end, dispose() { disposed = true; end(); } };
}
