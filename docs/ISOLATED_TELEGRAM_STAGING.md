# Verify Rin's app ↔ Telegram handoff in isolation

Test baseline: `33464379e5cfcdd4aed2c96b02de22f4952b372b`. The offline
webhook and SQL tests passed at this commit. A live staging handoff has not
been run. Do not interpret this as a production setup guide.

## Before any configuration changes

- Use an existing authorized, data-less test backend and separate test bot.
  Do not copy production accounts, chat history, tokens or message queues.
  A preview hostname alone does not isolate either service.
- Check the actual built app's Supabase request host against the approved test
  project. It comes from `VITE_SUPABASE_URL` at build time. Separately check the
  explicit Supabase deployment target and the webhook runtime's backend.
  Stop on any mismatch or unknown target rather than trusting CLI defaults.
- Read the test bot identity with Telegram's `getMe` and match its numeric ID
  and username to the approved test bot. Inspect the existing test webhook
  before any change. If it serves another environment or the identity is
  uncertain, stop. Never run the repository's one-shot Telegram setup here:
  it changes metadata and can drop pending updates. Do not expose that setup
  function on staging.
- With staging authorization, apply the review migration and deploy only the
  needed webhook to the test project. Use test-only secret configuration,
  then verify with `getWebhookInfo` that the test bot points to the exact
  test-project webhook path. Treat a mismatched URL or webhook error as a
  failed prerequisite. Keep secrets, link codes and Telegram user IDs out of
  commits, screenshots and receipts.

## Repeat on Android or web

1. With a synthetic account, open a new app chat and send a unique test phrase.
   Record the test thread's identifier privately, or use the app chat URL.
2. In Connected Accounts, create a fresh link code and use it only in a
   private conversation with the approved test bot. In the original app
   chat, tap **Continue this chat in Telegram**; verify this sends no message.
3. In the private test bot, send a follow-up referring to the unique phrase
   without repeating it. Verify the response uses the earlier context.
4. Reload the app and choose **Continue from Telegram**. The same thread must
   show the original message, Telegram follow-up and reply. Confirm a second
   unrelated app chat was not modified. Reconnect using a fresh code and
   confirm it still opens the same selected thread.
5. Record test date/time, commit, test-only app URL and bot username, each
   outcome as pass/fail/not run, and any cleanup or unresolved issue. Remove
   synthetic test content per the test environment's retention rules.

Passing this confirms explicit text handoff for the tested environment, not
continuous sync, live voice, phone calls, callback, or production readiness.
