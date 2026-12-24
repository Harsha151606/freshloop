import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { POST as extract } from '../src/app/api/ai/extract/route';
import { POST as explain } from '../src/app/api/ai/explain/route';
import { GET as callback } from '../src/app/auth/callback/route';
import { parseCSVManually } from '../src/lib/ai-service';
import { generate } from '../src/lib/ai-server';
import { isPermittedRescueTransition } from '../src/lib/auth-validation';
import { calculateUrgency } from '../src/lib/urgency-engine';
import { createSeedListings } from '../src/lib/seed-data';

function request(body: string, headers: Record<string, string> = {}) {
  return new Request('https://freshloop.invalid/api/ai/extract', {
    body,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

test('AI validates the actual byte count, media type, schema and origin', async () => {
  assert.equal((await extract(request('x'.repeat(17000)))).status, 413);
  assert.equal((await extract(request('x', { 'content-length': '17000' }))).status, 413);
  assert.equal((await extract(request('bad JSON'))).status, 400);
  assert.equal((await extract(request('{}', { 'Content-Type': 'text/plain' }))).status, 415);
  assert.equal((await extract(request('{"content":"   "}'))).status, 400);
  assert.equal(
    (await extract(request('{"content":"hi"}', { origin: 'https://unrelated.invalid' }))).status,
    403
  );
  assert.equal((await explain(request('{"listings":[null]}'))).status, 400);
  assert.equal(
    (
      await explain(
        request('{"listings":[{"foodName":"A","urgencyScore":101,"reasons":[],"timeRemaining":10}]}')
      )
    ).status,
    400
  );
});

test('AI provider has bounded, non-cacheable calls and rejects malformed results', async (t) => {
  const enabled = process.env.FRESHLOOP_ENABLE_GEMINI;
  process.env.FRESHLOOP_ENABLE_GEMINI = 'true';
  t.after(() => {
    if (enabled === undefined) delete process.env.FRESHLOOP_ENABLE_GEMINI;
    else process.env.FRESHLOOP_ENABLE_GEMINI = enabled;
  });
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'unit-test-placeholder';
  t.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const responses = ['not json', '{"summary":true}', '{"summary":"OK"}'];
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.ok(!url.includes('unit-test-placeholder'));
    assert.equal(new Headers(options.headers).get('x-goog-api-key'), 'unit-test-placeholder');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal);
    return Response.json({ candidates: [{ content: { parts: [{ text: responses.shift() }] } }] });
  });
  const call = () =>
    generate('Briefing', [], z.object({ summary: z.string() }), new AbortController().signal);
  assert.equal(await call(), null);
  assert.equal(await call(), null);
  assert.deepEqual(await call(), { summary: 'OK' });
  assert.equal(mock.mock.callCount(), 3);
});

test('auth callback error redirects stay relative with no cache', async () => {
  const response = await callback(
    new Request('https://freshloop.invalid/auth/callback?next=/reset-password')
  );
  assert.equal(response.headers.get('location'), '/login?error=auth-code-error');
  assert.match(response.headers.get('cache-control') || '', /no-store/);
});

test('CSV supports quoted names and never fabricates quantities or expiry dates', () => {
  const csv =
    'Food Name,Quantity,Category,Unit\n"Rice, plain",2.5,prepared_meals,kg\nMilk,NaN,dairy,kg\nSoup,-1,other,kg\nCereal,2,packaged,invalid';
  const { candidates } = parseCSVManually(csv);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].foodName, 'Rice, plain');
  assert.equal(candidates[0].quantity, 2.5);
  assert.equal(candidates[0].expiresAt, undefined);
  assert.equal(candidates[0].safePickupDeadline, undefined);
});

test('malformed dates, draft listings and unavailable stock are excluded from ranking', () => {
  const food = createSeedListings()[0];
  assert.equal(calculateUrgency({ ...food, expiresAt: 'invalid' }).isEligible, false);
  assert.equal(calculateUrgency({ ...food, status: 'draft' }).isEligible, false);
  assert.equal(calculateUrgency({ ...food, availableQuantity: 0 }).isEligible, false);
});

test('cancellation after collection cannot restore stock, including for administrators', () => {
  for (const currentStatus of ['collected', 'delivered', 'cancelled'] as const) {
    assert.equal(
      isPermittedRescueTransition({
        role: 'admin',
        currentStatus,
        targetStatus: 'cancelled',
      }).permitted,
      false
    );
  }
});

test('CSV requires explicit units and recognized storage without fabricating defaults', () => {
  const { candidates, warnings } = parseCSVManually('name,qty,storage\nMilk,3,unknown');
  assert.equal(candidates[0].unit, undefined);
  assert.equal(candidates[0].storageRequirement, undefined);
  assert.match(warnings[0], /Confirm unit and storage/);
  assert.equal(parseCSVManually('name,qty,quantity\nRice,3,4').candidates.length, 0);
  assert.equal(parseCSVManually('name,quantity\nMilk,1e2\nRice,0xF').candidates.length, 0);
});

test('provider output is size-limited before decoding the JSON envelope', async (t) => {
  const enabled = process.env.FRESHLOOP_ENABLE_GEMINI;
  process.env.FRESHLOOP_ENABLE_GEMINI = 'true';
  t.after(() => {
    if (enabled === undefined) delete process.env.FRESHLOOP_ENABLE_GEMINI;
    else process.env.FRESHLOOP_ENABLE_GEMINI = enabled;
  });
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'unit-test-placeholder';
  t.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      metadata: 'x'.repeat(65536),
      candidates: [{ content: { parts: [{ text: '{"summary":"Valid"}' }] } }],
    })
  );
  assert.equal(
    await generate('Briefing', [], z.object({ summary: z.string() }), new AbortController().signal),
    null
  );
});
