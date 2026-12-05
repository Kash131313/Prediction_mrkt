import {creationFormHTML,readCreationForm,creationReviewHTML,creationText} from './event-creation-ui.js';
import {batchDrafts} from './core/creation-batch.js';
import {TOKENS} from './core/market.js';
import {formatUnits} from './core/bytes.js';
import {openMarketAction} from './market-action-ui.js';

const escape=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function openCreationBatch({service,session,language,onDone}) {
  const en=language==='en',s=creationText[language]||creationText.ru,access=session.actionSignal,c=new AbortController();
  if(!session.identity||access.aborted)throw new Error('SESSION_CHANGED');
  const dialog=document.createElement('dialog');dialog.className='wallet-dialog transfer-dialog market-action-dialog';
  let draft,tokenIds=[1],review,state,selectedId,busy=false,disposed=false,revision=0,timer,checks=0;
  const text=(ru,enText)=>en?enText:ru;
  const button=(id,label,primary=false)=>`<button type="button" id="batch-${id}" class="${primary?'primary':''}">${escape(label)}</button>`;
  const node=id=>dialog.querySelector('#batch-'+id);
  function frame(title,body,bind){if(disposed)return;dialog.innerHTML=`<div class="wallet-heading"><h2>${escape(title)}</h2>${button('close','×')}</div>${body}<p id="batch-error" class="error" role="alert" hidden></p>`;node('close').setAttribute('aria-label',text('Закрыть','Close'));node('close').onclick=()=>dialog.close();bind?.();}
  const checkpoint=v=>{c.signal.throwIfAborted();if(disposed||v!==revision)throw new Error('SESSION_CHANGED');};
  function error(e){if(disposed||e.name==='AbortError'||e.message==='SESSION_CHANGED')return;const n=node('error');if(!n)return;n.hidden=false;
    const errors={CREATION_BATCH_FORM:text('Выберите от одной до трёх разных валют.','Select one to three distinct currencies.'),CREATION_BATCH_RESERVE:text('Не хватает сетевого резерва для всего пакета.','Insufficient network reserve for the whole batch.'),CREATION_ACTIVE_LIMIT:text('Недостаточно свободных мест для выбранного числа событий.','Not enough active event slots for the selected batch.'),MARKET_PENDING:text('Сначала проверьте предыдущую операцию или остановите оставшиеся события.','Check the previous operation or stop remaining events first.'),MARKET_BALANCE:text('Недостаточно средств в одной из выбранных валют.','Insufficient funds in one of the selected currencies.'),MARKET_REVIEW_CHANGED:text('Условия изменились. Проверьте пакет заново.','Conditions changed. Review the batch again.'),MARKET_REVIEW_EXPIRED:text('Подтверждение устарело. Проверьте пакет заново.','Review expired. Review the batch again.'),WALLET_DECRYPT_FAILED:text('Неверный пароль или повреждена локальная копия.','Incorrect password or damaged local copy.'),CREATION_SOURCE:text('Укажите полную ссылку http(s) без пробелов и пароля.','Use a full http(s) URL without spaces or credentials.'),CREATION_TEXT:text('Заполните тексты на английском в пределах допустимой длины.','Use English text within the permitted lengths.'),CREATION_TIME:text('Проверьте даты UTC и сроки события.','Check UTC dates and event duration.'),CREATION_FORM:text('Проверьте все поля и два разных исхода.','Check all fields and two different outcomes.')};
    n.textContent=errors[e.message]||text('Не удалось завершить проверку. Сохранённые отправки не повторяются.','Could not finish verification. Saved submissions are never resent.');}
  const hint=()=>`<p>${text('На каждую выбранную валюту будет создано отдельное событие. Залог и сбор оплачиваются отдельно; общего отката нет.','Each selected currency creates a separate event with its own deposit and fee. There is no combined rollback.')}</p>`;
  function form(){clearTimeout(timer);revision++;frame(s.title,hint()+creationFormHTML(language,draft,false,{tokenIds})+button('history',text('История пакетов','Batch history')),()=>{
    node('history').onclick=()=>void history();
    dialog.querySelector('#creation-form').onsubmit=event=>{event.preventDefault();if(busy)return;try{
      tokenIds=[...dialog.querySelectorAll('[data-creation-token]:checked')].map(n=>Number(n.dataset.creationToken));
      if(!tokenIds.length)throw new Error('CREATION_BATCH_FORM');draft=readCreationForm(dialog,false,tokenIds[0]);batchDrafts(draft,tokenIds);
    }catch(e){error(e);return;}const version=revision;busy=true;dialog.querySelectorAll('input,textarea,select,button:not(#batch-close)').forEach(n=>n.disabled=true);
      void service.prepareBatch(draft,tokenIds,{signal:c.signal}).then(q=>{checkpoint(version);review=q;reviewFrame();}).catch(error).finally(()=>{busy=false;if(!disposed)dialog.querySelectorAll('input,textarea,select,button').forEach(n=>n.disabled=false);});};
  });}
  function reviewFrame(){frame(s.title,hint()+`<p>${text('Событий','Events')}: <strong>${review.quotes.length}</strong></p>${review.quotes.map(q=>`<section class="card">${creationReviewHTML(language,q)}</section>`).join('')}
    <p>${text('Сетевой резерв на весь пакет','Network reserve for the batch')}: <strong>${formatUnits(review.reserveNano)} VMSHELL</strong></p>
    <div class="wallet-actions">${button('confirm',text('Создать выбранные события','Create selected events'),true)}${button('edit',s.edit)}</div>`,()=>{node('confirm').onclick=passwordFrame;node('edit').onclick=form;});}
  function passwordFrame(){frame(s.title,`<form id="batch-password-form" autocomplete="off"><label for="batch-password">${text('Пароль кошелька','Wallet password')}</label><input id="batch-password" type="password" maxlength="1000" autocomplete="off" required><div class="wallet-actions"><button type="submit" class="primary">${text('Подтвердить','Confirm')}</button>${button('cancel',text('Отмена','Cancel'))}</div></form>`,()=>{
    node('cancel').onclick=reviewFrame;node('password').focus();
    node('password-form').onsubmit=event=>{event.preventDefault();if(busy)return;busy=true;const version=revision;let password=node('password').value;node('password').value='';dialog.querySelectorAll('input,button:not(#batch-close)').forEach(n=>n.disabled=true);
      void service.submitBatch(review,password,{signal:c.signal,onAuthorized:()=>{checkpoint(version);password='';frame(s.title,`<p role="status">${text('Проверяем весь пакет…','Checking the whole batch…')}</p>`);},onProgress:next=>{checkpoint(version);state=next;selectedId=next.batch?.id||selectedId||next.creationBatches?.[0]?.id;summary();}}).then(result=>{checkpoint(version);state=result;selectedId=result.batch.id;busy=false;summary();}).catch(e=>{if(!disposed){busy=false;if(state)summary();else frame(s.title,button('back',text('Вернуться к проверке','Back to review')),()=>node('back').onclick=reviewFrame);error(e);}}).finally(()=>{password='';if(!disposed){busy=false;dialog.querySelectorAll('input,button').forEach(n=>n.disabled=false);schedule();}});
    };
  });}
  function plan(){return state?.creationBatches?.find(p=>p.id===selectedId)||state?.creationBatches?.[0];}
  function summary(){const p=plan();if(!p){if(!busy)form();return;}
    const rows=p.items.map(item=>({item,record:state.records.find(r=>r.entry.message_id===item.messageId)}));
    const pending=rows.filter(r=>r.record?.entry.outcome==='pending');
    frame(text('Результаты создания','Creation results'),`<p>${p.status==='active'?text('Пакет выполняется. Уже созданные события не откатываются.','Batch in progress. Created events cannot be rolled back.'):p.status==='completed'?text('Все выбранные валюты обработаны. Результат указан отдельно для каждой.','All selected currencies were processed. Each result is shown separately.'):text('Отправка пакета остановлена. Неотправленные события не оплачены.','Batch stopped. Unsent events were not charged.')}</p>
      ${p.reason==='changed'?`<p class="error">${text('Условия изменились до следующей отправки.','Conditions changed before the next submission.')}</p>`:''}
      ${rows.map(({item,record})=>{const e=record?.entry,t=TOKENS[item.tokenId],label=!e?text('Не отправлено','Not sent'):e.outcome==='created'?text('Создано','Created'):e.outcome==='pending'?text('Проверяем результат','Checking result'):e.outcome==='refunded'?text('Средства возвращены','Funds refunded'):text('Не выполнено','Not executed');return `<section class="card"><p class="token"><img src="${t.icon}" alt="">${t.name}</p><strong>${label}</strong>${e?.creation.created_event_id?`<p>${text('Событие','Event')}: #${e.creation.created_event_id}</p>`:''}</section>`;}).join('')}
      <div class="wallet-actions">${pending.length?button('check',text('Проверить состояние','Check state')):''}${p.status==='active'?button('stop',text('Остановить оставшиеся','Stop remaining events')):''}${!busy&&!state.blocked&&draft&&rows.some(r=>r.record?.entry.outcome!=='created')?button('retry',text('Проверить оставшиеся валюты','Review remaining currencies')):''}${!busy&&!state.blocked?button('new',text('Новое событие','New event')):''}${button('history',text('История пакетов','Batch history'))}</div>`,()=>{
      if(node('check')){node('check').disabled=busy;node('check').onclick=()=>void refresh(true);}
      if(node('stop'))node('stop').onclick=()=>{void service.cancelCreationBatch(p.id).then(()=>refresh()).catch(error);};
      if(node('retry'))node('retry').onclick=()=>{tokenIds=rows.filter(r=>r.record?.entry.outcome!=='created').map(r=>r.item.tokenId);form();};
      if(node('new'))node('new').onclick=()=>{draft=undefined;tokenIds=[1];form();};node('history').onclick=()=>void history();
    });schedule();
  }
  function schedule(){clearTimeout(timer);if(disposed||busy||checks>=12||!plan()?.items.some(item=>state.records.some(r=>r.entry.message_id===item.messageId&&r.entry.outcome==='pending')))return;timer=setTimeout(()=>{if(document.hidden){schedule();return;}checks++;void refresh(true);},5000);}
  async function refresh(recheck=false){const version=revision;try{
    if(recheck){for(const item of plan()?.items||[]){if(state.records.some(r=>r.entry.message_id===item.messageId&&r.entry.outcome==='pending'))await service.recheck(item.messageId,{signal:c.signal});checkpoint(version);}}
    state=await service.state();checkpoint(version);summary();
  }catch(e){error(e);schedule();}}
  async function history(){clearTimeout(timer);const version=++revision;frame(text('История пакетов','Batch history'),`<p role="status">${text('Загружаем…','Loading…')}</p>`);try{
    const next=await service.state();checkpoint(version);state=next;
    frame(text('История пакетов','Batch history'),`${(state.creationBatches||[]).map(p=>`<button type="button" class="transfer-history-row" data-batch-id="${p.id}"><strong>${p.items.map(i=>TOKENS[i.tokenId].name).join(' / ')}</strong><span>${escape(new Date(p.createdAt*1000).toLocaleString(language))}</span></button>`).join('')||`<p>${text('Пакетов пока нет.','No batches yet.')}</p>`}<div class="wallet-actions">${button('operations',text('Операции маркета','Market operations'))}${!busy&&!state.blocked?button('new',text('Создать событие','Create event')):''}</div>`,()=>{
      dialog.querySelectorAll('[data-batch-id]').forEach(n=>n.onclick=()=>{selectedId=n.dataset.batchId;checks=0;summary();});
      node('operations').onclick=()=>openMarketAction({service,session,language,mode:'history',onDone:()=>{if(!disposed)void history();}});
      if(node('new'))node('new').onclick=form;
    });
  }catch(e){error(e);}}
  function dispose(){if(disposed)return;disposed=true;revision++;clearTimeout(timer);c.abort();dialog.replaceChildren();dialog.remove();access.removeEventListener('abort',dispose);window.removeEventListener('pagehide',dispose);onDone?.();}
  dialog.onclose=dispose;access.addEventListener('abort',dispose,{once:true});window.addEventListener('pagehide',dispose);
  document.body.append(dialog);dialog.showModal();frame(s.title,`<p role="status">${text('Проверяем сохранённые операции…','Checking saved operations…')}</p>`);
  void service.state().then(next=>{if(disposed)return;state=next;if(next.batch){selectedId=next.batch.id;summary();}else if(next.blocked)void history();else form();}).catch(error);
}
