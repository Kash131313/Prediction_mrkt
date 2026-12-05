import { canAnnounceResult } from '../generated/native/market-resolution.js';
import { cancellationMode } from '../generated/native/market-cancellation.js';
import { nativeMarketEvent } from './native-market-view.js';
// Read-only original settlement/claim rules on one immutable PM5 snapshot.
// This module never prepares, signs, stores or submits a financial command.
import { CONFIG } from '../config.js';
import { canonicalAddress } from './bytes.js';
import { uint, small, boolean, string, TOKENS } from './market.js';
import { invitationIntent } from './market-action-model.js';

const U128=(1n<<128n)-1n,U64=(1n<<64n)-1n;
const address=value=>canonicalAddress(value,CONFIG.dapp);
function mapItem(result,name,id) {
  const map=result?.[name];
  if(!map||typeof map!=='object'||Array.isArray(map)||!Object.hasOwn(map,id)||!map[id]||typeof map[id]!=='object'||Array.isArray(map[id]))throw new Error('SETTLEMENT_DATA');
  return map[id];
}
const integer=(value,max=U128)=>BigInt(uint(value,max));
export async function readMarketSettlement(snapshot,wallet,eventId,now,{signal}={}) {
  invitationIntent(wallet,eventId);signal?.throwIfAborted();
  if(!Number.isSafeInteger(now)||now<=0||now>0xffffffff)throw new Error('INVALID_TIME');
  // Getter memoization binds all availability and payout calculations to the
  // same immutable account and prevents contradictory repeated reads.
  const cache=new Map(),get=async(name,input={})=>{
    signal?.throwIfAborted();const key=JSON.stringify([name,input]);
    if(!cache.has(key))cache.set(key,snapshot.get(name,input));
    const result=await cache.get(key);signal?.throwIfAborted();return structuredClone(result);
  };
  const e=mapItem(await get('events'),'events',eventId),creator=address(e.creator),opponent=address(e.opponent);
  const isPrivate=boolean(e.isPrivate),published=boolean(e.isPublished),accepted=boolean(e.inviteAccepted),status=small(e.status,7);
  if(!status)throw new Error('SETTLEMENT_DATA');
  const mine=creator===wallet,other=opponent===wallet;
  if(isPrivate&&!published&&!mine&&!other)throw new Error('SETTLEMENT_PRIVATE');
  const tokenId=small((await get('getEventToken',{eventId})).value0,3);if(!TOKENS[tokenId])throw new Error('INVALID_EVENT_TOKEN');
  const count=small(e.outcomeCount,2);if(count!==2)throw new Error('SETTLEMENT_DATA');
  const deadline=small(e.deadline,0xffffffff),resolveBy=small(e.resolveBy,0xffffffff),coolingEnd=small(e.coolingEnd,0xffffffff),
    disputeExpiresAt=small(e.disputeExpiresAt,0xffffffff),winner=small(e.winner,255),totalPool=integer(e.totalPool);
  const detail=await get('getEventText',{eventId}),outcomes=[];
  for(let index=1;index<=2;index++){
    const name=string((await get('getOutcomeName',{eventId,outcomeIndex:String(index)})).value0);
    if(!name)throw new Error('SETTLEMENT_DATA');outcomes.push({index,name});
  }
  const progress=await get('getAutoSettlementState',{eventId}),nextIndex=integer(progress.nextBetIndex,U64),total=integer(progress.totalBetCount,U64),
    paid=integer(progress.paidPositions,U64),completed=boolean(progress.completed),payWinners=boolean(e.payWinnersEnabled);
  if(nextIndex>total||paid>nextIndex||completed&&nextIndex!==total)throw new Error('SETTLEMENT_PROGRESS');
  const batchSize=small((await get('getConfig',{key:'59'})).value0,8);if(!batchSize)throw new Error('SETTLEMENT_PROGRESS');
  const frozen=status===7||status===5&&!payWinners;
  const settlement={nextIndex:nextIndex.toString(),total:total.toString(),paidPositions:paid.toString(),completed:completed||nextIndex===total,
    frozen,canContinue:!frozen&&(status===6||status===5&&payWinners)&&!completed&&nextIndex<total,batchSize};
  const inWindow=deadline>0&&resolveBy>=deadline&&now>=deadline&&now<=resolveBy;
  // Reuse the app policies verbatim after strict chain decoding. The adapter
  // only changes field names; it never replaces fresh pre-signature reads.
  const actionEvent=nativeMarketEvent({status,isPrivate,inviteAccepted:accepted,totalPoolNano:totalPool.toString(),outcomeCount:count,deadline,resolveBy});
  const actions={resolve:canAnnounceResult(actionEvent,mine,now),cancelMode:cancellationMode(actionEvent,mine,now),finalize:status===3&&coolingEnd>0&&now>=coolingEnd&&[1,2].includes(winner),
    timeoutMode:null,dispute:false,privatePropose:false,privateConfirm:false,privateDispute:false,privateWinner:null};
  // PM5 v12: у частного пари с предложенным результатом по сроку принимается предложение, а не возврат.
  if(status===1&&resolveBy>0&&now>resolveBy&&!(isPrivate&&accepted&&[1,2].includes(small(e.pendingWinner,255))))actions.timeoutMode=1;
  if(status===2){const timing=await get('getEventTimingV2',{eventId});const end=small(timing.bettingDeadline,0xffffffff);if(end>0&&now>end)actions.timeoutMode=4;}
  if(status===4&&disputeExpiresAt>0&&now>disputeExpiresAt&&!settlement.completed&&nextIndex<total)actions.timeoutMode=2;
  if(status===3&&(!isPrivate||published)&&coolingEnd>0&&now<coolingEnd&&[1,2].includes(winner)){
    const owned=(await get('ownedPositionCount')).ownedPositionCount;
    if(!owned||typeof owned!=='object'||Array.isArray(owned))throw new Error('SETTLEMENT_OWNERSHIP');
    if(Object.hasOwn(owned,eventId)){
      const owners=owned[eventId];if(!owners||typeof owners!=='object'||Array.isArray(owners))throw new Error('SETTLEMENT_OWNERSHIP');
      let matched=false;for(const [owner,value]of Object.entries(owners)){
        if(address(owner)===wallet){if(matched)throw new Error('SETTLEMENT_OWNERSHIP');matched=true;actions.dispute=integer(value,U64)>0n;}
      }
    }
  }
  if(isPrivate&&accepted&&status===1&&mine!==other){
    const pending=small(e.pendingWinner,255);actions.privatePropose=inWindow&&pending===255;
    if([1,2].includes(pending)){
      const proposer=address(e.privateResultProposer),otherAddress=mine?opponent:creator;
      const own=boolean(mine?e.creatorPrivateResultApproved:e.opponentPrivateResultApproved),otherApproved=boolean(mine?e.opponentPrivateResultApproved:e.creatorPrivateResultApproved);
      actions.privateConfirm=inWindow&&proposer===otherAddress&&otherApproved&&!own;
      actions.privateDispute=resolveBy>0&&now<=resolveBy&&proposer===otherAddress;
      actions.privateWinner=pending;
    }
  }
  if([5,6].includes(status)&&typeof snapshot.claim!=='function')throw new Error('NATIVE_CLAIM_REQUIRED');
  const claim=[5,6].includes(status)?await snapshot.claim(wallet,eventId,{signal,get}):{tokenId,totalAmountNano:'0',positions:[]};
  if(claim.tokenId!==tokenId)throw new Error('SETTLEMENT_DATA');signal?.throwIfAborted();
  return {wallet,eventId,tokenId,status,title:string(detail.title),conditions:string(detail.conditions),source:string(detail.sources),outcomes,winner,
    deadline,resolveBy,coolingEnd,disputeExpiresAt,actions,settlement,claim,checkedAt:now};
}
