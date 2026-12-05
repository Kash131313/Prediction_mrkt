import {APP_SETTINGS_COMMANDS} from '../core/app-settings-commands.js';
import {APP_EXCHANGE_COMMANDS} from '../core/app-exchange-commands.js';
import {APP_MARKET_COMMANDS} from '../core/app-market-commands.js';
import {browserPush} from './app-web-push.js';
let port,serial=0,closed=true;const pending=new Map(),listeners=new Map();
export function connectAppPort(next){disconnectAppPort();port=next;closed=false;port.onmessage=({data})=>{
 if(data?.event){for(const callback of listeners.get(data.event)||[])callback({payload:data.payload});return;}
 const request=pending.get(data?.id);if(!request)return;pending.delete(data.id);clearTimeout(request.timer);data.error?request.reject(APP_MARKET_COMMANDS.includes(request.command)?data.error:new Error(data.error)):request.resolve(data.result);
};port.start();}
export function disconnectAppPort(){closed=true;port?.close();port=null;for(const r of pending.values()){clearTimeout(r.timer);r.reject(new Error('APP_LOCKED'));}pending.clear();listeners.clear();}
export function invoke(command,args={}){if(closed)return Promise.reject(new Error('APP_LOCKED'));if(command==='plugin:opener|open_url'){try{const url=new URL(args.url);if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw Error('WEB_URL');window.open(url.href,'_blank','noopener,noreferrer');return Promise.resolve(null);}catch(e){return Promise.reject(e);}}if(command.startsWith('plugin:PushNotificationPlugin|'))return browserPush(command.split('|')[1],args,invoke);return new Promise((resolve,reject)=>{const id=++serial,timer=setTimeout(()=>{pending.delete(id);reject(new Error('WEB_COMMAND_TIMEOUT'));},APP_SETTINGS_COMMANDS.includes(command)||APP_MARKET_COMMANDS.includes(command)||APP_EXCHANGE_COMMANDS.includes(command)||command==='financial_archive_action'?command==='create_market_events_multi'?300000:150000:30000);pending.set(id,{resolve,reject,timer,command});port.postMessage({id,command,args:window.__webCreationMode?{...args,_webCreation:true}:window.__webEventsMode?{...args,_webEvents:true}:window.__webProfileMode?{...args,_webProfile:true}:window.__webSecondaryMode?{...args,_webSecondary:true}:args});});}
export async function listen(name,callback){if(closed)throw Error('APP_LOCKED');let rows=listeners.get(name);if(!rows)listeners.set(name,rows=new Set());rows.add(callback);return()=>rows.delete(callback);}

