import {EventsClient} from './events-client.js';
// Thin calls into the existing original services, including their fresh quote,
// signing, durable journal and receipt checks. No second payment implementation.
import {EVENTS_API_ROOT} from './events-client.js';
import {creatorKey} from './community.js';
import {CONFIG} from '../config.js';

const CATEGORIES=['sports','crypto','politics','finance','world','entertainment','esports','tech','science','celebrities','weather','other','private'];
// Ранг создателя по порогам из настроек PM5 (те же, что показывает сайт).
function rankOf(reputation,t={}){const r=Number(reputation);return r>=Number(t.diamond||Infinity)&&Number(t.diamond)>0?'diamond':r>=Number(t.gold||500)?'gold':r>=Number(t.silver||300)?'silver':'bronze';}
async function publicEvents(signal){const response=await fetch(EVENTS_API_ROOT+'/events',{credentials:'omit',cache:'no-store',signal});if(!response.ok)throw Error('EVENTS_UNAVAILABLE');const value=await response.json();if(value?.version!==1||!Array.isArray(value.catalog?.events))throw Error('EVENTS_UNAVAILABLE');return value;}

export function createAgentAdapter({session,reader,transfers,upgrades,market,exchange,features,notifications,admin,personal}){
 return async(operation,args,c)=>{
  c.check();const [family,method]=operation.split('.'),options={signal:c.signal};
  if(operation==='wallet.upgradeStatus')return upgrades.status();if(operation==='wallet.prepareUpgrade')return c.review(await upgrades.status(),'walletUpgrade');if(operation==='wallet.executeUpgrade')return upgrades.submit(await c.consume(args.reviewId,'walletUpgrade'),c.credentials.password);if(operation==='wallet.recheckUpgrade')return upgrades.recheck(args.id);
  if(operation==='wallet.overview'){const {account:_raw,...overview}=await reader.overview(session.identity,c.signal);return overview;} // без служебного дампа счёта: агенту он не нужен, а занимает тысячи символов
  if(operation==='wallet.history')return transfers.savedHistory(options);if(operation==='wallet.operations')return transfers.state();if(operation==='wallet.recheck')return transfers.recheck(args.id,options);
  if(family==='market'&&['personal','offers','trades','settlement'].includes(method)){const service=personal();return method==='personal'?service.load(options):method==='settlement'?service.settlement(String(args.eventId),options):service[method](options);}
  if(['transfer','market','exchange'].includes(family)){
   const service={transfer:transfers,market,exchange}[family];
   if(method==='prepare'){if(family==='market'&&typeof args.action!=='string')throw Error('AGENT_ARGUMENT');const review=family==='market'?await service.prepare(String(args.eventId),{...options,action:args.action,selection:args.selection}):await service.prepare(family==='transfer'&&args.batchMode===undefined?{...args,batchMode:false}:args,options);return c.review(review,family);}
   if(method==='execute'){const review=await c.consume(args.reviewId,family);try{return await service.submit(review,c.credentials.password,options);}finally{if(family==='market')EventsClient.expectAll();}}
   if(method==='prepareBatch')return c.review(await service.prepareBatch(args.draft,args.tokenIds,options),'marketBatch');
   if(method==='executeBatch'){try{return await service.submitBatch(await c.consume(args.reviewId,'marketBatch'),c.credentials.password,options);}finally{EventsClient.expectAll();}}
   if(method==='operations')return service.state(options);if(method==='recheck')return service.recheck(args.id,options);if(method==='rates')return service.rates(options);
  }
  // Лайки, избранное, профиль, каталог, настройки уведомлений, напоминания — теми же командами, что и экраны сайта.
  if(family==='community'||['market.profile','market.catalog','market.reminder','notifications.settings','notifications.updateSettings'].includes(operation)){
   const service=await features(),run=(command,input={})=>service.invoke(command,input,options),own=session.identity.binding.address;
   if(operation==='community.state')return run('web_community',{action:'state'});
   if(operation==='community.like'){if(!/^[1-9]\d{0,9}$/.test(String(args.eventId??'')))throw Error('AGENT_ARGUMENT');return run('web_community',{action:'like',eventId:String(args.eventId)});}
   if(operation==='community.follow'){const creator=creatorKey(args.creator);if(!creator||typeof args.follow!=='boolean')throw Error('AGENT_ARGUMENT');return run('web_community',{action:args.follow?'favorite':'unfavorite',creator});}
   if(operation==='market.profile'){const address=args.address?creatorKey(args.address):creatorKey(own);if(!address)throw Error('AGENT_ARGUMENT');const [stats,catalog]=await Promise.all([run('get_creator_stats',{pnAddress:address}),publicEvents(c.signal)]);const t=catalog.catalog.thresholds||{};return {address,...stats,rank:rankOf(stats.reputation,t),thresholds:t};}
   if(operation==='market.catalog'){
    const status=args.status??'open',sort=args.sort??'newest',limit=Math.min(Math.max(Number(args.limit)||20,1),50),offset=Math.max(Number(args.offset)||0,0),query=String(args.query??'').slice(0,200).toLocaleLowerCase();
    if(!['open','active','finished','all'].includes(status)||!['newest','likes','bets','deadline'].includes(sort)||args.category!=null&&!CATEGORIES.includes(args.category))throw Error('AGENT_ARGUMENT');
    const [catalog,mine]=await Promise.all([publicEvents(c.signal),run('web_community',{action:'state'}).catch(()=>null)]);const likes=mine?.likes||{},favorites=new Set(mine?.favorites||[]),liked=new Set(mine?.liked||[]),now=Date.now()/1000;
    let events=catalog.catalog.events.filter(e=>!(e.isPrivate&&!e.isPublished)).filter(e=>{const open=e.status===1&&e.bettingDeadline>now,done=[5,6].includes(e.status);return status==='all'||status==='open'&&open||status==='active'&&!done||status==='finished'&&done;})
     .filter(e=>!args.category||e.category===args.category).filter(e=>!args.favoritesOnly||favorites.has(creatorKey(e.creator))).filter(e=>!args.likedOnly||(likes[e.id]||0)>0)
     .filter(e=>!query||`${e.title} ${e.conditions} #${e.id}`.toLocaleLowerCase().includes(query));
    const key={newest:e=>-Number(e.id),likes:e=>-(likes[e.id]||0),bets:e=>-(e.betCount||0),deadline:e=>e.bettingDeadline}[sort];events.sort((a,b)=>key(a)-key(b)||Number(b.id)-Number(a.id));
    return {total:events.length,offset,events:events.slice(offset,offset+limit).map(e=>({id:e.id,title:e.title,category:e.category,status:e.status,tokenId:e.tokenId,creator:e.creator,bettingDeadline:e.bettingDeadline,deadline:e.deadline,totalPool:e.totalPool,betCount:e.betCount,outcomes:e.outcomes?.map(o=>o.name),likes:likes[e.id]||0,likedByMe:liked.has(String(e.id)),creatorIsFavorite:favorites.has(creatorKey(e.creator))})),nextOffset:offset+limit<events.length?offset+limit:null};
   }
   if(operation==='market.reminder'){if(!/^[1-9]\d{0,9}$/.test(String(args.eventId??''))||!Number.isSafeInteger(args.deadline))throw Error('AGENT_ARGUMENT');return run('register_creator_event_reminder',{eventId:Number(args.eventId),deadline:args.deadline});}
   const wallet=`${CONFIG.dapp}::${own.slice(2)}`;
   if(operation==='notifications.settings')return run('push_device_action',{action:'prefs-load',args:{wallet}});
   if(operation==='notifications.updateSettings'){const next=args.preferences;if(!next||typeof next!=='object'||Array.isArray(next)||Object.values(next).some(v=>typeof v!=='boolean'))throw Error('AGENT_ARGUMENT');const value=await run('push_device_action',{action:'prefs-patch',args:{wallet,preferences:next}});await run('web_notifications_sync').catch(()=>{});return value;}
  }
  if(family==='notifications'){if(method==='history')return notifications.journal('feed-load');if(!Array.isArray(args.ids))throw Error('FEED_CARD');return notifications.journal(method==='read'?'feed-read':'feed-delete',{ids:args.ids});}
  if(family==='admin'){const service=await admin();if(!service.unlocked&&c.credentials.adminKey)await service.unlock(c.credentials.adminKey,options);if(method==='data')return service.data(args.kind,{page:args.page||0,...options});if(method==='accountHistory')return service.accountHistory(args.account,args.before||null,options);if(method==='overview')return service.overview(options);if(method==='prepare')return c.review(await service.actionQuote(args.kind,args.request,options),'admin');if(method==='execute')return service.execute(await c.consume(args.reviewId,'admin'),c.credentials.adminKey,options);if(method==='operations')return service.operations(options);if(method==='recheck')return service.recheckOperations(options);}
  throw Error('AGENT_OPERATION');
 };
}
