import {isAuthenticated} from './app-session.js';
const screens=new Map();let root,current=null,cleanup=null,revision=0,leave=()=>{};
export function initRouter(node,onLeave){root=node;root.id='app-root';leave=onLeave;}
export function registerScreen(name,render,onMount){screens.set(name,{render,onMount});}
export function getCurrentScreen(){return current;}

export function disposeAppRouter(){revision++;cleanup?.();cleanup=null;current=null;if(root)root.replaceChildren();}
export function navigateTo(name,params={}){
 if(!isAuthenticated()){disposeAppRouter();leave('locked');return;}
 if(['wallet-password-change','web-admin','main','wallet-dashboard','wallet-history','welcome'].includes(name)){leave(name,params);return;}
 const screen=screens.get(name);if(!screen){window.dispatchEvent(new CustomEvent('web-feature-pending',{detail:name}));return;}
 const version=++revision;cleanup?.();cleanup=null;current=name;// Страница события всегда читает снимок сервера (он сам проверяет доступ к частным событиям), 13.11.2026.
 window.__webEventsMode=name==='market-main'?(params.tab||'events')==='events':name==='market-event';
 window.__webCreationMode=name==='market-create';window.__webProfileMode=name==='market-main'&&params.tab==='my';window.__webSecondaryMode=name==='market-main'&&params.tab==='secondary';
 const owner=document.createElement('section');owner.id='app';owner.className='screen-'+name;const html=screen.render(params);if(typeof html==='string')owner.innerHTML=html;else owner.append(html);root.replaceChildren(owner);
 let released=false;const called=new Set();const release=result=>{if(result&&typeof result==='object'&&!called.has(result)){called.add(result);for(const key of ['cleanup','dispose']){if(typeof result[key]==='function'){try{result[key]();}catch{}}}}for(const off of [result,...Object.keys(owner).filter(key=>key.startsWith('__cleanup')).map(key=>owner[key])]){if(typeof off!=='function'||called.has(off))continue;called.add(off);try{off();}catch{}}for(const input of owner.querySelectorAll('input,textarea'))input.value='';};
 cleanup=()=>{released=true;release();};
 Promise.resolve().then(()=>{if(version!==revision||!owner.isConnected)return;return screen.onMount?.(owner,params);}).then(result=>{if(released||version!==revision)release(result);else cleanup=()=>{released=true;release(result);};}).catch(()=>{if(version===revision)window.dispatchEvent(new CustomEvent('web-feature-pending',{detail:name}));else release();});
 window.dispatchEvent(new CustomEvent('web-feature-route',{detail:{name,owner,params}}));
}
