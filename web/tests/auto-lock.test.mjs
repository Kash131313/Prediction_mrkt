import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {AUTO_LOCK_OPTIONS,AUTO_LOCK_DEFAULT,readAutoLockMinutes,writeAutoLockMinutes,autoLockLimitMs,autoLockLabel} from '../src/core/auto-lock.js';
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v))};};
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64);

test('auto-lock: 15 minutes by default, choice is kept per wallet',()=>{
 const s=memory();assert.equal(readAutoLockMinutes(A,s),AUTO_LOCK_DEFAULT);assert.equal(AUTO_LOCK_DEFAULT,15);
 writeAutoLockMinutes(A,'5',s);writeAutoLockMinutes(B,0,s);
 assert.equal(readAutoLockMinutes(A,s),5);assert.equal(readAutoLockMinutes(B,s),0);
 assert.deepEqual(AUTO_LOCK_OPTIONS,[5,10,15,30,60,0]);
});
test('auto-lock: unknown values fall back to the default, broken storage does not break the app',()=>{
 const s=memory();s.setItem('4all_auto_lock_minutes::'+A,'7');assert.equal(readAutoLockMinutes(A,s),15);
 assert.throws(()=>writeAutoLockMinutes(A,7,s),/AUTO_LOCK_VALUE/);assert.throws(()=>writeAutoLockMinutes('',5,s),/AUTO_LOCK_VALUE/);
 assert.equal(readAutoLockMinutes(A,{getItem(){throw Error('blocked');}}),15);
});
test('auto-lock: limits and labels',()=>{
 assert.equal(autoLockLimitMs(5),300000);assert.equal(autoLockLimitMs(0),Infinity);
 assert.equal(autoLockLabel(0,false),'Никогда');assert.equal(autoLockLabel(60,true),'1 hour');assert.equal(autoLockLabel(30,false),'30 мин');
});
test('wallet timer uses the chosen time and never arms a timer for "Never"',async()=>{
 const src=await readFile(new URL('../src/wallet-ui.js',import.meta.url),'utf8');
 assert.match(src,/autoLockLimitMs\(readAutoLockMinutes\(session\?\.identity\?\.binding\?\.address\)\)/);
 assert.match(src,/if \(Number\.isFinite\(limit\)\) inactivity = setTimeout\(lockIfExpired, limit\)/);
 assert.doesNotMatch(src,/15 \* 60_000/);
});

test('settings shows a row that opens the separate auto-lock screen',async()=>{
 const settings=await readFile(new URL('../src/generated/app/screens/settings.js',import.meta.url),'utf8');
 const screen=await readFile(new URL('../src/generated/app/screens/auto-lock.js',import.meta.url),'utf8');
 const entry=await readFile(new URL('../src/app-feature-entry.js',import.meta.url),'utf8');
 assert.match(settings,/id="btnAutoLock"/);assert.match(settings,/navigateTo\('auto-lock'\)/);assert.doesNotMatch(settings,/autoLockSelect/);
 assert.match(screen,/registerScreen\(\s*"auto-lock"/);assert.match(screen,/writeAutoLockMinutes\(getCurrentWalletAddress\(\), button\.dataset\.minutes\)/);
 assert.match(entry,/initAutoLockScreen/);
});
