import {CONFIG} from '../config.js';
import {canonicalAddress} from './bytes.js';
import {deadline} from './read-network.js';
export const EVENTS_ENDPOINT='https://mainnet.ackinacki.org/graphql';
const sleep=(ms,signal)=>new Promise((resolve,reject)=>{signal.throwIfAborted();const abort=()=>{clearTimeout(timer);reject(signal.reason);},timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);signal.addEventListener('abort',abort,{once:true});});
// Scoped to the Events read model. Other sections retain their existing transport.
async function eventsQuery(query,{signal,fetchImpl=fetch,pause=sleep}={}){
 const overall=deadline(signal,35000);
 try{for(let attempt=0;attempt<8;attempt++){
  overall.signal.throwIfAborted();if(attempt)await pause(500,overall.signal);const request=deadline(overall.signal,9000);
  try{
   const res=await fetchImpl(EVENTS_ENDPOINT,{method:'POST',redirect:'error',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({query}),signal:request.signal});
   if(!res.ok)throw Error('EVENTS_NETWORK');const text=await res.text();if(text.length>32*1024*1024)throw Error('EVENTS_RESPONSE');const result=JSON.parse(text);
   if(result.errors&&(!Array.isArray(result.errors)||result.errors.length)){
    const retryable=Array.isArray(result.errors)&&result.errors.length>0&&result.errors.every(e=>typeof e?.message==='string'&&e.message.includes('All BK API endpoints failed'));
    if(retryable&&attempt<7)continue;throw Error(retryable?'EVENTS_BK_UNAVAILABLE':'EVENTS_QUERY');
   }
   if(!result?.data?.blockchain?.account)throw Error('EVENTS_ACCOUNT');return result.data.blockchain.account;
  }finally{request.close();}
 }}finally{overall.close();}
}

export async function fetchEventsAccount(address,options={}){
 const account=canonicalAddress(address,CONFIG.dapp),value=await eventsQuery(`{ blockchain { account(account_id:"${account.slice(2)}", dapp_id:"${CONFIG.dapp}") { info { boc } } } }`,options);
 const boc=value.info?.boc;if(typeof boc!=='string'||!boc)throw Error('EVENTS_ACCOUNT');return boc;
}
export async function fetchEventsMarker(address,options={}){
 const account=canonicalAddress(address,CONFIG.dapp),value=await eventsQuery(`{ blockchain { account(account_id:"${account.slice(2)}", dapp_id:"${CONFIG.dapp}") { info { last_trans_lt } } } }`,options);
 const marker=value.info?.last_trans_lt;if(typeof marker!=='string'||! /^(?:0x[0-9a-f]+|[0-9]+)$/i.test(marker))throw Error('EVENTS_MARKER');return BigInt(marker).toString();
}
