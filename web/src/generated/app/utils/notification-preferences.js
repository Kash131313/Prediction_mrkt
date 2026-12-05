import { invoke } from './tauri-mock.js';
import { DAPP_ID, extractAccountId } from './address.js';
import { getCurrentWalletAddress, walletScopedKey } from './wallet-identity.js';
import { isAuthenticated, getSessionGeneration } from './session.js';
export const MESSAGE_KEYS=['directMessages','groupMessages','groupInvites'];
const KEYS=['myDispute','eventResult','newEvent','newSecondaryListing','creatorDeadline','privateBet','winnings','secondarySale','secondaryPurchase','incomingTransfer','privateBetPublicRequest','appUpdate',...MESSAGE_KEYS,'sound','vibration','adminNewDispute','dappConfigLowBalance'];
export function defaultPreferences(){return Object.fromEntries(KEYS.map(k=>[k,k!=='sound']));}
let owner='',cached=null,problem='',reload=false,serial=Promise.resolve();
const changed=()=>window.dispatchEvent(new CustomEvent('acki-notifications-changed'));
export function cachedPreferences(){return owner===getCurrentWalletAddress() && isAuthenticated()?cached?.preferences:null;}
export function preferenceStatus(){return {ready:!!cachedPreferences(),error:problem,generalPending:cached?.generalPending!==false,messengerPending:cached?.messengerPending!==false,messengerNeedsRead:cached?.messengerNeedsRead===true,reminderCount:cached?.reminders?.length||0};}
function accept(value){if(!value || value.initialized!==true || !value.preferences || KEYS.some(k=>typeof value.preferences[k]!=='boolean') || Object.keys(value.preferences).length!==KEYS.length || typeof value.generalPending!=='boolean' || typeof value.messengerPending!=='boolean' || typeof value.messengerNeedsRead!=='boolean')throw Error('NOTIFICATION_PREFS_RESPONSE');owner=getCurrentWalletAddress();cached=value;problem='';reload=false;changed();return value;}
function queue(fn){const address=getCurrentWalletAddress(),generation=getSessionGeneration();const current=()=>isAuthenticated() && address===getCurrentWalletAddress() && generation===getSessionGeneration();
 const request=async(action,args={})=>{if(!current() || !address)throw Error('APP_LOCKED');const result=await invoke('push_device_action',{action,args:{...args,wallet:`${DAPP_ID}::${extractAccountId(address)}`}});if(!current())throw Error('APP_LOCKED');return accept(result);};
 const result=serial.then(async()=>{if(!current())throw Error('APP_LOCKED');if(owner!==address){owner=address;cached=null;problem='';reload=false;lastMessageRead=0;}
  try{return await fn(request);}catch(e){if(current()){problem=String(e.message||e);reload=true;changed();}throw e;}});serial=result.catch(()=>{});return result;
}
const legacy=()=>localStorage.getItem(walletScopedKey('acki_notification_prefs'));
export function loadPreferences(refresh=false){return queue(async request=>{if(refresh || !cached || reload)return request('prefs-load',{legacy:legacy()});return cached;});}
export function savePreferences(preferences){return queue(async request=>{if(!cached || reload)await request('prefs-load',{legacy:legacy()});return request('prefs-save',{preferences});});}
export function acknowledgePreferences(channel,preferences){return queue(request=>request('prefs-ack',{channel,preferences}));}
export function restorePreferences(){return queue(request=>request('prefs-restore',{legacy:legacy()}));}
export function resetPreferences(){return queue(request=>request('prefs-reset',{legacy:legacy()}));}
function forget(){owner='';cached=null;problem='';reload=false;lastMessageRead=0;changed();}
window.addEventListener('app-access-locked',forget);window.addEventListener('app-access-opened',forget);
let lastMessageRead=0;
export function pendingReminders(){return owner===getCurrentWalletAddress()?cached?.reminders||[]:[];}
export function acknowledgeReminder(eventId){return queue(request=>request('prefs-reminder-ack',{eventId}));}


export function patchPreferences(preferences){return queue(async request=>{if(!cached || reload)await request('prefs-load',{legacy:legacy()});return request('prefs-patch',{preferences});});}
