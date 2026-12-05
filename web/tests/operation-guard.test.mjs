import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {IDBFactory} from 'fake-indexeddb';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet} from '../src/core/wallet-crypto.js';
import {operationActive,operationStarted,onOperationsIdle} from '../src/core/operation-guard.js';
const A='0:'+'a'.repeat(64),phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123';

test('an operation through withSecret is marked busy until it ends, even when it fails',async()=>{
 const vault=new BrowserVault({indexedDB:new IDBFactory()});await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));
 const session=new VaultSession(vault);await session.unlock(password);
 let idle=0;const off=onOperationsIdle(()=>idle++);
 assert.equal(operationActive(),false);
 await session.withSecret(password,async()=>{assert.equal(operationActive(),true);});
 assert.equal(operationActive(),false);assert.equal(idle,1);
 await assert.rejects(session.withSecret(password,async()=>{assert.equal(operationActive(),true);throw Error('SEND_FAILED');}),/SEND_FAILED/);
 assert.equal(operationActive(),false);assert.equal(idle,2);
 await assert.rejects(session.withSecret('WrongPassword1',async()=>{}));assert.equal(operationActive(),false);
 off();
});

test('two parallel operations keep the site busy until both end; ending twice is harmless',()=>{
 const a=operationStarted(),b=operationStarted();a();a();assert.equal(operationActive(),true);b();assert.equal(operationActive(),false);
});

test('update rules: window only at a convenient idle moment, silent update needs a hidden tab and a locked wallet',async()=>{
 const source=await readFile(new URL('../src/update-ui.js',import.meta.url),'utf8');
 assert.match(source,/if \(!ready \|\| shown \|\| !idle\(\) \|\| document\.hidden\) return;/);
 assert.match(source,/addEventListener\(SCREEN_CHANGED, moment\)/);
 assert.doesNotMatch(source,/update-overlay-close|hiddenUntil/);
 assert.match(source,/!wallet\.updateSafeOnLaunch\(\)\) return false/);
 assert.match(source,/if \(!launch && !document\.hidden\) return false/);
 assert.match(source,/registration\.update\(\)/);
 const worker=await readFile(new URL('../src/pwa/service-worker-template.js',import.meta.url),'utf8');
 assert.doesNotMatch(worker,/matchAll\(\{type:'window'/);
});
