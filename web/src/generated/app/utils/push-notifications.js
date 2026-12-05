import { loadPreferences, acknowledgePreferences, pendingReminders, acknowledgeReminder } from "./notification-preferences.js";
// push-notifications.js — настройка уведомлений сайта.
//


import { isAuthenticated, getSessionGeneration } from "./session.js";
import { getLang } from "./i18n.js";
import {getNotificationPrefs} from "./notifications.js";

import { invoke } from "./tauri-mock.js";
import {setCurrentWalletAddress} from "./wallet-identity.js";






let syncPromise = null;
let syncRequested = false;
















async function notificationPermissionState() {
  const nativeState = await invoke(
    "plugin:PushNotificationPlugin|get_notification_permission_state",
    {},
  ).catch(() => null);
  if (nativeState && typeof nativeState.granted === "boolean") {
    return nativeState;
  }

  // Совместимость с ранними сборками приложения: старый плагин возвращал
  // только общий статус разрешения.
  const result = await invoke(
    "plugin:PushNotificationPlugin|check_permissions",
    {},
  ).catch(() => null);
  const status = String(result?.notifications || "").toLowerCase();
  return {
    granted: status === "granted",
    requiresRuntimePermission: true,
  };
}



async function deviceToken() {
  const generation=getSessionGeneration();
  const info=await invoke('get_local_wallet_info');
  if (!info?.address || !isAuthenticated() || generation!==getSessionGeneration()) throw Error('APP_LOCKED');
  setCurrentWalletAddress(info.address);
  const result=await invoke('plugin:PushNotificationPlugin|get_token',{});
  const token=String(result?.token||'');
  if (token.length<32) throw Error('PUSH_INVALID_DEVICE');
  return token;
}
export async function getPushDeviceState() {
  if (!isAuthenticated()) throw Error('APP_LOCKED');
  if (await invoke('get_platform') === 'macos') return {state:'local-only', permissionGranted:(await notificationPermissionState()).granted};
  const permission=await notificationPermissionState();
  const token=await deviceToken().catch(e=>{if(String(e?.message||e)==='APP_LOCKED')throw e;return '';});
  const result=await invoke('push_device_action',{action:'status',args:{token}});
  return {...(result.state==='pending' && result.expired ? {state:'confirmation-required'} : result),permissionGranted:permission.granted};
}
async function confirmDevice(token) {
  const state=await invoke('push_device_action',{action:'status',args:{token}});
  if (state.state!=='pending') return state;
  // A lost confirmation response can be recovered by the native capability.
  try { return await invoke('push_device_action',{action:'recover',args:{token}}); }
  catch (e) { if (String(e?.message||e)!=='PUSH_DEVICE_REQUIRED') throw e; }
  const result=await invoke('plugin:PushNotificationPlugin|get_wallet_challenge',{});
  let proof; try {proof=JSON.parse(result?.payloadJson||'null');} catch {throw Error('PUSH_PROOF_REQUIRED');}
  if (!proof) return state.expired ? {state:'confirmation-required'} : state;
  const current=await invoke('push_device_action',{action:'confirm',args:{...proof,token}});
  await invoke('plugin:PushNotificationPlugin|clear_wallet_challenge',{challengeId:proof.challengeId});
  return current;
}
export async function enrollPushDevice(password) {
  if (!isAuthenticated()) throw Error('APP_LOCKED');
  await loadPreferences();
  const token=await deviceToken();
  await invoke('push_device_action',{action:'begin',args:{token,password,locale:getLang(),preferences:getNotificationPrefs()}});
  password='';
  const result=await confirmDevice(token);
  return {...result,permissionGranted:(await notificationPermissionState()).granted};
}
export async function disablePushDevice() {
  return invoke('push_device_action',{action:'disable',args:{}});
}
export async function enablePushNotifications() {
  if (await invoke('get_platform') === 'macos') return getPushDeviceState();
  syncRequested=true;
  if (syncPromise) return syncPromise;
  syncPromise=(async()=>{
    let result;
    while (syncRequested) {
      syncRequested=false;
      if (!isAuthenticated())throw Error('APP_LOCKED');
      await loadPreferences(true);
      const permissionGranted=(await notificationPermissionState()).granted;
      const generation=getSessionGeneration(),token=await deviceToken();
      result=await confirmDevice(token);
      if (!isAuthenticated() || generation!==getSessionGeneration()) throw Error('APP_LOCKED');
      if (result.state!=='active') return result;
      const preferences=getNotificationPrefs(), locale=getLang();
      result=await invoke('push_device_action',{action:'sync',args:{token,locale,preferences}});
      await acknowledgePreferences('general',preferences);
      for(const eventId of pendingReminders().slice(0,100)){await invoke('push_device_action',{action:'reminder',args:{eventId}});await acknowledgeReminder(eventId);}
      result={...result,permissionGranted};
      if (JSON.stringify(preferences)!==JSON.stringify(getNotificationPrefs()) || locale!==getLang()) syncRequested=true;
    }
    return result;
  })();
  try {return await syncPromise;} finally {syncPromise=null;}
}
export async function syncPushNotificationPreferences() {return enablePushNotifications();}




