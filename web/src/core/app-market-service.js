import {readProfile} from './profile-read.js';
import {EventsClient} from './events-client.js';
import {APP_ACTION_FEE} from '../generated/native-market-fee.js';
import {CONFIG} from '../config.js';
import contracts from '../generated/contracts.json' with {type:'json'};
import {canonicalAddress,formatUnits,hex,digest,utf8} from './bytes.js';
import {fetchAccount,deadline} from './read-network.js';
import {marketSnapshot} from './chain.js';
import {readEventParticipantCounts} from './event-participants.js';
import {readSecondaryHistory,readSecondaryHistoryPage} from './secondary-history.js';

import {APP_MARKET_COMMANDS,APP_MARKET_WRITES as WRITES} from './app-market-commands.js';
export {APP_MARKET_COMMANDS} from './app-market-commands.js';
const number=(value,{zero=false,max=Number.MAX_SAFE_INTEGER}={})=>{if(!Number.isSafeInteger(value)||value<(zero?0:1)||value>max)throw Error('MARKET_ARGUMENT');return value;};
const id=value=>String(number(value));
const token=value=>number(value,{max:3});
const nano=value=>{if(typeof value!=='string'||! /^(0|[1-9][0-9]{0,38})$/.test(value)||BigInt(value)>2n**128n-1n)throw Error('MARKET_ARGUMENT');return value;};
const same=(a,b)=>{if(a!==b)throw Error('MARKET_REVIEW_CHANGED');};
const canonical=value=>canonicalAddress(value,CONFIG.dapp);
export function appMarketOutcome(record){
 const e=record.entry,state=e.outcome,event_id=number(Number(e.event_id),{zero:true});
 if(state==='refunded'&&record.kind==='secondary_trade'&&e.secondary?.action==='create')return {state:'listing_refunded',event_id,bet_id:number(Number(e.secondary.bet_id)),amount:nano(e.secondary.fee_nano)};
 if(state==='pending'||state==='rejected'||state==='refunded')return {state};
 const fields=e.resolution||e.cancellation||e.private_result||e.dispute||e.timeout||e.finalization||e.settlement||e.claim||e.publication||e.secondary||{};
 const base={event_id};
 const win=()=>number(fields.winner,{max:2});
 switch(record.kind){
  case 'public_event_creation':case 'private_event_creation':if(state==='created')return {state:'created',event_id:number(Number(e.creation.created_event_id))};break;
  case 'public_bet':if(state==='accepted')return {state:'bet_placed',bet_id:number(Number(e.bet.bet_id))};break;
  case 'invitation_acceptance':if(state==='accepted')return {state:'invitation_accepted',bet_id:number(Number(e.acceptance.bet_id))};break;
  case 'invitation_rejection':if(state==='declined')return {state:'invitation_declined',...base};break;
  case 'private_publication':if(state==='approved')return {state:'publication_approved',...base,published:fields.published};break;
  case 'secondary_trade':if(state==='bought')return {state:'position_bought',bet_id:number(Number(fields.bet_id))};if(['changed','unchanged'].includes(state))return {state:state==='changed'?'listing_changed':'listing_unchanged',...base,bet_id:number(Number(fields.bet_id)),action:fields.action,price:fields.price_nano};break;
  case 'position_claim':if(state==='credited')return {state:'payout_received',...base,amount:fields.amount_nano};if(state==='empty')return {state:'payout_empty',...base};break;
  case 'settlement_batch':if(state==='advanced')return {state:'settlement_advanced',...base,next_index:number(Number(fields.next_index),{zero:true}),total:number(Number(fields.total),{zero:true})};if(state==='unchanged')return {state:'settlement_unchanged',...base};break;
  case 'event_finalization':if(state==='finalized'||state==='cancelled')return {state:'event_finalized',...base,cancelled:fields.refund_mode!==null&&fields.refund_mode!==undefined};if(state==='unchanged')return {state:'finalization_unchanged',...base};break;
  case 'event_timeout':if(state==='applied'||state==='cancelled')return {state:'timeout_applied',...base,refund_mode:fields.refund_mode};if(state==='unchanged')return {state:'timeout_unchanged',...base};break;
  case 'public_resolution':if(state==='announced')return {state:'result_announced',...base,winner:win(),cooling_end:fields.cooling_end};if(state==='cancelled')return {state:'resolution_cancelled',...base,refund_mode:fields.refund_mode};if(state==='unchanged')return {state:'resolution_unchanged',...base};break;
  case 'event_cancellation':if(state==='applied'||state==='cancelled')return {state:'cancellation_applied',...base,refund_mode:fields.refund_mode};if(state==='unchanged')return {state:'cancellation_unchanged',...base};break;
  case 'private_result':if(['proposed','cooling','resolved'].includes(state))return {state:'private_result_'+state,...base,winner:win(),...(state==='cooling'?{cooling_end:fields.cooling_end}:{})};if(state==='cancelled')return {state:'private_result_cancelled',...base,refund_mode:fields.refund_mode};if(state==='unchanged')return {state:'private_result_unchanged',...base};break;
  case 'event_dispute':if(state==='opened')return {state:'dispute_opened',...base};break;
 }
 // Unknown proof states are never a successful result.
 throw Error('MARKET_OUTCOME_INVALID');
}
export class AppMarketService{
 #events;#eventsOff;#session;#reader;#chain;#actions;#archive;#account;#snapshot;#sse;#cached;#closed=false;#now;#authorized;#reminder;#history;#creationRead;#activated=new Set();
 constructor({session,reader,chain,actions,archive,account=fetchAccount,snapshot=marketSnapshot,now=Date.now,onAuthorized=()=>{},reminder,eventsClient}){this.#events=eventsClient||(archive?.marketRead?new EventsClient({archive}):null);this.#session=session;this.#reader=reader;this.#chain=chain;this.#actions=actions;this.#archive=archive;this.#account=account;this.#snapshot=snapshot;this.#now=now;this.#authorized=onAuthorized;this.#reminder=reminder;}
 handles(command){return APP_MARKET_COMMANDS.includes(command);}
 close(){this.#creationRead?.abort();this.#creationRead=null;this.eventsView(false);this.#closed=true;this.#sse?.close();this.#sse=null;this.#cached=null;this.#history=null;}
 eventsView(active,legacy=false){
  if(active&&this.#events){this.#sse?.close();this.#sse=null;if(!this.#eventsOff)this.#eventsOff=this.#events.subscribe(state=>{if(state.changed||state.reconnected||state.restored||state.disconnected||state.retry)window.dispatchEvent(new CustomEvent('4all-market-changed'));});return;}
  this.#eventsOff?.();this.#eventsOff=null;this.#events?.close();
  if(legacy&&typeof EventSource==='function'){if(!this.#sse){this.#sse=new EventSource(CONFIG.api+'/api/market/events');this.#sse.onmessage=()=>{this.#cached=null;window.dispatchEvent(new CustomEvent('4all-market-changed'));};}}else{this.#sse?.close();this.#sse=null;}
 }

 async eventsName(command,args,options){const addresses=command==='get_wallet_name'?[args.pnAddress]:args.pnAddresses;const value=(await this.#events.read('names',{addresses},options)).value;return command==='get_wallet_name'?value[canonical(args.pnAddress)]||'':value;}
 async #eventsRead(command,args,signal,wallet){
  if(command==='start_market_sse'||command==='start_market_subscription'){
   this.eventsView(true);return null;
  }
  if(command==='get_market_ban_status'){if(canonical(args.pnAddress)!==wallet)throw Error('MARKET_REVIEW_CHANGED');const raw=(await this.#events.read('ban',{}, {signal})).value,banned=raw.permanent||raw.temp_ban_until>this.#now()/1000;return {...raw,banned,reason:banned?raw.reason:''};}
  if(command==='get_creator_stats'){const raw=(await this.#events.read('creator',{address:args.pnAddress},{signal})).value;return {events_total:Number(raw.eventsTotal),events_resolved:Number(raw.eventsResolved),events_cancelled:Number(raw.eventsCancelled),events_timed_out:Number(raw.eventsTimedOut),events_disputed:Number(raw.eventsDisputed),reputation:Number(raw.reputation),temp_ban_until:Number(raw.tempBanUntil),permanent_ban:raw.permanentBan};}
  if(command==='get_market_config_values')return (await this.#events.read('configs',{keys:args.keys},{signal})).value;
  if(command==='get_market_activity_marker')return this.#events.revision||'events-starting';
  if(command==='get_market_events_page'){
   const limit=number(args.limit,{max:50}),before=args.beforeId==null?null:number(args.beforeId);
   const out=await this.#events.read('catalog',{}, {signal});if(!Array.isArray(out.value))throw Error('EVENTS_RESPONSE');const rows=out.value.filter(e=>before===null||e.id<before),events=rows.slice(0,limit),has_more=rows.length>limit;
   return {events,has_more,next_before:has_more?events.at(-1).id:null};
  }
  const action={get_market_event:'event',get_event_participant_counts:'counts',get_my_bet:'stake',get_market_settlement_state:'settlement',get_market_claim_quote:'claim'}[command];
  if(command==='get_my_bet'&&canonical(args.bettorAddress)!==wallet)throw Error('MARKET_REVIEW_CHANGED');
  return (await this.#events.read(action,{eventId:number(args.eventId),...(action==='stake'?{outcome:number(args.outcomeIndex,{max:2})}:{})},{signal})).value;
 }
 async #context(signal){
  if(this.#cached&&this.#now()-this.#cached.at<750){const account=await this.#cached.value;return {account,snapshot:this.#snapshot(this.#chain,account,signal)};}
  const value=this.#account(CONFIG.market,{signal});
  this.#cached={at:this.#now(),value};try{const account=await value;return {account,snapshot:this.#snapshot(this.#chain,account,signal)};}catch(e){this.#cached=null;throw e;}
 }
 // Показ (не подпись): копия контракта с нашего сервера, при сбое — прежнее чтение из сети.
 async #displayContext(signal){if(this.#events?.account){try{const {boc}=await this.#events.account({signal});return {account:boc,snapshot:this.#snapshot(this.#chain,boc,signal)};}catch(error){if(signal?.aborted)throw error;}}return this.#context(signal);}
 #nativeWith(account,view,args,signal,wallet){return this.#chain.call({op:'nativeMarketRead',view,account,address:CONFIG.market,abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),wallet,now:Math.floor(this.#now()/1000),...args},{signal,timeout:90000});}
 async #native(view,args,signal,wallet){const {account}=await this.#context(signal);return this.#chain.call({op:'nativeMarketRead',view,account,address:CONFIG.market,abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),wallet,now:Math.floor(this.#now()/1000),...args},{signal,timeout:90000});}
 async #visible(snapshot,eventId,wallet){const meta=await snapshot.get('getEventMeta',{eventId:String(eventId)});if(meta.isPrivate===true&&meta.isPublished!==true&&![canonical(meta.creator),canonical(meta.opponent)].includes(wallet))throw Error('MARKET_PRIVATE');}
 async invoke(command,args={},options={}){
  if(!this.handles(command))throw Error('WEB_COMMAND_NOT_CONNECTED');
  this.#closed=false;const identity=this.#session.identity,access=this.#session.actionSignal,request=deadline(options.signal,command==='create_market_events_multi'?300000:150000);
  if(!identity?.binding||access.aborted){request.close();throw Error('APP_LOCKED');}const signal=AbortSignal.any([access,request.signal]),wallet=identity.binding.address;
  const check=()=>{signal.throwIfAborted();if(this.#closed||access!==this.#session.actionSignal||JSON.stringify(identity)!==JSON.stringify(this.#session.identity))throw Error('SESSION_CHANGED');};
  const own=value=>{same(canonical(value),wallet);return wallet;};
  try{check();let result;
   if(args._webEvents===true&&this.#events&&['get_market_events_page','get_market_event','get_event_participant_counts','get_my_bet','get_market_activity_marker','start_market_sse','start_market_subscription','get_creator_stats','get_market_config_values','get_market_ban_status','get_market_settlement_state','get_market_claim_quote'].includes(command)){result=await this.#eventsRead(command,args,signal,wallet);check();return result;}
   // Кошелёк, созданный на сайте, навсегда хранит пометку «new»: активен ли он, спрашиваем сеть (15.11.2026: Sufiy не мог купить позицию и создать событие).
   if(command==='get_wallet_info'&&(args._webProfile===true||args._webSecondary===true||args._webCreation===true)){let deployed=identity.binding.kind!=='new'||this.#activated.has(wallet);if(!deployed){deployed=(await this.#reader.overview(identity,signal)).state==='active';check();if(deployed)this.#activated.add(wallet);}return {address:wallet,wallet_name:identity.name,public_key:identity.publicKey,name:identity.name,deployed};}
   if(command==='get_web_creation_review'){
    const tokens=args.tokens;if(!Array.isArray(tokens)||tokens.length<1||tokens.length>3||new Set(tokens).size!==tokens.length||tokens.some(t=>![1,2,3].includes(t))||typeof args.privateMode!=='boolean'||typeof args.wantsFee!=='boolean'||args.privateMode&&(tokens.length!==1||args.wantsFee))throw Error('CREATION_BATCH_FORM');
    const [account,owned]=await Promise.all([this.#account(CONFIG.market,{signal}),this.#reader.snapshot(identity,signal)]);check();
    const quotes=await Promise.all(tokens.map(token=>this.#chain.call({op:'nativeMarketRead',view:'creation',account,address:CONFIG.market,abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),wallet,now:Math.floor(this.#now()/1000),token,private:args.privateMode,wantsFee:args.wantsFee},{signal,timeout:30000})));check();
    return {quotes,balances:{token_balances_nano:{1:owned.balances.nackl,2:owned.balances.shell,3:owned.balances.usdc}}};
   }
   if(command==='get_web_creation'){
    if(!this.#events)throw Error('EVENTS_UNAVAILABLE');this.#creationRead?.abort();const latest=new AbortController();this.#creationRead=latest;
    try{const out=await this.#events.read('creation',{view:'options',tokens:args.tokens,privateMode:args.privateMode,wantsFee:args.wantsFee},{signal:AbortSignal.any([signal,latest.signal])});check();return out.value;}
    finally{if(this.#creationRead===latest)this.#creationRead=null;}
   }
   if(args._webCreation===true&&command==='get_market_ban_status'){
    own(args.pnAddress);if(!this.#events)throw Error('EVENTS_UNAVAILABLE');const raw=(await this.#events.read('creation',{view:'access'},{signal})).value;check();return {...raw,banned:raw.permanent||raw.temp_ban_until>this.#now()/1000};
   }
   if(command==='get_web_secondary'){
    if(args.view==='history'){
     const before=args.before??null,until=args.until??null;
     if(before!==null&&(!this.#history||this.#history.wallet!==wallet||before!==this.#history.cursor||until!==this.#history.until))throw Error('SECONDARY_HISTORY_CURSOR');
     const page=await readProfile(signal=>readSecondaryHistoryPage({wallet,archive:this.#archive,chain:this.#chain,before,until,signal}),{signal});check();
     this.#history={wallet,cursor:page.before,until:page.until};return page;
    }
    if(!this.#events)throw Error('EVENTS_UNAVAILABLE');
    const out=await this.#events.read('secondary',{view:args.view,offset:args.offset??0,indexRevision:args.expectedRevision??null,before:args.beforeIndex??null,historyTotal:args.historyTotal??null,sold:args.sold??false,limit:args.limit??20},{signal});check();return out;
   }
   if(args._webSecondary===true&&this.#events&&['get_market_activity_marker','get_market_config_values','get_market_ban_status','start_market_sse','start_market_subscription'].includes(command)){result=await this.#eventsRead(command,args,signal,wallet);check();return result;}
   if(command==='get_web_profile'){
    if(args.view==='history'){if(!this.#archive)throw Error('ARCHIVE_AUTH_REQUIRED');return readProfile(signal=>this.#archive.history({category:'market',before:args.beforeId??null,signal}),{signal});}
    if(!this.#events)throw Error('EVENTS_UNAVAILABLE');
    // «Мои ставки» в Профиле считает браузер по копии контракта: на сервере этот расчёт
    // (0,5–3 с) занимал общую очередь. Сводка и приглашения быстрые — остаются на сервере.
    if(args.view==='personal'&&this.#events.account){try{const {revision,boc}=await this.#events.account({signal});check();const value=await this.#nativeWith(boc,'personal',{before:args.beforeId??null,limit:number(args.limit??20,{max:50})},signal,wallet);check();return {version:1,revision,value,name:identity.name,address:wallet};}catch(error){check();}}
    const out=await this.#events.read('profile',{view:args.view,before:args.beforeId??null,limit:args.limit??20},{signal});check();
    return {...out,name:identity.name,address:wallet};
   }
   if(args._webProfile===true&&this.#events&&['get_market_activity_marker','get_market_config_values','get_market_ban_status','start_market_sse','start_market_subscription'].includes(command)){result=await this.#eventsRead(command,args,signal,wallet);check();return result;}
   // Лайки и избранные создатели: сервер узнаёт кошелёк по пропуску истории операций.
   if(command==='web_community'){if(!this.#archive?.community)throw Error('ARCHIVE_AUTH_REQUIRED');result=await this.#archive.community(args.action,{eventId:args.eventId,creator:args.creator},{signal});check();return result;}
   // После любого действия маркета экраны получают свежие данные за секунды (events-client.js expectChange).
   if(WRITES.includes(command)){try{result=await this.#write(command,args,signal,check,wallet);}finally{this.#cached=null;this.#events?.expectChange?.();}}
   else if(command==='get_wallet_info'){const value=await this.#reader.overview(identity,signal);result={address:wallet,wallet_name:identity.name,public_key:identity.publicKey,name:identity.name,deployed:value.state==='active'};}
   else if(command==='get_wallet_balances'){own(args.address);const value=await this.#reader.overview(identity,signal);if(value.state!=='active'||!value.balances)throw Error('WALLET_INACTIVE');const b=value.balances;result={nackl:formatUnits(b.nackl),shell:formatUnits(b.shell),usdc:formatUnits(b.usdc,6),vmshell:formatUnits(b.vmshell),token_balances_nano:{1:b.nackl,2:b.shell,3:b.usdc}};}
   else if(command==='get_market_operations'||command==='recheck_market_operations'){let value=await this.#actions.state();if(command==='recheck_market_operations'){for(const row of value.records.filter(r=>r.entry.outcome==='pending')){await this.#actions.recheck(row.entry.message_id,{signal});check();}value=await this.#actions.state();}const rows=value.records.filter(row=>row.kind!=='messenger_registration'||row.entry.outcome==='pending');const pending=rows.filter(row=>row.entry.outcome==='pending'),completed=rows.filter(row=>row.entry.outcome!=='pending');if(pending.length>256)throw Error('MARKET_OPERATIONS_SIZE');result=[...pending,...completed.slice(Math.max(0,completed.length-(256-pending.length)))].map(row=>({id:row.entry.message_id,outcome:appMarketOutcome(row),...(args._webSecondary?{kind:row.kind}:{})}));}
   else if(command==='start_market_sse'||command==='start_market_subscription'){if(!this.#sse&&typeof EventSource==='function'){this.#sse=new EventSource(CONFIG.api+'/api/market/events');this.#sse.onmessage=()=>{this.#cached=null;window.dispatchEvent(new CustomEvent('4all-market-changed'));};}result=null;}
   else if(command==='estimate_market_action_fee'){number(args.eventId);if(!['place_bet','resolve','cancel','dispute','finalize','timeout','claim','accept_private_invitation','reject_private_invitation','request_private_publication','propose_private_result','confirm_private_result','dispute_private_result'].includes(args.action))throw Error('MARKET_ARGUMENT');result=structuredClone(APP_ACTION_FEE);}
   else if(command==='register_creator_event_reminder'){if(!this.#reminder)throw Error('PUSH_DEVICE_REQUIRED');result=await this.#reminder(args,{signal});}
   else{
    // Экраны показа берут копию контракта с нашего сервера; расчёты перед подписью — из сети.
    const display=['get_market_activity_marker','get_market_events_page','get_market_personal_page','get_market_event','get_private_invitation_ids','get_my_bet','get_event_participant_counts','get_creator_stats','get_active_secondary_listings','get_user_trading_page','get_market_settlement_state'].includes(command),context=display?await this.#displayContext(signal):await this.#context(signal),snapshot=context.snapshot,native=(view,a)=>this.#nativeWith(context.account,view,a,signal,wallet);
    switch(command){
     case 'get_market_activity_marker':result=hex(await digest(utf8(context.account)));break;
     case 'get_market_events_page':result=await native('events',{before:args.beforeId??null,limit:number(args.limit,{max:50})});break;
     case 'get_market_personal_page':result=await native('personal',{before:args.beforeId??null,limit:number(args.limit,{max:50})});break;
     case 'get_market_event':await this.#visible(snapshot,number(args.eventId),wallet);result=await native('event',{eventId:args.eventId});break;
     case 'get_private_invitation_ids':result=await native('invitations',{offset:number(args.offset,{zero:true}),limit:number(args.limit,{max:100})});break;
     case 'get_my_bet':own(args.bettorAddress);await this.#visible(snapshot,number(args.eventId),wallet);result=await native('stake',{eventId:args.eventId,outcome:number(args.outcomeIndex,{max:2})});break;
     case 'get_event_participant_counts':await this.#visible(snapshot,number(args.eventId),wallet);result=await readEventParticipantCounts(snapshot,id(args.eventId),{signal,wallet});break;
     case 'get_creator_stats':{const raw=await snapshot.get('getCreatorStats',{creator:canonical(args.pnAddress)});result={events_total:Number(raw.eventsTotal),events_resolved:Number(raw.eventsResolved),events_cancelled:Number(raw.eventsCancelled),events_timed_out:Number(raw.eventsTimedOut),events_disputed:Number(raw.eventsDisputed),reputation:Number(raw.reputation),temp_ban_until:Number(raw.tempBanUntil),permanent_ban:raw.permanentBan};break;}
     case 'get_market_ban_status':{own(args.pnAddress);const raw=await snapshot.get('getCreatorStats',{creator:wallet}),permanent=raw.permanentBan,temp_ban_until=Number(raw.tempBanUntil);if(typeof permanent!=='boolean'||!Number.isSafeInteger(temp_ban_until)||temp_ban_until<0)throw Error('MARKET_BAN_UNAVAILABLE');let policy=0;try{const abi=JSON.stringify({version:'2.4',header:['pubkey','time','expire'],functions:[{name:'getMarketBanPolicyVersion',inputs:[],outputs:[{name:'policyVersion',type:'uint8'}]}]});const value=await this.#chain.call({op:'getter',account:context.account,address:CONFIG.market,abi,decodeAbi:abi,name:'getMarketBanPolicyVersion',input:{},now:Math.floor(this.#now()/1000)},{signal});if(value.policyVersion==='1')policy=1;}catch{check();}const banned=permanent||temp_ban_until>this.#now()/1000;const reasons=await snapshot.get('marketBanReasons',{});if(!reasons.marketBanReasons||typeof reasons.marketBanReasons!=='object')throw Error('MARKET_BAN_UNAVAILABLE');const reason=reasons.marketBanReasons[wallet]??'';if(typeof reason!=='string')throw Error('MARKET_BAN_UNAVAILABLE');result={banned,permanent,temp_ban_until,reason:banned?reason:'',ban_policy_version:policy};break;}
     case 'get_market_config_values':if(!Array.isArray(args.keys)||args.keys.length>80)throw Error('MARKET_ARGUMENT');result=await Promise.all(args.keys.map(async key=>({key:number(key,{zero:true,max:4294967295}),value:(await snapshot.get('getConfig',{key:String(key)})).value0})));break;
     case 'get_active_secondary_listings':result=await snapshot.secondaryPage({offset:String(number(args.offset,{zero:true})),limit:number(args.limit,{max:50}),revision:args.expectedRevision??null},{signal});break;
     case 'get_user_trading_page':result=await native('positions',{sold:args.sold,before:args.beforeIndex??null,total:args.historyTotal??null,limit:number(args.limit,{max:50})});break;
     case 'get_secondary_history':{let offset=0;if(args.before===null||args.before===undefined){const value=await readSecondaryHistory({wallet,archive:this.#archive,chain:this.#chain,signal});this.#history={wallet,value,nonce:crypto.randomUUID(),cursor:null};}else{if(!this.#history||this.#history.wallet!==wallet||args.before!==this.#history.cursor||args.until!==this.#history.value.until)throw Error('SECONDARY_HISTORY_CURSOR');offset=this.#history.value.trades.length-Number(args.before.split(':').at(-1));}const h=this.#history,end=Math.min(offset+80,h.value.trades.length);const before=end<h.value.trades.length?'web-ui:'+h.nonce+':'+String(h.value.trades.length-end).padStart(12,'0'):null;h.cursor=before;result={version:1,wallet,source:h.value.source,trades:h.value.trades.slice(offset,end),until:h.value.until,before};break;}
     case 'get_market_creation_quote':result=await native('creation',{token:token(args.betToken),private:args.isPrivate,wantsFee:args.wantsFee});break;
     case 'get_private_invitation_quote':result=await native('acceptance',{eventId:number(args.eventId)});break;
     case 'get_dispute_quote':result=await native('dispute',{eventId:number(args.eventId),private:args.privateResult});break;
     case 'get_publication_quote':result=await native('publication',{eventId:number(args.eventId)});break;
     case 'get_market_settlement_state':await this.#visible(snapshot,number(args.eventId),wallet);result=await native('settlement',{eventId:args.eventId});break;
     case 'get_market_claim_quote':{const value=await snapshot.claim(wallet,id(args.eventId),{signal});result={event_id:args.eventId,bet_token:value.tokenId,total_amount:value.totalAmountNano,positions:value.positions.map(p=>({bet_id:number(Number(p.betId)),amount:p.amountNano}))};break;}
     case 'get_invitation_rejection_quote':{const q=await this.#actions.prepare(id(args.eventId),{signal,action:'reject'});result={event_id:args.eventId,bet_token:q.tokenId};break;}
     case 'get_listing_quote':case 'get_purchase_quote':{const action=command==='get_purchase_quote'?'purchase':args.action,betId=id(args.betId);let eventId=args.eventId;if(action==='purchase'){const raw=await snapshot.get('getPosition',{betId});eventId=number(Number(raw.eventId));}const q=await snapshot.secondary(wallet,{action,eventId:id(eventId),betId},{signal});result=action==='purchase'?{event_id:eventId,bet_id:args.betId,seller:q.seller,price:q.priceNano,bet_token:q.tokenId,sale_percent:q.salePercent,fee_recipient:q.feeRecipient}:{event_id:eventId,bet_id:args.betId,action,bet_token:q.tokenId,current_price:q.currentPriceNano,fee:q.feeNano,fee_recipient:q.feeRecipient,sale_percent:q.salePercent};break;}
     default:throw Error('WEB_COMMAND_NOT_CONNECTED');
    }
   }
   check();return result;
  }finally{request.close();}
 }
 // После отправки ищем результат несколько раз с паузой (как кошелёк): сеть отвечает быстро, но не в ту же миллисекунду.
 async #finish(record,signal,check){let row=record;for(let i=0;i<6&&row.entry.outcome==='pending';i++){if(i)await new Promise(ok=>setTimeout(ok,1000));check();try{row=await this.#actions.recheck(row.entry.message_id,{signal});}catch(error){if(i===5)throw error;}check();}const outcome=appMarketOutcome(row);if(outcome.state==='pending')throw Error('[CREATE_PENDING] Результат операции проверяется. Не отправляйте её повторно.');if(outcome.state==='rejected')throw Error('MARKET_REJECTED');if(outcome.state==='refunded')throw Error('MARKET_REFUNDED');return outcome;}
 async #write(command,a,signal,check,wallet){
  let password=a.password;const copy={...a,password:undefined};a.password='';a=copy;
  try{
   const draft=(tokenId,privateMode=false)=>({title:a.title,outcomes:a.outcomes,category:privateMode?'private':a.category,source:a.sources,conditions:a.conditions,bettingDeadline:a.bettingDeadline,deadline:a.deadline,tokenId,wantsFee:privateMode?false:a.wantsFee,...(privateMode?{privateBet:{opponent:a.opponentAddress,creatorOutcome:a.creatorOutcome,stakeNano:(BigInt(nano(a.depositNacklNano))-BigInt(nano(a.quote.creation_fee_nano))).toString()}}:{})});
   if(command==='create_market_events_multi'){
    if(!Array.isArray(a.tokens)||a.tokens.length<1||a.tokens.length>3)throw Error('MARKET_ARGUMENT');const tokens=a.tokens.map(t=>token(t.betToken));if(new Set(tokens).size!==tokens.length)throw Error('MARKET_ARGUMENT');
    const state=await this.#actions.submitBatchFromForm(draft(tokens[0]),tokens,password,{signal,onAuthorized:this.#authorized,validateReview:review=>{check();for(let i=0;i<tokens.length;i++)this.#creationTerms(review.quotes[i],a.tokens[i].quote,a.tokens[i].depositNano);}});password='';check();return tokens.map(t=>{const item=state.batch.items.find(i=>i.tokenId===t),row=item&&state.records.find(r=>r.entry.message_id===item.messageId);if(!row)return {bet_token:t,success:false,pending:false,error:'MARKET_BATCH_STOPPED'};const outcome=appMarketOutcome(row);return {bet_token:t,success:outcome.state==='created',pending:outcome.state==='pending',...(outcome.state==='created'?{event_id:outcome.event_id}:{error:outcome.state})};});
   }
   if(command==='create_private_bet'){
    const sent=await this.#actions.submitPrivateCreationFromForm(draft(token(a.betToken),true),password,{signal,onAuthorized:this.#authorized,validateReview:review=>{check();this.#creationTerms(review,a.quote,a.depositNacklNano);}});password='';check();this.#cached=null;return await this.#finish(sent.record,signal,check);
   }
   const mapping={place_bet:'bet',create_private_bet:'create-private',accept_private_invitation:'accept',reject_private_invitation:'reject',buy_secondary_listing:'purchase',submit_listing_action:'listing-'+a.quote?.action,request_private_publication:'publish',resolve_event:'resolve',cancel_event:'cancel',propose_private_result:'private-propose',confirm_private_result:'private-confirm',open_dispute:'dispute',dispute_private_result:'private-dispute',claim_winnings:'claim',continue_market_settlement:'settle',finalize_event:'finalize',trigger_timeout:'timeout'};
   let selection,action=mapping[command],eventId=command==='create_private_bet'?'0':id(a.eventId??a.quote?.event_id);
   if(action==='bet')selection={tokenId:token(a.betToken),outcomeIndex:number(a.outcomeIndex,{max:2}),amountNano:nano(a.betNacklNano)};
   if(action==='create-private')selection={tokenId:token(a.betToken),wantsFee:false,draft:draft(a.betToken,true),opponentRef:a.opponentAddress};
   if(['resolve','private-propose','private-confirm'].includes(action))selection={winner:number(a.winnerIndex??a.winner,{max:2})};
   if(action==='claim')selection={betId:id(a.betId)};
   if(action==='purchase'||action?.startsWith('listing-')){const quote=a.quote;if(!quote)throw Error('MARKET_REVIEW_CHANGED');eventId=id(quote.event_id);selection={betId:id(quote.bet_id),...(action.startsWith('listing-')?{priceNano:action==='listing-cancel'?'0':nano(a.price)}:{})};}
   const review=await this.#actions.prepare(eventId,{signal,action,selection});check();
   if(action==='claim'){same(review.amountNano,nano(a.expectedAmount));same(review.tokenId,token(a.betToken));}
   if(action==='cancel')same(review.expectedMode,a.expectedRefundMode);
   if(action==='timeout'){same(review.expectedMode,a.expectedRefundMode);if(a.reviewedDisputeDeadline!==null&&a.reviewedDisputeDeadline!==undefined)same(review.end,a.reviewedDisputeDeadline);}
   if(action==='publish'){same(review.amountNano,nano(a.amount));same(review.tokenId,token(a.betToken));}
   if(action==='create-private')this.#creationTerms(review,a.quote,a.depositNacklNano);
   if(action==='accept'){same(review.amountNano,nano(a.stakeNacklNano));same(review.tokenId,token(a.betToken));same(review.outcomeIndex,a.quote?.outcome_index);same(review.platformPercent,a.quote?.platform_percent);same(review.bettingDeadline,a.quote?.betting_deadline);}
   if(action==='purchase'){same(review.priceNano,a.quote.price);same(review.tokenId,a.quote.bet_token);same(review.seller,canonical(a.quote.seller));same(review.salePercent,a.quote.sale_percent);same(review.feeRecipient,canonical(a.quote.fee_recipient));}
   if(action?.startsWith('listing-')){same(review.feeNano,a.quote.fee);same(review.currentPriceNano,a.quote.current_price);same(review.tokenId,a.quote.bet_token);same(review.feeRecipient,a.quote.fee_recipient);same(review.salePercent,a.quote.sale_percent);}
   if(['dispute','private-dispute'].includes(action)){same(review.winner,a.quote?.winner);same(review.end,a.quote?.end);same(review.privateResult,a.quote?.private_result);}
   const sent=await this.#actions.submit(review,password,{signal,onAuthorized:this.#authorized});password='';check();this.#cached=null;return await this.#finish(sent.record,signal,check);
  }finally{password='';}
 }
 #creationTerms(q,raw,total){if(!raw)throw Error('MARKET_REVIEW_CHANGED');same(Boolean(q.isPrivate),raw.is_private);same(q.wantsFee,raw.wants_fee);same(q.publicationHalfNano??'0',raw.publication_half_nano);for(const [key,field] of [['tokenId','bet_token'],['depositNano','deposit_nano'],['feeNano','creation_fee_nano'],['minNano','min_bet_nano'],['maxNano','max_bet_nano'],['platformPercent','platform_percent'],['creatorPercent','creator_percent'],['minDuration','min_duration'],['maxDuration','max_duration']])same(q[key],raw[field]);same(q.amountNano,nano(total));same(q.wallet,canonical(raw.wallet));}
}
