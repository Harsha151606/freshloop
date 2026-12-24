// Read-only health probe. Never send credentials to an origin supplied by a redirect.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const env = parseEnv(readFileSync(new URL('../.env.local', import.meta.url), 'utf8'));
const ref = process.env.FRESHLOOP_STAGING_REF || env.FRESHLOOP_STAGING_REF;
assert.match(ref || '', /^[a-z0-9]{20}$/, 'Set FRESHLOOP_STAGING_REF to the intended project reference');
const project = 'https://' + ref + '.supabase.co';
assert.equal(env.NEXT_PUBLIC_SUPABASE_URL, project);
assert.equal(env.NEXT_PUBLIC_DEMO_MODE, 'false');
const key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
assert.ok(key?.startsWith('sb_publishable_'), 'Use only the staging publishable key');
const check = (path) =>
  fetch(project + path, { headers: { apikey: key }, redirect: 'error', signal: AbortSignal.timeout(12000) });
const settings = await check('/auth/v1/settings');
assert.equal(settings.status, 200);
const auth = await settings.json();
assert.equal(auth.external.email, true);
assert.equal(auth.mailer_autoconfirm, false);
assert.equal(auth.disable_signup, false);
assert.ok(!auth.external.anonymous);
console.log('PASS staging Auth settings and public key');
for (const table of [
  'users',
  'profiles',
  'organizations',
  'food_listings',
  'rescue_requests',
  'pickup_assignments',
  'impact_records',
]) {
  const response = await check('/rest/v1/' + table + '?select=id&limit=0');
  assert.ok([401, 403].includes(response.status), 'Expected anonymous denial for ' + table);
  assert.equal((await response.json()).code, '42501');
}
console.log('PASS anonymous access denied on all seven public application tables');
