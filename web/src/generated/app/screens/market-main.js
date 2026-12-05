import { navHtml, NAV_ROUTES } from '../../../ui-kit.js';
import {replaceKeepingEventCards} from '../../../platform/events-dom.js';
import { createLiveCatalog } from "../utils/market-live-catalog.js";
import { createArchiveHistory } from '../utils/archive-history.js';
import { getCurrentWalletAddress } from '../utils/wallet-identity.js';
import { createWalletActionAuth } from '../utils/wallet-action-auth.js';
import { readMarketFilters, saveMarketFilters } from "../utils/market-filter-preferences.js";
import { createMarketListViews, resetWalletListViews, moveMarketListView, renderMarketListWindow, marketResultPage, revealMarketResults } from "../utils/market-list-window.js";
import { mountMarketBanAccess } from "../utils/market-ban-access.js";
import { createPersonalViewState, createPersonalListSelector, personalText, personalStatusChoices, personalControls, personalEmpty } from "../utils/market-personal-view.js";
import { mergeSecondaryPage, createPositionPageState, mergePositionPage, positionPageFooter, secondaryFooter, createTradeHistoryState, mergeTradeHistoryPage, tradeHistoryLabels, tradeHistoryCard } from "../utils/secondary-pages.js";
import { mergeMarketPage, personalPageCaches, marketPageFooter, personalHistoryErrorText, createMarketPageProbe } from "../utils/market-pages.js";
import { createMarketReadScope, captureMarketView, restoreMarketView } from "../utils/market-read-scope.js";
import { escapeMarketText, marketCardPhase, createMarketCatalogSelector, marketCatalogText, marketDeadlineText, marketCatalogListHtml, marketEventCreator } from "../utils/market-catalog.js";
import { community, onCommunity, refreshLikes, applyCommunity, likesOf, likedByMe, isFavorite, creatorKey } from "../../../core/community.js";
import { marketDestination, marketNavigationText } from "../utils/market-navigation.js";
import { mountSecondaryListing } from "../utils/secondary-listing.js";
// market-main.js — Главный экран маркета: события, мои ставки, вторичка
// Спринт 3: загрузка событий из блокчейна
import { invoke } from "../utils/tauri-mock.js";
import { listen } from "../utils/tauri-mock.js";
import { registerScreen, navigateTo } from "../utils/router.js";
import { startSmartPoll } from "../utils/smart-poll.js";
import { shortAddress, toSdk3Address } from "../utils/address.js";
import { attachPullToRefresh, PTR_INDICATOR_HTML } from "../utils/pull-to-refresh.js";
import { mapBlockchainEvent, tokenSymbol } from "../utils/market-data.js";
import { getRank, loadRatingThresholds, effectiveRating, applyProfileRating } from "../utils/rating.js";
import { mountSecondaryPurchase } from "../utils/secondary-purchase.js";
import { mountInvitationRejection, incomingInvitationAvailability } from "../utils/invitation-rejection.js";
import { mountInvitationAcceptance } from "../utils/invitation-acceptance.js";
import { mountMarketRecovery } from "../utils/market-creations.js";
import { getLocale } from "../utils/i18n.js";
import { marketHistoryResultLine } from "../utils/market-history-result.js";
import { formatTokenAmount } from "../utils/token-amount.js";

// Screen helpers use short language codes; i18n returns regional date locales.
// Read on every render so returning after a language change uses the new setting.
function getMarketLocale() {
  const locale = getLocale();
  return locale === "ru" || locale === "ru-RU" ? "ru" : "en";
}

// Мок-события полностью удалены — все события загружаются только из блокчейна.
// (см. loadChainEvents / chainEvents)
if (false) { const _DEAD_CODE = [
  {
    id: "ev1",
    title: "Лига Чемпионов 2026: кто победит?",
    category: "sports",
    status: "active",
    outcomes: ["Реал Мадрид", "Ман. Сити", "ПСЖ"],
    pool: 1250.5,
    participants: 47,
    deadline: "01.06.2026",
    deadlineTime: "22:00",
    shares: [42, 35, 23],
    isNew: false,
    createdAt: "14.05.2026",
    source: "https://www.uefa.com/uefachampionsleague/",
    creator: { name: "@SportsFan99", score: 312, events: 14 },
  },
  {
    id: "ev2",
    title: "BTC выше $100,000 к 30 мая 2026?",
    category: "crypto",
    status: "active",
    outcomes: ["Да", "Нет"],
    pool: 3800.0,
    participants: 124,
    deadline: "30.05.2026",
    deadlineTime: "23:59",
    shares: [52, 48],
    isNew: false,
    createdAt: "01.05.2026",
    source: "https://coinmarketcap.com/currencies/bitcoin/",
    creator: { name: "@CryptoGuru", score: 847, events: 23 },
  },
  {
    id: "ev3",
    title: "Чемпионат мира 2026: кто в финале?",
    category: "sports",
    status: "active",
    outcomes: ["Бразилия", "Аргентина", "Франция", "Германия"],
    pool: 5200.0,
    participants: 215,
    deadline: "15.07.2026",
    deadlineTime: "21:00",
    shares: [28, 32, 22, 18],
    isNew: false,
    createdAt: "10.05.2026",
    source: "https://www.fifa.com/fifaplus/en/tournaments/mens/worldcup/canadamexicousa2026",
    creator: { name: "@WorldCupPro", score: 960, events: 41 },
  },
  {
    // ev4: статус ОХЛАЖДЕНИЕ — дедлайн прошёл (27 мая), окно споров до 30 мая
    id: "ev4",
    title: "ETH выше $4,000 к 27 мая?",
    category: "crypto",
    status: "cooling",
    outcomes: ["Да", "Нет"],
    pool: 890.0,
    participants: 67,
    deadline: "27.05.2026",       // прошедшая дата (дедлайн ставок закрыт)
    deadlineTime: "23:59",
    coolingUntil: "30.05.2026",   // окно споров (24ч после объявления результата)
    coolingUntilTime: "22:00",
    shares: [38, 62],
    isNew: false,
    createdAt: "20.05.2026",
    source: "https://coinmarketcap.com/currencies/ethereum/",
    creator: { name: "@DefiTrader", score: 128, events: 6 },
  },
  {
    id: "ev5",
    title: "Промежуточные выборы США 2026: кто победит?",
    category: "politics",
    status: "active",
    outcomes: ["Демократы", "Республиканцы"],
    pool: 4500.0,
    participants: 189,
    deadline: "10.11.2026",
    deadlineTime: "06:00",
    shares: [45, 55],
    isNew: false,
    createdAt: "15.04.2026",
    source: "https://www.nytimes.com/elections/results/house",
    creator: { name: "@PoliWatch", score: 720, events: 31 },
  },
  {
    id: "ev6",
    title: "Оскар 2026: лучший фильм",
    category: "entertainment",
    status: "finished",
    outcomes: ["Cosmic Drift", "The Last Signal", "Ember"],
    pool: 720.0,
    participants: 43,
    deadline: "02.03.2026",
    deadlineTime: "02:00",
    shares: [58, 27, 15],
    winner: 0,
    isNew: false,
    createdAt: "01.01.2026",
    source: "https://oscar.go.com/",
    creator: { name: "@HollywoodFan", score: 445, events: 18 },
  },
  {
    id: "ev7",
    title: "Apple WWDC 2026: анонс нового продукта?",
    category: "tech",
    status: "active",
    outcomes: ["Да", "Нет"],
    pool: 1100.0,
    participants: 88,
    deadline: "10.06.2026",
    deadlineTime: "19:00",
    shares: [71, 29],
    isNew: true,
    createdAt: "27.05.2026",
    source: "https://developer.apple.com/wwdc26/",
    creator: { name: "@AppleInsider", score: 42, events: 2 },
  },
  {
    // ev8: дедлайн вычисляется динамически — всегда < 6ч для фильтра
    id: "ev8",
    title: "Россия выиграет золото ЧМ по хоккею 2026?",
    category: "sports",
    status: "active",
    outcomes: ["Да", "Нет"],
    pool: 340.0,
    participants: 28,
    deadline: _ev8dl.deadline,
    deadlineTime: _ev8dl.deadlineTime,
    shares: [61, 39],
    isNew: false,
    createdAt: "22.05.2026",
    source: "https://www.iihf.com/en/events/2026/wm",
    creator: { name: "@HockeyRu", score: 85, events: 4 },
  },
  {
    id: "ev9",
    title: "Кто станет чемпионом CS2 Major 2026?",
    category: "esports",
    status: "active",
    outcomes: ["NaVi", "G2", "FaZe", "Cloud9"],
    pool: 620.0,
    participants: 54,
    deadline: "20.06.2026",
    deadlineTime: "18:00",
    shares: [30, 28, 24, 18],
    isNew: true,
    createdAt: "25.05.2026",
    source: "https://www.hltv.org/events/major-2026",
    creator: { name: "@ESportsAnalyst", score: 55, events: 3 },
  },
  {
    id: "ev10",
    title: "Дождь в Москве 1 июня 2026?",
    category: "weather",
    status: "active",
    outcomes: ["Да", "Нет"],
    pool: 180.0,
    participants: 19,
    deadline: "01.06.2026",
    deadlineTime: "12:00",
    shares: [44, 56],
    isNew: true,
    createdAt: "28.05.2026",
    source: "https://meteoinfo.ru/forecasts/russia/moscow-area/moscow",
    creator: { name: "@WeatherBet", score: 30, events: 2 },
  },
  {
    // ev11: дедлайн вычисляется динамически — всегда < 6ч для фильтра
    id: "ev11",
    title: "Ставка 1 на 1: Реал выиграет в пятницу?",
    category: "private",
    status: "active",
    outcomes: ["Да", "Нет"],
    pool: 200.0,
    participants: 2,
    deadline: _ev11dl.deadline,
    deadlineTime: _ev11dl.deadlineTime,
    shares: [50, 50],
    isNew: true,
    createdAt: "29.05.2026",
    source: "https://www.bbc.com/sport/football/live",
    creator: { name: "@Kash1313", score: 10, events: 1 },
    opponent: "@SportsFan99",
    isPublicized: false,
  },
]; }

// Входящие приглашения на частное пари — загружаются из блокчейна (PM5).
// Храним в window, чтобы после accept/reject можно было сбросить кеш снаружи.
// null = не загружено; [] = загружено (пусто); [...] = загружено (есть приглашения)
if (window.__marketIncomingCache === undefined) window.__marketIncomingCache = null;
let incomingLoading = false;
let incomingError = null;

// Категории по теме (план 8.1 + добавленные)
const CATEGORIES = [
  { id: "all",           label: "Все" },
  { id: "private",       label: "🎲 Частное пари" },
  { id: "sports",        label: "⚽ Спорт" },
  { id: "crypto",        label: "₿ Крипто" },
  { id: "politics",      label: "🏛 Политика" },
  { id: "finance",       label: "💰 Финансы" },
  { id: "world",         label: "🌍 Экономика / Мир" },
  { id: "entertainment", label: "🎬 Кино и ТВ" },
  { id: "esports",       label: "🎮 Киберспорт" },
  { id: "tech",          label: "💻 Технологии" },
  { id: "science",       label: "🔬 Наука" },
  { id: "celebrities",   label: "⭐ Знаменитости" },
  { id: "weather",       label: "🌤 Погода" },
  { id: "other",         label: "📦 Другое" },
];



const CAT_EMOJI = {
  sports: "⚽", crypto: "₿", politics: "🏛",
  finance: "💰", entertainment: "🎬", esports: "🎮",
  tech: "💻", world: "🌍", science: "🔬",
  celebrities: "⭐", weather: "🌤", private: "🎲", other: "📦",
};

// ── Состояние блокчейн-событий ───────────────────────────────────────────────
// null = ещё не загружено, [] = загружено (пусто), [...] = загружено (есть события)
let chainEvents  = null;
let chainLoading = false;
let chainError   = null;
let catalogCursor = null, catalogHasMore = false, catalogMoreLoading = false, catalogMoreError = null;
let personalEvents = null, personalLoading = false, personalError = null;
let personalCursor = null, personalHasMore = false, personalMoreError = null;

// ── Мои ставки из блокчейна ──────────────────────────────────────────────────
// Храним в window чтобы market-event.js мог сбросить кеш после новой ставки.
// null = не загружено; {} = загружено (пусто или с данными)
// Структура: { [eventId]: { outcomeIndex, amount, eventTitle, outcomeLabel, eventStatus, eventId } }
if (window.__marketMyBetsCache === undefined) window.__marketMyBetsCache = null;
let myBetsLoading = false;
let myBetsError = null;

// Событиям, где пользователь ПРОДАЛ свою ставку на вторичке, в истории нужна
// пометка «продана» — иначе после продажи он бы либо вообще не увидел событие,
// либо (до фикса владельца) увидел чужой теперь результат как свой.
// Структура: { [eventId]: { amount, outcomeLabel } }
if (window.__marketSoldCache === undefined) window.__marketSoldCache = null;

// ── История транзакций (вкладка "История" → берём из блокчейна) ───────────────
// null = не загружено; [] = загружено (пусто); [...] = загружено с данными
// История событий теперь рендерится прямо из chainEvents — отдельный кеш не нужен

// ── Состояние пользователя ───────────────────────────────────────────────────
let userLoading = false;
let userReadError = null;
let userAddress    = null;      // PN-адрес пользователя из кошелька
let userBalance    = 0;         // NACKL баланс (число) — для мест, где валюта всегда NACKL (залог/сбор за создание)
let userBalanceStr = "— NACKL"; // Форматированная строка (NACKL)
// 31.07.2026, Шаг 5 мультитокена: полный набор балансов — нужен там, где
// валюта зависит от конкретного события (принятие пари, вторичка), а не
// всегда NACKL. bals.nackl/shell/usdc уже decimals-верные строки с Rust.
let userBalances = { nackl: "0", shell: "0", usdc: "0" };

let profileIdentity = null;

// Profile metadata is independent of the balance and never blocks its read.
function loadProfileIdentity(info, renderFn, scope) {
  const wallet = toSdk3Address(info.address), ticket = scope.begin('profile-identity');
  const current = () => ticket() && userAddress === wallet && profileIdentity?.wallet === wallet;
  profileIdentity = {wallet,name:typeof info.wallet_name === 'string' && info.wallet_name.trim() ? info.wallet_name.trim() : null,nameLoading:true,stats:null,ratingLoading:true};
  const name = invoke('get_wallet_name',{pnAddress:wallet}).then(value => {
    if (current() && typeof value === 'string' && value.trim()) profileIdentity.name = value.trim();
  }).catch(()=>{}).finally(()=>{if(current()){profileIdentity.nameLoading=false;renderFn?.();}});
  const rating = invoke('get_creator_stats',{pnAddress:wallet}).then(value => {
    if (current() && value && ['reputation','events_total'].every(key=>Number.isSafeInteger(value[key]) && value[key]>=0 && value[key]<=4294967295)) profileIdentity.stats = value;
  }).catch(()=>{}).finally(()=>{if(current()){profileIdentity.ratingLoading=false;renderFn?.();}});
  return Promise.allSettled([name,rating]);
}

// Загрузить адрес и баланс пользователя

let webProfilePages=1,webProfileSignature=null,webProfileInvitationCount=null;const webProfileIdentities=new Map();
function profileStats(raw){const map={events_total:'eventsTotal',events_resolved:'eventsResolved',events_cancelled:'eventsCancelled',events_timed_out:'eventsTimedOut',events_disputed:'eventsDisputed',reputation:'reputation'};const result={};for(const [key,field]of Object.entries(map)){const n=Number(raw?.[field]);if(!Number.isSafeInteger(n)||n<0||n>4294967295)throw Error('PROFILE_RESPONSE');result[key]=n;}return result;}
async function loadWebProfileSummary(renderFn,scope){
 const current=scope.begin('web-profile-summary'),ticket=()=>current()&&currentTab==='my';userLoading=true;userReadError=null;
 try{
  const info=await invoke('get_local_wallet_info');if(!ticket())return;
  const wallet=toSdk3Address(info.address);if(userAddress!==wallet){userAddress=wallet;profileIdentity={wallet,name:info.wallet_name||info.name,nameLoading:false,stats:null,ratingLoading:true};renderFn?.();}
  const out=await invoke('get_web_profile',{view:'summary'});if(!ticket())return;
  if(toSdk3Address(out.address)!==wallet)throw Error('PROFILE_OWNER');
  const next={wallet,name:out.name,nameLoading:false,stats:profileStats(out.value.stats),ratingLoading:false};
  applyProfileRating(out.value.configs);if(!Number.isSafeInteger(out.value.invitationCount)||out.value.invitationCount<0)throw Error('PROFILE_INVITATIONS');const countChanged=webProfileInvitationCount!==out.value.invitationCount;webProfileInvitationCount=out.value.invitationCount;
  const changed=countChanged||JSON.stringify(profileIdentity)!==JSON.stringify(next);profileIdentity=next;if(webProfileIdentities.size>=16)webProfileIdentities.delete(webProfileIdentities.keys().next().value);webProfileIdentities.set(wallet,structuredClone(next));if(changed)renderFn?.();
 }catch(error){if(ticket()){userReadError=String(error);if(profileIdentity)profileIdentity.ratingLoading=false;renderFn?.();}}
 finally{if(ticket())userLoading=false;}
}
async function loadWebProfilePersonal(renderFn,scope,append){
 if(!scope.active()||personalLoading||!userAddress||append&&!personalHasMore)return;
 const current=scope.begin('personal'),ticket=()=>current()&&currentTab==='my',wallet=userAddress;personalLoading=true;const hadError=personalError||personalMoreError;personalError=null;personalMoreError=null;myBetsError=null;
 if(personalEvents===null)renderFn?.();
 try{
  let before=append?personalCursor:null,merged,positions=[],revision=null,readPages=0;
  const target=append?1:webProfilePages;
  do{
   const out=await invoke('get_web_profile',{view:'personal',beforeId:before,limit:20});if(!ticket())return;
   if(toSdk3Address(out.address)!==wallet||toSdk3Address(out.value?.wallet)!==wallet)throw Error('PROFILE_OWNER');
   if(revision&&revision!==out.revision)throw Error('PROFILE_CHANGED');revision=out.revision;
   const page=out.value;merged=mergeMarketPage(page,merged?.events||(append?personalEvents:[]),before,mapBlockchainEvent);
   if(!Array.isArray(page.positions))throw Error('PROFILE_POSITIONS');positions.push(...page.positions);readPages++;before=merged.cursor;
  }while(merged.hasMore&&readPages<target);
  const signature=JSON.stringify([merged,positions]);
  if(!append&&signature===webProfileSignature&&!hadError)return;
  const caches=personalPageCaches(merged.events,positions);
  userReadError=null;personalEvents=merged.events;personalCursor=merged.cursor;personalHasMore=merged.hasMore;
  window.__marketMyBetsCache={...(append?window.__marketMyBetsCache:{}),...caches.mine};window.__marketSoldCache={...(append?window.__marketSoldCache:{}),...caches.sold};
  webProfilePages=append?webProfilePages+1:readPages;webProfileSignature=append?null:signature;personalLoading=false;renderFn?.();
 }catch(error){if(ticket()){if(append)personalMoreError=String(error);else personalError=String(error);personalLoading=false;renderFn?.();}}
 finally{if(ticket())personalLoading=false;}
}
async function loadWebProfileInvitations(renderFn,scope){
 if(!scope.active()||incomingLoading)return;const current=scope.begin('incoming'),ticket=()=>current()&&currentTab==='my';incomingLoading=true;incomingError=null;
 try{const out=await invoke('get_web_profile',{view:'invitations'});if(!ticket())return;if(!Array.isArray(out.value)||out.value.length>10000)throw Error('PROFILE_RESPONSE');const list=out.value.map(row=>({...row,canAccept:row.canAccept===true&&Number.isSafeInteger(row.bettingDeadline)&&row.bettingDeadline>Date.now()/1000,fromUser:row.fromUser===row.fromAddress?shortAddress(toSdk3Address(row.fromAddress),12,8):row.fromUser}));incomingLoading=false;webProfileInvitationCount=list.length;if(JSON.stringify(list)!==JSON.stringify(window.__marketIncomingCache)){window.__marketIncomingCache=list;renderFn?.();}}
 catch(error){if(ticket()){incomingError=String(error);renderFn?.();}}finally{if(ticket())incomingLoading=false;}
}

async function loadUserData(renderFn, scope) {
  if(currentTab==="secondary"){userAddress=toSdk3Address(getCurrentWalletAddress());userLoading=false;return;}
  if(currentTab==="my")return loadWebProfileSummary(renderFn,scope);
  const current = scope.begin("wallet");
  if (!current()) return;
  userLoading = true;
  userReadError = null;
  userAddress = null;
  profileIdentity = null;
  userBalance = 0;
  userBalanceStr = "— NACKL";
  userBalances = { nackl: "0", shell: "0", usdc: "0" };
  try {
    const info = await invoke("get_wallet_info");
    if (!current()) return;
    if (!info?.address) throw new Error("Wallet unavailable");
    userAddress = toSdk3Address(info.address);
    void loadProfileIdentity(info, renderFn, scope);
    if (personalViewWallet && personalViewWallet !== userAddress) {
      personalView = restorePersonalFilters();
      personalFilterOpen = {bets:false,events:false,history:false};
      resetWalletListViews(marketListViews);
      selectPersonalLists = createPersonalListSelector(value=>toSdk3Address(value));
    }
    personalViewWallet = userAddress;
    try {
      const bals = await invoke("get_wallet_balances", { address: info.address });
      if (!current()) return;
      userBalance = parseFloat(bals.nackl) || 0;
      userBalanceStr = (bals.nackl || "0") + " NACKL";
      userBalances = bals;
    } catch { /* Balance is unknown; never reuse the previous wallet's values. */ }
  } catch (error) { if (current()) userReadError = String(error); }
  finally {
    if (current()) {
      userLoading = false;
      if (renderFn) renderFn();
    }
  }
}


let webSecondaryPages={listings:1,positions:1,sold:1,history:1},webSecondarySignatures={},webSecondaryNeedsRefresh=false;
const secondaryConflict=error=>/SECONDARY_INDEX_CHANGED|POSITION_HISTORY_CHANGED|SECONDARY_SNAPSHOT_CHANGED/.test(String(error));
async function loadWebSecondaryListings(paint,scope,append){
 if(!scope.active()||secondaryLoading||secondaryMoreLoading||append&&(secondaryCursor===null||secondaryStale))return;
 const ticket=scope.begin('secondary'),current=()=>ticket()&&currentTab==='secondary';const hadError=secondaryError||secondaryMoreError;secondaryError=null;secondaryMoreError=null;secondaryLoading=!append;secondaryMoreLoading=append;if(!secondaryListings.length)paint?.();
 try{let offset=append?secondaryCursor:0,expected=append?secondaryRevision:null,merged,names={},revision=null,pages=0;const target=append?1:webSecondaryPages.listings;
  do{const out=await invoke('get_web_secondary',{view:'listings',offset,expectedRevision:expected,limit:20});if(!current())return;if(revision&&revision!==out.revision)throw Error('SECONDARY_SNAPSHOT_CHANGED');revision=out.revision;
   const page=out.value.page;merged=mergeSecondaryPage(page,merged?.listings||(append?secondaryListings:[]),offset,expected);Object.assign(names,out.value.names);expected=merged.revision;offset=merged.cursor;pages++;
  }while(offset!==null&&pages<target);
  const signature=JSON.stringify([merged,names]);secondaryStale=false;if(!append&&!hadError&&webSecondarySignatures.listings===signature)return;
  secondaryListings=merged.listings;secondaryListingsTotal=merged.total;secondaryCursor=merged.cursor;secondaryRevision=merged.revision;for(const [address,name]of Object.entries(names))sellerNameCache[toSdk3Address(address)]=name;
  webSecondaryPages.listings=append?webSecondaryPages.listings+1:pages;webSecondarySignatures.listings=append?null:signature;secondaryLoading=false;secondaryMoreLoading=false;paint?.();
 }catch(error){if(current()){if(append)secondaryMoreError=String(error);else secondaryError=String(error);secondaryStale=secondaryConflict(error);if(secondaryStale)webSecondaryNeedsRefresh=true;secondaryLoading=false;secondaryMoreLoading=false;paint?.();}}
 finally{if(current()){secondaryLoading=false;secondaryMoreLoading=false;}}
}
async function loadWebSecondaryPositions(paint,scope,sold,append){
 const kind=sold?'sold':'positions',state=secondaryPositionPages[sold?'history':'positions'];if(!scope.active()||state.moreLoading||(sold?secondarySoldLoading:secondaryPositionsLoading)||append&&state.cursor===null)return;
 const ticket=scope.begin('secondary-'+kind),current=()=>ticket()&&currentTab==='secondary';const prior=sold?secondarySoldPositions:secondaryPositions,hadError=state.moreError||(sold?secondarySoldError:secondaryPositionsError);state.moreError=null;if(sold){secondarySoldLoading=true;secondarySoldError=null;}else{secondaryPositionsLoading=true;secondaryPositionsError=null;}if(!prior.length)paint?.();
 try{let progress=append?{...state}:createPositionPageState(),rows=append?prior:[],pages=0,revision=null;const target=append?1:webSecondaryPages[kind];
  do{const out=await invoke('get_web_secondary',{view:'positions',sold,beforeIndex:progress.total===null?null:progress.cursor,historyTotal:progress.total,limit:20});if(!current())return;if(revision&&revision!==out.revision)throw Error('SECONDARY_SNAPSHOT_CHANGED');revision=out.revision;
   const merged=mergePositionPage(out.value.page,rows,progress,toSdk3Address(getCurrentWalletAddress()),sold,toSdk3Address);rows=merged.positions;const {positions:_,...next}=merged;progress=next;pages++;
  }while(progress.cursor!==null&&pages<target);
  const signature=JSON.stringify([rows,progress]);if(!append&&!hadError&&webSecondarySignatures[kind]===signature)return;
  if(sold)secondarySoldPositions=rows;else secondaryPositions=rows;Object.assign(state,progress,{stale:false,moreError:null});webSecondaryPages[kind]=append?webSecondaryPages[kind]+1:pages;webSecondarySignatures[kind]=append?null:signature;
  secondaryPositionsLoading=false;secondarySoldLoading=false;paint?.();
 }catch(error){if(current()){state.moreError=String(error);state.stale=secondaryConflict(error);if(state.stale)webSecondaryNeedsRefresh=true;if(sold)secondarySoldError=String(error);else secondaryPositionsError=String(error);secondaryPositionsLoading=false;secondarySoldLoading=false;paint?.();}}
 finally{if(current()){state.moreLoading=false;secondaryPositionsLoading=false;secondarySoldLoading=false;}}
}
async function loadWebSecondaryHistory(paint,scope,append){
 if(!scope.active()||secondaryHistory.loading||append&&secondaryHistory.before===null)return;const ticket=scope.begin('secondary-history'),current=()=>ticket()&&currentTab==='secondary';const hadError=secondaryHistory.error;secondaryHistory.loading=true;secondaryHistory.error=null;if(!secondaryHistory.loaded)paint?.();
 try{let state=append?secondaryHistory:createTradeHistoryState(),pages=0;const target=append?1:webSecondaryPages.history;
  do{const page=await invoke('get_web_secondary',{view:'history',before:state.loaded?state.before:null,until:state.loaded?state.until:null});if(!current())return;state=mergeTradeHistoryPage(page,state,toSdk3Address(getCurrentWalletAddress()),toSdk3Address);pages++;}while(state.before!==null&&pages<target);
  const signature=JSON.stringify([state.trades,state.before]);const changed=append||hadError||signature!==webSecondarySignatures.history;
  secondaryHistory={...state,filter:secondaryHistory.filter,loading:false,error:null};webSecondaryPages.history=append?webSecondaryPages.history+1:pages;webSecondarySignatures.history=signature;if(changed)paint?.();
 }catch(error){if(current()){secondaryHistory.loading=false;secondaryHistory.error=String(error);paint?.();}}finally{if(current())secondaryHistory.loading=false;}
}

async function loadSecondaryData(renderFn, scope) {
  if (secondarySubtab === "listings") await loadSecondaryListings(renderFn, scope);
  else if (secondarySubtab === "positions") await loadSecondaryPositions(renderFn, scope, false);
  else if (secondarySubtab === "history") await loadTradeHistory(renderFn, scope);
}

async function loadTradeHistory(renderFn,scope,append=false){
  if(currentTab==="secondary")return loadWebSecondaryHistory(renderFn,scope,append);
  if(!scope.active()||secondaryHistory.loading||append&&(!secondaryHistory.loaded||secondaryHistory.before===null))return;
  const current=scope.begin("secondary-history");secondaryHistory.loading=true;secondaryHistory.error=null;renderFn?.();
  try{
    const info=await invoke("get_wallet_info");if(!current())return;
    if(!info?.address)throw Error("Wallet unavailable");const wallet=toSdk3Address(info.address);
    const base=append?secondaryHistory:{...createTradeHistoryState(),filter:secondaryHistory.filter};
    const page=await invoke("get_secondary_history",{before:append?base.before:null,until:append?base.until:null});if(!current())return;
    secondaryHistory={...mergeTradeHistoryPage(page,base,wallet,toSdk3Address),filter:secondaryHistory.filter};
  }catch{if(current())secondaryHistory.error=true;}
  finally{if(current()){secondaryHistory.loading=false;renderFn?.();}}
}

async function loadSecondaryPositions(renderFn, scope, sold, append=false) {
  if(currentTab==="secondary")return loadWebSecondaryPositions(renderFn,scope,sold,append);
  const section=sold?"history":"positions",state=secondaryPositionPages[section];
  if (!scope.active() || (sold ? secondarySoldLoading : secondaryPositionsLoading) || state.moreLoading
      || (append && (state.total===null || state.cursor===null || state.stale))) return;
  const current = scope.begin(sold ? "secondary-sold" : "secondary-positions");
  if (append) {state.moreLoading=true;state.moreError=null;}
  else if (sold) { secondarySoldLoading = true; secondarySoldError = null; }
  else { secondaryPositionsLoading = true; secondaryPositionsError = null; }
  if (renderFn) renderFn();
  try {
    const info=await invoke("get_wallet_info");
    if (!current()) return;
    if (!info?.address) throw new Error("Wallet unavailable");
    const wallet=toSdk3Address(info.address);
    const response = await invoke("get_user_trading_page", {sold,beforeIndex:append?state.cursor:null,historyTotal:append?state.total:null,limit:20});
    if (!current()) return;
    const merged=mergePositionPage(response,append?(sold?secondarySoldPositions:secondaryPositions):[],append?state:createPositionPageState(),wallet,sold,toSdk3Address);
    if (sold) secondarySoldPositions = merged.positions;
    else secondaryPositions = merged.positions;
    const {positions:_,...progress}=merged;
    Object.assign(state,progress,{moreError:null,stale:false});
  } catch (error) {
    if (!current()) return;
    if (append) {state.moreError=String(error);state.stale=/POSITION_HISTORY_CHANGED|Invalid position page/.test(String(error));}
    else {
      Object.assign(state,createPositionPageState());
      if (sold) { secondarySoldError = String(error); secondarySoldPositions = []; }
      else { secondaryPositionsError = String(error); secondaryPositions = []; }
    }
  } finally {
    if (current()) {
      state.moreLoading=false;
      if (sold) secondarySoldLoading = false;
      else secondaryPositionsLoading = false;
      if (renderFn) renderFn();
    }
  }
}

async function loadSecondaryListings(renderFn, scope, append = false) {
  if(currentTab==="secondary")return loadWebSecondaryListings(renderFn,scope,append);
  if (!scope.active() || secondaryLoading || secondaryMoreLoading || (append && (secondaryCursor === null || secondaryStale))) return;
  const current = scope.begin("secondary");
  if (append) { secondaryMoreLoading = true; secondaryMoreError = null; }
  else { secondaryLoading = true; secondaryError = null; }
  const offset = append ? secondaryCursor : 0;
  const revision = append ? secondaryRevision : null;
  if (renderFn) renderFn();
  let added = [];
  try {
    const page = await invoke("get_active_secondary_listings", {offset,limit:20,expectedRevision:revision});
    if (!current()) return;
    const merged = mergeSecondaryPage(page, append ? secondaryListings : [], offset, revision);
    secondaryListings = merged.listings;
    secondaryListingsTotal = merged.total;
    secondaryCursor = merged.cursor;
    secondaryRevision = merged.revision;
    secondaryStale = false;
    added = page.listings;
  } catch (error) {
    if (!current()) return;
    if (append) { secondaryMoreError = String(error); secondaryStale = /SECONDARY_INDEX_CHANGED/.test(String(error)); }
    else { secondaryError = String(error); secondaryListings = []; }
  } finally {
    if (current()) {
      secondaryLoading = false;
      secondaryMoreLoading = false;
      if (renderFn) renderFn();
    }
  }
  if (!current()) return;
  const sellers = [...new Set(added.map(item => toSdk3Address(item.seller)).filter(Boolean))]
    .filter(addr => !(addr in sellerNameCache));
  for (const addr of sellers) {
    try {
      const walletName = await invoke("get_wallet_name", {pnAddress:addr});
      if (!current()) return;
      sellerNameCache[addr] = typeof walletName === "string" ? walletName.trim() : "";
    } catch {
      if (!current()) return;
      sellerNameCache[addr] = "";
    }
    if (renderFn) renderFn();
  }
}

// returnTo — куда вернуть по кнопке «Назад» на экране события (см. market-event.js).
// Без него экран события всегда возвращал в маркет на вкладку «События», даже если
// пользователь пришёл из «Вторички» — и тот оказывался не там, откуда уходил.
async function openEventById(eventId, returnTo, scope) {
  const current = scope.begin("open-event");
  if (!current()) return;
  const local = chainEvents && chainEvents.find((e) => Number(e.id) === Number(eventId));
  if (local) {
    navigateTo("market-event", { event: local, returnTo });
    return;
  }
  try {
    const raw = await invoke("get_market_event", { eventId: Number(eventId) });
    if (!current()) return;
    navigateTo("market-event", { event: mapBlockchainEvent(raw), returnTo });
  } catch { /* Stay on this screen when the event cannot be read. */ }
}

// Load a bounded page; append keeps old records and the exclusive ID cursor.
// onInitialLoad — вызывается ОДИН раз после первичной загрузки событий (до имён кошельков)
async function enrichCatalogNames(items, renderFn, current) {
    // Асинхронно подгружаем имена кошельков и рейтинг для всех создателей (в фоне)
    const uniqueAddresses = [...new Set(items.map(e => e.creatorAddress || e.creator).filter(Boolean).map(toSdk3Address))];
    for (const addr of uniqueAddresses) {
      // Запрашиваем имя кошелька и статистику параллельно
      const [nameResult, statsResult] = await Promise.allSettled([
        invoke("get_wallet_name", { pnAddress: addr }),
        invoke("get_creator_stats",  { pnAddress: addr }),
      ]);

      if (!current()) return;
      const walletName = nameResult.status  === "fulfilled" ? nameResult.value  : null;
      const stats       = statsResult.status === "fulfilled" ? statsResult.value : null;

      const displayName = (typeof walletName === "string" && walletName.trim()) ? walletName.trim() : null;
      const score       = stats ? (stats.reputation || 0) : 0;

      // Обновляем creator во всех событиях этого создателя
      chainEvents.forEach(ev => {
        if (toSdk3Address(ev.creator) === addr || toSdk3Address(ev.creatorAddress) === addr) {
          ev.creatorAddress = toSdk3Address(addr);
          ev.creator = {
            name:    displayName || shortAddress(addr, 12, 8),   // имя кошелька или SDK 3.0 адрес
            score,                          // реальный рейтинг из контракта
            address: toSdk3Address(addr),
            stats,                          // полная статистика (для профиля)
          };
        }
      });
      renderFn(); // перерисовываем после каждого создателя
    }

    // Аналогично — имена оппонентов в опубликованных частных пари. Раньше
    // резолвился только creator, оппонент всегда показывался сырым адресом
    // (ev.opponent), даже если у него было заданное имя кошелька.
    const uniqueOpponents = [...new Set(items.map(e => e.opponent).filter(Boolean).map(toSdk3Address))];
    for (const addr of uniqueOpponents) {
      const nameResult = await invoke("get_wallet_name", { pnAddress: addr }).catch(() => null);
      if (!current()) return;
      const displayName = (typeof nameResult === "string" && nameResult.trim()) ? nameResult.trim() : shortAddress(addr, 12, 8);
      chainEvents.forEach(ev => {
        if (ev.opponent && toSdk3Address(ev.opponent) === addr) {
          ev.opponentName = displayName;
        }
      });
      renderFn();
    }
}

async function loadChainEvents(renderFn, onInitialLoad, scope, append = false) {
  if (!scope.active() || chainLoading || catalogMoreLoading || (append && !catalogHasMore)) return;
  const current = scope.begin("events");
  if (!current()) return;
  if (append) { catalogMoreLoading = true; catalogMoreError = null; }
  else { chainLoading = true; chainError = null; }
  const before = append ? catalogCursor : null;
  renderFn();
  try {
    const page = await invoke("get_market_events_page", { beforeId: before, limit: 20 });
    if (!current()) return;
    const merged = mergeMarketPage(page, append ? chainEvents : [], before, mapBlockchainEvent);
    chainEvents = merged.events;
    catalogCursor = merged.cursor;
    catalogHasMore = merged.hasMore;
    catalogMoreLoading = false;

    chainLoading = false;
    renderFn(); // показываем события с адресами пока грузятся имена кошельков

    // Signal that the page is available before optional name enrichment.
    if (onInitialLoad) onInitialLoad();

    await enrichCatalogNames(chainEvents.filter(event=>typeof event.creator!=="object" || event.opponent&&!event.opponentName), renderFn, current);
  } catch(e) {
    if (!current()) return;
    if (append) { catalogMoreError = String(e); catalogMoreLoading = false; }
    else { chainError = String(e); if(!window.__webEventsMode || !Array.isArray(chainEvents))chainEvents = []; }
    chainLoading = false;
    renderFn();
    if (onInitialLoad) onInitialLoad(); // сигнализируем даже при ошибке
  }
}

// Load wallet-indexed events and exact current/sold positions after the wallet address is known.
async function loadMyBets(renderFn, scope, append = false) {
  if(currentTab==="my")return loadWebProfilePersonal(renderFn,scope,append);
  if (!scope.active() || personalLoading || !userAddress || (append && !personalHasMore)) return;
  const current = scope.begin("personal");
  const address = userAddress;
  const before = append ? personalCursor : null;
  personalLoading = true;
  if (append) personalMoreError = null;
  else { personalError = null; myBetsError = null; }
  if (renderFn) renderFn();
  try {
    const page = await invoke("get_market_personal_page", {beforeId: before, limit: 20});
    if (!current()) return;
    if (toSdk3Address(page?.wallet) !== address) throw new Error("Personal page belongs to another wallet");
    const merged = mergeMarketPage(page, append ? personalEvents : [], before, mapBlockchainEvent);
    const caches = personalPageCaches(merged.added, page.positions);
    personalEvents = merged.events;
    personalCursor = merged.cursor;
    personalHasMore = merged.hasMore;
    window.__marketMyBetsCache = {...(append ? window.__marketMyBetsCache : {}), ...caches.mine};
    window.__marketSoldCache = {...(append ? window.__marketSoldCache : {}), ...caches.sold};
  } catch (error) {
    if (!current()) return;
    if (append) personalMoreError = String(error);
    else { personalError = String(error); myBetsError = String(error); }
  } finally {
    if (current()) {
      personalLoading = false;
      if (renderFn) renderFn();
    }
  }
}

// Загрузить входящие приглашения на частное пари из блокчейна.
// Не зависит от chainEvents/userAddress в JS — адрес кошелька берётся
// Rust-командой из самого WalletManager (см. lib.rs get_private_invitation_ids).
// Красный бейдж со счётчиком входящих приглашений (для вкладки «Моё»).
// Пустая строка, если приглашений нет.
function incomingBadgeHtml() {
  const n = currentTab==="my"&&webProfileInvitationCount!==null?webProfileInvitationCount:(window.__marketIncomingCache||[]).length;
  if (n <= 0) return "";
  return `<span style="position:absolute;top:-4px;right:-6px;background:#ff5252;color:#fff;
    font-size:9px;font-weight:700;width:14px;height:14px;border-radius:50%;
    display:flex;align-items:center;justify-content:center;">${n}</span>`;
}

async function loadIncomingInvitations(renderFn, scope) {
  if(currentTab==="my")return loadWebProfileInvitations(renderFn,scope);
  if (!scope.active() || incomingLoading) return;
  const current = scope.begin("incoming");
  incomingError = null;
  incomingLoading = true;
  if (renderFn) renderFn();
  try {
    const ids = [];
    let total = null, offset = 0;
    do {
      const page = await invoke("get_private_invitation_ids", { offset, limit: 50 });
      if (!current()) return;
      if (!Array.isArray(page?.ids) || !Number.isSafeInteger(page.total) || page.total < 0 || page.total > 10000
          || page.ids.length !== Math.min(50, Math.max(0, page.total-offset))) throw new Error("Invalid invitation page");
      if (total === null) total = page.total;
      if (page.total < total) throw new Error("Invitation history changed; refresh");
      const chunk = page.ids.slice(0,total-offset);
      if (chunk.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set([...ids,...chunk]).size !== ids.length+chunk.length) throw new Error("Invalid invitation IDs");
      ids.push(...chunk);offset += chunk.length;
    } while (offset < total);
    const list = [];
    for (const id of ids) {
      const ev = await invoke("get_market_event", { eventId: Number(id) });
      if (!current()) return;
      // Список ID хранит историю: оставляем только приглашения, ещё ожидающие ответа.
      const availability = incomingInvitationAvailability(ev, Math.floor(Date.now() / 1000));
      if (!availability.visible) continue;
      const creatorAddr = toSdk3Address(ev.creator);
      let fromUser  = shortAddress(creatorAddr, 12, 8);
      let fromScore = 0;
      try {
        const walletName = await invoke("get_wallet_name", { pnAddress: creatorAddr });
        if (!current()) return;
        if (typeof walletName === "string" && walletName.trim()) fromUser = walletName.trim();
      } catch { /* нет имени — оставляем короткий адрес */ }
      if (!current()) return;
      try {
        const stats = await invoke("get_creator_stats", { pnAddress: creatorAddr });
        if (!current()) return;
        fromScore = stats?.reputation || 0;
      } catch { /* нет статистики — оставляем 0 */ }
      if (!current()) return;
      const creatorIdx  = ev.creator_outcome || 1;
      const opponentIdx = creatorIdx === 1 ? 2 : 1;
      list.push({
        id:              String(ev.id),
        canAccept:       availability.accept,
        title:           ev.title,
        fromUser,
        fromScore,
        // Ставка создателя в приватном пари лежит в private_pool, а НЕ в
        // creator_deposit (у приватных событий creatorDeposit=0 по контракту —
        // из-за этого карточка раньше показывала "Его ставка: 0.0000 NACKL").
        amount:          ev.private_pool,
        // Подтверждение получает точную сумму отдельным свежим запросом;
        // округлённое private_pool используется только в карточке списка.
        outcomes:        ev.outcomes || [],
        creatorOutcome:  ev.outcomes?.[creatorIdx - 1]  || `Исход ${creatorIdx}`,
        opponentOutcome: ev.outcomes?.[opponentIdx - 1] || `Исход ${opponentIdx}`,
        // 31.07.2026, Шаг 5 мультитокена: токен пари — оппонент обязан
        // прислать ставку в нём же (контракт: acceptInvitation, _eventTokenOf).
        betToken:        ev.bet_token || 1,
      });
    }
    window.__marketIncomingCache = list;
  } catch (error) {
    if (!current()) return;
    incomingError = String(error);
    window.__marketIncomingCache = null;
  } finally {
    if (current()) {
      incomingLoading = false;
      if (renderFn) renderFn();
    }
  }
}

// История событий теперь берётся из chainEvents (завершённые/отменённые)
// loadMyHistory удалена — транзакции PN доступны в разделе "Кошелёк → История переводов"

// Navigation and queries stay transient; filter choices survive app restarts.
let savedMarketFilters = readMarketFilters();
let currentTab     = "events";
let currentSpecial = savedMarketFilters.special;       // "top" | "new" | "deadline" | "" (нет выбора)
let currentCat     = savedMarketFilters.category;
// Выпадающая панель "Фильтр" на вкладке "События" (категория/статус/токен спрятаны внутрь)
let filterPanelOpen   = savedMarketFilters.panelOpen;
let filterSectionOpen = {...savedMarketFilters.sections};
let myBetsSubtab   = "menu";
let personalFilterOpen = {bets:false,events:false,history:false};
let secondarySubtab = "menu";
let searchQuery    = "";       // поиск по названию / #ID
let statusFilter   = savedMarketFilters.status; // "active"|"all"|"disputed"|"finished"|"refund"
// 18.07.2026: тот же набор статусов, что и в "События", но отдельное состояние
// для каждой вкладки "Моё" — иначе переключение фильтра в одной вкладке молча
// портило бы другую (общая переменная statusFilter только для "События").
let personalView = restorePersonalFilters();
let personalViewWallet = null;
let selectPersonalLists = createPersonalListSelector(value=>toSdk3Address(value));
let marketListViews = createMarketListViews();
let selectCatalogEvents = createMarketCatalogSelector();
let sortBy         = savedMarketFilters.sort; // "newest"|"pool"|"deadline"|"participants"
let tokenFilter    = savedMarketFilters.token;    // "all"|"1"(NACKL)|"2"(SHELL)|"3"(USDC) — фильтр по валюте ставок события
let searchVisible  = false;    // поле поиска показано/скрыто
function restorePersonalFilters() {
  const state = createPersonalViewState();
  for (const section of ['bets','events','history']) state[section].status = savedMarketFilters.personal[section];
  return state;
}
function persistMarketFilters() {
  savedMarketFilters = saveMarketFilters({version:1, category:currentCat, status:statusFilter, token:tokenFilter,
    sort:sortBy, special:currentSpecial, panelOpen:filterPanelOpen, sections:filterSectionOpen,
    personal:Object.fromEntries(['bets','events','history'].map(section => [section,personalView[section].status]))});
}
let secondaryLoading = false;
let secondaryError = null;
let secondaryListings = [];
let secondaryListingsTotal = 0;
let secondaryCursor = null;
let secondaryRevision = null;
let secondaryMoreLoading = false;
let secondaryMoreError = null;
let secondaryStale = false;
let secondaryPositionsLoading = false;
let secondaryPositionsError = null;
let secondarySoldLoading = false;
let secondarySoldError = null;
let secondaryPositions = [];
let secondarySoldPositions = [];
let secondaryHistory=createTradeHistoryState();
let secondaryPositionPages = {positions:createPositionPageState(),history:createPositionPageState()};
let sellerNameCache = {}; // адрес (SDK 3.0) → имя кошелька продавца, для карточек вторички

// Фильтр по валюте ставок события (план §28.4/§28.6, добавлено 01.08.2026).
// "all" — без ограничения; иначе сравнивается с ev.bet_token (1=NACKL/2=SHELL/3=USDC,
// отсутствие поля = NACKL, см. market-data.js).
const TOKEN_FILTER_ITEMS = [
  { id: "all", label: "Все токены" },
  { id: "1",   label: "NACKL" },
  { id: "2",   label: "SHELL" },
  { id: "3",   label: "USDC" },
];

/** Один сворачиваемый раздел внутри выпадающей панели "Фильтр" (категория/статус/токен). */
function renderFilterSection(key, title, activeLabel, chipsHtml) {
  const isOpen = filterSectionOpen[key];
  return `
    <div style="border-top:1px solid #1e1e1e;">
      <button class="filter-section-header" data-filter-section="${key}"
        style="display:flex; align-items:center; width:100%; box-sizing:border-box; background:none; border:none;
               color:#e0e0e0; font-size:13px; padding:10px 16px; cursor:pointer; text-align:left; gap:8px;">
        <span>${title}</span>
        <span style="color:#00e676; font-size:12px; font-weight:500;">${activeLabel}</span>
        <span style="margin-left:auto; color:#666; font-size:11px;">${isOpen ? "▲" : "▼"}</span>
      </button>
      <div class="category-scroll" style="display:${isOpen ? "flex" : "none"}; padding-top:0;">${chipsHtml}</div>
    </div>
  `;
}

// 31.07.2026, Шаг 5 мультитокена: symbol теперь обязательный по смыслу —
// раньше формат всегда предполагал NACKL, а строка с блокчейна (уже
// отформатированная Rust-бекендом) вообще не несла единицу измерения.
function formatPool(val, symbol = "NACKL") {
  if (!val) return `0 ${symbol}`;
  if (typeof val === "string") return `${val} ${symbol}`; // число уже верное, единицу добавляем сами
  if (val >= 1000) return (val / 1000).toFixed(1) + "k " + symbol;
  return val.toFixed(0) + " " + symbol;
}

// 31.07.2026, Шаг 5 мультитокена: раньше делили жёстко на 1e9 — у USDC 6
// знаков, а не 9, суммы отображались бы в 1000 раз меньше настоящих.
function formatNanoAmount(nano, symbol = "NACKL") {
  try {
    if (!["NACKL", "SHELL", "USDC"].includes(symbol)) throw new Error("Unknown currency");
    return `${formatTokenAmount(nano, symbol === "USDC" ? 6 : 9)} ${symbol}`;
  } catch { return getMarketLocale() === "ru" ? "Не удалось проверить сумму" : "Could not verify the amount"; }
}

function marketStatusFromCode(code) {
  const statuses = getMarketLocale() !== "ru"
    ? {1:"Open",2:"Waiting for opponent",3:"Result review",4:"Dispute",5:"Finished",6:"Cancelled",7:"Paused"}
    : {1:"Открыто",2:"Ожидается вторая сторона",3:"Проверка результата",4:"Спор",5:"Завершено",6:"Отменено",7:"Приостановлено"};
  return statuses[code] || (getMarketLocale() !== "ru" ? "Unknown" : "Неизвестно");
}

// Вычислить "Осталось: Xд Yч Zм" до дедлайна (для mock используем дату из строки dd.mm.yyyy + время hh:mm UTC)






// Показывает медальный ранг создателя (всегда, у всех)
function renderBadge(score) {
  const rank = getRank(score);
  return `<span class="ev-badge" style="color:${rank.color}; border-color:${rank.color}33;">${rank.emoji} ${getMarketLocale() === "ru" ? rank.label : ({"Даймонд":"Diamond", "Золото":"Gold","Серебро":"Silver","Бронза":"Bronze"}[rank.label] || rank.label)}</span>`;
}



// Форматирует дату создания "dd.mm.yyyy hh:mm" → "25 мая, 18:30"
// (время необязательно — старые строки без времени тоже поддерживаются)


function renderEventCard(ev) {
  const locale = getMarketLocale();
  const text = marketCatalogText(locale);
  const phase = marketCardPhase(ev, Math.floor(Date.now() / 1000));
  const escape = escapeMarketText;
  const raw = ev._raw || {};
  const creator = ev.creator && typeof ev.creator === "object" ? ev.creator : {};
  const ownEvent = Boolean(userAddress && toSdk3Address(ev.creatorAddress || creator.address || ev.creator) === userAddress);
  const ownPrivate = Boolean(userAddress && raw.is_private === true && toSdk3Address(ev.opponent || raw.opponent) === userAddress);
  const hasPosition = Boolean(window.__marketMyBetsCache?.[ev.id]?.positions?.length);
  const role = ownEvent ? text.creator : ownPrivate ? text.opponent : hasPosition ? text.positions : "";
  const action = ownEvent && phase === "result" && raw.is_private === false ? text.announce
    : (ownEvent || ownPrivate) && phase === "betting" ? text.follow : text.actions[phase];
  const shownStatus = ({betting: "active", result: "closed", timeout: "closed", finalize: "cooling", agreement: "closed", unknown: "frozen"})[phase] || phase;
  const category = raw.is_private === true ? text.private : (text.categories[ev.category] || text.other);
  const creatorAddress = creatorKey(marketEventCreator(ev)), favorite = isFavorite(creatorAddress);
  const star = creatorAddress && !ownEvent ? `<button type="button" class="ev-fav${favorite ? " active" : ""}" data-fav="${creatorAddress}" aria-pressed="${favorite}" title="${favorite ? text.favoriteRemove : text.favoriteAdd}" aria-label="${favorite ? text.favoriteRemove : text.favoriteAdd}">${favorite ? "★" : "☆"}</button>` : "";
  const likes = likesOf(ev.id), liked = likedByMe(ev.id);
  const heart = phase === "betting" && !liked
    ? `<button type="button" class="ev-like" data-like="${escape(ev.id)}" title="${text.like}" aria-label="${text.like}">♡ ${likes}</button>`
    : likes > 0 || liked ? `<span class="ev-like${liked ? " active" : ""}" title="${liked ? text.likeDone : ""}">${liked ? "❤" : "♡"} ${likes}</span>` : "";
  const creatorLine = creator.name ? `<div class="ev-card-creator">${escape(creator.name)}${star}
    ${raw.is_private === true && ev.opponent ? ` · ${escape(ev.opponentName || shortAddress(ev.opponent, 12, 8))}` : ""}</div>` : "";
  return `
    <div class="ev-card market-event-summary" data-evid="${escape(ev.id)}" data-title="${escape((ev.title || "").toLowerCase())}" role="button" tabindex="0">
      <div class="ev-card-top">
        <span class="ev-status ev-status-${shownStatus}">${text.phases[phase]}</span>
        <span class="market-event-currency">${escape(tokenSymbol(ev.bet_token))}</span>
      </div>
      <div class="ev-card-title" lang="en">${escape(ev.title)}</div>
      ${creatorLine}
      <div class="ev-card-meta">#${escape(ev.id)} · ${escape(category)} · ${text.bets}: ${escape(ev.participants ?? "—")}</div>
      <div class="market-event-pool"><span>${text.pool}: ${escape(formatPool(ev.pool, tokenSymbol(ev.bet_token)))}</span>${heart}</div>
      <dl class="market-event-deadlines">
        <div><dt>${text.betsClose}</dt><dd>${escape(marketDeadlineText(raw.betting_deadline, locale))}</dd></div>
        <div><dt>${text.eventEnds}</dt><dd>${escape(marketDeadlineText(raw.deadline, locale))}</dd></div>
      </dl>
      ${role ? `<div class="market-event-role">${role}</div>` : ""}

    </div>`;
}

function getFilteredEvents() {
  return selectCatalogEvents(chainEvents, {
    status: statusFilter, category: currentCat, token: tokenFilter,
    special: currentSpecial, sort: sortBy, search: searchQuery,
    likesOf, isFavorite, communityRevision: community().revision,
  }, Math.floor(Date.now() / 1000));
}

function catalogResultKey() {return JSON.stringify([statusFilter,currentCat,tokenFilter,currentSpecial,sortBy,searchQuery,currentSpecial==="liked"||currentSpecial==="favorites"?community().revision:0]);}
function catalogResultPage(events=getFilteredEvents()) {return marketResultPage(events,"catalog",marketListViews,catalogResultKey());}
function catalogFooter() {
  if(chainEvents===null || chainError)return "";
  return marketPageFooter({loading:catalogMoreLoading || catalogHasMore&&!catalogMoreError&&!catalogResultPage().hasMore,
    error:catalogMoreError,hasMore:catalogResultPage().hasMore,count:chainEvents.length,complete:!catalogHasMore,filtered:true},"catalog",getMarketLocale());
}

function buildCatalogCards(events) {
  const filter=catalogResultKey(),page=catalogResultPage(events);
  if(!events.length&&chainEvents?.length&&!searchQuery.trim()&&(currentSpecial==="liked"||currentSpecial==="favorites")){
    const text=marketCatalogText(getMarketLocale()),liked=currentSpecial==="liked";
    return `<div class="market-list-state" role="status"><strong>${liked?text.noLikes:text.noFavorites}</strong><p>${liked?text.noLikesHint:text.noFavoritesHint}</p></div>`;
  }
  if (!chainLoading && (!chainError || window.__webEventsMode&&chainEvents?.length) && chainEvents!==null) {
    const cards=renderMarketListWindow(page.rows,"catalog",marketListViews,getMarketLocale(),renderEventCard,filter);
    if (events.length) return cards;
  }
  return marketCatalogListHtml({events:chainEvents,loading:chainLoading || window.__webEventsMode&&!!chainError&&!chainEvents?.length || !events.length&&catalogHasMore&&!catalogMoreError,error:window.__webEventsMode?null:chainError,filtered:page.rows,hasMore:page.hasMore},renderEventCard,getMarketLocale());
}
function buildEventsTab(special, category) {
  const text = marketCatalogText(getMarketLocale());
  const events = getFilteredEvents();
  const specialLabels = {top: text.popular, new: text.recent, deadline: text.closing, liked: text.liked, favorites: text.favorites};
  const specialChips = ["top", "new", "deadline", "liked", "favorites"].map(id =>
    `<button class="category-chip ${special === id ? "active" : ""}" data-special="${id}" aria-pressed="${special === id}">${specialLabels[id]}</button>`).join("");
  const catChips = CATEGORIES.map(c =>
    `<button class="category-chip ${c.id === category ? "active" : ""}" data-cat="${c.id}" aria-pressed="${c.id === category}">${CAT_EMOJI[c.id] || ""} ${text.categories[c.id]}</button>`).join("");
  const statusChips = Object.entries(text.statuses).map(([id, label]) =>
    `<button class="category-chip ${statusFilter === id ? "active" : ""}" data-status="${id}" aria-pressed="${statusFilter === id}">${label}</button>`).join("");
  const tokenChips = TOKEN_FILTER_ITEMS.map(t =>
    `<button class="category-chip ${tokenFilter === t.id ? "active" : ""}" data-token-filter="${t.id}" aria-pressed="${tokenFilter === t.id}">${t.id === "all" ? text.allTokens : t.label}</button>`).join("");
  const sortChips = Object.entries(text.sorts).map(([id, label]) =>
    `<button class="category-chip ${sortBy === id ? "active" : ""}" data-sort="${id}" aria-pressed="${sortBy === id}">${label}</button>`).join("");
  const hasFilters = Boolean(special || category !== "all" || statusFilter !== "active" || tokenFilter !== "all" || searchQuery.trim() || sortBy !== "newest");
  const cards = buildCatalogCards(events);
  return `
    <div class="market-catalog-toolbar">
      <div class="category-scroll" id="specialScroll">${specialChips}</div>
    </div>
    <div class="market-catalog-filters">
      <button id="btnToggleFilterPanel" type="button" aria-expanded="${filterPanelOpen}">${text.filter}${hasFilters ? " •" : ""} ${filterPanelOpen ? "▲" : "▼"}</button>
      ${hasFilters ? `<button type="button" data-market-reset>${text.reset}</button>` : ""}
      <div id="searchRow" class="market-catalog-search">
        <input type="search" id="searchInput" aria-label="${text.search}" placeholder="${NARROW.matches ? text.search : text.placeholder}" value="${escapeMarketText(searchQuery)}" />
        <button id="btnSearchClear" type="button" aria-label="${text.clear}" style="display:${searchQuery ? "block" : "none"};">✕</button>
      </div>
      <button class="market-create-inline" id="btnCreate" type="button" title="${marketNavigationText(getMarketLocale()).create}"><span aria-hidden="true">＋</span><span class="market-create-text">${marketNavigationText(getMarketLocale()).create}</span></button>
      <div id="filterPanel" style="display:${filterPanelOpen ? "block" : "none"};">
        ${renderFilterSection("category", text.category, text.categories[category] || "", catChips)}
        ${renderFilterSection("status", text.status, text.statuses[statusFilter] || text.statuses.all, statusChips)}
        ${renderFilterSection("token", text.token, tokenFilter === "all" ? text.allTokens : TOKEN_FILTER_ITEMS.find(t => t.id === tokenFilter)?.label || "", tokenChips)}
        ${renderFilterSection("sort", text.sort, text.sorts[sortBy] || text.sorts.newest, sortChips)}
      </div>
    </div>
    <p data-catalog-live-status role="status" hidden></p>
    <div class="ev-list" aria-busy="${chainLoading || chainEvents === null}">${cards}</div>
    ${catalogFooter()}`;
}

function personalFooter(section) {
  return personalEvents === null || personalError ? "" : marketPageFooter({loading:personalLoading || personalHasMore&&!personalMoreError&&!personalResultPage(section).hasMore,
    error:personalMoreError,hasMore:personalResultPage(section).hasMore,count:personalEvents.length,complete:!personalHasMore,filtered:true}, "personal", getMarketLocale());
}

function getPersonalList(section) {
  return selectPersonalLists(section,{events:personalEvents,owned:window.__marketMyBetsCache,
    sold:window.__marketSoldCache,wallet:userAddress},personalView[section]);
}

function personalResultPage(section) {return marketResultPage(getPersonalList(section).rows,`my-${section}`,marketListViews,JSON.stringify(personalView[section]));}

function profileIdentityHtml() {
  const ru=getMarketLocale()==='ru',identity=profileIdentity?.wallet===userAddress?profileIdentity:null;
  const name=identity?.name || (identity?.nameLoading||userLoading ? (ru?'Загружаем имя…':'Loading name…') : (ru?'Имя недоступно':'Name unavailable'));
  const score=identity?.stats ? effectiveRating(identity.stats) : null;
  return `<section class="profile-identity-card" aria-label="${ru?'Данные профиля':'Profile details'}">
    <div class="profile-identity-label">${ru?'Имя кошелька':'Wallet name'}</div><h2 id="profileDisplayName">${escapeMarketText(name)}</h2>
    <div class="profile-identity-rating"><span>${ru?'Рейтинг':'Rating'}</span><strong id="profileRating">${score===null?(identity?.ratingLoading||userLoading?'…':'—'):`${escapeMarketText(score)}/1000`}</strong>${score===null?'':renderBadge(score)}</div>
    ${score===null&&!identity?.ratingLoading&&!userLoading?`<p class="profile-identity-note">${ru?'Рейтинг не загружен. Повторяем автоматически.':'Rating not loaded. Retrying automatically.'}</p>`:''}
  </section>`;
}

function buildMyTab(subtab) {
  const labels = marketNavigationText(getMarketLocale());
  const text = personalText(getMarketLocale());
  const incomingCount = webProfileInvitationCount??(window.__marketIncomingCache||[]).length;
  const badge = incomingCount > 0
    ? `<span style="background:#ff5252;color:#fff;font-size:10px;font-weight:700;
         padding:1px 5px;border-radius:8px;margin-left:4px;">${incomingCount}</span>`
    : "";
  if (subtab === "menu") return `${profileIdentityHtml()}<div class="secondary-menu profile-menu" aria-label="${labels.my}">
    ${[['bets',labels.bets],['events',labels.created],['incoming',labels.incoming],['history',labels.history]].map(([section,label])=>`<button class="secondary-menu-action profile-menu-action" type="button" data-sub="${section}"><span class="profile-menu-label">${label}${section==='incoming'?badge:''}</span><span aria-hidden="true">›</span></button>`).join('')}
  </div>`;
  const subtabsHtml = labels[subtab + "Hint"] ? `<p class="market-section-hint">${labels[subtab + "Hint"]}</p>` : "";

  let body = "";
  // Personal sections use wallet indexes independently of the public catalog.
  // If their first page cannot be read, show an error instead of an empty list.
  // (personalError; subsequent page failures are shown by the footer.)
  // а не молчаливое "у вас пока нет..." — раньше отличить "правда нет" от
  // "не достучались до сети" здесь было невозможно (разбор 02.08.2026).
  // "Входящие" не тронуты — у них свой источник данных (__marketIncomingCache).
  if (personalError && !personalEvents?.length && (subtab === "bets" || subtab === "events" || subtab === "history")) {
    const en = getMarketLocale() !== "ru";
    body = `
      <div role="alert" style="background:#1a0a0a; border:1px solid #ff5252; border-radius:10px;
                  padding:10px 14px; margin:12px 0; font-size:13px; color:#ff5252;">
        ${personalHistoryErrorText(personalError,getMarketLocale())}
        <button type="button" data-market-retry>${en ? "Retry" : "Повторить"}</button>
      </div>`;
  } else if (subtab !== "incoming" && (userLoading || userReadError)) {
    const en = getMarketLocale() !== "ru";
    body = userLoading
      ? `<p role="status">${en ? "Loading your wallet…" : "Загружаем ваш кошелёк…"}</p>`
      : `<div role="alert">${en ? "Could not read your wallet. Refresh to try again." : "Не удалось прочитать кошелёк. Обновите список."}
          <button type="button" data-market-retry>${en ? "Retry" : "Повторить"}</button></div>`;
  } else if (subtab !== "incoming" && personalEvents === null && !personalError) {
    body = `<p role="status">${getMarketLocale() !== "ru" ? "Loading your events…" : "Загружаем ваши события…"}</p>`;
  } else if (myBetsError && !personalEvents?.length && (subtab === "bets" || subtab === "history")) {
    body = `<div style="background:#1a0a0a; border:1px solid #ff5252; border-radius:10px;
                        padding:10px 14px; margin:12px 0; font-size:13px; color:#ff5252;">
      ${getMarketLocale() === "ru" ? "Не удалось проверить позиции и продажи." : "Could not check positions and sales."}<button type="button" data-market-retry>${text.retry}</button>
    </div>`;
  } else if (subtab === "incoming") {
    if (incomingError && !window.__marketIncomingCache?.length) {
      const en = getMarketLocale() !== "ru";
      body = `<div role="alert" style="padding:24px 0; color:#ff5252;">
        ${en ? "Could not load invitations. Try again." : "Не удалось загрузить приглашения. Повторите попытку."}
        <button type="button" data-incoming-retry>${en ? "Retry" : "Повторить"}</button>
      </div>`;
    } else if (window.__marketIncomingCache === null || incomingLoading&&!window.__marketIncomingCache?.length) {
      body = `<div style="text-align:center; padding:40px 0; color:#555; font-size:14px;">
        ⏳ ${text.incomingLoading}
      </div>`;
    } else if (!window.__marketIncomingCache.length) {
      renderMarketListWindow([],"my-incoming",marketListViews,getMarketLocale(),()=> "");
      body = `<div style="text-align:center; padding:40px 0; color:#555; font-size:14px;">
        ${text.incomingEmpty}
      </div>`;
    } else {
      body = renderMarketListWindow(window.__marketIncomingCache,"my-incoming",marketListViews,getMarketLocale(),b => {
        const rank = getRank(b.fromScore);
        const inviteSymbol = tokenSymbol(b.betToken);
        return `
          <div class="incoming-bet-card" data-inviteid="${escapeMarketText(b.id)}">
            <div style="display:flex; align-items:center; gap:8px; margin-bottom:10px;">
              <span style="background:#ffd600; color:#000; font-size:11px; font-weight:700;
                padding:2px 8px; border-radius:6px;">⚡ ${text.invite}</span>
            </div>
            <div style="font-size:14px; font-weight:600; color:#e0e0e0; margin-bottom:6px;">${escapeMarketText(b.title)}</div>
            <div style="font-size:13px; color:#888; margin-bottom:6px;">
              ${text.from}: ${escapeMarketText(b.fromUser)}
              <span style="color:${rank.color}; margin-left:4px;">${rank.emoji} ${getMarketLocale() === "ru" ? rank.label : ({"Даймонд":"Diamond", "Золото":"Gold","Серебро":"Silver","Бронза":"Bronze"}[rank.label] || rank.label)}</span>
            </div>
            <div style="font-size:12px; color:#555; margin-bottom:3px;">
              ${text.theirStake}: <b style="color:#e0e0e0;">${escapeMarketText(b.amount)} ${inviteSymbol}</b> ${text.on} «${escapeMarketText(b.creatorOutcome)}»
            </div>
            <div style="font-size:12px; color:#aaa; margin-bottom:12px;">
              ${text.yourOutcome}: «<b style="color:#00e676;">${escapeMarketText(b.opponentOutcome)}</b>»
              — ${text.equalStake}: <b style="color:#e0e0e0;">${escapeMarketText(b.amount)} ${inviteSymbol}</b>
            </div>
            <div style="display:flex; gap:10px;">
              ${b.canAccept === true ? `<button class="btn-primary" style="flex:1; padding:10px; font-size:13px;"
                data-accept="${escapeMarketText(b.id)}">✓ ${text.accept}</button>` : `<span style="flex:1; font-size:12px; color:#888;">${text.acceptClosed}</span>`}
              <button class="btn-secondary" style="flex:1; padding:10px; font-size:13px;"
                data-decline="${escapeMarketText(b.id)}">✕ ${text.decline}</button>
            </div>
          </div>
        `;
      });
    }
  } else if (subtab === "bets") {
    if (window.__marketMyBetsCache === null || myBetsLoading) body = `<p role="status">${text.loading}</p>`;
    else {
      const {total} = getPersonalList("bets"),{rows}=personalResultPage("bets");
      body = renderMarketListWindow(rows,"my-bets",marketListViews,getMarketLocale(),b => {
        const statusColor = b.eventStatus === "active" ? "#00e676" : b.eventStatus === "cooling" ? "#ffc107" : "#888";
        const outcomes = b.positions.map(position => `<div class="market-personal-outcome"><span>${text.outcome}: <b>«${escapeMarketText(position.outcomeLabel)}»</b></span><span>${escapeMarketText(position.amount)} ${tokenSymbol(b.betToken)}</span></div>`).join("");
        return `<div class="my-bet-card" data-evid="${escapeMarketText(b.eventId)}" role="button" tabindex="0">
          <div class="market-personal-title">${escapeMarketText(b.eventTitle)}</div>${outcomes}
          <div style="text-align:right; margin-top:4px;"><span style="font-size:11px; color:${statusColor};">${text.statusLabels[b.eventStatus] || text.loading}</span></div>
        </div>`;
      },JSON.stringify(personalView.bets)) || personalEmpty(subtab,personalView.bets,false,total>0,getMarketLocale(),personalHasMore&&!personalMoreError);
    }
  } else if (subtab === "events") {
    const {total} = getPersonalList("events"),{rows}=personalResultPage("events");
    body = renderMarketListWindow(rows,"my-events",marketListViews,getMarketLocale(),renderEventCard,JSON.stringify(personalView.events)) || personalEmpty(subtab,personalView.events,false,total>0,getMarketLocale(),personalHasMore&&!personalMoreError);
  } else if (subtab === "history") {
    const owned = window.__marketMyBetsCache || {},sold = window.__marketSoldCache || {};
    const {total} = getPersonalList("history"),{rows}=personalResultPage("history");
    body = renderMarketListWindow(rows,"my-history",marketListViews,getMarketLocale(),event => `<div class="market-personal-history-row" data-ev-id="${escapeMarketText(event.id)}" role="button" tabindex="0">
      <div class="market-personal-title"><span>${text.statusLabels[event.status] || text.loading} · #${escapeMarketText(event.id)}</span><strong>${escapeMarketText(event.title)}</strong>
        ${marketHistoryResultLine(event,owned[event.id],sold[event.id],getMarketLocale())}</div>
      <div class="market-personal-pool">${event.pool ? `${escapeMarketText(event.pool)} ${tokenSymbol(event.bet_token)}` : ""}</div>
    </div>`,JSON.stringify(personalView.history))
      || personalEmpty(subtab,personalView.history,false,total>0,getMarketLocale(),personalHasMore&&!personalMoreError);
  }

  if(subtab==="history")body='<div id="profileArchiveHistory"></div>'+body;
  return subtabsHtml + (subtab === "incoming" ? "" : personalControls(subtab,personalView[subtab],getMarketLocale(),personalFilterOpen[subtab])) + `<div class="my-content">${body}</div>` + (subtab === "incoming" ? "" : personalFooter(subtab));
}

// Форматирование даты транзакции из Unix timestamp


function buildSecondaryTab() {
  const labels = marketNavigationText(getMarketLocale());
  const text = personalText(getMarketLocale());
  if (secondarySubtab === "menu") return `
    <div class="secondary-menu" aria-label="${labels.secondary}">
      <button class="secondary-menu-action" type="button" data-secondary-sub="listings">${labels.offers}<span aria-hidden="true">›</span></button>
      <button class="secondary-menu-action" type="button" data-secondary-sub="positions">${labels.sell}<span aria-hidden="true">›</span></button>
      <button class="secondary-menu-action" type="button" data-secondary-sub="history">${labels.trades}<span aria-hidden="true">›</span></button>
    </div>`;
  const subtabs = `<p class="market-section-hint">${labels[secondarySubtab === "history" ? "tradesHint" : secondarySubtab + "Hint"]}</p>`;

  const en = getMarketLocale() !== "ru";
  const loading = secondarySubtab === "listings" ? secondaryLoading&&!secondaryListings.length : secondarySubtab === "history" ? secondaryHistory.loading&&!secondaryHistory.loaded : secondaryPositionsLoading&&!secondaryPositions.length;
  const error = secondarySubtab === "listings" ? secondaryError&&!secondaryListings.length : secondarySubtab === "history" ? secondaryHistory.error&&!secondaryHistory.loaded : secondaryPositionsError&&!secondaryPositions.length;
  if (loading) return `${subtabs}<p role="status">${en ? "Loading…" : "Загружаем…"}</p>`;
  if (error) return `${subtabs}<div role="alert">${en ? "Could not load this list. Try again." : "Не удалось загрузить этот список. Повторите попытку."}<button type="button" data-market-retry>${en ? "Retry" : "Повторить"}</button></div>`;

  if (secondarySubtab === "listings") {
    const body = renderMarketListWindow(secondaryListings,"trade-listings",marketListViews,getMarketLocale(),(item) => {
      const sellerAddr = toSdk3Address(item.seller);
      const myAddr = userAddress ? toSdk3Address(userAddress) : null;
      const own = myAddr && sellerAddr === myAddr;
      const sellerLabel = sellerNameCache[sellerAddr] || shortAddress(sellerAddr, 10, 8);
      const status = marketStatusFromCode(item.event_status_code);
      // Контракт запрещает покупку позиции на вторичке: создателю ПУБЛИЧНОГО
      // события (он же его судит — конфликт интересов) и ОБОИМ участникам
      // приватного пари (buyBet, code 353). Раньше кнопка «Купить» показывалась
      // и им — транзакция уходила, контракт молча отклонял и возвращал деньги,
      // а пользователь видел, что «ничего не произошло».
      const creatorAddr  = item.event_creator  ? toSdk3Address(item.event_creator)  : "";
      const opponentAddr = item.event_opponent ? toSdk3Address(item.event_opponent) : "";
      const isCreator  = myAddr && creatorAddr  && creatorAddr  === myAddr;
      const isOpponent = myAddr && opponentAddr && opponentAddr === myAddr;
      const blockedByRole = item.event_is_private ? (isCreator || isOpponent) : isCreator;
      const open = item.event_status_code === 1 && item.event_deadline > Math.floor(Date.now()/1000);
      const canBuy = Boolean(myAddr) && !own && !blockedByRole && open && !secondaryStale;
      const blockReason = item.event_is_private
        ? (en ? "Participants cannot buy positions in this bet." : "Участники этого пари не могут покупать в нём позиции.")
        : (en ? "The event creator cannot buy positions in it." : "Создатель события не может покупать в нём позиции.");
      return `
        <div class="incoming-bet-card" data-secondary-open="${escapeMarketText(item.event_id)}">
          <div style="display:flex; justify-content:space-between; gap:8px; align-items:flex-start; margin-bottom:8px;">
            <div style="font-size:14px; font-weight:600; color:#e0e0e0;">${escapeMarketText(item.event_title)}</div>
            <div style="font-size:11px; color:${own ? "#4fc3f7" : "#00e676"};">${own ? (en ? "Your offer" : "Ваше предложение") : (open ? (en ? "For sale" : "В продаже") : (en ? "Trading closed" : "Торговля закрыта"))}</div>
          </div>
          <div style="font-size:12px; color:#888; line-height:1.7;">
            <div>${en ? "Outcome:" : "Исход:"} <b style="color:#e0e0e0;">${escapeMarketText(item.outcome_label)}</b></div>
            <div>${en ? "Amount:" : "Объём:"} <b style="color:#e0e0e0;">${formatNanoAmount(item.amount_nano, tokenSymbol(item.bet_token))}</b></div>
            <div>${en ? "Price:" : "Цена:"} <b style="color:#00e676;">${formatNanoAmount(item.price_nano, tokenSymbol(item.bet_token))}</b></div>
            <div>${en ? "Sale fee:" : "Комиссия продажи:"} <b style="color:#ffcc66;">${item.sale_percent}%</b></div>
            <div>${en ? "Seller:" : "Продавец:"} <span style="font-family:monospace; font-size:11px;">${escapeMarketText(sellerLabel)}</span></div>
            <div>${en ? "Event status:" : "Статус события:"} <b style="color:#aaa;">${status}</b></div>
          </div>
          <div style="display:flex; gap:10px; margin-top:12px;">
            <button class="btn-secondary" style="flex:1; padding:10px; font-size:13px;" data-secondary-open="${escapeMarketText(item.event_id)}">${en ? "Open" : "Открыть"}</button>
            ${canBuy ? `<button class="btn-primary" style="flex:1; padding:10px; font-size:13px;" data-secondary-buy="${escapeMarketText(item.bet_id)}" data-event="${escapeMarketText(item.event_id)}" data-price="${escapeMarketText(item.price_nano)}" data-token="${item.bet_token}">${en ? "Buy" : "Купить"}</button>` : ""}
            ${own ? `<button class="btn-secondary" style="flex:1; padding:10px; font-size:13px;" data-secondary-cancel="${escapeMarketText(item.bet_id)}" data-event="${escapeMarketText(item.event_id)}">${en ? "Remove" : "Снять"}</button>` : ""}
          </div>
          ${(!own && blockedByRole) ? `<div style="margin-top:8px; font-size:11px; color:#ff9800; background:#2a1f0d; border:1px solid #4a3510; border-radius:8px; padding:8px 10px;">🔒 ${blockReason}</div>` : ""}
        </div>
      `;
    }) || `<div style="text-align:center; padding:40px 0; color:#555; font-size:14px;">${en ? "No active offers." : "Активных предложений пока нет."}</div>`;
    return `${subtabs}${body}${secondaryFooter({loading:secondaryMoreLoading,error:secondaryMoreError,stale:secondaryStale,cursor:secondaryCursor,count:secondaryListings.length,total:secondaryListingsTotal},getMarketLocale())}`;
  }

  if (secondarySubtab === "history") {
    const t=tradeHistoryLabels(getMarketLocale());
    const filters=`<div class="secondary-history-filters" role="group" aria-label="${en?'Trade type':'Тип сделки'}">${['all','buy','sell'].map(kind=>`<button class="category-chip ${secondaryHistory.filter===kind?'active':''}" type="button" data-trade-filter="${kind}" aria-pressed="${secondaryHistory.filter===kind}">${t[kind]}</button>`).join('')}</div>`;
    const rows=secondaryHistory.trades.filter(row=>secondaryHistory.filter==='all'||row.side===secondaryHistory.filter);
    const body=renderMarketListWindow(rows,"trade-history",marketListViews,getMarketLocale(),row=>tradeHistoryCard(row,getMarketLocale()),secondaryHistory.filter)
      || `<p class="market-list-state">${secondaryHistory.before!==null||secondaryHistory.trades.length?t.emptyPart:t.empty}</p>`;
    const error=secondaryHistory.error?`<p role="alert">${t.error}</p><button class="market-load-more" type="button" data-trade-retry>${t.retry}</button>`:'';
    const more=secondaryHistory.before!==null&&!secondaryHistory.error?`<button class="market-load-more" type="button" data-trade-more ${secondaryHistory.loading?'disabled':''}>${secondaryHistory.loading?t.loading:t.more}</button>`:'';
    const connect=secondaryHistory.error&&secondaryHistory.source!=='archive'?`<button class="market-load-more" type="button" data-trade-connect>${t.connect}</button>`:'';
    return `${subtabs}${filters}<p class="market-catalog-scope" role="note">${t.coverage}</p>${connect}${body}${error}${more}`;
  }

  // Keep terminal positions while still listed: the owner must be able to
  // remove them safely with cancelListing (which does not run _syncEvent).
  const visiblePositions = secondaryPositions.filter(
    (pos) => pos.listed || (pos.event_status_code !== 5 && pos.event_status_code !== 6)
  );
  const body = renderMarketListWindow(visiblePositions,"trade-positions",marketListViews,getMarketLocale(),(pos) => {
    const active = pos.event_status_code === 1 && pos.event_deadline > Math.floor(Date.now()/1000) && !secondaryPositionPages.positions.stale;
    return `
      <div class="incoming-bet-card" data-secondary-open="${escapeMarketText(pos.event_id)}">
        <div style="display:flex; justify-content:space-between; gap:8px; align-items:flex-start; margin-bottom:8px;">
          <div style="font-size:14px; font-weight:600; color:#e0e0e0;">${escapeMarketText(pos.event_title)}</div>
          <div style="font-size:11px; color:${pos.listed ? "#00e676" : "#888"};">${pos.listed ? text.listed : text.owned}</div>
        </div>
        <div style="font-size:12px; color:#888; line-height:1.7;">
          <div>${text.outcome}: <b style="color:#e0e0e0;">${escapeMarketText(pos.outcome_label)}</b></div>
          <div>${text.amount}: <b style="color:#e0e0e0;">${formatNanoAmount(pos.amount_nano, tokenSymbol(pos.bet_token))}</b></div>
          <div>${text.pool}: <b style="color:#aaa;">${Number(pos.pool_kind) === 2 ? text.publicPool : text.privatePool}</b></div>
          ${pos.listed ? `<div>${text.currentPrice}: <b style="color:#00e676;">${formatNanoAmount(pos.ask_price_nano, tokenSymbol(pos.bet_token))}</b></div>` : ""}
        </div>
        <div style="display:flex; gap:10px; margin-top:12px; flex-wrap:wrap;">
          <button class="btn-secondary" style="flex:1; min-width:120px; padding:10px; font-size:13px;" data-secondary-open="${escapeMarketText(pos.event_id)}">${text.open}</button>
          ${active && Number(pos.pool_kind) === 2 && !pos.claimed && !pos.listed ? `<button class="btn-primary" style="flex:1; min-width:120px; padding:10px; font-size:13px;" data-secondary-sell="${escapeMarketText(pos.bet_id)}" data-event="${escapeMarketText(pos.event_id)}" data-token="${pos.bet_token}">${text.sell}</button>` : ""}
          ${active && pos.listed ? `<button class="btn-secondary" style="flex:1; min-width:120px; padding:10px; font-size:13px;" data-secondary-edit="${escapeMarketText(pos.bet_id)}" data-event="${escapeMarketText(pos.event_id)}" data-price="${escapeMarketText(pos.ask_price_nano)}" data-token="${pos.bet_token}">${text.edit}</button>` : ""}
          ${pos.listed ? `<button class="btn-secondary" style="flex:1; min-width:120px; padding:10px; font-size:13px;" data-secondary-cancel="${escapeMarketText(pos.bet_id)}" data-event="${escapeMarketText(pos.event_id)}">${text.remove}</button>` : ""}
        </div>
      </div>
    `;
  }) || `<div style="text-align:center; padding:40px 0; color:#555; font-size:14px;">${secondaryPositionPages.positions.cursor!==null ? (en?"No available positions in the checked records. Load more to check older records.":"В проверенных записях нет доступных позиций. Загрузите ещё, чтобы проверить более старые записи.") : text.noSalePositions}</div>`;
  return `${subtabs}${body}${positionPageFooter(secondaryPositionPages.positions,secondaryPositions.length,"positions",getMarketLocale())}`;
}

// ── Регистрация экрана ────────────────────────────────────────────────────
registerScreen("market-main", (params) => {
  // Каждый вход в Маркет открывается на вкладке "События" — currentTab и др.
  // это module-level переменные, они переживают уход с экрана и раньше
  // "запоминали" последнюю вкладку (Моё/Вторичка), что сбивало с толку.
  // Исключение — явный переход из уведомления с { tab, myBetsSubtab }.
  const destination = marketDestination(params);
  const labels = marketNavigationText(getMarketLocale());
  const text = personalText(getMarketLocale());
  currentTab = destination.tab;
  myBetsSubtab = destination.myBetsSubtab;
  // Возврат из экрана события во «Вторичку» должен открывать ту же подвкладку,
  // с которой пользователь ушёл (Листинги / Мои позиции).
  secondarySubtab = destination.secondarySubtab;
  const el = document.createElement("div");
  el.className = "market-page";
  // Каждое поле пароля — в своей форме: иначе менеджер паролей браузера (Chrome,
  // Яндекс на Mac) принимает поле поиска «Мои позиции» за имя пользователя и
  // подставляет туда сохранённое имя (13.11.2026). Отправку форм гасим.
  el.addEventListener("submit", event => { if (event.target.matches?.("[data-password-form]")) event.preventDefault(); }, true);
  el.innerHTML = `
    <div class="market-header">
      <div class="market-header-left">
        <button class="back-btn" id="btnHome"><span class="back-arrow">←</span><span id="marketBackLabel">${labels.menu}</span></button>
      </div>
      <span class="market-title" id="marketPageTitle">${labels.market}</span>
      <div class="market-header-right">
        <button class="header-ai-btn" id="btnMarketAssistant" type="button" title="${labels.assistant}" aria-label="${labels.assistant}">✦</button>
      </div>
      <nav class="market-top-tabs" aria-label="Market">
        <button class="market-nav-btn ${currentTab === "events" ? "active" : ""}" data-tab="events">
          <span class="market-nav-icon">📋</span>
          <span>${labels.events}</span>
        </button>
        <button class="market-nav-btn ${currentTab === "my" ? "active" : ""}" data-tab="my">
          <span class="market-nav-icon" style="position:relative;">
            👤
            <span id="myTabBadge">${incomingBadgeHtml()}</span>
          </span>
          <span>${labels.my}</span>
        </button>
        <button class="market-nav-btn ${currentTab === "secondary" ? "active" : ""}" data-tab="secondary">
          <span class="market-nav-icon">🔄</span>
          <span>${labels.secondary}</span>
        </button>
      </nav>
    </div>

    <!-- Pull-to-refresh индикатор -->
    ${PTR_INDICATOR_HTML}

    <div class="market-content" id="marketContent"></div>


    <!-- Оверлей принятия частного пари -->
    <div id="acceptOverlay" class="profile-action-overlay" role="dialog" aria-modal="true" style="display:none; position:fixed; inset:0;
         z-index:200; align-items:flex-end; justify-content:center;">
      <div class="profile-action-dialog" style=" border-radius:20px 20px 0 0; padding:20px 20px 32px; width:100%; max-width:480px;">
        <div style="width:36px; height:4px; background:#333; border-radius:2px; margin:0 auto 16px;"></div>
        <div style="font-size:16px; font-weight:700; color:#e0e0e0; margin-bottom:4px;">${text.acceptTitle}</div>
        <div id="acceptOutcomeLabel" style="font-size:13px; color:#888; margin-bottom:16px;"></div>
        <div style="font-size:12px; color:#888; margin-bottom:6px;">${text.stake}:</div>
        <input type="text" inputmode="decimal" id="acceptAmountInput" class="bet-amount-input"
          placeholder="${text.stakeAmount}" readonly
          style="background:#111; cursor:default;" />
        <div style="font-size:12px; color:#555; margin:8px 0 16px;">
          ${text.available}: <span id="acceptAvailBalance" style="color:#e0e0e0;">— NACKL</span>
        </div>
        <form data-password-form class="password-field-wrap" style="margin-bottom:12px;">
          <input type="password" id="acceptPwdInput" class="form-input"
            data-wallet-password="true"
            data-password-biometric-confirm="#btnConfirmAccept"
            placeholder="${text.password}" autocomplete="current-password" />
          <button type="button" class="pwd-toggle" id="acceptPwdToggle" tabindex="-1">👁</button>
        </form>
        <div id="acceptError" style="display:none; color:#ff5252; font-size:13px; margin-bottom:10px;"></div>
        <button class="bet-confirm-btn" id="btnConfirmAccept">✓ ${text.confirmAccept}</button>
        <button id="btnCancelAccept" style="width:100%; margin-top:10px; background:none; border:none;
          color:#555; font-size:14px; padding:10px; cursor:pointer;">${text.cancel}</button>
      </div>
    </div>

    <div id="purchaseOverlay" class="secondary-action-overlay" role="dialog" aria-modal="true" aria-labelledby="purchaseTitle"
      style="display:none; position:fixed; inset:0; z-index:301; align-items:flex-end; justify-content:center;">
      <div class="secondary-action-dialog" style=" border-radius:20px 20px 0 0; padding:20px 20px 40px; width:100%; max-width:480px; max-height:90dvh; overflow:auto;">
        <h3 id="purchaseTitle"></h3>
        <p id="purchaseDescription" style="white-space:pre-line; overflow-wrap:anywhere;"></p>
        <form data-password-form><input id="purchasePassword" class="form-input" type="password" autocomplete="current-password"
          data-wallet-password="true" data-password-biometric-confirm="#purchaseConfirm" /></form>
        <p id="purchaseError" role="alert" style="display:none; color:#ff5252;"></p>
        <button id="purchaseConfirm" class="bet-confirm-btn"></button>
        <button id="purchaseCancel" style="width:100%; padding:12px; margin-top:10px;"></button>
      </div>
    </div>
    <div id="listingOverlay" class="secondary-action-overlay" role="dialog" aria-modal="true" aria-labelledby="listingTitle"
      style="display:none; position:fixed; inset:0; z-index:301; align-items:flex-end; justify-content:center;">
      <div class="secondary-action-dialog" style=" border-radius:20px 20px 0 0; padding:20px 20px 40px; width:100%; max-width:480px; max-height:90dvh; overflow:auto;">
        <h3 id="listingTitle"></h3>
        <p id="listingDescription" style="white-space:pre-line; overflow-wrap:anywhere;"></p>
        <div id="listingPriceWrap"><label id="listingPriceLabel" for="listingPrice"></label><input id="listingPrice" class="form-input" inputmode="decimal" type="text" autocomplete="off" /></div>
        <form data-password-form><input id="listingPassword" class="form-input" type="password" autocomplete="current-password"
          data-wallet-password="true" data-password-biometric-confirm="#listingConfirm" /></form>
        <p id="listingError" role="alert" style="display:none; color:#ff5252;"></p>
        <button id="listingConfirm" class="bet-confirm-btn"></button>
        <button id="listingCancel" style="width:100%; padding:12px; margin-top:10px;"></button>
      </div>
    </div>
    <div id="declineOverlay" class="profile-action-overlay" role="dialog" aria-modal="true" aria-labelledby="declineTitle"
      style="display:none; position:fixed; inset:0;  z-index:301; align-items:flex-end; justify-content:center;">
      <div class="profile-action-dialog" style=" border-radius:20px 20px 0 0; padding:20px 20px 40px; width:100%; max-width:480px; max-height:90dvh; overflow:auto;">
        <h3 id="declineTitle"></h3>
        <p id="declineDescription" style="white-space:pre-line; overflow-wrap:anywhere;"></p>
        <form data-password-form><input id="declinePassword" class="form-input" type="password" autocomplete="current-password"
          data-wallet-password="true" data-password-biometric-confirm="#declineConfirm" /></form>
        <p id="declineError" role="alert" style="display:none; color:#ff5252;"></p>
        <button id="declineConfirm" class="bet-confirm-btn"></button>
        <button id="declineCancel" style="width:100%; padding:12px; margin-top:10px;"></button>
      </div>
    </div>

    ${navHtml(getMarketLocale() === 'ru' ? 'ru' : 'en', 'market')}
  `;
  return el;
}, (el, params = {}) => {
  const content  = el.querySelector("#marketContent");
  const navBtns  = el.querySelectorAll(".market-nav-btn");
  const scope = createMarketReadScope(() => content.isConnected);
  const cleanup = () => scope.close();
  const profileArchive=createArchiveHistory({root:el,invoke:(command,args)=>command==="financial_archive_action"&&args.action==="history"?invoke("get_web_profile",{view:"history",beforeId:args.args?.before??null}):invoke(command,args),retryDelays:[],getWallet:getCurrentWalletAddress,getLocale,category:'market',showSummary:false,isCurrent:()=>scope.active()&&currentTab==='my'&&myBetsSubtab==='history',onNavigate:(screen,args)=>navigateTo(screen,{...args,returnTo:{tab:'my',myBetsSubtab:'history'}})});scope.own(profileArchive.dispose);
  const archiveAuth=createWalletActionAuth({el,getLocale});scope.own(archiveAuth.cleanup);
  let archiveConnecting=false;
  async function connectArchive(){
    if(archiveConnecting||!scope.active()||!userAddress)return;const expectedWallet=userAddress;archiveConnecting=true;let password='';
    try{password=await archiveAuth.request(()=>scope.active()&&userAddress===expectedWallet,tradeHistoryLabels(getMarketLocale()).connectSummary);if(!password||!scope.active())return;
      await invoke('financial_archive_action',{action:'connect',args:{password,expectedWallet}});password='';if(scope.active())await loadTradeHistory(render,scope);
    }catch{if(scope.active()){secondaryHistory.error=true;render();}}
    finally{password='';archiveConnecting=false;}
  }

  // Лайки событий и избранные создатели (core/community.js). Пароль спрашиваем только
  // при нажатии ♡/☆, если у кошелька ещё нет пропуска к серверу.
  let communityBusy=false,communityLoadedFor=null;
  async function communityCall(action,args={},ask=false){
    const expectedWallet=userAddress,apply=out=>{if(scope.active()&&userAddress===expectedWallet)applyCommunity(out,expectedWallet);};
    try{apply(await invoke('web_community',{action,...args}));return;}
    catch(e){
      if(!ask||!/ARCHIVE_AUTH_REQUIRED/.test(String(e?.message||e))||!scope.active())throw e;
      const text=marketCatalogText(getMarketLocale());let password='';
      try{password=await archiveAuth.request(()=>scope.active()&&userAddress===expectedWallet,action==='like'?text.like:text.favoriteAdd);if(!password||!scope.active())return;
        await invoke('financial_archive_action',{action:'connect',args:{password,expectedWallet}});}finally{password='';}
      apply(await invoke('web_community',{action,...args}));
    }
  }
  scope.own(onCommunity(()=>{if(scope.active()&&currentTab==='events')render();}));
  void refreshLikes();
  const communityConnected=()=>{if(scope.active()&&userAddress)void communityCall('state').catch(()=>{});};window.addEventListener('archive-access-connected',communityConnected);scope.own(()=>window.removeEventListener('archive-access-connected',communityConnected));
  const likesTimer=setInterval(()=>{if(scope.active()&&!document.hidden&&currentTab==='events')void refreshLikes();},60000);scope.own(()=>clearInterval(likesTimer));
  content.addEventListener('click',event=>{
    const button=event.target.closest?.('[data-like],[data-fav]');if(!button||!content.contains(button))return;
    event.stopPropagation();event.preventDefault();if(communityBusy||!userAddress)return;communityBusy=true;button.disabled=true;
    const run=button.dataset.like?communityCall('like',{eventId:button.dataset.like},true)
      :communityCall(button.getAttribute('aria-pressed')==='true'?'unfavorite':'favorite',{creator:button.dataset.fav},true);
    run.catch(()=>{if(button.isConnected){button.classList.add('ev-error');setTimeout(()=>button.classList.remove('ev-error'),1500);}})
      .finally(()=>{communityBusy=false;if(button.isConnected)button.disabled=false;});
  },true);
  content.addEventListener('keydown',event=>{if(event.target.closest?.('[data-like],[data-fav]')&&(event.key==='Enter'||event.key===' '))event.stopPropagation();},true);

  personalView = restorePersonalFilters();
  personalFilterOpen = {bets:false,events:false,history:false};
  personalViewWallet = null;webProfilePages=1;webProfileSignature=null;webProfileInvitationCount=null;
  selectPersonalLists = createPersonalListSelector(value=>toSdk3Address(value));
  marketListViews = createMarketListViews();
  selectCatalogEvents = createMarketCatalogSelector();
  let composingInput = null, composingSection = null;
  let searchTimer = null;
  let focusTimer = null;
  let refreshQueued = false, catalogLiveError = false;
  let profileFlight=null,profileQueued=false,profileHistoryInitial=true;
  const profileClock=setInterval(()=>{if(!scope.active()||document.hidden||currentTab!=="my"||myBetsSubtab!=="incoming")return;let changed=false;for(const row of window.__marketIncomingCache||[]){if(row.canAccept&&Number.isSafeInteger(row.bettingDeadline)&&row.bettingDeadline<=Date.now()/1000){row.canAccept=false;changed=true;}}if(changed)render();},1000);scope.own(()=>clearInterval(profileClock));

  async function refreshWebProfile(){
    if(!scope.active()||currentTab!=="my"||document.hidden)return;
    if(profileFlight){profileQueued=true;return profileFlight;}

    const section=myBetsSubtab,paint=()=>{if(scope.active()&&currentTab==="my")render();};
    profileFlight=(async()=>{
      try{
        if(section==="menu"||!userAddress)await loadWebProfileSummary(paint,scope);
        if(!scope.active()||currentTab!=="my")return;
        if(["bets","events","history"].includes(section))await loadWebProfilePersonal(paint,scope,false);
        if(section==="incoming")await loadWebProfileInvitations(paint,scope);
        if(section==="history"){if(profileHistoryInitial)profileHistoryInitial=false;else await profileArchive.load();}
        const failed=userReadError||section==="incoming"&&incomingError||["bets","events","history"].includes(section)&&personalError;
        if(failed)throw Error('PROFILE_REFRESH');
      }catch{
        // Transport already performed its bounded seven retries; stream/online resume later.

      }finally{
        profileFlight=null;if(profileQueued){profileQueued=false;queueMicrotask(()=>void refreshWebProfile());}
      }
    })();return profileFlight;
  }

  scope.own(() => { clearTimeout(searchTimer); clearTimeout(focusTimer); });
  function resetReadState() {
    catalogCursor = null; catalogHasMore = false; catalogMoreLoading = false; catalogMoreError = null;
    personalEvents = null; personalLoading = false; personalError = null;
    personalCursor = null; personalHasMore = false; personalMoreError = null;
    chainEvents = null;
    chainLoading = false;
    chainError = null;
    myBetsLoading = false;
    myBetsError = null;
    incomingLoading = false;
    incomingError = null;
    userLoading = true;
    userReadError = null;
    userAddress = null;
    profileIdentity = null;
    userBalance = 0;
    userBalanceStr = "— NACKL";
    userBalances = { nackl: "0", shell: "0", usdc: "0" };
    window.__marketMyBetsCache = null;
    window.__marketSoldCache = null;
    window.__marketIncomingCache = null;
    secondaryLoading = false;
    secondaryError = null;
    secondaryListings = [];
    secondaryListingsTotal = 0;
    secondaryCursor = null; secondaryRevision = null;
    secondaryMoreLoading = false; secondaryMoreError = null; secondaryStale = false;
    secondaryPositionsLoading = false; secondaryPositionsError = null;
    secondarySoldLoading = false; secondarySoldError = null;
    secondaryPositions = [];
    secondarySoldPositions = [];
    secondaryHistory=createTradeHistoryState();
    secondaryPositionPages = {positions:createPositionPageState(),history:createPositionPageState()};
    sellerNameCache = {};
  }
  resetReadState();webSecondaryPages={listings:1,positions:1,sold:1,history:1};webSecondarySignatures={};webSecondaryNeedsRefresh=false;
  if(currentTab==="secondary"){userAddress=toSdk3Address(getCurrentWalletAddress());userLoading=false;}
  if(currentTab==="my"){const wallet=toSdk3Address(getCurrentWalletAddress()||"");if(webProfileIdentities.has(wallet)){profileIdentity=structuredClone(webProfileIdentities.get(wallet));userAddress=wallet;userLoading=false;}}

  // A ban changes action permissions; catalog and recovery remain readable.
  const banAccess=mountMarketBanAccess(el);scope.own(banAccess.dispose);
  let marketOperationBlocked = true;
  const refreshOperations = mountMarketRecovery(el, {
    fastPending:rows=>currentTab==="secondary"&&rows.some(row=>row.kind==="secondary_trade"&&row.outcome.state==="pending"),
    onRecovered: () => {if (scope.active()) doRefresh();},
    onBlocked: (blocked) => {
      if (!scope.active()) return;
      marketOperationBlocked = blocked;
      el.querySelectorAll("#btnCreate, [data-accept], [data-decline], [data-secondary-buy], [data-secondary-sell], [data-secondary-edit], [data-secondary-cancel]").forEach(button => { button.disabled = blocked; });
    },
  });

  scope.own(refreshOperations.dispose);

  // Обновить бейдж входящих на вкладке «Моё» (в нижней навигации, вне
  // #marketContent — render() его не перерисовывает, поэтому отдельно).
  function updateIncomingBadge() {
    if (!scope.active()) return;
    const badge = el.querySelector("#myTabBadge");
    if (badge) badge.innerHTML = incomingBadgeHtml();
  }

  function matchingReadKind() {
    if(currentTab==="events" && chainEvents!==null && !chainLoading && !catalogMoreLoading && !chainError && !catalogMoreError
        && catalogHasMore && !catalogResultPage().hasMore)return "catalog";
    if(currentTab==="my" && ["bets","events","history"].includes(myBetsSubtab) && userAddress && !userLoading && !userReadError
        && personalEvents!==null && !personalLoading && !personalError && !personalMoreError && !myBetsError
        && personalHasMore && !personalResultPage(myBetsSubtab).hasMore)return "personal";
    return null;
  }
  const matchingPages=createMarketPageProbe({
    active:()=>scope.active()&&!document.hidden,needed:matchingReadKind,
    read:()=>matchingReadKind()==="catalog"?loadChainEvents(render,null,scope,true):loadMyBets(render,scope,true),
  });

  // ── Отрисовка текущей вкладки ──────────────────────────────────────────
  function render() {
    window.__webEventsMode=currentTab==='events';window.__webProfileMode=currentTab==='my';window.__webSecondaryMode=currentTab==='secondary';
    window.dispatchEvent(new CustomEvent('web-market-view',{detail:{name:'market-main',params:{tab:currentTab,myBetsSubtab,secondarySubtab}}}));
    if (!scope.active()) return;
    if (composingInput?.isConnected && composingInput.ownerDocument.activeElement===composingInput
        && currentTab==="my" && myBetsSubtab===composingSection) return;
    composingInput = null; composingSection = null;
    clearTimeout(searchTimer);
    clearTimeout(focusTimer);
    // A native details toggle is queued; an immediate input or background
    // render must preserve the already-visible open state before it fires.
    const visibleFilter = content.querySelector('[data-personal-filter]');
    if (currentTab === 'my' && visibleFilter?.dataset.personalFilter === myBetsSubtab) personalFilterOpen[myBetsSubtab] = visibleFilter.open;
    const viewState = captureMarketView(content);
    navBtns.forEach(button => {
      const selected = button.dataset.tab === currentTab;
      button.classList.toggle("active", selected);
      if (selected) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    const inSecondary = currentTab === "secondary";
    const inProfile = currentTab === "my";
    const secondaryDetail = inSecondary && secondarySubtab !== "menu";
    const profileDetail = inProfile && myBetsSubtab !== "menu";
    const navigationLabels = marketNavigationText(getMarketLocale());
    el.classList.toggle("market-secondary-screen", inSecondary);
    el.classList.toggle("market-profile-screen", inProfile);
    el.querySelector("#marketBackLabel").textContent = getMarketLocale() === "ru" ? "Назад" : "Back";
    // На верхнем уровне возврат не нужен: внизу общее меню приложения.
    el.querySelector("#btnHome").style.visibility = secondaryDetail || profileDetail || params.returnToScreen ? "visible" : "hidden";
    el.querySelector("#marketPageTitle").textContent = secondaryDetail ? navigationLabels[secondarySubtab === "listings" ? "offers" : secondarySubtab === "positions" ? "sell" : "trades"] : inProfile ? (profileDetail ? navigationLabels[myBetsSubtab === "events" ? "created" : myBetsSubtab] : navigationLabels.my) : navigationLabels.market;
    updateIncomingBadge(); // бейдж «Моё» всегда синхронизируем с кэшем приглашений
    if (currentTab === "events") {
      if(userAddress&&communityLoadedFor!==userAddress){communityLoadedFor=userAddress;void communityCall('state').catch(()=>{});}
      replaceKeepingEventCards(content, buildEventsTab(currentSpecial, currentCat));
      const createButton = content.querySelector('#btnCreate'); if (createButton) createButton.disabled = marketOperationBlocked;
      const liveStatus=content.querySelector('[data-catalog-live-status]');
      if(liveStatus){liveStatus.hidden=!catalogLiveError;
      liveStatus.textContent=catalogLiveError?(getMarketLocale()==='ru'?'Проверяем актуальность событий…':'Checking event updates…') : '';}


      // Кнопка "Фильтр" — открывает/закрывает панель с категорией/статусом/токеном
      const btnToggleFilterPanel = content.querySelector("#btnToggleFilterPanel");
      if (btnToggleFilterPanel) {
        btnToggleFilterPanel.addEventListener("click", () => {
          filterPanelOpen = !filterPanelOpen;
          persistMarketFilters();
          render();
        });
      }

      // Разделы внутри панели "Фильтр" — каждый сворачивается/разворачивается независимо
      content.querySelectorAll("[data-filter-section]").forEach(header => {
        header.addEventListener("click", () => {
          const key = header.dataset.filterSection;
          filterSectionOpen[key] = !filterSectionOpen[key];
          persistMarketFilters();
          render();
        });
      });

      // Специальные фильтры (🔥 🆕 ⏰)
      // Специальные фильтры — повторный клик снимает фильтр, категория сохраняется
      content.querySelectorAll("[data-special]").forEach(chip => {
        chip.addEventListener("click", () => {
          currentSpecial = currentSpecial === chip.dataset.special ? "" : chip.dataset.special;
          persistMarketFilters();
          render();
        });
      });

      // Категории — можно комбинировать со спецфильтром
      content.querySelectorAll("[data-cat]").forEach(chip => {
        chip.addEventListener("click", () => {
          currentCat = chip.dataset.cat;
          persistMarketFilters();
          render();
        });
      });

      // Фильтр по статусу
      content.querySelectorAll("[data-status]").forEach(chip => {
        chip.addEventListener("click", () => {
          statusFilter = chip.dataset.status;
          persistMarketFilters();
          render();
        });
      });

      // Фильтр по токену ставок
      content.querySelectorAll("[data-token-filter]").forEach(chip => {
        chip.addEventListener("click", () => {
          tokenFilter = chip.dataset.tokenFilter;
          persistMarketFilters();
          render();
        });
      });

      // Сортировка — меняет порядок без полного перезапроса
      content.querySelectorAll("[data-sort]").forEach(chip => {
        chip.addEventListener("click", () => {
          sortBy = chip.dataset.sort;
          persistMarketFilters();
          render();
        });
      });

      // Кнопка 🔍 — показать/скрыть поле поиска
      const btnSearch = content.querySelector("#btnSearch");
      if (btnSearch) {
        btnSearch.addEventListener("click", () => {
          searchVisible = !searchVisible;
          const row = content.querySelector("#searchRow");
          if (row) row.style.display = searchVisible ? "block" : "none";
          btnSearch.style.color = searchVisible ? "#00e676" : "#888";
          if (searchVisible) {
            const inp = content.querySelector("#searchInput");
            if (inp) focusTimer = setTimeout(() => { if (scope.active() && inp.isConnected) inp.focus(); }, 50);
          }
        });
      }

      // Поиск с debounce 300мс — обновляем только карточки (без потери фокуса)
      const searchInput = content.querySelector("#searchInput");
      if (searchInput) {
        searchInput.addEventListener("input", () => {
          searchQuery = searchInput.value;
          const clearBtn = content.querySelector("#btnSearchClear");
          if (clearBtn) clearBtn.style.display = searchInput.value ? "block" : "none";
          clearTimeout(searchTimer);
          searchTimer = setTimeout(() => {
            if (!scope.active() || !searchInput.isConnected || currentTab !== "events") return;
            searchQuery = searchInput.value;
            // Обновить только список карточек (не перерисовывать весь таб)
            const evList = content.querySelector(".ev-list");
            if (!evList) return;
            const filtered = getFilteredEvents();
            replaceKeepingEventCards(evList, buildCatalogCards(filtered));
            const footer=content.querySelector('.market-page-footer');
            if(footer)footer.outerHTML=catalogFooter();
            matchingPages.schedule();
            // Привязать клики к новым карточкам
            evList.querySelectorAll(".ev-card").forEach(card => {
              const open = () => {
                const rawId = card.dataset.evid;
                const evId  = isNaN(rawId) ? rawId : parseInt(rawId, 10);
                const ev    = (chainEvents || []).find(e => e.id == evId);
                if (ev) navigateTo("market-event", { event: ev });
              };
              card.onclick = open;
              card.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
            });
          }, 300);
        });
      }

      // Кнопка ✕ очистки поиска
      const btnSearchClear = content.querySelector("#btnSearchClear");
      if (btnSearchClear) {
        btnSearchClear.addEventListener("click", () => {
          searchQuery = "";
          if (searchInput) searchInput.value = "";
          btnSearchClear.style.display = "none";
          render();
        });
      }

      // Открытие карточки события
      content.querySelectorAll(".ev-card").forEach(card => {
        const open = () => {
          const rawId = card.dataset.evid;
          // Ищем сначала в блокчейн-событиях (по числовому id), затем в mock (по строке)
          const evId  = isNaN(rawId) ? rawId : parseInt(rawId, 10);
          const allEvents = chainEvents !== null ? chainEvents : [];
          const ev = allEvents.find(e => e.id == evId);
          if (ev) navigateTo("market-event", { event: ev });
        };
        card.onclick = open;
        card.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
      });

    } else if (currentTab === "my") {
      content.innerHTML = buildMyTab(myBetsSubtab);
      profileArchive.mount(content.querySelector('#profileArchiveHistory'));

      // Открытие отдельного раздела профиля
      content.querySelectorAll("[data-sub]").forEach(btn => {
        btn.addEventListener("click", () => {
          if (!scope.active() || !btn.isConnected || currentTab !== "my" || myBetsSubtab !== "menu") return;
          myBetsSubtab = btn.dataset.sub;queueMicrotask(()=>void refreshWebProfile());
          content.scrollTop = 0;
          render();
        });
      });

      // Search belongs to this section and wallet, not to disposable DOM cards.
      const section = myBetsSubtab;
      const search = content.querySelector({bets:"#myBetsSearchInput",events:"#myEventsSearchInput",history:"#myHistSearchInput"}[section] || "[data-no-search]");
      if (search) {
        const live = () => scope.active() && search.isConnected && currentTab==="my" && myBetsSubtab===section;
        search.addEventListener("compositionstart", () => { if (live()) { composingInput=search;composingSection=section; } });
        search.addEventListener("input", event => {
          if (!live()) return;
          personalView[section].query=search.value;
          if (!event?.isComposing && composingInput!==search) render();
        });
        search.addEventListener("compositionend", () => {
          if (!live()) return;
          personalView[section].query=search.value;composingInput=null;composingSection=null;render();
        });
        search.addEventListener("blur", () => {
          if (live() && composingInput===search) { personalView[section].query=search.value;composingInput=null;composingSection=null;render(); }
        });
      }
      const filterMenu = content.querySelector('[data-personal-filter]');
      if (filterMenu) filterMenu.addEventListener('toggle', () => {
        if (scope.active() && filterMenu.isConnected && currentTab === 'my' && myBetsSubtab === section) personalFilterOpen[section] = filterMenu.open;
      });
      const statusSelect = content.querySelector('[data-personal-status-select]');
      if (statusSelect) statusSelect.addEventListener('change', () => {
        if (!scope.active() || !statusSelect.isConnected || currentTab !== 'my' || myBetsSubtab !== section || !personalStatusChoices(section).includes(statusSelect.value)) return;
        personalView[section].status = statusSelect.value;
        persistMarketFilters();render();
      });
      content.querySelectorAll("[data-personal-reset]").forEach(button => button.addEventListener("click", () => {
        if (!scope.active() || !button.isConnected || currentTab!=="my" || button.dataset.personalReset!==myBetsSubtab) return;
        personalView[myBetsSubtab]={query:"",status:"all"};persistMarketFilters();render();
      }));

      // Open positions, created cards and history with the same return route.
      for (const [selector,key] of [[".my-bet-card","evid"],[".ev-card","evid"],["[data-ev-id]","evId"]]) {
        content.querySelectorAll(selector).forEach(card => {
          const open = () => {
            if (!scope.active() || !card.isConnected || currentTab!=="my" || myBetsSubtab!==section) return;
            const event=(personalEvents || []).find(event=>String(event.id)===card.dataset[key]);
            if (event) navigateTo("market-event",{event,returnTo:{tab:"my",myBetsSubtab:section}});
          };
          card.addEventListener("click",open);
          card.addEventListener("keydown",event=>{if (event.key==="Enter" || event.key===" ") {event.preventDefault();open();}});
        });
      }

      // Принять / Отклонить приглашение
      content.querySelectorAll("[data-accept]").forEach(btn => {
        btn.disabled = marketOperationBlocked;
        btn.addEventListener("click", () => {
          const inv = (window.__marketIncomingCache || []).find(b => b.id === btn.dataset.accept);
          if (inv) void invitationAcceptance.open(inv);
        });
      });
      content.querySelectorAll("[data-decline]").forEach(btn => {
        btn.disabled = marketOperationBlocked;
        btn.addEventListener("click", () => { void invitationRejection.open(Number(btn.dataset.decline)); });
      });

    } else {
      content.innerHTML = buildSecondaryTab();

      content.querySelectorAll("[data-secondary-sub]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (!scope.active() || !btn.isConnected || currentTab !== "secondary" || secondarySubtab !== "menu") return;
          secondarySubtab = btn.dataset.secondarySub;
          content.scrollTop = 0;
          render();
          void loadSecondaryData(render, scope);
        });
      });

      content.querySelectorAll("[data-secondary-open]").forEach((btn) => {
        // Возврат именно во «Вторичку» и на ту же подвкладку (Листинги / Мои позиции).
        btn.addEventListener("click", () => openEventById(btn.dataset.secondaryOpen, {
          tab: "secondary",
          secondarySubtab,
        }, scope));
      });

      content.querySelectorAll("[data-secondary-buy]").forEach((btn) => {
        btn.disabled = marketOperationBlocked;
        btn.addEventListener("click", (event) => {
          event.stopPropagation();
          void secondaryPurchase.open(Number(btn.dataset.secondaryBuy), Number(btn.dataset.event));
        });
      });

      for (const [action, attribute, key] of [["create", "data-secondary-sell", "secondarySell"],
          ["edit", "data-secondary-edit", "secondaryEdit"], ["cancel", "data-secondary-cancel", "secondaryCancel"]]) {
        content.querySelectorAll(`[${attribute}]`).forEach(btn => {
          btn.disabled = marketOperationBlocked;
          btn.addEventListener("click", event => {
            event.stopPropagation();
            void secondaryListing.open(action, Number(btn.dataset[key]), Number(btn.dataset.event));
          });
        });
      }


    }
    restoreMarketView(content, viewState);
    matchingPages.schedule();
    if (refreshQueued && !secondaryHistory.loading && !chainLoading && !catalogMoreLoading && !personalLoading && !userLoading && !secondaryLoading && !secondaryMoreLoading && !secondaryPositionsLoading && !secondarySoldLoading && !secondaryPositionPages.positions.moreLoading && !secondaryPositionPages.history.moreLoading) {
      refreshQueued = false;
      queueMicrotask(() => { if (scope.active()) doRefresh(); });
    }
  }

  let secondaryFlight=null,secondaryQueued=false,secondaryClockKey='';
  const secondaryForm=()=>['#listingOverlay','#purchaseOverlay'].some(id=>{const node=el.querySelector(id);return node&&node.style.display!=="none"&&node.getClientRects().length;});
  async function refreshWebSecondary(){
    if(!scope.active()||currentTab!=="secondary"||document.hidden)return;
    if(secondaryForm()){webSecondaryNeedsRefresh=true;return;}
    if(secondaryFlight){secondaryQueued=true;return secondaryFlight;}webSecondaryNeedsRefresh=false;
    const paint=()=>{if(scope.active()&&currentTab==="secondary"&&!secondaryForm())render();};
    secondaryFlight=loadSecondaryData(paint,scope).finally(()=>{secondaryFlight=null;if(secondaryQueued){secondaryQueued=false;queueMicrotask(()=>void refreshWebSecondary());}});return secondaryFlight;
  }
  const resumeSecondary=()=>{if(!document.hidden)void refreshWebSecondary();};document.addEventListener('visibilitychange',resumeSecondary);window.addEventListener('online',resumeSecondary);
  const secondaryClock=setInterval(()=>{if(!scope.active()||currentTab!=="secondary"||document.hidden||secondaryForm())return;if(webSecondaryNeedsRefresh)void refreshWebSecondary();const key=JSON.stringify([secondarySubtab,...[...secondaryListings,...secondaryPositions].map(row=>row.event_deadline>Math.floor(Date.now()/1000))]);if(key!==secondaryClockKey){secondaryClockKey=key;render();}},500);
  scope.own(()=>{clearInterval(secondaryClock);document.removeEventListener('visibilitychange',resumeSecondary);window.removeEventListener('online',resumeSecondary);});
  // Начальная отрисовка
  render();

  // Входящие приглашения — грузим сразу (не зависят от chainEvents),
  // чтобы бейдж на вкладке "Моё" появился сразу при открытии маркета.
  if(currentTab!=="my"&&currentTab!=="secondary")loadIncomingInvitations(render, scope);
  if (currentTab === "secondary") void refreshWebSecondary();

  // Personal data follows the wallet index; public pages are independent.
  if(currentTab==="my")void refreshWebProfile();else if(currentTab!=="secondary"){void loadChainEvents(render,null,scope);void loadUserData(()=>{render();if(userAddress)void loadMyBets(render,scope);},scope);}

  // Реальные пороги рейтинга (Бронза/Серебро/Золото) из конфига контракта —
  // до ответа сети используются дефолты, совпадающие с реальными настройками
  // контракта по умолчанию, так что бейджи верны уже с первой отрисовки.
  if(currentTab!=="my"&&currentTab!=="secondary")loadRatingThresholds(render);

  const liveCatalog=createLiveCatalog({
    active:()=>scope.active()&&currentTab==='events'&&!chainLoading&&!catalogMoreLoading&&document.visibilityState!=='hidden',
    events:()=>chainEvents,begin:()=>scope.begin('events-live'),
    read:before=>invoke('get_market_events_page',{beforeId:before,limit:20}),map:mapBlockchainEvent,
    commit:page=>{
      chainEvents=page.events;catalogCursor=page.cursor;catalogHasMore=page.hasMore;chainError=null;
      const owner=scope.begin('events-live-names'), rows=page.events;
      const missing=rows.filter(ev=>typeof ev.creator!=='object'||ev.opponent&&!ev.opponentName);
      if(missing.length)void enrichCatalogNames(missing,render,()=>owner()&&chainEvents===rows).catch(()=>{});
    },
    changed:()=>{if(!composingInput&&!composingSection)render();},
    error:value=>{if(catalogLiveError!==value){catalogLiveError=value;render();}},
  });
  const liveTimer=setInterval(()=>liveCatalog.tick(),1000);
  scope.own(()=>clearInterval(liveTimer));
  const autoRefresh=()=>{if(currentTab==='events'){if(chainLoading||chainEvents===null){refreshQueued=true;return;}void liveCatalog.refresh();}else doRefresh();};

  // ── Real-time обновление ────────────────────────────────────────────────────
  // The server stream triggers background reads without clearing visible cards.
  // A five-second marker check and a thirty-second catalog read recover missed
  // stream events. The local clock also repaints deadline changes every second.
  invoke("start_market_sse").catch(() => {});
  void scope.subscribe(listen, "market_activity", autoRefresh);

  scope.own(startSmartPoll({
    ownerScreen: "market-main",
    marker: () => invoke("get_market_activity_marker"),
    onChange: autoRefresh,
    intervalMs: 5000,
    enabled:()=>currentTab!=="my"&&currentTab!=="secondary",
  }));
  // WebSocket-подписку тоже запускаем — она сейчас молча не подключается (нода не
  // поддерживает), но если поддержку когда-нибудь добавят, обновления придут ещё
  // и мгновенно, без изменений кода. doRefresh идемпотентен (защита chainLoading).
  invoke("start_market_subscription").catch(() => {});
  void scope.subscribe(listen, "market_update", autoRefresh);

  const resumeProfile=()=>{if(!document.hidden)void refreshWebProfile();};document.addEventListener("visibilitychange",resumeProfile);window.addEventListener("online",resumeProfile);scope.own(()=>{document.removeEventListener("visibilitychange",resumeProfile);window.removeEventListener("online",resumeProfile);});
  // ── Навигация по нижним вкладкам ──────────────────────────────────────
  navBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      navBtns.forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      const previousTab=currentTab;currentTab = btn.dataset.tab;if(["my","secondary"].includes(previousTab)&&currentTab==="events"&&chainEvents===null)queueMicrotask(()=>{if(scope.active())doRefresh();});
      if (currentTab === "secondary") {for(const key of ["secondary","secondary-positions","secondary-history","wallet"])scope.begin(key);secondaryLoading=false;secondaryMoreLoading=false;secondaryPositionsLoading=false;secondaryHistory.loading=false;secondarySubtab="menu";userAddress=toSdk3Address(getCurrentWalletAddress());userLoading=false;}
      if (currentTab === "my") {for(const kind of ["wallet","profile-identity","personal","incoming"])scope.begin(kind);userLoading=false;personalLoading=false;incomingLoading=false;myBetsSubtab = "menu";queueMicrotask(()=>void refreshWebProfile());}
      content.scrollTop = 0;
      render();
    });
  });

  // ── Подтверждение и восстановление операций вторичного рынка ─────────────
  const secondaryListing = mountSecondaryListing(el, {
    isBlocked: () => !scope.active() || marketOperationBlocked,
    refreshOperations,
    onChanged: async () => {
      if (!scope.active()) return;
      window.__marketMyBetsCache = null;
      await refreshWebSecondary();
    },
  });

  const secondaryPurchase = mountSecondaryPurchase(el, {
    isBlocked: () => !scope.active() || marketOperationBlocked,
    refreshOperations,
    onPurchased: async () => {
      if (!scope.active()) return;
      window.__marketMyBetsCache = null;
      await refreshWebSecondary();
    },
  });

  const invitationRejection = mountInvitationRejection(el, {
    isBlocked: () => !scope.active() || marketOperationBlocked,
    refreshOperations,
    onDeclined: async () => {
      if (!scope.active()) return;
      window.__marketIncomingCache = null;
      window.__marketMyBetsCache = null;
      doRefresh();
    },
  });

  // ── Принятие частного пари ────────────────────────────────────────────────
  const invitationAcceptance = mountInvitationAcceptance(el, {
    isBlocked: () => !scope.active() || marketOperationBlocked,
    refreshOperations,
    onAccepted: async () => {
      if (!scope.active()) return;
      window.__marketIncomingCache = null;
      window.__marketMyBetsCache = null;
      currentTab = "my";
      myBetsSubtab = "bets";
      render();
      updateIncomingBadge();
      doRefresh();
    },
  });

  // Показать/скрыть пароль в оверлее принятия пари
  el.querySelector("#acceptPwdToggle").addEventListener("click", () => {
    const input = el.querySelector("#acceptPwdInput");
    const isPwd = input.type === "password";
    input.type = isPwd ? "text" : "password";
    el.querySelector("#acceptPwdToggle").textContent = isPwd ? "🙈" : "👁";
  });

  // ── Назад в главное меню ──────────────────────────────────────────────
  for (const button of el.querySelectorAll(".bottom-nav .nav-btn[data-tab]")) button.addEventListener("click", () => {
    const tab = button.dataset.tab;
    if (tab === "market") { if (currentTab !== "events") el.querySelector('.market-nav-btn[data-tab="events"]')?.click(); return; }
    navigateTo(NAV_ROUTES[tab]);
  });
  el.querySelector("#btnHome").addEventListener("click", () => {
    if (currentTab === "my" && myBetsSubtab !== "menu") {
      myBetsSubtab = "menu";
      content.scrollTop = 0;
      render();
      return;
    }
    if (currentTab === "secondary" && secondarySubtab !== "menu") {
      secondarySubtab = "menu";
      content.scrollTop = 0;
      render();
      return;
    }
    navigateTo(params.returnToScreen || "main");
  });

  // ── Помощник #4ALL ───────────────────────────────────────────────────
  el.querySelector("#btnMarketAssistant").addEventListener("click", () => {
    navigateTo("ai-manager", { from: "market-main" });
  });

  // ── Обновить события (общая функция) ─────────────────────────────────
  function doRefresh() {
    if(currentTab==="secondary")return refreshWebSecondary();
    if(currentTab==="my"){void refreshWebProfile();return;}
    if (!scope.active()) return;
    void banAccess.refresh();
    if (currentTab === 'my' && myBetsSubtab === 'history' && getCurrentWalletAddress()) void profileArchive.load();
    if (secondaryHistory.loading || chainLoading || catalogMoreLoading || personalLoading || userLoading || secondaryLoading || secondaryMoreLoading || secondaryPositionsLoading || secondarySoldLoading || secondaryPositionPages.positions.moreLoading || secondaryPositionPages.history.moreLoading) { refreshQueued = true; return; }
    // Invalidate all reads before clearing flags, including delayed names/bets.
    scope.invalidate();
    resetReadState();

    void loadChainEvents(render, null, scope);
    void loadUserData(() => { render(); if (userAddress) void loadMyBets(render, scope); }, scope);
    loadIncomingInvitations(render, scope);
    if (currentTab === "secondary") {
      loadSecondaryData(render, scope);
    }
  }

  // ── Действия списка и повтор чтения после ошибки ──
  content.addEventListener("click", (e) => {
    const pageButton=e.target.closest("[data-list-view]");
    if (pageButton && scope.active() && pageButton.isConnected && !pageButton.disabled) {
      const key=currentTab==="events"?"catalog":currentTab==="my"?`my-${myBetsSubtab}`:`trade-${secondarySubtab}`;
      if (pageButton.dataset.listView===key && moveMarketListView(marketListViews,key,pageButton.dataset.listDirection,pageButton.dataset.listOffset)) {
        content.scrollTop=0;render();
        content.querySelector(`#range-${key}`)?.focus();
      }
      return;
    }
    if (e.target.closest("[data-market-retry]")) doRefresh();
    if (e.target.closest("[data-secondary-more]")) void loadSecondaryListings(render, scope, true);
    const positionMore=e.target.closest("[data-position-more]");
    if (positionMore && ["positions","history"].includes(positionMore.dataset.positionMore)) void loadSecondaryPositions(render,scope,positionMore.dataset.positionMore==="history",true);
    if(e.target.closest("[data-trade-connect]"))void connectArchive();
    const tradeFilter=e.target.closest("[data-trade-filter]");
    if(tradeFilter&&['all','buy','sell'].includes(tradeFilter.dataset.tradeFilter)){secondaryHistory.filter=tradeFilter.dataset.tradeFilter;render();}
    if(e.target.closest("[data-trade-more]"))void loadTradeHistory(render,scope,true);
    if(e.target.closest("[data-trade-retry]"))void loadTradeHistory(render,scope,secondaryHistory.loaded&&secondaryHistory.before!==null);
    const more = e.target.closest("[data-market-more]");
    if (more?.dataset.marketMore === "catalog" && currentTab==="events" && !more.disabled
        && revealMarketResults(getFilteredEvents(),"catalog",marketListViews,catalogResultKey())){
      content.scrollTop=0;render();content.querySelector('#range-catalog')?.focus();
    }
    if (more?.dataset.marketMore === "personal" && currentTab==="my" && ["bets","events","history"].includes(myBetsSubtab) && !more.disabled
        && revealMarketResults(getPersonalList(myBetsSubtab).rows,`my-${myBetsSubtab}`,marketListViews,JSON.stringify(personalView[myBetsSubtab]))){
      content.scrollTop=0;render();content.querySelector(`#range-my-${myBetsSubtab}`)?.focus();
    }
    if (e.target.closest("[data-incoming-retry]")) void loadIncomingInvitations(render, scope);
    if (e.target.closest("[data-market-reset]")) {
      searchQuery = "";
      currentSpecial = "";
      currentCat = "all";
      statusFilter = "active";
      tokenFilter = "all";
      sortBy = "newest";
      persistMarketFilters();
      render();
    }
  });

  // ── Pull-to-refresh (свайп вниз для обновления) ───────────────────────
  attachPullToRefresh(content, el.querySelector("#ptrIndicator"), doRefresh, {canStart:()=>currentTab!=="events"&&currentTab!=="my"&&currentTab!=="secondary"});

  // ── FAB: создать событие ────────────────────────────────────────────────
  // Кнопка «Создать событие» стоит в строке «Фильтры» (15.11.2026, раньше — плавающая внизу справа);
  // каталог перерисовывается, поэтому нажатие ловим на экране целиком.
  el.addEventListener("click", event => {
    const button = event.target.closest?.("#btnCreate");
    if (!button || button.disabled || marketOperationBlocked) return;
    navigateTo("market-create");
  });
  return cleanup;
});

export function initMarketMainScreen() {}
// Подсказка в поле поиска: короткая на телефоне, полная на мониторе; меняется при смене ширины окна.
const NARROW = window.matchMedia("(max-width: 767px)");
NARROW.addEventListener?.("change", () => {
  const input = document.querySelector("#searchInput"), text = marketCatalogText(getMarketLocale());
  if (input) input.placeholder = NARROW.matches ? text.search : text.placeholder;
});
