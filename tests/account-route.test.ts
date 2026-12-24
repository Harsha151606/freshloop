import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { POST } from '../src/app/api/account/route';
import { generate } from '../src/lib/ai-server';

const send = (
  data: unknown,
  origin = process.env.NEXT_PUBLIC_APP_URL || 'https://app.invalid',
  site = 'same-origin'
) =>
  POST(
    new Request('https://app.invalid/api/account', {
      method: 'POST',
      headers: { origin, 'sec-fetch-site': site, 'content-type': 'application/json' },
      body: JSON.stringify(data),
    })
  );

test('account changes require same-origin requests', async () => {
  for (const origin of ['', 'https://other.invalid', 'null']) {
    const response = await send({ action: 'logout' }, origin);
    assert.equal(response.status, 403);
    assert.match(response.headers.get('cache-control') || '', /no-store/);
  }
  assert.equal((await send({ action: 'logout' }, undefined, 'cross-site')).status, 403);
});

test('registration rejects privileged roles, invalid input and caller-supplied redirects', async () => {
  const sample = {
    action: 'register',
    fullName: 'Example',
    role: 'donor',
    email: 'user@example.test',
    password: 'Sample9!pass',
    organizationName: 'Coop',
  };
  for (const extra of [
    { role: 'admin' },
    { organizationName: ' ' },
    { phone: '5'.repeat(33) },
    { password: 'bad' },
    { redirectTo: 'https://other.invalid' },
    { organization_id: 'untrusted' },
  ]) {
    const result = await send({ ...sample, ...extra });
    assert.equal(result.status, 400);
    assert.ok(!(await result.text()).includes(sample.password));
  }
  assert.equal((await send({ action: 'arbitrary' })).status, 400);
  assert.equal((await send({ action: 'login', password: 'x'.repeat(17000) })).status, 413);
});

test('external inference stays off with only a key configured', async (t) => {
  const old = process.env.FRESHLOOP_ENABLE_GEMINI;
  const key = process.env.GEMINI_API_KEY;
  delete process.env.FRESHLOOP_ENABLE_GEMINI;
  process.env.GEMINI_API_KEY = 'unit-test-placeholder';
  t.after(() => {
    if (old === undefined) delete process.env.FRESHLOOP_ENABLE_GEMINI;
    else process.env.FRESHLOOP_ENABLE_GEMINI = old;
    if (key === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = key;
  });
  const fn = t.mock.method(globalThis, 'fetch', async () => new Response());
  assert.equal(await generate('test', [], z.object({}), new AbortController().signal), null);
  assert.equal(fn.mock.callCount(), 0);
});
