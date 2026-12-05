// Navigation only. Never persist an authorization, seed, password or payment draft.
import {marketDestination} from '../generated/app/utils/market-navigation.js';
const KEY='4all.web.screen.v1',TARGET='4all.web.screen-target.v1';
const SCREENS=new Set(['main','wallet-dashboard','wallet-settings','wallet-topup','wallet-history','wallet-transfer','wallet-batch-transfer','market-main','market-event','market-create','exchange-main','settings','language','notification-settings','data-privacy','rules','about-platform','ai-manager','help','notifications-center']);
export const publicEventUrl = eventId => `${location.origin}/#/event/${eventId}`;
export function safeAppTarget(screen,params={}){
 if(!SCREENS.has(screen))return null;
 if(screen==='market-event'){const eventId=Number(params?.eventId??params?.event?.id);if(!Number.isSafeInteger(eventId)||eventId<=0)return null;const back=['main','wallet-dashboard','notifications-center'].includes(params?.returnToScreen)?{returnToScreen:params.returnToScreen}:{};return {screen,params:{eventId,...back}};}
 return {screen,params:screen==='market-main'?marketDestination(params):{}};
}
export function createAppNavigation(storage){
 const read=()=>{try{const value=storage?.getItem(KEY);return SCREENS.has(value)?value:'main';}catch{return 'main';}};
 return {read,readTarget(){try{const value=JSON.parse(storage?.getItem(TARGET)||'null');if(value?.screen===read())return safeAppTarget(value.screen,value.params)||{screen:'main',params:{}};}catch{}return {screen:read(),params:{}};},write(screen){if(!SCREENS.has(screen))return;try{storage?.setItem(KEY,screen);storage?.removeItem(TARGET);}catch{}},writeTarget(screen,params){const target=safeAppTarget(screen,params);if(!target)return;try{storage?.setItem(KEY,target.screen);storage?.setItem(TARGET,JSON.stringify(target));}catch{}},clear(){try{storage?.removeItem(KEY);storage?.removeItem(TARGET);}catch{}}};
}
