import {operationBlocked} from './transfer-model.js';

// Only existing proof readers are accepted here. No signing, resending or
// deleting the journal/lock: each service validates its own on-chain receipt.
export function createWalletOperationRecovery({vault,session,transfer,exchange,upgrade,market}) {
 return async ({signal}={})=>{
  const identity=session.identity,access=session.actionSignal;
  const check=()=>{signal?.throwIfAborted();access.throwIfAborted();if(access!==session.actionSignal||JSON.stringify(identity)!==JSON.stringify(session.identity))throw Error('SESSION_CHANGED');};
  check();if(!identity?.binding)throw Error('SESSION_CHANGED');
  const state=await vault.operationState(identity.binding.address);check();
  if(state.records.some(row=>row.entry.signer!==identity.publicKey))throw Error('OPERATION_RECORD_INVALID');
  for(const row of state.records.filter(operationBlocked)) {
   const reader=row.kind==='transfer'?transfer:row.kind==='exchange'?exchange:row.kind==='wallet_upgrade'?upgrade:market;
   if(!reader)continue;
   await reader(row.entry.message_id,{signal:signal||access});check();
  }
  // An interrupted creation plan is deliberately not cancelled here. Its
  // unsent children must never be resumed by preparation of a transfer.
 };
}
