import test from 'node:test';import assert from 'node:assert/strict';import {readFile}from'node:fs/promises';import {createHash}from'node:crypto';
import {WalletDirectory}from'../src/core/wallet-directory.js';import {AGENT_OPERATIONS,AGENT_SCOPES}from'../src/core/agent-operations.js';import {safeAppTarget,createAppNavigation}from'../src/core/app-navigation.js';import {productHelp}from'../src/platform/app-product-help.js';
const A='0:'+'a'.repeat(64);
test('wallet directory resolves names and unnamed addresses without reading or registering message keys',async()=>{
 const calls=[],directory=new WalletDirectory({chain:{},account:async()=> 'frozen',snapshot:()=>({get:async(name,input)=>{calls.push(name);if(name==='getAddressByWalletName')return {value0:A};if(name==='walletNamesByAddress')return {walletNamesByAddress:{[A]:'Synthetic_1'}};throw Error('unexpected messaging read');}})});
 assert.equal(await directory.resolve('Synthetic_1'),A);assert.equal(await directory.name(A),'Synthetic_1');assert.equal(directory.address('0:'+'b'.repeat(64)),'0:'+'b'.repeat(64));assert.deepEqual(calls,['getAddressByWalletName','walletNamesByAddress']);assert.equal(directory.publish,undefined);assert.equal(directory.identities,undefined);
});
test('retired routes and MCP operations are absent while wallet, events, exchange and settings remain',()=>{
 for(const route of ['messenger-main','messenger-chat','messenger-group-chat','messenger-groups'])assert.equal(safeAppTarget(route,{threadId:'a'.repeat(64)}),null);
 for(const route of ['main','wallet-dashboard','market-main','exchange-main','settings'])assert.ok(safeAppTarget(route));
 assert.equal(AGENT_SCOPES.includes('messenger'),false);assert.equal(Object.keys(AGENT_OPERATIONS).some(k=>k.startsWith('messenger.')),false);assert.ok(AGENT_OPERATIONS['transfer.execute']);assert.ok(AGENT_OPERATIONS['notifications.history']);
});
test('browser help describes available features without a message settings or storage section',()=>{
 for(const lang of ['ru','en']){const help=productHelp(lang);assert.equal(help.data.length,6);assert.doesNotMatch(help.data.map(row=>row[0]).join(' '),/перепис|conversation|message/i);assert.match(JSON.stringify(help),/уведомлен|notification/i);}
});

test('the built engine exports no messenger cryptography or state entry point',async()=>{const sdk=await import('../public/sdk/fourall_web_chain.js');assert.equal(typeof sdk.execute,'function');assert.equal(sdk.messenger_execute,undefined);});

