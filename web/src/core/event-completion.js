import { readMarketSettlement } from './market-settlement.js';
import { small } from './market.js';
export async function completionQuote(snapshot,wallet,eventId,now,{signal,timeout=false}={}) {
  if(typeof timeout!=='boolean')throw new Error('COMPLETION_UNAVAILABLE');
  const cache=new Map(),get=async(name,input={})=>{
    signal?.throwIfAborted();const key=JSON.stringify([name,input]);if(!cache.has(key))cache.set(key,snapshot.get(name,input));
    const value=await cache.get(key);signal?.throwIfAborted();return structuredClone(value);
  };
  const view=await readMarketSettlement({get,claim:snapshot.claim?.bind(snapshot)},wallet,eventId,now,{signal});
  if(!(timeout?view.actions.timeoutMode:view.actions.finalize))throw new Error('COMPLETION_UNAVAILABLE');
  const expectedMode=timeout?view.actions.timeoutMode:null;
  const end=!timeout?view.coolingEnd:expectedMode===1?view.resolveBy:expectedMode===2?view.disputeExpiresAt:
    small((await get('getEventTimingV2',{eventId})).bettingDeadline,0xffffffff);
  if(!end)throw new Error('COMPLETION_UNAVAILABLE');
  return {wallet,eventId,tokenId:view.tokenId,title:view.title,timeout,expectedMode,end,
    winner:timeout?null:view.winner,outcomeName:timeout?null:view.outcomes.find(o=>o.index===view.winner).name,
    ...(expectedMode===2?{nextIndex:view.settlement.nextIndex,total:view.settlement.total}: {})};
}
export const completionTerms=q=>JSON.stringify(['wallet','eventId','tokenId','title','timeout','expectedMode','end','winner','outcomeName','nextIndex','total'].map(k=>q[k]));
