import test from 'node:test';
import assert from 'node:assert/strict';
import {resetDemo, subscribe, getState, setAccountScope, setCurrentUser, getPersistenceWarning} from '../src/lib/store';
import {isAppState} from '../src/lib/state-validation';
const key='freshloop-ai-demo-state';
function fakeStorage(values:Map<string,string>, beforeWrite?:(name:string)=>void) {
 Object.defineProperty(globalThis,'window',{value:{},configurable:true});
 Object.defineProperty(globalThis,'localStorage',{value:{getItem:(name:string)=>values.get(name)??null,setItem:(name:string,value:string)=>{beforeWrite?.(name);values.set(name,value);}},configurable:true});
 setAccountScope('recovery-test');setAccountScope(null);
}
function clean(){setAccountScope('recovery-cleanup');Reflect.deleteProperty(globalThis,'window');Reflect.deleteProperty(globalThis,'localStorage');setAccountScope(null);}

test('truncated JSON is retained before the demo starts with fresh data',()=>{
 const raw='{"foodListings":[{"id":"valuable-record"';const values=new Map([[key,raw]]);
 try {fakeStorage(values);assert.ok(isAppState(getState()));assert.equal(values.get(key+':invalid-backup'),raw);}
 finally{clean();}
});
test('a failed recovery backup never overwrites the only damaged copy, and saving can recover later',()=>{
 const raw=JSON.stringify({isInitialized:true,foodListings:[null]});const values=new Map([[key,raw]]);let denyBackup=true;
 try {
  fakeStorage(values,name=>{if(denyBackup&&name.endsWith(':invalid-backup'))throw Error('Quota exceeded');});
  assert.equal(values.get(key),raw);assert.match(getPersistenceWarning(),/preserved/);
  const actor={id:'demo',name:'Demo',email:'demo@example.test',role:'donor' as const,organizationId:'org',avatarInitials:'D',isDemo:true};
  setCurrentUser(actor);assert.equal(getState().currentUser?.id,'demo');assert.equal(values.get(key),raw);
  denyBackup=false;setCurrentUser(actor);
  assert.equal(values.get(key+':invalid-backup'),raw);assert.ok(isAppState(JSON.parse(values.get(key)!)));assert.equal(getPersistenceWarning(),'');
 } finally{clean();}
});
test('malformed optional timestamps cannot reach date-rendering components',()=>{
 const state=structuredClone(getState());assert.ok(isAppState(state));
 state.foodListings[0].preparedAt='not-a-date';assert.equal(isAppState(state),false);
 const another=structuredClone(getState());another.rescueRequests[0].deliveredAt='not-a-date';assert.equal(isAppState(another),false);
});

test('a rejected reset leaves the old state intact and a later retry commits once',()=>{
 const values=new Map<string,string>();let full=false;
 try {
  fakeStorage(values,()=>{if(full)throw Error('Browser quota exceeded');});
  const actor=getState().users[0];
  setCurrentUser(actor);
  const saved=values.get(key);
  full=true;
  assert.equal(resetDemo(),false);
  assert.equal(getState().currentUser?.id,actor.id);
  assert.equal(values.get(key),saved);
  assert.match(getPersistenceWarning(),/reset was not saved/i);
  full=false;
  assert.equal(resetDemo(),true);
  assert.equal(getState().currentUser,null);
  assert.equal(JSON.parse(values.get(key)!).currentUser,null);
  assert.equal(getPersistenceWarning(),'');
 }finally{clean();}
});

test('all consumers process one storage event once and ignore session-only clears',()=>{
 const values=new Map<string,string>();
 const handlers=new Set<(event:{key:null;storageArea:object})=>void>();
 try {
  fakeStorage(values);
  Object.defineProperty(globalThis,'window',{value:{
    addEventListener(_:string,h:(event:{key:null;storageArea:object})=>void){handlers.add(h);},
    removeEventListener(_:string,h:(event:{key:null;storageArea:object})=>void){handlers.delete(h);}
  },configurable:true});
  let a=0,b=0;
  const one=subscribe(()=>a++),two=subscribe(()=>b++);
  try{
   for(const handler of handlers)handler({key:null,storageArea:{}});
   assert.deepEqual([a,b],[0,0]);
   for(const handler of handlers)handler({key:null,storageArea:localStorage});
   assert.deepEqual([a,b],[1,1]);
  }finally{one();two();}
  assert.equal(handlers.size,0);
 }finally{clean();}
});
