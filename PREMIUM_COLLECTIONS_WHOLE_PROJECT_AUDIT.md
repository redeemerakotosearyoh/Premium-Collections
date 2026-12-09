# Premium Collections — Whole-Project Audit

## Scope and evidence limits

This is a local, read-only source audit. It covers the React/Vite client, Express backend, Supabase stores and migrations, PWA assets, tests, and local deployment configuration. It does not assert the state of a hosted deployment or remote database.

The worktree was already dirty before these reports were created. This audit added only the six requested audit documents; it did not edit application code or migrations, apply SQL, contact Supabase, deploy, or perform GitHub operations.

## Executive summary

The project has a coherent React/TypeScript and Express/Supabase architecture. In hosted mode, the backend requires Supabase configuration and does not silently substitute the local JSON stores after a database failure. Owner and developer actions are checked server-side; customer identity is not treated as an administrative role. The durable YouTube readiness migration is ordered after the shared pause migration and defensively adds `session_paused`.

The previous six reports were not complete enough to call this a whole-project verification: they did not inventory every route or RPC dependency, omitted several UI and operational subsystems, and mischaracterized the backend test failure as a temporary-name collision. This phase cross-checked those areas against current source. A source-level readiness race remains a potential risk, the backend readiness/control-centre checks omit new readiness dependencies, and the active migration directory still lacks objects that backend code expects from review-only SQL.

The backend suite again reports 166/167 passing. The one failure is reproducible in the full suite during 49 concurrent local viewer heartbeats, but the same test passed once when run alone. This is a Windows-sensitive, concurrency/load-dependent file-replacement failure; the specific process holding the destination file is unknown. It should not be dismissed as environment-only.

## Architecture reviewed

| Area | Observed implementation | Audit notes |
|---|---|---|
| Client | React 19, TypeScript, Vite, Tailwind; feature directories separate customer, owner, developer, and shared live UI | Source-reviewed. No browser/device session or current production build was performed. |
| API | Express 5 backend in `backend/src/server.js` | Dashboard session and role checks are performed server-side for privileged operations. |
| Data | Supabase REST/PostgREST stores when configured; local JSON stores for development/testing | Hosted startup requires Supabase. A failed Supabase request does not trigger a local JSON fallback. |
| Live video | Official YouTube iframe/player integration plus a distinct Premium Collections session, comments, reactions, and presence | YouTube playback status comes from browser/player reports; it is not cryptographic proof. No latency or device-compatibility guarantee was verified. |
| Migrations | 18 SQL files in `supabase/migrations`; 7 additional files in `supabase/review` | Review files are not active migrations. Their presence does not establish that they were applied. |
| PWA | Service worker and manifest provide the installed web-app shell | Offline/live-video behavior and real-device installation were not tested. |
| Deployment | `render.yaml` declares a free-plan, single-instance web service | A repository blueprint is not proof of deployed settings or service limits. |

## Coverage verification

The source inventory and route declarations were cross-checked against the current tree. “Source reviewed” means implementation paths were inspected; it does not mean end-to-end or remote behavior was proven.

| Subsystem | Current source reviewed | Coverage in the earlier six reports | Remaining limit |
|---|---|---|---|
| App shell, role selection, global session/YouTube providers | `src/App.tsx`, `src/main.tsx`, shared live hooks/contexts | Partial | No browser-driven end-to-end role transition in this phase. |
| Customer entry and identity | Welcome/entry screens, customer identity API/storage, bootstrap in `App.tsx` | Partial | Registration-failure behavior is source-confirmed; original identity-failure screenshot/request is unavailable. |
| Customer live room, video, comments, reactions, share, audience, pinned overlays | `CustomerLiveRoom`, `CustomerCommentsPanel`, `LiveVideoPlaceholder`, `LiveAudiencePanel`, `LiveShareButton`, overlays and shared operations | Underrepresented | No actual broadcast/device/browser test. |
| Business-owner experience | Login, dashboard/workspaces, live studio, shared connection/session controls, settings, claims, moderation, overlays | Underrepresented | No full owner workflow browser test. |
| Developer experience | Login, dashboard, live monitor, database control centre, health/retention/cleanup/push tools | Underrepresented | No full developer workflow browser test; cleanup was not run. |
| YouTube/player readiness | URL parsing, provider verification, iframe API, player readiness client, backend routes/store, active migration | Partial | Browser reports are not cryptographic proof; no PostgreSQL race tests or real YouTube broadcast. |
| Viewer presence and Like Counter | Heartbeat/leave hooks, server routes, local/Supabase stores, audience and live-like UI | Like Counter was omitted | The Like Counter is process-local, separate from persisted emoji reactions; product semantics and restart/multi-process behavior need a dedicated inspection. No code change was made. |
| Comments, moderation, claims, announcements/settings, pinned text/overlays | Customer and dashboard components, backend route groups, stores and SQL definitions | Partial | SQL was parsed, not executed; no real PostgreSQL policy/trigger tests. |
| Push | Browser hook/UI, Express endpoints, encryption/store/worker, service-worker push handlers, review-only delivery SQL | Partial | Delivery schema/functions are review-only locally; no real push delivery. |
| PWA install, offline shell, updates | Install hook/banner, service-worker registration/update deferral, `public/sw.js`, manifest | Mentioned only broadly | No Android/iOS install/update test. Offline support is shell/static assets, not offline live actions. |
| Responsive/accessibility and screenshot reports | `src/styles/index.css`, visual viewport hook, drawer layouts, customer/live components | Incomplete | A prior audit documented browser-emulated drawer checks at 320, 390, and 1440 CSS pixels with no horizontal overflow. No physical-device certification. The reported customer-identity and overlay-position screenshots were not attached here, so their exact defects remain unverified. |
| API routes and RPC dependencies | All route declarations in `backend/src/server.js`, data stores and `DatabaseControlCentre` | Incomplete | This phase added a route/RPC crosswalk below; no live HTTP/PostgREST verification. |
| Error handling, polling, performance/scalability | API error middleware, client hooks, event fanout, local stores, Render blueprint | Partial | No load test; actual hosted settings and service limits remain unknown. |

The existing [APPLICATION_FEATURE_INVENTORY.md](./APPLICATION_FEATURE_INVENTORY.md) is useful supporting material, but is dated and some mappings are now stale. In particular, its F16 description maps the Like Counter to persisted heart-reaction rows; current source uses `/api/live-room/likes` and an in-process counter, while `/api/live-room/reactions` persists emoji reactions.

## Principal findings

1. **Active/review migration boundary needs release control.** Eighteen active migrations do not create every table/function required by the backend; phase-2 and push lifecycle objects remain in `supabase/review/`. A clean installation from active migrations alone is not a complete backend contract. Remote state remains unknown.
2. **Readiness/session end-report ordering is a potential risk, not a confirmed exploit or database failure.** The report RPC can accept a report after session end as unbound readiness, and a later owner start can bind it. Whether a particular report is stale depends on player/network timing; no PostgreSQL concurrency test has been run.
3. **Health checks omit current readiness dependencies.** `/api/health/ready` only probes `live_room_state.room_key`. The developer control-centre inventory also omits `youtube_playback_readiness` and the report/get/invalidate readiness RPCs, and checks advertised RPC names rather than full signatures.
4. **Confirmed source defect:** GET `/api/live-room/follow` uses an unbound `store` identifier. There is no current frontend caller, but the backend route itself can fail when configured.
5. **Customer identity registration failure is a user-flow risk, not a security bypass.** The name is preserved, but without a server-recognized customer ID the user cannot join/use protected interactions. A retry path should be clarified rather than bypassing backend admission.
6. **Backend suite remains red under load.** The full rerun reports 166/167 passing; the failure is at the 49-heartbeat `Promise.all` capacity section and receives `EPERM` replacing the destination JSON file. One isolated run passed. This is not established as merely environmental.
7. **Like Counter semantics and durability need a dedicated inspection.** Current source stores likes and recent like activity in process-local maps, including when the Supabase store is selected. Emoji reaction rows are a separate persisted feature. No code change or product conclusion was made.
8. **Error handling and retry behavior remain inconsistent.** Some customer components display status-bearing backend messages directly; SSE fallback polling uses fixed intervals. The exact screenshot/request that motivated prior reports is unavailable.
9. **Scale remains unmeasured.** SSE subscriber sets, live-like counters and rate limits are process-local; operations snapshots perform multiple concurrent data reads. No representative long-duration or load test establishes target capacity.
10. **Push status refresh can repeat subscription writes.** Existing browser subscriptions are POSTed again by `refreshStatus`; rate-limit impact is conditional, and the exact reported 429 incident is unverified.
11. **Legacy SECURITY DEFINER search paths are a hardening review item, not a confirmed vulnerability.** Several older routines use `SET search_path = public`; effective schema CREATE rights and remote grants were not inspected.

## Live-session and video behavior

- The Premium Collections session is stored independently from the YouTube broadcast. Closing the application session does not itself establish that the YouTube broadcast ended.
- Provider verification freshness is consistently defined in code/SQL as five minutes. It is separate from iframe load and IFrame API `PLAYING` reports.
- The readiness migration increments the YouTube connection generation on connection replacement, including a same-video reconnect, and uses player instance IDs and per-instance report sequences.
- Starting a session accepts only fresh, playing readiness for the current video and connection generation. It binds that row to the new session in the start transaction. Existing-session reads require the exact session ID; a null session ID is not a wildcard for an unrelated active session.
- Ending a session invalidates current readiness, but the late-report race described above remains a source concern.
- Browser reports are application telemetry, not cryptographic attestation. Provider verification and player-reported playback are independent checks.
- YouTube mobile/webcam broadcast latency and DVR behavior depend on YouTube broadcast settings and capabilities. No claim is made here that rewind can be disabled or a specific latency achieved.
- The Like Counter is not the same persistence path as emoji reactions: `recordLiveLike` stores its count and recent idempotency events in per-process maps. This may lose/reset or diverge across process restarts/instances; the intended product semantics are not decided here.

## Security and operations

- The backend establishes Owner/Developer role from its server-validated dashboard session. Customer identity uses a separate customer record and cannot invoke the privileged session/readiness paths through the public customer flow.
- Hosted server initialization requires Supabase configuration. The local JSON stores are development/testing stores; there is no success-shaped fallback after a hosted Supabase error.
- Readiness/database errors prevent session start or protected customer admission rather than being converted to a local in-memory success.
- The newest readiness table has RLS enabled, explicit direct-access revokes for `PUBLIC`, `anon`, and `authenticated`, and service-role grants. Its SECURITY DEFINER RPCs use a fixed path and service-role-only execute grants.
- No remote role grants, RLS policy state, migration history, deployment environment, or secrets were queried.
- SSE membership, some rate limits, and other in-memory state are per process. The declared Render blueprint has one instance, but scaling to more processes would require shared coordination/state.

## Validation performed

| Check | Result | What it establishes |
|---|---|---|
| `npm run lint` | Passed | Repository lint command completed. |
| `npm run test:backend` | 166 passed, 1 failed / 167 total | Failure was the Windows local JSON rename `EPERM` described above. Tests use local/fake stores and mocked Supabase responses; not PostgreSQL integration. |
| `npm run parse:sql` | Passed | Parses the configured `supabase/review/phase-2-verification-final.sql`; does not execute SQL. |
| Local SQL helper over active migrations | 18/18 parsed | SQL formatter/parser check only; not PostgreSQL compilation. |
| Local SQL helper over review-only SQL | 7/7 parsed | SQL formatter/parser check only; review files remain non-active. |
| `git diff --check` | Passed; existing LF/CRLF warnings | No whitespace errors found. |
| Production build | Not run | It writes generated `dist/` output, outside the explicitly read-only audit scope. |
| PostgreSQL / Supabase integration | Not run | No real PostgreSQL or remote database was used. |
| Browser, device, video, load | Not run in this phase | A prior audit documented emulated drawer checks at 320, 390, and 1440 CSS pixels; no physical-device, real broadcast, or load environment was used. The screenshots behind the reported identity/overlay issues were unavailable. |

## Phase 2 test failure details and audit provenance

The isolated command `node --test --test-name-pattern="development customer identities drive live presence and dashboard updates" backend/test/local-customer-presence.test.js` passed once (1/1). A full `npm run test:backend` rerun failed at the same test:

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

The test uses one temporary directory and fires 49 customer heartbeats in `Promise.all`; each temporary filename contains a UUID, so a temporary-name collision is not supported by the evidence. The failing operation is replacement of the shared destination after the retry window. `#writeState` has a `finally` unlink for the temporary file; no separate cleanup error was reported. Node's test runner executes multiple test files in the full suite, but each test creates its own `mkdtemp` directory, so cross-file same-path collisions are not established. The exact file-locking actor is unknown.

Prior audit-session records say three delegated audit-agent starts failed with HTTP 400 / unsupported-model errors; the current request says two. No agent produced investigation results. The preceding audit continued directly in the main session, so agent work was not completed by delegation. The source review in this phase closes some coverage gaps, but it does not replace missing PostgreSQL, screenshot, device, remote-schema, or load evidence.

## Overall disposition

The six-report set is now sufficiently corrected to guide **controlled, local repairs**, but it is not a production-readiness certification. First preserve environment isolation; then reconcile the local active/review migration contract, add readiness dependencies to health checks, and resolve or contain the end/report race using disposable PostgreSQL tests. Fix the confirmed GET follow-state defect and reproduce/fix the Windows local-store failure. Do not apply migrations remotely or deploy. The prioritized order is in [PREMIUM_COLLECTIONS_REPAIR_ROADMAP.md](./PREMIUM_COLLECTIONS_REPAIR_ROADMAP.md).
