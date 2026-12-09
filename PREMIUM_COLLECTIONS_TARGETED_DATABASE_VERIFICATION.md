# Premium Collections — Targeted Database Verification

**Verification date:** 2026-12-06  
**Project reference:** `drqjlayhoxpmvkworyyu`  
**Target confirmed by CLI:** `Daavi's Live Project (drqjlayhoxpmvkworyyu) · production`

## Scope and method

Used the authenticated Supabase CLI with `--remote=drqjlayhoxpmvkworyyu --read-only`. The CLI confirmed the target as `Daavi's Live Project (drqjlayhoxpmvkworyyu) · production`. Checks were limited to `public.live_room_state.session_paused`, `public.set_live_room_session_paused`, the local migration's named trigger on `public.live_room_state`, and migration version `20261204010000`. The column query also checked whether the specific table exists.

All four metadata queries completed without permission errors. They were SELECT-only. No RPC was invoked, no additional permissions were requested, and no database changes were made.

## Results

| Check | Result | Evidence |
| --- | --- | --- |
| `public.live_room_state` table | **Confirmed present** | The scoped column query returned `table_exists: true`. |
| `session_paused` column | **Confirmed missing** | `public.live_room_state` is confirmed present (`table_exists: true`), but the exact column lookup returned no column values. Type, nullability, and default are unavailable because the column is missing. |
| `public.set_live_room_session_paused` | **Confirmed missing** | The exact `pg_proc` lookup returned `overload_count: 0`. There are no overloads; argument signature and return type are not applicable. |
| `live_room_state_reset_pause` trigger | **Confirmed missing** | The lookup for this exact trigger attached to `public.live_room_state` returned no rows. Its enabled state and remote associated function name **could not be verified** because the trigger is absent; the local migration intends it to call `public.reset_live_room_pause_state()`. |
| Migration version `20261204010000` | **Confirmed missing from the ledger** | The exact lookup in `supabase_migrations.schema_migrations` returned no rows. This establishes that the version is not recorded in that ledger; it does not rule out manual or otherwise unrecorded changes. |

## Local migration comparison

Inspected `supabase/migrations/20261204010000_shared_live_pause_control.sql`. It intends to:

- Add `public.live_room_state.session_paused` as `boolean NOT NULL DEFAULT false`.
- Create or replace `public.reset_live_room_pause_state()` and attach it through the `live_room_state_reset_pause` trigger, which resets pause state when the session changes or is no longer live.
- Create or replace `public.set_live_room_session_paused(p_is_paused boolean, p_actor_role text, p_actor_identity text)`, returning `jsonb`; the expected identity signature is `(boolean, text, text)`.
- Revoke execution of the reset and pause functions from `public`, `anon`, and `authenticated`, and grant execution of the pause RPC to `service_role`.

The three targeted objects—the column, pause RPC, and named reset trigger—are **confirmed missing** in the current remote metadata results. Their absence, together with the missing migration-ledger row, is consistent with this migration not having been applied through the recorded migration sequence. The remote existence of `reset_live_room_pause_state()` as a standalone function, RPC execution privileges, and runtime behavior were **not verified**; no function was invoked.

## Historical evidence only

- The earlier read-only `SELECT 1` succeeded. It confirmed connectivity at that time, not schema contents.
- The previous report of HTTP 400 / PostgreSQL `42703` is historical evidence. This verification independently confirms that the named column is currently absent; it does not reproduce the API error.

## Unresolved issues

- The application’s shared pause-state read requires `session_paused`; the required column is confirmed missing.
- The current pause RPC and its named reset trigger are confirmed missing.
- This report does not verify related table columns, dependencies such as audit objects, function permissions, or operational behavior; those were outside the authorized scope.
- No migration, repair, permission change, or application change was made.

## Recommended repair order

1. Keep the application/database dependency marked unresolved; do not treat the successful connectivity test as schema readiness.
2. Obtain separate owner approval before any database repair.
3. If approved, review the migration’s prerequisites and deployment history, then apply the existing migration through the approved migration process rather than manually recreating individual objects.
4. After a separately approved repair, repeat these same read-only metadata checks. Test RPC behavior only with explicit authorization for that operation.

