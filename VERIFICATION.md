# Initial local verification

See [the subsequent hosted staging verification](STAGING.md) for live tests and current findings.

Checked locally with Node.js 24.18.0, npm 11.16.0 and Next.js 16.5.3. No hosted accounts, production databases or provider keys were used.

| Check | Result |
| --- | --- |
| Clean dependency install, TypeScript, ESLint | Passed with zero lint warnings |
| Node test runner | 49 tests passed, including a PostgreSQL integration test |
| npm dependency audit | Zero known vulnerabilities reported at verification time |
| Next.js production builds | Passed for live mode and the isolated sandbox |
| Production HTTP smoke tests | Protected redirects, private cache headers, callback error handling, nonce rotation, disabled demo route and anonymous AI rejection passed |
| Headless Chrome with local Supabase API fixtures | Login, donor restrictions, authenticated CSV fallback, publishing, reload and sign-out passed |
| Headless Chrome in the sandbox | CSV draft, listing, recipient acceptance, pickup scheduling, collection, delivery, impact page and decision room passed |

The database test applies the original migrations, runs the read-only preflight, and applies the upgrade to an embedded PostgreSQL database with test Auth roles. It checks profile isolation, blocked direct writes, verification and revocation, quantity limits, missed deadlines, storage compatibility, duplicate claims, volunteer assignment, cancellation, delivery, non-weight units and per-account quotas. It runs in one database session. Use the [staging checklist](DEPLOYMENT.md) to test actual concurrent transactions, Supabase Auth, PostgREST and email delivery.

## Initial JavaScript

The comparison uses the same Next.js version, Webpack compiler and Tailwind PostCSS integration for the baseline source and the updated application. Values sum the gzip sizes of unique JavaScript files referenced by script tags in the initial HTML. The updated live pages used the local donor fixture. These measurements exclude inline data, deferred scripts and API traffic. They do not measure page-load time or server throughput.

| Page | Baseline | Updated live build | Change |
| --- | ---: | ---: | ---: |
| Landing page | 262.1 KiB | 185.5 KiB | −29.2% |
| Dashboard | 269.5 KiB | 194.9 KiB | −27.7% |
| Impact report | 381.4 KiB | 258.5 KiB | −32.2% |

The separate demo build measured 185.4, 270.9 and 269.9 KiB respectively. It retains sample users and local operations. The landing page no longer initializes account state. The impact report uses labeled bars in place of a charting dependency. Dashboard lookups use maps, and the decision room selects the best eligible recipient in one pass. Lists render a page at a time.

## Remaining rollout work

- Check the migration and existing membership records against a staging copy. Historical browser records are intentionally excluded.
- Confirm the provider model and quotas if Gemini is enabled. Only the local parser and mocked provider responses were exercised.
- Measure concurrent claims, real network latency, large account histories and mobile performance in the target environment. Full snapshot refreshes still read all authorized history in batches.
- Configure monitoring, backups, the public origin, email delivery, and host-level traffic limits before cutover.
