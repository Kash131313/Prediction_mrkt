import {askAssistant} from './assistant.js';
import {BrowserFeatureStore} from './browser-feature-store.js';
import {CONFIG} from '../config.js';
import {defaultPreferences} from '../generated/browser-preference-defaults.js';
export const APP_SUPPORTED_COMMANDS=Object.freeze(['get_platform','get_app_version','get_local_wallet_info','get_wallet_info','get_app_state','get_language','set_language','has_saved_admin_keys','has_stored_wallet_password','is_password_biometric_enabled','lock_media_session','ai_manager_ask','copy_to_clipboard','push_device_action','web_sender_names']);
export class AppFeatureService{
 #walletNames;#history;#session;#store;#language;#setLanguage;#fetch;#registry;#notifications;#market;#exchange;#settings;
 constructor({session,store=new BrowserFeatureStore(),language=()=> 'ru',setLanguage=()=>{},fetcher=fetch,registry=null,notifications=null,market=null,exchange=null,settings=null,history=null,walletNames=null}){this.#walletNames=walletNames;this.#history=history;this.#settings=settings;this.#exchange=exchange;this.#market=market;this.#notifications=notifications;this.#registry=registry;this.#session=session;this.#store=store;this.#language=language;this.#setLanguage=setLanguage;this.#fetch=fetcher;}
 eventsView(active,legacy){this.#market?.eventsView(active,legacy);}
 close(){this.#settings?.close();this.#exchange?.close();this.#market?.close();this.#registry?.close?.();}
 async invoke(command,args={},options={}){
  const identity=this.#session.identity,access=this.#session.actionSignal,controller=new AbortController(),abort=()=>controller.abort();if(access.aborted||options.signal?.aborted)abort();access.addEventListener('abort',abort,{once:true});options.signal?.addEventListener('abort',abort,{once:true});const signal=controller.signal;try{const check=()=>{signal.throwIfAborted();if(!identity?.binding?.address||access!==this.#session.actionSignal||JSON.stringify(identity)!==JSON.stringify(this.#session.identity))throw Error('APP_LOCKED');};check();
  if(command==='web_notification_open')return this.#notifications.openCard(args.card);
  if(command==='web_notifications_sync'){await this.#notifications?.sync();return null;}if(command==='web_notifications_flush'){await this.#notifications?.flush();return null;}if(command==='web_notification_device')return this.#notifications.device(args.action,args);if(command==='financial_archive_action'&&args.action?.startsWith('notification-'))return this.#notifications.archiveAction(args.action,args.args||{});
  if(command==='push_device_action'&&this.#notifications&&args.action?.startsWith('feed-'))return this.#notifications.journal(args.action,args.args||{});if(command==='push_device_action'&&this.#notifications&&!args.action?.startsWith('prefs-'))return this.#notifications.device(args.action,args.args||{});
  if(args._webEvents===true&&this.#market?.eventsName&&['get_wallet_name','get_wallet_names'].includes(command)){const value=await this.#market.eventsName(command,args,{signal});check();return value;}
  if(['get_wallet_name','get_wallet_names','resolve_wallet_name'].includes(command)){if(!this.#registry)throw Error('RECIPIENT_NOT_FOUND');const value=command==='get_wallet_name'?await this.#registry.name(args.pnAddress,{signal}):command==='get_wallet_names'?await this.#registry.names(args.pnAddresses,{signal}):await this.#registry.resolve(args.walletName,{signal});check();return value;}
  if(this.#settings?.handles(command)){const value=await this.#settings.invoke(command,args,{signal});check();return value;}
  if(this.#exchange?.handles(command,args)){const value=await this.#exchange.invoke(command,args,{signal});check();return value;}
  if(this.#market?.handles(command)){const value=await this.#market.invoke(command,args,{signal});check();return value;}
  if(!APP_SUPPORTED_COMMANDS.includes(command))throw Error('WEB_COMMAND_NOT_CONNECTED');
  let value;const wallet=identity.binding.address;
  switch(command){
   case 'get_platform':value='web';break;
   case 'get_app_version':{const date=typeof __RELEASE_DATE__==='string'?__RELEASE_DATE__:'',version=typeof __APP_VERSION__==='string'?__APP_VERSION__:'',en=this.#language()==='en';value=[version&&(en?`Version ${version}`:`Версия ${version}`),date&&(en?`released ${date}`:`выпуск от ${date}`)].filter(Boolean).join(' · ')||'Web';break;}
   case 'get_language':value=this.#language();break;
   case 'set_language':if(!['ru','en'].includes(args.lang))throw Error('WEB_LANGUAGE');this.#setLanguage(args.lang);value=null;break;
   case 'get_local_wallet_info':case 'get_wallet_info':value={address:wallet,wallet_name:identity.name,public_key:identity.publicKey,name:identity.name};break;
   case 'get_app_state':value={biometric_enabled:false,password_biometric_enabled:false,language:this.#language()};break;
   case 'has_saved_admin_keys':case 'has_stored_wallet_password':case 'is_password_biometric_enabled':value=false;break;
   case 'lock_media_session':value=null;break;
   case 'web_sender_names':{const data=this.#history?await this.#history():{records:[]};check();let registry={};try{registry=this.#walletNames?await this.#walletNames((data?.records||[]).filter(r=>r&&r.is_incoming).slice(0,300).map(r=>r.counterparty)):{};}catch{}check();
    const en=this.#language()==='en',known={[CONFIG.market]:en?'#4ALL market':'Маркет #4ALL','0:8f9085e19acfa005925237dc8daa93fd786e7efb9e3588ded7869d76a8dacc94':en?'Exchange':'Обменник'};
    const short=a=>typeof a==='string'&&a.length>14?a.slice(0,8)+'…'+a.slice(-4):'',label=r=>r.counterparty_name||known[r.counterparty]||(typeof registry[r.counterparty]==='string'?registry[r.counterparty]:'')||short(r.counterparty);
    value=Object.fromEntries((data?.records||[]).filter(r=>r&&r.is_incoming&&typeof r.id==='string').slice(0,300).map(r=>[r.id,String(label(r)||'').slice(0,40)]).filter(([,n])=>n));break;}
   case 'copy_to_clipboard':if(typeof args.text!=='string'||args.text.length>65536)throw Error('WEB_CLIPBOARD');await navigator.clipboard.writeText(args.text);value=null;break;
   case 'ai_manager_ask':value=await askAssistant(args,{signal,fetcher:this.#fetch});break;
   case 'push_device_action':{
    if(args.args?.wallet!==`${CONFIG.dapp}::${wallet.slice(2)}`)throw Error('WEB_FEATURE_SCOPE');const action=args.action;
    if(!['prefs-load','prefs-save','prefs-patch','prefs-reset','prefs-ack'].includes(action))throw Error('WEB_COMMAND_NOT_CONNECTED');
    if(action==='prefs-ack'&&(args.args.channel==='general'?!this.#notifications?.generalSynced(args.args.preferences):true))throw Error('WEB_COMMAND_NOT_CONNECTED');
    const result=await this.#store.update(wallet,'preferences',old=>{
     const defaults=defaultPreferences(),base=old===null?defaults:old;
     if(!base||Object.keys(base).length!==Object.keys(defaults).length||Object.keys(defaults).some(k=>typeof base[k]!=='boolean'))throw Error('WEB_FEATURE_STORAGE');
     if(action==='prefs-reset')return defaults;
     if(action==='prefs-save'||action==='prefs-patch'){const next=args.args.preferences;if(!next||typeof next!=='object'||Array.isArray(next)||Object.keys(next).some(k=>!(k in defaults)||typeof next[k]!=='boolean')||action==='prefs-save'&&Object.keys(next).length!==Object.keys(defaults).length)throw Error('NOTIFICATION_PREFS_RESPONSE');return {...base,...next};}
     return base;
    },{signal});
    value={initialized:true,preferences:result,generalPending:!this.#notifications?.generalSynced(result),messengerPending:false,messengerNeedsRead:false,reminders:[]};break;
   }
  }
  check();return value;
  }finally{access.removeEventListener('abort',abort);options.signal?.removeEventListener('abort',abort);}
 }
}
