import test from 'node:test';
import assert from 'node:assert/strict';

// Real browser-shaped persistence boundary, with an isolated module cache per file.
test('malformed persisted records do not crash or enter the store',async()=>{
 const values=new Map<string,string>();
 values.set('freshloop-ai-demo-state',JSON.stringify({isInitialized:true,users:[],organizations:[null],foodListings:[null],rescueRequests:[],pickupAssignments:[],impactRecords:[]}));
 Object.defineProperty(globalThis,'window',{value:{},configurable:true});
 Object.defineProperty(globalThis,'localStorage',{value:{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value)},configurable:true});
 try {
  const {getState}=await import('../src/lib/store');const state=getState();
  assert.ok(state.foodListings.every(l=>l && typeof l.id==='string'));
  assert.ok(state.organizations.every(o=>o && typeof o.id==='string'));
 } finally {Reflect.deleteProperty(globalThis,'window');Reflect.deleteProperty(globalThis,'localStorage');}
});

test('unavailable browser storage surfaces a warning and preserves in-tab changes',async()=>{
 Object.defineProperty(globalThis,'window',{value:{},configurable:true});
 Object.defineProperty(globalThis,'localStorage',{value:{getItem:()=>null,setItem:()=>{throw new Error('QuotaExceeded');}},configurable:true});
 try {
  const {resetDemo,getPersistenceWarning,getState}=await import('../src/lib/store');resetDemo();
  assert.match(getPersistenceWarning(),/may be lost on reload/);assert.ok(getState().foodListings.length>0);
 } finally {Reflect.deleteProperty(globalThis,'window');Reflect.deleteProperty(globalThis,'localStorage');}
});
