// Run against an isolated, production-mode server with public build placeholders.
import assert from 'node:assert/strict';
const base = 'http://127.0.0.1:3737';
async function check(path, options = {}) {
  const response = await fetch(base + path, { ...options, redirect: 'manual' });
  console.log(path, response.status);
  return response;
}

const home = await check('/');
assert.equal(home.status, 200);
assert.equal(home.headers.has('x-powered-by'), false);
assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/);
assert.doesNotMatch(await home.text(), /Explore Demo Mode/);
for (const path of ['/dashboard', '/dashboard/admin', '/dashboard/add-food', '/reset-password']) {
  const response = await check(path);
  assert.equal(response.status, 307);
  assert.equal(new URL(response.headers.get('location'), base).pathname, '/login');
  assert.match(response.headers.get('cache-control'), /no-store/);
}
for (const path of ['/demo', '/todos']) assert.equal((await check(path)).status, 404);
const callback = await check('/auth/callback?next=/dashboard');
assert.equal(callback.status, 303);
assert.equal(callback.headers.get('referrer-policy'), 'no-referrer');
assert.equal(new URL(callback.headers.get('location'), base).pathname, '/login');
assert.match(callback.headers.get('cache-control'), /no-store/);
for (const [path, body] of [
  ['/api/ai/extract', { content: 'apple,1' }],
  ['/api/ai/explain', { listings: [] }],
]) {
  const response = await check(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 401);
  assert.match(response.headers.get('cache-control'), /no-store/);
}
const login = await check('/login');
const policy = login.headers.get('content-security-policy');
assert.match(policy, /script-src 'nonce-([^']+)' 'strict-dynamic'/);
const nonce = policy.match(/'nonce-([^']+)'/)[1];
assert.ok((await login.text()).includes('nonce="' + nonce + '"'));
const second = await check('/login');
assert.ok(!second.headers.get('content-security-policy').includes(nonce));
