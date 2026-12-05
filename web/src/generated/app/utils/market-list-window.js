// Limit generated cards, independently of how many records were loaded.
export const MARKET_WINDOW_SIZE = 40;
const MARKET_LIST_KEYS = ["catalog","my-bets","my-events","my-history","my-incoming","trade-listings","trade-positions","trade-history"];
export function createMarketListViews() {
  return Object.fromEntries(MARKET_LIST_KEYS.map(key=>[key,{offset:0,total:0,filter:""}]));
}

// Raw cursors scan events, not matches. Keep one matching row beyond the
// revealed page as evidence that the user's next page actually exists.
export function marketResultPage(rows,key,views,filter) {
  const state=views[key];
  if (!state || !Array.isArray(rows)) throw new Error("Invalid result page");
  if (state.resultFilter!==filter) {state.resultFilter=filter;state.offset=0;}
  return {rows,hasMore:rows.length>state.offset+MARKET_WINDOW_SIZE};
}
export function revealMarketResults(rows,key,views,filter) {
  if (!marketResultPage(rows,key,views,filter).hasMore) return false;
  views[key].offset+=MARKET_WINDOW_SIZE;
  return true;
}
export function resetWalletListViews(views) {
  for (const key of MARKET_LIST_KEYS.filter(key=>key.startsWith("my-") || ["trade-positions","trade-history"].includes(key))) {
    views[key]={offset:0,total:0,filter:""};
  }
}
export function moveMarketListView(views,key,direction,expectedOffset) {
  if (!MARKET_LIST_KEYS.includes(key) || !["prev","next"].includes(direction)) return false;
  const state=views[key],offset=Number(expectedOffset);
  if (!Number.isSafeInteger(offset) || state.offset!==offset || state.total===0) return false;
  const next=offset+(direction==="next"?MARKET_WINDOW_SIZE:-MARKET_WINDOW_SIZE);
  if (next<0 || next>=state.total) return false;
  state.offset=next;return true;
}
export function renderMarketListWindow(rows,key,views,locale,renderRow,filter="") {
  if (!MARKET_LIST_KEYS.includes(key)) throw new Error("Unknown market list");
  const state=views[key];
  if (state.filter!==filter) {state.filter=filter;state.offset=0;}
  state.total=rows.length;
  state.offset=Math.min(state.offset,Math.max(0,Math.ceil(rows.length/MARKET_WINDOW_SIZE)-1)*MARKET_WINDOW_SIZE);
  if (!rows.length) return "";
  const end=Math.min(rows.length,state.offset+MARKET_WINDOW_SIZE),ru=locale==="ru";
  // Счётчик нужен только когда записей больше одной страницы.
  const summary=rows.length<=MARKET_WINDOW_SIZE?"":ru?`${state.offset+1}–${end} из ${rows.length}`:`${state.offset+1}–${end} of ${rows.length}`;
  const button=(direction,label,disabled)=>`<button type="button" class="btn-secondary" data-list-view="${key}" data-list-direction="${direction}" data-list-offset="${state.offset}" ${disabled?"disabled":""}>${label}</button>`;
  return `<div class="market-list-range" id="range-${key}" tabindex="-1" role="status">${summary}</div>`
    +rows.slice(state.offset,end).map(renderRow).join("")
    +(rows.length>MARKET_WINDOW_SIZE?`<nav class="market-list-controls" aria-label="${ru?"Просмотр загруженных записей":"Browse loaded records"}">${button("prev",ru?"Предыдущие":"Previous",state.offset===0)}${button("next",ru?"Следующие":"Next",end===rows.length)}</nav>`:"");
}
