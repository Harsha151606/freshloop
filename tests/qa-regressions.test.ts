import test from 'node:test';
import assert from 'node:assert/strict';
import { resetDemo, addFoodListing, createRescueRequest, updateRescueStatus, updateListingStatus, getFoodListing, getImpactRecords, createPickupAssignment, getPickupAssignments } from '../src/lib/store';
import { getSafeNow } from '../src/lib/utils';
import { calculateUrgency } from '../src/lib/urgency-engine';
import { matchRecipients } from '../src/lib/matching-engine';
import {parseCSVManually} from '../src/lib/ai-service';
import { POST as extract } from '../src/app/api/ai/extract/route';
import { POST as explain } from '../src/app/api/ai/explain/route';
function listing() {
 resetDemo(); const now=getSafeNow();
 return addFoodListing({donorId:'donor-user-1',organizationId:'org-donor-1',foodName:'QA Soup',category:'prepared_meals',quantity:10,unit:'kg',preparedAt:null,receivedAt:null,expiresAt:new Date(now+3600000).toISOString(),safePickupDeadline:new Date(now+1800000).toISOString(),pickupArea:'Indiranagar',storageRequirement:'ambient',allergens:[],description:''});
}
function claim(id:string,quantity=2) {
 return createRescueRequest({listingId:id,recipientId:'recipient-user-1',recipientOrgId:'org-ngo-1',quantity,matchScore:80,matchExplanation:'QA'});
}
test('QA rejects NaN claims without corrupting inventory',()=>{const l=listing();assert.ok('error' in claim(l.id,NaN));assert.equal(getFoodListing(l.id)?.availableQuantity,10);});
test('QA rejects claims past pickup deadline',()=>{const l=listing();l.safePickupDeadline=new Date(getSafeNow()-1).toISOString();assert.ok('error' in claim(l.id));});
test('QA draft listings cannot be claimed',()=>{const l=listing();updateListingStatus(l.id,'draft');assert.ok('error' in claim(l.id));});
test('QA invalid dates are ineligible',()=>{const l=listing();l.expiresAt='invalid';assert.equal(calculateUrgency(l).isEligible,false);});
test('QA empty stock is ineligible',()=>{const l=listing();l.availableQuantity=0;assert.equal(calculateUrgency(l).isEligible,false);});
test('QA terminal rescue cannot reopen',()=>{const l=listing();const r=claim(l.id);assert.ok(!('error' in r));updateRescueStatus(r.id,'cancelled');assert.equal(updateRescueStatus(r.id,'accepted'),undefined);});
test('QA lifecycle cannot skip collection to fabricate impact',()=>{const l=listing();const r=claim(l.id);assert.ok(!('error' in r));const n=getImpactRecords().length;assert.equal(updateRescueStatus(r.id,'delivered'),undefined);assert.equal(getImpactRecords().length,n);});
test('QA cancellation does not repost withdrawn food',()=>{const l=listing();const r=claim(l.id);assert.ok(!('error' in r));updateListingStatus(l.id,'cancelled');updateRescueStatus(r.id,'cancelled');assert.equal(getFoodListing(l.id)?.status,'cancelled');});
test('QA collected food stays in transit and cannot be returned to inventory',()=>{const l=listing();const r=claim(l.id);assert.ok(!('error' in r));updateRescueStatus(r.id,'pickup_scheduled');assert.equal(updateRescueStatus(r.id,'collected')?.status,'collected');assert.equal(updateRescueStatus(r.id,'cancelled'),undefined);assert.equal(getFoodListing(l.id)?.availableQuantity,8);});
test('QA pickup cannot refer to nonexistent rescue',()=>{listing();assert.throws(()=>createPickupAssignment({rescueRequestId:'missing',volunteerId:'v',scheduledPickupTime:new Date(getSafeNow()+60000).toISOString(),notes:''}));assert.equal(getPickupAssignments().length,0);});
test('QA expired food cannot have eligible recipients',()=>{const l=listing();l.expiresAt=new Date(getSafeNow()-1).toISOString();const results=matchRecipients(l,[{id:'o',name:'Org',type:'ngo',address:'Test',area:'Indiranagar',city:'Test',contactPhone:'',categories:['prepared_meals'],storageCapabilities:['ambient'],maxCapacityKg:100,operatingHours:'24/7',isVerified:true}]);assert.equal(results[0].isEligible,false);});
test('QA malformed JSON returns 400 for extraction',async()=>{const response=await extract(new Request('http://localhost/api/ai/extract',{method:'POST',headers:{'Content-Type':'application/json'},body:'{'}));assert.equal(response.status,400);});
test('QA negative CSV quantity is not invented or accepted',async()=>{const data=parseCSVManually('food,quantity,category\nSoup,-2,prepared_meals');assert.equal(data.candidates.length,0);});
test('QA explanation rejects malformed listing entries',async()=>{const response=await explain(new Request('http://localhost/api/ai/explain',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({listings:[null]})}));assert.equal(response.status,400);});

test('QA expiry between claim and collection blocks unsafe progress',()=>{const l=listing();const r=claim(l.id);assert.ok(!('error' in r));l.safePickupDeadline=new Date(Date.now()-1).toISOString();Object.assign(getFoodListing(l.id)!,l);assert.equal(updateRescueStatus(r.id,'pickup_scheduled'),undefined);});
test('QA fractional inventory is conserved when claiming and cancelling',()=>{const l=listing();const r=claim(l.id,0.1);assert.ok(!('error' in r));updateRescueStatus(r.id,'cancelled');assert.equal(getFoodListing(l.id)?.availableQuantity,10);assert.ok('error' in claim(l.id,0.001));});

test('QA pickups reject a rolled calendar day without changing the rescue', () => {
 const l=listing();
 l.expiresAt='2100-03-03T00:00:00Z';
 l.safePickupDeadline='2100-03-02T00:00:00Z';
 const rescue=claim(l.id);
 assert.ok(!('error' in rescue));
 const params={rescueRequestId:rescue.id,volunteerId:'v',scheduledPickupTime:'2100-02-29T12:00:00Z',notes:''};
 assert.throws(()=>createPickupAssignment(params),/future pickup time/);
 assert.equal(getPickupAssignments().length,0);
 const saved=createPickupAssignment({...params,scheduledPickupTime:'2100-02-28T12:00:00Z'});
 assert.equal(saved.status,'assigned');
});

test('QA delivery cannot credit an invalid expiration after collection', () => {
 const l=listing(),r=claim(l.id);
 assert.ok(!('error' in r));
 assert.ok(updateRescueStatus(r.id,'pickup_scheduled'));
 assert.ok(updateRescueStatus(r.id,'collected'));
 const n=getImpactRecords().length;
 const current=getFoodListing(l.id)!;
 for (const expiresAt of ['not a date','2100-02-29T12:00:00Z']) {
  current.expiresAt=expiresAt;
  assert.equal(updateRescueStatus(r.id,'delivered'),undefined);
  assert.equal(getImpactRecords().length,n);
 }
 current.expiresAt='2100-02-28T12:00:00Z';
 assert.equal(updateRescueStatus(r.id,'delivered')?.status,'delivered');
 assert.equal(getImpactRecords().length,n+1);
});
