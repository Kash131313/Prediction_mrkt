import {CONFIG} from '../config.js';
import {canonicalAddress} from './bytes.js';
import {deadline,readGraphQL} from './read-network.js';
import {readFinalized} from './transfer-network.js';
import {finalizedCursor} from './transfer-history.js';
import {createTradeHistoryState,mergeTradeHistoryPage} from '../generated/native/secondary-pages.js';
const canonical=a=>canonicalAddress(a,CONFIG.dapp);
const cursor=s=>typeof s==='string'&&s.length>0&&s.length<=512&&!/\p{Cc}/u.test(s);
// One source is pinned for the entire traversal. A failed archive continuation
// never switches to a live-node cursor or returns a partial successful history.
export async function readSecondaryHistory({wallet,archive,chain,signal,fetchImpl=fetch,enrich,now=Date.now}){
 wallet=canonical(wallet);if(/^0:0{64}$/.test(wallet))throw new Error('SECONDARY_HISTORY_READ');
 let state=createTradeHistoryState(),source='archive',endpoint,until=null,before=null;
 const merge=page=>{state=mergeTradeHistoryPage(page,state,wallet,canonical);return page.before;};
 const decode=async (response,requestSignal=signal)=>{signal?.throwIfAborted();return chain.call({op:'secondaryHistory',wallet,source,response,until,before},{timeout:30000,signal:requestSignal});};
 try{
  if(!archive)throw new Error('ARCHIVE_AUTH_REQUIRED');
  const response=await archive.history({signal});signal?.throwIfAborted();
  const page=await decode(response);before=merge(page);until=page.until;
 }catch(error){
  signal?.throwIfAborted();if(error.message!=='ARCHIVE_AUTH_REQUIRED'&&error.message!=='ARCHIVE_NETWORK'&&error.message!=='ARCHIVE_WALLET')throw error;
  source='network';let first;
  for(const candidate of CONFIG.graphql){
   signal?.throwIfAborted();const scope=deadline(signal,15000);
   try{endpoint=candidate;until=await readFinalized({endpoint,signal:scope.signal,fetchImpl});before=finalizedCursor(until);first=await networkPage(scope.signal);break;}
   catch{signal?.throwIfAborted();}finally{scope.close();}
  }
  if(!first)throw new Error('SECONDARY_HISTORY_READ');before=merge(first);until=first.until;
 }
 async function networkPage(requestSignal=signal){
  if(!cursor(before)||!Number.isSafeInteger(until)||until<=0)throw new Error('SECONDARY_HISTORY_READ');
  const query=`{blockchain{account(account_id:"${CONFIG.market.slice(2)}",dapp_id:"${CONFIG.dapp}"){transactions(last:80,archive:true,before:${JSON.stringify(before)},allow_latest_inconsistent_data:false){edges{cursor node{id account_addr boc status_name}}pageInfo{hasPreviousPage}}}}}`;
  const data=await readGraphQL(query,{endpoint,fetchImpl,signal:requestSignal});return decode({data},requestSignal);
 }
 const cursors=new Set();
 for(let count=1;before!==null;count++){
  signal?.throwIfAborted();if(count>=500||!cursor(before)||cursors.has(before))throw new Error('SECONDARY_HISTORY_CURSOR');cursors.add(before);
  const response=source==='archive'?await archive.history({before:before.startsWith('archive:')?before.slice(8):(()=>{throw new Error('SECONDARY_HISTORY_CURSOR');})(),signal}):null;
  const page=source==='archive'?await decode(response):await networkPage();before=merge(page);
 }
 signal?.throwIfAborted();
 let trades=state.trades;
 if(trades.some(t=>t.metadata_missing)&&enrich){
  // Original app enriches missing presentation metadata; failure leaves the
  // proven transaction row visible with explicit unknown currency/details.
  try{trades=await enrich(trades,{signal});}catch{signal?.throwIfAborted();}
 }
 signal?.throwIfAborted();
 return {...state,trades,wallet,source,checkedAt:now()};
}

// The optimized secondary screen requests exactly one archive page. It never
// scans the chain after an archive failure or changes proof sources mid-list.
export async function readSecondaryHistoryPage({wallet,archive,chain,before=null,until=null,signal}){
 wallet=canonical(wallet);if(!archive)throw Error('ARCHIVE_AUTH_REQUIRED');
 if(before!==null&&(!cursor(before)||!before.startsWith('archive:')||!Number.isSafeInteger(until)||until<=0))throw Error('SECONDARY_HISTORY_CURSOR');
 const response=await archive.history({category:'secondary',before:before?.slice(8)??null,fastRead:true,signal});signal?.throwIfAborted();
 const page=await chain.call({op:'secondaryHistory',wallet,source:'archive',response,until,before},{signal,timeout:30000});signal?.throwIfAborted();
 if(page.source!=='archive'||canonical(page.wallet)!==wallet||before!==null&&page.until!==until||page.before!==null&&(!cursor(page.before)||!page.before.startsWith('archive:')||page.before===before))throw Error('SECONDARY_HISTORY_READ');
 return page;
}
