import { formatTokenAmount } from "./token-amount.js";

// Validate the whole page before committing data or advancing its cursor.
export function mergeMarketPage(page, previous, before, mapEvent) {
  if (!page || !Array.isArray(page.events) || typeof page.has_more !== "boolean"
      || page.events.length > 50) throw new Error("Invalid event page");
  const next = page.next_before;
  if (page.has_more ? !Number.isSafeInteger(next) || next <= 1 || (before !== null && next >= before) : next !== null) {
    throw new Error("Invalid page cursor");
  }
  let last = before ?? Infinity;
  const seen = new Set((previous || []).map(event => event.id));
  const added = page.events.map(raw => {
    if (!Number.isSafeInteger(raw.id) || raw.id <= 0 || raw.id >= last || seen.has(raw.id)
        || (page.has_more && raw.id < next)) throw new Error("Invalid event order");
    last = raw.id;seen.add(raw.id);
    return mapEvent(raw);
  });
  return {events:[...(previous || []), ...added], added, cursor:next, hasMore:page.has_more};
}

export function personalPageCaches(events, positions) {
  if (!Array.isArray(positions)) throw new Error("Missing personal positions");
  const byEvent = new Map(events.map(event => [event.id,event]));
  const seen = new Set(), totals = new Map(), mine = {}, sold = {};
  for (const position of positions) {
    const event = byEvent.get(position.event_id);
    if (!event || !Number.isSafeInteger(position.bet_id) || position.bet_id <= 0 || seen.has(position.bet_id)
        || typeof position.owned !== "boolean" || !Number.isInteger(position.outcome_index)
        || position.outcome_index < 1 || position.outcome_index > event.outcomes.length) throw new Error("Invalid personal position");
    seen.add(position.bet_id);
    const decimals = event.bet_token === 3 ? 6 : 9;
    formatTokenAmount(position.amount_nano,decimals);
    const amount = BigInt(position.amount_nano);
    if (amount <= 0n) throw new Error("Empty personal position");
    if (!position.owned) { sold[event.id] = {positions:true}; continue; }
    const key = `${event.id}:${position.outcome_index}`;
    totals.set(key,(totals.get(key) || 0n)+amount);
    mine[event.id] ||= {eventTitle:event.title,eventStatus:event.status,eventId:event.id,betToken:event.bet_token,positions:[]};
  }
  for (const [key,amount] of totals) {
    const [id,outcome] = key.split(':').map(Number), event = byEvent.get(id);
    mine[id].positions.push({outcomeIndex:outcome,amount:formatTokenAmount(amount.toString(),event.bet_token===3?6:9),outcomeLabel:event.outcomes[outcome-1]});
  }
  return {mine,sold};
}

function personalHistoryLimitText(error,locale) {
  const en=locale!=="ru" && locale!=="ru-RU";
  if (String(error)==="Personal history requires the batched PM5 read update (legacy limit 10000 records)") {
    return en ? "Your position history exceeds 10,000 records. Reading it requires the market contract update. Retrying cannot remove this limit."
      : "В истории позиций больше 10 000 записей. Для её чтения нужно обновление контракта маркета. Повторная попытка не снимает этот предел.";
  }
  if (String(error)==="Personal index exceeds the current view limit (100000 records)") {
    return en ? "A personal history index exceeds the current 100,000-record read limit. No partial history is shown."
      : "Один из личных списков превышает текущий предел чтения 100 000 записей. Неполная история не показывается.";
  }
  return null;
}

export function personalHistoryErrorText(error,locale) {
  const en=locale!=="ru" && locale!=="ru-RU";
  return personalHistoryLimitText(error,locale) || (en ? "Could not load your events and positions. Try again."
    : "Не удалось загрузить ваши события и позиции. Повторите попытку.");
}

export function marketPageFooter({loading,error,hasMore,count,complete=true,filtered=false},kind,locale) {
  const en=locale!=="ru" && locale!=="ru-RU";
  const note=en ? `Loaded events: ${count}. Search and filters apply to loaded events.` : `Загружено событий: ${count}. Поиск и фильтры работают по загруженной части.`;
  const errorText=(kind==="personal" && personalHistoryLimitText(error,locale))
    || (en ? "Could not load the next page. Your loaded events are kept." : "Не удалось загрузить следующую страницу. Уже загруженные события сохранены.");
  const more=en ? "Load more" : "Загрузить ещё";
  // Пояснение о частичной загрузке нужно, только пока загружены не все записи.
  return `<div class="market-page-footer">${hasMore?`<p class="market-catalog-scope">${note}</p>`:""}
    ${error ? `<p role="alert">${errorText}</p>${!hasMore?`<button type="button" class="btn-secondary" data-market-retry>${en?"Retry":"Повторить"}</button>`:""}` : ""}
    ${hasMore ? `<button type="button" class="market-load-more" data-market-more="${kind}" ${loading ? "disabled" : ""}>${loading ? (en ? "Loading…" : "Загружаем…") : more}</button>` : loading?`<p class="market-catalog-scope" role="status">${en?"Checking more records…":"Проверяем остальные записи…"}</p>`:""}
  </div>`;
}

// At most one background page at a time. Screen ownership and the current
// filter are rechecked after every read; errors stop probing until a retry.
export function createMarketPageProbe({active,needed,read}) {
  let busy=false,scheduled=false;
  function schedule() {
    if (scheduled || busy || !active()) return;
    scheduled=true;
    queueMicrotask(async()=>{
      scheduled=false;
      if (busy || !active() || !needed()) return;
      busy=true;
      let failed=false;
      try {await read();} catch {failed=true; /* The owning loader preserves rows/error. */ }
      finally {busy=false;if(!failed && active() && needed())schedule();}
    });
  }
  return {schedule};
}
