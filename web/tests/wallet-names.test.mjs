import test from 'node:test';import assert from 'node:assert/strict';
import {walletNamesReader} from '../src/core/wallet-names.js';
const addr=i=>'0:'+i.toString(16).padStart(64,'0');
test('wallet names come from the server snapshot in pages of 100, only for the asked addresses',async()=>{
 const pages=[];const read=walletNamesReader({archive:{marketRead:async(action,args)=>{assert.equal(action,'names');pages.push(args.addresses.length);return {value:Object.fromEntries(args.addresses.map((a,i)=>[a,i%2?'':'Name'+a.slice(-3)]))};}},chain:{},fetchAccount:async()=>assert.fail('no chain read'),marketSnapshot:()=>assert.fail('no chain read')});
 const list=Array.from({length:250},(_,i)=>addr(i+1));const out=await read([...list,list[0].toUpperCase().replace('0X','0x'),'bad',null]);
 assert.deepEqual(pages,[100,100,50]);assert.equal(Object.keys(out).length,125,'empty names dropped');assert.equal(out[addr(1)],'Name001');
 assert.deepEqual(await read([]),{});
});
test('if the server is unavailable the old chain path is used',async()=>{
 let chainReads=0;const read=walletNamesReader({archive:{marketRead:async()=>{throw Error('EVENTS_UNAVAILABLE');}},chain:{},fetchAccount:async()=>{chainReads++;return 'boc';},marketSnapshot:()=>({get:async()=>({walletNamesByAddress:{[addr(1)]:'Jon',[addr(2)]:'Mac'}})})});
 assert.deepEqual(await read([addr(1)]),{[addr(1)]:'Jon'});assert.equal(chainReads,1);
});
