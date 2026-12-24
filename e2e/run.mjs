import pg from 'pg';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { settings, build } from './local.mjs';
import { suite, makeAccounts } from './suite.mjs';

const target = settings();
const db = new pg.Client({ connectionString: target.db });
const accounts = makeAccounts(randomUUID().slice(0, 10));
const emails = Object.values(accounts).map((a) => a.email);
let started = false;
await db.connect();
try {
  const history = await db.query(
    "select name from supabase_migrations.schema_migrations where name='enforce_workflow_guards'"
  );
  assert.equal(history.rowCount, 1, 'Run npm --prefix e2e start first');
  const audit = readFileSync(new URL('../supabase/verify-access.sql', import.meta.url), 'utf8');
  const counts = (await db.query(audit)).rows[0];
  for (const [name, failures] of Object.entries(counts)) assert.equal(Number(failures), 0, name);
  console.log('PASS database privileges, RPC access and triggers');
  assert.equal((await db.query('select id from auth.users where email=any($1)', [emails])).rowCount, 0);
  build(target.appEnv);
  started = true;
  await suite(
    target,
    accounts,
    async (admin) => {
      const change = await db.query(
        "update public.profiles set role='admin' where email=$1 and role='volunteer' and organization_id is null returning id",
        [admin.email]
      );
      assert.equal(change.rowCount, 1);
    },
    async (admin) => {
      const change = await db.query(
        "update public.profiles set role='volunteer' where id=$1 and email=$2 and role='admin'",
        [admin.id, admin.email]
      );
      assert.equal(change.rowCount, 1);
    }
  );
  const log = await db.query(
    'select verified from freshloop_private.organization_reviews where reviewer=(select id from public.profiles where email=$1) order by id',
    [accounts.admin.email]
  );
  assert.deepEqual(
    log.rows.map((r) => r.verified),
    [true, true, false]
  );
  console.log('PASS private audit trail');
} finally {
  try {
    if (started) {
      await db.query('begin');
      const ids = (await db.query('select id from auth.users where email=any($1)', [emails])).rows.map(
        (x) => x.id
      );
      await db.query('delete from freshloop_private.organization_reviews where reviewer=any($1::uuid[])', [
        ids,
      ]);
      await db.query('delete from auth.users where id=any($1::uuid[])', [ids]);
      await db.query('delete from public.users where id=any($1::text[])', [ids]);
      await db.query('delete from public.organizations where id=any($1::text[])', [
        ids.map((x) => 'org-' + x),
      ]);
      await db.query('commit');
    }
  } finally {
    await db.end();
  }
}
