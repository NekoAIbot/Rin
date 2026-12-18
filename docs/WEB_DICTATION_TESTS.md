# Rin browser dictation

This branch repairs push-to-dictate on the existing Home, Chat and Workspace
surfaces. It does not implement two-way live voice chat, interruption handling,
or phone calls. Telegram voice notes are a separate pathway.

- The Home microphone opens Chat with an explicit, single capture request.
  Chat shows permission waiting, actual listening, finishing, and transcribing
  separately. A canceled or hidden request never sends a new upload.
- Finish stops the local tracks before transcription. Successful text is
  appended to the current editable draft, preserving any text edited while the
  request ran. Only the usual Send action submits a message.
- Cancelling active or pending capture releases all owned tracks, including late
  permission results. Leaving Chat, hiding its pane or browser tab, changing
  the selected thread or signed-in account, and unmounting invalidate old
  callbacks. If an upload has already begun, the client aborts its request and
  ignores any later result; it cannot recall bytes already received upstream.
- Review-branch Edge imports use the shared modules in the parent directory.
  The authenticated input accepts recognized audio containers and supplies
  canonical MIME types. Browser audio-only AAC in MP4 is labelled M4A; see
  [Gemini’s audio format list](https://ai.google.dev/gemini-api/docs/audio#supported-formats).
  Real provider support on a particular handset still needs live verification.

From the repo root, with the app's dependencies installed and jsdom available:

```sh
# Optional RIN_TEST_DOM_MODULE points to an existing local jsdom installation.
node tests/web-dictation-offline.mjs
node tests/transcribe-offline.mjs
npx tsc -p tsconfig.app.json --noEmit
npm run build
```

The tests use synthetic tracks and clips and replace the model, auth and
storage calls. They do not use the production backend, microphone, credentials,
or credits. For the actual browser check after an authorized release: in an
approved test account, open Chat via Home's microphone, speak one synthetic
sentence, Finish, and verify that the editable draft appears without sending.
Repeat with Cancel before permission resolves and with the Workspace pane
hidden; neither may upload audio. Repeat with the desired phone/browser.
