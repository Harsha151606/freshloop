# FreshLoop defensive review · 24 December 2026

The review covered the application source, database grants, role policies, pickup lifecycle, CSV ingestion, AI endpoints, build configuration and dependency lockfiles. It used disposable test accounts locally. No production system or external inbox was tested.

**Passed on the fifth migration.** TypeScript, lint, the production build, 53 automated tests and the extended local browser suite passed. Supabase reported zero warning or critical findings. All eight hosted access checks returned zero, including the contact fields and trigger checks that flagged issues before this migration.

A hosted database transaction scheduled a pickup, revoked verification, confirmed collection was blocked, cancelled the pickup and checked the restored quantity. The transaction rolled back and left no test users, listings, rescues or reviews. The full browser suite used local Supabase for this follow-up.

## Changes

| Area | Finding and fix |
| --- | --- |
| Pickup authorization | A recipient could lose verification after a claim. The transaction now locks and rechecks both memberships, verification, capacity, storage and deadlines before pickup and collection. Cancellation still restores stock once. A completed handover can still be recorded. |
| Contact privacy | The previous profile read grant included phone and email for rows visible to the caller. The new grant limits reads to the dashboard fields. The user's own email comes from Auth. |
| Account inputs | New profiles require a nonanonymous email account. Updated profile names, initials and phone fields have database length limits. Existing rows are preserved. |
| Import accuracy | Drafts with missing units or unrecognized storage now require explicit selection. Conflicting headers and ambiguous numeric formats are rejected. |
| Deployment configuration | Build checks reject server keys in browser variables, incomplete credentials, mixed demo and live settings, and insecure nonlocal origins. |
| AI processing | The provider response is capped at 64 KiB before JSON decoding, with a rule-based fallback. External provider calls were disabled for this review. |

## Repeatable checks

Run [verify-access.sql](supabase/verify-access.sql) as the database owner. All eight counts should be zero. It inspects RLS, anonymous and authenticated grants, protected fields, contact fields, privileged functions, RPC permissions and trigger registration. The local test suite runs the same checks.

The staging record and test instructions are in [STAGING.md](STAGING.md). The app and test dependency audits reported no known vulnerabilities at check time. Tests do not guarantee the absence of vulnerabilities.

## Release checks still needed

- Test email confirmation and recovery at the intended hosted HTTPS origin. Hosted delivery was intentionally excluded.
- Review deployment access, Auth settings, backups, gateway limits and monitoring. Recheck with production-sized account histories. Dashboard snapshots still load all permitted history in batches.
- If Gemini is enabled, verify the provider and data handling before sending real inventory.
- Capacity remains a per-claim kilogram limit. The application does not track remaining warehouse space across deliveries or infer kilograms from other units.
