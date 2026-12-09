# Supabase setup and migrations

The Express backend connects to Supabase using server-side environment variables. Keep `SUPABASE_URL`, `SUPABASE_EXPECTED_PROJECT_REF`, and `SUPABASE_SERVICE_ROLE_KEY` empty for local-only development unless the target project has been explicitly approved. Never put the service-role key in frontend code or a `VITE_*` variable.

## Migration directories

- `migrations/` is the Supabase CLI migration directory. The SQL files there are local candidates unless explicitly listed in the production batch and approval manifest; approval is still conditional on all safety gates passing and does not mean a migration has been applied or verified remotely.
- `review/` contains SQL drafts and migrations that are not approved for CLI application. In particular, the phase-2 follow-up is marked review-only, and the push-delivery lifecycle and cancellation SQL depend on that reviewed schema. Do not copy these files into `migrations/` or apply them without explicit review and approval.

The current `migrations/` directory is not certified as a complete clean-install sequence. Before any remote database operation, inspect the existing schema and migration history, resolve dependencies, review RLS and grants, obtain approval for the exact sequence, and follow an approved recovery plan. Prefer isolated staging; production writes are permitted only through the gated process documented below. Do not infer the remote database state from local files.

## Local checks

`npm run parse:sql` formats/parses the configured local verification SQL only. It does not execute SQL, validate migrations against PostgreSQL, or contact Supabase. The `supabase/.temp/` directory is local CLI state and must not be published.

## Production migration preflight

[`production-migration-batch.json`](./production-migration-batch.json) records the exact twelve-file production batch. In addition to the previously approved repair migrations, it includes durable 30- and 90-minute reminders after successful initial push delivery and transactional soft-removal of comments when a session ends, preserving linked purchase claims. The batch is authorized only subject to fresh migration-history and checksum matching, verified backup/restore, dependency checks, production schema verification, and an exact isolated dry run. The read-only schema check found `page_live_messages` already present, so no supplemental pagination migration is authorized in this batch.

The batch also records nine explicitly deferred local migrations. The preflight requires the fresh remote pending set to equal the approved batch plus this exact deferred list; it reports deferred versions separately and stops on any additional or changed version. Deferred migrations are not copied into the isolated CLI directory or applied. In particular, the pause-state removal remains deferred because it drops a column.

[`scripts/run-approved-supabase-migrations.ps1`](../scripts/run-approved-supabase-migrations.ps1) runs read-only by default. It verifies all migration checksums, tests PostgreSQL authentication before reading remote history, compares every local and remote version, checks required pre-existing relations, creates and structurally validates a protected custom-format backup, attempts a restore into an isolated local PostgreSQL instance, runs the production schema verifier, and dry-runs an isolated directory containing only the exact authorized migrations plus stubs derived from live remote history. The dry run skips Vault changes, does not use a hard-coded migration baseline, and does not use `--include-all`.

The script prefers the direct endpoint when reachable and otherwise uses the Dashboard's Session Pooler settings; it rejects the transaction pooler. The database password is entered locally through a secure prompt, passed only through environment variables for database tools, and cleared afterward. The local restore temporarily removes the production password from child-process environments and disables SSL only for loopback connections. Reports and backups are stored under the current user's local application data with restricted access.

Production application is deliberately separate from the default preflight. The optional `-ApplyApprovedMigrations` switch requires a successful backup and isolated restore, matching live history with only explicitly deferred versions outstanding, present dependencies, a usable schema-verifier result with no out-of-batch gaps, an exact dry-run, and a second local typed confirmation (`APPLY <project-ref>`). It pushes only the isolated, checksum-verified twelve-file batch, then verifies fresh history and production schema. It does not mark a migration as applied when a matching schema object already exists. Do not use the switch unless the current task explicitly authorizes production writes.
