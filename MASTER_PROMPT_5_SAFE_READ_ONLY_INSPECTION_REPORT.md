# Premium Collections — Master Prompt 5 Safe Inspection Method Report

**Date:** 2026-12-04  
**Status:** No fully verified, project-authorized read-only database access method was established.

## Summary

The Supabase CLI is installed and currently authenticated, and it documents a `db query --read-only` option that runs SQL in a read-only transaction. However, the current CLI identity's access to the configured project and its database permissions were not verified. CLI help says remote queries require `database_read` and may require `database_write`. Therefore this is a candidate method, not an approved or confirmed safe connection.

The configured project reference recorded in prior local inspection is `drqjlayhoxpmvkworyyu`. This investigation did not query that project's database.

## Existing access methods

| Method | Finding |
|---|---|
| Restricted PostgreSQL connection | No `DATABASE_URL`, `SUPABASE_DB_URL`, or `READ_ONLY_DATABASE_URL` was present in the inspected environment. No dedicated read-only database credential was identified. |
| Supabase CLI | Version 3.4.0 is installed. `supabase whoami` succeeded; account details were suppressed. This confirms CLI authentication, not database access or the account's project/database permissions. |
| CLI read-only query option | `supabase db query --read-only` is documented to run SQL in a read-only transaction. Remote execution requires `database_read` and may require `database_write`; permissions for the configured project remain unverified. It was not run. |
| Local verification SQL | [phase-2-verification-final.sql](./supabase/review/phase-2-verification-final.sql) is labeled read-only and contains catalog queries for relations, columns, constraints, indexes, RLS/grants, functions/RPCs, triggers, and migration-ledger discovery. Its aggregate-check section can scan application tables and should be excluded from an initial inspection unless separately approved. The file was inspected, not executed. |
| Backend Database Control Centre | Not suitable for this purpose: it uses the service-role client and performs POST requests to RPCs. See [databaseControlCentre.js](./backend/src/databaseControlCentre.js) and [supabaseRestClient.js](./backend/src/supabaseRestClient.js). |
| Earlier PostgREST probes | Prior local reports describe GET/OpenAPI and zero-row probes. Their credential provenance is not documented, so they cannot establish an approved method that avoids the service-role key. See [SUPABASE_DATABASE_AUDIT.md](./SUPABASE_DATABASE_AUDIT.md). |

The local SQL parser only parses the verification file; it does not connect to Supabase.

## What remains inaccessible

- Whether the authenticated CLI identity can access project `drqjlayhoxpmvkworyyu` with `database_read`.
- Whether remote CLI inspection would require `database_write`.
- Whether any restricted database credential exists outside the inspected environment.
- The current remote schema, function definitions and grants, triggers, indexes, constraints, RLS policies, and migration history.

## Recommended next step

If approved, use the existing CLI with the exact project reference and its read-only transaction mode, running only reviewed catalog-inspection SQL initially. Do not use the backend service-role credential. Do not run aggregate checks that scan application tables until separately approved. If the CLI requires additional elevated permissions, stop and request approval rather than granting them.

## Approval required

Approval is required before executing any SQL against the remote database, including a query wrapped in the CLI's read-only transaction. Confirm that use of the current CLI identity is acceptable and that any required permissions are authorized. No new credential, database role, or permission was created or requested in this investigation.

## Actions and file changes

- `supabase whoami` was run to check CLI authentication; it contacted the Supabase authentication/control plane only. Account details were suppressed.
- During this Master Prompt 5 investigation, no remote database query, SQL execution, migration, or schema/data change was performed.
- This investigation did not use the service-role key for inspection.
- No Git staging, commit, push, or deployment occurred.
- This report is the only file created for Master Prompt 5.
