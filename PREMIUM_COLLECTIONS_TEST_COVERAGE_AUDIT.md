# Premium Collections — Test Coverage Audit

## Test assets reviewed

- Backend tests under `backend/test/`, run with the Node test runner.
- The durable readiness tests in [durable-youtube-readiness.test.js](./backend/test/durable-youtube-readiness.test.js).
- Local and mocked store tests for customers, shared operations, session state, and backend foundations.
- `npm run lint`, `npm run parse:sql`, direct local SQL-parser checks, and `git diff --check`.

No PostgreSQL/Supabase integration harness, browser automation suite, mobile device suite, or load-test framework was identified for this run.

## Current validation results

| Check | Result | Interpretation |
|---|---|---|
| `npm run test:backend` | **166 passed, 1 failed / 167 total** on the full-suite rerun | The failure is `development customer identities drive live presence and dashboard updates`. During a 49-request heartbeat burst, an `EPERM` occurred replacing the shared destination JSON file; the endpoint returned HTTP 500 instead of 200. |
| Isolated failing test | **1 passed / 1 total**, once | `node --test --test-name-pattern="development customer identities drive live presence and dashboard updates" backend/test/local-customer-presence.test.js`; a single pass does not explain the full-suite failure. |
| `npm run lint` | Passed | No lint failure reported. |
| `npm run parse:sql` | Passed | Parses the configured final phase-2 verification SQL file, not active migrations as a set. |
| Local parser over `supabase/migrations/*.sql` | 18/18 parsed | Formatter/parser check only. |
| Local parser over `supabase/review/*.sql` | 7/7 parsed | Formatter/parser check only; files remain review-only. |
| `git diff --check` | Passed; LF/CRLF warnings present | No whitespace error reported at the time of the prior check. Must rerun after final report edits. |
| Production build | Not run | Would write generated `dist/` output; excluded from this read-only audit. |
| PostgreSQL / remote Supabase | Not run | No database execution, migration application, or remote inspection. |
| Browser/device/video/load | Not run | No real-browser or operational test was available. |

## Mock/local coverage versus database verification

### Mocked and local tests

The backend suite exercises local JSON stores and fake or mocked Supabase requests. It is useful for route behavior, store projections, and deterministic application logic, but does not prove SQL compilation, role grants, RLS enforcement, row locks, transaction atomicity, or PostgREST parameter resolution.

The readiness test includes:

- Same-video reconnection/generation assertions.
- Old generation report rejection.
- Sequential out-of-order report and competing player checks.
- Expired provider verification rejection.
- Expired player takeover and active competitor rejection.
- SQL text assertions for defensive columns, grants, freshness interval, and validation tokens.

The test does **not** execute the migration or RPCs in PostgreSQL. Its “concurrent player instances” case sends reports sequentially; it does not use simultaneous DB transactions. A local-file JSON model cannot verify the SQL row-lock assumptions. These are mocked/local regression tests, not real PostgreSQL integration tests.

## Backend failure: reproduction evidence and limitations

The full suite failed the named customer-presence test. The focused run passed once, then the full suite was rerun and failed again with the same test. The available trace was:

```text
Error: EPERM: operation not permitted, rename
  '...\.live-operations.json.<uuid>.tmp'
  -> '...\live-operations.json'
    at async renameWithRetry (.../backend/src/sharedLiveOperationsStore.js:1605:7)
    at async #writeState (.../backend/src/sharedLiveOperationsStore.js:1589:7)
AssertionError: 500 !== 200
  at sendHeartbeat (.../backend/test/local-customer-presence.test.js:387:10)
  at async Promise.all (index 29)
  at async TestContext.<anonymous> (.../backend/test/local-customer-presence.test.js:234:5)
```

The test creates one temporary directory and sends 49 heartbeats in `Promise.all`; each write uses a UUID-named temporary file. The temporary filenames therefore do not support the earlier “temporary-file name collision” explanation. Writes through the same store are serialized, and the replacement helper retries `EPERM`; the failure occurs after retries. Its temporary file is unlinked in `finally`, and no cleanup error was reported. Node runs separate test files concurrently, but each creates an independent temporary directory, so a cross-test shared-path collision was not established.

**Classification:** a confirmed intermittent Windows full-suite test failure, not a confirmed application concurrency defect and not proven to be environment-only. The exact process or condition preventing destination replacement (for example, another OS handle) remains unknown. No diagnostic retry loop or catch was added to hide the failure. Investigate file replacement/reader interactions and cleanup/draining behavior under controlled Windows concurrency before attributing root cause.

### Missing integration and end-to-end coverage

No real PostgreSQL verification was performed for:

- Clean installation and migration upgrade ordering.
- Missing `session_paused` schema handling and pause/resume trigger regression.
- Service-role-only table/RPC grants, anon/authenticated denial, and RLS.
- Same-video reconnection and player generation replacement in concurrent transactions.
- Active lease rejection, expired/missing owner takeover, and simultaneous takeover serialization.
- Duplicate/out-of-order sequence reports under concurrency.
- Session start racing a readiness update; session end racing a heartbeat.
- Null versus exact session-ID matching at runtime.
- Provider freshness expiration at the database/API boundary.
- Missing required table/column/RPC and empty RPC result behavior.

No browser/device tests were run for YouTube iframe embedding, portrait playback, IFrame API readiness, iOS/Android browser restrictions, customer admission UX, PWA install, or real broadcast behavior. No load test supports the stated viewer concurrency or 4–6 hour session targets.

## Coverage gaps and recommendations

1. Add a disposable PostgreSQL/Supabase integration job and label it separately from mocked tests.
2. Run clean-install and upgrade migration suites; verify expected columns/RPCs/grants after each sequence.
3. Use concurrent transactions/barriers for session/report races, takeover ownership, duplicate sequence, and pause/session transitions.
4. Cover API permission boundaries with customer, Owner, Developer, and service-role scenarios.
5. Add route regression tests for GET follow-state and readiness health schema failures.
6. Add customer identity registration failure/retry UX coverage and push subscription request-count coverage.
7. Preserve the observed evidence: one isolated pass; full-suite rerun failure at `Promise.all` index 29. Reproduce under controlled Windows concurrency and identify the destination-file lock source; retain surfaced errors.
8. Add browser/device test cases for actual YouTube embed behavior, keeping provider verification, iframe load, and `PLAYING` independent.
9. Add capacity tests before claiming any viewer scale target.

## Test-related findings

See [TEST-01](./PREMIUM_COLLECTIONS_FINDINGS_REGISTER.md) for the PostgreSQL/browser/load coverage gap and [OPS-01](./PREMIUM_COLLECTIONS_FINDINGS_REGISTER.md) for the unresolved Windows full-suite failure. No real PostgreSQL test result is claimed in this audit.
