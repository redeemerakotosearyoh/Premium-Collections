# Premium Collections — Production Migration Preflight Report

**Updated:** 2026-12-07 21:07 UTC<br>
**Project reference:** `drqjlayhoxpmvkworyyu`<br>
**Result:** One fresh candidate preflight authenticated and backed up production; history is outside the configured approved scope, the CLI dry run stopped on ordering, and the fresh archive restore was unavailable<br>
**Production migrations applied:** No<br>
**Production data changed:** No
**Deployment performed:** No

## Executive summary

The latest authenticated, read-only preflight was run at approximately 21:03 UTC on 2026-12-07 through the Session Pooler. It obtained fresh history (10 applied, 17 pending, no remote-only versions) and created a structurally valid custom-format backup. The run used candidate mode, so it selected all 17 remote-pending local versions rather than only the configured approved batch. Its dry-run attempt stopped with Supabase CLI exit code 1 because an old pending local version precedes the latest applied remote version. No migration was applied. The fresh archive could not be restore-tested because the cached Supabase PostgreSQL image was unavailable.

The preceding 14:37 UTC backup attempt remains a separate historical failure: authentication succeeded, but `pg_dump` lost its connection. Windows PowerShell 5.1 represented native stderr as a `NativeCommandError` record; the new local instrumentation distinguishes that wrapper from actual process exit status.

The 14:28 UTC backup passed archive/header and data-export checks and was subsequently restored successfully in an isolated, network-disabled Supabase PostgreSQL 17.12 environment with `supabase_vault` available. That verifies the earlier archive only; it does not make the failed 14:37 UTC attempt a valid backup.

Production schema verification is incomplete: five required tables and nine required RPCs are missing. The migration CLI history-list step stopped before producing its result because PowerShell treated the CLI's `Target: custom Postgres (...)` stderr line as a terminating error. The CLI exit status was not captured, so its successful completion is not established. The isolated dry run did not run. The runner now separates native stdout/stderr from process exit status, records stage/command diagnostics, and normalizes the restore script to LF.

The repaired push-cancellation migration checksum is explicitly approved for that file only. The approval manifest and authorized batch remain unchanged; the other previously excluded migrations and the new baseline are not approved. No production migrations, SQL, data, or history were changed. No password is included in this report.

## 1. Connection configuration

| Setting | Configured value |
|---|---|
| Mode | Session Pooler |
| Host | `aws-1-eu-central-1.pooler.supabase.com` |
| Port | `5432` |
| Username | `postgres.drqjlayhoxpmvkworyyu` |
| Database | `postgres` |
| SSL mode | `require` |

Direct host `db.drqjlayhoxpmvkworyyu.supabase.co:5432` was not reachable in the earlier connectivity check; the Session Pooler endpoint authenticated successfully in this preflight. The Dashboard connection URI did not explicitly specify SSL mode. `require` follows Supabase connection guidance; the Dashboard's exact SSL setting was not independently confirmed. The Transaction Pooler is not used.

The runner prefers Direct only if its TCP endpoint is reachable; otherwise it selects the configured Session Pooler. The production connection mode used for this run was the Session Pooler.

## 2. Authentication

**PostgreSQL authentication: Succeeded.**

The script authenticated through the Session Pooler as `postgres.drqjlayhoxpmvkworyyu` to database `postgres`, using SSL `require`. The password was entered directly at the VS Code terminal prompt; it is not included in the terminal output or report.

The PostgreSQL 17.12 client tools were installed and used for local validation. Their presence does not substitute for production authentication.

## 3. Local and remote migration history

The local sequence now has **27 migrations**: the 25-migration base, the push lifecycle baseline `20261207120000_push_notification_lifecycle_baseline.sql`, and supplemental pagination migration `20261208140000_page_live_messages_rpc.sql`.

Local versions, in order:

```text
20261130010209
20261130012200
20261130023000
20261130024000
20261130225500
20261130231000
20261201000000
20261201090000
20261202090000
20261202120000
20261202130000
20261202140000
20261202150000
20261202160000
20261203010000
20261204010000
20261204020000
20261206090000
20261207090000
20261207120000
20261207130000
20261208090000
20261208100000
20261208110000
20261208120000
20261208130000
20261208140000
```

The originally approved eight files are `20261206090000`, `20261207090000`, `20261207130000`, and `20261208090000` through `20261208130000`. The new baseline `20261207120000` is not in that approval. The supplemental pagination migration is conditional in the approved-batch mode: the runner includes it only if the authenticated PostgreSQL contract check finds the existing pagination RPC missing or insecure. An existing secure RPC does not cause the migration version to be silently marked applied.

Fresh history was read from the actual production `supabase_migrations.schema_migrations` table:

**Applied (10):**

```text
20261130010209
20261130012200
20261130023000
20261130024000
20261130225500
20261130231000
20261201000000
20261201090000
20261202120000
20261202130000
```

**Pending locally (17 in the latest run):**

```text
20261202090000  (outside approved batch)
20261202140000  (outside approved batch)
20261202150000  (outside approved batch)
20261202160000  (outside approved batch)
20261203010000  (outside approved batch)
20261204010000  (outside approved batch)
20261204020000  (outside approved batch)
20261206090000  (approved)
20261207090000  (approved)
20261207120000  (push lifecycle baseline; not approved)
20261207130000  (approved)
20261208090000  (approved)
20261208100000  (approved)
20261208110000  (approved)
20261208120000  (approved)
20261208130000  (approved)
20261208140000  (supplemental; secure RPC already exists)
```

There are **no remote-only versions**. Fresh history now confirms all 17 remaining local versions are pending. The live PostgreSQL contract check found `page_live_messages` present, stable, security-definer, with the fixed search path and service-role-only execution; this preflight selected its migration because candidate mode includes the complete pending local stream.

The seven previously out-of-batch versions and the new baseline remain outside the approved migration scope. The runner reached the Supabase CLI history-list step but PowerShell treated the CLI's target line on stderr as a terminating error before its exit status and full result were recorded. No isolated migration dry run completed. The runner repair is local only; fresh CLI history and dry-run results are still required.

## 4. Approved migration SHA-256 manifest

All eight current files match the approval manifest. The SQL files were not edited.

| Migration file | SHA-256 |
|---|---|
| `20261206090000_durable_youtube_readiness.sql` | `a8b433940206e9bb9af383646c392b9af7e86d94a962cc971fe79a9e235e44bb` |
| `20261207090000_youtube_readiness_session_epoch.sql` | `3d30b9bbd70f929e2e45c564fb29a6019ce7dc60a163116b5453417964532223` |
| `20261207130000_cancel_ended_live_session_push.sql` | `d3fd71c5ae6c8a4b3dd8eaf6af91dcce201bb3ee9b4059757c117da958875956` |
| `20261208090000_live_room_viewer_aggregates.sql` | `6aff3444e201bba85bc1037652a8d5e0a6fa57d70b6c2555e2e86153f3e49558` |
| `20261208100000_live_message_idempotency.sql` | `1507cd6679b38fb358fe3d01eeafb8057d0f88cfd92d4744eeabb84e50fb513c` |
| `20261208110000_harden_security_definer_routines.sql` | `f8bc7b52d15251d5343ef085cf1579f15c7358beaf5416e475d4521c5c14f745` |
| `20261208120000_live_room_dashboard_viewer_presence.sql` | `53a788d5a5eb9dd71b50150710c5d160101e2eebd01a5be2b98c2daab8af97ac` |
| `20261208130000_live_room_viewer_like_leaderboard.sql` | `031a0f1eea9af4047532aadfebf94d6c699686607507eb085da4e2bdbdfc8413` |

Supplemental, outside the original eight-file approval:

| Migration file | SHA-256 | Status |
|---|---|---|
| `20261208140000_page_live_messages_rpc.sql` | `c16178aaf6e4e65d099652434329f0a05840b14223f8a93b82205f6fd350f514` | Prepared; not applied |

For the seven approved files other than the first readiness migration, current hashes differ from the historical Git copies found. Those historical values are recorded in [`supabase/production-migration-approval-manifest.json`](./supabase/production-migration-approval-manifest.json). Exact identity with the previously reviewed copies cannot be verified; the discrepancy remains a review concern.

## 5. Migration isolation and dry run

[`scripts/run-approved-supabase-migrations.ps1`](./scripts/run-approved-supabase-migrations.ps1) now:

- Checks the exact approved filenames and SHA-256 values.
- Authenticates before issuing PostgreSQL migration-history queries.
- Uses fresh remote history rather than a hard-coded migration baseline.
- Rejects unexpected local pending or remote-only versions.
- Checks dependencies and the pagination RPC contract.
- Creates an isolated CLI migration directory from verified remote history and copies only the selected authorized migration files.
- Runs an exact dry run without `--include-all`.
- Offers a separate gated apply switch, which was **not** invoked.
- Uses an isolated PostgreSQL instance for backup-restore verification. Its startup now avoids waiting on PostgreSQL's inherited process handles.

The live migration dependency check passed for all nine required existing relations. The runner selected exactly the eight approved migrations; it excluded supplemental pagination migration `20261208140000` because the live RPC contract is already satisfied.

**Production isolated dry run: Not run.** It stopped at the history-mismatch gate because seven pending local migrations are outside the approved batch. No CLI dry-run output exists, so there is no verified list of migrations that a dry run would apply.

## 6. Backup and restore verification

**Production backup: Created; structural checks passed; restore verification failed.**

The ACL-restricted backup directory is:

```text
C:\Users\SKANTECH\AppData\Local\PremiumCollections\production-preflight\20261207-125553-15676\backup
```

The custom archive listing contained 61 table-data entries; the extracted schema contained 179 recognized objects; the extracted data dump contained 61 `COPY` statements. All three files were non-zero and their SHA-256 checksums were recorded:

| File | Bytes | SHA-256 |
|---|---:|---|
| `production-full.dump` | 491,731 | `4ddf3fb50137eaa740c483c596eb63d7522b27ab675d3ebd200281259bc1b3c8` |
| `production-schema.sql` | 366,403 | `df82dcaa48df63b0ddaa91949c28dafdff1d1e13b3e898e57e83c42ce3ae59a0` |
| `production-data.sql` | 144,477 | `78f791753747051c2d090c3ba6d52a24030bbe25b8462be99892762573c4317d` |

Restore into the isolated local PostgreSQL instance **failed** with: `extension "supabase_vault" is not available`. Therefore, despite successful backup creation and structural checks, this production backup is **not restore-tested**. The earlier synthetic restore smoke test does not change this result.

The earlier temporary backup pair remains historical, not newly verified:

| File | Size | Previous structural observation | SHA-256 |
|---|---:|---|---|
| `production-schema-before-approved-batch.sql` | 143,884 bytes | No standard dump header; 20 `CREATE` statements | `7d4813a1ae9537d5ef4f1bae4d2ac2391dd528cf2e4923e1b5f5da67cb6b3022` |
| `production-data-before-approved-batch.sql` | 49,926 bytes | Standard dump header; 55 `COPY` statements | `4d2d8eb965533db44c9a0d5df5cf92ad2a2a9c77674a8cc3182da11091045d29` |

Their production origin and restorability remain unverified. Earlier inspection reported that ACLs on the nine existing backup files were restricted to the current user, SYSTEM, and local Administrators.

## 7. Fresh production schema verification

During the authenticated preflight at **2026-12-07 12:55 UTC**, the production schema verifier queried the actual Supabase REST API using the preconfigured backend service-role credential. It performed read-only OpenAPI and table GET requests; it did not print the credential or change data. The result was **incomplete**. The earlier 12:49 per-column probes also found the same missing `live_room_state` columns listed below.

Missing tables reported by the production API:

- `youtube_playback_readiness`
- `live_room_viewer_customers`
- `live_room_dashboard_viewer_presence`
- `live_room_viewer_likes`
- `live_room_viewer_like_batches`

Missing RPCs reported by the production API:

- `set_live_room_session_paused`
- `report_live_room_youtube_readiness`
- `get_live_room_youtube_readiness`
- `invalidate_live_room_youtube_readiness`
- `heartbeat_live_room_dashboard_viewer`
- `leave_live_room_dashboard_viewer`
- `get_live_room_summary`
- `record_live_room_viewer_likes`
- `cancel_push_notification_run`

Read-only probes isolated the `live_room_state` columns:

| Column | Production REST result |
|---|---|
| `room_key` | Available |
| `session_id` | Available |
| `session_status` | Available |
| `session_paused` | Missing |
| `youtube_connection_generation` | Missing |
| `youtube_readiness_epoch` | Missing |
| `youtube_readiness_player_instance` | Missing |

Other related objects reported available through the REST API include `live_room_state`, `live_session_history`, `live_messages`, `live_reactions`, `live_claims`, `live_room_viewer_presence`, push subscription/notification/delivery tables, `get_live_room_viewer_count`, `get_live_room_viewers`, `page_live_messages`, and push enqueue/claim/complete/summary RPCs. API exposure is not proof that each routine's SQL definition or behavior is correct.

The known missing objects are included in existing migration files:

| Missing production objects | Existing migration file(s) |
|---|---|
| `youtube_playback_readiness`; `report_live_room_youtube_readiness`, `get_live_room_youtube_readiness`, `invalidate_live_room_youtube_readiness` | `20261206090000_durable_youtube_readiness.sql`; `20261207090000_youtube_readiness_session_epoch.sql` |
| `live_room_state.session_paused`, `youtube_connection_generation`, `youtube_readiness_player_instance` | `20261206090000_durable_youtube_readiness.sql` |
| `live_room_state.youtube_readiness_epoch` | `20261207090000_youtube_readiness_session_epoch.sql` |
| `live_room_viewer_customers` | `20261208090000_live_room_viewer_aggregates.sql` |
| `live_room_dashboard_viewer_presence`; `heartbeat_live_room_dashboard_viewer`, `leave_live_room_dashboard_viewer` | `20261208120000_live_room_dashboard_viewer_presence.sql` |
| `live_room_viewer_likes`, `live_room_viewer_like_batches`; `get_live_room_summary`, `record_live_room_viewer_likes` | `20261208130000_live_room_viewer_like_leaderboard.sql` |
| `set_live_room_session_paused` | `20261207090000_youtube_readiness_session_epoch.sql` (also defined in the older, excluded `20261204010000_shared_live_pause_control.sql`) |
| `cancel_push_notification_run` | `20261207130000_cancel_ended_live_session_push.sql` |

These missing objects are prepared in the migration files mapped above. The authenticated preflight independently confirmed all nine required existing relations are present and checked the pagination RPC's PostgreSQL security contract; it did **not** apply any migrations. The REST verifier does not inspect full PostgreSQL definitions, indexes, constraints, triggers, foreign keys, RLS policies, or grants. No business RPC behavior was exercised. The failed `live_room_state` read returned `missing_column_or_rpc_dependency`, consistent with the missing columns above.

The fresh migration-history listing and dependency check came from the authenticated PostgreSQL connection. The schema-exposure check used the configured REST service credential. Neither check is a substitute for complete catalog and RLS verification.

## 8. Direct answers to production-readiness questions

1. **Were all required migrations applied? No.** Fresh history shows 10 applied and 16 pending. All eight approved migrations are pending; this run applied none.
2. **Were all required tables created? No.** Five required tables are missing from the production REST schema.
3. **Were all columns, indexes, constraints, triggers, and relationships created? Not verified.** Four required `live_room_state` columns are missing. Other PostgreSQL catalog objects were not inspected.
4. **Are all required functions/RPCs present and working? No.** Nine required RPCs are missing. Existing pinned-text and customer-moderation RPCs have the wrong argument counts for current source, and the reaction RPC rejects rose. The pagination RPC passed a security-contract check, but runtime behavior was not exercised.
5. **Are RLS policies and permissions correct? Unknown.** Production policies and grants were not comprehensively read or tested.
6. **Are YouTube readiness structures present? No.** The readiness table, readiness RPCs, and three readiness-related state columns are missing.
7. **Are viewer presence, counts, likes, leaderboard, and pagination structures present? No, not completely.** Some base viewer presence/count and pagination endpoints are exposed. Viewer aggregates, dashboard presence, likes/batches, and related RPCs are missing. Runtime behavior was not tested.
8. **Are push database structures and functions present? Partially.** Push tables and enqueue/claim/complete/summary endpoints are exposed; `cancel_push_notification_run` is missing. Definitions and trigger behavior remain unverified.
9. **Does production match the current application's database requirements? No.** The live schema check is incomplete.
10. **Are there missing or incompatible objects? Yes.** The five tables, four columns, and nine RPCs listed above are missing; several existing RPC signatures and YouTube/reaction validations also conflict with current source. Definitions are mapped to pending migrations. The push-cancellation migration was corrected locally in Section 11, but that correction is not approved for production. Other indexes, constraints, triggers, relationships, and policies remain unverified.
11. **Can the application successfully use all required production tables/RPCs? No, not completely.** The dump shows function-arity and validation mismatches, and the REST verifier reports missing required objects. No full application-role or RPC behavior test ran.

**Overall: NO — the actual production database is not verified as fully migrated or ready for Premium Collections.**

## 9. Local validation and changed files

Local checks recorded from the preparation work:

- `npm run test:migrations`: **26 applied; 0 failures** in disposable PGlite. This is local-only; `hostedPostgresqlValidation` is false.
- `npm run verify:migrations`: passed; 26 local migrations and 16 proposal-inventory migrations reported.
- `npm run lint`: passed.
- `node --test backend/test/shared-live-operations.test.js`: **35 passed, 0 failed**.
- PowerShell parser: passed.
- All eight approved and one supplemental migration SHA-256 checks: passed.
- Synthetic PostgreSQL 17.12 backup/restore smoke test and the runner's isolated restore-verification function: passed.

Latest authenticated production preflight:

- PostgreSQL authentication and fresh migration-history listing: **passed**.
- Approved and supplemental migration checksum checks: **passed**.
- Production backup archive/structure checks: **passed**; isolated restore verification: **failed**.
- Production schema verifier: **incomplete**, with missing objects listed in Section 7.
- Isolated production dry run: **not run** because the fail-closed history gate found seven out-of-batch pending migrations.

Relevant preparation files include:

- [`scripts/run-approved-supabase-migrations.ps1`](./scripts/run-approved-supabase-migrations.ps1)
- [`supabase/production-migration-approval-manifest.json`](./supabase/production-migration-approval-manifest.json)
- [`supabase/production-migration-batch.json`](./supabase/production-migration-batch.json)
- [`supabase/migrations/20261208140000_page_live_messages_rpc.sql`](./supabase/migrations/20261208140000_page_live_messages_rpc.sql)
- [`backend/scripts/verify-supabase-live-schema.js`](./backend/scripts/verify-supabase-live-schema.js)
- [`backend/scripts/test-migrations-pglite.js`](./backend/scripts/test-migrations-pglite.js)
- [`backend/scripts/verify-migration-order.js`](./backend/scripts/verify-migration-order.js)
- [`backend/src/sharedLiveOperationsStore.js`](./backend/src/sharedLiveOperationsStore.js)
- [`backend/test/shared-live-operations.test.js`](./backend/test/shared-live-operations.test.js)
- [`supabase/README.md`](./supabase/README.md)

No production migration SQL was applied; production database queries were read-only. No production data was changed, and no commit, push, or deployment was performed. Other worktree changes were not reverted.

## Exact remaining blockers

1. Review and explicitly authorize the out-of-batch files needed by current app calls; do not silently include or baseline any migration.
2. The cancellation migration was corrected locally in Section 11. Its changed checksum is not covered by the existing approval manifest; the corrected SQL must be reviewed and explicitly re-approved before any production dry run or apply.
3. Reconcile the production push schema with the review-only SQL files: the tables/functions exist in the production dump, but their creator scripts are not part of the active migration directory or recorded remote history.
4. The production backup is structurally verified but not restore-tested. A safe full restore needs an isolated Supabase-compatible PostgreSQL environment with `supabase_vault`; the local PostgreSQL 17.12 install lacks it and Docker Engine is unavailable.
5. Review the historical-content discrepancies for seven approved files listed in Section 4. Current hashes match the manifest, but identity with the prior reviewed copies is not established.
6. Complete PostgreSQL catalog and RLS/grant verification before claiming production readiness. The REST verifier does not establish definitions, indexes, constraints, triggers, relationships, policies, or permissions.
7. After resolving scope, SQL, provenance, and restore blockers, produce a fresh isolated dry run for only the explicitly authorized migrations. The current dry run was not executed.

**Stop condition:** No production migrations were applied. Do not apply migrations or change production data until these blockers are cleared and a separate authorized step explicitly proceeds.

## Next safe step

The local cancellation SQL has since been corrected and tested as described in Section 11, but it is not approved by the existing checksum manifest. Do not rerun the migration runner for a dry run or apply migrations yet. First reconcile the production push-schema provenance, review and re-approve the corrected SQL, make an explicit scope decision for the out-of-batch files, and arrange a full restore test in an isolated environment that includes `supabase_vault`. No production apply is authorized by this report.

Sanitized output from the latest run: `C:\Users\SKANTECH\AppData\Local\PremiumCollections\production-preflight\20261207-125553-15676\preflight-report.json`.

## 10. Follow-up investigation — 2026-12-07 13:01 UTC

### Evidence scope

This follow-up did not open a new production connection. Hosted evidence is the fresh migration history and production dump produced by the authenticated 12:55 UTC preflight, including [`production-schema.sql`](<C:/Users/SKANTECH/AppData/Local/PremiumCollections/production-preflight/20261207-125553-15676/backup/production-schema.sql>). The full SQL text of each of the seven out-of-batch files was read from the workspace. Current-application references below describe the checked-in working-tree source; the deployed application version was not independently checked. No SQL was executed, no row contents were inspected, and no production data or schema was changed.

### Seven out-of-batch migrations — complete SQL review

#### `20261202090000_youtube_upcoming_broadcasts.sql`

- **Changes:** Replaces the `live_room_state` YouTube status check with the six-value set `live`, `not_live`, `upcoming`, `ended`, `unverified`, and `unavailable`; replaces `set_live_room_youtube` and `set_live_room_youtube_verification`. Saving a video leaves it `unverified`; a verified result is recorded only for the matching current video.
- **Dependencies/order:** Requires the already-applied `live_room_state` and `audit_logs`; should precede `20261207090000_youtube_readiness_session_epoch.sql`, whose verifier accepts `upcoming` and `unavailable` but does not widen the table check itself.
- **Application need:** **Required by current source.** The backend accepts and sends `upcoming`/`unavailable` YouTube states. The production dump still has the four-value check (`live`, `not_live`, `ended`, `unverified`) and the earlier verifier definition.
- **Safety/security:** Drops and re-adds a check constraint; no table/column drops or row deletes. Existing four valid states are a subset of the new set. Both replacement routines are `SECURITY DEFINER`, pin `search_path` to `pg_catalog, public, pg_temp`, revoke `PUBLIC`/`anon`/`authenticated`, and grant `service_role`. The file has no explicit `BEGIN`/`COMMIT`; confirm the migration executor’s transaction behavior before any future application.

#### `20261202140000_live_room_viewer_moderation_identity.sql`

- **Changes:** Replaces `get_live_room_viewers(uuid)` with a top-100 active-viewer ranking based on customer reaction counts, joined time, and display name; adds `customerId` to each output row.
- **Dependencies/order:** Uses `live_room_viewer_presence.first_seen_at` from already-applied `20261202130000_live_room_viewer_ranking.sql`, plus already-applied customer identities and reactions. If retained, it must precede `20261208090000_live_room_viewer_aggregates.sql`, which replaces the function again.
- **Application need:** No unique final-state requirement: the later aggregate/likes migrations provide viewer identity and ranking data. It is an intermediate ranking implementation, not a separate table or current app dependency.
- **Safety/security:** No direct data mutation, DDL, RLS, or customer data change. It is `SECURITY DEFINER`, fixed-search-path, and executable only by `service_role`. Applying it after the newer aggregate migration would regress the viewer RPC to the older presence/reaction-count implementation.

#### `20261202150000_live_share_events.sql`

- **Changes:** Creates `live_share_events` with an index, a cascading FK to `live_session_history`, and a nullable customer FK that becomes null if a customer identity is deleted. Enables RLS, revokes browser/public access, and grants `service_role` select/insert.
- **Dependencies/order:** Requires the already-applied `live_session_history` and `customer_identities`; no later migration depends on it.
- **Application need:** **Not evidenced as required.** Current sharing UI generates/share-links through browser controls; no backend call or SQL reference to `live_share_events` was found.
- **Safety/security:** The migration itself creates an empty table and does not delete existing customer/session rows. Future deletion of a session cascades its share-event rows; customer deletion preserves events but nulls `customer_id`. RLS is enabled and direct browser access is revoked. This adds an unused data surface and should not be approved solely because the file is pending.

#### `20261202160000_live_session_pinned_text_position.sql`

- **Changes:** Drops the old four-argument `set_live_session_pinned_text` RPC and creates a five-argument version with a top/bottom position. On invocation, it deactivates prior pinned/active overlays for that session and optionally inserts the new pinned text, with an audit row.
- **Dependencies/order:** Requires the already-applied live-room state, overlays, and audit tables; it is the intermediate signature transition before `20261204020000_live_overlay_size_positions_and_timed_mutes.sql`, which drops this five-argument form and creates the current six-argument form.
- **Application need:** The intermediate form is superseded, but the transition is useful: current backend calls send both `p_position` and `p_text_size`. The production dump currently shows only the original four-argument function. The final six-argument function migration is required for current calls; this older step removes the four-argument overload before the later replacement.
- **Safety/security:** The migration itself deletes no table data. Its function changes overlay state only when called. It is `SECURITY DEFINER`, uses a fixed search path, revokes browser/public execution, grants only `service_role`, and reloads PostgREST schema.

#### `20261203010000_live_reaction_rose_rpc.sql`

- **Changes:** Replaces `create_live_reaction` to validate and accept the rose emoji in addition to the prior reactions; writes the reaction and audits owner/developer reactions.
- **Dependencies/order:** Requires the already-applied room state, reaction table, and audit log. The already-applied `20261202120000_live_presence_follows_and_roses.sql` widened the table constraint to allow rose; this migration updates the RPC validation to match it.
- **Application need:** **Required by current source.** The customer UI/backend sends `🌹`, while the production function captured in the dump still accepts only the original four emojis.
- **Safety/security:** Does not bulk-change or delete existing reactions. It is transactional, `SECURITY DEFINER`, fixed-search-path, and executable only by `service_role`.

#### `20261204010000_shared_live_pause_control.sql`

- **Changes:** Adds `live_room_state.session_paused` defaulting false, creates a trigger that resets pause state when the session changes or stops being live, and creates `set_live_room_session_paused`.
- **Dependencies/order:** Requires already-applied live-room state and audit logs. Its final-state behavior is superseded by `20261206090000_durable_youtube_readiness.sql` and `20261207090000_youtube_readiness_session_epoch.sql`, which add/refine the same pause column, trigger, and RPC. If this file remains in the tracked pending migration sequence, it must run before those later files; otherwise a future run could overwrite the newer RPC definition.
- **Application need:** Pause/resume is required, but this particular older implementation is not required if the later approved implementations are applied and the old migration is formally retired from the active sequence.
- **Safety/security:** No direct customer-data deletion; the trigger resets only pause state on future session updates. The pause RPC is `SECURITY DEFINER` with `search_path = public` (weaker than the later fixed `pg_catalog, public, pg_temp` setting), although execution is revoked from browser/public roles and granted to `service_role`. The approved `20261208110000_harden_security_definer_routines.sql` later hardens this routine when applied after it.

#### `20261204020000_live_overlay_size_positions_and_timed_mutes.sql`

- **Changes:** Adds `live_session_overlays.text_size` (existing rows receive default 20), expands allowed overlay positions to nine positions, adds nullable `live_customer_moderation.muted_until`, replaces pinned-text RPC with a six-argument form accepting text size, and replaces moderation RPC with an eight-argument form accepting 5/15/30/60-minute mutes.
- **Dependencies/order:** Requires the already-applied overlay and moderation tables, room state, and audit logs. It follows the five-argument function from `20261202160000_live_session_pinned_text_position.sql`; its function-drop is specifically for that five-argument signature.
- **Application need:** **Required by current source.** Backend sends `p_text_size` and `p_mute_duration_minutes`; the production dump shows the old four-argument pinned-text RPC and seven-argument moderation RPC, so current calls do not match production signatures.
- **Safety/security:** Transactional. No tables or customer rows are deleted. The added `text_size` gets a default of 20 and `muted_until` is null for existing moderation records. The widened position check includes the old valid positions. Both RPCs use a fixed search path and only `service_role` can execute them. Their intended future calls update overlay/moderation records and audit those changes.

### All 16 pending versions mapped to current application needs

| Version / file | Application mapping and sequencing |
|---|---|
| `20261202090000` — [`youtube_upcoming_broadcasts.sql`](./supabase/migrations/20261202090000_youtube_upcoming_broadcasts.sql) | Required for current upcoming/unavailable YouTube statuses; before `20261207090000`. |
| `20261202140000` — [`live_room_viewer_moderation_identity.sql`](./supabase/migrations/20261202140000_live_room_viewer_moderation_identity.sql) | Intermediate viewer RPC; superseded by `20261208090000` and later `20261208130000`; if retained, apply before them. |
| `20261202150000` — [`live_share_events.sql`](./supabase/migrations/20261202150000_live_share_events.sql) | No current database call site found; optional share analytics table with session-delete cascade. |
| `20261202160000` — [`live_session_pinned_text_position.sql`](./supabase/migrations/20261202160000_live_session_pinned_text_position.sql) | Intermediate pinned-text signature; before `20261204020000` to remove the old four-argument overload cleanly. |
| `20261203010000` — [`live_reaction_rose_rpc.sql`](./supabase/migrations/20261203010000_live_reaction_rose_rpc.sql) | Required for the current rose reaction RPC. |
| `20261204010000` — [`shared_live_pause_control.sql`](./supabase/migrations/20261204010000_shared_live_pause_control.sql) | Pause implementation is superseded by `20261206090000`/`20261207090000`; if retained, run before them or formally retire it. |
| `20261204020000` — [`live_overlay_size_positions_and_timed_mutes.sql`](./supabase/migrations/20261204020000_live_overlay_size_positions_and_timed_mutes.sql) | Required for current pinned-text size/position and timed-mute RPC signatures. |
| `20261206090000` — [`durable_youtube_readiness.sql`](./supabase/migrations/20261206090000_durable_youtube_readiness.sql) | Required readiness table/RPCs, pause state, connection generation; precedes `20261207090000` and `20261208100000`. |
| `20261207090000` — [`youtube_readiness_session_epoch.sql`](./supabase/migrations/20261207090000_youtube_readiness_session_epoch.sql) | Required readiness epochs and current session/readiness/pause RPC definitions; depends on `20261206090000`. |
| `20261207130000` — [`cancel_ended_live_session_push.sql`](./supabase/migrations/20261207130000_cancel_ended_live_session_push.sql) | Current backend calls cancellation, but this file has blocking status/constraint and cascading-deletion defects described below; do not apply as written. |
| `20261208090000` — [`live_room_viewer_aggregates.sql`](./supabase/migrations/20261208090000_live_room_viewer_aggregates.sql) | Adds/backfills per-customer live viewer aggregates; depends on applied presence, identity, and reaction tables; precedes `20261208120000`/`08130000`. |
| `20261208100000` — [`live_message_idempotency.sql`](./supabase/migrations/20261208100000_live_message_idempotency.sql) | Required by current comment request IDs and pause-aware posting; depends on `session_paused` from `20261206090000`. |
| `20261208110000` — [`harden_security_definer_routines.sql`](./supabase/migrations/20261208110000_harden_security_definer_routines.sql) | Security hardening for allow-listed `SECURITY DEFINER` RPCs; should follow the final definitions it hardens. |
| `20261208120000` — [`live_room_dashboard_viewer_presence.sql`](./supabase/migrations/20261208120000_live_room_dashboard_viewer_presence.sql) | Required for owner/developer dashboard presence and combined viewer output; depends on viewer aggregates from `20261208090000`. |
| `20261208130000` — [`live_room_viewer_like_leaderboard.sql`](./supabase/migrations/20261208130000_live_room_viewer_like_leaderboard.sql) | Required current like counts/leaderboard; depends on viewer aggregates and dashboard presence (`20261208090000`, `20261208120000`). |
| `20261208140000` — [`page_live_messages_rpc.sql`](./supabase/migrations/20261208140000_page_live_messages_rpc.sql) | Not currently required: the authenticated production contract check found the RPC present, stable, fixed-search-path, and service-role-only. It remains a pending local version and needs an explicit history disposition. |

### Ten applied migrations — effect summary

The versions below were reported as applied in the fresh production migration history. Effects are summarized from their matching local SQL files; the history proves the version records, not that every live object still has its intended definition.

| Version / file | Main effect |
|---|---|
| `20261130010209` — [`customer_identities.sql`](./supabase/migrations/20261130010209_customer_identities.sql) | Creates locally-identified TikTok customer records, device-token hash uniqueness, index, RLS, and service-role access. |
| `20261130012200` — [`shared_live_operations.sql`](./supabase/migrations/20261130012200_shared_live_operations.sql) | Creates core room/session history, comments, reactions, claims, announcements, business settings, audit log, and service-role RPC foundation. |
| `20261130023000` — [`live_announcements_and_session_overlays.sql`](./supabase/migrations/20261130023000_live_announcements_and_session_overlays.sql) | Adds payment/announcement overlay fields and session overlays; adds admin overlay/settings RPCs and session-end overlay deactivation trigger. |
| `20261130024000` — [`youtube_live_verification.sql`](./supabase/migrations/20261130024000_youtube_live_verification.sql) | Adds YouTube status/verified-at fields and the initial YouTube connection/session procedures. |
| `20261130225500` — [`youtube_saved_links_unverified.sql`](./supabase/migrations/20261130225500_youtube_saved_links_unverified.sql) | Resets previously saved `live` states to `unverified`, clears verification timestamps, and adjusts connection routines to avoid trusting stale status. |
| `20261130231000` — [`purchase_claim_sizes_and_colours.sql`](./supabase/migrations/20261130231000_purchase_claim_sizes_and_colours.sql) | Adds claim size/colour fields and replaces the claim-update RPC while preserving existing claims with defaults. |
| `20261201000000` — [`live_session_text_and_viewer_moderation.sql`](./supabase/migrations/20261201000000_live_session_text_and_viewer_moderation.sql) | Adds customer moderation state and the original pinned-text/moderation RPCs. |
| `20261201090000` — [`youtube_data_api_verification.sql`](./supabase/migrations/20261201090000_youtube_data_api_verification.sql) | Expands YouTube verification to `not_live` and adds the verification RPC; its current status set is still narrower than the app now sends. |
| `20261202120000` — [`live_presence_follows_and_roses.sql`](./supabase/migrations/20261202120000_live_presence_follows_and_roses.sql) | Adds customer live presence/follows, viewer heartbeat/count/follow RPCs, and rose to the reaction table check; heartbeat removes expired presence rows. |
| `20261202130000` — [`live_room_viewer_ranking.sql`](./supabase/migrations/20261202130000_live_room_viewer_ranking.sql) | Adds `first_seen_at` and the initial top-100 reaction-ranked viewer RPC. |

### Additional schema-history and push-cancellation findings

The production dump confirms current definitions that are incompatible with calls in the current source:

- `live_room_state_youtube_status_check` contains only `live`, `not_live`, `ended`, and `unverified`; the current backend accepts `upcoming` and `unavailable`.
- Production `create_live_reaction` still rejects `🌹`, while current source sends it.
- Production `set_live_session_pinned_text` has four arguments; current source sends six arguments including position and text size.
- Production `set_live_customer_moderation` has seven arguments; current source sends eight including mute duration.

The push cancellation migration has multiple blocking problems:

1. The production `push_notification_deliveries_status_check` currently allows `expired`. `20261207130000_cancel_ended_live_session_push.sql` drops that constraint and recreates it without `expired`. If any current delivery row is `expired`, adding the new check will fail; even if none are, the existing `claim_push_notification_deliveries` routine sets rows to `expired`, so later expiration processing will violate the new check.
2. The existing `push_notification_deliveries_check3` requires `completed_at` to be non-null exactly for `delivered`, `permanently_failed`, or `expired`. The cancellation function sets `status = 'cancelled'` and `completed_at = now()` but does not update this constraint. The update therefore violates the existing check for pending/processing/retryable rows.
3. For `processing` rows, the existing check also requires lease fields to be cleared whenever status is not `processing`; the cancellation update does not clear `lease_token` or `lease_expires_at`. That also makes cancellation fail for leased rows.
4. The cancellation function deletes `push_session_notifications`. Production FKs cascade from that marker to `push_notification_runs`, then from runs to `push_notification_deliveries`, so successful cancellation would immediately delete the run and delivery history. This conflicts with the review-only retention design, which retains markers for a configurable 30 days.
5. The migration adds only a future session-end trigger; it does not backfill cancellations for already-ended sessions that still have pending deliveries.

These findings describe the migration contents inspected during the authenticated preflight. The local-only correction and tests are recorded in Section 11; the corrected file has not been applied to production and its new checksum has not been approved.

The schema provenance is also incomplete. Production contains `push_subscriptions`, `push_session_notifications`, `push_notification_runs`, and `push_notification_deliveries`, and the 12:55 dependency probe found the required relations present. The production dump also contains `live_claim_status_history`, `live_data_retention_settings`, `database_cleanup_runs`, `page_live_messages`, and `record_dashboard_auth_event`. However, the active `supabase/migrations` directory contains no applied migration that creates the push tables/base queue RPCs or the review-phase cleanup/audit objects; `page_live_messages` has a pending supplemental migration, but the live function already exists. Related SQL exists only under `supabase/review`:

- [`20261130015000_phase_2_follow_up.sql`](./supabase/review/20261130015000_phase_2_follow_up.sql) creates the subscription/marker and retention structures.
- [`20261130020000_push_notification_delivery_lifecycle.sql`](./supabase/review/20261130020000_push_notification_delivery_lifecycle.sql) creates the delivery runs/deliveries and enqueue/claim/complete/summary RPCs.
- [`20261203020000_cancel_ended_live_session_push.sql`](./supabase/review/20261203020000_cancel_ended_live_session_push.sql) is an older review-only cancellation proposal, not an active migration. It also does not update the `completed_at` check for `cancelled`, so it is not a safe drop-in replacement.

These review files are absent from the fresh remote migration-version list. The objects exist in the production dump, but their creation provenance and migration-ledger treatment are unresolved. The active pending `20261208140000_page_live_messages_rpc.sql` duplicates an RPC already supplied by review-only SQL and verified on production. Do not run review-folder SQL or manually repair migration history.

### Backup restore root cause and safe test availability

The restore error is a **destination-environment extension limitation**, not evidence that the production dump omitted the extension. The dump contains `CREATE EXTENSION IF NOT EXISTS supabase_vault WITH SCHEMA vault` and the `vault` schema. The isolated destination was the local PostgreSQL 17.12 installation at `C:\Users\SKANTECH\AppData\Local\Programs\PostgreSQL\17.12`; its `share\extension` directory has no `supabase_vault.control`, which is why `pg_restore` reported `extension "supabase_vault" is not available`.

Docker CLI is installed, but `supabase status` cannot reach the Docker Desktop Linux Engine, so there is no running local Supabase-compatible database available for the restore test. A safe full test is possible in principle only after an isolated Supabase-compatible PostgreSQL environment with the required extension is available. The archive includes the Vault schema/data and must be treated as sensitive: use an isolated, access-restricted environment, do not expose it to the network, and do not restore over production. Excluding Vault could allow a partial structural experiment but would not verify the full backup and must not be reported as a successful full restore. No local or production restore was attempted in this follow-up.

### Smallest safe sequence — recommendation, not authorization

The **functional minimum indicated by current source** is `20261202090000`, `20261203010000`, and `20261204020000`, followed in timestamp/dependency order by the eight approved migrations (with `20261207130000` corrected and re-reviewed first). `20261202160000` is the predecessor that removes the old four-argument pinned-text routine before the six-argument routine is installed. `20261208140000` is not functionally needed because the secure production pagination RPC already exists.

That functional minimum is **not safe to execute as the repository currently stands**: `20261202140000` and `20261204010000` remain earlier pending definitions that could later overwrite newer RPC behavior if left in the active migration tree; `20261202150000` is unused and adds a new cascade-bearing table; `20261202160000` should precede `20261204020000`; `20261208140000` remains pending despite an equivalent secure live RPC; and the production schema has review-only objects absent from the canonical migration history. The cancellation migration's original defects were fixed locally in Section 11, but the new checksum is not approved. A safe release plan must explicitly approve the needed files, decide whether to retain or formally retire the superseded/unused pending files, reconcile the review-only schema baseline without manual history edits, and pass an isolated full restore plus a fresh exact dry run.

If retaining all 26 SQL files as the active migration stream, the ledger-safe candidate is all 16 pending versions in timestamp order, with `20261207130000` corrected and `20261208140000` explicitly dispositioned. If a smaller feature-only batch is desired, the excluded earlier migrations must first be formally retired from the active migration stream so a later normal CLI run cannot apply them out of order. Neither option is authorized by this investigation.

**Recommendation:** do not apply any migration now. Resolve those review decisions, approve the corrected push SQL, and reconcile the push baseline before running a corrected, approved, version-ordered batch through the fail-closed preflight. The seven files have not been added to the approved batch, no migration history was altered, and no production changes were made.

## 11. Local repair preparation — 2026-12-07

### Scope and production boundary

This section records local-only work based on the 12:55 UTC preflight evidence and checked-in source. No connection to production was made in this task, no production SQL or migration history was changed, and no deployment or commit was performed. The authenticated preflight results above remain historical evidence; they were not refreshed here.

### Corrected cancellation migration

Changed file: [`20261207130000_cancel_ended_live_session_push.sql`](./supabase/migrations/20261207130000_cancel_ended_live_session_push.sql).

Exact SQL changes:

1. Added fail-fast preconditions for the live-session, notification-marker, run, and delivery tables and the delivery lease/completion columns.
2. Kept `expired` in the delivery status check and added `cancelled`; the other existing statuses remain allowed.
3. Replaced the completion check with the same strict terminal-state equivalence, now including `cancelled`: `delivered`, `permanently_failed`, `expired`, and `cancelled` require `completed_at`; nonterminal statuses require it to be null.
4. On cancellation, set `completed_at`, clear `lease_token` and `lease_expires_at`, and leave failure details and delivery timestamps untouched. This keeps the processing-lease, delivery-time, and completion checks consistent.
5. Complete a pending/processing run only after no pending, processing, or retryable deliveries remain.
6. Require the target session to exist and already be ended. The session-end trigger invokes the same function after the transition.
7. Added a version-ordered backfill for already-ended sessions with pending, processing, or retryable deliveries.
8. Removed marker deletion. Retention remains responsible for marker deletion; the existing marker → run → delivery cascade is not changed, so cancellation no longer erases linked delivery history.

The trigger uses the invariant-preserving update directly rather than swallowing database errors. A failure caused by pre-existing data that violates the new constraints will fail the migration transaction before the trigger is installed; it will not silently mark cancellation successful.

**Approval gate:** the repaired migration's exact checksum was explicitly approved and recorded in the manifest at 13:40:34 UTC (see Section 12). That approval remains limited to this file and does not authorize applying migrations or expanding the batch.

### Regression and compatibility tests

| Validation | Result |
|---|---|
| `npm run test:migrations` | Passed: 26 migrations applied in disposable PGlite; 0 failures. Regression checks cover ended-session backfill, pending/processing/retryable cancellation, expired/delivered/permanently-failed preservation, cleared leases, completion constraints, retained markers/deliveries/audit rows, session-end trigger success, and cancellation RPC signature/grants. |
| `npm run test:push-cancellation-postgres` | Passed on **native PostgreSQL 17.12** using a temporary loopback-only cluster. The test applied all prior active migrations, then the fixture and repaired migration; all cancellation assertions passed. |
| `npm run verify:migrations` | Passed: local order remains 26 migrations and the currently configured 16-version proposal. |
| `npm run parse:sql -- supabase/migrations/20261207130000_cancel_ended_live_session_push.sql` | Passed. |
| `npm run lint` | Passed. |
| `npm run test:backend` | Passed: 211 tests, 0 failures. |
| Targeted live-operation and push tests | Passed: 39 tests, 0 failures. |

PGlite results are PostgreSQL-compatible disposable-runtime evidence, not hosted-database evidence. The cancellation constraints, triggers, cascade-preservation assertions, and end-session update were also executed against native PostgreSQL 17.12. No production object definition or behavior has been tested by these local runs.

The migration test suite checks ten key signatures for YouTube verification/readiness, pause/session controls, comments, reactions, pinned text, moderation, pagination, and push cancellation; those signatures match the checked-in call contracts. This is not a complete signature audit of every RPC listed by `DatabaseControlCentre`. The push enqueue/claim/complete/summary routines and several phase-2 administration/auth RPCs remain sourced only from review SQL, so their production catalog signatures and definitions remain unverified. Complete all-RPC verification is still blocked on the schema-provenance comparison.

The repaired migration's SHA-256 is `af2325ccf31cc09e929b5d2ae7051faff1ba5b78cb488e7e81878b901afade82`; the manifest records this as the explicitly approved checksum, with its prior value and limited approval scope in `checksumApprovalHistory`.

### Definitive version-ordered scope proposal

Keep all existing migration files in the canonical active stream. Superseded or currently unnecessary files are **not deleted or archived**: deleting them or reusing their versions would change fresh-install results and create Supabase CLI history drift. Their application dispositions are:

| Order | Migration file | Disposition |
|---:|---|---|
| 1 | `20261202090000_youtube_upcoming_broadcasts.sql` | Required for current `upcoming`/`unavailable` statuses. |
| 2 | `20261202140000_live_room_viewer_moderation_identity.sql` | Transitional viewer RPC, superseded later by viewer aggregates/likes; retain and run before those replacements if preserving the current sequence. |
| 3 | `20261202150000_live_share_events.sql` | Not used by current application source; retain in canonical history unless a separately approved retirement plan accepts the schema/history impact. |
| 4 | `20261202160000_live_session_pinned_text_position.sql` | Required signature transition: removes the old four-argument overload and supplies the five-argument form dropped by the next migration. |
| 5 | `20261203010000_live_reaction_rose_rpc.sql` | Required for the rose reaction sent by current source. |
| 6 | `20261204010000_shared_live_pause_control.sql` | Superseded pause implementation; retain before the durable readiness migrations that replace its behavior. |
| 7 | `20261204020000_live_overlay_size_positions_and_timed_mutes.sql` | Required for current six-argument pinned-text and eight-argument moderation calls. |
| 8 | `20261206090000_durable_youtube_readiness.sql` | Approved readiness base and pause/session structures. |
| 9 | `20261207090000_youtube_readiness_session_epoch.sql` | Approved readiness epoch and final readiness/session routines; follows order 8. |
| 10 | **Proposed new `20261207120000_push_notification_lifecycle_baseline.sql`** | Not created or approved. See provenance proposal below; it must precede cancellation and establish a reproducible push schema without blindly replacing production objects. |
| 11 | `20261207130000_cancel_ended_live_session_push.sql` | Locally corrected above; requires renewed checksum review/approval and the push baseline at order 10. |
| 12 | `20261208090000_live_room_viewer_aggregates.sql` | Approved viewer aggregation and identity base. |
| 13 | `20261208100000_live_message_idempotency.sql` | Approved comment request-id and pause-aware posting behavior. |
| 14 | `20261208110000_harden_security_definer_routines.sql` | Approved hardening after the definitions it targets. Later viewer migrations supply their own fixed search path and restricted grants. |
| 15 | `20261208120000_live_room_dashboard_viewer_presence.sql` | Approved owner/developer presence; depends on viewer aggregates. |
| 16 | `20261208130000_live_room_viewer_like_leaderboard.sql` | Approved likes/leaderboard; follows dashboard presence. |
| 17 | `20261208140000_page_live_messages_rpc.sql` | Supplemental version. The current production RPC was found, but this file remains necessary to reproduce the current contract on a fresh install; compare the exact live definition before replacing it. |

The 16 existing pending migrations remain in timestamp order as listed. The proposed baseline is an additional new version, not a way to rewrite the 10 applied or 16 pending remote records. `20261202140000`, `20261204010000`, and `20261202150000` are not added to the original eight-file production authorization by this report; they remain unresolved for the fail-closed production runner. Because they are earlier than approved migrations, a selective production batch must not bypass them or leave them active to be applied later out of order. Resolve this through a separately approved canonical-scope decision before any CLI dry run.

### Push-schema provenance reconciliation proposal

Production schema evidence shows the push tables, queue functions, retention tables, and audit/cleanup objects even though their creator scripts are in `supabase/review` and their versions are absent from fresh remote history. The supplied dump confirms object presence and some definitions, but no new complete catalog comparison or restore was performed in this task.

Do **not** move the review scripts under their old timestamps, run them with `IF NOT EXISTS` as a substitute for verification, or use `supabase migration repair` to claim an unrecorded migration ran. Those actions could silently accept incompatible existing objects or falsify historical provenance.

Proposed reconciliation:

1. Obtain a full isolated restore in a compatible Supabase PostgreSQL environment. Compare every relevant table column/default, check, index, FK action, trigger, RLS/grant, and push function signature/definition against the review SQL and current backend call contracts.
2. After that comparison is reviewed, author a **new forward version** before `20261207130000` (the proposed slot is `20261207120000_push_notification_lifecycle_baseline.sql`). It must be the canonical source for fresh installations, create only genuinely missing objects, and fail closed on an existing object whose shape/definition differs. It must preserve the retention cascade and all queue/audit rows; it must not drop objects or migrate history by assertion alone.
3. Run that migration normally and let Supabase record the new version only when it actually executes successfully. This records a real reconciliation event without pretending the review files were applied under old versions. Obtain separate approval for this new migration and the expanded ordered batch before any production run.
4. Keep the review SQL files as historical source material until the canonical migration and catalog diff are reviewed. Do not modify production configuration or extension state to make restoration pass.

This is a proposal, not an implemented migration. The exact live-vs-review definition comparison and a new baseline SQL file remain blockers; the cancellation migration's precondition intentionally stops if the base push tables are absent.

### Vault-compatible restore plan

The local native PostgreSQL 17.12 installation cannot restore the complete dump because it lacks `supabase_vault.control`. Docker CLI is present but Docker Desktop's Linux Engine was unavailable during this task. The [official Supabase CLI guide](https://supabase.com/docs/guides/local-development/cli/getting-started) says the local Supabase stack runs in Docker; the [Vault guide](https://supabase.com/docs/guides/database/vault) confirms Vault is a Supabase PostgreSQL extension and that backups contain its encrypted secret data.

Next safe restore path: make Docker Desktop's Linux Engine available, use an isolated local Supabase CLI project/configuration and compatible database image, confirm `supabase_vault` is available there, then restore the archive into a loopback-only disposable database and verify the full object/data structure. No `supabase/config.*` file was found in the workspace, so the isolated restore will also need its own local CLI configuration. This task did not start Docker, initialize Supabase config, restore the dump, inspect Vault row values, or alter production extensions. The backup remains **not restore-tested**.

### Current readiness and blockers

**Production is not ready for a new approved dry run.** The corrected SQL changes a manifest-pinned checksum; the seven out-of-batch migrations remain outside the approved eight; the push schema still has no canonical tracked provenance; the proposed baseline is not implemented or approved; the full backup restore remains unverified; and a complete signature audit of every required application RPC remains outstanding. No production migration has been applied by this task.

The next safe step is review of the corrected migration and its new hash, followed by catalog reconciliation and explicit approval of the complete version-ordered scope. Only after a Vault-compatible full restore and renewed exact checksums/history gates should a fresh read-only preflight/dry run be attempted.

## 12. Readiness follow-up — 2026-12-07 13:38 UTC

### Scope and production boundary

This follow-up used the existing production backup created at **2026-12-07 12:56:15 UTC**, checked-in SQL, and application source. It did not open a new production connection. No production SQL, data, extensions, configuration, migration history, or deployment was changed. No migration dry run was performed.

### Corrected migration checksum — approval recorded

The repaired `20261207130000_cancel_ended_live_session_push.sql` currently hashes to:

```text
af2325ccf31cc09e929b5d2ae7051faff1ba5b78cb488e7e81878b901afade82
```

The initial checksum comparison found the earlier value in the manifest:

```text
d3fd71c5ae6c8a4b3dd8eaf6af91dcce201bb3ee9b4059757c117da958875956
```

The owner explicitly approved this exact checksum update on 2026-12-07 at 13:40:34 UTC. The manifest now pins the new hash and records the old/new values, approval time, approver, and scope in `checksumApprovalHistory`. This approval covers only the local checksum record for this migration; it does not authorize applying migrations, connecting for a production mutation, or expanding the approved batch.

### Full isolated backup restoration

The existing archive was restored successfully in the already-cached `supabase/postgres:17.12.0.002` image. The image reported PostgreSQL 17.12 and `supabase_vault` 0.3.2 as an available extension. The restore container used Docker `--network none`, published no ports, and mounted the restricted backup directory read-only. The target was a fresh local `restore_verification` database; no production endpoint was used.

The archive passed `pg_restore --exit-on-error` and completed without restore errors after local-only bootstrap of the Supabase-managed roles. Specifically, the image did not include `supabase_realtime_admin`, so a `NOLOGIN` placeholder was created in the disposable cluster; `postgres` was made superuser in that same cluster to permit restoration of the dump's superuser-owned event-trigger function. Those role changes were local to the disposable container. The container was removed after verification.

Verification results:

- The archive listed **61 TABLE DATA entries**; the complete restore exited successfully.
- `supabase_vault` was installed in the restored database at version **0.3.2**.
- The restored database contained 20 public tables and 39 public functions.
- The snapshot contained 6 push subscriptions, 4 notification markers, 4 runs, and 0 delivery rows. The `vault.secrets` view returned a count of 0; no Vault secret values were read.
- SHA-256 values for the archive, schema SQL, and data SQL still match Section 6.
- The runner created the archive using `pg_dump --no-owner --no-privileges`; the archive contains no ACL entries. Consequently, this restore verifies the included DDL, extension, and data, but **does not verify production grants/privileges**. Do not infer live ACL state from the restored role grants.

The earlier `supabase_vault` error was a local destination-image limitation, not a production extension change. That restore blocker is now resolved for this archived backup. The archive remains a 2026-12-07 snapshot, not fresh live verification.

### Push-schema provenance reconciliation

The restored catalog and schema archive provide object-level correspondence with the review SQL:

| Existing object(s) in the production snapshot | Matching checked-in SQL source | Evidence and limitation |
|---|---|---|
| `push_subscriptions`, `push_session_notifications` | `supabase/review/20261130015000_phase_2_follow_up.sql` | Columns, defaults, unique/check constraints, indexes, and the `live_session_history` foreign key with `ON DELETE RESTRICT` correspond to the review definition. |
| `push_notification_runs`, `push_notification_deliveries` | `supabase/review/20261130020000_push_notification_delivery_lifecycle.sql` | Columns, indexes, status/lease/completion checks, and foreign-key actions correspond. The marker-to-run and run-to-delivery foreign keys use `ON DELETE CASCADE`; the subscription foreign key uses `ON DELETE SET NULL`. The current status check includes `expired`, but not `cancelled`. |
| Enqueue, claim, completion, and delivery-summary routines, plus `live_session_push_notification_enqueue` | `supabase/review/20261130020000_push_notification_delivery_lifecycle.sql` | The snapshot has the expected routine names/signatures and the insert trigger. The backup omits ACL records, so execution grants are not verified by this archive. |
| `live_claim_status_history`, `live_data_retention_settings`, `database_cleanup_runs`, `page_live_messages`, `record_dashboard_auth_event`, retention/cleanup and diagnostic RPCs | `supabase/review/20261130015000_phase_2_follow_up.sql`; `page_live_messages` is also in local migration `20261208140000_page_live_messages_rpc.sql` | The objects/signatures are present in the snapshot and the corresponding SQL source is available. The supplemental active migration would replace the existing pagination routine and set its grants when executed. |
| `cancel_push_notification_run` and its session-end trigger | Repaired local migration `20261207130000_cancel_ended_live_session_push.sql`; older proposal in `supabase/review/20261203020000_cancel_ended_live_session_push.sql` | The cancellation RPC is **absent** from the archived production catalog. The older review proposal is not an adequate replacement; the repaired active migration is the candidate source. |

This establishes correspondence by object names, table definitions/constraints, trigger, and routine signatures. It does **not** prove which historical deployment created the objects: the two review-file versions are absent from the migration ledger, and the archive contains no creator metadata. Do not describe those review SQL files as applied migrations.

Safe adoption strategy at the time of this 13:38 UTC report: add a new forward, versioned baseline before `20261207130000` (the proposed slot was `20261207120000_push_notification_lifecycle_baseline.sql`). The local implementation and validation are documented in Section 13. That later local work did not approve the migration for production or change migration history.

### Migration order and RPC-signature evidence

The archive catalog was queried after restoration and compared with the current 45-name application RPC inventory in `backend/src/databaseControlCentre.js`. In this historical production snapshot, 9 required RPC names are absent:

```text
cancel_push_notification_run
get_live_room_summary
get_live_room_youtube_readiness
heartbeat_live_room_dashboard_viewer
invalidate_live_room_youtube_readiness
leave_live_room_dashboard_viewer
record_live_room_viewer_likes
report_live_room_youtube_readiness
set_live_room_session_paused
```

The snapshot also has at least four present routines whose signatures do not match current application contracts:

| RPC | Snapshot signature | Current application contract |
|---|---|---|
| `set_live_room_session` | 4 arguments: `(boolean, text, text, text)` | 5 arguments: `(boolean, text, text, text, bigint)` |
| `create_live_message` | 6 arguments: `(uuid, uuid, text, text, text, text)` | 7 arguments, with the final client request ID `uuid` |
| `set_live_session_pinned_text` | 4 arguments: `(uuid, text, text, text)` | 6 arguments, including position and text size |
| `set_live_customer_moderation` | 7 arguments | 8 arguments, including mute duration |

The corrections are already represented in the local sequence: `20261202090000` handles current YouTube status values; `20261202160000` and `20261204020000` provide the pinned-text transition and final pinned-text/moderation signatures; `20261206090000` and `20261207090000` provide pause/readiness/session-epoch routines; `20261208100000` adds message idempotency; `20261208120000` provides dashboard presence and summary; `20261208130000` provides viewer-like routines; and the repaired `20261207130000` provides cancellation. The archive is evidence of the old snapshot, not evidence that these pending changes have since been applied.

Keep all existing local migration files in timestamp order; do not delete, archive, or mark any version applied. The candidate full sequence for a new controlled batch is:

1. `20261202090000_youtube_upcoming_broadcasts.sql`
2. `20261202140000_live_room_viewer_moderation_identity.sql`
3. `20261202150000_live_share_events.sql`
4. `20261202160000_live_session_pinned_text_position.sql`
5. `20261203010000_live_reaction_rose_rpc.sql`
6. `20261204010000_shared_live_pause_control.sql`
7. `20261204020000_live_overlay_size_positions_and_timed_mutes.sql`
8. `20261206090000_durable_youtube_readiness.sql`
9. `20261207090000_youtube_readiness_session_epoch.sql`
10. **Proposed, not yet created:** `20261207120000_push_notification_lifecycle_baseline.sql`
11. `20261207130000_cancel_ended_live_session_push.sql`
12. `20261208090000_live_room_viewer_aggregates.sql`
13. `20261208100000_live_message_idempotency.sql`
14. `20261208110000_harden_security_definer_routines.sql`
15. `20261208120000_live_room_dashboard_viewer_presence.sql`
16. `20261208130000_live_room_viewer_like_leaderboard.sql`
17. `20261208140000_page_live_messages_rpc.sql`

The 16 existing pending versions in the repository, plus the new baseline, are not the original eight-file authorization. This sequence is a technical ordering recommendation only; it does not authorize expanding the approved batch. The current fail-closed runner and manifest still do not accept this full sequence. The baseline is now a local file, but is not included in the authorized batch.

### Exact remaining gates before a new production dry run

1. Review and explicitly approve the new baseline checksum and its scope; it is not in the approval manifest.
2. Explicitly approve the full ordered batch or document a disposition for every out-of-batch pending version. Only then update the fail-closed runner/manifest to the exact approved set; do not silently omit, retire, or mark any version applied.
3. Before any dry run, authenticate locally and fetch fresh production history; the 12:55 history and 12:56 backup are historical snapshots. Require a clean exact-history gate and report the dry-run plan without applying anything.

The backup restore blocker is resolved for the archived backup and the repaired migration checksum is approved locally. Production is **not** certified fully migrated or ready for application use: the archived snapshot is missing required routines and has incompatible signatures, the migration scope is not yet authorized, and current live history/ACLs have not been freshly checked. No production changes were made.

## 13. Local push-schema baseline implementation and validation

### Scope and production boundary

This implementation was performed locally only. It did not connect to Supabase, run the approved migration runner, change production schema/data/extensions/history, or deploy. The prior authenticated history and Vault-compatible restore remain historical evidence; they were not refreshed or repeated for this task.

### Files changed for this task

- [`supabase/migrations/20261207120000_push_notification_lifecycle_baseline.sql`](./supabase/migrations/20261207120000_push_notification_lifecycle_baseline.sql) — new forward-only baseline, ordered immediately before the repaired cancellation migration.
- [`backend/scripts/push-cancellation-test-fixture.js`](./backend/scripts/push-cancellation-test-fixture.js) — uses baseline-created objects and adds workflow/adoption fixtures.
- [`backend/scripts/test-migrations-pglite.js`](./backend/scripts/test-migrations-pglite.js) — validates clean installation, idempotent re-run, required RPC signatures/overload counts, and security contracts.
- [`backend/scripts/test-push-cancellation-postgres.js`](./backend/scripts/test-push-cancellation-postgres.js) — validates adoption and preserved rows using native PostgreSQL 17.12.
- [`backend/scripts/verify-migration-order.js`](./backend/scripts/verify-migration-order.js) — verifies the full local candidate dependency order without changing batch authorization.
- This report.

The existing [`supabase/production-migration-batch.json`](./supabase/production-migration-batch.json) and [`supabase/production-migration-approval-manifest.json`](./supabase/production-migration-approval-manifest.json) were not changed for this task.

### Baseline behavior and safety checks

The baseline is transactional and creates the four push tables and required indexes only when absent. Existing tables are not rewritten or dropped. Existing lifecycle function bodies must match the reviewed definitions before replacement; unexpected signatures, overloads, function settings, or trigger definitions stop the transaction. Existing rows are not backfilled, updated, deleted, or marked applied by this migration.

Before commit it validates:

- The exact expected columns and nullability for `push_subscriptions`, `push_session_notifications`, `push_notification_runs`, and `push_notification_deliveries`.
- The complete expected named-constraint set, including `expired` delivery compatibility and the completion invariant used by the following cancellation migration.
- All 12 expected indexes, their key columns, and the partial-index predicates.
- Customer/session/run/delivery foreign-key targets and delete actions: customer/subscription references use `SET NULL`; notification marker deletion is `RESTRICT`; the established marker-to-run and run-to-delivery retention cascades are preserved.
- RLS is enabled, no direct table policies exist, and table privileges are limited to the server-side `service_role`.
- The named enqueue trigger, if already present, must be the enabled row-level `AFTER INSERT` trigger with no condition or arguments; otherwise the migration stops.
- Each lifecycle RPC is `SECURITY DEFINER`, has the fixed `pg_catalog, public, pg_temp` search path, and is executable by `service_role` but not `anon` or `authenticated`.

The migration pins reviewed routine-body MD5 fingerprints as drift guards (not as security credentials): enqueue `b68c3169bd5d72c8f49bc1037f34762d`, session trigger `3649c0723aa75bc3dffe055be7df7582`, claim `7e54ca8970d4a4e5840927e5a52230d0`, complete `3e905fb629feaa7c2818e1e74b0f3624`, and summary `1707b48c76a0fda2174d3f2e511843af`. The earlier archived-schema comparison recorded matching routine definitions; this task did not make a new production connection.

### Migration order and application RPC contracts

The order verifier now checks this local candidate sequence:

1. `20261202090000_youtube_upcoming_broadcasts.sql`
2. `20261202140000_live_room_viewer_moderation_identity.sql`
3. `20261202150000_live_share_events.sql`
4. `20261202160000_live_session_pinned_text_position.sql`
5. `20261203010000_live_reaction_rose_rpc.sql`
6. `20261204010000_shared_live_pause_control.sql`
7. `20261204020000_live_overlay_size_positions_and_timed_mutes.sql`
8. `20261206090000_durable_youtube_readiness.sql`
9. `20261207090000_youtube_readiness_session_epoch.sql`
10. `20261207120000_push_notification_lifecycle_baseline.sql`
11. `20261207130000_cancel_ended_live_session_push.sql`
12. `20261208090000_live_room_viewer_aggregates.sql`
13. `20261208100000_live_message_idempotency.sql`
14. `20261208110000_harden_security_definer_routines.sql`
15. `20261208120000_live_room_dashboard_viewer_presence.sql`
16. `20261208130000_live_room_viewer_like_leaderboard.sql`
17. `20261208140000_page_live_messages_rpc.sql`

The full local migration stream has 27 files; the candidate sequence contains the 16 previously identified pending files plus the new baseline. The verifier reports `candidateBatchAuthorization: false`. This sequence does not amend the original eight-file approval or authorize a production dry run.

The full local chain confirms one current signature each for the nine RPCs missing from the historical production snapshot and checks the four previously mismatched application contracts: `set_live_room_session(boolean,text,text,text,bigint)`, `create_live_message(uuid,uuid,text,text,text,text,uuid)`, `set_live_session_pinned_text(uuid,text,text,integer,text,text)`, and `set_live_customer_moderation(uuid,uuid,text,text,boolean,integer,text,text)`. It also verifies `SECURITY DEFINER`, the fixed search path, `service_role` execution, and denial to browser roles for these contracts.

### Validation results

- `npm run test:migrations` — passed; all **27** migrations applied in PGlite, **0 failures**. Covers baseline fresh install and idempotent re-run, enqueue/duplicate detection, claim, delivered/retryable/expired outcomes, lease cleanup, RPC signatures/security, and the cancellation regression cases (pending, processing, retryable, expired, delivered, permanently failed, audit/marker/history preservation, and session termination).
- `npm run test:push-cancellation-postgres` — passed on **native PostgreSQL 17.12**. The test creates a local pre-existing schema from the exact review-only lifecycle definitions, seeds a subscription and trigger-created delivery history, applies the baseline, verifies the rows remain, then exercises the push workflows and cancellation migration. This is real PostgreSQL behavior testing, but it is **not** a restore of the archived production backup or a test against the live database.
- `npm run verify:migrations` — passed; 27 local migration files and the 17-file candidate sequence are correctly ordered. The output explicitly keeps candidate batch authorization false.
- `npm run parse:sql` — passed for the repository's verification SQL; the new migration SQL was additionally parsed/executed by both migration test engines.
- Targeted ESLint on the four changed JavaScript test/verification scripts — passed.
- `npm run test:backend` — **211 passed, 0 failed**.
- `git diff --check` — passed; Git emitted only existing line-ending normalization warnings for unrelated files.

### Remaining production gates

1. The new baseline's SHA-256 is `3981877ce7da51e2c092c762f489a6790736aa038ef6b64e3ccc38a63af71904`. It is recorded here for explicit review only; it has **not** been added to the approval manifest or approved for production.
2. The approved-batch configuration still authorizes only the previously approved eight migrations plus the supplemental pagination migration. It excludes seven pending versions and does not include this baseline. Obtain explicit scope approval and update the fail-closed runner/manifest only to that exact approved set.
3. Obtain fresh authenticated production migration history and catalog/RLS/grant evidence after the scope/checksum gate. The restored backup is a historical snapshot and does not establish current hosted state.
4. Only after those approvals and fresh history checks may the read-only production dry run be considered. Do not apply migrations, alter migration history, or use the runner as a bypass.

**Current answer:** the local baseline and tests are prepared; the actual production database remains unverified in this task and is not certified migrated or ready for application use. No production changes were made.

## 14. Consolidated candidate preflight preparation — 2026-12-07 14:25 UTC

### Changes made locally

- `scripts/run-approved-supabase-migrations.ps1` now has a separate `-CandidatePreflight` mode. It is explicitly read-only, selects every local migration missing from freshly queried remote history, stops if remote-only versions exist, and requires the isolated dry run to list exactly the selected pending versions. Combining candidate mode with `-ApplyApprovedMigrations` fails before the password prompt.
- Candidate mode does not modify or imply approval in `supabase/production-migration-approval-manifest.json` or `supabase/production-migration-batch.json`. The original authorized eight migrations plus the supplemental pagination migration remain the only entries in those files; the baseline and seven historically excluded pending migrations remain unapproved.
- The runner now captures the live PostgreSQL catalog, including public relation columns/defaults, constraints and foreign keys, indexes, triggers, RLS policies, table grants, and definitions/signatures/ACLs/security settings for application RPCs.
- Fresh backup restore verification in the runner now uses the cached `supabase/postgres:17.12.0.002` image, whose `pg_config --sharedir` contains `supabase_vault` 0.3.2. The restore container has no network, uses a read-only archive mount and temporary storage, and runs as the image's `postgres` user. It does not install extensions or change production.
- Added `npm run migrations:candidate-preflight` as the safe local entry point.

### Local validation

| Validation | Result |
|---|---|
| PowerShell parser and `package.json` parse | Passed |
| PostgreSQL catalog query in an isolated Supabase PostgreSQL 17.12.0.002 container, using test-only roles, table, policy, and RPC | Passed |
| Candidate/apply safety guard | Passed; the combined switches stop before authentication |
| Synthetic custom-archive restore with `supabase_vault` 0.3.2 in an isolated no-network container | Passed; one synthetic row and the extension restored |
| `git diff --check` | Passed; only existing line-ending warnings in unrelated files |

These are local runner/query tests recorded before the 14:28 fresh production run. The synthetic archive was not the production backup, and the then-current result had no new production history, catalog, backup, or dry-run evidence. Section 15 supersedes that status with the fresh run's evidence and restore test.

### Candidate migration order and dispositions

The 12:55 production snapshot had 10 versions applied and 16 of 26 local versions pending. Since then, one new baseline was added locally, making 27 current files. The following 17-file sequence is therefore a **historically based candidate only**; the new runner must reselect the exact pending set from fresh production history before any candidate dry run.

| Order | Migration | Disposition and risk |
|---:|---|---|
| 1 | `20261202090000_youtube_upcoming_broadcasts.sql` | Adds `upcoming` and `unavailable` to the YouTube status constraint and replaces the owner update/verification RPCs. Required by current status handling; no row deletion. |
| 2 | `20261202140000_live_room_viewer_moderation_identity.sql` | Replaces the viewer-list RPC to include TikTok display identity and reaction ranking. Transitional; later viewer aggregate/leaderboard migrations supersede it. No table data changes. Keep in timestamp order unless a separate migration-retirement plan is approved. |
| 3 | `20261202150000_live_share_events.sql` | Creates `live_share_events`, an index, RLS, and service-role grants. No current client caller was found. Its session FK cascades when session history is deleted; customer deletion sets the customer reference to null. This is unused product functionality and a future retention-data deletion risk, but silently omitting this active migration leaves canonical migration history pending. Explicitly review that trade-off in the consolidated approval. |
| 4 | `20261202160000_live_session_pinned_text_position.sql` | Drops the old four-argument pinned-text RPC and installs the transitional five-argument form. This signature transition is superseded by order 7; no customer table data is removed. |
| 5 | `20261203010000_live_reaction_rose_rpc.sql` | Replaces the reaction RPC to accept the rose emoji used by the current application. No data-table changes. |
| 6 | `20261204010000_shared_live_pause_control.sql` | Adds `session_paused`, a reset trigger, and the initial pause RPC. This is transitional and later replaced by durable readiness/session migrations. Existing rows receive the safe `false` default; no rows are deleted. |
| 7 | `20261204020000_live_overlay_size_positions_and_timed_mutes.sql` | Adds overlay text size and timed-mute columns/checks, and replaces pinned-text/moderation RPC signatures with the current six- and eight-argument contracts. It does not delete customer rows; the new checks can fail closed if existing values violate the ranges. |
| 8 | `20261206090000_durable_youtube_readiness.sql` | Readiness and durable session-control base; precedes the epoch migration. |
| 9 | `20261207090000_youtube_readiness_session_epoch.sql` | Readiness/session epoch and final RPC contracts; depends on order 8. |
| 10 | `20261207120000_push_notification_lifecycle_baseline.sql` | New canonical forward-only push-schema adoption baseline. Creates only missing objects and fails closed on detected drift; the SHA is not in the authorization manifest. |
| 11 | `20261207130000_cancel_ended_live_session_push.sql` | Repaired cancellation behavior. Its SHA is explicitly approved for this file only; it depends on the push baseline. |
| 12 | `20261208090000_live_room_viewer_aggregates.sql` | Viewer aggregate/customer identity base. |
| 13 | `20261208100000_live_message_idempotency.sql` | Message request-id idempotency and pause-aware posting. |
| 14 | `20261208110000_harden_security_definer_routines.sql` | Hardens the earlier routines after their final definitions. |
| 15 | `20261208120000_live_room_dashboard_viewer_presence.sql` | Owner/developer dashboard presence; depends on viewer aggregate structures. |
| 16 | `20261208130000_live_room_viewer_like_leaderboard.sql` | Viewer likes and leaderboard; follows the presence/identity base. |
| 17 | `20261208140000_page_live_messages_rpc.sql` | Supplemental keyset-pagination RPC. The historical production snapshot had a secure same-contract RPC, but the migration remains necessary for reproducible clean installs and canonical history. |

All seven migrations previously outside the authorized batch are retained in the active stream. None was deleted, archived, marked applied, or excluded from this candidate. `20261202120000` and `20261202130000` were in the historical applied set, but their current status must also be confirmed from fresh history.

### Candidate SHA-256 review list

These are the current local hashes for the historically based 17-file candidate, not an approval record. The original manifest continues to pin only its existing batch; only the cancellation migration's repaired hash is explicitly approved.

| Migration version | SHA-256 | Current manifest status |
|---|---|---|
| `20261202090000` | `0ae59f657600d213fa581df17f6dc23eea6cc25bfe826f9fd89e3fba459ddaa6` | Not included |
| `20261202140000` | `6d7cb28c4d88ae67718d04584214a5aad7f18ddffe1d5a72ee545f22d979a59c` | Not included |
| `20261202150000` | `10fdb47c5eced1f7e7e14dd27a407b7ade27e36c6088648b35823d8e85968fb9` | Not included |
| `20261202160000` | `a5e1e7eec53e16e0788b8f673db180775c85e5d14bdd0f96e484d4c5ad4cc5a7` | Not included |
| `20261203010000` | `b9bd86312c8ada77b33817ff8f391371f3153395e8050484c9fb3a440fdbbcec` | Not included |
| `20261204010000` | `449353b65408b13a4b59002ddcd03be3566125ae80551f6d78d011d8d135a9d9` | Not included |
| `20261204020000` | `9c17ba80ecedbcf0435e77bd421bd2a45ca5ff729b4449a09afe425327eecd25` | Not included |
| `20261206090000` | `a8b433940206e9bb9af383646c392b9af7e86d94a962cc971fe79a9e235e44bb` | Manifest checksum matches |
| `20261207090000` | `3d30b9bbd70f929e2e45c564fb29a6019ce7dc60a163116b5453417964532223` | Manifest checksum matches |
| `20261207120000` | `3981877ce7da51e2c092c762f489a6790736aa038ef6b64e3ccc38a63af71904` | Not included |
| `20261207130000` | `af2325ccf31cc09e929b5d2ae7051faff1ba5b78cb488e7e81878b901afade82` | Explicitly checksum-approved for this file only |
| `20261208090000` | `6aff3444e201bba85bc1037652a8d5e0a6fa57d70b6c2555e2e86153f3e49558` | Manifest checksum matches |
| `20261208100000` | `1507cd6679b38fb358fe3d01eeafb8057d0f88cfd92d4744eeabb84e50fb513c` | Manifest checksum matches |
| `20261208110000` | `f8bc7b52d15251d5343ef085cf1579f15c7358beaf5416e475d4521c5c14f745` | Manifest checksum matches |
| `20261208120000` | `53a788d5a5eb9dd71b50150710c5d160101e2eebd01a5be2b98c2daab8af97ac` | Manifest checksum matches |
| `20261208130000` | `031a0f1eea9af4047532aadfebf94d6c699686607507eb085da4e2bdbdfc8413` | Manifest checksum matches |
| `20261208140000` | `c16178aaf6e4e65d099652434329f0a05840b14223f8a93b82205f6fd350f514` | Supplemental checksum matches |

### Candidate-preflight status before the latest run

The new secure preflight command is `npm run migrations:candidate-preflight`. It prompts for the database password locally, obtains fresh history from the configured direct/session connection, captures catalog and application schema evidence, creates and verifies a fresh protected backup, and attempts an isolated all-pending dry run. It cannot apply migrations and does not alter migration history.

The preceding status reflected the attempt before fresh local password entry. The command has now authenticated successfully and produced fresh migration history, backup, and schema evidence; see Section 15. Its first restore and CLI history-list attempts exposed two local PowerShell handling defects, both corrected in the runner. The latest backup was subsequently restored successfully in isolation. Rerun the secure command to obtain the missing CLI history-list result and exact isolated dry-run plan.

**Current production answer:** not fully migrated or ready. Fresh history shows 10 applied and 17 pending, the production schema verifier reports missing required objects, and the isolated dry run has not completed. No migration has been applied; the production batch/manifest remains unchanged.

## 15. Fresh production candidate preflight — 2026-12-07 14:28 UTC

### Connection and migration history

- Connection mode: **Session Pooler**, `aws-1-eu-central-1.pooler.supabase.com:5432`, SSL `require`.
- PostgreSQL authentication: **succeeded**. The password was entered at the local PowerShell prompt and is not recorded here.
- Fresh `supabase_migrations.schema_migrations` history: **10 applied**, **17 pending**, **0 remote-only versions**.
- Applied versions: `20261130010209`, `20261130012200`, `20261130023000`, `20261130024000`, `20261130225500`, `20261130231000`, `20261201000000`, `20261201090000`, `20261202120000`, `20261202130000`.
- The 17 pending versions are listed in Section 3 and selected for candidate review. They include the seven formerly excluded migrations, the unapproved push lifecycle baseline, the eight originally approved migrations, and the supplemental pagination migration.
- The production prerequisite relations checked by the runner were all present: `customer_identities`, `live_messages`, `live_reactions`, `live_room_state`, `live_room_viewer_presence`, `live_session_history`, `push_notification_deliveries`, `push_notification_runs`, and `push_session_notifications`.

### Fresh backup and restore verification

The current backup was created in `C:\Users\SKANTECH\AppData\Local\PremiumCollections\production-preflight\20261207-142839-22880\backup`. Its directory ACL has inheritance disabled and grants Full Control only to the current Windows user. All files are non-zero; archive/header checks passed; the custom archive contains 61 table-data entries and the extracted data dump contains 61 `COPY` statements.

| File | Bytes | SHA-256 |
|---|---:|---|
| `production-full.dump` | 491731 | `a6137e3995f102880eb604e7dee5331e557941df78a537c174b0763fa36a0544` |
| `production-schema.sql` | 366403 | `38f752277e775d13bc4dce9f2e6c7589afdfa9003c0b0038e66742add8c21f57` |
| `production-data.sql` | 144477 | `728d1f5eaa6953427d78437b90270c7d3c84435cadbe8fb8f83744d4ba247da4` |

The first scripted restore was reported failed because the Windows-generated here-string retained CRLF in the Bash script (`set -eu` was parsed with a carriage return). The container process also wrote that diagnostic to stderr, which PowerShell's global `Stop` preference surfaced as a terminating native-command error. After normalizing the script to LF and capturing native stderr while checking the actual exit code, the exact production archive restored successfully in `supabase/postgres:17.12.0.002`, with `--network none`, a read-only archive mount, and temporary isolated storage. Restore verification returned PostgreSQL `17.12`, **62 user tables**, and `supabase_vault=true`. This is a genuine restore test of the fresh archive; it did not connect back to or change production.

### Production schema verification

The live schema verifier returned **incomplete**. It identified these missing tables:

- `youtube_playback_readiness`
- `live_room_viewer_customers`
- `live_room_dashboard_viewer_presence`
- `live_room_viewer_likes`
- `live_room_viewer_like_batches`

It identified these missing RPCs:

- `set_live_room_session_paused`
- `report_live_room_youtube_readiness`
- `get_live_room_youtube_readiness`
- `invalidate_live_room_youtube_readiness`
- `heartbeat_live_room_dashboard_viewer`
- `leave_live_room_dashboard_viewer`
- `get_live_room_summary`
- `record_live_room_viewer_likes`
- `cancel_push_notification_run`

The captured catalog and schema evidence do not certify the complete intended schema, permissions, and RLS configuration while these required objects are absent.

### Dry-run blocker and local runner repair

The fresh history and schema inspection completed, but the Supabase CLI migration-history-list command did not produce a recorded result. PowerShell treated the CLI's stderr line, `Target: custom Postgres (aws-1-eu-central-1.pooler.supabase.com:5432)`, as a terminating error because the runner had `$ErrorActionPreference = "Stop"`. The CLI's full output and exit status were therefore not captured, so success of that command is unknown. Consequently, the isolated migration dry run was **not run**; there is no verified CLI dry-run list.

Locally repaired `scripts/run-approved-supabase-migrations.ps1` to capture native command stdout/stderr without confusing stderr with a non-zero exit, and to normalize the isolated restore script's line endings. Validation passed: PowerShell parser, a native stderr/non-zero-exit capture test, isolated restore of the exact fresh archive, and `git diff --check`. No production migration command with `--yes` was run. The approved-batch manifest and JSON batch were not changed.

**Next safe step at the time of this section:** rerun the candidate preflight after resolving the local CLI stderr-handling issue. Section 16 supersedes this: after the subsequent backup disconnect, do not retry until PostgreSQL and pooler logs have been checked.

## 16. Follow-up production backup disconnect — 2026-12-07 14:37 UTC

### Observed facts

- The failed attempt's protected run directory is `C:\Users\SKANTECH\AppData\Local\PremiumCollections\production-preflight\20261207-143714-18588`.
- The connection was the **Session Pooler** at `aws-1-eu-central-1.pooler.supabase.com:5432`, username `postgres.drqjlayhoxpmvkworyyu`, database `postgres`, SSL `require`.
- PostgreSQL authentication was recorded as **succeeded**. The preflight failed during backup creation, before completing backup validation or reaching the migration-list/dry-run stage.
- The invoked backup was a single-connection custom-format dump: `pg_dump --dbname <connection parameters> --format=custom --no-owner --no-privileges --file production-full.dump`. No parallel-jobs option was passed.
- `pg_dump` was PostgreSQL **17.12**, matching the local Supabase CLI PostgreSQL version marker `17.12.0.002`.
- The server closed the connection while pg_dump was executing its prepared catalog query `EXECUTE dumpFunc('16463')`. The resulting `production-full.dump` is **0 bytes** and is not a usable backup.
- A prior read-only run through the same Session Pooler at 14:28 UTC completed a 491,731-byte archive, with 61 table-data entries; that archive restored in isolation. This proves that the pooler/client path worked shortly before, but does not explain the later disconnect.
- No migration application command ran; no production schema, data, or migration history was changed by the failed dump.

### What the error does and does not establish

This is **not a password-authentication failure**: the script authenticated and completed earlier PostgreSQL reads. It is also not a normal PostgreSQL SQL error such as a permissions denial or statement timeout; those ordinarily return a server error response. “Server closed the connection unexpectedly” means the client saw the connection disappear without a usable PostgreSQL error response.

`16463` is an object identifier argument in pg_dump's catalog query, **not** a migration version or evidence by itself that object 16463 is corrupt. The available client output cannot distinguish among a PostgreSQL backend crash/restart or failover, a pooler/backend disconnect, a network interruption, a resource termination, or a server-side problem encountered while processing that catalog object. There is no server-side log evidence attached to this run, so selecting one cause would be speculation.

The local client version matches the earlier successful run and the local Supabase Postgres version marker; a client/server major-version mismatch is not indicated. The Session Pooler is the configured session-mode endpoint, not the transaction pooler. The existing preflight's TCP reachability test only determines whether a port accepts a connection; it cannot detect an in-session disconnect. No automatic retry is currently configured, and the zero-byte partial archive must not be treated as a backup.

### Supporting evidence (optional)

The original investigation proposed manual dashboard-log review before retry. Section 17 supersedes that recommendation: manual dashboard inspection is **not a prerequisite** for local diagnosis or future authorization decisions. If readily available, Supabase Dashboard logs around **2026-12-07 14:37 UTC** (confirm the Dashboard timezone) may help identify the production-side component:

1. PostgreSQL logs for backend termination/crash, restart or failover, resource/OOM termination, and any message associated with the catalog query or backend PID.
2. Pooler/PgBouncer logs at the same time for client disconnect, backend reset, pooler restart, or connection timeout.
3. If logs are available, the relevant database event or incident identifier and timestamp. Share only redacted log lines; do not share credentials, connection strings containing secrets, or service-role keys.

If the logs show a PostgreSQL crash/restart or resource termination, that is evidence for Supabase support; a pooler-only disconnect may justify testing direct mode if available or a controlled Session Pooler retry. A reproducible failure on the same catalog object may justify a support request with its OID and sanitized time. Do not switch to the Transaction Pooler for dumping. Preserve the zero-byte failed artifact as diagnostic evidence until the run is understood; it is not recoverable or restorable.

**Current backup status:** the 14:28 UTC archive is restore-verified and protected, but the latest attempt failed. No retry has been made. The exact production-side cause remains unconfirmed from local evidence; dashboard logs are optional supporting evidence. The isolated dry run remains unexecuted.

## 17. PowerShell native-command failure diagnosis and local repair — 2026-12-07 20:39 UTC

### Finding and classification

**Classification: A — PowerShell command-handling problem in the terminal error presentation, plus a real pg_dump process failure.**

Evidence and confidence:

| Finding | Evidence | Confidence / impact |
|---|---|---|
| The exact native command was `pg_dump --dbname <connection parameters> --format=custom --no-owner --no-privileges --file production-full.dump`. | Saved run `20261207-143714-18588`; the pasted trace locates the native call at `scripts/run-approved-supabase-migrations.ps1:775` and the wrapper at line 779 in the version executed. The current call is at line 865 and guarded failure at line 869. | High. |
| It occurred at the production backup stage after PostgreSQL authentication succeeded. | Saved report records `authentication=succeeded`; in the executed version, line 779 threw only inside `if ($archiveResult.exitCode -ne 0)`. Current equivalent is `if ($archiveResult.failed)` at line 868. | High. Not an authentication failure. |
| The command genuinely failed; stderr alone did not make the preflight fail. | The runner throws “Production backup failed via Session Pooler” only inside `if ($archiveResult.exitCode -ne 0)`. The report contains that exact throw, and the archive is zero bytes. | High that exit status was non-zero. **The numeric exit code was not saved and cannot be recovered from the old report.** |
| PowerShell converted native stderr to an error record. | The saved record includes `FullyQualifiedErrorId : NativeCommandError`. A local Windows PowerShell 5.1.22621.4249 reproduction emitted stdout and stderr separately, reported stderr as `NativeCommandError`, and preserved exit code 7. | High. This explains the PowerShell error formatting/stack wrapper, but not the database-side disconnect itself. |
| The runner previously merged stdout and stderr and did not store the numeric exit code or execution stage in its diagnostic report. | Prior `Invoke-CapturedNativeCommand` used `2>&1 | Out-String`; backup failure text omitted `$archiveResult.exitCode`. | High. It made diagnosis harder and included PowerShell formatting noise. |
| The underlying pg_dump error was a connection close during a catalog query. | Captured message: `server closed the connection unexpectedly`; query shown as `EXECUTE dumpFunc('16463')`; it followed successful authentication. | High for the reported symptom. The evidence cannot distinguish PostgreSQL backend termination, pooler disconnect, network interruption, or a server-side event; no exact subtype is claimed. |

### Local repair

Changed `scripts/run-approved-supabase-migrations.ps1`:

- Native command capture now returns separate `stdout`, `stderr`, PowerShell error records, command name, process exit code, and a `failed` result. `NativeCommandError` records are classified as captured native stderr rather than mistaken for a PowerShell command-invocation exception.
- When `PSNativeCommandUseErrorActionPreference` exists (PowerShell 7+), the helper scopes it to true while using `Continue` and capturing redirected streams, then restores its prior value. On the actual runner host, Windows PowerShell 5.1.22621.4249, that preference variable is unavailable; the test confirms its native stderr arrives as `NativeCommandError`.
- The helper resets and captures `$LASTEXITCODE`, detects missing/unlaunchable commands separately, records stage, command, exit code, connection phase, stderr-conversion status, and bounded sanitized output in `nativeCommandDiagnostics`, and sets `failureContext` in the report.
- Secret redaction covers the locally entered password, password parameters, credential-bearing PostgreSQL URIs, and key/token/password-shaped environment values. Command arguments (which could contain credentials) are not recorded.
- A non-zero exit remains a failure even if stderr is empty. Stderr by itself does **not** make an exit-code-zero process fail. Call sites use the explicit `failed` result. Authentication, exact migration-history checks, candidate non-application, the dry-run gate, and the separate explicit apply confirmation remain fail-closed.

Added `scripts/test-native-command-capture.ps1` and `npm run test:migration-runner-powershell` for focused regression coverage.

### Validation

| Check | Result |
|---|---|
| Reproduced native stdout + stderr + exit code 7 in Windows PowerShell 5.1 | Passed; stderr appeared as `NativeCommandError`, exit 7 was preserved |
| `npm run test:migration-runner-powershell` | Passed: separated streams, stderr with exit 0 does not fail, non-zero exit is detected, stage/command/connection phase are recorded, native stderr conversion is detected, synthetic password/URI/API-key values are redacted, fail-closed migration guard strings remain present |
| PowerShell parser for the updated migration runner | Passed |
| `package.json` parse and `git diff --check` | Passed |

PowerShell 7 is not installed in this environment, so its preference-variable branch was not runtime-tested. No previously passing migration/SQL tests were repeated because this patch changed only PowerShell diagnostics and did not modify SQL, migration history logic, or application code.

### Unresolved and next action

The PowerShell diagnostic wrapper is corrected and the runner now records enough local evidence to distinguish process exit, stdout, stderr, stage, and PowerShell conversion on a future authorized run. The old run did not retain the numeric pg_dump exit code, and local evidence cannot determine which production-side component closed the connection. The database/pooler event subtype therefore remains unconfirmed. The earlier restore-verified archive remains valid evidence for that earlier point in time; the later zero-byte file is not a backup.

No production connection, backup retry, dry run, migration application, or deployment was performed in this task. **Single next action:** if you want to proceed, explicitly authorize one fresh *read-only candidate preflight* using the instrumented runner. That run can capture the exact process exit code and separated stream diagnostics if the failure recurs. It still cannot apply migrations; production migration application requires separate explicit authorization after the exact batch and safety gates are reviewed.

## 18. Fresh read-only preflight results — 2026-12-07 21:03 UTC

### Connection and fresh history

- Mode: **Session Pooler**, `aws-1-eu-central-1.pooler.supabase.com:5432`, SSL `require`.
- PostgreSQL authentication: **succeeded**.
- Local: **27** versions. Applied: **10**; pending: **17**; remote-only: **0**.
- Applied versions: `20261130010209`, `20261130012200`, `20261130023000`, `20261130024000`, `20261130225500`, `20261130231000`, `20261201000000`, `20261201090000`, `20261202120000`, `20261202130000`.
- Pending versions: `20261202090000`, `20261202140000`, `20261202150000`, `20261202160000`, `20261203010000`, `20261204010000`, `20261204020000`, `20261206090000`, `20261207090000`, `20261207120000`, `20261207130000`, `20261208090000`, `20261208100000`, `20261208110000`, `20261208120000`, `20261208130000`, `20261208140000`.
- The eight versions in the configured approval manifest are pending: `20261206090000`, `20261207090000`, `20261207130000`, and `20261208090000` through `20261208130000`.
- The fresh catalog check found the supplemental `page_live_messages` RPC secure and service-role-only. Therefore the supplemental `20261208140000` version is not selected by the configured approved-batch mode, although the version remains pending and is not marked applied.
- Compared with the exact configured approved batch, there are **eight unexpected pending versions**: the seven prior out-of-batch files (`20261202090000`, `20261202140000`, `20261202150000`, `20261202160000`, `20261203010000`, `20261204010000`, `20261204020000`) plus the new push lifecycle baseline `20261207120000`. The remote history does **not** match the authorized batch. The approval manifest and batch files were not changed.

The saved report confirms this invocation ran with `candidatePreflight.requested=true`: it selected all 17 remote-pending local versions for review, not merely the approved batch. The run's fresh CLI history table independently confirms the 10/17 applied/pending split. No migration version was manually marked or omitted.

### Backup result

Local protected directory:

```text
C:\Users\SKANTECH\AppData\Local\PremiumCollections\production-preflight\20261207-210334-25860\backup
```

The fresh custom archive is **491,772 bytes**, SHA-256 `5498fd7443a2e749e55aed04bbe5017d3dc116b862ea307c7c873619cdf9bb49`. A local `pg_restore --list` completed with exit code 0 and found **61 table-data entries**. The preflight also extracted and checked the schema and data SQL files; the archive has 179 recognized schema objects and the data dump has 61 `COPY` statements.

| File | Bytes | SHA-256 |
|---|---:|---|
| `production-full.dump` | 491772 | `5498fd7443a2e749e55aed04bbe5017d3dc116b862ea307c7c873619cdf9bb49` |
| `production-schema.sql` | 366403 | `02a7ddfbbba1a30880ed7b6c2788395f1ca91a814a09277b8f9f3c8cbe2948d1` |
| `production-data.sql` | 144666 | `dfc9389f2d977ce384cc03afe0a84919fbf4ebefab2720225666c81523020253` |

Archive/list and extraction checks passed, but isolated restore verification was **unavailable** because `supabase/postgres:17.12.0.002` was not cached and the runner deliberately did not download an image. This fresh backup is therefore structurally verified, **not restore-tested**. The backup directory ACL grants Full Control only to the current Windows user with inheritance disabled.

### Dry-run result and diagnostics

The isolated dry-run command was attempted and stopped with **Supabase CLI exit code 1**. Captured stdout was empty. Captured stderr stated:

```text
Found local migration files to be inserted before the last migration on remote database.
Rerun the command with --include-all flag to apply these migrations:
supabase/migrations/20261202090000_youtube_upcoming_broadcasts.sql
```

The CLI also identified its target as the Session Pooler and said the dry run would not push migrations. The runner did **not** use `--include-all`; it stopped on the ordering check as required. This is a migration history/order blocker, not an authentication failure. No production migration was applied.

The run's native-command diagnostic recorded `command=supabase`, `exitCode=1`, `stderrConvertedToErrorRecord=true`, and stage `isolated_migration_dry_run`. The saved diagnostic's `connectionPhase=local` was an instrumentation mapping defect: this command used `--remote` after successful authentication. The mapping is corrected locally to record this stage as after-authentication. The run JSON also left `isolatedDryRun.status` as `not_run` because it only changed that status after success; the runner now records a failing dry-run status and its diagnostic before saving failure context. The historical JSON is preserved; its stage, exit code, and stderr establish the attempted failure.

### Outcome and gates

- Authentication: **succeeded**.
- Fresh backup: **created and structurally verified**; **not restore-tested**.
- History vs approved batch: **does not match**; eight unexpected pending versions remain.
- Isolated dry run: **attempted, failed closed on migration ordering**; no `--include-all` bypass.
- Production migrations/data/schema/history: **unchanged**.

This preflight is safe to proceed to **migration-order and approval-scope review only**. It is not safe to proceed to migration application. The single next step is to resolve and explicitly approve the exact migration ordering/scope and restore-test gate; do not retry the dry run or apply migrations as part of this run.
