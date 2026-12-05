import test from 'node:test';
import assert from 'node:assert/strict';
import {createWalletOperationRecovery} from '../src/core/wallet-operation-recovery.js';
const wallet='0:'+'a'.repeat(64),signer='b'.repeat(64);
function fixture(records,batch=false){const access=new AbortController(),session={identity:{publicKey:signer,binding:{address:wallet}},actionSignal:access.signal},calls=[];const vault={operationState:async address=>{assert.equal(address,wallet);return {records,blocked:true,...(batch?{batch:{id:'c'.repeat(64)}}:{})};}};const read=kind=>async(id,{signal})=>{signal.throwIfAborted();calls.push([kind,id]);};return {session,access,calls,dependencies:{vault,session,transfer:read('transfer'),exchange:read('exchange'),upgrade:read('upgrade'),market:read('market')}};}
const row=(kind,execution=null,outcome='pending')=>({kind,entry:{message_id:kind,signer,execution,outcome}});
test('shared wallet lock routes only unresolved records to their existing proof readers, including retired key publication',async()=>{
 const f=fixture([row('transfer'),row('exchange'),row('wallet_upgrade'),row('public_event_creation'),row('messenger_registration'),row('transfer',true),row('public_bet',true,'completed')]);
 await createWalletOperationRecovery(f.dependencies)();assert.deepEqual(f.calls,[['transfer','transfer'],['exchange','exchange'],['upgrade','wallet_upgrade'],['market','public_event_creation'],['market','messenger_registration']]);
});
test('unresolved proof, network errors and active creation plans never clear or resume a financial lock',async()=>{
 const f=fixture([row('public_bet')],true);f.dependencies.market=async()=>{throw Error('CHAIN_NETWORK');};await assert.rejects(createWalletOperationRecovery(f.dependencies)(),/CHAIN_NETWORK/);assert.equal(f.calls.length,0);
 const batchOnly=fixture([],true);await createWalletOperationRecovery(batchOnly.dependencies)();assert.deepEqual(batchOnly.calls,[]);
});
test('wallet switch, lock or foreign signer cancels cross-section recovery',async()=>{
 const f=fixture([row('exchange'),row('public_bet')]);f.dependencies.exchange=async()=>{f.session.identity={publicKey:'c'.repeat(64),binding:{address:wallet}};};await assert.rejects(createWalletOperationRecovery(f.dependencies)(),/SESSION_CHANGED/);assert.deepEqual(f.calls,[]);
 const locked=fixture([row('exchange')]);locked.access.abort();await assert.rejects(createWalletOperationRecovery(locked.dependencies)(),{name:'AbortError'});assert.deepEqual(locked.calls,[]);
 const foreign=fixture([{...row('public_bet'),entry:{...row('public_bet').entry,signer:'d'.repeat(64)}}]);await assert.rejects(createWalletOperationRecovery(foreign.dependencies)(),/OPERATION_RECORD_INVALID/);
});
