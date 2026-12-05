'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createServer}=require('../http.cjs');
const {ChainAdapter}=require('../adapter.cjs');
const {once}=require('node:events');
async function setup(registrar){const server=createServer(registrar);server.listen(0,'127.0.0.1');await once(server,'listening');return{server,url:`http://127.0.0.1:${server.address().port}`,close:()=>new Promise(r=>server.close(r))};}
test('isolated registrar HTTP rejects secrets, oversized bodies and unsupported paths without exposing internals',async()=>{
 const{server,url,close}=await setup({enabled:false,challenge:async()=>{throw Object.assign(Error('/private/key secret'),{code:'PRIVATE_INTERNAL'});},register:()=>{throw Object.assign(Error('private exception'),{code:'INVALID_REQUEST'});}});
 try{
  assert.deepEqual(await(await fetch(url+'/health')).json(),{service:'wallet-registrar',enabled:false});
  const invalid=await fetch(url+'/v1/challenges',{method:'POST',headers:{'content-type':'application/json'},body:'{'});assert.equal(invalid.status,400);assert.deepEqual(await invalid.json(),{error:'INVALID_REQUEST'});
  const failed=await fetch(url+'/v1/challenges',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(failed.status,503);assert.deepEqual(await failed.json(),{error:'SERVICE_UNAVAILABLE'});
  const unsupported=await fetch(url+'/v1/registrations');assert.equal(unsupported.status,404);
  const type=await fetch(url+'/v1/challenges',{method:'POST',body:'hello'});assert.equal(type.status,415);
  const large=await fetch(url+'/v1/challenges',{method:'POST',headers:{'content-type':'application/json'},body:'a'.repeat(5000)});assert.equal(large.status,413);
  assert.equal(server.requestTimeout,10000);
 }finally{await close();}
});
test('only eight slow HTTP requests can occupy the isolated service',async()=>{
 let release;const wait=new Promise(r=>release=r),started=[];
 const{url,close}=await setup({enabled:true,challenge:async()=>{started.push(1);await wait;return{};}});
 try{
  const requests=Array.from({length:8},()=>fetch(url+'/v1/challenges',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}));
  for(let i=0;i<100&&started.length<8;i++)await new Promise(r=>setTimeout(r,5));assert.equal(started.length,8);
  const ninth=await fetch(url+'/v1/challenges',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(ninth.status,503);assert.deepEqual(await ninth.json(),{error:'SERVICE_BUSY'});
  release();await Promise.all(requests);
 }finally{release();await close();}
});
test('adapter accepts no shell expressions or relative executable/config paths',()=>{
 assert.throws(()=>new ChainAdapter('wallet_registrar','config.json'),/INVALID_ADAPTER_CONFIG/);
 assert.throws(()=>new ChainAdapter('/tmp/bin','relative.json'),/INVALID_ADAPTER_CONFIG/);
});

test('HTTP status waits for read-only review and recovery gate returns a safe localized code',async()=>{
 const result={requestId:'a'.repeat(64),status:'blocked',address:'0:'+'b'.repeat(64),error:'VERIFICATION_UNAVAILABLE'};let checked=0;const {url,close}=await setup({enabled:true,register:()=>result,checkSaved:async row=>{assert.equal(row,result);checked++;return{...row,status:'active',error:null};},challenge:async()=>{throw Object.assign(Error('private operator path'),{code:'REGISTRATION_RECOVERY_REQUIRED'});}});
 try{const checkedResponse=await fetch(url+'/v1/registrations',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal((await checkedResponse.json()).status,'active');assert.equal(checked,1);const gated=await fetch(url+'/v1/challenges',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.deepEqual(await gated.json(),{error:'REGISTRATION_RECOVERY_REQUIRED'});}finally{await close();}
});
