import test from 'node:test';
import assert from 'node:assert/strict';
import { inventoryQuantity, quantityInKg, claimError } from '../src/lib/food-validation';
import { parseFoodCSV } from '../src/lib/csv';
import { calculateUrgency } from '../src/lib/urgency-engine';
import { getState, setCurrentUser, getPersistenceWarning, setAccountScope, subscribe,
  addFoodListing, createRescueRequest, resetDemo, getFoodListing, updateListingStatus,
  createPickupAssignment, updateRescueStatus } from '../src/lib/store';

function setup() {
  resetDemo();
  const state = getState();
  const user = state.users.find(u => u.role === 'recipient')!;
  const org = state.organizations.find(o => o.id === user.organizationId)!;
  const listing = addFoodListing({
    ...state.foodListings[0], quantity: 10, unit: 'kg', storageRequirement: 'ambient',
    expiresAt: new Date(Date.now()+3600000).toISOString(), preparedAt: null, receivedAt: null,
    safePickupDeadline: new Date(Date.now()+1800000).toISOString()
  });
  setCurrentUser(user);
  const claim = (quantity: number) => createRescueRequest({listingId:listing.id, recipientId:user.id,
    recipientOrgId:org.id, quantity, matchScore:80, matchExplanation:'local QA'});
  return { user, org, listing, claim };
}
test('sub-cent quantities cannot create rescues without reducing stock', () => {
  const {claim,listing} = setup();
  assert.ok('error' in claim(1e-12));
  assert.equal(getFoodListing(listing.id)?.availableQuantity,10);
  assert.equal(inventoryQuantity(0.010000000001),false);
  assert.equal(inventoryQuantity(999999.99),true);
});
test('weight conversion preserves six decimal factors and exact capacity boundaries', () => {
  assert.equal(quantityInKg({unit:'pieces',weightPerUnitKg:0.1},0.1),0.01);
  assert.equal(quantityInKg({unit:'pieces',weightPerUnitKg:0.000001},0.01),1e-8);
  assert.equal(quantityInKg({unit:'pieces',weightPerUnitKg:0.1000000000001},1),null);
});
test('invalid total or fractional available inventory cannot be claimed', () => {
  const {listing} = setup();
  assert.ok(claimError({...listing,quantity:NaN}));
  assert.ok(claimError({...listing,availableQuantity:1.234}));
});
test('the final second before the deadline is eligible and the exact deadline is closed', () => {
  const {listing} = setup();
  const end = Date.parse(listing.safePickupDeadline);
  assert.equal(calculateUrgency(listing,end-1).isEligible,true);
  assert.equal(calculateUrgency(listing,end).isEligible,false);
});
test('claims require verification and suitable storage even in a demo session', () => {
  const {org,listing,claim} = setup();
  org.isVerified=false;
  assert.ok('error' in claim(1));
  org.isVerified=true; org.storageCapabilities=[]; listing.storageRequirement='frozen';
  assert.ok('error' in claim(1));
  assert.equal(getFoodListing(listing.id)?.availableQuantity,10);
});
test('capacity applies to the partial claim, not the entire donation', () => {
  const {org,listing,claim} = setup();
  org.maxCapacityKg=2;
  assert.ok('error' in claim(2.01));
  assert.ok(!('error' in claim(2)));
  assert.equal(getFoodListing(listing.id)?.availableQuantity,8);
});
test('a recipient cannot withdraw another donor’s listing', () => {
  const {listing} = setup();
  updateListingStatus(listing.id,'cancelled');
  assert.equal(getFoodListing(listing.id)?.status,'posted');
});
test('the current demo actor takes precedence over a caller-supplied actor', () => {
  const {user,claim} = setup();
  const rescue=claim(1); assert.ok(!('error' in rescue));
  setCurrentUser({...user,id:'unrelated'});
  assert.equal(updateRescueStatus(rescue.id,'cancelled',{actor:user}),undefined);
});
test('a withdrawn listing cannot be assigned for pickup', () => {
  const {claim,listing} = setup();
  const rescue=claim(1); assert.ok(!('error' in rescue));
  setCurrentUser(null);
  updateListingStatus(listing.id,'cancelled');
  assert.throws(()=>createPickupAssignment({rescueRequestId:rescue.id,volunteerId:'v',scheduledPickupTime:new Date(Date.now()+60000).toISOString(),notes:''}));
});
test('CSV catches conflicting headers, fractional overflow and invalid storage', () => {
  for (const input of ['name,quantity,qty\nSoup,1,2','name,quantity\nRice,0x10','name,quantity\nRice,0.001',
    'name,quantity,storage\nIce,4,frezer','name,quantity\nRice,1,000','name,quantity\n"Rice"extra,2']) {
    assert.equal(parseFoodCSV(input).candidates.length,0,input);
  }
  assert.equal(parseFoodCSV('name,quantity,storage\nIce,0.01,FROZEN').candidates[0].storageRequirement,'frozen');
});
test('unreadable storage cannot be silently replaced even if writes succeed', () => {
  const writes: string[]=[];
  try {
    Object.defineProperty(globalThis,'window',{value:{},configurable:true});
    Object.defineProperty(globalThis,'localStorage',{value:{getItem(){throw Error('read failed');},setItem(k:string){writes.push(k);}},configurable:true});
    setAccountScope('test');setAccountScope(null);setCurrentUser(null);
    assert.equal(writes.length,0);assert.match(getPersistenceWarning(),/read/i);
  } finally {
    Reflect.deleteProperty(globalThis,'window');Reflect.deleteProperty(globalThis,'localStorage');
    setAccountScope('cleanup');setAccountScope(null);
  }
});
test('a different tab clearing storage does not erase the live account snapshot', () => {
  let listener: (event: {key:null}) => void = () => {};
  const {user} = setup();
  try {
    Object.defineProperty(globalThis,'window',{value:{addEventListener(_:string,f:typeof listener){listener=f;},removeEventListener(){}},configurable:true});
    setAccountScope(user.id);setCurrentUser({...user,isDemo:false});
    const unsubscribe=subscribe(()=>{});listener({key:null});unsubscribe();
    assert.equal(getState().currentUser?.id,user.id);
  } finally {Reflect.deleteProperty(globalThis,'window');setAccountScope(null);}
});
