# Rin browser live voice pilot (off by default)

This branch adds real two-way browser audio wiring using LiveKit, a signed-in
owner-only token endpoint, and a separate Python agent. It does not change
voice notes, dictation, price plans, the published web host, or Telegram. Nothing
is provisioned by this branch. The pilot has no access to Chat history, memory
writes, tools, or phone/SIP. Do not describe these as implemented.

## Before a permitted isolated trial

1. Choose a separate, operator-approved LiveKit server and Groq account. Review
   current quota, retention, and billing first, and do not enable paid usage for
   this trial. A self-hosted LiveKit server needs compute and public secure RTC
   reachability. Local Piper needs a model and machine; this code does not promise
   free, permanent hosting or that a free Groq quota is available.
2. Provision the worker with Python 3.12 and install `voice-worker/requirements.txt`.
   Install Piper with a local 22,050 Hz single-channel signed 16-bit PCM voice
   and its matching .onnx.json. Set `RIN_PIPER_VOICE_PATH` to its local .onnx path.
   Export worker-only `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`,
   `GROQ_API_KEY`, and `RIN_GROQ_VOICE_MODEL` (an operator-verified Groq chat model).
   Start `python voice-worker/agent.py start` only with explicit
   `RIN_LIVE_VOICE_WORKER_ENABLED=true`. The worker uses a named dispatch,
   Whisper via Groq, local Silero VAD for interruption, and local Piper.
   SDK recording is explicitly disabled. Groq still receives audio/text for
   processing under its own terms. Do not use a real conversation for the trial.
3. Configure only the isolated Supabase project’s `live-voice-token` function:
   `RIN_LIVEKIT_URL` (root wss:// origin), `RIN_LIVEKIT_API_KEY`,
   `RIN_LIVEKIT_API_SECRET`, `RIN_LIVE_VOICE_WEB_ORIGIN` (exact HTTPS origin),
   `RIN_LIVE_VOICE_USER_IDS` (comma-separated test-account UUID allowlist),
   and `RIN_LIVE_VOICE_ENABLED=true`. Keep all secrets server-side.
   `verify_jwt=false` delegates to explicit Supabase Auth verification:
   the function never issues a credential without a verified user and allowlist match.
   Tokens expire in 90 seconds for initial admission and are scoped to one new
   random room, microphone-only publication, no data publication, and the named agent.
4. Build the same test site's frontend with `VITE_RIN_LIVE_VOICE_PILOT=true`.
   Start is a separate Home action, never opens microphone while searching for
   an agent, and never starts on page load. End, leaving Home, hiding the app,
   worker departure, or network reconnect tears down the pilot. The user has to
   explicitly restart. There is no microphone auto-resume. Make sure no clouds'
   recording/egress or hosted inference features are separately enabled.
5. Use a synthetic phrase to test actual hearing and reply playback, then speak
   over a reply and verify audio stops in response. End and check the browser’s
   mic indicator turns off. Repeat by hiding the app and switching networks.
   Check the server-side cap and inspect usage before expanding access. If audio
   unlock is required, use the Enable sound button. This is not a device/latency
   promise and not the same as Telegram notes or a SIP phone call.

## Checks that can run offline

- Node 24: `node --test tests/live-voice-offline.mjs`
- Worker SDK installed locally: `python voice-worker/test_agent.py`
- Frontend dependency resolution and build: `npm ci --ignore-scripts`, then
  `npx tsc -p tsconfig.app.json --noEmit` and `npm run build`.
- Offline tests cover auth/opt-in/room isolation, cancellation and connection
  lifecycle with simulated tracks, and PCM handling through the real TTS SDK
  using a synthetic local executable. Only the coordinated staged trial can
  prove actual calls, recognition, audio output, and conversational interruption.

Primary references: [custom LiveKit tokens](https://docs.livekit.io/frontends/build/authentication/custom/),
[agent states](https://docs.livekit.io/frontends/build/agent-state/),
[turn options and VAD](https://docs.livekit.io/reference/agents/turn-handling-options/),
[Groq STT](https://docs.livekit.io/agents/models/stt/groq/).
