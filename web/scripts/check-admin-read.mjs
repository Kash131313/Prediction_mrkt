// Public immutable contract snapshot only. No administrator secret, signature,
// key enrollment, journal write or administrative operation.
import {readFile} from 'node:fs/promises';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {CONFIG} from '../src/config.js';
import {fetchAccount,deadline} from '../src/core/read-network.js';
import {ADMIN_ITEMS} from '../src/core/admin-market.js';
import {validateAdminConfigResponse} from '../src/generated/admin-settings.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const scope=deadline(null,45000),run=r=>JSON.parse(execute(JSON.stringify(r)));
try{
 const account=process.env.ASTRA_ADMIN_SAVED_SNAPSHOT?JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account:await fetchAccount(CONFIG.market,{signal:scope.signal});
 const {owner}=run({op:'adminOwner',account});
 const result=run({op:'adminOverview',account,publicKey:owner,now:Math.floor(Date.now()/1000)});
 const valid=validateAdminConfigResponse(result.configs,ADMIN_ITEMS);if(valid.size!==ADMIN_ITEMS.length)throw new Error('ADMIN_CONFIG_INCOMPLETE');
 console.log(JSON.stringify({readOnly:true,source:process.env.ASTRA_ADMIN_SAVED_SNAPSHOT?'saved-public-snapshot':'official-node',checkedAt:new Date().toISOString(),settings:valid.size,stats:result.stats,signatures:0,sentTransactions:0},null,2));
}finally{scope.close();}
