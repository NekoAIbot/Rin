# Rin Telegram media review

This patch covers privately linked Telegram voice notes and photos only. It does not add calling, continuous live voice, or Telegram image generation. Run from the repository root after installing the existing locked dependencies:

- `node tests/telegram-media-offline.mjs` exercises the webhook, Telegram transport and media-provider routing with synthetic fixtures and no network.
- `python tests/piper-voice-offline.py` exercises explicit audio-format negotiation and produces a decodable silent Opus clip using local `ffmpeg` (libopus) and `ffprobe`.

The webhook retains a written reply if the speech server is unavailable, returns WAV, or Telegram doesn't acknowledge a voice note. If using Rin's checked-in Piper server, the supported voice producer needs the matching server change and local `ffmpeg` with libopus. Clients not explicitly requesting Opus still receive WAV. Do not treat these offline checks as evidence that production has the right provider, billing configuration, or producer; verify separately before any release or live media tests.
