import {openMarketAction} from './market-action-ui.js';
import {TOKENS} from './core/market.js';
import {formatUnits,canonicalAddress} from './core/bytes.js';
import {CONFIG} from './config.js';
const escape=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const text={ru:{title:'Позиции на продаже',close:'Закрыть',refresh:'Обновить',loading:'Проверяем предложения…',error:'Не удалось обновить предложения.',saved:'Показаны последние проверенные значения.',empty:'Предложений пока нет.',position:'Позиция',price:'Цена',amount:'Объём позиции',commission:'Комиссия при продаже',seller:'Продавец',check:'Проверить условия покупки',checked:'Условия проверены',unavailable:'Предложение изменилось или недоступно вашему кошельку.',boundary:'Покупка и продажа в веб-версии ещё не подключены. Просмотр не перемещает средства.',included:'Комиссия уже включена в цену. Сетевая комиссия отдельно.'},en:{title:'Positions for sale',close:'Close',refresh:'Refresh',loading:'Checking offers…',error:'Could not refresh offers.',saved:'Previously verified values are shown.',empty:'No offers yet.',position:'Position',price:'Price',amount:'Position amount',commission:'Sale commission',seller:'Seller',check:'Check purchase terms',checked:'Terms verified',unavailable:'The offer changed or is unavailable for your wallet.',boundary:'Buying and selling are not connected in the web version yet. Reading does not move funds.',included:'Commission is included in the price. Network fees are separate.'}};
export function secondaryOffersHTML(data,language='ru',{enabled=true,purchaseEnabled=false}={}){
 const s=text[language]||text.ru;
 return data.listings.map((row,index)=>{
  const token=TOKENS[row.bet_token],wallet=data.wallet,own=canonicalAddress(row.seller,CONFIG.dapp)===wallet;
  const allowed=!own&&canonicalAddress(row.event_creator,CONFIG.dapp)!==wallet&&(!row.event_is_private||canonicalAddress(row.event_opponent,CONFIG.dapp)!==wallet)&&row.event_status_code===1&&row.event_deadline>Date.now()/1000;
  return `<article class="card"><h3>${escape(row.event_title)}</h3><p>${s.position} #${row.bet_id} · #${row.event_id}</p><p class="original">${escape(row.outcome_label)}</p><p>${s.amount}: <span translate="no">${escape(formatUnits(row.amount_nano,token.decimals))} ${token.name}</span></p><p>${s.price}: <span class="token" translate="no"><img src="${token.icon}" alt="">${escape(formatUnits(row.price_nano,token.decimals))} ${token.name}</span></p><p>${s.commission}: ${row.sale_percent}%</p><p class="wallet-address" translate="no">${s.seller}: ${escape(row.seller)}</p>${enabled&&allowed?`<button type="button" data-offer="${index}">${purchaseEnabled?(language==='en'?'Buy position':'Купить позицию'):s.check}</button>`:''}</article>`;
 }).join('')||`<p role="status">${s.empty}</p>`;
}
export function openSecondaryMarket({service,actions,session,language='ru',onDone}){
 const s=text[language]||text.ru,access=session.actionSignal,identity=JSON.stringify(session.identity),controller=new AbortController();
 if(!session.identity||access.aborted)throw new Error('SESSION_CHANGED');
 const dialog=document.createElement('dialog');dialog.className='wallet-dialog';let data=null,loading=false,failed=false,disposed=false,quote=null,quoteError=false,generation=0;
 const check=()=>{controller.signal.throwIfAborted();if(JSON.stringify(session.identity)!==identity)throw new Error('SESSION_CHANGED');};
 function render(){
  if(disposed)return;
  dialog.innerHTML=`<div class="wallet-heading"><h2>${s.title}</h2><button id="offers-close" aria-label="${s.close}">×</button></div><button id="offers-refresh" ${loading?'disabled':''}>${s.refresh}</button>${loading?`<p role="status">${s.loading}</p>`:''}${failed?`<p class="error" role="alert">${s.error} ${data?s.saved:''}</p>`:''}${quoteError?`<p class="error" role="alert">${s.unavailable}</p>`:''}${quote?`<article class="card" role="status"><h3>${s.checked}</h3><p>${s.position} #${escape(quote.betId)}</p><p>${s.price}: <span translate="no">${escape(formatUnits(quote.priceNano,TOKENS[quote.tokenId].decimals))} ${TOKENS[quote.tokenId].name}</span></p><p>${s.commission}: ${quote.salePercent}%</p><p>${s.included}</p></article>`:''}<div class="grid">${data?secondaryOffersHTML(data,language,{enabled:!loading&&!failed,purchaseEnabled:Boolean(actions)}):''}</div><p class="small muted">${actions?'':s.boundary}</p>`;
  dialog.querySelector('#offers-close').onclick=()=>dialog.close();dialog.querySelector('#offers-refresh').onclick=()=>void refresh();
  dialog.querySelectorAll('[data-offer]').forEach(button=>button.onclick=()=>void inspect(data.listings[Number(button.dataset.offer)]));
 }
 async function refresh(){
  if(disposed||loading)return;const turn=++generation;loading=true;failed=false;quote=null;quoteError=false;render();
  try{check();const result=await service.offers({signal:controller.signal});check();if(result.wallet!==session.identity.binding.address)throw new Error('SESSION_CHANGED');if(turn===generation)data=result;}
  catch{if(!disposed&&!controller.signal.aborted&&turn===generation)failed=true;}
  finally{if(!disposed&&turn===generation){loading=false;render();}}
 }
 async function inspect(row){
  if(disposed||loading||failed)return;if(actions){dialog.close();openMarketAction({service:actions,session,eventId:String(row.event_id),positionId:String(row.bet_id),action:'purchase',language,onDone});return;}const turn=++generation;loading=true;quote=null;quoteError=false;render();
  try{check();const result=await service.secondary({action:'purchase',eventId:String(row.event_id),betId:String(row.bet_id)},{signal:controller.signal});check();if(turn===generation)quote=result;}
  catch{if(!disposed&&!controller.signal.aborted&&turn===generation)quoteError=true;}
  finally{if(!disposed&&turn===generation){loading=false;render();}}
 }
 const visible=()=>{if(!document.hidden)void refresh();},timer=setInterval(visible,30000);
 function dispose(){if(disposed)return;disposed=true;++generation;controller.abort();clearInterval(timer);data=null;quote=null;access.removeEventListener('abort',dispose);window.removeEventListener('pagehide',dispose);document.removeEventListener('visibilitychange',visible);dialog.remove();}
 dialog.onclose=dispose;access.addEventListener('abort',dispose,{once:true});window.addEventListener('pagehide',dispose);document.addEventListener('visibilitychange',visible);document.body.append(dialog);dialog.showModal();void refresh();
}
