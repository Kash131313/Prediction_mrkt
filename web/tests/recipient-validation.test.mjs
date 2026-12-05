import test from 'node:test';import assert from 'node:assert/strict';
import {createRecipientValidation} from '../src/core/recipient-validation.js';
test('name found, absent and unavailable remain distinct; complete addresses require no registry call',async()=>{
 const states=[];let mode='found',calls=0;
 const check=createRecipientValidation({resolve:async names=>{calls++;if(mode==='network')throw Error('CHAIN_NETWORK');return new Map(mode==='found'?names.map(n=>[n,'0:'+'a'.repeat(64)]):[]);},onState:s=>states.push(s.status)});
 assert.equal(await check('Test13'),true);assert.equal(states.at(-1),'found');mode='absent';assert.equal(await check('Unknown'),false);assert.equal(states.at(-1),'notFound');mode='network';assert.equal(await check('Test13'),false);assert.equal(states.at(-1),'error');assert.equal(await check('0:'+'a'.repeat(64)),true);assert.equal(states.at(-1),'addressReady');assert.equal(calls,3);
});
test('old responses cannot approve changed input or update a revoked session',async()=>{
 const states=[];let resolve;const access=new AbortController();const check=createRecipientValidation({resolve:()=>new Promise(r=>resolve=r),signal:access.signal,onState:s=>states.push(s.status)});
 const old=check('Test13');await check('');resolve(new Map([['Test13','0:'+'a'.repeat(64)]]));assert.equal(await old,false);assert.equal(states.at(-1),'empty');
 const next=check('Test13');access.abort();resolve(new Map([['Test13','0:'+'a'.repeat(64)]]));assert.equal(await next,false);assert.equal(states.at(-1),'checking');
});
