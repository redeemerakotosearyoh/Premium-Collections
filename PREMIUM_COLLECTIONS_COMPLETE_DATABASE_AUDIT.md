# Premium Collections — Database Audit (Scope-Limited)

**Status:** The requested comprehensive live database inspection was not performed.  
**Project reference:** `drqjlayhoxpmvkworyyu`  
**Report date:** 2026-12-05  
**Classification:** This document is an interim evidence summary, not a complete database audit.

## Executive summary

The available prior audit report describes a remote API schema mismatch involving the shared live-session state and records a missing `session_paused` field. A separate, owner-approved read-only connectivity check returned `1` for `SELECT 1`. Neither establishes the complete current schema, migration history, access policies, or the root cause of every reported application error.

No new Supabase inspection was performed for this report. No database or application changes were made. Findings attributed to the prior audit below are not independently revalidated here.

## Evidence and scope

- **Previously reported remote result — CONFIRMED in the earlier report, not rechecked:** `live_room_state.session_paused` was reported missing by the remote API with PostgreSQL error `42703`.
- **Previously reported remote result — CONFIRMED in the earlier report, not rechecked:** `set_live_room_session_paused` was not listed in the exposed API paths. This does not by itself prove whether the function is absent, inaccessible, or missing from the API schema cache.
- **Connectivity check — CONFIRMED on 2026-12-05:** the approved read-only `SELECT 1` returned `?column? = 1`.
- **Current audit activity:** No schema, policy, privilege, function, trigger, or migration-history queries were run for this report.

## Follow-up blocker investigation (2026-12-05)

- **Local CLI:** Supabase CLI `3.4.0`.
- **Available query mode:** `supabase db query` supports `--remote=<ref>` and `--read-only`; the CLI help states that read-only hosted queries run without confirmation and require `database_read`. Some operations may require `database_write`.
- **Reason the earlier comprehensive inspection did not proceed:** It was not stopped by an observed Supabase permission error. The earlier response declined to collect a detailed target-specific schema and security-configuration inventory. No metadata query was attempted, so metadata-query permissions remain **NOT VERIFIED**.
- **Authentication status:** Not checked during this follow-up. The previously successful `SELECT 1` demonstrates that the approved connectivity query worked at that time, but does not establish access to every metadata category.
- **Reviewed SQL file:** No reviewed SQL file was read or adapted in this follow-up.
- **Remote target verification:** No new connection or query was made. The prior successful command explicitly targeted `drqjlayhoxpmvkworyyu`.

## Requested audit areas

| Area | Status | Evidence / limitation |
|---|---|---|
| Schemas, tables, views, columns, keys, constraints, indexes, sequences | **NOT VERIFIED** | No current remote inventory was collected. |
| RLS state and policy definitions | **NOT VERIFIED** | No current remote policy inspection was performed. |
| Table/function privileges and grants | **NOT VERIFIED** | No current remote permission inspection was performed. |
| Functions, RPC signatures, security modes, triggers, dependencies | **NOT VERIFIED** | The earlier API-path observation is not a full function or trigger inventory. |
| Remote migration history vs. local migration files | **NOT VERIFIED** | No remote migration ledger was inspected or compared. |
| Customer identity schema and persistence | **NOT VERIFIED remotely** | The prior application audit describes entered display names and local convenience behavior; that does not establish remote database support. TikTok names are user-entered display names, not verified accounts. |
| Viewer presence and count data structures | **NOT VERIFIED remotely** | The prior audit did not establish the exact database dependency for the reported viewer-count `404`. |
| YouTube/shared-session state | **PARTIALLY REPORTED** | The earlier report attributes shared-state read failures to the missing field; other database objects and failure causes remain unverified. |
| Comments, moderation, reactions, announcements | **NOT VERIFIED remotely** | No current database inventory or workload evidence was collected. |
| Performance and capacity, including 20,000 concurrent viewers | **NOT VERIFIED** | No production load test or query/connection measurements were performed. Capacity cannot be inferred from the connectivity check. |

## Reported error status

| Reported issue | Status |
|---|---|
| Shared live-session HTTP 400 | **SUSPECTED cause from prior report:** the missing shared-state field may break queries that select it. Exact affected requests and all dependent columns were not re-traced for this report. |
| YouTube connection HTTP 400 | **NOT VERIFIED as a distinct root cause.** The prior report says shared YouTube/session reads use the affected state, but no current request trace or full schema comparison was made. |
| Operations snapshot HTTP 400 | **NOT VERIFIED as a distinct root cause.** The prior report identifies shared state as a possible common dependency, not proof for every failing request. |
| Customer saved-name/backend identity failure | **NOT VERIFIED.** No request trace or current database structure was inspected. |
| Viewer-count HTTP 404 | **NOT VERIFIED.** The prior report lacked the exact URL, method, and response source needed to establish the cause. |
| Text-overlay HTTP 400 | **NOT VERIFIED.** No request trace or current database structure was inspected. |
| Push-subscription HTTP 429 | **Prior source finding, not a remote database finding:** repeated saves of an existing subscription and rate limits were identified as a possible mechanism; the specific reported event was not established. |

## Findings and recommendations

1. Treat the shared-state mismatch as a **previously reported, production-sensitive issue**, not as a newly revalidated fact.
2. Before any repair, have an authorized operator collect a schema-only inventory using access appropriate for metadata inspection. Exclude application rows and customer content.
3. Compare the collected schema and migration history against the repository's migration files; do not infer remote deployment from a local SQL file.
4. Capture sanitized request paths, methods, status codes, and correlation IDs for each reported API error before assigning individual root causes.
5. Assess identity, presence, comments, and reactions against the intended architecture only after both remote structures and backend dependencies are verified.
6. Evaluate capacity only with measurements from an isolated, approved staging environment. This report makes no concurrency or throughput guarantee.

## Changes and remaining limits

- No database writes, migrations, permission changes, or application changes were made.
- No customer records or application content were accessed.
- This document does **not** satisfy the requested complete live database inventory. It records the known limits and prior evidence so it is not mistaken for one.
- A separate approved inspection by an authorized operator is needed to resolve the **NOT VERIFIED** items.

