import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPublicConfig } from '../src/lib/validate-config';

const live = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
};
test('configuration rejects server keys in either browser variable', () => {
  const legacy = (role: string) =>
    'test.' + Buffer.from(JSON.stringify({ role })).toString('base64url') + '.placeholder';
  checkPublicConfig({ ...live, NEXT_PUBLIC_SUPABASE_ANON_KEY: legacy('anon') });
  for (const key of ['sb_secret_test', legacy('service_role'), 'unsupported']) {
    assert.throws(() => checkPublicConfig({ ...live, NEXT_PUBLIC_SUPABASE_ANON_KEY: key }));
    assert.throws(() => checkPublicConfig({ ...live, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key }));
  }
});

test('configuration separates demo and live accounts and checks origins', () => {
  checkPublicConfig({ NEXT_PUBLIC_DEMO_MODE: 'true' });
  checkPublicConfig({ ...live, NEXT_PUBLIC_APP_URL: 'http://127.0.0.1:3737' });
  assert.throws(() => checkPublicConfig({ ...live, NEXT_PUBLIC_DEMO_MODE: 'true' }));
  assert.throws(() => checkPublicConfig({ NEXT_PUBLIC_SUPABASE_URL: live.NEXT_PUBLIC_SUPABASE_URL }));
  for (const url of ['http://example.com', 'https://u@example.com', 'https://example.com/path', 'invalid']) {
    assert.throws(() => checkPublicConfig({ ...live, NEXT_PUBLIC_APP_URL: url }));
    assert.throws(() => checkPublicConfig({ ...live, NEXT_PUBLIC_SUPABASE_URL: url }));
  }
});
