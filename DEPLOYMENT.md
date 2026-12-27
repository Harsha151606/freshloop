# Deploying FreshLoop

## 1. Prepare a staging project

Use a dedicated Supabase project and a server-capable Next.js host. Take a database backup and confirm the restore path before upgrading a populated installation. Keep the private schema out of Supabase's exposed API schemas.

The [hosted staging project](STAGING.md) passed the sixth migration, including a rehearsal with historical records. Check the migration history on each target independently. Hosted version numbers can differ. Run [the read-only access checks](supabase/verify-access.sql) after permission changes.

**New database.** Apply each file in [supabase/migrations](supabase/migrations/) once, in filename order, with a separate transaction per migration. The schema uses Supabase's Auth schema and PostgreSQL roles. The second migration extends an enum used by the third. Finish all migrations before accepting signups.

**Existing database.** Skip steps already recorded for this installation. Confirm both October migrations are applied. Run [preflight.sql](supabase/preflight.sql) as a database administrator. Reconcile duplicate active claims, missing profiles, mismatched inventory and historical memberships. Confirm every administrator and organization assignment from trusted records. The old profile policy allowed users to change organization IDs. The upgrade preserves existing assignments and cannot determine which were authorized. Pause writes while applying [the December migration](supabase/migrations/20261224000001_secure_operations.sql) followed by [private operations and indexes](supabase/migrations/20261224090000_private_operations_and_indexes.sql) and [workflow guards](supabase/migrations/20261224124540_enforce_workflow_guards.sql). Apply [measured weight checks](supabase/migrations/20261226000003_harden_identity_and_claims.sql) before switching application versions. Migration six keeps existing rows intact, adds an optional measured weight per unit and preserves the original integer range of impact weights. It adds a measured-listing operation and updates capacity and impact checks. Large tables may require a maintenance window.

**Browser data.** The prototype mixed simulated and signed-in records in the local key `freshloop-ai-demo-state`. This release ignores that key. It neither imports nor deletes those records. Have the data owner verify any records that must be retained before manually re-entering them. Remove obsolete local data on shared devices after review.

The fifth migration requires email accounts and current UUID-backed memberships for pickup. It checks new or updated profiles. Review legacy names (1–100 characters), phone numbers (up to 32 characters) and initials (up to 8 characters) before validating profile_display_limits on pre-existing rows.

## 2. Configure authentication and hosting

- Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `NEXT_PUBLIC_APP_URL` before building. Supply the same values at runtime. Use HTTPS for the deployed origins. The app URL is the origin only. A legacy public anon key is supported. Never place service-role keys, admin credentials or provider secrets in public variables.
- Set the Supabase Auth Site URL to the deployed origin. Allow only your intended callback URLs, including `/auth/callback` and `/auth/callback?next=/reset-password` on that origin. Enable email confirmation, configure a mail sender, disable anonymous sign-ins, and configure password rules and sign-in throttles in Auth. The form's password hints alone do not enforce an Auth policy.
- Set `NEXT_PUBLIC_DEMO_MODE=false`. When keys are absent in a normal production build, account access is unavailable. Demo mode requires a separate build without Supabase credentials.
- Run `npm ci`, the checks in the README, and `npm run build`. Use `npm start` or a managed Next.js runtime. Production builds use Webpack and Tailwind PostCSS. Static export cannot serve the authentication and AI handlers.
- Terminate TLS at the host, restrict accepted hostnames and configure HSTS there after confirming HTTPS coverage. Preserve cookies and no-store headers. Do not cache account pages, dashboard responses, callbacks, AI routes or responses containing Set-Cookie in shared caches. Serve local static assets through the normal Next.js cache.
- Live account and dashboard documents use per-request script nonces. Static marketing and sandbox pages permit inline scripts for Next.js hydration. Test any added script, style or external origin against the content security policy.

## 3. Provision administrators and organizations

Register a dedicated volunteer account for the first administrator. Confirm the person's identity and email through a trusted channel. Retrieve the UUID from Supabase Auth and run the following as the database owner, replacing the placeholder. The public registration form cannot create administrators.

```sql
update public.profiles
set role = 'admin'
where id = '<confirmed-account-uuid>'::uuid
  and role = 'volunteer' and organization_id is null
returning id, role;
```

Confirm exactly one intended account was changed. Sign out and sign in again. Use **Administration → Review** to record verified capacity, area, city and storage after checking the organization independently. An administrator can revoke verification. The private review log records the reviewer, organization, decision and timestamp. The live administrator cannot act as a donor, recipient or volunteer. Maintain separate operational accounts.

A donor can post for its own organization. A recipient needs a verified organization to claim food. Capacity is checked in kilograms for kg listings and other units with a measured weight. Legacy listings without a known mass require manual review. Recipients may schedule their own pickup or a volunteer may take an open request. The donor or assigned volunteer confirms collection. The recipient or assigned volunteer confirms delivery. Only pre-collection cancellations restore stock. Delivered and cancelled records are terminal. Unmeasured counts contribute zero kg to impact estimates.

## 4. Enable optional AI

Only if external processing and its cost are approved, set `FRESHLOOP_ENABLE_GEMINI=true` and `GEMINI_API_KEY` in the host's secret manager and choose a supported `GEMINI_MODEL` for the project. Confirm that sending food names, inventory text, urgency reasons and quantities to the provider fits your data handling requirements. Omit private contact details from CSV rows. Leave the opt-in flag unset or false for rule-based explanations and CSV parsing, even when a key exists.

The two routes share a database counter of 10 requests per account per calendar minute. They reject inputs larger than 16 KiB. CSV content is limited to 4,000 characters and the parser reads up to 50 data rows. Gemini requests time out after eight seconds. Review every draft, supply the actual pickup and expiry times, and confirm storage and allergens. Provider output never authorizes a rescue. Configure ingress limits, provider quotas and spending alerts separately. An account quota alone cannot control total traffic.

## 5. Verify and release

1. Use separate browser profiles in staging. Check registration, confirmation emails, recovery links, sign-out, revocation and a denied administrator visit. Check that no demo records appear.
2. Post a listing and try two simultaneous claims whose sum exceeds stock. Confirm that the successful amounts never exceed inventory. Confirm one cancellation restores stock once. Repeat for collection, delivery and impact history.
3. Test an unverified recipient, incompatible storage, a missed deadline and two volunteers competing for one pickup. Check both the UI and committed database rows.
4. Monitor authorization failures, API 429/5xx counts, database timings, request latency and provider spend. Avoid recording cookies, password-reset codes, keys, AI prompts or CSV contents. Test representative histories and concurrent users before increasing traffic. The current client reads all authorized rows in 250-row batches. Set the Supabase API row limit to at least 250. Large histories will need server-side aggregation or narrower history queries.
5. Keep the previous release and a validated backup. If rollout fails, pause writes and reconcile any newly committed transactions. Restore a compatible database and application together in a controlled environment before reopening traffic. Rolling back the app alone would leave an incompatible RPC contract.

Relevant implementation references include [Supabase server-side auth](https://supabase.com/docs/guides/auth/server-side/nextjs), [PostgreSQL row-level security in Supabase](https://supabase.com/docs/guides/database/postgres/row-level-security), [Next.js authentication](https://nextjs.org/docs/app/guides/authentication) and [Gemini models](https://ai.google.dev/gemini-api/docs/models).
