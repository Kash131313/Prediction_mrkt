// Six public rate getters, executed locally on one raw vault account. No wallet,
// password, signature, enrollment or submitted transaction.
import {readFile} from 'node:fs/promises';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {fetchAccount,deadline} from '../src/core/read-network.js';
import {EXCHANGE_VAULT} from '../src/core/wallet-exchange.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const scope=deadline(null,45000);
try{
 const account=await fetchAccount(EXCHANGE_VAULT,{signal:scope.signal});
 const run=r=>JSON.parse(execute(JSON.stringify(r)));
 const identity=run({op:'inspect',address:EXCHANGE_VAULT,account});
 const rates=run({op:'nativeExchangeRates',account,now:Math.floor(Date.now()/1000)});
 console.log(JSON.stringify({checkedAt:new Date().toISOString(),readOnly:true,vault:EXCHANGE_VAULT,codeHash:identity.codeHash,rates,signatures:0,sentTransactions:0},null,2));
}finally{scope.close();}
