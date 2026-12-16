# Build arm: phone-offline acceptance tests

This is a later test specification, not a working bridge. Finish the isolated
app ↔ Telegram handoff first, then test app voice separately. The ordinary
companion conversation must remain available when Termux is not running.
The phone is a worker for authorized build jobs, not the host of chat.

## Disposable test

Use an isolated backend, fake Telegram transport and fake phone worker. The
only job writes a fixed synthetic file in a disposable directory. Use no
production credentials, real repositories, payment or external side effects.
Use a controlled clock. Record each durable transition by job ID and don't
confuse stopping speech, pausing a worker and cancelling a job.

| Case | Expected behavior |
| --- | --- |
| Phone is absent when a job arrives | One durable job receipt. Companion can answer an unrelated message without waiting for the worker. Reply says queued, not working or finished. |
| Same inbound update arrives twice | Same job and receipt; no second execution. Different authorized events remain distinct. |
| Worker disconnects after claiming, before the action | Claim expires; recovery can take the same job with a new lease. A late result from the old lease cannot advance it. |
| Worker stops after the action, before saving the result | Recovery checks for the exact expected artifact. When completion is uncertain, stop for reconciliation rather than repeat or report success. |
| Worker needs input | Persist a separate needs-input state and a clear question; no local stdin dependency, no repeated work while waiting. |
| Storing a result fails | Do not mark the job done or tell the user it succeeded. Preserve recoverable state. |
| Job result persists but report delivery fails | Keep saved result. Retry a known failed report without rerunning work. On uncertain delivery, reconcile before sending again; do not claim universal exactly-once delivery. |
| A caller tries to read another user's job | No data or state change; ordinary authorized chat still works. |

For each case record the user-visible status, number of logical jobs and
actions, final artifact hash when applicable, and which report was actually
delivered. Test Android screen-off/reconnect only after the fake passes, using
an authorized private test surface.

## Before evaluating a real CLI adapter

The interactive [Rin CLI checkpoint](https://github.com/NekoAIbot/Rin_CLI/blob/26d0acaed0360d8d59b1471501e6684ee0f6f40d/src/session.js)
and [interactive runner](https://github.com/NekoAIbot/Rin_CLI/blob/26d0acaed0360d8d59b1471501e6684ee0f6f40d/src/cli.js)
are not a worker protocol. Require a noninteractive typed result, atomic
checkpoint persistence with failure propagated, and reconciliation of
interrupted actions. Transport acknowledgment alone is not proof that an
action ran, persisted or reached the user.
