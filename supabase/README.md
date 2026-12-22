# Supabase setup and migrations

The Express backend connects to Supabase using server-side environment variables. Keep `SUPABASE_URL`, `SUPABASE_EXPECTED_PROJECT_REF`, and `SUPABASE_SERVICE_ROLE_KEY` empty for local-only development unless the target project has been explicitly approved. Never put the service-role key in frontend code or a `VITE_*` variable.

## Migration directories

- `migrations/` is the Supabase CLI migration directory. The SQL files there are local candidates unless explicitly listed in the production batch and approval manifest; approval is still conditional on all safety gates passing and does not mean a migration has been applied or verified remotely.
- `review/` contains SQL drafts and migrations that are not approved for CLI application. In particular, the phase-2 follow-up is marked review-only, and the push-delivery lifecycle and cancellation SQL depend on that reviewed schema. Do not copy these files into `migrations/` or apply them without explicit review and approval.

The current `migrations/` directory is not certified as a complete clean-install sequence. Before any remote database operation, inspect the existing schema and migration history, resolve dependencies, review RLS and grants, obtain approval for the exact sequence, and follow an approved recovery plan. Prefer isolated staging; production writes are permitted only through the gated process documented below. Do not infer the remote database state from local files.

## Local checks

`npm run parse:sql` formats/parses the configured local verification SQL only. It does not execute SQL, validate migrations against PostgreSQL, or contact Supabase. The `supabase/.temp/` directory is local CLI state and must not be published.

## Production migration preflight

[`production-migration-batch.json`](./production-migration-batch.json) records the exact current production authorization: only `20261222062450_youtube_streaming_compatibility.sql` is approved to proceed through the existing safety gates, with SHA-256 `06370FA5B2C1A905F7A974CE9F69A02EBFFB85C837282BB931102D06ECCF95FA`. This authorization is not permission to apply it: the project owner must independently confirm the production project, all fresh preflight gates must pass, and separate explicit approval is required immediately before application.

The preflight compares fresh remote history against local versions. A migration in the approved batch that is already recorded as applied remotely is normally treated as satisfied, not as an expected pending migration; this batch specifically requires `20261222062450` to remain pending and stops if it is already applied. Only approved migrations still pending remotely can enter the isolated dry run. Every other pending local migration must be explicitly deferred, and remote-only versions stop the preflight.

The verified baseline has 10 older pending versions—`20261202090000`, `20261202140000`, `20261202150000`, `20261203010000`, `20261204010000`, `20261207100000`, `20261207120000`, `20261208140000`, `20261208150000`, and `20261209110000`—all explicitly deferred, plus the separately deferred `20261221211500_youtube_broadcast_attempt_id.sql`. Its grant changes are redundant for the verified production schema, and the approved compatibility migration independently adds nullable UUID `attempt_id` without a default or backfill. Do not apply or repair the history of this deferred migration. The exact excluded set is recorded in `excludedFromBatch`; the runner and approval manifest must continue to agree on every deferred local version.

`20261215210000_youtube_channel_identity.sql` and `20261210140000_stream_appearance.sql` are recorded as applied remotely and are historical approvals only; neither may be reapplied. All other pending migrations remain outside the approved batch. A changed or unexpected remote history must stop the run for review.

[`scripts/run-approved-supabase-migrations.ps1`](../scripts/run-approved-supabase-migrations.ps1) runs read-only by default. It checks that the batch, approval manifest, and runner agree; verifies the approved and candidate file checksums; tests PostgreSQL authentication before reading remote history; compares local and remote versions; checks required pre-existing relations; creates and structurally validates a protected custom-format backup; attempts a restore into an isolated local PostgreSQL instance; runs the production schema verifier; and dry-runs an isolated directory containing only the authorized pending migrations plus stubs derived from applied remote history. The dry run skips Vault changes, does not use a hard-coded migration baseline, and does not use `--include-all`.

The script prefers the direct endpoint when reachable and otherwise uses the approved Session Pooler settings; it rejects the transaction pooler. The database password is entered locally through a secure prompt, passed only through environment variables for database tools, and cleared afterward. The local restore temporarily removes the production password from child-process environments and disables SSL only for loopback connections. Reports and backups are stored under the current user's local application data with restricted access.

Production application is deliberately separate from the default preflight. The optional `-ApplyApprovedMigrations` switch requires a successful backup and isolated restore, matching live history with only explicitly deferred versions outstanding, present dependencies, a usable schema-verifier result with no out-of-batch gaps, an exact dry run, and a second local typed confirmation (`APPLY <project-ref>`). It can push only the isolated, checksum-verified pending subset of the approved batch. Do not use the switch unless the current task explicitly authorizes production writes.
