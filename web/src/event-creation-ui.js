import { CATEGORIES } from './core/event-creation.js';
import { TOKENS } from './core/market.js';
import { formatUnits, parseUnits } from './core/bytes.js';
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const creationText={
  ru:{title:'Создание события',created:'Событие создано',confirm:'Создать событие',edit:'Изменить событие',next:'Проверить условия',name:'Название',category:'Категория',outcome1:'Исход 1',outcome2:'Исход 2',source:'Ссылка источника',conditions:'Правило определения результата',betting:'Приём ставок до (UTC)',deadline:'Срок события (UTC)',fee:'Получать комиссию создателя',token:'Валюта события',deposit:'Залог',charge:'Сбор создания',total:'Всего к отправке',platform:'Комиссия платформы при расчёте',creator:'Комиссия создателя при расчёте',limits:'Лимиты ставок',unlimited:'без верхнего лимита',depositHint:'Залог возвращается при корректном завершении события; при нарушении правил он может быть удержан. Сбор создания списывается при успешном создании.',hint:'Название, исходы и правило заполните на английском. Все даты в этой форме — UTC.',ack:'Подтверждаю, что приём ставок закрывается до появления решающей информации, а правило и источник позволяют однозначно определить результат.',balance:'Ваш баланс'},
  en:{title:'Create public event',created:'Event created',confirm:'Create event',edit:'Edit event',next:'Review conditions',name:'Title',category:'Category',outcome1:'Outcome 1',outcome2:'Outcome 2',source:'Result source URL',conditions:'Resolution rule',betting:'Betting closes (UTC)',deadline:'Event deadline (UTC)',fee:'Receive creator commission',token:'Event currency',deposit:'Deposit',charge:'Creation fee',total:'Total to send',platform:'Platform fee on settlement',creator:'Creator fee on settlement',limits:'Stake limits',unlimited:'no upper limit',depositHint:'The deposit is returned when the event is completed correctly; a rule violation may forfeit it. The creation fee is charged on successful creation.',hint:'Use English for the title, outcomes and resolution rule. All dates in this form are UTC.',ack:'I confirm that betting closes before decisive information becomes available and that the rule and source determine an unambiguous result.',balance:'Your balance'},
};
export const privateCreationText={
  ru:{title:'Создание частного пари',created:'Приглашение создано',confirm:'Создать приглашение',edit:'Изменить пари',opponent:'Имя или адрес соперника',address:'Адрес соперника',side:'Ваш исход',stake:'Ваша ставка',publication:'Залог каждой стороны при публикации',hint:'Сейчас оплачиваются ставка и сбор создания. Соперник принимает пари такой же ставкой. Залог за публикацию сейчас не оплачивается.',changed:'После подписи стоимость в контракте изменилась. Приглашение создано с указанной ниже фактической ставкой. Проверьте его условия.',actualFee:'Фактический сбор',actual:'Фактическая ставка',expected:'Ставка при подтверждении'},
  en:{title:'Create private bet',created:'Invitation created',confirm:'Create invitation',edit:'Edit private bet',opponent:'Opponent name or address',address:'Opponent address',side:'Your outcome',stake:'Your stake',publication:'Each participant’s publication collateral',hint:'Your stake and the creation fee are paid now. The opponent accepts with an equal stake. Publication collateral is not paid now.',changed:'Contract costs changed after signing. The invitation was created with the actual stake shown below. Check its terms.',actualFee:'Actual creation fee',actual:'Actual stake',expected:'Reviewed stake'},
};
const categories={ru:['Спорт','Крипто','Политика','Финансы','Экономика / Мир','Кино и ТВ','Киберспорт','Технологии','Наука','Знаменитости','Погода','Другое'],en:['Sports','Crypto','Politics','Finance','Economy / World','Film & TV','Esports','Technology','Science','Celebrities','Weather','Other']};
const category=(id,language)=>(categories[language]||categories.ru)[CATEGORIES.indexOf(id)];
const date=n=>new Date(n*1000).toISOString().slice(0,16);
export function creationFormHTML(language,draft,privateMode=false,{tokenIds}={}){
  const s=creationText[language]||creationText.ru,p=privateCreationText[language]||privateCreationText.ru, now=Math.floor(Date.now()/1000);
  const d=draft||{title:'',outcomes:['Yes','No'],category:'sports',source:'',conditions:'',tokenId:1,wantsFee:false,bettingDeadline:now+3600,deadline:now+7200};
  const field=(id,label,value,type='text',max=300)=>`<label for="creation-${id}">${label}</label><input id="creation-${id}" type="${type}" maxlength="${max}" value="${esc(value)}" required>`;
  return `<p class="small muted">${s.hint}</p>${privateMode?`<p>${p.hint}</p>`:''}<form id="creation-form">
    ${privateMode?field('opponent',p.opponent,d.privateBet?.opponent||'','text',132):''}${field('title',s.name,d.title,'text',300)}${privateMode?'':`<label for="creation-category">${s.category}</label><select id="creation-category">${CATEGORIES.map(c=>`<option value="${c}" ${c===d.category?'selected':''}>${esc(category(c,language))}</option>`).join('')}</select>`}
    ${field('outcome1',s.outcome1,d.outcomes[0],'text',200)}${field('outcome2',s.outcome2,d.outcomes[1],'text',200)}
    ${field('source',s.source,d.source,'url',512)}<label for="creation-conditions">${s.conditions}</label><textarea id="creation-conditions" maxlength="400" rows="3" required>${esc(d.conditions)}</textarea>
    ${field('betting',s.betting,date(d.bettingDeadline),'datetime-local')}${field('deadline',s.deadline,date(d.deadline),'datetime-local')}
    ${tokenIds&&!privateMode?`<fieldset><legend>${language==='en'?'Event currencies':'Валюты событий'}</legend>${Object.entries(TOKENS).map(([id,t])=>`<label class="checkbox"><input type="checkbox" data-creation-token="${id}" ${tokenIds.includes(Number(id))?'checked':''}><span class="token"><img src="${t.icon}" alt="">${t.name}</span></label>`).join('')}</fieldset>`:`<label for="creation-token">${s.token}</label><select id="creation-token">${Object.entries(TOKENS).map(([id,t])=>`<option value="${id}" ${Number(id)===d.tokenId?'selected':''}>${t.name}</option>`).join('')}</select>`}
    ${privateMode?`<label for="creation-side">${p.side}</label><select id="creation-side"><option value="1" ${d.privateBet?.creatorOutcome!==2?'selected':''}>${s.outcome1}</option><option value="2" ${d.privateBet?.creatorOutcome===2?'selected':''}>${s.outcome2}</option></select>${field('stake',p.stake,d.privateBet?formatUnits(d.privateBet.stakeNano,TOKENS[d.tokenId].decimals):'','text',100)}`:`<label class="checkbox"><input id="creation-fee" type="checkbox" ${d.wantsFee?'checked':''}>${s.fee}</label>`}
    <label class="checkbox"><input id="creation-ack" type="checkbox" required>${s.ack}</label><button class="primary" type="submit">${s.next}</button></form>`;
}
export function readCreationForm(dialog,privateMode=false,tokenOverride){
  const value=id=>dialog.querySelector('#creation-'+id).value.trim();
  const time=id=>{const raw=value(id);if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw))throw new Error('CREATION_TIME');const ms=Date.parse(raw+':00Z');if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,16)!==raw)throw new Error('CREATION_TIME');return ms/1000;};
  if(!dialog.querySelector('#creation-ack').checked)throw new Error('CREATION_FORM');
  const tokenId=Number(tokenOverride??value('token'));
  const draft={title:value('title'),outcomes:[value('outcome1'),value('outcome2')],category:privateMode?'private':value('category'),source:value('source'),conditions:value('conditions'),tokenId,wantsFee:privateMode?false:dialog.querySelector('#creation-fee').checked,bettingDeadline:time('betting'),deadline:time('deadline')};
  if(privateMode)draft.privateBet={opponent:value('opponent'),creatorOutcome:Number(value('side')),stakeNano:parseUnits(value('stake').replace(',','.'),TOKENS[tokenId].decimals)};
  return draft;
}
export function creationReviewHTML(language,quote){
  const s=creationText[language]||creationText.ru,p=privateCreationText[language]||privateCreationText.ru,d=quote.draft,t=TOKENS[quote.tokenId],amount=n=>`${formatUnits(n,t.decimals)} ${t.name}`;
  const row=(label,value)=>`<dt>${label}</dt><dd class="original">${esc(value)}</dd>`;
  return `<h3 class="original">${esc(d.title)}</h3><p class="token"><img src="${t.icon}" alt="">${t.name}</p><dl>
    ${row(s.outcome1,d.outcomes[0])}${row(s.outcome2,d.outcomes[1])}${d.privateBet?row(p.opponent,quote.opponentRef)+row(p.address,d.privateBet.opponent)+row(p.side,d.outcomes[d.privateBet.creatorOutcome-1]):row(s.category,category(d.category,language))}
    ${row(s.betting,new Date(d.bettingDeadline*1000).toISOString())}${row(s.deadline,new Date(d.deadline*1000).toISOString())}
    ${d.privateBet?row(p.stake,amount(d.privateBet.stakeNano)):row(s.deposit,amount(quote.depositNano))}${row(s.charge,amount(quote.feeNano))}${row(s.total,amount(quote.amountNano))}${row(s.balance,amount(quote.balanceNano))}
    ${row(s.platform,quote.platformPercent+'%')}${row(s.creator,quote.creatorPercent+'%')}
    ${row(s.limits,amount(quote.minNano)+' — '+(quote.maxNano==='0'?s.unlimited:amount(quote.maxNano)))}</dl>${d.privateBet?`<p>${p.hint}</p><p class="original">${p.publication}: ${amount(quote.publicationHalfNano)}</p>`:`<p class="small muted">${s.depositHint}</p>`}
    <details><summary>${s.conditions}</summary><p class="original">${esc(d.conditions)}</p><p>${s.source}</p><p class="original">${esc(d.source)}</p></details>`;
}
