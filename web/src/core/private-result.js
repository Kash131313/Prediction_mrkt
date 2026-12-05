import { CONFIG } from '../config.js';
import { canonicalAddress } from './bytes.js';
import { boolean } from './market.js';
import { readMarketSettlement } from './market-settlement.js';
export async function privateResultQuote(snapshot,wallet,eventId,now,selection,{signal,confirm=false,options=false}={}) {
  if(typeof confirm!=='boolean'||typeof options!=='boolean'||confirm&&options)throw new Error('PRIVATE_RESULT_UNAVAILABLE');
  const cache=new Map(),get=async(name,input={})=>{
    signal?.throwIfAborted();const key=JSON.stringify([name,input]);if(!cache.has(key))cache.set(key,snapshot.get(name,input));
    const result=await cache.get(key);signal?.throwIfAborted();return structuredClone(result);
  };
  const view=await readMarketSettlement({get,claim:snapshot.claim?.bind(snapshot)},wallet,eventId,now,{signal});
  if(!(confirm?view.actions.privateConfirm:view.actions.privatePropose))throw new Error('PRIVATE_RESULT_UNAVAILABLE');
  const raw=(await get('events')).events[eventId];
  const quote={wallet,eventId,tokenId:view.tokenId,title:view.title,conditions:view.conditions,source:view.source,
    deadline:view.deadline,resolveBy:view.resolveBy,outcomes:view.outcomes,confirm,
    creator:canonicalAddress(raw.creator,CONFIG.dapp),opponent:canonicalAddress(raw.opponent,CONFIG.dapp),
    proposer:canonicalAddress(raw.privateResultProposer,CONFIG.dapp),creatorApproved:boolean(raw.creatorPrivateResultApproved),opponentApproved:boolean(raw.opponentPrivateResultApproved)};
  if(options)return quote;
  const winner=confirm?view.actions.privateWinner:selection?.winner;
  if(![1,2].includes(winner)||confirm&&selection?.winner!==undefined&&selection.winner!==winner)throw new Error('PRIVATE_RESULT_OUTCOME');
  return {...quote,winner,outcomeName:view.outcomes.find(o=>o.index===winner).name};
}
export const privateResultTerms=q=>JSON.stringify(['wallet','eventId','tokenId','title','conditions','source','deadline','resolveBy','outcomes','confirm','creator','opponent','proposer','creatorApproved','opponentApproved','winner','outcomeName'].map(k=>q[k]));
