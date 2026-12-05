// Test oracle only. Production uses the unchanged original Rust claim module.
import {canonicalAddress} from '../src/core/bytes.js';
import {CONFIG} from '../src/config.js';
import {uint,small,boolean} from '../src/core/market.js';
const U128=(1n<<128n)-1n,U64=(1n<<64n)-1n;
const integer=(value,max=U128)=>BigInt(uint(value,max)),address=value=>canonicalAddress(value,CONFIG.dapp);
function mapItem(result,name,id){const map=result?.[name];if(!map||typeof map!=='object'||Array.isArray(map)||!Object.hasOwn(map,id)||!map[id])throw new Error('SETTLEMENT_DATA');return map[id];}
function checked(value) {if(value<0n||value>U128)throw new Error('PAYOUT_OVERFLOW');return value;}
function mulDiv(a,b,d){if(d===0n)throw new Error('PAYOUT_DENOMINATOR');return checked(a*b/d);}

// Solidity widens multiplication before division, and floors each fee separately.
export function positionPayout(state,amount,outcome,poolKind) {
  amount=integer(amount);outcome=small(String(outcome),2);poolKind=small(String(poolKind),2);
  if(!outcome||!poolKind)throw new Error('SETTLEMENT_POSITION');
  if(amount===0n)return '0';
  if(state.status===6){
    const bonus=!state.isPrivate&&state.refundMode===1&&state.totalPool>0n&&state.timeoutReward>0n?mulDiv(amount,state.timeoutReward,state.totalPool):0n;
    return checked(amount+bonus).toString();
  }
  if(state.status!==5||!state.payWinners)return '0';
  if(poolKind===1&&outcome===state.winner){
    if(state.privateWinnerPool===0n)return '0';
    return mulDiv(amount,checked(state.privatePool-mulDiv(state.privatePool,state.platformPercent,100n)),state.privateWinnerPool).toString();
  }
  if(poolKind===2&&state.refundPublic)return amount.toString();
  if(poolKind===2&&outcome===state.winner){
    if(state.publicWinnerPool===0n)return '0';
    const net=checked(state.publicPool-mulDiv(state.publicPool,state.platformPercent,100n)-mulDiv(state.publicPool,state.creatorPercent,100n));
    return mulDiv(amount,net,state.publicWinnerPool).toString();
  }
  return '0';
}

async function referenceQuote(get,eventId,wallet,event,tokenId,signal) {
  const status=small(event.status,7),quote={tokenId,totalAmountNano:'0',positions:[]};
  if(![5,6].includes(status))return quote;
  const state={status,isPrivate:boolean(event.isPrivate),refundMode:small(event.refundMode,255),payWinners:boolean(event.payWinnersEnabled),
    refundPublic:boolean(event.refundPublicPool),winner:small(event.winner,255),privatePool:integer(event.privatePool),publicPool:integer(event.publicPool),
    totalPool:integer(event.totalPool),creatorPercent:integer(event.creatorFeePercent,100n),platformPercent:0n,privateWinnerPool:0n,publicWinnerPool:0n,timeoutReward:0n};
  if(status===5&&!state.payWinners)return quote;
  if(status===5){
    if(state.winner>2)throw new Error('SETTLEMENT_DATA');
    state.platformPercent=integer(mapItem(await get('eventConfigs'),'eventConfigs',eventId).platformPercent,100n);
    const pools=await get('getOutcomePools',{eventId,outcomeIndex:String(state.winner)});
    state.privateWinnerPool=integer(pools.privatePool);state.publicWinnerPool=integer(pools.publicPool);
  }else if(!state.isPrivate&&state.refundMode===1&&state.totalPool>0n){
    state.timeoutReward=integer((await get('getCreatorTimeoutReward',{eventId})).rewardPool);
  }
  const input={eventId,user:wallet};
  const count=small((await get('getUserEventBetCount',input)).value0,10000),ids=new Set();
  for(let index=0;index<count;index++){
    signal?.throwIfAborted();
    const id=uint((await get('getUserEventBetIdAt',{...input,index:String(index)})).value0,U64);
    if(id==='0')throw new Error('SETTLEMENT_POSITION');ids.add(id);
  }
  let total=0n;
  for(const betId of [...ids].sort((a,b)=>BigInt(a)<BigInt(b)?-1:1)){
    signal?.throwIfAborted();const p=await get('getPosition',{betId});
    const owner=address(p.owner),positionEvent=uint(p.eventId,U64),claimed=boolean(p.claimed);
    if(positionEvent!==eventId||owner!==wallet||claimed)continue;
    const amountNano=positionPayout(state,p.amount,p.outcome,p.poolKind);
    if(amountNano!=='0'){total=checked(total+BigInt(amountNano));quote.positions.push({betId,amountNano});}
  }
  quote.totalAmountNano=total.toString();return quote;
}


export function withReferenceClaim(snapshot){snapshot.claim=async(wallet,eventId,{signal,get=snapshot.get.bind(snapshot)}={})=>{const event=(await get('events')).events[eventId],tokenId=small((await get('getEventToken',{eventId})).value0,3);return referenceQuote(get,eventId,wallet,event,tokenId,signal);};return snapshot;}
