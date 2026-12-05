import {deliveryRecord} from '../pwa/notification-delivery-store.js';
let wallet='';
const unbase64=value=>Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
// Экран уведомлений живёт во встроенном окне (iframe). Разрешение и подписку просим от имени главной
// страницы сайта (тот же адрес): Safari и часть браузеров не дают запрашивать уведомления из iframe.
const host=(()=>{try{return window.top&&window.top.location.origin===location.origin?window.top:window;}catch{return window;}})();
export async function browserPush(command,args,request){
 const N=host.Notification,sw=host.navigator?.serviceWorker;
 const supported=typeof N!=='undefined'&&!!sw&&'PushManager' in host;
 if(command==='get_notification_permission_state')return {granted:supported&&N.permission==='granted',canRequest:supported&&N.permission==='default',state:supported?N.permission:'unavailable'};
 if(command==='request_permissions'||command==='open_notification_settings'){if(!supported)throw Error('PUSH_UNAVAILABLE');if(N.permission==='default')await N.requestPermission();return {granted:N.permission==='granted',state:N.permission};}
 if(command==='get_token'){
  if(!supported||N.permission!=='granted')throw Error('PUSH_PERMISSION_REQUIRED');const registration=await sw.getRegistration('/')||await Promise.race([sw.ready,new Promise(r=>setTimeout(()=>r(null),8000))]);if(!registration?.active)throw Error('PUSH_NOT_READY');
  const config=await request('web_notification_device',{action:'config'}),applicationServerKey=unbase64(config.publicKey);if(applicationServerKey.length!==65)throw Error('PUSH_RESPONSE');let sub=await registration.pushManager.getSubscription();if(sub){const previous=new Uint8Array(sub.options.applicationServerKey||[]);if(previous.length!==applicationServerKey.length||previous.some((b,i)=>b!==applicationServerKey[i]))throw Error('PUSH_KEY_CHANGED');}else sub=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey});const result=await request('web_notification_device',{action:'subscribe',subscription:sub.toJSON()});{const info=await request('get_local_wallet_info',{});wallet=info.address.startsWith('0:')?'815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8::'+info.address.slice(2):info.address;}return {token:result.token};
 }
 if(command==='get_wallet_challenge'){let p;await deliveryRecord('proofs','wallet:'+wallet,old=>{p=old?.expiresAt>Date.now()?old:null;return old;});return {payloadJson:p?JSON.stringify(p):null};}if(command==='clear_wallet_challenge'){await deliveryRecord('proofs','wallet:'+wallet,old=>old?.challengeId===args.challengeId?null:old);return null;}if(command==='consume_pending_notification')return {payloadJson:null};if(command==='acknowledge_notifications')return null;
 throw Error('WEB_COMMAND_NOT_CONNECTED');
}
