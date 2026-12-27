import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {createWorkflowGateway} from '../src/lib/workflow-gateway';
import {getState,setAccountScope,setCurrentUser,replaceAccountData,addFoodListing} from '../src/lib/store';
import type {AppState} from '../src/lib/types';

const date = new Date().toISOString();
function client(handler: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  return createClient('http://127.0.0.1:9999','local-test-key',{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global:{fetch:async (input,init)=>handler(new URL(String(input)),init ?? {})},
  });
}
const json = (value: unknown,status=200,total?:number) => {
  const headers=new Headers({'Content-Type':'application/json'});
  if (Array.isArray(value)) headers.set('Content-Range',`*/${total ?? value.length}`);
  return new Response(JSON.stringify(value),{status,headers});
};
test('live snapshot maps database names, numeric values and nullable fields',async()=>{
  const gateway=createWorkflowGateway(client(url=>{
    if(url.pathname.endsWith('/impact_records')) return json([{
      id:'impact',rescue_request_id:'rescue',listing_id:'food',donor_org_id:'donor',recipient_org_id:'recipient',food_name:'Food',category:'produce',
      quantity_kg:'2.5',estimated_meals:'5',estimated_co2_saved_kg:'6.3',completed_at:date,
    }]);
    assert.ok(!url.pathname.endsWith('/users'));
    return json([]);
  }));
  const state=await gateway.snapshot();assert.equal(state.impactRecords[0].estimatedCO2SavedKg,6.3);assert.deepEqual(state.users,[]);
});
test('live snapshot pages through database row limits',async()=>{
  let calls=0;
  const gateway=createWorkflowGateway(client(url=>{
    if (!url.pathname.endsWith('/organizations'))return json([]);
    calls++;
    const offset=Number(url.searchParams.has('id') ? 250 : 0);
    return json(Array.from({length:offset===0?250:1},(_,i)=>({id:`org-${offset+i}`,name:'Test',type:'ngo',address:'Test',area:'Test',city:'Test',contact_phone:'',categories:[],storage_capabilities:['ambient'],max_capacity_kg:'10',operating_hours:'24/7',is_verified:false})),200,251-offset);
  }));
  const state=await gateway.snapshot();assert.equal(state.organizations.length,251);assert.equal(calls,2);
});
test('live data failures reject incomplete snapshots instead of fabricating demo data',async()=>{
  const gateway=createWorkflowGateway(client(url=>url.pathname.endsWith('/organizations')?json({message:'Permission denied'},403):json([])));
  await assert.rejects(gateway.snapshot(),/Permission denied/);
});
test('claims use the atomic RPC and propagate server rejections',async()=>{
  let calls=0;
  const gateway=createWorkflowGateway(client((url,init)=>{
    calls++;assert.equal(url.pathname,'/rest/v1/rpc/accept_food_listing');assert.equal(init.method,'POST');
    const body=JSON.parse(String(init.body));assert.deepEqual(Object.keys(body).sort(),['p_listing_id','p_quantity']);assert.equal(body.p_quantity,2);
    return json({message:'Insufficient inventory'},400);
  }));
  const input={listingId:'food',recipientId:'recipient',recipientOrgId:'org',quantity:2,matchScore:80,matchExplanation:'Test'};
  await assert.rejects(gateway.claim(input),/Insufficient inventory/);assert.equal(calls,1);
  await assert.rejects(gateway.claim({...input,quantity:NaN}));assert.equal(calls,1);
});
test('status changes require an acknowledged RPC result',async()=>{
  let seen: Record<string,unknown>={};
  const gateway=createWorkflowGateway(client((url,init)=>{
    assert.equal(url.pathname,'/rest/v1/rpc/advance_rescue');seen=JSON.parse(String(init.body));
    return seen.p_status==='pickup_scheduled' ? new Response(null,{status:204}) : json({id:'rescue',status:'pickup_scheduled'});
  }));
  await gateway.transition('rescue','pickup_scheduled',{volunteerId:'volunteer'});
  assert.deepEqual(seen,{p_id:'rescue',p_status:'pickup_scheduled',p_reason:null});
  await assert.rejects(gateway.transition('rescue','delivered'),/did not confirm/);
});
test('live listings write the measured unit to the server and reject invalid precision',async()=>{
  let body: Record<string,unknown>={};let requests=0;
  const gateway=createWorkflowGateway(client((url,init)=>{requests++;assert.equal(url.pathname,'/rest/v1/rpc/post_measured_listing');body=JSON.parse(String(init.body));return json('listing');}));
  const listing={donorId:'d',organizationId:'org',foodName:'Food',category:'produce' as const,quantity:2,unit:'packs',weightPerUnitKg:0.25,preparedAt:null,receivedAt:null,expiresAt:new Date(Date.now()+3600000).toISOString(),safePickupDeadline:new Date(Date.now()+1800000).toISOString(),pickupArea:'Test',storageRequirement:'ambient' as const,allergens:[],description:''};
  await gateway.postListing(listing);assert.equal(body.p_weight_per_unit_kg,0.25);assert.equal(body.p_quantity,2);
  await assert.rejects(gateway.postListing({...listing,quantity:0.001}));assert.equal(requests,1);
});
test('late responses cannot overwrite a different account and live mutations cannot enter local storage',()=>{
  setAccountScope('a');setCurrentUser({id:'a',name:'A',email:'a@example.test',role:'donor',organizationId:'org',avatarInitials:'A',isDemo:false});
  const snapshot=structuredClone(getState());setAccountScope('b');
  assert.equal(replaceAccountData('a',snapshot),false);assert.equal(getState().currentUser,null);
  assert.throws(()=>addFoodListing({} as Parameters<typeof addFoodListing>[0]),/through the server/);
  assert.throws(()=>replaceAccountData('b',{...snapshot,foodListings:[null]} as unknown as AppState),/invalid/);
  setAccountScope(null);
});

function offsetOf(url: URL) {
  const cursor=url.searchParams.get('id');
  return cursor ? Number(cursor.split('-').at(-1))+1 : 0;
}
function serverPage(ids: number[], offset: number, total: number) {
  const records=ids.map(id=>({id:'org-'+id,name:'Demo',type:'ngo',area:'Area',city:'City',categories:[],
    storage_capabilities:['ambient'],max_capacity_kg:10,operating_hours:'24/7',is_verified:true}));
  return json(records,200,total-offset);
}
test('refresh follows a server row cap below the requested page size',async()=>{
  const offsets:number[]=[];
  const gateway=createWorkflowGateway(client(url=>{
    if (!url.pathname.endsWith('/organizations'))return json([]);
    const offset=offsetOf(url);offsets.push(offset);
    return serverPage([0,1,2,3,4].slice(offset,offset+2),offset,5);
  }));
  assert.deepEqual((await gateway.snapshot()).organizations.map(x=>x.id),['org-0','org-1','org-2','org-3','org-4']);
  assert.deepEqual(offsets,[0,2,4]);
});
test('refresh rejects missing, overlapping or changing pages instead of replacing the last good snapshot',async()=>{
  for (const mode of ['missing','overlap','changed']) {
    const gateway=createWorkflowGateway(client(url=>{
      if (!url.pathname.endsWith('/organizations'))return json([]);
      const offset=offsetOf(url);
      if (!offset)return serverPage([0,1],0,3);
      return serverPage(mode==='missing'?[]:mode==='overlap'?[1]:[2],offset,mode==='changed'?4:3);
    }));
    await assert.rejects(gateway.snapshot(),/refresh|page|changed/i,mode);
  }
});
test('refresh rejects an oversized account before accumulating thousands of rows',async()=>{
  const gateway=createWorkflowGateway(client(url=>url.pathname.endsWith('/organizations')?serverPage([0],0,10001):json([])));
  await assert.rejects(gateway.snapshot(),/record limit/);
});

test('a missing server count never silently replaces a verified snapshot',async()=>{
  const gateway=createWorkflowGateway(client(url=>url.pathname.endsWith('/organizations')?
    new Response('[]',{headers:{'Content-Type':'application/json'}}):json([])));
  await assert.rejects(gateway.snapshot(),/Missing record count/);
});

test('live listing projection accepts existing nullable fields and keeps measured mass', async () => {
  const gateway = createWorkflowGateway(client((url) => {
    if (!url.pathname.endsWith('/food_listings')) return json([]);
    assert.match(url.searchParams.get('select') ?? '', /weightPerUnitKg:weight_per_unit_kg/);
    return json([{
      id:'a', donor_id:'donor', organization_id:'org', food_name:'Rice', pickup_area:'Test',
      description:null, category:'produce', storage_requirement:'ambient', unit:'packs',
      quantity:3, available_quantity:2, weight_per_unit_kg:'0.125', expires_at:date,
      safe_pickup_deadline:date, created_at:date, updated_at:date, allergens:[],
      prepared_at:null, received_at:null, status:'partially_claimed'
    }]);
  }));
  const snapshot=await gateway.snapshot();
  assert.equal(snapshot.foodListings[0].description, '');
  assert.equal(snapshot.foodListings[0].weightPerUnitKg, 0.125);
});
