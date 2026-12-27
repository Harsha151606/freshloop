import test from 'node:test';
import assert from 'node:assert/strict';
import {explainLocally} from '../src/lib/ai-service';
import {configured} from '../src/utils/supabase/config';
import {profileRole,safeNextPath} from '../src/lib/auth-safety';
import {parseFoodCSV} from '../src/lib/csv';
import {quantityInKg} from '../src/lib/food-validation';
import {POST as extract} from '../src/app/api/ai/extract/route';
import {POST as explain} from '../src/app/api/ai/explain/route';
import {createClient} from '../src/utils/supabase/client';
import {getSafeNow} from '../src/lib/utils';
import {resetDemo,setAccountScope,getFoodListings,setCurrentUser,getCurrentUser,getOrganizations} from '../src/lib/store';

test('editable user metadata cannot grant admin',()=>{
 assert.equal(profileRole(undefined,'admin'),'donor');assert.equal(profileRole('admin','donor'),'admin');assert.equal(profileRole(undefined,'recipient'),'recipient');
});
test('auth redirects remain on the configured origin',()=>{
 for(const input of ['https://example.com','//example.com','/\\example.com','\n//example.com']) assert.equal(safeNextPath(input),'/dashboard');
 assert.equal(safeNextPath('/reset-password?ok=1'),'/reset-password?ok=1');
});
test('demo client is safe without Supabase configuration',()=>{if (!configured) assert.throws(()=>createClient(),/unavailable/); else assert.ok(createClient());});
test('validation clock uses the real time on the server',()=>{assert.ok(Math.abs(getSafeNow()-Date.now())<1000);});
test('CSV preserves quoted names and header-based category, unit and storage',()=>{
 const r=parseFoodCSV('quantity,name,unit,category,storage\n2,"Soup, fresh",kg,prepared_meals,hot_holding');
 assert.equal(r.candidates[0].foodName,'Soup, fresh');assert.equal(r.candidates[0].category,'prepared_meals');assert.equal(r.candidates[0].storageRequirement,'hot_holding');assert.equal(r.candidates[0].expiresAt,undefined);
});
test('CSV never invents inventory for invalid inputs',()=>{
 for(const n of ['0','-1','NaN','Infinity','2kg','']) assert.equal(parseFoodCSV('name,quantity\nFood,'+n).candidates.length,0);
 assert.equal(parseFoodCSV('name,quantity\n"unclosed,2').candidates.length,0);
});
test('non-mass impact requires measured weight',()=>{
 assert.equal(quantityInKg({unit:'portions'},20),null);
 assert.equal(quantityInKg({unit:'portions',weightPerUnitKg:0.25},20),5);
 assert.equal(quantityInKg({unit:'kg'},20),20);
});
test('account storage is isolated from demo seed inventory and other accounts',()=>{
 setAccountScope(null);resetDemo();assert.ok(getFoodListings().length>0);
 setAccountScope('qa-a');assert.equal(getFoodListings().length,0);
 setCurrentUser({id:'qa-a',name:'A',email:'a@example.test',role:'donor',organizationId:'account-org-qa-a',avatarInitials:'A',isDemo:false});
 setAccountScope('qa-b');assert.equal(getOrganizations().length,0);assert.equal(getCurrentUser(),null);
 setAccountScope(null);resetDemo();
});
test('extraction enforces streamed size limits without Content-Length',async()=>{
 const r=await extract(new Request('http://localhost/api/ai/extract',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:'x'.repeat(40000)})}));assert.equal(r.status,413);
});
test('explanation sorts valid input and rejects invalid score',async()=>{
 const req=(listings:unknown)=>new Request('http://localhost/api/ai/explain',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({listings})});
 const body=explainLocally([{foodName:'Low',urgencyScore:10,timeRemaining:50,reasons:[]},{foodName:'High',urgencyScore:90,timeRemaining:10,reasons:[]}]);assert.ok(body.details.startsWith('1. High'));assert.equal(body.isAIGenerated,false);
 assert.equal((await explain(req([{foodName:'Bad',urgencyScore:101,timeRemaining:10,reasons:[]}]))).status,400);
});

test('invalid UTF-8 in a JSON string is rejected instead of replacing food names',async()=>{
 const encoder=new TextEncoder();
 const invalid=new Uint8Array([...encoder.encode('{"content":"Rice'),255,...encoder.encode(',2"}')]);
 const response=await extract(new Request('http://localhost/api/ai/extract',{method:'POST',headers:{'Content-Type':'application/json'},body:invalid}));
 assert.equal(response.status,400);
});
test('oversized streamed JSON returns 413 even when the stream cannot be cancelled',async()=>{
 const body=new ReadableStream<Uint8Array>({
   start(controller){controller.enqueue(new Uint8Array(32769));},
   cancel(){throw new Error('connection already closed');}
 });
 const request=new Request('http://localhost/api/ai/extract',{method:'POST',headers:{'Content-Type':'application/json'},body,duplex:'half'} as RequestInit);
 assert.equal((await extract(request)).status,413);
});
