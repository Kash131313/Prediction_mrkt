import {mergeSecondaryPage} from '../generated/native/secondary-pages.js';
import {canonicalAddress} from './bytes.js';
import {CONFIG} from '../config.js';
import {uint,small} from './market.js';
const U64=(1n<<64n)-1n,MAX_EVENT=BigInt(Number.MAX_SAFE_INTEGER);
const id=(value,max)=>{const result=uint(value,max);if(result==='0'||result!==value)throw new Error('INVALID_SECONDARY_ID');return result;};
const address=value=>{const result=canonicalAddress(value,CONFIG.dapp);if(/^0:0{64}$/.test(result))throw new Error('INVALID_SECONDARY_ADDRESS');return result;};
// Financial terms come only from the original app Rust calculation, running on
// one fresh account snapshot. There is no parallel JavaScript pricing formula.
export async function secondaryQuote(snapshot,wallet,request,{signal}={}){
 signal?.throwIfAborted();wallet=address(wallet);
 if(typeof snapshot.secondary!=='function')throw new Error('NATIVE_SECONDARY_REQUIRED');
 const {action}=request||{};
 if(!['create','edit','cancel','purchase'].includes(action))throw new Error('INVALID_SECONDARY_ACTION');
 const betId=id(request.betId,U64),eventId=id(request.eventId,MAX_EVENT);
 const raw=await snapshot.secondary(wallet,{action,eventId,betId},{signal});signal?.throwIfAborted();
 if(raw?.action!==action||raw.eventId!==eventId||raw.betId!==betId||![1,2,3].includes(raw.tokenId)||!Number.isInteger(raw.salePercent))throw new Error('INVALID_SECONDARY_QUOTE');
 const quote={wallet,action,eventId,betId,tokenId:raw.tokenId,salePercent:small(String(raw.salePercent),100)};
 if(action==='purchase'){
  quote.priceNano=id(raw.priceNano,(1n<<128n)-1n);quote.seller=address(raw.seller);quote.feeRecipient=address(raw.feeRecipient);
  if(quote.seller===wallet)throw new Error('INVALID_SECONDARY_QUOTE');
 }else{
  quote.currentPriceNano=uint(raw.currentPriceNano);quote.feeNano=uint(raw.feeNano);
  if(quote.currentPriceNano!==raw.currentPriceNano||quote.feeNano!==raw.feeNano||(action==='create')!==(quote.currentPriceNano==='0')||action!=='create'&&quote.feeNano!=='0')throw new Error('INVALID_SECONDARY_QUOTE');
  quote.feeRecipient=quote.feeNano==='0'?'':address(raw.feeRecipient);
  if(quote.feeNano==='0'&&raw.feeRecipient!=='')throw new Error('INVALID_SECONDARY_QUOTE');
 }
 return Object.freeze(quote);
}
export const secondaryTerms=q=>JSON.stringify(['wallet','action','eventId','betId','tokenId','currentPriceNano','feeNano','priceNano','seller','feeRecipient','salePercent'].map(k=>q[k]??null));

export async function readSecondaryMarket(snapshot,wallet,{signal}={}){
 wallet=address(wallet);signal?.throwIfAborted();
 if(typeof snapshot.secondaryPage!=='function')throw new Error('NATIVE_SECONDARY_REQUIRED');
 let listings=[],offset=0,revision=null;
 for(let pageNumber=0;pageNumber<501;pageNumber++){
  signal?.throwIfAborted();
  const page=await snapshot.secondaryPage({offset:String(offset),limit:20,revision},{signal});signal?.throwIfAborted();
  const merged=mergeSecondaryPage(page,listings,offset,revision);
  // Normalize identities only after the untouched native page validator passes.
  for(const row of page.listings){address(row.seller);address(row.event_creator);canonicalAddress(row.event_opponent,CONFIG.dapp);}
  listings=merged.listings;revision=merged.revision;
  if(merged.cursor===null)return {wallet,listings,revision,checkedAt:Date.now()};
  offset=merged.cursor;
 }
 throw new Error('SECONDARY_INDEX_LIMIT');
}
