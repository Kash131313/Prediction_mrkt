import {createTradeHistoryState,tradeHistoryLabels,tradeHistoryCard} from './generated/native/secondary-pages.js';
const escape=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function historyTradesHTML(data,language='ru',{filter='all',query=''}={}){
 const text=tradeHistoryLabels(language),q=query.trim().toLocaleLowerCase();
 const rows=data.trades.filter(t=>(filter==='all'||t.side===filter)&&(!q||[t.event_title,t.outcome_label,'#'+t.event_id,'#'+t.bet_id].some(s=>String(s).toLocaleLowerCase().includes(q))));
 return rows.map(t=>tradeHistoryCard(t,language)).join('')||`<p role="status">${escape(text.empty)}</p>`;
}
export function openSecondaryHistory({service,session,language='ru',onOpenEvent}){
 const s=tradeHistoryLabels(language),en=language==='en',access=session.actionSignal,identity=JSON.stringify(session.identity),controller=new AbortController();
 if(!session.identity||access.aborted)throw new Error('SESSION_CHANGED');
 const dialog=document.createElement('dialog');dialog.className='wallet-dialog secondary-history-dialog';let data=createTradeHistoryState(),loading=false,failed=false,loaded=false,disposed=false,filter='all',query='';
 const check=()=>{controller.signal.throwIfAborted();if(JSON.stringify(session.identity)!==identity)throw new Error('SESSION_CHANGED');};
 function list(){
  const target=dialog.querySelector('#trade-history-list');if(!target)return;
  target.innerHTML=historyTradesHTML(data,language,{filter,query});
  target.querySelectorAll('[data-secondary-open]').forEach(b=>{if(onOpenEvent)b.onclick=()=>{const id=b.dataset.secondaryOpen;dialog.close();onOpenEvent(id);};else b.hidden=true;});
 }
 function render(){
  if(disposed)return;
  const focused=document.activeElement?.id,selection=focused==='trades-search'?[document.activeElement.selectionStart,document.activeElement.selectionEnd]:null;
  dialog.innerHTML=`<div class="wallet-heading"><h2>${en?'Trade history':'История сделок'}</h2><button id="trades-close" aria-label="${en?'Close':'Закрыть'}">×</button></div><button id="trades-refresh" ${loading?'disabled':''}>${en?'Refresh':'Обновить'}</button>${loading?`<p role="status">${s.loading}</p>`:''}${failed?`<p class="error" role="alert">${s.error}${loaded?' '+(en?'Previously verified records are kept.':'Последние проверенные записи сохранены.'):''}</p>`:''}${loaded?`<div class="filters"><label for="trades-filter">${en?'Show':'Показать'}</label><select id="trades-filter">${['all','buy','sell'].map(k=>`<option value="${k}" ${k===filter?'selected':''}>${s[k]}</option>`).join('')}</select><label for="trades-search">${en?'Search':'Поиск'}</label><input id="trades-search" type="search" value="${escape(query)}"></div><div id="trade-history-list" class="grid"></div>`:''}`;
  dialog.querySelector('#trades-close').onclick=()=>dialog.close();dialog.querySelector('#trades-refresh').onclick=()=>void refresh();
  const select=dialog.querySelector('#trades-filter');if(select)select.onchange=()=>{filter=select.value;list();};
  const search=dialog.querySelector('#trades-search');if(search)search.oninput=()=>{query=search.value;list();};list();
  if(selection){search?.focus();search?.setSelectionRange(...selection);}else if(focused==='trades-filter')select?.focus();
 }
 async function refresh(){
  if(disposed||loading)return;loading=true;failed=false;render();
  try{check();const result=await service.trades({signal:controller.signal});check();if(result.wallet!==session.identity.binding.address)throw new Error('SESSION_CHANGED');data=result;loaded=true;}
  catch{if(!disposed&&!controller.signal.aborted)failed=true;}
  finally{if(!disposed){loading=false;render();}}
 }
 const visible=()=>{if(!document.hidden)void refresh();},timer=setInterval(visible,30000);
 function dispose(){if(disposed)return;disposed=true;controller.abort();clearInterval(timer);data=createTradeHistoryState();access.removeEventListener('abort',dispose);window.removeEventListener('pagehide',dispose);document.removeEventListener('visibilitychange',visible);dialog.remove();}
 dialog.onclose=dispose;access.addEventListener('abort',dispose,{once:true});window.addEventListener('pagehide',dispose);document.addEventListener('visibilitychange',visible);document.body.append(dialog);dialog.showModal();void refresh();
}
