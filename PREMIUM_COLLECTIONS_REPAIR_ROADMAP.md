# Premium Collections — Repair Roadmap

This roadmap is retained from the Phase 2 audit and updated for the user-approved Phase 6.1 stabilization work. Code and migration changes are local only; no remote database changes, commit, push, deployment, or push-notification work are authorized by the current task.

## Critical — release gates for live-session/database reliance

No confirmed critical production incident was established in this local audit. These items are critical gates because the underlying runtime state is unverified or the active migration contract is incomplete.

| Work item | Findings | Dependencies | Exit criteria |
|---|---|---|---|
| Reconcile active migrations with every backend-required table/RPC; decide whether review-only phase-2 and push objects are approved, superseded, or unsupported. | DB-01 | Database/migration owner defines intended release contract. | One approved clean-install/upgrade sequence covers required backend dependencies; duplicates are resolved; local files remain distinct from applied remote history. |
| Correct the confirmed session/readiness boundary defect with a readiness epoch, then verify the migration/RPCs and end/report/start races in disposable PostgreSQL. | DB-02, TEST-01 | Local correction is present in `20261207090000_youtube_readiness_session_epoch.sql`; disposable local PostgreSQL/Supabase test environment remains unavailable. | Local mock/model regressions cover stale epochs and serialized operation order; PostgreSQL transactions must still verify compilation, grants, unbound-before-start, exact session matching, atomic bind, end invalidation, pause/resume and provider freshness. |
| Build disposable PostgreSQL integration coverage for active clean install, upgrade, RPC signatures, RLS/grants, null validation, missing `session_paused`, player ownership, sequence ordering, and session/report races. | TEST-01 | Approved local database approach and reconciled migration order. | Clearly labeled real-PostgreSQL tests pass; mocked Node tests remain a separate layer. |

These are prerequisites before further **live-session, playback-readiness, or migration-dependent** feature work. They do not prove or imply remote production state. Any remote review requires separately authorized access; this audit did not perform one.

## High — confirmed defects and operational blockers

| Work item | Findings | Dependencies | Exit criteria |
|---|---|---|---|
| Fix GET `/api/live-room/follow` to resolve the correct store and add no-follow/customer route regression tests. | API-01 | None. | GET returns the expected response without an unbound variable; role and identity behavior remain intact. |
| Serialize local JSON reads and writes by resolved path to address the observed Windows replacement race. | OPS-01 | Repaired locally; exact OS-level `EPERM` cause was not deterministically reproduced. | Same-path regression passed three focused runs and the full backend suite passed 195/195. This is same-process protection only; production persistence must remain Supabase. |
| Correct the health/control-centre inventory to cover actual live-session/readiness dependencies and validate RPC signatures/results, not only names. | API-02, API-03 | Critical migration contract identifies supported objects. | Missing required column/table/function/signature is reported accurately; health contract distinguishes liveness from dependency readiness. |
| Harden public SECURITY DEFINER paths and EXECUTE grants, then verify ownership and effective permissions in disposable PostgreSQL. | SEC-01 | Local migration `20261208110000_harden_security_definer_routines.sql` added; PostgreSQL execution remains pending. | SQL formatter parsing is not grant verification. Validate all routines and roles on a disposable Supabase/PostgreSQL database before relying on the change. |
| Preserve identity-registration retry without weakening server-side admission requirements. | CUST-01 | Existing local flow retains the name and displays retry guidance. | Source review confirms no customer ID is fabricated and no join occurs until server registration succeeds; backend integration remains unverified. |

## Medium — reliability, UX, and scale validation

| Work item | Findings | Dependencies | Exit criteria |
|---|---|---|---|
| Avoid redundant push subscription writes on status refresh; keep rate-limit responses customer-friendly. | PUSH-01 | None. | An unchanged subscription does not create unnecessary writes; request-count and rate-limit tests pass. |
| Keep customer-facing errors normalized and diagnostic detail server-side. | ERR-01 | Current local scan found no raw exception text in the reviewed customer/Owner paths; browser/backend integration remains blocked. | Verify error states against an available backend integration environment; do not expose upstream or database detail. |
| Evaluate bounded backoff/jitter and visibility-aware recovery for fixed polling during outages. | ERR-02 | Agree availability/request-rate behavior. | Outage request rates are bounded; recovery remains prompt; no live data is silently discarded. |
| Test YouTube, PWA, accessibility, responsive layouts, and the reported customer-identity/overlay screenshot cases on representative browsers/devices. | TEST-02 | Obtain the original screenshots/request details and a controlled stream; device access. | Reproduction status and limitations are documented separately for emulation, iOS/Android, and actual YouTube playback. |
| Measure API/DB reads, SSE fanout, rate limits, memory, and long-duration behavior at agreed target load. | SCALE-01 | Instrumentation, representative deployment, critical migration gates. | Measured results exist for concurrent viewers and 4–6-hour operation; no capacity claim is made from local functional tests alone. |
| Decide whether multiple backend instances are planned; if so, replace required process-local coordination/rate-limit/event state with shared state. | SCALE-01 | Deployment topology and budget decision; load evidence. | Admission, limits, and event fanout remain coherent across instances, or single-instance operation is explicitly retained. |

## Low — product decisions and follow-up

| Work item | Findings | Dependencies | Exit criteria |
|---|---|---|---|
| Correct the Like Counter optimistic double count and retain efficient batching. | Phase 6.1 source defect; local hook repair is implemented. | No product decision required for the existing shared count and immediate local tap feedback. | Pending taps are displayed once, serialized in batches of at most 50, and retried without losing queued batches. No individual write is issued per tap; PostgreSQL/multi-instance synchronization remains unverified. |
| Refresh the older application feature inventory after the repair plan is approved. | Stale F16 Like Counter mapping. | Current Like Counter behavior is documented above; the separate feature-inventory update remains pending. | Inventory matches current source and distinguishes likes from persisted emoji reactions. |

## Dependencies and ordering

1. Establish the active/review migration contract first.
2. Use that contract to build the disposable PostgreSQL clean-install/upgrade and permission tests.
3. Use those tests to verify the local readiness-epoch correction and pause/resume behavior before more related live-session work.
4. Preserve the completed API-01/API-03 repairs and local OPS-01 fix; define the remaining API-02 readiness contract and validate the local SEC-01 hardening on disposable PostgreSQL.
5. Proceed with medium/low work only under a separately approved scope and without presenting unverified operational assumptions as guarantees.

## Current gate

Phase 6.1 local verification: focused engagement/presence tests 50/50; full backend 195/195; lint passed; TypeScript and production build passed with the existing large-chunk advisory; the three latest migrations parsed with the PostgreSQL SQL formatter. Same-path JSON concurrency passed three focused runs. The local Owner login page and required-field validation loaded, but valid-login navigation was not verified because the local backend returned 500 after upstream Supabase 400 responses. No PostgreSQL execution, remote migration/write, real YouTube broadcast, device certification, or load test was performed.

The application is not production-certified. Review-only migrations still contain runtime dependencies, current Supabase state is unknown, and the newly added viewer, comment-idempotency, and security-hardening migrations require disposable PostgreSQL validation before deployment.

## Prohibited within this audit

- No remote Supabase access or SQL application.
- No `supabase db push`.
- No Render configuration or deployment.
- No GitHub commit, push, or PR.
- No push-notification work or unrelated feature work.
- No remote migration, deployment, commit, or push.
- No progression to another roadmap stage without approval.
