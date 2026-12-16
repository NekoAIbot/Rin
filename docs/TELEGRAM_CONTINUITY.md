# Private Telegram conversation handoff

After applying the migration to a **staging** database and deploying the
matching Telegram webhook there, reconnect your own private Telegram chat
with a fresh code from Connected Accounts. Existing links must be reconfirmed;
Rin will not assume older links were verified for this purpose.

- **Continue this chat in Telegram** changes the active thread for the one
  confirmed private chat. It sends no message.
- **Continue from Telegram** opens its active thread in the app. Use it again
  to load later messages. This is an explicit handoff, not live synchronization.
- Telegram groups and unauthenticated callers cannot select private history.
  The DB checks ownership and rejects ambiguous destination links. Calls,
  callback, voice sessions, and the Termux build queue are not in this slice.

Database regression: install `@electric-sql/pglite@0.6.3` in an isolated
test environment and run `node tests/telegram-continuity.mjs` with PGlite
available to Node's module resolution. The fixture does not contact Supabase.
Staging must still verify app → Telegram → app and relinking before any rollout.

The synthetic Telegram transport test runs after `npm ci`:
`node tests/telegram-webhook-offline.mjs`. It executes the actual webhook
against fake Telegram, database and AI adapters. It checks private reconnection,
shared thread reads and writes, duplicate updates, and failure reporting without
network traffic. Separately, the PGlite test executes the real handoff SQL.
Neither test contacts the production services or replaces a staging test.
