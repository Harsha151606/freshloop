# FreshLoop staging verification · 27 December 2026

## Migration six

The hosted staging database had the first five migrations and no user or application rows. A rollback-only rehearsal created synthetic donor and recipient accounts, listings in kilograms and packs, and a completed rescue. The upgrade preserved the original rows, including the maximum historical weight of 99,999,999.99 kg. The new column type `numeric(16,8)` keeps all eight integer digits and supports eight fractional digits.

The hosted release wrapped the migration SQL in a single transaction with a short lock timeout, before-and-after comparisons of both altered tables, and access checks. The digest in `scripts/staging-history.mjs` covers the canonical file inside that wrapper. All eight access checks passed. A separate staging transaction rejected an overweight claim and delivered 2.51 packs at 2.123457 kg per pack. It recorded 5.32987707 kg and left 5.49 packs available. The transaction rolled back. Row counts and fingerprints matched the baseline for Auth users and all nine application tables.

## Earlier checks through migration five · 24 December 2026

The production build ran locally against a separate Supabase staging project using synthetic accounts. No production data was copied. No hosted email delivery was attempted.

### Follow-up security review

[Review and remaining checks](SECURITY-REVIEW.md) · All 53 automated tests and the extended local browser suite passed on the fifth migration. The eight hosted database access checks returned zero findings.

### Original hosted results through migration four

| Workflow | Verified outcome |
| --- | --- |
| Sign-in and access | Six preconfirmed temporary users across four roles. Login, profile isolation, dashboard restrictions, settings, sign-out and denied direct writes passed. |
| Donations | Manual and CSV entry, validation, persistence, rule-based prioritization, mobile filtering, refresh and incompatible storage passed. |
| Review | Unverified claims failed. Two approvals and one revocation appeared in the private audit trail. Capacity and elapsed deadlines were enforced. |
| Rescue | Partial acceptance, duplicate prevention, one-time stock restoration, volunteer delivery and recipient pickup with donor collection passed. |
| Concurrent requests | Two recipients requested four of five packs each. One succeeded. Two volunteers competed for the pickup. Only one was assigned. Simultaneous completion produced one impact record. |
| Reconciliation | Five listings, three deliveries, one cancellation, three impact records and zero inventory discrepancies. Two weighed deliveries totaled 25 kg and 75 estimated meals. Packs contributed no weight or meals. |
| Access and limits | Anonymous reads failed on all seven public tables. Per-account rate limits and independent quotas passed. All nine application tables have RLS. Advisor checks returned no warnings or critical findings. |
| Cleanup | Removed all six test accounts and their data. Auth users and all nine application tables were verified empty. No test admin remains. |

All 49 automated tests, type checking, lint, production build, HTTP smoke checks and both npm audits passed. Local Supabase with Mailpit also passed registration, email confirmation, password recovery and sign-in with the new password. Hosted email delivery was excluded by request. No external test messages were sent.

## Database history

The staging database was empty. All seven preflight queries returned zero findings. Supabase assigned the following versions. Do not reapply these migrations.

| File version | Staging version | Migration |
| --- | --- | --- |
| 20261024000001 | 20261224082944 | freshloop_schema |
| 20261024000002 | 20261224083117 | auth_profiles_and_roles |
| 20261224000001 | 20261224083213 | secure_operations |
| 20261224090000 | 20261224083413 | private_operations_and_indexes |
| 20261224124540 | 20261224130213 | enforce_workflow_guards |
| 20261226000003 | 20261227170921 | harden_identity_and_claims |

The fourth migration moved privileged implementations into the private schema, preserved the public API, enabled RLS on the two private tables and indexed five foreign keys. Keep freshloop_private outside the exposed schemas. Tables without client policies intentionally deny direct access.

For this hosted project only, `node scripts/staging-history.mjs` verifies file digests and prints a temporary CLI work directory with matching versions. Use that directory when comparing future migrations to staging. The script makes no network calls. Keep the canonical filenames for other installations.

## Repeat checks

Copy `.env.example` to `.env.local`. Supply the staging project URL, publishable key and the matching project reference in `FRESHLOOP_STAGING_REF`. Keep demo mode off. Run `node scripts/check-staging.mjs` for a read-only check.

To repeat browser workflows in isolation, use Node 24, Chrome and a local Docker engine. On systems supported by the Supabase CLI native runtime, you can instead run `export FRESHLOOP_TEST_RUNTIME=native` before all commands below. The suite builds for a loopback Supabase stack, captures mail locally and removes its database fixtures. Rebuild before switching back to hosted staging.

```sh
npm ci
npm --prefix e2e ci
npm --prefix e2e start
npm --prefix e2e test
npm --prefix e2e stop
```

## Before release

Verify [email delivery](https://supabase.com/docs/guides/auth/auth-smtp) and [redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) on the intended HTTPS origin. Provision a trusted administrator. Review backups, monitoring, traffic limits and representative load in [the deployment guide](DEPLOYMENT.md). Gemini was disabled. Verify it separately if enabled. These tests used a small dataset and did not measure production throughput.
