import { readMarketSettlement } from './market-settlement.js';
export async function cancellationQuote(snapshot,wallet,eventId,now,{signal}={}) {
  const view=await readMarketSettlement(snapshot,wallet,eventId,now,{signal});
  if(![3,4].includes(view.actions.cancelMode))throw new Error('CANCELLATION_UNAVAILABLE');
  return {wallet,eventId,tokenId:view.tokenId,title:view.title,expectedMode:view.actions.cancelMode,
    deadline:view.deadline,resolveBy:view.resolveBy};
}
export const cancellationTerms=q=>JSON.stringify(['wallet','eventId','tokenId','title','expectedMode','deadline','resolveBy'].map(k=>q[k]));
