// Run against a production build with NEXT_PUBLIC_DEMO_MODE=true and no service keys.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const base = 'http://127.0.0.1:3187';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort()
  );
  const button = (name) => page.getByRole('button', { name, exact: true });
  const input = (name) => page.getByLabel(name, { exact: true });
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('freshloop-sandbox-v2')));
  const role = async (name) => {
    await page.goto(base + '/demo?persona=' + name);
    await page.waitForURL(base + '/dashboard');
    await page.locator('main h1').first().waitFor();
    assert.equal((await state()).currentUser.role, name);
  };
  const visit = async (path) => {
    await page.goto(base + '/dashboard/' + path);
    await page.locator('main h1').first().waitFor();
    assert.equal(await page.locator('a button,button a,button button,a a').count(), 0);
  };
  const localDate = (hours) => {
    const dt = new Date(Date.now() + hours * 3600000);
    return new Date(+dt - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  const food = 'Measured rice donation';
  const action = (name) => page.getByText(food, { exact: true }).first()
    .locator('xpath=ancestor::div[.//button[contains(., "' + name + '")]][1]')
    .getByRole('button', { name, exact: true });
  await role('donor');
  const drawer = page.getByRole('dialog', { name: 'Dashboard navigation' });
  const open = button('Open menu');
  await open.press('Enter');
  await drawer.waitFor();
  await page.keyboard.press('Shift+Tab');
  assert.ok(await drawer.evaluate((node) => node.contains(document.activeElement)));
  await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Open menu');
  await open.click();
  await drawer.waitFor();
  await page.mouse.click(363, 128);
  await drawer.waitFor({ state: 'detached' });
  console.log('PASS mobile menu keyboard, focus and dismissal');

  await page.setViewportSize({ width: 1280, height: 900 });
  await visit('add-food');
  await button('Import CSV').click();
  await input('CSV Data').fill('name,quantity,unit,weight_per_unit_kg,category,storage\n' +
    food + ',4,packs,0.25,produce,ambient');
  await button('Extract Listings').click();
  await page.getByRole('button', { name: new RegExp(food) }).click();
  assert.equal(await input('Measured kg per unit').inputValue(), '0.25');
  await input('Expiry / Use-By').fill(localDate(3));
  await input('Safe Pickup Deadline').fill(localDate(2));
  await input('Pickup Area').fill('Market');
  await button('Post Listing').click();
  await page.waitForURL(base + '/dashboard');
  const listing = (await state()).foodListings.find((row) => row.foodName === food);
  assert.equal(listing.weightPerUnitKg, 0.25);
  console.log('PASS CSV review and measured donation');

  await role('recipient');
  await visit('opportunities');
  await action('Accept Rescue').click();
  await button('Confirm Acceptance').click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal((await state()).foodListings.find((row) => row.id === listing.id).availableQuantity, 0);
  await role('volunteer');
  await visit('volunteer');
  for (const name of ['Schedule Pickup', 'Mark Collected', 'Mark Delivered']) {
    await action(name).click();
    await button('Confirm').click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
  }
  console.log('PASS reservation, assignment, collection and delivery');
  await role('recipient');
  await visit('impact');
  await page.getByText(food, { exact: true }).waitFor();
  const snapshot = await state();
  const rows = snapshot.impactRecords.filter((row) => row.listingId === listing.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].quantityKg, 1);
  assert.equal(rows[0].estimatedMeals, 2);
  // The sandbox portfolio includes all personas.
  const total = snapshot.impactRecords
    .reduce((sum, row) => sum + row.quantityKg, 0);
  assert.equal(await page.getByText('Food Rescued', { exact: true }).locator('..').locator('p').last().innerText(),
    Number(total.toFixed(2)) + ' kg');
  assert.deepEqual(errors, []);
  console.log('PASS measured impact is counted once on reload');
} finally {
  await browser.close();
}
