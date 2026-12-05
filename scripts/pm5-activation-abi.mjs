// Explicit additive ABI allowance. Existing functions and storage stay exact.
import assert from 'node:assert/strict';
export const activationMethods = [
  {name:'configureWalletRegistrar',inputs:[{name:'registrarPubkey',type:'uint256'},{name:'walletCode',type:'cell'},{name:'dailyLimit',type:'uint32'},{name:'initialBalance',type:'uint128'}],outputs:[]},
  {name:'getWalletRegistrar',inputs:[],outputs:[{name:'registrarPubkey',type:'uint256'},{name:'walletCodeHash',type:'uint256'},{name:'dailyLimit',type:'uint32'},{name:'initialBalance',type:'uint128'},{name:'quotaDay',type:'uint32'},{name:'usedToday',type:'uint64'}]},
  ...['activateNamedWallet','retryNamedWalletActivation'].map(name=>({name,inputs:[{name:'ownerPubkey',type:'uint256'},{name:'walletName',type:'string'}],outputs:[]})),
];
export function withoutActivationMethods(abi) {
  for(const expected of activationMethods) {
    const found=abi.functions.filter(f=>f.name===expected.name);
    assert.ok(found.length<=1,'No duplicate registration methods');
    if(found.length)assert.deepEqual(found[0],expected);
  }
  return {...abi,functions:abi.functions.filter(f=>!activationMethods.some(m=>m.name===f.name))};
}
