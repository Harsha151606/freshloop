import { chromium } from 'playwright-core';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { origin, serve } from './local.mjs';

const secret = () => 'Fl9!' + randomUUID();
export function makeAccounts(id) {
  return Object.fromEntries(
    ['donor', 'recipient', 'volunteer', 'admin', 'recipient2', 'volunteer2'].map((label) => {
      const role = label === 'admin' ? 'volunteer' : label.replace('2', '');
      return [
        label,
        {
          role,
          email: 'fl-' + id + '-' + label + '@example.test',
          name: 'Test ' + label,
          organization: role === 'volunteer' ? null : 'Test ' + label + ' ' + id,
          password: secret(),
        },
      ];
    })
  );
}
async function until(fn, what) {
  for (let i = 0; i < 60; i++) {
    const result = await fn();
    if (result) return result;
    await delay(250);
  }
  throw new Error('Timeout waiting for ' + what);
}
const button = (p, name) => p.getByRole('button', { name, exact: true }).first().click();
const visit = async (p, path) => {
  const r = await p.goto(origin + path);
  assert.ok(r.ok());
  await p.waitForLoadState('networkidle');
  return r;
};
const seen = (p, text) => p.getByText(text).first().waitFor();
const fillPasswords = async (p, a) => {
  await p.locator('#password').fill(a.password);
  await p.locator('#confirmPassword').fill(a.password);
};
async function followMail(p, a, target, reset = false) {
  const { inbox, api } = target;
  const message = await until(async () => {
    const { messages } = await (await fetch(inbox + '/api/v1/messages?limit=100')).json();
    return messages.find(
      (m) => m.To.some((t) => t.Address === a.email) && /reset|recover/i.test(m.Subject) === reset
    );
  }, 'local Auth mail');
  const { HTML } = await (await fetch(inbox + '/api/v1/message/' + message.ID)).json();
  const href = HTML.match(/href="([^"]*verify[^"]*)"/i)?.[1]?.replaceAll('&amp;', '&');
  assert.ok(href, 'Missing email verification link');
  const link = new URL(href);
  assert.ok([api, origin].includes(link.origin), 'Unexpected verification origin');
  const destination = new URL(link.searchParams.get('redirect_to') || origin);
  assert.equal(destination.origin, origin);
  assert.equal(destination.pathname, '/auth/callback');
  assert.equal(link.searchParams.get('type'), reset ? 'recovery' : 'signup');
  assert.equal(destination.searchParams.get('next'), reset ? '/reset-password' : null);
  const [response] = await Promise.all([
    p.waitForResponse((res) => res.url().startsWith(origin + '/auth/callback?') && res.status() === 303),
    p.goto(href),
  ]);
  assert.match(response.headers()['cache-control'], /no-store/);
  assert.equal(response.headers()['referrer-policy'], 'no-referrer');
  await p.waitForURL(origin + (reset ? '/reset-password' : '/dashboard'));
}
async function register(p, a, target) {
  await visit(p, '/register');
  await p
    .getByRole('button', {
      name: { donor: /Food Donor/, recipient: /Recipient/, volunteer: /Volunteer/ }[a.role],
    })
    .click();
  await p.locator('#fullName').fill(a.name);
  await p.locator('#email').fill(a.email);
  if (a.organization) await p.locator('#organizationName').fill(a.organization);
  await fillPasswords(p, a);
  await button(p, 'Create Account');
  await seen(p, 'Check your email');
  const beforeConfirmation = await p.request.get(origin + '/dashboard', { maxRedirects: 0 });
  assert.equal(beforeConfirmation.status(), 307);
  assert.equal(new URL(beforeConfirmation.headers().location, origin).pathname, '/login');
  await followMail(p, a, target);
  await seen(p, a.name);
}
async function login(p, a, testRetry = false) {
  await visit(p, '/login');
  await p.locator('input[type=email]').fill(a.email);
  if (testRetry) {
    await p.locator('#password').fill(secret());
    await button(p, 'Sign In');
    await seen(p, 'Invalid email or password.');
    assert.ok(await p.getByRole('button', { name: 'Sign In', exact: true }).isEnabled());
  }
  await p.locator('input[type=password]').fill(a.password);
  await button(p, 'Sign In');
  await p.waitForURL(origin + '/dashboard');
  await seen(p, a.name);
}
async function logout(p) {
  await button(p, 'Sign Out');
  await p.waitForURL(origin + '/login');
  await visit(p, '/dashboard');
  assert.equal(new URL(p.url()).pathname, '/login');
}
async function recover(p, a, target) {
  await logout(p);
  await visit(p, '/forgot-password');
  await p.locator('#email').fill(a.email);
  await button(p, 'Send Reset Instructions');
  await seen(p, /sent a secure password reset/);
  await followMail(p, a, target, true);
  await p.waitForLoadState('networkidle');
  a.password = secret();
  await fillPasswords(p, a);
  await button(p, 'Update Password');
  await p.waitForURL(origin + '/dashboard');
  await seen(p, a.name);
  await logout(p);
  await login(p, a, true);
}
function checked(result) {
  if (result.error) throw new Error('Unexpected API error ' + result.error.code + ' status ' + result.status);
  return result.data;
}
async function connect(target, a) {
  const client = createClient(target.api, target.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { user } = checked(await client.auth.signInWithPassword({ email: a.email, password: a.password }));
  a.id = user.id;
  a.client = client;
}
export async function suite(target, accounts, promote, demote) {
  const server = serve(target.appEnv);
  let browser;
  const errors = [];
  try {
    await until(async () => {
      if (server.exitCode !== null) throw new Error('Server exited');
      return fetch(origin + '/login', { redirect: 'error' })
        .then(
          (r) =>
            r.ok &&
            (r.headers.get('content-security-policy') || '')
              .split(';')
              .some((rule) => rule.trim() === "connect-src 'self' " + target.api)
        )
        .catch(() => false);
    }, 'Next.js configured for the selected project');
    await import('../scripts/smoke.mjs');
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    for (const [label, a] of Object.entries(accounts)) {
      console.log('Testing Auth for', label);
      const p = (a.page = await browser.newPage({ viewport: { width: 1360, height: 820 } }));
      p.setDefaultTimeout(25000);
      p.on('pageerror', (e) => errors.push(e.name));
      p.on('requestfailed', (request) => {
        if (request.isNavigationRequest() && new URL(request.url()).pathname === '/login')
          errors.push('Interrupted login navigation');
      });
      p.on('request', (request) => {
        const url = new URL(request.url());
        if (
          url.origin === target.api &&
          ['/auth/v1/signup', '/auth/v1/logout', '/auth/v1/recover'].includes(url.pathname)
        )
          errors.push('Account action sent directly from browser');
        if (
          url.origin === target.api &&
          url.pathname === '/auth/v1/token' &&
          url.searchParams.get('grant_type') === 'password'
        )
          errors.push('Password sent directly from browser');
      });
      p.on('response', (r) => {
        if (r.status() >= 400 && r.status() !== 404)
          console.log('HTTP', r.status(), new URL(r.url()).pathname);
      });
      if (target.inbox) {
        await register(p, a, target);
        if (label === 'admin') {
          await logout(p);
          await promote(a);
          await login(p, a);
        }
        if (label === 'donor') {
          await recover(p, a, target);
          console.log('PASS password recovery, session clearing, sign-in');
        }
      } else await login(p, a);
      await connect(target, a);
      const profile = checked(
        await a.client.from('profiles').select('role,organization_id').eq('id', a.id).single()
      );
      assert.equal(profile.role, label === 'admin' ? 'admin' : a.role);
      a.org = profile.organization_id;
    }
    console.log('PASS separate accounts and profile provisioning');
    await workflows(accounts);
    if (demote) {
      const admin = accounts.admin;
      const page = admin.page;
      await visit(page, '/dashboard/admin');
      await seen(page, 'Administration Console');
      await demote(admin);
      await page.bringToFront();
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await page.waitForURL(origin + '/dashboard');
      await seen(page, admin.name);
      assert.equal(await page.getByRole('link', { name: 'Administration' }).count(), 0);
      assert.equal(checked(await admin.client.from('profiles').select('id')).length, 1);
      console.log('PASS open dashboard drops revoked administrator access on focus');
    }
    assert.deepEqual(errors, []);
    console.log('PASS no unhandled browser errors');
  } catch (e) {
    const message = e.message.split('\n')[0].replace(/https?:\S+/g, '[url]');
    console.error(
      'Failed',
      message,
      e.stack
        ?.split('\n')
        .filter((line) => line.includes('suite.mjs'))
        .slice(0, 3)
    );
    throw new Error('End-to-end checks failed');
  } finally {
    await Promise.allSettled(Object.values(accounts).map((a) => a.client?.auth.signOut({ scope: 'local' })));
    await browser?.close();
    server.kill();
  }
}
const claim = (a, id, n) => a.client.rpc('accept_food_listing', { p_listing_id: id, p_quantity: n });
const change = (a, id, status) =>
  a.client.rpc('advance_rescue', { p_id: id, p_status: status, p_reason: null });
const getOne = async (a, table, field, id) =>
  checked(await a.client.from(table).select('*').eq(field, id).single());
const denied = (r, code = '42501') => assert.equal(r.error?.code, code);
const dateString = (m) => new Date(Date.now() + 60000 * m).toISOString();
function dateLocal(m) {
  const d = new Date(dateString(m));
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function card(p, food, action) {
  return p
    .getByText(food, { exact: true })
    .first()
    .locator('xpath=ancestor::div[.//button[contains(.,"' + action + '")]][1]')
    .getByRole('button', { name: action, exact: true });
}
async function review(p, a, approve = true) {
  await visit(p, '/dashboard/admin');
  const row = p.getByRole('row').filter({ hasText: a.organization });
  await button(row, 'Review');
  if (approve) {
    await p.locator('input[name=area]').fill('Market');
    await p.locator('input[name=city]').fill('Test City');
    await p.locator('input[name=capacity]').fill('20');
    await p.locator('input[value=ambient]').check();
    await button(p, 'Verify details');
    await seen(row, 'Verified');
  } else {
    await button(p, 'Revoke verification');
    await seen(row, 'Pending Review');
  }
}
async function publish(p, food) {
  await visit(p, '/dashboard/add-food');
  await button(p, 'Import CSV');
  await p.getByLabel('CSV Data').fill('name,quantity,storage\nIncomplete,2,unspecified');
  await button(p, 'Extract Listings');
  await p.getByRole('button', { name: /Incomplete/ }).click();
  assert.equal(await p.getByLabel('Unit', { exact: true }).inputValue(), '');
  assert.equal(await p.getByLabel('Storage Requirement').inputValue(), '');
  await button(p, 'Import CSV');
  await p
    .getByLabel('CSV Data')
    .fill('name,quantity,unit,category,storage\n' + food + ',25,kg,bakery,ambient');
  const extract = p.waitForResponse((r) => r.url().endsWith('/api/ai/extract'));
  await button(p, 'Extract Listings');
  assert.equal((await extract).status(), 200);
  await p.getByRole('button', { name: new RegExp(food) }).click();
  assert.equal(await p.getByLabel('Food Name').inputValue(), food);
  await p.getByLabel('Expiry / Use-By').fill(dateLocal(110));
  await p.getByLabel('Safe Pickup Deadline').fill(dateLocal(45));
  await p.getByLabel('Pickup Area').fill('Market');
  await button(p, 'Post Listing');
  await p.waitForURL(origin + '/dashboard');
  await seen(p, food);
  await p.reload();
  await seen(p, food);
}
async function accept(a, food, id, quantity) {
  const p = a.page;
  await visit(p, '/dashboard/opportunities');
  await card(p, food, 'Accept Rescue').click();
  await p.locator('input[type=number]').fill(String(quantity));
  await button(p, 'Confirm Acceptance');
  await seen(p, /Successfully accepted/);
  const row = checked(
    await a.client
      .from('rescue_requests')
      .select('id,quantity')
      .eq('listing_id', id)
      .eq('status', 'accepted')
      .single()
  );
  assert.equal(row.quantity, quantity);
  return row.id;
}
async function workflows({ donor: d, recipient: r, admin: a, volunteer: v, recipient2: r2, volunteer2: v2 }) {
  const food = 'Rolls ' + randomUUID().slice(0, 8);
  const p = d.page;
  await visit(p, '/dashboard/settings');
  await seen(p, 'Account Profile');
  await visit(p, '/dashboard/admin');
  await p.waitForURL(origin + '/dashboard');
  assert.equal(await p.getByText('Administration Console').count(), 0);
  assert.equal(checked(await d.client.from('profiles').select('id')).length, 1);
  denied(await a.client.from('profiles').select('email,phone'));
  denied(await d.client.from('profiles').update({ role: 'admin' }).eq('id', d.id));
  denied(await d.client.from('organizations').select('contact_phone'));
  denied(await d.client.from('food_listings').insert({ food_name: food }));
  denied(
    await r.client.rpc('review_organization', {
      p_org: r.org,
      p_verified: true,
      p_capacity: 100,
      p_storage: ['ambient'],
      p_area: 'Test',
      p_city: 'Test',
    })
  );
  const wrongRole = await r.page.request.post(origin + '/api/ai/extract', { data: { content: 'abc,3' } });
  assert.equal(wrongRole.status(), 403);
  console.log('PASS profile isolation, protected routes, direct writes and role restrictions');
  await publish(p, food);
  const listing = await getOne(d, 'food_listings', 'food_name', food);
  const id = listing.id;
  const stock = async (n) => assert.equal((await getOne(d, 'food_listings', 'id', id)).available_quantity, n);
  const state = async (request, status) =>
    until(async () => (await getOne(d, 'rescue_requests', 'id', request)).status === status, status);
  assert.equal(listing.donor_id, d.id);
  await stock(25);
  const explain = p.waitForResponse((r) => r.url().endsWith('/api/ai/explain'));
  await visit(p, '/dashboard/decision-room');
  assert.equal((await explain).status(), 200);
  await seen(p, /Priority Analysis .*Rule-based/);
  console.log('PASS authenticated CSV extraction, publish, persistence and priority explanation');
  await visit(r.page, '/dashboard/opportunities');
  await seen(r.page, /verified recipient organization is required/);
  assert.ok(await card(r.page, food, 'Accept Rescue').isDisabled());
  denied(await claim(r, id, 1));
  await review(a.page, r);
  await review(a.page, r2);
  denied(await claim(r, id, 21), '22023');
  denied(await claim(v, id, 1));
  console.log('PASS verification and capacity checks');
  const first = await accept(r, food, id, 10);
  await stock(15);
  denied(await claim(r, id, 1), '23505');
  await visit(r.page, '/dashboard/rescue/' + first);
  await button(r.page, 'Cancel Rescue');
  await button(r.page, 'Confirm Cancellation');
  await seen(r.page, 'Rescue Cancelled');
  await state(first, 'cancelled');
  denied(await change(r, first, 'cancelled'));
  await stock(25);
  console.log('PASS partial claim, duplicate rejection and one-time cancellation');
  const second = await accept(r, food, id, 10);
  await visit(v.page, '/dashboard/volunteer');
  for (const [action, status] of [
    ['Schedule Pickup', 'pickup_scheduled'],
    ['Mark Collected', 'collected'],
    ['Mark Delivered', 'delivered'],
  ]) {
    await card(v.page, food, action).click();
    await button(v.page, 'Confirm');
    await state(second, status);
    if (status === 'pickup_scheduled') denied(await change(v2, second, 'collected'));
  }
  await visit(v.page, '/dashboard/impact');
  await seen(v.page, food);
  const impact = await getOne(d, 'impact_records', 'rescue_request_id', second);
  assert.equal(impact.estimated_meals, 30);
  assert.equal(impact.quantity_kg, 10);
  denied(await change(v, second, 'delivered'));
  assert.equal(
    checked(await v2.client.from('impact_records').select('id').eq('rescue_request_id', second)).length,
    0
  );
  console.log('PASS volunteer assignment, collection, delivery, private impact and terminal state');
  const third = await accept(r, food, id, 15);
  for (const [actor, label, status] of [
    [r, 'Pickup Scheduled', 'pickup_scheduled'],
    [d, 'Collected', 'collected'],
    [r, 'Delivered', 'delivered'],
  ]) {
    await visit(actor.page, '/dashboard/rescue/' + third);
    await button(actor.page, 'Mark as ' + label);
    await button(actor.page, 'Confirm');
    await state(third, status);
  }
  await stock(0);
  assert.equal((await getOne(r, 'impact_records', 'rescue_request_id', third)).estimated_meals, 45);
  console.log('PASS recipient pickup, donor collection, recipient delivery');
  await manualListing(d, r2);
  const pending = await races({ d, r, r2, v, v2, food });
  await review(a.page, r, false);
  denied(await change(v, pending, 'collected'));
  await visit(v.page, '/dashboard/rescue/' + pending);
  await seen(v.page, 'Recipient verification required.');
  assert.equal(await v.page.getByRole('button', { name: 'Mark as Collected' }).count(), 0);
  checked(await change(r, pending, 'cancelled'));
  console.log('PASS revocation blocks an existing pickup and allows cancellation');
  denied(await claim(r, id, 1));
  await visit(r.page, '/dashboard/opportunities');
  await seen(r.page, /verified recipient organization is required/);
  await logout(p);
  console.log('PASS revocation and session clearing');
}
async function races({ d, r, r2, v, v2, food }) {
  const post = (overrides) =>
    d.client.rpc('post_listing', {
      p_food_name: food + ' packs',
      p_category: 'bakery',
      p_quantity: 5,
      p_unit: 'packs',
      p_prepared_at: null,
      p_expires_at: dateString(90),
      p_deadline: dateString(60),
      p_storage: 'ambient',
      p_area: 'Market',
      p_allergens: [],
      p_description: '',
      ...overrides,
    });
  denied(await post({ p_deadline: dateString(-5) }), '22023');
  const cold = checked(await post({ p_storage: 'frozen' }));
  denied(await claim(r, cold, 1), '22023');
  const deadline = dateString(0.1);
  const timed = checked(await post({ p_deadline: deadline }));
  const id = checked(await post({}));
  const winners = await Promise.all([claim(r, id, 4), claim(r2, id, 4)]);
  assert.equal(winners.filter((x) => !x.error).length, 1);
  denied(
    winners.find((x) => x.error),
    '22023'
  );
  const request = winners.find((x) => !x.error).data;
  assert.equal((await getOne(d, 'food_listings', 'id', id)).available_quantity, 1);
  const assignments = await Promise.all([
    change(v, request, 'pickup_scheduled'),
    change(v2, request, 'pickup_scheduled'),
  ]);
  assert.equal(assignments.filter((x) => !x.error).length, 1);
  denied(assignments.find((x) => x.error));
  const runner = assignments[0].error ? v2 : v;
  assert.equal((await getOne(d, 'rescue_requests', 'id', request)).volunteer_id, runner.id);
  checked(await change(runner, request, 'collected'));
  const winner = winners[0].error ? r2 : r;
  const results = await Promise.all([
    change(runner, request, 'delivered'),
    change(winner, request, 'delivered'),
  ]);
  assert.equal(results.filter((x) => !x.error).length, 1);
  denied(results.find((x) => x.error));
  const impact = await getOne(d, 'impact_records', 'rescue_request_id', request);
  assert.deepEqual(
    [impact.quantity, impact.unit, impact.quantity_kg, impact.estimated_meals],
    [4, 'packs', 0, 0]
  );
  console.log('PASS competing claims, assignments and deliveries, non-weight units');
  await delay(Math.max(0, Date.parse(deadline) - Date.now() + 500));
  denied(await claim(r, timed, 1), '22023');
  console.log('PASS incompatible storage and elapsed pickup deadline');
  const quota = () => v2.page.request.post(origin + '/api/ai/explain', { data: { listings: [] } });
  const replies = await Promise.all(Array.from({ length: 11 }, quota));
  const statuses = replies.map((x) => x.status());
  assert.ok(statuses.every((n) => n === 200 || n === 429));
  if (!statuses.includes(429)) {
    // A batch can straddle the UTC minute boundary.
    for (let n = 0; n < 11 && !statuses.includes(429); n++) statuses.push((await quota()).status());
  }
  assert.ok(statuses.includes(429) && statuses.filter((n) => n === 200).length >= 10);
  assert.equal(
    (await r2.page.request.post(origin + '/api/ai/explain', { data: { listings: [] } })).status(),
    200
  );
  console.log('PASS account quota and isolation');
  const held = checked(await post({ p_food_name: food + ' pending' }));
  const pending = checked(await claim(r, held, 1));
  checked(await change(v, pending, 'pickup_scheduled'));
  return pending;
}

// Exercise the form separately from the CSV path and verify the saved values.
export async function manualListing(d, r) {
  const p = d.page;
  const food = 'Milk ' + randomUUID().slice(0, 8);
  await visit(p, '/dashboard/add-food');
  await p.getByLabel('Food Name').fill(food);
  await p.getByLabel('Category').selectOption('dairy');
  await p.getByLabel('Storage Requirement').selectOption('refrigerated');
  await p.getByLabel('Quantity').fill('2.25');
  await p.getByLabel('Unit', { exact: true }).selectOption('litres');
  await p.getByLabel('Description').fill('Sealed');
  await p.getByLabel('Allergens').fill('milk');
  await p.getByLabel('Expiry / Use-By').fill(dateLocal(110));
  await p.getByLabel('Safe Pickup Deadline').fill(dateLocal(120));
  await p.getByLabel('Pickup Area').fill('Market');
  await button(p, 'Post Listing');
  await seen(p, 'Pickup deadline must be before expiry.');
  await p.getByLabel('Safe Pickup Deadline').fill(dateLocal(60));
  await button(p, 'Post Listing');
  await p.waitForURL(origin + '/dashboard');
  await seen(p, food);
  const item = await getOne(d, 'food_listings', 'food_name', food);
  assert.deepEqual(
    [item.category, item.storage_requirement, item.unit, item.quantity, item.allergens],
    ['dairy', 'refrigerated', 'litres', 2.25, ['milk']]
  );
  const page = r.page;
  await page.setViewportSize({ width: 390, height: 844 });
  await visit(page, '/dashboard/opportunities');
  await page.locator('select').selectOption('bakery');
  await page.getByText(food, { exact: true }).waitFor({ state: 'hidden' });
  await page.locator('select').selectOption('dairy');
  await seen(page, food);
  assert.ok(await card(page, food, 'Accept Rescue').isDisabled());
  denied(await claim(r, item.id, 1), '22023');
  await button(page, 'Open menu');
  await Promise.all([page.waitForEvent('load'), button(page, 'Refresh data')]);
  await seen(page, food);
  await page.setViewportSize({ width: 1360, height: 820 });
  console.log('PASS manual listing, invalid deadline, mobile filter, storage and refresh');
}
