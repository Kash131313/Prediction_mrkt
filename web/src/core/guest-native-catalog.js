import contracts from '../generated/contracts.json' with {type:'json'};
import {CONFIG} from '../config.js';
import {mapBlockchainEvent} from '../generated/app/utils/market-data.js';
import {canonicalAddress} from './bytes.js';
export function guestCatalogEvent(raw){
 if(!raw||!Number.isSafeInteger(raw.id)||raw.id<1||raw.is_private&&!raw.is_published)throw Error('GUEST_PRIVATE_EVENT');
 const model=mapBlockchainEvent(raw);
 return {id:String(raw.id),title:raw.title,category:raw.category,creator:raw.creator,status:raw.status_code,winner:raw.winner,isPrivate:raw.is_private,isPublished:raw.is_published,refundable:raw.cancelled||raw.resolved&&raw.winner===0,createdAt:raw.created_at,deadline:raw.deadline,bettingDeadline:raw.betting_deadline,coolingEnd:raw.cooling_end,resolveBy:raw.resolve_by,disputeExpiresAt:raw.dispute_expires_at,totalPool:raw.total_pool,tokenId:raw.bet_token,betCount:raw.participant_count,outcomes:raw.outcomes.map((name,i)=>({index:i+1,name,pool:raw.pools[i]})),source:raw.sources,conditions:raw.conditions,model};
}
export async function readGuestNativeCatalog(chain,account,snapshot,{signal}={}){
 let before=null;const events=[],ids=new Set();
 for(let page=0;page<5000;page++){
  signal?.throwIfAborted();const value=await chain.call({op:'nativeMarketRead',view:'events',account,address:CONFIG.market,abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),now:Math.floor(Date.now()/1000),before,limit:20},{signal,timeout:90000});signal?.throwIfAborted();
  if(!Array.isArray(value?.events)||value.events.length>20||typeof value.has_more!=='boolean')throw Error('GUEST_CATALOG_PAGE');
  for(const row of value.events){if(ids.has(row.id)||before!==null&&row.id>=before)throw Error('GUEST_CATALOG_PAGE');const event=guestCatalogEvent(row);ids.add(row.id);events.push(event);}
  if(!value.has_more){if(value.next_before!==null)throw Error('GUEST_CATALOG_PAGE');break;}
  if(!Number.isSafeInteger(value.next_before)||value.next_before<1||before!==null&&value.next_before>=before||page===4999)throw Error('GUEST_CATALOG_PAGE');before=value.next_before;
 }
 // Metadata is optional, but all successful values come from this same snapshot.
 const metadata=new Map(),thresholds={silver:600,gold:800,diamond:0};let defaultRating=500;
 try{const keys=[15,24,25,68],values=await Promise.all(keys.map(key=>snapshot.get('getConfig',{key:String(key)})));signal?.throwIfAborted();const numbers=values.map(v=>Number(v.value0));if(numbers.some(n=>!Number.isSafeInteger(n)||n<0||n>4294967295))throw Error('GUEST_CONFIG');defaultRating=numbers[0];Object.assign(thresholds,{silver:numbers[1],gold:numbers[2],diamond:numbers[3]});}catch{signal?.throwIfAborted();}
 let names={};try{const value=await snapshot.get('walletNamesByAddress');if(value.walletNamesByAddress&&typeof value.walletNamesByAddress==='object')names=value.walletNamesByAddress;}catch{signal?.throwIfAborted();}
 for(const creator of new Set(events.map(e=>e.creator))){signal?.throwIfAborted();const address=canonicalAddress(creator,CONFIG.dapp);const name=typeof names[address]==='string'&&names[address].length<=64?names[address]:null;let score=null;try{const stats=await snapshot.get('getCreatorStats',{creator:address}),rating=Number(stats.reputation),total=Number(stats.eventsTotal);if(!Number.isSafeInteger(rating)||rating<0||!Number.isSafeInteger(total)||total<0)throw Error('GUEST_RATING');score=total===0?defaultRating:rating;}catch{signal?.throwIfAborted();}metadata.set(address,{address,name,score});}
 for(const event of events){const meta=metadata.get(canonicalAddress(event.creator,CONFIG.dapp));if(meta?.name)event.model.creator={...meta};}
 return {events,thresholds};
}
