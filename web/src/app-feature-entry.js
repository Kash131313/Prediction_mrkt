import {installActionAuthorization} from './generated/app/utils/action-authorization.js';
import {initExchangeMainScreen} from './generated/app/screens/exchange-main.js';
import {safeAppTarget} from './core/app-navigation.js';
import {mapBlockchainEvent} from './generated/app/utils/market-data.js';
import {initMarketMainScreen} from './generated/app/screens/market-main.js';
import {initMarketEventScreen} from './generated/app/screens/market-event.js';
import {initMarketCreateScreen} from './generated/app/screens/market-create.js';
import {browserNotificationSetup} from './platform/app-notification-setup.js';
import {initNotificationService} from './platform/app-notifications.js';
import './generated/app/style.css';
import './app-features.css';
import {initRouter,registerScreen,navigateTo,disposeAppRouter} from './platform/app-router.js';
import {bindAppSession} from './platform/app-session.js';
import {connectAppPort,disconnectAppPort,invoke,listen} from './platform/app-commands.js';
import {setLang,getLang} from './generated/app/utils/i18n.js';
import {setCurrentWalletAddress} from './generated/app/utils/wallet-identity.js';
import {initSettingsScreen} from './generated/app/screens/settings.js';
import {initAiManagerScreen} from './generated/app/screens/ai-manager.js';
import {initProductHelpScreens} from './generated/app/screens/product-help.js';
import {initAboutPlatformScreen} from './generated/app/screens/about-platform.js';
import {initLanguageScreen} from './generated/app/screens/language.js';
import {initAutoLockScreen} from './generated/app/screens/auto-lock.js';
import {initRulesScreen} from './generated/app/screens/rules.js';
import {createRail} from './app-rail.js';
import {initNotificationsCenterScreen} from './generated/app/screens/notifications-center.js';
import {initNotificationSettingsScreen} from './generated/app/screens/notification-settings.js';
const disposeActionAuthorization=installActionAuthorization();
let connected=false,rail=null;
const banner=document.querySelector('#app-banner'),root=document.querySelector('#app'),connection=document.querySelector('#app-connection');
const pending=()=>{banner.hidden=false;banner.textContent=getLang()==='en'?'This section is not available in the web version yet.':'Этот раздел пока недоступен в веб-версии.';};
window.addEventListener('web-feature-pending',pending);
const publishRoute=(name,params)=>{const target=safeAppTarget(name,params);if(connected&&target&&parent!==window)parent.postMessage({type:'4all-app-route',...target,eventsMode:window.__webEventsMode===true,profileMode:window.__webProfileMode===true,secondaryMode:window.__webSecondaryMode===true,creationMode:window.__webCreationMode===true},location.origin);};
window.addEventListener('web-market-view',({detail})=>publishRoute(detail.name,detail.params));
window.addEventListener('web-feature-route',({detail:{name,owner,params}})=>{
 publishRoute(name,params);rail?.setActive(name);
 banner.hidden=true;
 if(name==='settings'){
  // Browser protection uses the agreed wallet password; native PIN/Keystore are absent.
  const en=getLang()==='en';for(const [id,ru,english] of [['btnNotificationSettings','Настройки уведомлений','Notification settings'],['btnNotificationCenter','Центр уведомлений','Notification center']]){const row=owner.querySelector('#'+id);if(row)row.querySelector('.settings-row-text').textContent=en?english:ru;}const sectionLabel=owner.querySelector('#btnNotificationSettings')?.closest('.settings-section')?.querySelector('.settings-section-label');if(sectionLabel)sectionLabel.textContent=en?'Notifications':'Уведомления';const walletLabel=owner.querySelector('#walletUpdateSection .settings-section-label');if(walletLabel)walletLabel.textContent=en?'Wallet':'Кошелёк';const assistant=owner.querySelector('#btnSettingsAssistant');if(assistant){assistant.title=en?'#4ALL Assistant':'Помощник #4ALL';assistant.setAttribute('aria-label',assistant.title);}
  const password=owner.querySelector('#btnChangePin');if(password)password.querySelector('.settings-row-text').textContent=getLang()==='en'?'Change wallet password':'Изменить пароль кошелька';
 }
 if(name==='notification-settings')browserNotificationSetup(owner,getLang()==='en');

});
const sections=[['notifications-center','Уведомления','Notifications'],['notification-settings','Настройки уведомлений','Notification settings'],['settings','Настройки','Settings'],['ai-manager','Помощник #4ALL','#4ALL Assistant'],['help','Справка','Help']];
window.addEventListener('message',async({origin,source,data,ports})=>{
 if(connected||origin!==location.origin||source!==parent||data?.type!=='4all-app-connect'||ports.length!==1||!data.identity?.binding?.address)return;
 connected=true;connectAppPort(ports[0]);setLang(data.language);bindAppSession(data.identity);setCurrentWalletAddress(data.identity.binding.address);connection.hidden=true;void initNotificationService().catch(()=>{});
 const leave=(name,params)=>parent.postMessage({type:'4all-app-leave',name,params},location.origin);
 initRouter(root,leave);
 // Боковое меню на мониторе (app-rail.js) — то же, что в окне кошелька.
 rail=createRail({host:document.body,language:()=>getLang(),name:()=>data.identity.name||'',onSelect:route=>navigateTo(route)});root.classList.add('rail-content');
 for(const init of [initExchangeMainScreen,initMarketMainScreen,initMarketEventScreen,initMarketCreateScreen,initSettingsScreen,initAiManagerScreen,initProductHelpScreens,initAboutPlatformScreen,initLanguageScreen,initAutoLockScreen,initRulesScreen,initNotificationsCenterScreen,initNotificationSettingsScreen])init();
 void listen('market_action_authorized',()=>{const owner=root.querySelector('#app');if(!owner)return;for(const input of owner.querySelectorAll('input[type=password],[data-wallet-password]')){input.value='';const overlay=input.closest('.bet-sheet-overlay,.profile-action-overlay,.secondary-action-overlay,.wallet-auth-overlay');if(overlay)overlay.style.display='none';else if(input.closest('#pwdOverlay')){input.closest('.password-field-wrap')?.setAttribute('hidden','');owner.querySelector('#btnPwdConfirm')?.setAttribute('hidden','');}}});
 registerScreen('web-features',()=>`<section class="settings-container"><h1>#4ALL</h1><div class="settings-group">${sections.map(([route,ru,en])=>`<button class="settings-row" type="button" data-web-route="${route}">${getLang()==='en'?en:ru} <span>›</span></button>`).join('')}</div></section>`,node=>{for(const button of node.querySelectorAll('[data-web-route]'))button.onclick=()=>navigateTo(button.dataset.webRoute,{readonly:true,backTo:'settings'});});
 const route=['exchange-main','market-main','market-event','market-create','settings','language','data-privacy','about-platform','rules','ai-manager','help','notification-settings','notifications-center'].includes(data.route)?data.route:'web-features';
 const marketTarget=safeAppTarget(route,data.params);let params={backTo:'settings',from:'settings',readonly:true,...(marketTarget?.params||{}),...(data.params&&/^[a-f0-9]{64}$/.test(data.params.pendingThreadId||'')&&/^[a-f0-9]{64}$/.test(data.params.recipientPubkeyHex||'')?{pendingThreadId:data.params.pendingThreadId,recipientPubkeyHex:data.params.recipientPubkeyHex}:{})};
 window.__webEventsMode=route==='market-main'?(params.tab||'events')==='events':route==='market-event';
 if(route==='market-event'){try{params.event=mapBlockchainEvent(await invoke('get_market_event',{eventId:marketTarget.params.eventId}));}catch{navigateTo('market-main');return;}}
 navigateTo(route,params);
});
window.addEventListener('pagehide',()=>{disposeActionAuthorization();bindAppSession(null);disposeAppRouter();disconnectAppPort();});
if(parent!==window)parent.postMessage({type:'4all-app-ready'},location.origin);

let lastActivity=0;for(const name of ['pointerdown','keydown'])document.addEventListener(name,event=>{if(!connected||!event.isTrusted||Date.now()-lastActivity<1000)return;lastActivity=Date.now();parent.postMessage({type:'4all-app-activity'},location.origin);},{passive:true});
