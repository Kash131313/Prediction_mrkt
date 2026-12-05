import {ADMIN_NOTIFICATION_SOURCE} from '../generated/admin-notification-source.js';
import {formatUnits,parseUnits} from './bytes.js';
const hash=s=>/^[a-f0-9]{64}$/.test(s||''),uint=s=>typeof s==='string'&&/^(0|[1-9][0-9]{0,38})$/.test(s);
const initial=owner=>({version:1,owner,thresholdNano:ADMIN_NOTIFICATION_SOURCE.defaultThresholdNano,initialized:false,reserveInitialized:false,ids:[],low:false,cycle:0,lowNotified:false,pending:[]});
function validate(s){
 if(s.version!==1||s.owner!==null&&!hash(s.owner)||!uint(s.thresholdNano)||(BigInt(s.thresholdNano)<=0n||BigInt(s.thresholdNano)>=2n**128n)||typeof s.initialized!=='boolean'||typeof s.reserveInitialized!=='boolean'||!Array.isArray(s.ids)||s.ids.length>50000||s.ids.some(id=>!uint(id))||new Set(s.ids).size!==s.ids.length||typeof s.low!=='boolean'||!Number.isSafeInteger(s.cycle)||s.cycle<0||typeof s.lowNotified!=='boolean'||!Array.isArray(s.pending)||s.pending.length>50000)throw Error('ADMIN_NOTIFICATION_STORAGE');
 return s;
}
export class AdminNotificationObserver{
 #store;#now;#last=null;
 constructor({store,now=Date.now}){this.#store=store;this.#now=now;}
 clear(){this.#last=null;}
 async threshold(wallet,{signal}={}){const state=await this.#store.update(wallet,'admin-notifications',r=>validate(r||initial(null)),{signal});return formatUnits(state.thresholdNano);}
 async setThreshold(wallet,value,{signal}={}){
  const nano=parseUnits(value);if(BigInt(nano)<=0n)throw Error('INVALID_AMOUNT');
  await this.#store.update(wallet,'admin-notifications',r=>({...validate(r||initial(null)),thresholdNano:nano}),{signal});this.#last=null;
 }
 async sync({admin,wallet,prefs,signal,check,publish}){
  const owner=admin?.verifiedOwner;if(!hash(owner)||!admin.unlocked)return;
  const current=()=>{check();if(!admin.unlocked||admin.verifiedOwner!==owner)throw Error('ADMIN_LOCKED');};
  const slot=wallet+':'+owner,at=this.#now();if(this.#last?.slot===slot&&at-this.#last.at<30000)return;
  current();const existing=await this.#store.update(wallet,'admin-notifications',r=>validate(r||initial(owner)),{signal});current();
  // A failed read never becomes an empty dispute list or a recovered reserve.
  const snapshot=await admin.notificationSnapshot({disputes:prefs.adminNewDispute!==false,reserve:prefs.dappConfigLowBalance!==false,signal});current();
  if(snapshot.owner!==owner||snapshot.ids!==null&&(!Array.isArray(snapshot.ids)||snapshot.ids.length>50000||snapshot.ids.some(id=>!uint(id))||new Set(snapshot.ids).size!==snapshot.ids.length)||snapshot.reserveNano!==null&&!uint(snapshot.reserveNano))throw Error('ADMIN_NOTIFICATION_RESPONSE');
  const state=await this.#store.update(wallet,'admin-notifications',old=>{
   current();let state=validate(old||initial(owner));if(state.owner!==owner)state={...initial(owner),thresholdNano:state.thresholdNano};
   const pending=new Map(state.pending.map(c=>[c.id,c])),known=new Set(state.ids);
   if(snapshot.ids!==null){if(state.initialized)for(const id of snapshot.ids)if(!known.has(id)){
    const card={id:`admin-dispute-${id}`,type:'admin-dispute',preferenceKey:'adminNewDispute',timestamp:at,targetScreen:'admin-market',params:{},title:'⚠️ Новый спор для администратора',body:`Появился новый спор по событию #${id}`,localized:{titleRu:'⚠️ Новый спор для администратора',titleEn:'⚠️ New dispute for review',bodyRu:`Появился новый спор по событию #${id}`,bodyEn:`A new dispute on event #${id}`}};pending.set(card.id,card);
   }state.ids=snapshot.ids;state.initialized=true;}
   if(snapshot.reserveNano!==null){const low=BigInt(snapshot.reserveNano)<BigInt(state.thresholdNano);
    if(low&&!state.low){if(state.cycle===Number.MAX_SAFE_INTEGER)throw Error('ADMIN_NOTIFICATION_STORAGE');state.cycle++;state.lowNotified=false;}
    if(low&&(state.low||state.reserveInitialized)&&!state.lowNotified){const threshold=formatUnits(state.thresholdNano),reserve=formatUnits(snapshot.reserveNano),card={id:`dappconfig-low-balance-${owner}-${state.cycle}`,type:'admin-dappconfig-low',preferenceKey:'dappConfigLowBalance',timestamp:at,targetScreen:'admin-market',params:{},title:'⚠️ Низкий баланс DappConfig',body:`Ресурс приложения опустился ниже ${threshold} SHELL (сейчас ${reserve} SHELL)`,localized:{titleRu:'⚠️ Низкий баланс DappConfig',titleEn:'⚠️ Low DappConfig balance',bodyRu:`Ресурс приложения опустился ниже ${threshold} SHELL (сейчас ${reserve} SHELL)`,bodyEn:`App processing credit is below ${threshold} SHELL (currently ${reserve} SHELL)`}};pending.set(card.id,card);state.lowNotified=true;}
    if(!low)state.lowNotified=false;state.low=low;state.reserveInitialized=true;
   }
   state.pending=[...pending.values()];return validate(state);
  },{signal});current();
  // Persist before publishing. Failed journal writes are retried with the same IDs.
  for(let i=0;i<state.pending.length;i+=100){current();const cards=state.pending.slice(i,i+100);await publish(cards,current);current();const ids=new Set(cards.map(c=>c.id));await this.#store.update(wallet,'admin-notifications',r=>{current();const state=validate(r);if(state.owner!==owner)throw Error('ADMIN_LOCKED');return {...state,pending:state.pending.filter(c=>!ids.has(c.id))};},{signal});}
  current();this.#last={slot,at};
 }
}
