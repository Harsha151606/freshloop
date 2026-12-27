# FreshLoop

Food donation, matching and rescue coordination with a free local demo.

## Run and verify

Use Node.js 20.19+ on v20, 22.13+ on v22, or 24+ and npm. With dependencies already in the npm cache, installation and all QA commands can run offline:

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run dev
npm run check
```

Open http://localhost:3000/demo. `npm run check` runs ESLint, TypeScript/unit/API regressions, local PostgreSQL policy tests (PGlite), and a production build. The build performs TypeScript checking. No cloud project is needed. On a machine without cached packages, installing dependencies requires downloading the open-source packages; the offline install intentionally fails instead of using the network.

The scripts use Next.js's supported Webpack builder and standard Tailwind PostCSS processing. This avoids the compiler worker port restriction seen with Turbopack in the QA environment. External font downloads, provider AI calls and automatic Next advisory requests are disabled. Dependencies are pinned in package-lock.json; no claim is made that a local inspection replaces a current advisory audit.

ESLint 10 uses the compatibility layer in eslint-config-next 16.5.3. Three scoped npm overrides align the ESLint peer dependency of eslint-plugin-react, eslint-plugin-import and eslint-plugin-jsx-a11y with the root version. Their published peer ranges still end at v9. Recheck the overrides and fixture diagnostics whenever the plugins or Next.js change.

## Demo and shared accounts

The demo stores synthetic data in localStorage. A storage failure displays a warning; malformed records are backed up under the demo key suffixed with `:invalid-backup` when storage permits. Demo state is user-editable and is not an authorization boundary.

For shared accounts, configure the two Supabase public environment values shown in `.env.example`. Use a local Supabase installation to keep testing entirely local. Apply the SQL migrations in filename order through your existing database migration process. Never place a service-role key in a `NEXT_PUBLIC_` variable. No database migration or cloud deployment is run automatically by this app or this QA update.

Signed-in accounts read database records into memory, post listings to the protected table, and use atomic RPCs for claims and rescue transitions. Database policies bind mutations to the authenticated user. Reload or **Refresh data** retrieves changes made by other accounts; successful mutations refresh automatically. There is no background polling. A failed refresh keeps the last successful snapshot with a visible stale-data warning. Live records are not saved in account localStorage, and old local-only account records are not uploaded automatically.

Signup creates a private profile, application user and organization where appropriate. A trusted database administrator must verify a recipient organization and configure its real storage, capacity and contact details before it can claim food. Self-service verification and role elevation are deliberately unavailable. The dashboard directory exposes organization contact details to authenticated users, while user email/profile records are limited to their owner and administrators. The administration screen reviews organization details; it does not grant verification.

The forward hardening migration validates existing inventory. Invalid legacy rows or conflicting identities can make it stop; review and repair such data deliberately before deployment. Do not edit already deployed migrations. The local tests start from an empty database and do not prove compatibility with an unknown production dataset.

## Workflow and input rules

Claims reserve inventory atomically. Collection and delivery follow the lifecycle and require the relevant participant. Cancellation restores only food that has not been collected and never republishes withdrawn/expired inventory. Expired food cannot advance through pickup or delivery. Delivery records impact once.

Quantities support two decimal places. Non-kg units require a measured kg-per-unit value (up to six decimal places); the app does not guess weight from portions or packs. CSV import supports quoted fields and headers, then requires donor review and explicit safety dates. Explanations and extraction are deterministic and require no paid API.

## QA scope

The 26 December 2026 audit includes browser flows, local database/RLS tests, malformed inputs, account isolation, lifecycle and inventory regressions, accessibility interactions, lint and production build. External dependency advisory checks were excluded at the user's request. Hosted Supabase/email delivery, real-world food-safety procedures, production data migration and load testing require separate validation. Local test success is not a guarantee that no undiscovered defect exists.
