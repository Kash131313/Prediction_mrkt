import {invoke} from './app-commands.js';
import {enrollPushDevice,enablePushNotifications,disablePushDevice} from '../generated/app/utils/push-notifications.js';
import {isAuthenticated,getSessionGeneration} from './app-session.js';

// Keep the original notification screen and its preferences. Browser permission
// and registration controls expand from its existing platform-settings button.
export function browserNotificationSetup(root,en){
 const trigger=root.querySelector('#notificationPhoneSettings');if(!trigger)return;
 const generation=getSessionGeneration(),active=()=>root.isConnected&&isAuthenticated()&&generation===getSessionGeneration();
 trigger.textContent=en?'🔔 Notifications on this device':'🔔 Уведомления на этом устройстве';trigger.setAttribute('aria-expanded','false');
 const box=document.createElement('section');box.className='settings-group';box.hidden=true;
 const button=document.createElement('button'),disable=document.createElement('button'),status=document.createElement('p');
 button.type=disable.type='button';button.className=disable.className='settings-row';status.className='bio-setup-hint';status.setAttribute('role','status');
 button.textContent=en?'Enable browser notifications':'Включить уведомления браузера';disable.textContent=en?'Disable for this browser':'Отключить для этого браузера';box.append(button,disable,status);trigger.after(box);
 const report=value=>{if(active())status.textContent=value;};
 const showState=state=>report(state?.state==='active'?(en?'Notifications are enabled.':'Уведомления включены.'):state?.state==='pending'?(en?'Waiting for delivery confirmation.':'Ожидаем подтверждение доставки.'):(en?'Connection has not been confirmed.':'Подключение пока не подтверждено.'));
 // Понятная причина по коду ошибки (10.11.2026): раньше на любой сбой была одна общая фраза.
 const reasons={
  PUSH_UNAVAILABLE:['This browser does not support notifications. On iPhone, open the site from the Home Screen icon (Safari → Share → Add to Home Screen).','Этот браузер не поддерживает уведомления. На iPhone откройте сайт с иконки на экране «Домой» (Safari → «Поделиться» → «На экран Домой»).'],
  denied:['Notifications are blocked for app.4all.website in browser settings. Allow them (padlock icon next to the address → Notifications → Allow) and try again.','Уведомления запрещены для app.4all.website в настройках браузера. Разрешите их (значок замка слева от адреса → «Уведомления» → «Разрешить») и нажмите ещё раз. На iPhone: «Настройки» → «Уведомления» → #4ALL.'],
  PUSH_PERMISSION_REQUIRED:['The browser did not grant permission. Allow notifications for app.4all.website and try again.','Браузер не дал разрешение. Разрешите уведомления для app.4all.website и нажмите ещё раз.'],
  PUSH_NOT_READY:['The site is still loading its background part. Reload the page and try again.','Сайт ещё не загрузил фоновую часть. Обновите страницу и нажмите ещё раз.'],
  PUSH_KEY_CHANGED:['An old subscription remains in this browser. Tap “Disable for this browser”, then enable again.','В браузере осталась старая подписка. Нажмите «Отключить для этого браузера», затем включите снова.'],
 };
 const failure=error=>{const code=String(error?.message||error||'');const r=reasons[code];report(r?r[en?0:1]:(en?'Could not connect':'Не удалось подключить')+(code?` (${code})`:'')+(en?'. In-app notifications keep working.':'. Уведомления внутри приложения продолжают работать.'));};
 trigger.addEventListener('click',event=>{event.preventDefault();event.stopImmediatePropagation();if(!active())return;box.hidden=!box.hidden;trigger.setAttribute('aria-expanded',String(!box.hidden));if(!box.hidden)void invoke('plugin:PushNotificationPlugin|get_notification_permission_state',{}).then(value=>report(value.state==='denied'?reasons.denied[en?0:1]:value.state==='unavailable'?reasons.PUSH_UNAVAILABLE[en?0:1]:value.granted?(en?'Browser permission is granted.':'Разрешение браузера получено.'):(en?'Enable notifications to request browser permission.':'Нажмите «Включить уведомления браузера», чтобы запросить разрешение.'))).catch(error=>failure(error));},{capture:true});
 button.onclick=async()=>{
  if(!active())return;button.disabled=true;report(en?'Checking…':'Проверяем…');
  try{
   const permission=await invoke('plugin:PushNotificationPlugin|request_permissions',{});if(!active())return;if(!permission.granted){failure(permission.state==='denied'?'denied':'PUSH_PERMISSION_REQUIRED');return;}
   const {token}=await invoke('plugin:PushNotificationPlugin|get_token',{});if(!active())return;
   const state=await invoke('push_device_action',{action:'status',args:{token}});if(!active())return;
   if(['active','pending'].includes(state.state)){showState(await enablePushNotifications());return;}
   const form=document.createElement('form'),label=document.createElement('label'),input=document.createElement('input'),confirm=document.createElement('button'),cancel=document.createElement('button');
   input.type='password';input.className='form-input';input.autocomplete='current-password';input.required=true;label.className='form-label';label.textContent=en?'Wallet password':'Пароль кошелька';label.append(input);
   confirm.className='btn-primary';cancel.className='btn-secondary';confirm.textContent=en?'Confirm':'Подтвердить';cancel.textContent=en?'Cancel':'Отмена';cancel.type='button';cancel.onclick=()=>{input.value='';form.remove();};form.append(label,confirm,cancel);box.querySelector('form')?.remove();box.append(form);report(en?'Confirm this device once with your wallet password.':'Подтвердите это устройство один раз паролем кошелька.');input.focus();
   form.onsubmit=async event=>{event.preventDefault();if(!active())return;let password=input.value;input.value='';form.remove();report(en?'Connecting…':'Подключаем…');try{const enrolled=await enrollPushDevice(password);password='';if(!active())return;showState(enrolled);showState(await enablePushNotifications());}catch(error){failure(error);}finally{password='';}};
  }catch(error){failure(error);}finally{if(active())button.disabled=false;}
 };
 disable.onclick=async()=>{if(!active())return;disable.disabled=true;try{await disablePushDevice();report(en?'Notifications for this browser are disabled.':'Уведомления этого браузера отключены.');}catch(error){failure(error);}finally{if(active())disable.disabled=false;}};
 root.__cleanupBrowserNotifications=()=>{for(const input of box.querySelectorAll('input'))input.value='';box.remove();};
}
