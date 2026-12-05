// Extracted app card formatting, without platform/network controller.
import {publicNotificationText} from './app/utils/notification-display.js';
export function pushCard(payload) {
  const id=String(payload?.notificationId||'').trim();
  const title=String(payload?.title||'').trim(), body=String(payload?.body||'').trim();
  if(!id || !title || !body)throw Error('FEED_CARD');
  const params={};
  if(/^[1-9]\d*$/.test(String(payload.eventId||'')) && Number.isSafeInteger(Number(payload.eventId)))params.eventId=Number(payload.eventId);
  for(const key of ['listingId','inboxId','groupId','transactionId','threadId','recipientPubkeyHex'])if(payload[key])params[key]=String(payload[key]);
  if(params.threadId && payload.type!=='group-invite')params.pendingThreadId=params.threadId;
  return {id,preferenceKey:String(payload.preferenceKey||''),type:String(payload.type||'system'),title,body,timestamp:Number(payload.receivedAt)||Date.now(),targetScreen:String(payload.targetScreen||''),params};
}
export {publicNotificationText};
