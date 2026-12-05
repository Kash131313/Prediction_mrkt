import { escapeMarketText } from "./market-catalog.js";

export function createPersonalViewState() {
  return {bets:{query:"",status:"all"},events:{query:"",status:"all"},history:{query:"",status:"all"}};
}
export function personalText(locale) {
  return locale === "ru" ? {
    search:"Поиск по названию или #ID",reset:"Сбросить поиск и фильтр",shown:"Показано записей",outcome:"Исход",
    emptyBets:"В загруженной части нет ваших позиций.",emptyEvents:"В загруженной части нет созданных вами событий.",
    emptyHistory:"В загруженной части нет завершённых событий или проданных позиций с вашим участием.",
    noMatches:"В загруженной части нет совпадений.",moreHint:"Загрузите ещё записи или измените поиск и фильтр.",
    resetHint:"Измените поиск или сбросьте фильтр.",loading:"Загружаем…",retry:"Повторить",
    incomingLoading:"Загружаем приглашения…",incomingEmpty:"Нет входящих приглашений",invite:"Приглашение на пари",
    from:"От",theirStake:"Ставка создателя",on:"на",yourOutcome:"Ваш исход",equalStake:"Ваша ставка равна ставке создателя",
    accept:"Принять",decline:"Отклонить",acceptClosed:"Приём ставки закрыт или срок неизвестен",
    amount:"Объём позиции",pool:"Пул",publicPool:"Публичный",privatePool:"Частный",currentPrice:"Текущая цена",
    lastPrice:"Последняя цена предложения",owned:"У вас",listed:"На продаже",sold:"Продана",sell:"Продать",edit:"Изменить цену",
    remove:"Снять",open:"Открыть событие",noSalePositions:"У вас пока нет позиций для продажи.",noSales:"Проданных позиций пока нет.",
    acceptTitle:"Принять пари",stake:"Ваша ставка (равна ставке создателя)",stakeAmount:"Сумма ставки",available:"Доступно",
    password:"Пароль кошелька",confirmAccept:"Подтвердить принятие",cancel:"Отмена",
    statuses:{all:"Все",active:"В процессе",cooling:"Проверка результата",disputed:"Споры",frozen:"Приостановлены",finished:"Завершены",refund:"Возврат",sold:"Проданные"},
    statusLabels:{active:"В процессе",cooling:"Результат можно оспорить",disputed:"Идёт спор",frozen:"Приостановлено",finished:"Завершено",resolved:"Завершено",cancelled:"Отменено",refund:"Отменено, возврат"},
  } : {
    search:"Search by title or #ID",reset:"Reset search and filter",shown:"Records shown",outcome:"Outcome",
    emptyBets:"No owned positions in loaded events.",emptyEvents:"No events created by you in loaded records.",
    emptyHistory:"No completed events or sold positions with your participation in loaded records.",
    noMatches:"No matches in loaded records.",moreHint:"Load more records or change your search and filter.",
    resetHint:"Change your search or reset the filter.",loading:"Loading…",retry:"Retry",
    incomingLoading:"Loading invitations…",incomingEmpty:"No incoming invitations",invite:"Invitation to a private bet",
    from:"From",theirStake:"Creator's stake",on:"on",yourOutcome:"Your outcome",equalStake:"Your stake equals the creator's stake",
    accept:"Accept",decline:"Decline",acceptClosed:"Bets are closed or the deadline is unknown",
    amount:"Position amount",pool:"Pool",publicPool:"Public",privatePool:"Private",currentPrice:"Current price",
    lastPrice:"Last offer price",owned:"Owned",listed:"For sale",sold:"Sold",sell:"Sell",edit:"Edit price",
    remove:"Remove",open:"Open event",noSalePositions:"You have no positions available for sale.",noSales:"No sold positions yet.",
    acceptTitle:"Accept bet",stake:"Your stake (equals the creator's stake)",stakeAmount:"Stake amount",available:"Available",
    password:"Wallet password",confirmAccept:"Confirm acceptance",cancel:"Cancel",
    statuses:{all:"All",active:"In progress",cooling:"Result review",disputed:"Disputes",frozen:"Paused",finished:"Completed",refund:"Refund",sold:"Sold"},
    statusLabels:{active:"In progress",cooling:"Result can be disputed",disputed:"In dispute",frozen:"Paused",finished:"Completed",resolved:"Completed",cancelled:"Cancelled",refund:"Cancelled, refund"},
  };
}
export function personalStatusChoices(section) {
  return section === "history" ? ["all","finished","refund","sold"] : ["all","active","cooling","disputed","frozen","finished","refund"];
}
function personalStatusMatches(status,sold,filterStatus) {
  return filterStatus === "all" ? true : filterStatus === "sold" ? sold
    : filterStatus === "active" ? ["active","cooling"].includes(status)
    : filterStatus === "finished" ? ["finished","resolved","cancelled"].includes(status)
    : status === filterStatus;
}
export function personalRecordMatches({title,id,status,sold=false},filter) {
  const query=String(filter.query || "").trim().toLowerCase();
  const searchMatches=!query || String(title || "").toLowerCase().includes(query) || String(id)===query.replace(/^#/,"");
  return searchMatches && personalStatusMatches(status,sold,filter.status);
}

function personalCreator(event) {
  return event.creatorAddress || (typeof event.creator === "string" ? event.creator : null);
}
function personalEventRecord(event) {
  return {event,id:event.id,title:event.title,status:event.status,creator:personalCreator(event),sold:Boolean(event.sold)};
}
function personalEventUnchanged(record,event) {
  return record.event===event && Object.is(record.id,event.id) && Object.is(record.title,event.title)
    && Object.is(record.status,event.status) && Object.is(record.creator,personalCreator(event)) && record.sold===Boolean(event.sold);
}
function personalOwnedRecord([key,row]) {
  return {key,row,id:row?.eventId,title:row?.eventTitle,status:row?.eventStatus};
}
function personalOwnedUnchanged(record,[key,row]) {
  return record.key===key && record.row===row && Object.is(record.id,row?.eventId)
    && Object.is(record.title,row?.eventTitle) && Object.is(record.status,row?.eventStatus);
}
function preparedPersonalRow(row,{id,title,status},sold=false) {
  return {row,id:String(id),title:String(title || "").toLowerCase(),status,sold};
}

// Read-only preparation; it never grants ownership or permission to send a command.
// One data set and one query per section, rebuilt on wallet/data/membership changes.
export function createPersonalListSelector(toAddress) {
  let source=null,eventRecords=[],ownedRecords=[],soldRecords=[];
  let prepared={bets:[],events:[],history:[]},queries={};
  return (section,{events,owned,sold,wallet},filter) => {
    if (!["bets","events","history"].includes(section)) throw new Error("Unknown personal list");
    const list=Array.isArray(events)?events:[],ownedEntries=Object.entries(owned || {}),soldEntries=Object.entries(sold || {});
    const changed=!source || source.events!==events || source.owned!==owned || source.sold!==sold || source.wallet!==wallet
      || eventRecords.length!==list.length || ownedRecords.length!==ownedEntries.length || soldRecords.length!==soldEntries.length
      || eventRecords.some((record,i)=>!personalEventUnchanged(record,list[i]))
      || ownedRecords.some((record,i)=>!personalOwnedUnchanged(record,ownedEntries[i]))
      || soldRecords.some(([key,value],i)=>key!==soldEntries[i][0] || value!==soldEntries[i][1]);
    if (changed) {
      source={events,owned,sold,wallet};
      eventRecords=list.map(personalEventRecord);
      ownedRecords=ownedEntries.map(personalOwnedRecord);
      soldRecords=soldEntries;
      prepared={bets:ownedRecords.map(record=>preparedPersonalRow(record.row,record)),events:[],history:[]};
      for (const record of eventRecords) {
        const isCreator=Boolean(wallet && toAddress(record.creator)===wallet);
        const isSold=Boolean(sold?.[record.id]);
        const involved=isCreator || Boolean(owned?.[record.id]) || isSold;
        const inHistory=involved && (["finished","cancelled","refund","resolved"].includes(record.status) || isSold);
        if (!isCreator && !inHistory) continue;
        const row=preparedPersonalRow(record.event,record,isSold);
        if (isCreator) prepared.events.push({...row,sold:record.sold});
        if (inHistory) prepared.history.push(row);
      }
      queries={};
    }
    const query=String(filter.query || "").trim().toLowerCase(),previous=queries[section];
    if (!previous || previous.query!==query || !Object.is(previous.status,filter.status)) {
      const id=query.replace(/^#/,"");
      const rows=prepared[section].filter(record=>personalStatusMatches(record.status,record.sold,filter.status)
        && (!query || record.title.includes(query) || record.id===id)).map(record=>record.row);
      queries[section]={query,status:filter.status,rows};
    }
    return {rows:queries[section].rows.slice(),total:prepared[section].length};
  };
}
export function personalControls(section,filter,locale,open=false) {
  const text=personalText(locale),inputId={bets:"myBetsSearchInput",events:"myEventsSearchInput",history:"myHistSearchInput"}[section];
  const ru=locale==='ru',statusId=`profileStatus-${section}`;
  const options=personalStatusChoices(section).map(status=>`<option value="${status}" ${filter.status===status?'selected':''}>${text.statuses[status]}</option>`).join('');
  return `<details class="market-personal-controls profile-filter-menu" data-personal-filter="${section}" ${open?'open':''}>
    <summary>${ru?'Фильтры':'Filters'}<span>${text.statuses[filter.status]}${filter.query?' · '+(ru?'Поиск':'Search'):''}</span></summary>
    <div class="profile-filter-fields"><label for="${statusId}">${ru?'Статус':'Status'}</label>
    <select id="${statusId}" data-personal-status-select="${section}" data-personal-section="${section}">${options}</select>
    <label for="${inputId}">${text.search}</label><input type="search" id="${inputId}" data-personal-search="${section}" autocomplete="off" aria-label="${text.search}" placeholder="${text.search}" value="${escapeMarketText(filter.query)}" />
    ${filter.query || filter.status!=="all" ? `<button type="button" class="btn-secondary" data-personal-reset="${section}">${text.reset}</button>` : ""}
    </div></details>`;
}
export function personalEmpty(section,filter,hasMore,hasRecords,locale,checking=false) {
  const text=personalText(locale),filtered=Boolean(filter.query.trim() || filter.status!=="all");
  if(checking)return `<div class="market-list-state" role="status">${text.loading}</div>`;
  const title=hasRecords || filtered ? text.noMatches : text[{bets:"emptyBets",events:"emptyEvents",history:"emptyHistory"}[section]];
  return `<div class="market-list-state" role="status"><strong>${title}</strong>${hasMore || filtered ? `<p>${hasMore?text.moreHint:text.resetHint}</p>` : ""}</div>`;
}
