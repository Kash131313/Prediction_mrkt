import {walletNamesReader} from './core/wallet-names.js';
import {AppSettingsService,APP_SETTINGS_COMMANDS,appSettingsError} from './core/app-settings-service.js';
import {WalletUpgrade} from './core/wallet-upgrade.js';
import {AppExchangeService,APP_EXCHANGE_COMMANDS,appExchangeError} from './core/app-exchange-service.js';
import {WalletExchange} from './core/wallet-exchange.js';
import {AppMarketService} from './core/app-market-service.js';
import {APP_MARKET_COMMANDS,appMarketError} from './core/app-market-commands.js';
import contracts from './generated/contracts.json';
import {WalletDirectory} from './core/wallet-directory.js';
import {WalletMarketActions} from './core/wallet-market-actions.js';
import {marketSnapshot,fetchAccount} from './core/chain.js';

import {AppFeatureService} from './core/app-feature-service.js';
// 11.11.2026: раньше любая незнакомая ошибка подменялась на WEB_COMMAND_NOT_CONNECTED, и настоящая причина
// терялась. Коды ошибок (ПРОПИСНЫЕ_БУКВЫ) передаём как есть, внутренние сбои — коротко, без длинных hex-строк.
function visibleError(error){const m=String(error?.message||'');if(/^[A-Z][A-Z0-9_]{2,63}$/.test(m))return m;return ('WEB_INTERNAL '+(error?.name||'Error')+': '+m).replace(/[0-9a-f]{16,}/gi,'…').slice(0,160);}
export function makeAppFeaturesService({session,vault,reader,chain,archive,exchanges,transfers,upgrades,language=()=> 'ru',setLanguage=()=>{},notifications}){const actions=vault&&reader&&chain?new WalletMarketActions({vault,session,reader,chain,abi:contracts.wallet,pmAbi:contracts.pm,snapshot:marketSnapshot}):null,registry=new WalletDirectory({...(chain?{chain}:{})});const market=actions?new AppMarketService({session,reader,chain,actions,archive,onAuthorized:()=>window.dispatchEvent(new CustomEvent('4all-market-authorized')),reminder:notifications?(args)=>notifications.device('reminder',{eventId:args.eventId}):undefined}):null;const exchange=actions?new AppExchangeService({session,vault,archive,transfers,upgrades,exchange:exchanges||new WalletExchange({session,vault,reader,chain,archive,snapshot:marketSnapshot,abi:contracts.wallet}),onActivity:()=>window.dispatchEvent(new CustomEvent('4all-exchange-changed'))}):null;const settings=actions?new AppSettingsService({session,vault,upgrades:upgrades||new WalletUpgrade({session,vault,reader,chain})}):null;return new AppFeatureService({session,notifications,registry,market,exchange,settings,language,setLanguage,history:transfers?()=>transfers.savedHistory():null,walletNames:chain||archive?walletNamesReader({archive,chain,fetchAccount,marketSnapshot}):null});}
export function openAppFeatures({session,language='ru',onBack,route='web-features',params={},setLanguage=()=>{},service,vault,reader,chain,keepAlive=false,onNavigate,onScreen,onAttention,appShell=false}){
 const identity=session.identity,access=session.actionSignal;if(!identity?.binding?.address||access.aborted)throw Error('APP_LOCKED');
 const dialog=document.createElement('dialog');dialog.className='wallet-dialog app-features-dialog';
 const toolbar=document.createElement('div');toolbar.className='wallet-actions';const back=document.createElement('button');back.textContent=language==='en'?'Wallet':'Кошелёк';const close=document.createElement('button');close.textContent='×';close.ariaLabel=language==='en'?'Close':'Закрыть';toolbar.append(back,close);
 const frame=document.createElement('iframe');frame.title='#4ALL';frame.src='/app.html';frame.allow='clipboard-write; web-share';if(appShell){dialog.classList.add('app-shell-section');toolbar.hidden=true;toolbar.style.display='none';}dialog.append(toolbar,frame);
 const controller=new AbortController();let port,closed=false,last=0;const local=service||makeAppFeaturesService({session,vault,reader,chain,language:()=>language,setLanguage:next=>{language=next;setLanguage(next);}});
 const current=()=>dialog.open&&!closed&&!access.aborted&&access===session.actionSignal&&JSON.stringify(identity)===JSON.stringify(session.identity);
 const receive=event=>{
  // Safari (iPhone) при нажатии пальцем подписывает сообщение рамки основной страницей,
  // а не рамкой (12.11.2026: «ИИ-агенты / MCP» молча не открывались). Такие сообщения
  // того же сайта тоже принимаем; канал связи («ready») — только от самой рамки.
  if(!current()||event.origin!==location.origin||event.source!==frame.contentWindow&&(event.source!==window||event.data?.type==='4all-app-ready'))return;
  if(event.data?.type==='4all-app-activity'){document.dispatchEvent(new Event('4all-feature-activity'));return;}
  if(event.data?.type==='4all-app-route'){const inMarket=['market-main','market-event','market-create'].includes(event.data.screen),eventsMode=typeof event.data.eventsMode==='boolean'?event.data.eventsMode:event.data.screen==='market-main'?(!event.data.params?.tab||event.data.params.tab==='events'):event.data.screen==='market-event'&&!['my','secondary'].includes(event.data.params?.returnTo?.tab);// Все экраны маркета слушают один поток сигналов сервера (13.11.2026); старый поток больше не нужен.
  local.eventsView?.(inMarket||eventsMode||event.data.profileMode===true||event.data.secondaryMode===true||event.data.creationMode===true,false);onScreen?.(event.data.screen,event.data.params);window.dispatchEvent(new Event('4all-screen-changed'));return;}
  if(event.data?.type==='4all-app-open-agents'){window.dispatchEvent(new CustomEvent('4all-open-agents'));return;}
  if(event.data?.type==='4all-app-leave'){dialog.close();if(onNavigate)onNavigate(event.data.name,event.data.params);else onBack?.();return;}
  if(event.data?.type!=='4all-app-ready'||port)return;
  const channel=new MessageChannel();port=channel.port1;
  const notify=()=>{if(current())port.postMessage({event:'notification_activity',payload:{changed:true}});};const exchangeChanged=()=>{if(current())port.postMessage({event:'exchange_activity',payload:{changed:true}});};window.addEventListener('4all-exchange-changed',exchangeChanged);const walletHistory=e=>{if(e.detail?.kind==='history')exchangeChanged();};window.addEventListener('4all-wallet-signal',walletHistory);controller.signal.addEventListener('abort',()=>window.removeEventListener('4all-wallet-signal',walletHistory),{once:true});controller.signal.addEventListener('abort',()=>window.removeEventListener('4all-exchange-changed',exchangeChanged),{once:true});const marketChanged=()=>{if(current())port.postMessage({event:'market_activity',payload:{changed:true}});},authorized=()=>{if(current())port.postMessage({event:'market_action_authorized',payload:{}});};window.addEventListener('4all-market-changed',marketChanged);window.addEventListener('4all-market-authorized',authorized);controller.signal.addEventListener('abort',()=>{window.removeEventListener('4all-market-changed',marketChanged);window.removeEventListener('4all-market-authorized',authorized);},{once:true});window.addEventListener('4all-notifications-changed',notify);controller.signal.addEventListener('abort',()=>window.removeEventListener('4all-notifications-changed',notify),{once:true});
  port.onmessage=async({data})=>{
   if(!current()||!Number.isSafeInteger(data?.id)||data.id<=last||typeof data.command!=='string')return;last=data.id;
   try{if(JSON.stringify(data.args||{}).length>(200000))throw Error('WEB_REQUEST_TOO_LARGE');const result=await local.invoke(data.command,data.args||{},{signal:controller.signal});if(data.command==='web_notification_open'&&result===true){dialog.close();return;}if(current())port.postMessage({id:data.id,result});}
   catch(error){if(current())port.postMessage({id:data.id,error:APP_SETTINGS_COMMANDS.includes(data.command)?appSettingsError(error):APP_EXCHANGE_COMMANDS.includes(data.command)||data.command==='financial_archive_action'&&!data.args?.action?.startsWith('notification-')?appExchangeError(error):APP_MARKET_COMMANDS.includes(data.command)?appMarketError(error):/^(?:PUSH_[A-Z_]+|FEED_[A-Z_]+|ARCHIVE_[A-Z_]+|MESSENGER_[A-Z0-9_]+|VOICE_[A-Z_]+|MICROPHONE_[A-Z_]+|RECIPIENT_[A-Z_]+)$/.test(error.message)||['PASSWORD_INVALID','APP_LOCKED','SESSION_CHANGED','WEB_FEATURE_SCOPE','SENSITIVE_DATA_BLOCKED','QUESTION_TOO_LONG','AI_HISTORY_INVALID','KNOWLEDGE_BASE_UNAVAILABLE','AI_PROVIDER_RATE_LIMITED','AI_RATE_LIMITED','AI_PROVIDER_AUTH','AI_NOT_CONFIGURED','NOTIFICATION_PREFS_RESPONSE'].includes(error.message)?error.message:visibleError(error)});}
  };
  port.start();frame.contentWindow.postMessage({type:'4all-app-connect',identity,language,route,params},location.origin,[channel.port2]);
 };
 window.addEventListener('message',receive);const lock=()=>dialog.close();access.addEventListener('abort',lock,{once:true});
 close.onclick=()=>dialog.close();back.onclick=()=>{dialog.close();onBack?.();};
 dialog.onclose=()=>{local.eventsView?.(false);closed=true;controller.abort();if(!keepAlive)local.close?.();port?.close();access.removeEventListener('abort',lock);window.removeEventListener('message',receive);frame.src='about:blank';dialog.remove();};document.body.append(dialog);dialog.showModal();return dialog;
}
