import { readMarketSettlement } from './market-settlement.js';
export async function disputeQuote(snapshot,wallet,eventId,now,{signal,privateResult=false}={}) {
  if(typeof privateResult!=='boolean')throw new Error('DISPUTE_UNAVAILABLE');
  const view=await readMarketSettlement(snapshot,wallet,eventId,now,{signal});
  if(!(privateResult?view.actions.privateDispute:view.actions.dispute))throw new Error('DISPUTE_UNAVAILABLE');
  const winner=privateResult?view.actions.privateWinner:view.winner;
  if(![1,2].includes(winner))throw new Error('DISPUTE_UNAVAILABLE');
  return {wallet,eventId,tokenId:view.tokenId,title:view.title,privateResult,winner,
    outcomeName:view.outcomes.find(o=>o.index===winner).name,end:privateResult?view.resolveBy:view.coolingEnd};
}
export const disputeTerms=q=>JSON.stringify(['wallet','eventId','tokenId','title','privateResult','winner','outcomeName','end'].map(k=>q[k]));
