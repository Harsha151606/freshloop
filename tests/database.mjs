import {PGlite} from '@electric-sql/pglite';
import {uuid_ossp} from '@electric-sql/pglite/contrib/uuid_ossp';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite({extensions:{uuid_ossp}});let passed=0;
const d='00000000-0000-0000-0000-000000000001',r='00000000-0000-0000-0000-000000000002',v='00000000-0000-0000-0000-000000000003',s='00000000-0000-0000-0000-000000000004';
const admin=()=>db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.sub','',false);");
const as=async id=>{await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('SET ROLE authenticated');};
const test=async(name,fn)=>{await fn();passed++;console.log('PASS',name);};
const deny=async(sql,params=[])=>{await assert.rejects(db.query(sql,params));};
try {
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
 CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,raw_user_meta_data jsonb);
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
 ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO anon,authenticated,service_role;
 GRANT EXECUTE ON FUNCTION auth.uid() TO anon,authenticated,service_role;`);
for(const f of fs.readdirSync(new URL('../supabase/migrations/', import.meta.url)).sort()) await db.exec(fs.readFileSync(new URL('../supabase/migrations/'+f, import.meta.url),'utf8'));
await test('all migrations apply and sign-up provisions usable distinct identities',async()=>{
 for(const [id,role] of [[d,'donor'],[r,'recipient'],[v,'volunteer'],[s,'recipient']]) await db.query('INSERT INTO auth.users VALUES($1,$2,$3)',[id,role+id+'@example.test',{role,organization_name:role}]);
 const users=await db.query('SELECT count(*)::int AS n FROM public.users');assert.equal(users.rows[0].n,4);
 const orgs=await db.query('SELECT count(distinct organization_id)::int AS n FROM public.profiles WHERE organization_id IS NOT NULL');assert.equal(orgs.rows[0].n,3);
 await db.exec("UPDATE public.organizations SET is_verified=true,max_capacity_kg=100,storage_capabilities=ARRAY['ambient']::public.storage_req[]");
});
await test('recipient sees only own profile and cannot change role or organization',async()=>{await as(r);
 assert.equal((await db.query('SELECT * FROM public.profiles')).rows.length,1);
 await deny('UPDATE public.profiles SET role=$1 WHERE id=$2',['admin',r]);
 await deny('UPDATE public.profiles SET organization_id=$1 WHERE id=$2',['org-'+d,r]);
 await db.query('UPDATE public.profiles SET full_name=$1 WHERE id=$2',['Updated recipient',r]);
});
const insert=`INSERT INTO public.food_listings(id,donor_id,organization_id,food_name,category,quantity,available_quantity,expires_at,safe_pickup_deadline,pickup_area) VALUES($1,$2,$3,'QA food','produce',10,10,now()+interval '2 hours',now()+interval '1 hour','Test')`;
await test('donor cannot list inventory for a different organization',async()=>{await as(d);await deny(insert,['bad',d,'org-'+r]);await db.query(insert,['food',d,'org-'+d]);});
await test('recipient cannot spoof caller or organization',async()=>{await as(r);
 await deny('SELECT public.accept_food_listing($1,1,$2)',['food',s]);
 await deny('SELECT public.accept_food_listing($1,1,$2,$3)',['food',r,'org-'+d]);
});
await test('direct rescue writes and non-finite quantities are rejected',async()=>{await as(r);
 await deny("INSERT INTO public.rescue_requests(id,listing_id,recipient_id,recipient_org_id,quantity,match_score,match_explanation) VALUES('bad','food',$1,$2,1,80,'test')",[r,'org-'+r]);
 for(const quantity of ['NaN','Infinity','-1','0','0.001']) await deny('SELECT public.accept_food_listing($1,$2::numeric,$3)',['food',quantity,r]);
});
await test('pickup deadline is enforced at the transaction boundary',async()=>{await admin();await db.exec("UPDATE public.food_listings SET safe_pickup_deadline=now()-interval '1 minute' WHERE id='food'");await as(r);await deny('SELECT public.accept_food_listing($1,1,$2)',['food',r]);await admin();await db.exec("UPDATE public.food_listings SET safe_pickup_deadline=now()+interval '1 hour' WHERE id='food'");});
let claim;
await test('claims decrement stock once and prevent duplicate and oversized claims',async()=>{await as(r);
 claim=(await db.query('SELECT public.accept_food_listing($1,4,$2) AS result',['food',r])).rows[0].result.rescue_id;
 assert.equal((await db.query("SELECT available_quantity::float AS n FROM public.food_listings WHERE id='food'")).rows[0].n,6);
 await deny('SELECT public.accept_food_listing($1,1,$2)',['food',r]);
 await as(s);await deny('SELECT public.accept_food_listing($1,7,$2)',['food',s]);
});
await test('outsider cannot advance rescue, and stages cannot be skipped',async()=>{await as(s);await deny("SELECT public.transition_rescue($1,'cancelled')",[claim]);await as(r);await deny("SELECT public.transition_rescue($1,'delivered')",[claim]);});
await test('valid collection and delivery create exactly one impact record',async()=>{
 await as(v);await db.query("SELECT public.transition_rescue($1,'pickup_scheduled',$2)",[claim,v]);
 await as(d);await db.query("SELECT public.transition_rescue($1,'collected')",[claim]);
 await as(r);await db.query("SELECT public.transition_rescue($1,'delivered')",[claim]);await db.query("SELECT public.transition_rescue($1,'delivered')",[claim]);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM public.impact_records WHERE rescue_request_id=$1',[claim])).rows[0].n,1);
 await deny("SELECT public.transition_rescue($1,'cancelled')",[claim]);
});
await test('cancel then reclaim generates a new ID and preserves withdrawn listings',async()=>{
 await as(s);const first=(await db.query('SELECT public.accept_food_listing($1,2,$2) AS result',['food',s])).rows[0].result.rescue_id;
 await db.query("SELECT public.transition_rescue($1,'cancelled')",[first]);
 const second=(await db.query('SELECT public.accept_food_listing($1,2,$2) AS result',['food',s])).rows[0].result.rescue_id;assert.notEqual(second,first);
 await admin();await db.exec("UPDATE public.food_listings SET status='cancelled' WHERE id='food'");await as(s);await db.query("SELECT public.transition_rescue($1,'cancelled')",[second]);
 await admin();assert.equal((await db.query("SELECT status FROM public.food_listings WHERE id='food'")).rows[0].status,'cancelled');
});
await test('volunteers can discover unassigned rescues and participant history survives withdrawal',async()=>{
 await admin();await db.exec("UPDATE public.food_listings SET status='partially_claimed' WHERE id='food'");
 await as(r);const id=(await db.query('SELECT public.accept_food_listing($1,1,$2) AS result',['food',r])).rows[0].result.rescue_id;
 await as(v);assert.equal((await db.query('SELECT id FROM public.rescue_requests WHERE id=$1',[id])).rows.length,1);
 await db.query("SELECT public.transition_rescue($1,'pickup_scheduled')",[id]);
 assert.equal((await db.query('SELECT volunteer_id FROM public.rescue_requests WHERE id=$1',[id])).rows[0].volunteer_id,v);
 await admin();await db.exec("UPDATE public.food_listings SET status='cancelled' WHERE id='food'");
 await as(r);assert.equal((await db.query("SELECT id FROM public.food_listings WHERE id='food'")).rows.length,1);
 await as(v);await deny("SELECT public.transition_rescue($1,'collected')",[id]);
 await db.query("SELECT public.transition_rescue($1,'cancelled')",[id]);
});
await test('unprovisioned identities cannot bypass transition authorization',async()=>{
 await as('99999999-0000-0000-0000-000000000000');await deny("SELECT public.transition_rescue($1,'delivered')",[claim]);
});
await test('database rejects non-finite listing inventory and unsupported units',async()=>{
 await as(d);
 const custom=insert.replace('10,10',"'NaN'::numeric,'NaN'::numeric");await deny(custom,['bad-nan',d,'org-'+d]);
 const unit=insert.replace('pickup_area)', 'pickup_area,unit)').replace("'Test')", "'Test','unknown')");await deny(unit,['bad-unit',d,'org-'+d]);
});
console.log(`${passed} database scenarios passed`);
} catch(e) {console.error('FAIL',e.message,e.detail || '',e.where || '');process.exitCode=1;} finally {await db.close();}
