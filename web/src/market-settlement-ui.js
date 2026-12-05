import { openMarketAction } from './market-action-ui.js';
import { TOKENS } from './core/market.js';
import { formatUnits } from './core/bytes.js';
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const strings={
 ru:{result:'Результат',proposed:'Предложенный исход',refund:'Возврат',title:'Результат и расчёт',close:'Закрыть',refresh:'Проверить ещё раз',loading:'Проверяем результат и позиции…',error:'Не удалось обновить расчёт.',saved:'Показаны последние проверенные значения.',retry:'Повторите проверку.',
  payout:'Доступно по вашим позициям',positions:'Позиции к выплате',position:'Позиция',none:'Выплат по текущим позициям нет.',queue:'Очередь расчёта',paid:'Обработано с выплатой',done:'Очередь обработана',frozen:'Выплаты заморожены',checked:'Проверено',
  available:'Доступно по состоянию контракта',noActions:'Действий по текущему состоянию нет.',resolve:'Объявление результата создателем',cancel:'Отмена пустого события',cancelInvite:'Отмена приглашения',finalize:'Завершение проверки результата',timeout:'Возврат по истёкшему сроку',dispute:'Открытие спора',privatePropose:'Предложение результата пари',privateConfirm:'Подтверждение предложенного результата',privateDispute:'Оспаривание предложения',continue:'Продолжение расчёта',
  boundary:'Сейчас здесь проверяются условия и суммы. Отправка этих действий в веб-версии ещё не подключена. Деньги не перемещаются.'},
 en:{result:'Result',proposed:'Proposed outcome',refund:'Refund',title:'Result and settlement',close:'Close',refresh:'Check again',loading:'Checking result and positions…',error:'Could not refresh settlement.',saved:'Previously verified values are shown.',retry:'Try checking again.',
  payout:'Available for your current positions',positions:'Payable positions',position:'Position',none:'No payouts for your current positions.',queue:'Settlement queue',paid:'Positions paid',done:'Queue processed',frozen:'Payouts are frozen',checked:'Checked',
  available:'Available in the contract state',noActions:'No actions in the current state.',resolve:'Creator result announcement',cancel:'Cancel empty event',cancelInvite:'Cancel invitation',finalize:'Finalize result review',timeout:'Refund after expired deadline',dispute:'Open dispute',privatePropose:'Propose private result',privateConfirm:'Confirm proposed result',privateDispute:'Dispute proposal',continue:'Continue settlement',
  boundary:'This view checks conditions and amounts. Submitting these actions is not connected in the web version yet. No funds are moved.'},
};
export function settlementHTML(data,language='ru',{resolutionEnabled=false}={}){
 const s=strings[language]||strings.ru,t=TOKENS[data.tokenId],a=data.actions,p=data.settlement;
 const winner=data.outcomes.find(o=>o.index===data.winner),proposed=data.outcomes.find(o=>o.index===a.privateWinner);
 const result=winner?`${s.result}: ${escape(winner.name)}`:data.status===6||data.status===5&&data.winner===0?s.refund:proposed?`${s.proposed}: ${escape(proposed.name)}`:'';
 const names=['resolve','finalize','dispute','privatePropose','privateConfirm','privateDispute'].filter(k=>a[k]).map(k=>s[k]);
 if(a.cancelMode)names.push(a.cancelMode===4?s.cancelInvite:s.cancel);
 if(a.timeoutMode)names.push(s.timeout);if(p.canContinue)names.push(s.continue);
 return `<article class="card"><h2>${escape(data.title)}</h2><p class="small muted">#${escape(data.eventId)}</p>${result?`<p>${result}</p>`:''}
  <p>${s.payout}</p><p class="personal-rating" translate="no"><img width="24" height="24" src="${t.icon}" alt=""> ${escape(formatUnits(data.claim.totalAmountNano,t.decimals))} ${t.name}</p>
  ${data.claim.positions.length?`<h3>${s.positions}</h3><ul>${data.claim.positions.map(row=>`<li>${s.position} #${escape(row.betId)}: <span translate="no">${escape(formatUnits(row.amountNano,t.decimals))} ${t.name}</span></li>`).join('')}</ul>`:`<p>${s.none}</p>`}
  <h3>${s.queue}</h3><p translate="no">${escape(p.nextIndex)} / ${escape(p.total)}</p><p>${s.paid}: ${escape(p.paidPositions)}</p>
  ${p.frozen?`<p>${s.frozen}</p>`:p.completed?`<p>${s.done}</p>`:''}
  <h3>${s.available}</h3>${names.length?`<ul>${names.map(name=>`<li>${name}</li>`).join('')}</ul>`:`<p>${s.noActions}</p>`}
  <p class="small muted">${s.checked}: ${escape(new Date(data.checkedAt*1000).toLocaleString(language==='en'?'en-GB':'ru-RU'))}</p></article>
  <p class="small muted">${resolutionEnabled?(language==='en'?'Results, disputes, finalization, deadline refunds, queue continuation and cancellation are connected. Personal position payouts are connected. Reading this view does not move funds.':'Результаты, споры, финализация, возвраты по сроку, продолжение расчёта и отмена подключены. Получение выплат по отдельным позициям подключено. Просмотр этого окна не перемещает средства.'):s.boundary}</p>`;
}
export function openMarketSettlement({service,actions,session,eventId,language='ru',onDone}){
 const s=strings[language]||strings.ru,access=session.actionSignal,controller=new AbortController(),identity=JSON.stringify(session.identity);
 if(!session.identity||access.aborted)throw new Error('SESSION_CHANGED');
 const dialog=document.createElement('dialog');dialog.className='wallet-dialog';let disposed=false,loading=false,failed=false,data=null;
 const check=()=>{controller.signal.throwIfAborted();if(JSON.stringify(session.identity)!==identity)throw new Error('SESSION_CHANGED');};
 function render(){
  if(disposed)return;
  dialog.innerHTML=`<div class="wallet-heading"><h2>${s.title}</h2><button type="button" id="settlement-close" aria-label="${s.close}">×</button></div>
   <button type="button" id="settlement-refresh" ${loading?'disabled':''}>${s.refresh}</button>
   ${loading?`<p role="status">${s.loading}</p>`:''}${failed?`<p role="alert" class="error">${s.error} ${data?s.saved:s.retry}</p>`:''}${data?settlementHTML(data,language,{resolutionEnabled:Boolean(actions)}):''}${actions&&data&&!failed&&!loading?data.claim.positions.map((p,i)=>`<button type="button" class="primary" data-position-claim="${i}">${language==='en'?'Claim payout':'Получить выплату'} #${escape(p.betId)} · ${escape(formatUnits(p.amountNano,TOKENS[data.tokenId].decimals))} ${TOKENS[data.tokenId].name}</button>`).join(''):''}${actions&&data?.settlement.canContinue&&!failed&&!loading?`<button type="button" class="primary" id="settlement-settle">${s.continue}</button>`:''}${actions&&data?.actions.finalize&&!failed&&!loading?`<button type="button" class="primary" id="settlement-finalize">${s.finalize}</button>`:''}${actions&&data?.actions.timeoutMode&&!failed&&!loading?`<button type="button" class="primary" id="settlement-timeout">${s.timeout}</button>`:''}${actions&&data?.actions.resolve&&!failed&&!loading?`<button type="button" class="primary" id="settlement-resolve">${language==='en'?'Announce result':'Объявить результат'}</button>`:''}${actions&&data?.actions.cancelMode&&!failed&&!loading?`<button type="button" class="primary" id="settlement-cancel">${data.actions.cancelMode===4?s.cancelInvite:s.cancel}</button>`:''}${actions&&data?.actions.privatePropose&&!failed&&!loading?`<button type="button" class="primary" id="settlement-private-propose">${s.privatePropose}</button>`:''}${actions&&data?.actions.dispute&&!failed&&!loading?`<button type="button" class="primary" id="settlement-dispute">${s.dispute}</button>`:''}${actions&&data?.actions.privateDispute&&!failed&&!loading?`<button type="button" class="primary" id="settlement-private-dispute">${s.privateDispute}</button>`:''}${actions&&data?.actions.privateConfirm&&!failed&&!loading?`<button type="button" class="primary" id="settlement-private-confirm">${s.privateConfirm}</button>`:''}`;
  dialog.querySelector('#settlement-close').onclick=()=>dialog.close();dialog.querySelector('#settlement-refresh').onclick=()=>void refresh();
  dialog.querySelectorAll('[data-position-claim]').forEach(button=>button.addEventListener('click',()=>{const positionId=data.claim.positions[Number(button.dataset.positionClaim)].betId;dialog.close();openMarketAction({service:actions,session,eventId,language,action:'claim',positionId,onDone});}));
  for(const method of ['settle','finalize','timeout','dispute','private-dispute'])dialog.querySelector('#settlement-'+method)?.addEventListener('click',()=>{dialog.close();openMarketAction({service:actions,session,eventId,language,action:method,onDone});});
  for(const method of ['propose','confirm'])dialog.querySelector('#settlement-private-'+method)?.addEventListener('click',()=>{dialog.close();openMarketAction({service:actions,session,eventId,language,action:'private-'+method,onDone});});
  dialog.querySelector('#settlement-cancel')?.addEventListener('click',()=>{dialog.close();openMarketAction({service:actions,session,eventId,language,action:'cancel',onDone});});
  dialog.querySelector('#settlement-resolve')?.addEventListener('click',()=>{dialog.close();openMarketAction({service:actions,session,eventId,language,action:'resolve',onDone});});
 }
 async function refresh(){
  if(disposed||loading)return;loading=true;failed=false;render();
  try{check();const result=await service.settlement(eventId,{signal:controller.signal});check();if(result.wallet!==session.identity.binding.address||result.eventId!==eventId)throw new Error('SESSION_CHANGED');data=result;}
  catch{if(!disposed&&!controller.signal.aborted)failed=true;}
  finally{if(!disposed){loading=false;render();}}
 }
 const visible=()=>{if(!document.hidden)void refresh();},timer=setInterval(visible,30000);
 function dispose(){if(disposed)return;disposed=true;controller.abort();clearInterval(timer);data=null;access.removeEventListener('abort',dispose);window.removeEventListener('pagehide',dispose);document.removeEventListener('visibilitychange',visible);dialog.remove();}
 dialog.onclose=dispose;access.addEventListener('abort',dispose,{once:true});window.addEventListener('pagehide',dispose);document.addEventListener('visibilitychange',visible);
 document.body.append(dialog);dialog.showModal();void refresh();
}
