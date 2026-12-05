import { publicEventStage } from "./market-stage.js";

export function escapeMarketText(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function catalogTime(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff;
}

export function marketCardPhase(event, now) {
  const raw = event?._raw;
  if (raw?.is_private === false) {
    const stage = publicEventStage(event, now);
    return stage?.status === "refund" ? "refund" : stage?.phase || "unknown";
  }
  if (raw?.is_private !== true || !Number.isSafeInteger(now) || now < 0) return "unknown";
  if (raw.status_code === 6 && event.cancelled === true) return "refund";
  if (raw.status_code === 5 && event.resolved === true && !event.cancelled) {
    return event.status === "refund" ? "refund" : "finished";
  }
  if (raw.status_code === 7 && event.status === "frozen") return "frozen";
  if (raw.status_code === 4 && event.status === "disputed") return "disputed";
  if (raw.status_code === 3 && event.status === "cooling" && catalogTime(raw.cooling_end)) {
    return now < raw.cooling_end ? "cooling" : "finalize";
  }
  // Private result requires agreement by both parties; do not apply the public resolve timeout.
  if (raw.status_code === 2) return "agreement";
  if (raw.status_code !== 1 || event.status !== "active" || event.cancelled || event.resolved
      || event.disputed || !catalogTime(raw.deadline)) return "unknown";
  if (now >= raw.deadline) return "result";
  if (raw.is_published !== true) return "agreement";
  if (!catalogTime(raw.betting_deadline) || raw.betting_deadline > raw.deadline) return "unknown";
  return now >= raw.betting_deadline ? "betting-closed" : "betting";
}

// Адрес создателя события в любом из форматов карточки.
export function marketEventCreator(event) {
  const creator = event?.creator;
  return event?.creatorAddress || (creator && typeof creator === "object" ? creator.address : creator) || "";
}

export function marketCatalogEvents(events, filters, now) {
  const { status = "all", category = "all", token = "all", special = "", sort = "newest", search = "",
    likesOf = () => 0, isFavorite = () => false } = filters;
  const query = search.trim().toLowerCase();
  let result = (Array.isArray(events) ? events : []).filter(event => {
    const raw = event._raw;
    if ((raw?.is_private === true || event.category === "private") && raw?.is_published !== true) return false;
    if (category !== "all" && event.category !== category) return false;
    if (token !== "all" && String(event.bet_token) !== token) return false;
    const phase = marketCardPhase(event, now);
    if (status === "betting" && phase !== "betting") return false;
    if (status === "active" && !["betting", "betting-closed", "result", "timeout", "agreement", "cooling", "finalize"].includes(phase)) return false;
    if (status === "disputed" && phase !== "disputed") return false;
    if (status === "frozen" && phase !== "frozen") return false;
    if (status === "finished" && phase !== "finished") return false;
    if (status === "refund" && phase !== "refund") return false;
    if (special === "new" && !(catalogTime(raw?.created_at) && raw.created_at <= now && raw.created_at >= now - 7 * 86400)) return false;
    // «Топ»: события, которые понравились людям; «Избранные»: события избранных создателей.
    if (special === "liked" && !(likesOf(event.id) > 0)) return false;
    if (special === "favorites" && !isFavorite(marketEventCreator(event))) return false;
    if (special === "deadline" && !(phase === "betting" && catalogTime(raw?.betting_deadline)
        && raw.betting_deadline > now && raw.betting_deadline <= now + 6 * 3600)) return false;
    return !query || String(event.title ?? "").toLowerCase().includes(query) || String(event.id) === query.replace(/^#/, "");
  });
  const count = event => Number.isFinite(event.participants) && event.participants >= 0 ? event.participants : 0;
  const deadline = event => catalogTime(event._raw?.betting_deadline) ? event._raw.betting_deadline : Infinity;
  // «Пул» (22.11.2026): сначала NACKL, потом SHELL, потом USDC; внутри валюты — от большего пула к меньшему.
  const tokenRank = event => { const token = Number(event.bet_token ?? event._raw?.bet_token); return [1, 2, 3].includes(token) ? token : 9; };
  // Внутри одной валюты сравниваем точное число из контракта (нано), иначе — число из строки пула.
  const poolOf = event => {
    const nano = event._raw?.total_pool;
    const value = typeof nano === "string" && /^\d+$/.test(nano) ? Number(nano) : parseFloat(String(event.pool ?? "").replace(",", "."));
    return Number.isFinite(value) && value >= 0 ? value : 0;
  };
  result.sort((a, b) => {
    const difference = special === "liked" ? likesOf(b.id) - likesOf(a.id)
      : special === "top" || sort === "participants" ? count(b) - count(a)
      : sort === "deadline" ? deadline(a) - deadline(b)
      : sort === "pool" ? (tokenRank(a) - tokenRank(b)) || (poolOf(b) - poolOf(a)) : 0;
    return (Number.isNaN(difference) ? 0 : difference) || Number(b.id) - Number(a.id);
  });
  return result;
}

// One prepared catalog per mounted screen, with one base filter and one query.
// Compare only business fields: asynchronously resolved profile names do not invalidate it.
const CATALOG_FIELDS = ["id", "title", "category", "bet_token", "participants", "status", "cancelled", "resolved", "disputed"];
const CATALOG_RAW_FIELDS = ["is_private", "is_published", "status_code", "created_at", "betting_deadline", "deadline", "resolve_by", "cooling_end", "dispute_expires_at", "winner"];
function catalogRecord(event) {
  return {event, fields: CATALOG_FIELDS.map(key => event[key]), raw: CATALOG_RAW_FIELDS.map(key => event._raw?.[key]),
    title: String(event.title ?? "").toLowerCase(), id: String(event.id)};
}
function catalogRecordMatches(record, event) {
  return record.event === event && CATALOG_FIELDS.every((key, i) => Object.is(record.fields[i], event[key]))
    && CATALOG_RAW_FIELDS.every((key, i) => Object.is(record.raw[i], event._raw?.[key]));
}
function catalogBoundaries(events) {
  const boundaries = new Set();
  const add = value => { if (Number.isSafeInteger(value) && value >= 0) boundaries.add(value); };
  for (const event of events) {
    const raw = event._raw;
    for (const key of ["betting_deadline", "deadline", "cooling_end"]) if (catalogTime(raw?.[key])) add(raw[key]);
    for (const key of ["resolve_by", "dispute_expires_at"]) if (catalogTime(raw?.[key])) add(raw[key] + 1);
    if (catalogTime(raw?.created_at)) { add(raw.created_at); add(raw.created_at + 7 * 86400 + 1); }
    if (catalogTime(raw?.betting_deadline)) add(raw.betting_deadline - 6 * 3600);
  }
  return [...boundaries].sort((a, b) => a - b);
}
function catalogTimeBucket(boundaries, now) {
  let low = 0, high = boundaries.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (boundaries[middle] <= now) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function createMarketCatalogSelector() {
  let source = null, records = [], byEvent = new Map(), boundaries = [];
  let baseKey = null, baseBucket = null, base = [], lastQuery = null, result = [];
  return (events, filters, now) => {
    // Preserve strict stage behavior for invalid time without caching it.
    if (!Number.isSafeInteger(now) || now < 0) return marketCatalogEvents(events, filters, now);
    const list = Array.isArray(events) ? events : [];
    if (source !== events || records.length !== list.length || records.some((record, i) => !catalogRecordMatches(record, list[i]))) {
      source = events;
      records = list.map(catalogRecord);
      byEvent = new Map(records.map(record => [record.event, record]));
      boundaries = catalogBoundaries(list);
      baseKey = null;
    }
    const {status = "all", category = "all", token = "all", special = "", sort = "newest", search = "",
      likesOf, isFavorite, communityRevision = 0} = filters;
    const key = [status, category, token, special, sort, communityRevision];
    const bucket = catalogTimeBucket(boundaries, now);
    if (!baseKey || key.some((value, i) => !Object.is(value, baseKey[i])) || bucket !== baseBucket) {
      base = marketCatalogEvents(list, {status, category, token, special, sort, likesOf, isFavorite}, now);
      baseKey = key; baseBucket = bucket; lastQuery = null;
    }
    const query = search.trim().toLowerCase();
    if (query !== lastQuery) {
      const id = query.replace(/^#/, "");
      result = query ? base.filter(event => {
        const record = byEvent.get(event);
        return record.title.includes(query) || record.id === id;
      }) : base;
      lastQuery = query;
    }
    // Callers cannot corrupt the saved ordering by sorting/splicing their result.
    return result.slice();
  };
}

export function marketCatalogText(locale) {
  const ru = locale === "ru";
  return ru ? {
    categories: {all:"Все",private:"Частное пари",sports:"Спорт",crypto:"Крипто",politics:"Политика",finance:"Финансы",world:"Экономика / Мир",entertainment:"Кино и ТВ",esports:"Киберспорт",tech:"Технологии",science:"Наука",celebrities:"Знаменитости",weather:"Погода",other:"Другое"},
    phases: { betting: "Ставки открыты", "betting-closed": "Ставки закрыты", result: "Ждём результат", timeout: "Срок результата истёк",
      agreement: "Ждём согласие сторон", cooling: "Результат можно оспорить", finalize: "Можно завершить", disputed: "Идёт спор",
      frozen: "Приостановлено", finished: "Завершено", refund: "Отменено, возврат", unknown: "Нужно обновить данные" },
    actions: { betting: "Открыть условия ставки", "betting-closed": "Посмотреть позиции", result: "Посмотреть условия результата",
      timeout: "Посмотреть возврат", agreement: "Открыть условия пари", cooling: "Посмотреть результат", finalize: "Открыть событие",
      disputed: "Посмотреть спор", frozen: "Посмотреть причину", finished: "Посмотреть выплаты", refund: "Посмотреть возврат", unknown: "Открыть событие" },
    creator: "Вы создатель", opponent: "Вы участник пари", positions: "У вас есть позиции", announce: "Объявить результат",
    follow: "Следить за событием", betsClose: "Приём ставок до", eventEnds: "Срок события", localTime: "Время вашего устройства",
    unknownTime: "Срок не подтверждён", pool: "Пул", bets: "Ставок", private: "Частное пари", other: "Другое",
    popular: "🔥 Хиты", recent: "🆕 Новые", closing: "⏰ Скоро", liked: "❤ Топ", favorites: "★ Авторы",
    like: "Нравится", likeDone: "Вам нравится", likeLogin: "Чтобы поставить лайк, войдите в кошелёк.", favoriteAdd: "Следить за автором", favoriteRemove: "Не следить за автором",
    noFavorites: "Избранных авторов пока нет", noFavoritesHint: "Нажмите ☆ рядом с именем создателя в карточке события.", noLikes: "Пока никому ничего не понравилось", noLikesHint: "Нажмите ♡ на карточке события с открытыми ставками.", search: "Поиск", refresh: "Обновить", clear: "Очистить поиск",
    placeholder: "Название или #номер события", filter: "Фильтры", reset: "Сбросить фильтры", category: "Категория", status: "Стадия", token: "Валюта", sort: "Сортировка",
    sorts: { newest: "Новые", pool: "Пул", deadline: "Скоро закрытие", participants: "Участники" },
    statuses: { all: "Все стадии", betting: "Ставки открыты", active: "В процессе", disputed: "Спор", frozen: "Приостановлены", finished: "Завершены", refund: "Возврат" },
    allTokens: "Все валюты", loading: "Загружаем события…", error: "Не удалось загрузить события", retry: "Попробовать снова",
    errorHint: "Проверьте соединение и повторите загрузку.", empty: "Событий пока нет", emptyHint: "Создайте первое событие с помощью кнопки ниже.",
    noMatch: "Ничего не найдено", noMatchHint: "Измените поиск или сбросьте фильтры.", scope: "Поиск и фильтры работают по загруженным событиям.",
  } : {
    categories: {all:"All",private:"Private bet",sports:"Sports",crypto:"Crypto",politics:"Politics",finance:"Finance",world:"Economy / World",entertainment:"Movies and TV",esports:"Esports",tech:"Technology",science:"Science",celebrities:"Celebrities",weather:"Weather",other:"Other"},
    phases: { betting: "Bets open", "betting-closed": "Bets closed", result: "Awaiting result", timeout: "Result overdue",
      agreement: "Awaiting agreement", cooling: "Result can be disputed", finalize: "Ready to finalize", disputed: "In dispute",
      frozen: "Paused", finished: "Completed", refund: "Cancelled, refund", unknown: "Refresh needed" },
    actions: { betting: "View betting terms", "betting-closed": "View positions", result: "View result terms", timeout: "Check refund",
      agreement: "View private bet", cooling: "View result", finalize: "Check finalization", disputed: "View dispute", frozen: "View details",
      finished: "Check payouts", refund: "Check refund", unknown: "Check status" },
    creator: "You created this", opponent: "You are a party", positions: "You own positions", announce: "Announce result",
    follow: "Follow event", betsClose: "Bets close", eventEnds: "Event deadline", localTime: "Your device time", unknownTime: "Deadline not verified",
    pool: "Pool", bets: "Bets", private: "Private bet", other: "Other", popular: "🔥 Hot", recent: "🆕 New", closing: "⏰ Soon",
    liked: "❤ Top", favorites: "★ Creators", like: "Like", likeDone: "You like this", likeLogin: "Sign in to your wallet to like events.",
    favoriteAdd: "Follow creator", favoriteRemove: "Unfollow creator", noFavorites: "No favorite creators yet", noFavoritesHint: "Tap ☆ next to the creator name on an event card.",
    noLikes: "Nothing liked yet", noLikesHint: "Tap ♡ on an event card with open bets.",
    search: "Search", refresh: "Refresh", clear: "Clear search", placeholder: "Title or #event number", filter: "Filters", reset: "Reset filters",
    category: "Category", status: "Stage", token: "Currency", sort: "Sort",
    sorts: { newest: "Newest", pool: "Pool", deadline: "Closing soon", participants: "Participants" }, statuses: { all: "All stages", betting: "Bets open", active: "In progress",
      disputed: "In dispute", frozen: "Paused", finished: "Completed", refund: "Refund" }, allTokens: "All currencies", loading: "Loading events…",
    error: "Could not load events", retry: "Try again", errorHint: "Check your connection and try again.", empty: "No events yet",
    emptyHint: "Create the first event using the button below.", noMatch: "No matching events", noMatchHint: "Change your search or reset the filters.",
    scope: "Search and filters apply to loaded events.",
  };
}

export function marketDeadlineText(timestamp, locale) {
  if (!catalogTime(timestamp)) return marketCatalogText(locale).unknownTime;
  return new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-GB", {
    dateStyle: "medium", timeStyle: "short",
  }).format(new Date(timestamp * 1000));
}

export function marketCatalogListHtml({ events, loading, error, filtered, hasMore = false }, renderCard, locale) {
  const text = marketCatalogText(locale);
  const state = (title, hint = "", action = "", attribute = "") => `<div class="market-list-state" role="status"><strong>${title}</strong>
    ${hint ? `<p>${hint}</p>` : ""}${action ? `<button type="button" ${attribute}>${action}</button>` : ""}</div>`;
  if (loading) return state(text.loading);
  if (error) return state(text.error, text.errorHint, text.retry, "data-market-retry");
  if (events === null) return state(text.loading);
  if (hasMore && !filtered.length) return state(
    locale === "ru" ? "В загруженной части нет совпадений" : "No matches in loaded events",
    locale === "ru" ? "Загрузите ещё события или измените фильтры." : "Load more events or change your filters.", text.reset, "data-market-reset");
  if (!events.length) return state(text.empty, text.emptyHint);
  if (!filtered.length) return state(text.noMatch, text.noMatchHint, text.reset, "data-market-reset");
  return filtered.map(renderCard).join("");
}
