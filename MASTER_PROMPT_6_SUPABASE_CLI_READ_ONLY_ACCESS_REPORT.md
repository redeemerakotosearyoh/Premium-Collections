# Premium Collections — Master Prompt 6 Supabase CLI Read-Only Access Report

**Date:** 2026-12-04  
**Status:** Project visibility confirmed; remote database access remains unverified.

## Summary

The installed Supabase CLI is version 3.4.0. Its help documents `supabase db query --read-only` as running a statement in a read-only transaction. It states that remote queries require `database_read` and that `database_write` may be required.

The non-mutating `supabase projects list --output-format json` check listed project `drqjlayhoxpmvkworyyu`. This confirms that the authenticated CLI identity can see the project through the Management API; it does not confirm database access or database permissions.

No SQL was executed. Therefore, the identity's ability to query the remote database, including whether it can do so with `database_read` alone, remains unverified.

## Findings

| Question | Finding |
|---|---|
| Project access check | **Confirmed for project visibility only.** The exact project reference appeared in the CLI project listing. Database access is **not verifiable** from this check. |
| CLI query syntax | `supabase db query --remote=<ref> --read-only "<SQL>"`. The installed help says the default target is local; `--remote=<ref>` selects a remote project. |
| Required CLI permissions | The installed CLI help lists `database_read` as required for `--remote` and `database_write` as possibly required. |
| Is `database_write` needed for a read-only query? | The documented permission model indicates that read access is required and write access is conditional for requests that may write. A `--read-only` query is designed to use `database_read` without `database_write`; this identity's actual authorization was not tested. |
| What does `--read-only` guarantee? | It constrains that query to a read-only transaction. It does not prove that the underlying database role lacks write privileges. |

## Safe check performed

Ran:

```powershell
supabase projects list --output-format json
```

The command is a project-listing operation, not a database query. Its output was filtered to check only whether the exact project reference was present; project details were not included in this report.

The CLI help for `supabase projects list` says it lists projects the logged-in user can access and requires the `projects_read` scoped-token permission. This is separate from the database permissions required by `db query`.

## Checks not performed

- No remote SQL query was run, including `SELECT 1`.
- No migrations, schema changes, or database writes were run.
- No service-role key or secret value was inspected or used.
- No credentials or database roles were created, and no permissions were granted or requested.
- No project files were staged, committed, pushed, or deployed.

## Remaining uncertainty

- Whether the authenticated CLI identity can connect to this project's database with `database_read`.
- Whether this project's authorization configuration accepts a read-only query without `database_write`.
- Whether any database-specific restrictions would prevent the query even if the CLI scope is sufficient.

## Safest next action

Obtain explicit owner approval before executing any remote SQL. If approved, verify access with a minimal read-only query against the exact project:

```powershell
supabase db query --remote=drqjlayhoxpmvkworyyu --read-only "SELECT 1;"
```

Do not grant or request additional permissions as part of this check. If the query is denied, stop and report the CLI's non-secret error details to the project owner.

## References

- [Supabase CLI `db query` documentation](https://supabase.com/docs/reference/cli/supabase-db-query)
- [Supabase CLI query handler](https://github.com/supabase/cli/blob/cf95fa8684b2356ac9e6def1fd70acde8b044f0d/apps/cli/src/commands/db/query/query.handler.ts)
- [Supabase CLI conditional permission mapping](https://github.com/supabase/cli/blob/cf95fa8684b2356ac9e6def1fd70acde8b044f0d/apps/cli/src/command-internal/command-permissions/fga-request-sets.ts)
