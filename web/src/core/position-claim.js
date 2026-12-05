import { readMarketSettlement } from './market-settlement.js';
import { uint } from './market.js';
export async function positionClaimQuote(snapshot,wallet,eventId,now,selection,{signal,options=false}={}) {
 // Financial claims require the unchanged original Rust calculation. A display-only
 // reference fixture is never sufficient to authorize a real claim.
 if(typeof snapshot.claim!=='function')throw new Error('CLAIM_UNAVAILABLE');
 const view=await readMarketSettlement(snapshot,wallet,eventId,now,{signal});
 if(!view.claim.positions.length)throw new Error('CLAIM_UNAVAILABLE');
 const quote={wallet,eventId,tokenId:view.tokenId,title:view.title,positions:view.claim.positions,totalAmountNano:view.claim.totalAmountNano};
 if(options)return quote;
 const betId=uint(selection?.betId,(1n<<64n)-1n),position=quote.positions.find(p=>p.betId===betId);
 if(!position)throw new Error('CLAIM_UNAVAILABLE');
 return {...quote,betId,amountNano:position.amountNano};
}
export const positionClaimTerms=q=>JSON.stringify(['wallet','eventId','tokenId','title','betId','amountNano'].map(k=>q[k]));
