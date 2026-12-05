import {uint,small,boolean} from './market.js';
import {canonicalAddress} from './bytes.js';
import {CONFIG} from '../config.js';
// app market.rs:get_event_participant_counts: unique current position owners,
// separately per outcome. Money and number of bets are never used as people.
export async function readEventParticipantCounts(snapshot,eventId,{signal,wallet}={}){
 eventId=uint(eventId,BigInt(Number.MAX_SAFE_INTEGER));if(eventId==='0')throw Error('INVALID_EVENT_ID');signal?.throwIfAborted();
 const input={eventId},meta=await snapshot.get('getEventMeta',input);
 if(boolean(meta.isPrivate)&&!boolean(meta.isPublished)&&(!wallet||![meta.creator,meta.opponent].some(value=>canonicalAddress(value,CONFIG.dapp)===canonicalAddress(wallet,CONFIG.dapp))))throw Error('PRIVATE_EVENT');
 const count=small(meta.outcomeCount,2);if(count!==2)throw Error('INVALID_EVENT_STATE');
 const positions=small((await snapshot.get('getEventBetCount',input)).value0,100000),all=new Set(),owners=Array.from({length:count},()=>new Set());
 for(let index=0;index<positions;index++){
  signal?.throwIfAborted();const betId=uint((await snapshot.get('getEventBetIdAt',{...input,index:String(index)})).value0,2n**64n-1n);
  const position=await snapshot.get('getPosition',{betId});signal?.throwIfAborted();
  if(uint(position.eventId,2n**64n-1n)!==eventId)continue;
  const outcome=small(position.outcome,255);if(outcome<1||outcome>count)continue;
  let owner;try{owner=canonicalAddress(position.owner,CONFIG.dapp);}catch{continue;}if(/^0:0{64}$/.test(owner))continue;
  all.add(owner);owners[outcome-1].add(owner);
 }
 signal?.throwIfAborted();return {total:all.size,outcomes:owners.map(set=>set.size)};
}
