import { readMarketSettlement } from './market-settlement.js';
export async function settlementBatchQuote(snapshot,wallet,eventId,now,{signal}={}) {
 const view=await readMarketSettlement(snapshot,wallet,eventId,now,{signal});
 if(!view.settlement.canContinue)throw new Error('SETTLEMENT_UNAVAILABLE');
 return {wallet,eventId,tokenId:view.tokenId,title:view.title,status:view.status,startIndex:view.settlement.nextIndex,total:view.settlement.total,batchSize:view.settlement.batchSize};
}
export const settlementBatchTerms=q=>JSON.stringify(['wallet','eventId','tokenId','title','status','startIndex','total','batchSize'].map(k=>q[k]));
