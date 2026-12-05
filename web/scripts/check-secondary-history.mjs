// Public, read-only PM transaction sample; no wallet, seed, signature or enrollment.
import {readFile} from 'node:fs/promises';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {CONFIG} from '../src/config.js';
import {readGraphQL,deadline} from '../src/core/read-network.js';
import {readFinalized} from '../src/core/transfer-network.js';
import {finalizedCursor} from '../src/core/transfer-history.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
let result,lastError;
for(const endpoint of CONFIG.graphql){
 const scope=deadline(null,20000);
 try{
  const until=await readFinalized({endpoint,signal:scope.signal}),before=finalizedCursor(until);
  const query=`{blockchain{account(account_id:"${CONFIG.market.slice(2)}",dapp_id:"${CONFIG.dapp}"){transactions(last:80,archive:true,before:${JSON.stringify(before)},allow_latest_inconsistent_data:false){edges{cursor node{id account_addr boc status_name}}pageInfo{hasPreviousPage}}}}}`;
  const data=await readGraphQL(query,{endpoint,signal:scope.signal});
  const page=JSON.parse(execute(JSON.stringify({op:'secondaryHistory',source:'network',wallet:'0:'+'a'.repeat(64),before,until,response:{data}})));
  result={checkedAt:new Date().toISOString(),readOnly:true,endpoint,transactionsChecked:data.blockchain.account.transactions.edges.length,matchingSyntheticWalletTrades:page.trades.length,continuationAvailable:page.before!==null,historyComplete:false,enrollments:0,sentTransactions:0};break;
 }catch(error){lastError=error;}finally{scope.close();}
}
if(!result)throw lastError;
console.log(JSON.stringify(result,null,2));
