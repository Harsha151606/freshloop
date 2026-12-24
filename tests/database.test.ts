import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';

// Run the actual migration chain under PostgreSQL, emulating Supabase's auth schema.
test('PostgreSQL policies and rescue transactions', async (t) => {
  const db = await PGlite.create({ extensions: { uuid_ossp } });
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key,email text,raw_user_meta_data jsonb,is_anonymous boolean default false);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated,anon;
    alter default privileges in schema public grant all on tables to authenticated,anon;
    alter default privileges in schema public grant execute on functions to authenticated,anon;
  `);
  for (const name of readdirSync('supabase/migrations').sort()) {
    if (name.endsWith('_secure_operations.sql'))
      await db.exec(readFileSync('supabase/preflight.sql', 'utf8'));
    await db.exec(readFileSync('supabase/migrations/' + name, 'utf8'));
  }
  const access = await db.query<Record<string, number>>(readFileSync('supabase/verify-access.sql', 'utf8'));
  for (const [check, failures] of Object.entries(access.rows[0])) assert.equal(Number(failures), 0, check);
  const uid = (n: number) => 'ab120abc-8000-4000-8000-00000000000' + n;
  async function login(n: number) {
    await db.exec(`reset role; set request.jwt.claim.sub = '${uid(n)}'; set role authenticated;`);
  }
  const value = async (query: string, args: unknown[] = []) =>
    Object.values((await db.query<Record<string, unknown>>(query, args)).rows[0])[0];
  for (const [i, role] of ['donor', 'recipient', 'volunteer', 'recipient', 'volunteer', 'admin'].entries()) {
    await db.query('insert into auth.users (id,email,raw_user_meta_data) values ($1,$2,$3)', [
      uid(i),
      i + '@example.org',
      JSON.stringify({ role, organization_name: 'Org ' + i, full_name: 'Member ' + i }),
    ]);
  }
  assert.equal(
    await value(`select count(*) from pg_proc p join pg_namespace n on p.pronamespace=n.oid
      where n.nspname='public' and p.prosecdef and has_function_privilege('authenticated',p.oid,'execute')`),
    0
  );
  assert.equal(
    await value(`select count(*) from pg_class t join pg_namespace n on t.relnamespace=n.oid
      where n.nspname in ('public','freshloop_private') and t.relkind='r' and not t.relrowsecurity`),
    0
  );
  await assert.rejects(
    db.query("insert into auth.users (id,email,is_anonymous) values ($1,'guest@example.test',true)", [
      uid(8),
    ]),
    /Email account required/
  );
  await db.exec('set role anon');
  await assert.rejects(db.query('select * from public.food_listings'), /permission denied/);
  await assert.rejects(db.query('select public.consume_ai_quota()'), /permission denied/);
  await login(5);
  await assert.rejects(db.query('select * from freshloop_private.ai_usage'), /permission denied/);
  await assert.rejects(db.query('select * from freshloop_private.organization_reviews'), /permission denied/);
  assert.equal(await value('select role from profiles'), 'donor');
  assert.equal(await value('select count(*) from profiles'), 1);
  await assert.rejects(db.query("update profiles set role='admin'"), /permission denied/);
  await assert.rejects(db.query('update profiles set organization_id=null'), /permission denied/);
  await assert.rejects(db.query('select contact_phone from organizations'), /permission denied/);
  const post = (unit = 'kg') =>
    value(
      `select post_listing('Bread','bakery',8,$1,null,
      now()+interval '2 days',now()+interval '1 day','Market','ambient','{}','')`,
      [unit]
    );
  const claim = (id: unknown, amount: number) => value('select accept_food_listing($1,$2)', [id, amount]);
  const advance = (id: unknown, status: string) => value('select advance_rescue($1,$2)', [id, status]);

  await login(0);
  const listing = await post();
  assert.equal(await value('select donor_id from food_listings'), uid(0));
  await assert.rejects(claim(listing, 1), /Recipient required/);
  await login(1);
  await assert.rejects(post(), /Donor organization/);
  await assert.rejects(claim(listing, 1), /verification/);
  const review = (verified: boolean) =>
    value("select review_organization($1,$2,10,'{ambient}','Market','Bangalore')", [
      'org-' + uid(1),
      verified,
    ]);
  await assert.rejects(review(true), /administrator required/);
  await db.exec(`reset role; update profiles set role='admin' where id='${uid(5)}'`);
  await login(5);
  await review(true);
  await assert.rejects(db.query('select email,phone from profiles'), /permission denied/);
  await assert.rejects(
    db.query("update profiles set full_name=repeat('x',101) where id=auth.uid()"),
    /profile_display_limits/
  );
  assert.equal(await value('select count(*) from profiles'), 6);
  await assert.rejects(db.query('select * from freshloop_private.organization_reviews'), /permission denied/);
  await login(1);
  for (const amount of [0, -1, 8.01, 0.001]) await assert.rejects(claim(listing, amount), /incompatible/);
  const first = await claim(listing, 3);
  await assert.rejects(claim(listing, 2), /duplicate key/);
  await assert.rejects(db.query("update rescue_requests set status='delivered'"), /permission denied/);
  assert.equal(await value('select available_quantity::int from food_listings'), 5);
  assert.equal(await value('select recipient_id from rescue_requests'), uid(1));
  await login(3);
  assert.equal(await value('select count(*) from rescue_requests'), 0);
  await assert.rejects(advance(first, 'cancelled'), /not permitted/);
  await login(0);
  await advance(first, 'cancelled');
  await assert.rejects(advance(first, 'cancelled'), /not permitted/);
  assert.equal(await value('select available_quantity::int from food_listings'), 8);
  await login(1);
  const rescue = await claim(listing, 8);
  await assert.rejects(advance(rescue, 'delivered'), /not permitted/);
  await login(2);
  assert.equal(await value('select count(*) from food_listings'), 1);
  await advance(rescue, 'pickup_scheduled');
  await login(4);
  assert.equal(await value('select count(*) from rescue_requests'), 0);
  await assert.rejects(advance(rescue, 'collected'), /not permitted/);
  await login(2);
  await advance(rescue, 'collected');
  await assert.rejects(advance(rescue, 'cancelled'), /not permitted/);
  await advance(rescue, 'delivered');
  await assert.rejects(advance(rescue, 'delivered'), /not permitted/);
  assert.equal(await value('select estimated_meals::int from impact_records'), 24);
  await login(3);
  assert.equal(await value('select count(*) from impact_records'), 0);
  await login(0);
  assert.equal(await value('select count(*) from impact_records'), 1);
  const pastDeadline = await post();
  const cold = await post();
  await db.exec(`reset role;
    update food_listings set safe_pickup_deadline=now()-interval '1 second' where id='${pastDeadline}';
    update food_listings set storage_requirement='frozen' where id='${cold}';
    set role authenticated`);
  await login(1);
  await assert.rejects(claim(pastDeadline, 1), /incompatible/);
  await assert.rejects(claim(cold, 1), /incompatible/);
  await login(0);
  const pieces = await post('pieces');
  await login(1);
  const r = await claim(pieces, 2);
  await advance(r, 'pickup_scheduled');
  await login(0);
  await advance(r, 'collected');
  await login(1);
  await advance(r, 'delivered');
  assert.equal(await value("select quantity_kg::int from impact_records where unit='pieces'"), 0);
  for (let i = 0; i < 11; i++) assert.equal(await value('select consume_ai_quota()'), i < 10);
  await login(2);
  assert.equal(await value('select consume_ai_quota()'), true);
  await login(0);
  const held = await post();
  await login(1);
  const paused = await claim(held, 6);
  await login(5);
  await review(false);
  await login(2);
  await assert.rejects(advance(paused, 'pickup_scheduled'), /verification/);
  await login(5);
  await review(true);
  await login(2);
  await advance(paused, 'pickup_scheduled');
  await login(5);
  await value("select review_organization($1,true,2,'{ambient}','Market','Bangalore')", ['org-' + uid(1)]);
  await login(0);
  await assert.rejects(advance(paused, 'collected'), /incompatible/);
  await login(5);
  await review(false);
  await login(2);
  await assert.rejects(advance(paused, 'collected'), /verification/);
  await advance(paused, 'cancelled');
  await login(0);
  assert.equal(await value('select available_quantity::int from food_listings where id=$1', [held]), 8);
  await login(1);
  await assert.rejects(claim(pieces, 1), /verification/);
  await db.exec('reset role');
  assert.equal(await value('select count(*) from freshloop_private.organization_reviews'), 5);
});
