import { formatTokenAmount } from "./token-amount.js";

function id(value) { return Number.isSafeInteger(value) && value > 0; }
function validatePosition(item) {
  if (!item || !id(item.bet_id) || !id(item.event_id) || ![1,2,3].includes(item.bet_token)
      || !Number.isInteger(item.event_status_code) || item.event_status_code < 1 || item.event_status_code > 7
      || !Number.isSafeInteger(item.event_deadline) || item.event_deadline < 0
      || ![1,2].includes(item.outcome_index) || typeof item.event_title !== "string"
      || typeof item.outcome_label !== "string" || typeof item.event_creator !== "string"
      || typeof item.event_opponent !== "string" || typeof item.event_is_private !== "boolean") throw new Error("Invalid trading record");
  const decimals = item.bet_token === 3 ? 6 : 9;
  formatTokenAmount(item.amount_nano, decimals);
  if (BigInt(item.amount_nano) <= 0n) throw new Error("Empty trading position");
  return decimals;
}
export function validateSecondaryPositions(items) {
  if (!Array.isArray(items) || items.length > 10000) throw new Error("Invalid position history");
  const seen = new Set();
  for (const item of items) {
    const decimals = validatePosition(item);
    if (seen.has(item.bet_id) || typeof item.owner !== "string" || !item.owner || ![1,2].includes(item.pool_kind)
        || typeof item.listed !== "boolean" || typeof item.claimed !== "boolean") throw new Error("Invalid position history");
    formatTokenAmount(item.ask_price_nano, decimals);
    if (item.listed && (item.claimed || item.pool_kind !== 2 || BigInt(item.ask_price_nano) <= 0n)) throw new Error("Invalid listed position");
    seen.add(item.bet_id);
  }
  return [...items].sort((a,b) => b.bet_id-a.bet_id);
}

export function createPositionPageState() {
  return {cursor:null,total:null,scanned:0,moreLoading:false,moreError:null,stale:false,wallet:null};
}
export function mergePositionPage(page,previous,state,wallet,sold,canonicalize=value=>value) {
  const before=state.total===null ? null : state.cursor;
  if (!page || canonicalize(page.wallet)!==wallet || page.sold!==sold
      || !Number.isSafeInteger(page.history_total) || page.history_total<0 || page.history_total>4294967295
      || (state.total!==null && (page.history_total!==state.total || before===null || state.wallet!==wallet))
      || !Array.isArray(page.checked_ids)) throw new Error("Invalid position page");
  const end=before===null ? page.history_total : before,start=Math.max(0,end-20),checked=page.checked_ids;
  if (page.scanned!==page.history_total-start || page.next_before!==(start>0?start:null)
      || end>page.history_total || checked.length>Math.min(20,end) || (end>0 && checked.length===0)
      || new Set(checked).size!==checked.length || checked.some(value=>!id(value))) throw new Error("Invalid position cursor");
  const positions=validateSecondaryPositions(page.positions),seen=new Set(checked);
  for (const item of positions) {
    if (!seen.has(item.bet_id) || (canonicalize(item.owner)===wallet)===sold) throw new Error("Invalid position ownership");
  }
  // An ID may recur after repurchase. Replace its old row, or remove it when
  // this snapshot says it no longer belongs to the selected ownership view.
  const rows=new Map(previous.map(item=>[item.bet_id,item]));
  for(const value of checked)rows.delete(value);
  for(const item of positions)rows.set(item.bet_id,item);
  return {positions:[...rows.values()].sort((a,b)=>b.bet_id-a.bet_id),cursor:page.next_before,total:page.history_total,scanned:page.scanned,wallet};
}
export function positionPageFooter(state,count,section,locale) {
  const en=locale!=="ru";
  if (state.total===null || (!state.moreError && !state.stale && state.cursor===null)) return "";
  return `<div class="market-page-footer">
    ${state.moreError ? `<p role="alert">${state.stale ? (en ? "History changed. Refresh to continue." : "История изменилась. Обновите список для продолжения.") : (en ? "Could not load older records. Loaded positions are kept." : "Не удалось загрузить старые записи. Загруженные позиции сохранены.")}</p>` : ""}
    ${state.stale ? `<button class="btn-secondary" type="button" data-market-retry>${en?"Refresh":"Обновить"}</button>` : state.cursor!==null ? `<button class="market-load-more" type="button" data-position-more="${section}" ${state.moreLoading?"disabled":""}>${state.moreLoading?(en?"Loading…":"Загружаем…"):(en?"Load more":"Загрузить ещё")}</button>` : ""}
  </div>`;
}
export function mergeSecondaryPage(page, previous, offset, expectedRevision) {
  if (!page || !Array.isArray(page.listings) || !Number.isSafeInteger(page.total) || page.total < 0 || page.total > 10000
      || typeof page.index_revision !== "string" || !/^[a-f0-9]{64}$/.test(page.index_revision)
      || offset > page.total || page.listings.length !== Math.min(20,page.total-offset)) throw new Error("Invalid trading page");
  if (expectedRevision !== null && page.index_revision !== expectedRevision) throw new Error("SECONDARY_INDEX_CHANGED");
  const end = offset + page.listings.length;
  if (page.next_offset !== (end < page.total ? end : null) || (previous || []).length !== offset) throw new Error("Invalid trading cursor");
  const seen = new Set((previous || []).map(item=>item.bet_id));
  for (const item of page.listings) {
    const decimals = validatePosition(item);
    if (seen.has(item.bet_id) || item.active !== true || typeof item.seller !== "string" || !item.seller
        || !Number.isInteger(item.sale_percent) || item.sale_percent < 0 || item.sale_percent > 100
        || !Number.isSafeInteger(item.created_at) || item.created_at < 0) throw new Error("Invalid listing");
    formatTokenAmount(item.price_nano,decimals);formatTokenAmount(item.listing_fee_nano,decimals);
    if (BigInt(item.price_nano) <= 0n) throw new Error("Invalid listing price");
    seen.add(item.bet_id);
  }
  return {listings:[...(previous || []),...page.listings],total:page.total,cursor:page.next_offset,revision:page.index_revision};
}
export function secondaryFooter({loading,error,stale,cursor,count,total},locale) {
  const en = locale !== "ru";
  if (!error && !stale && cursor===null) return "";
  return `<div class="market-page-footer">
    ${error ? `<p role="alert">${stale ? (en ? "Offers changed. Refresh the list to continue." : "Предложения изменились. Обновите список для продолжения.") : (en ? "Could not load more offers. Loaded offers are kept." : "Не удалось загрузить ещё. Загруженные предложения сохранены.")}</p>` : ""}
    ${stale ? `<button class="btn-secondary" style="min-height:44px; margin:12px 16px;" type="button" data-market-retry>${en ? "Refresh" : "Обновить"}</button>` : cursor !== null ? `<button class="market-load-more" type="button" data-secondary-more ${loading ? "disabled" : ""}>${loading ? (en ? "Loading…" : "Загружаем…") : (en ? "Load more" : "Загрузить ещё")}</button>` : ""}
  </div>`;
}

export function createTradeHistoryState(){return {wallet:null,trades:[],before:null,until:null,loaded:false,loading:false,error:null,filter:'all',source:null};}
export function mergeTradeHistoryPage(page,state,wallet,canonicalize=value=>value){
  const validCursor=v=>typeof v==='string'&&v.length>0&&v.length<=512&&!/[\x00-\x1f\x7f]/.test(v);
  if(!page||canonicalize(page.wallet)!==wallet||!Array.isArray(page.trades)||page.trades.length>80
    ||!Number.isSafeInteger(page.until)||page.until<=0||state.loaded&&page.until!==state.until
    ||page.before!==null&&(!validCursor(page.before)||page.before===state.before||state.before!==null&&!page.before.startsWith('archive:')&&page.before>=state.before))throw Error('SECONDARY_HISTORY_READ');
  const seen=new Set(state.trades.map(t=>t.id));
  for(const row of page.trades){
    if(!row||!['buy','sell'].includes(row.side)||!['id','transaction_id'].every(k=>typeof row[k]==='string'&&/^[a-f0-9]{64}$/.test(row[k]))
      ||!['event_id','bet_id'].every(k=>Number.isSafeInteger(row[k])&&row[k]>0)||seen.has(row.id)
      ||!([1,2,3].includes(row.bet_token)||row.metadata_missing===true&&row.bet_token===0)||!Number.isSafeInteger(row.created_at)||row.created_at<0||row.created_at>=page.until
      ||typeof row.event_title!=='string'||typeof row.outcome_label!=='string'
      ||canonicalize(row.seller)===canonicalize(row.buyer)
      ||canonicalize(row[row.side==='buy'?'buyer':'seller'])!==wallet)throw Error('SECONDARY_HISTORY_READ');
    for(const k of ['price_nano','amount_nano']){if(k==='amount_nano'&&row.metadata_missing===true&&row[k]==='')continue;formatTokenAmount(row[k],row.bet_token===3?6:9);if(BigInt(row[k])<=0n)throw Error('SECONDARY_HISTORY_READ');}
    seen.add(row.id);
  }
  return {...state,wallet,until:page.until,before:page.before,loaded:true,error:null,source:page.source||'network',
    trades:[...state.trades,...page.trades].sort((a,b)=>b.created_at-a.created_at||b.id.localeCompare(a.id))};
}
export function tradeHistoryLabels(locale){return locale==='ru'?{
  connect:'Подключить архив',connectSummary:'Подтвердите доступ к сохранённой истории вашего кошелька.',event:'Событие',position:'Позиция',details:'Детали позиции пока недоступны.',currency:'Валюта сделки пока недоступна.',all:'Все',buy:'Покупки',sell:'Продажи',bought:'Куплено',sold:'Продано',amount:'Объём позиции',price:'Цена сделки',date:'Дата',status:'Подтверждена в блокчейне',
  coverage:'Показана доступная часть истории. Более ранние сделки могут отсутствовать.',empty:'В доступной части истории сделок нет.',emptyPart:'В загруженной части истории таких сделок нет.',loading:'Загружаем…',more:'Загрузить ещё',error:'Не удалось загрузить историю сделок. Повторите попытку.',retry:'Повторить',open:'Открыть событие'
}:{connect:'Connect archive',connectSummary:'Confirm access to your saved wallet history.',event:'Event',position:'Position',details:'Position details are not available yet.',currency:'Trade currency is not available yet.',all:'All',buy:'Purchases',sell:'Sales',bought:'Purchased',sold:'Sold',amount:'Position amount',price:'Trade price',date:'Date',status:'Confirmed on blockchain',coverage:'Only available history is shown. Older trades may be missing.',empty:'No trades in the available history.',emptyPart:'No matching trades in the loaded history.',loading:'Loading…',more:'Load more',error:'Could not load trade history. Try again.',retry:'Retry',open:'Open event'};}
function secondaryHistoryEscape(v){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
export function tradeHistoryCard(row,locale){
 const t=tradeHistoryLabels(locale),token=['','NACKL','SHELL','USDC'][row.bet_token],esc=secondaryHistoryEscape;
 return `<article class="incoming-bet-card secondary-history-card" data-trade-id="${esc(row.id)}">
 <div class="secondary-history-heading"><strong>${esc(row.event_title||t.event+' #'+row.event_id)}</strong><span>${row.side==='buy'?t.bought:t.sold}</span></div>
 <p>${esc(row.outcome_label||t.position)} · #${row.bet_id}</p>
 ${token?`<div class="secondary-history-money"><img class="wallet-token-logo" src="/tokens/${token.toLowerCase()}.${token==='USDC'?'svg':'png'}" alt=""><strong>${formatTokenAmount(row.price_nano,row.bet_token===3?6:9)} ${token}</strong><span>${t.price}</span></div>`:`<p>${t.currency}</p>`}
 ${row.amount_nano&&token?`<p>${t.amount}: ${formatTokenAmount(row.amount_nano,row.bet_token===3?6:9)} ${token}</p>`:`<p>${t.details}</p>`}
 <p>${t.date}: ${esc(new Date(row.created_at*1000).toLocaleString(locale==='ru'?'ru-RU':'en-GB'))}</p>
 <p class="secondary-history-status">${t.status}</p>
 <button class="btn-secondary" type="button" data-secondary-open="${row.event_id}">${t.open}</button></article>`;
}
