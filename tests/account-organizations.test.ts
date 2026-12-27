import test from 'node:test';
import assert from 'node:assert/strict';
import {setAccountScope, getState, replaceAccountData, getOrganizations, setCurrentUser} from '../src/lib/store';

test('account organizations: donor waits for a server-provisioned organization',()=>{
 setAccountScope('donor');
 assert.deepEqual(getOrganizations(),[]);
 setAccountScope(null);
});
test('account organizations: recipient uses the server organization ID and capabilities',()=>{
 setAccountScope('recipient');
 const snapshot=structuredClone(getState());
 snapshot.organizations=[{id:'server-org',name:'Test NGO',type:'ngo',address:'Test',area:'Test',city:'Test',contactPhone:'',categories:['produce'],storageCapabilities:['ambient'],maxCapacityKg:25,operatingHours:'24/7',isVerified:true}];
 assert.equal(replaceAccountData('recipient',snapshot),true);
 assert.equal(getOrganizations()[0].id,'server-org');assert.equal(getOrganizations()[0].maxCapacityKg,25);
 setAccountScope(null);
});
test('account organizations: volunteers do not receive a fabricated organization',()=>{
 setAccountScope('volunteer');setCurrentUser({id:'volunteer',name:'V',email:'v@example.test',role:'volunteer',organizationId:'',avatarInitials:'V',isDemo:false});
 assert.deepEqual(getOrganizations(),[]);setAccountScope(null);
});
