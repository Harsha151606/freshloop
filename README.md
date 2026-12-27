# FreshLoop

FreshLoop coordinates surplus food donations, recipient claims, pickup assignments and delivery records. It uses the Next.js App Router, React, TypeScript, Supabase Auth and PostgreSQL. AI assistance is optional.

## Staging

See the [security review](SECURITY-REVIEW.md) for the latest changes and release checks.

See [staging results and repeatable checks](STAGING.md) for the local browser suite and read-only staging checks. Environment files stay local. Apply the six migrations in filename order on a test copy before switching to this version. The last migration adds measured unit weights. The first five migrations are unchanged.

## Run locally with registration and login

Use Node.js 24. From the project folder, install both sets of dependencies once.

```sh
npm ci --no-audit --no-fund
npm ci --prefix e2e --no-audit --no-fund
```

Start the app and its local Supabase services with `npm run dev:local`. The first start downloads the local services and applies the database migrations. The default runtime is native. For a local Docker engine, use `FRESHLOOP_TEST_RUNTIME=docker npm run dev:local` and use the same runtime when stopping.

1. Open [Register](http://127.0.0.1:3001/register). Use this exact address so the app and confirmation link share the same browser session.
2. Create a local account with a test password. Select **Open local inbox** on the account page and follow the confirmation link in the same browser. Mail stays on this computer.
3. Sign out and [log in](http://127.0.0.1:3001/login) with that account. Hosted accounts and demo profiles are separate.

Press Ctrl+C to stop the app. Run `npm run dev:stop` to stop the database and inbox while keeping local accounts. Restart with `npm run dev:local`.

## Run the sandbox

Use Node.js 24 and npm. With no Supabase variables set, run the following commands from this directory.

```sh
npm ci --no-audit --no-fund
npm run dev
```

Open [the demo selector](http://localhost:3000/demo) or [start directly as a donor](http://localhost:3000/demo?persona=donor). Post a listing as a donor, switch to a recipient to claim it, then switch to a volunteer to complete the pickup. These records stay in this browser. To build an isolated demo with the production compiler, set `NEXT_PUBLIC_DEMO_MODE=true` and leave both Supabase credentials empty.

## Run with live accounts

1. Follow [the deployment guide](DEPLOYMENT.md) to apply the schema in staging and configure Auth.
2. Copy `.env.example` to `.env.local`. Set the public Supabase URL, publishable key and the exact application origin. Keep the demo flag off. Leave the Gemini key empty to use local rules.
3. Run `npm run build` and `npm start`. Rebuild whenever public configuration changes. Use a separate Supabase project for each environment.

Live records come from PostgreSQL. The browser keeps an in-memory snapshot of rows visible to the signed-in account. The dashboard reloads changed tables after a write, refreshes on refocus after 30 seconds, and includes a manual refresh control. Database transactions make the final decision when another user has already claimed the food.

## QA and measured quantities

Enter the measured kilograms per unit when posting packs, pieces, portions or litres. A CSV draft can include a `weight_per_unit_kg` column. The server checks the weight and recipient capacity. Unweighed historical deliveries remain in the rescue count without contributing to mass totals.

The sandbox uses `freshloop-sandbox-v2` in browser storage. If the data cannot be read or saved, the dashboard warns you. Recovery preserves invalid records under the same key with `:invalid-backup` appended. Live accounts use the server and do not share the sandbox state.

## Check a release

```sh
npm run typecheck
npm run lint
npm test
npm run test:db
npm ls --all
npm run build
npm run smoke
```

The smoke command starts and stops a loopback server on port 3737. Use a live-mode build with the public placeholders from [the CI workflow](.github/workflows/quality.yml) for this check. No server secret is needed. The database test creates an in-memory PostgreSQL instance using PGlite, applies all migrations, and exercises the policies under simulated Supabase roles.

### Local browser test

Use a clean shell with both Supabase variables unset and Chrome installed. Install the e2e dependencies first. Run `NEXT_PUBLIC_DEMO_MODE=true npm run build` followed by `NEXT_PUBLIC_DEMO_MODE=true npm run smoke:demo`. Chrome connects only to the local app. The test checks mobile focus, CSV review, measured weight, reservation, delivery and the impact dashboard.

GitHub Actions runs the account-mode smoke checks and the isolated Chrome demo separately. Dependency checks inspect the installed tree locally. CI skips online advisory requests. Vercel deploys `main` automatically after the database rollout. Both QA branches remain excluded in `vercel.json`. Before pushing future database-dependent changes, verify the matching migration in staging and apply it to the target database. Vercel builds do not run database migrations.

## Code map

| Area | Implementation |
| --- | --- |
| Session refresh, protected routes and script nonces | `src/proxy.ts`, `src/lib/server-auth.ts`, dashboard layouts |
| Account data and writes | `src/lib/live-data.ts`, `src/lib/operations.ts`, `supabase/migrations/` |
| Demo state and shared read selectors | `src/lib/store.ts` |
| Ranking and matching | `src/lib/urgency-engine.ts`, `src/lib/matching-engine.ts` |
| CSV drafts and AI briefings | `src/lib/ai-service.ts`, `src/lib/ai-server.ts`, `src/app/api/ai/` |

See [release verification](VERIFICATION.md) for measured bundle sizes, test coverage and remaining rollout checks.
