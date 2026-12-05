import {parentPort} from 'node:worker_threads';
import {readFile} from 'node:fs/promises';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import contracts from '../src/generated/contracts.json' with {type:'json'};
import {CONFIG} from '../src/config.js';
import {marketSnapshot} from '../src/core/chain.js';
import {readGuestNativeCatalog} from '../src/core/guest-native-catalog.js';
import {readEventParticipantCounts} from '../src/core/event-participants.js';
import {incomingInvitationAvailability} from '../src/generated/profile-invitation.js';
import {canonicalAddress} from '../src/core/bytes.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
let snapshot,account,publicView,publicRaw,now,countsCache=new Map(),profileInvites=new Map();
const chain={call:async value=>JSON.parse(execute(JSON.stringify(value)))};
const native=(view,args={},wallet)=>chain.call({op:'nativeMarketRead',view,account,address:CONFIG.market,abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),now,wallet,...args});
const canonical=w=>canonicalAddress(w,CONFIG.dapp);
async function visible(eventId,wallet){const meta=await snapshot.get('getEventMeta',{eventId:String(eventId)});if(meta.isPrivate&&!meta.isPublished&&(!wallet||![meta.creator,meta.opponent].some(w=>canonical(w)===canonical(wallet))))throw Error('MARKET_PRIVATE');}
async function countsFor(eventId,wallet){if(!countsCache.has(eventId))countsCache.set(eventId,await readEventParticipantCounts(snapshot,String(eventId),{wallet}));return countsCache.get(eventId);}
async function decorate(event,wallet){const creator=publicView.events.find(e=>Number(e.id)===event.id)?.model.creator;let meta=creator&&typeof creator==='object'?creator:null;if(!meta){const names=await snapshot.get('walletNamesByAddress'),stats=await snapshot.get('getCreatorStats',{creator:event.creator});meta={name:names.walletNamesByAddress?.[event.creator]||'',score:stats.reputation,address:event.creator};}return {...event,_webCounts:await countsFor(event.id,wallet),_webCreator:meta};}
async function profileInvitationIds(wallet){
 if(profileInvites.has(wallet))return profileInvites.get(wallet);
 const total=Number((await snapshot.get('getInvitationCount',{user:wallet})).value0);if(!Number.isSafeInteger(total)||total<0||total>10000)throw Error('EVENTS_INDEX');
 const ids=[];for(let offset=0;offset<total;offset+=100){const limit=Math.min(100,total-offset),values=(await snapshot.get('getInvitationIdsPage',{user:wallet,offset:String(offset),limit:String(limit)})).value0;if(!Array.isArray(values)||values.length!==limit)throw Error('EVENTS_INDEX');ids.push(...values.map(Number));}
 if(new Set(ids).size!==ids.length||ids.some(id=>!Number.isSafeInteger(id)||id<1))throw Error('EVENTS_INDEX');
 const pending=[];for(const id of ids){const meta=await snapshot.get('getEventMeta',{eventId:String(id)});if(canonical(meta.opponent)!==wallet)throw Error('EVENTS_INDEX_OWNER');if(meta.isPrivate===true&&meta.inviteAccepted===false&&Number(meta.status)===2)pending.push(id);}
 if(profileInvites.size>=256)profileInvites.delete(profileInvites.keys().next().value);profileInvites.set(wallet,pending);return pending;
}
async function handle({op,...args}){
 if(op==='prepare'){
  const previous={snapshot,account,publicView,publicRaw,now,countsCache,profileInvites};try{
  countsCache=new Map();profileInvites=new Map();account=args.account;now=args.now; snapshot=marketSnapshot(chain,account);publicRaw=[];
  const capture={call:async value=>{const result=await chain.call(value);if(value.op==='nativeMarketRead'&&value.view==='events')publicRaw.push(...result.events);return result;}};
  publicView=await readGuestNativeCatalog(capture,account,snapshot);const counts={};for(const event of publicView.events)counts[event.id]=await countsFor(Number(event.id));
  return {catalog:publicView,counts};
  }catch(error){({snapshot,account,publicView,publicRaw,now,countsCache,profileInvites}=previous);throw error;}
 }
 if(!snapshot)throw Error('EVENTS_NOT_READY');now=Math.floor(Date.now()/1000);snapshot=marketSnapshot(chain,account);
 if(op==='catalog'){
  const rows=[...publicRaw];if(args.wallet){
   // The existing PM5 creator/invitation indices; do not scan the wallet's full position history.
   const ids=new Map();
   for(const [countName,pageName,role] of [['getCreatedEventCount','getCreatedEventIdsPage','creator'],['getInvitationCount','getInvitationIdsPage','opponent']]){
    const user=canonical(args.wallet),total=Number((await snapshot.get(countName,{user})).value0);if(!Number.isSafeInteger(total)||total<0||total>100000)throw Error('EVENTS_INDEX');
    for(let offset=0;offset<total;offset+=100){const limit=Math.min(100,total-offset),page=(await snapshot.get(pageName,{user,offset:String(offset),limit:String(limit)})).value0;if(!Array.isArray(page)||page.length!==limit)throw Error('EVENTS_INDEX');for(const value of page){const id=Number(value);if(!Number.isSafeInteger(id)||id<1)throw Error('EVENTS_INDEX');const roles=ids.get(id)||new Set();roles.add(role);ids.set(id,roles);}}
   }
   for(const [eventId,roles] of ids){const meta=await snapshot.get('getEventMeta',{eventId:String(eventId)});for(const role of roles)if(canonical(meta[role])!==canonical(args.wallet))throw Error('EVENTS_INDEX_OWNER');if(meta.isPrivate&&!meta.isPublished&&!rows.some(e=>e.id===eventId)){await visible(eventId,args.wallet);rows.push(await native('event',{eventId},args.wallet));}}
  }
  return Promise.all(rows.sort((a,b)=>b.id-a.id).map(event=>decorate(event,args.wallet)));
 }
 if(op==='creation'){
  if(args.view==='access')return handle({op:'ban',wallet:args.wallet});
  if(args.view==='options')return {quotes:await Promise.all(args.tokens.map(token=>native('creation',{token,private:args.privateMode,wantsFee:args.wantsFee},args.wallet)))};
  throw Error('EVENTS_CREATION');
 }
 if(op==='secondary'){
  if(args.view==='listings'){
   const page=await snapshot.secondaryPage({offset:String(args.offset),limit:args.limit,revision:args.indexRevision});
   for(const row of page.listings)await visible(row.event_id,args.wallet);
   const names=page.listings.length?(await snapshot.get('walletNamesByAddress')).walletNamesByAddress:{};
   return {page,names:Object.fromEntries([...new Set(page.listings.map(row=>canonical(row.seller)))].map(address=>[address,names?.[address]||'']))};
  }
  if(args.view==='positions'){
   const page=await native('positions',{sold:args.sold,before:args.before,total:args.historyTotal,limit:args.limit},args.wallet);
   for(const row of page.positions)await visible(row.event_id,args.wallet);return {page};
  }
  throw Error('EVENTS_SECONDARY');
 }
 if(op==='profile'){
  const wallet=canonical(args.wallet);
  if(args.view==='summary'){
   const stats=await snapshot.get('getCreatorStats',{creator:wallet});
   return {stats,invitationCount:(await profileInvitationIds(wallet)).length,configs:await Promise.all([15,24,25,68].map(async key=>({key,value:(await snapshot.get('getConfig',{key:String(key)})).value0})))};
  }
  if(args.view==='personal')return native('personal',{before:args.before,limit:args.limit},wallet);
  if(args.view==='invitations'){
   const ids=await profileInvitationIds(wallet),creators=new Map();
   const names=await snapshot.get('walletNamesByAddress'),rows=[];
   for(const eventId of ids){
    const ev=await native('event',{eventId},wallet);if(canonical(ev.opponent)!==wallet)throw Error('EVENTS_INDEX_OWNER');
    const availability=incomingInvitationAvailability(ev,now);if(!availability.visible)continue;
    const creator=canonical(ev.creator);if(!creators.has(creator))creators.set(creator,await snapshot.get('getCreatorStats',{creator}));
    const ci=ev.creator_outcome||1,oi=ci===1?2:1;
    rows.push({id:String(ev.id),canAccept:availability.accept,bettingDeadline:ev.betting_deadline,title:ev.title,fromAddress:creator,fromUser:names.walletNamesByAddress?.[creator]||creator,fromScore:Number(creators.get(creator).reputation),amount:ev.private_pool,outcomes:ev.outcomes||[],creatorOutcome:ev.outcomes?.[ci-1]||`Outcome ${ci}`,opponentOutcome:ev.outcomes?.[oi-1]||`Outcome ${oi}`,betToken:ev.bet_token||1});
   }
   return rows;
  }
  throw Error('EVENTS_PROFILE');
 }
 if(op==='ban'){
  const stats=await snapshot.get('getCreatorStats',{creator:args.wallet}),reasons=await snapshot.get('marketBanReasons');let policy=0;
  try{const abi=JSON.stringify({version:'2.4',header:['pubkey','time','expire'],functions:[{name:'getMarketBanPolicyVersion',inputs:[],outputs:[{name:'policyVersion',type:'uint8'}]}]});const value=await chain.call({op:'getter',account,address:CONFIG.market,abi,decodeAbi:abi,name:'getMarketBanPolicyVersion',input:{},now});if(value.policyVersion==='1')policy=1;}catch{}
  const until=Number(stats.tempBanUntil);if(typeof stats.permanentBan!=='boolean'||!Number.isSafeInteger(until)||until<0||!reasons.marketBanReasons||typeof reasons.marketBanReasons!=='object')throw Error('EVENTS_BAN');
  return {permanent:stats.permanentBan,temp_ban_until:until,reason:reasons.marketBanReasons[args.wallet]||'',ban_policy_version:policy};
 }
 if(op==='creator')return snapshot.get('getCreatorStats',{creator:canonical(args.address)});
 if(op==='names'){const value=await snapshot.get('walletNamesByAddress');return Object.fromEntries(args.addresses.map(address=>[canonical(address),value.walletNamesByAddress?.[canonical(address)]||'']));}
 if(op==='configs')return Promise.all(args.keys.map(async key=>({key,value:(await snapshot.get('getConfig',{key:String(key)})).value0})));
 await visible(args.eventId,args.wallet);
 if(op==='event')return decorate(await native('event',{eventId:args.eventId},args.wallet),args.wallet);
 if(op==='counts')return countsFor(args.eventId,args.wallet);
 if(op==='settlement')return native('settlement',{eventId:args.eventId},args.wallet);
 if(op==='claim'){const value=await snapshot.claim(args.wallet,String(args.eventId));return {event_id:args.eventId,bet_token:value.tokenId,total_amount:value.totalAmountNano,positions:value.positions.map(p=>{const id=Number(p.betId);if(!Number.isSafeInteger(id)||id<1)throw Error('EVENTS_POSITION');return {bet_id:id,amount:p.amountNano};})};}
 if(op==='stake')return native('stake',{eventId:args.eventId,outcome:args.outcome},args.wallet);
 throw Error('EVENTS_ACTION');
}
// A single queue makes replacing the snapshot atomic with respect to readers.
let queue=Promise.resolve();parentPort.on('message',({id,request})=>{queue=queue.then(async()=>{try{parentPort.postMessage({id,result:await handle(request)});}catch(e){parentPort.postMessage({id,error:['MARKET_PRIVATE','SECONDARY_INDEX_CHANGED','POSITION_HISTORY_CHANGED'].includes(e.message)?e.message:'EVENTS_READ'});}});});
