import { readMarketSettlement } from './market-settlement.js';
export async function resolutionQuote(snapshot,wallet,eventId,now,selection,{signal,options=false}={}) {
  const view=await readMarketSettlement(snapshot,wallet,eventId,now,{signal});
  if(!view.actions.resolve)throw new Error('RESOLUTION_UNAVAILABLE');
  const quote={wallet,eventId,tokenId:view.tokenId,title:view.title,conditions:view.conditions,source:view.source,
    deadline:view.deadline,resolveBy:view.resolveBy,outcomes:view.outcomes};
  if(options)return quote;
  if(!selection||![1,2].includes(selection.winner))throw new Error('RESOLUTION_OUTCOME');
  return {...quote,winner:selection.winner,outcomeName:view.outcomes.find(o=>o.index===selection.winner).name};
}
export const resolutionTerms=q=>JSON.stringify(['wallet','eventId','tokenId','title','conditions','source','deadline','resolveBy','outcomes','winner','outcomeName'].map(k=>q[k]));
