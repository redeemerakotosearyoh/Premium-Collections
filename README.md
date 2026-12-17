# Premium Collections

Premium Collections is a mobile-first live-shopping application for a Ghanaian clothing business. Customers can watch an embedded YouTube Live broadcast, comment and react in the app, view announcements and business information, and submit clothing purchase requests. The Business Owner and Developer have separate administrative dashboards.

## Requirements

- Node.js `24.22.1` (see [`.node-version`](./.node-version))
- npm
- Git

The root [`package-lock.json`](./package-lock.json) is the source of truth for dependency installation. Use `npm ci` to install the locked dependency tree.

## Technology

- React, TypeScript, Vite, Tailwind CSS, and Lucide icons
- Express backend with server-side authorization
- Supabase/PostgreSQL through a server-only REST client, with development-only local JSON stores for supported features
- Official YouTube embedded player
- PWA manifest and service worker

## Important environment safety

The backend selects Supabase when both its URL and service-role key are configured; `NODE_ENV=development` does not make that database safe for test writes. Keep both values blank for local-only development unless the target project has been explicitly approved for that environment. When configured, `SUPABASE_EXPECTED_PROJECT_REF` must match the project URL. Read the [Supabase setup and migration guidance](./supabase/README.md) before connecting to a remote project.

Never use production or an environment of unknown purpose for test data.

Never put Supabase service-role credentials, database passwords, dashboard credentials, or session secrets in frontend variables or source control. `VITE_*` variables are included in the frontend build and must never contain secrets. The frontend calls the Express API and must not connect directly with a service-role key.

## Local commands

Install the Node.js version specified by `.node-version`, then run:

```powershell
npm ci
Copy-Item backend\.env.example backend\.env
```

In `backend\.env`, set `DEV_AUTH_USERNAME` to the intended local Owner username and leave `SUPABASE_URL`, `SUPABASE_EXPECTED_PROJECT_REF`, and `SUPABASE_SERVICE_ROLE_KEY` blank for local-only persistence. Then run `npm run setup:secrets` in an interactive terminal to create the local Owner/Developer credentials and generated secrets. Do not copy production credentials into this file.

The optional root [`.env.example`](./.env.example) can be copied to `.env.local` to configure the Vite development proxy. The default proxy already targets `http://127.0.0.1:3001`; leave `VITE_API_BASE_URL` blank for same-origin/proxied requests. Frontend and backend can be started in separate terminals:

```powershell
npm run backend
npm run dev
```

`npm run backend` loads `backend/.env`; if Supabase URL and service-role credentials are configured, it uses that remote project. Review the target before starting it. `npm run dev:all` starts both processes together and has the same backend-target warning.

For an explicitly approved staging target, copy the staging values into `backend/.env.staging` and start the backend with `npm run backend:staging`. The staging file must set `NODE_ENV=staging` and the matching `SUPABASE_EXPECTED_PROJECT_REF`. This command will not start if the staging file is missing.

Available validation scripts:

| Command | Purpose |
|---|---|
| `npm run test:backend` | Run the backend test suite using test/fake persistence. |
| `npm run lint` | Run ESLint. |
| `npm run build` | Type-check and create the production frontend build. |
| `npm run parse:sql` | Parse the configured local verification SQL with `sql-formatter`; does not execute SQL or validate against a live PostgreSQL server. |

Database migrations are under `supabase/migrations/`; their presence in the repository does not mean they have been applied. Do not run migration or remote database commands until the target is confirmed as isolated staging and the migration set is approved.

## Documentation

- [Deployment, GitHub workflow, and rollback](./DEPLOYMENT.md)
- [PWA and browser update testing](./docs/pwa-update-testing.md)
- [Backend setup and operations](./backend/README.md)
- [Application feature inventory](./APPLICATION_FEATURE_INVENTORY.md)
- [Supabase setup and migration guidance](./supabase/README.md)
- [YouTube Live performance and limitations](./docs/youtube-live-performance.md)
- [Android live skin retouching](./docs/android-skin-retouching.md)
- [Android app build and release](./docs/android-app-build-and-release.md)
