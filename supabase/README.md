# Supabase setup and migrations

The Express backend connects to Supabase using server-side environment variables. Keep `SUPABASE_URL`, `SUPABASE_EXPECTED_PROJECT_REF`, and `SUPABASE_SERVICE_ROLE_KEY` empty for local-only development unless the target project has been explicitly approved. Never put the service-role key in frontend code or a `VITE_*` variable.

## Migration directories

- `migrations/` is the Supabase CLI migration directory. The SQL files there are local candidates; their presence does not mean they have been reviewed, applied, or verified against a remote database.
- `review/` contains SQL drafts and migrations that are not approved for CLI application. In particular, the phase-2 follow-up is marked review-only, and the push-delivery lifecycle and cancellation SQL depend on that reviewed schema. Do not copy these files into `migrations/` or apply them without explicit review and approval.

The current `migrations/` directory is not certified as a complete clean-install sequence. Before any remote database operation, confirm the target is isolated staging, inspect the existing schema and migration history, resolve dependencies, review RLS and grants, obtain approval for the exact sequence, and follow an approved recovery plan. Do not infer the remote database state from local files.

## Local checks

`npm run parse:sql` formats/parses the configured local verification SQL only. It does not execute SQL, validate migrations against PostgreSQL, or contact Supabase. The `supabase/.temp/` directory is local CLI state and must not be published.
