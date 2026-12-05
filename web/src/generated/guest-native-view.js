// Generated from the actual app templates. No session, invoke or signing code.
import {escapeMarketText,marketCardPhase,marketCatalogText,marketDeadlineText} from './app/utils/market-catalog.js';
import {likesOf} from '../core/community.js';
import {tokenSymbol,tokenDecimals} from './app/utils/market-data.js';
import {shortAddress,toSdk3Address} from './app/utils/address.js';
import {formatTokenAmount} from './app/utils/token-amount.js';
import {publicEventStage,primaryBetAvailable,finalizationAvailable,publicDisputeAvailable} from './app/utils/market-stage.js';
import {privateResultAvailability} from './app/utils/market-private-result.js';
import {cancellationMode} from './app/utils/market-cancellation.js';
import {canAnnounceResult} from './app/utils/market-resolution.js';
import {publicationAvailable} from './app/utils/market-publication.js';
import {timeoutDetails} from './app/utils/market-timeout.js';
import {marketPoolFeeSummary} from './app/utils/market-bet-amount.js';
export function createGuestNativeView(locale='ru',ratingThresholds={silver:600,gold:800,diamond:0}){
 const getMarketLocale=()=>locale.startsWith('ru')?'ru':'en',getLocale=()=>locale.startsWith('ru')?'ru-RU':'en-GB';
 const userAddress=null,window={__marketMyBetsCache:null};
 function eventActionText(en,ru){return getLocale()==='ru-RU'?ru:en;}
 let thresholds = ratingThresholds;
let ratingDefault = 500;
let loaded = false;

let feeTiers = { bronze: 1, silver: 2, gold: 3, diamond: 3 };
let feeLoaded = false;

// 10.11.2026: четыре ранга. Даймонд включается, когда задан порог 68 (> 0).
function getRankKey(score) {
  const s = score || 0;
  if (thresholds.diamond > 0 && s >= thresholds.diamond) return "diamond";
  if (s >= thresholds.gold) return "gold";
  if (s >= thresholds.silver) return "silver";
  return "bronze";
}

const RANK_INFO = {
  diamond: { emoji: "💎", label: "Даймонд", color: "#7fdbff" },
  gold:   { emoji: "🥇", label: "Золото",  color: "#ffc107" },
  silver: { emoji: "🥈", label: "Серебро", color: "#b0bec5" },
  bronze: { emoji: "🥉", label: "Бронза",  color: "#cd7f32" },
};

function getRank(score) {
  return RANK_INFO[getRankKey(score)];
}


 const STATUS_LABELS = {
  active:   ["Active", "Активно"],
  "betting-closed": ["Betting closed", "Ставки закрыты"],
  closed:   ["Closed", "Закрыто"],
  cooling:  ["Cooling period", "Охлаждение"],
  disputed: ["Disputed", "Спор"],
  frozen:   ["Frozen", "Заморожено"],
  finished: ["Finished", "Завершено"],
  refund:   ["Refund", "Возврат"],
  timeout:  ["Result overdue", "Срок результата истёк"],
  ready:    ["Ready to finalize", "Можно завершить"],
  unknown:  ["Refresh required", "Нужно обновить"],
};

const CAT_EMOJI = {
  sports: "⚽", crypto: "₿", politics: "🏛",
  finance: "💰", entertainment: "🎬", esports: "🎮",
  tech: "💻", world: "🌍", science: "🔬",
  celebrities: "⭐", weather: "🌤", private: "🎲", other: "📦",
};

const CAT_LABELS = {
  sports: ["Sports", "Спорт"], crypto: ["Crypto", "Крипто"], politics: ["Politics", "Политика"],
  finance: ["Finance", "Финансы"], entertainment: ["Film & TV", "Кино и ТВ"], esports: ["Esports", "Киберспорт"],
  tech: ["Technology", "Технологии"], world: ["Economy / World", "Экономика / Мир"], science: ["Science", "Наука"],
  celebrities: ["Celebrities", "Знаменитости"], weather: ["Weather", "Погода"], private: ["Private bet", "Частное пари"], other: ["Other", "Другое"],
};

function esc(s = "") {
  return String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escAttr(s = "") {
  return esc(s).replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}

// Источник теперь можно описать текстом, а не только ссылкой (09.07.2026) —
// показываем кликабельной ссылкой, только если это действительно похоже на URL.
function isProbablyUrl(s = "") {
  return /^https?:\/\/[^\s"'<>]+$/i.test(String(s || "").trim());
}

// Формат даты создания "dd.mm.yyyy hh:mm" → "25 мая 2026, 18:30"
// (время необязательно — старые строки без времени тоже поддерживаются)
function formatCreatedAt(dateStr) {
  if (!dateStr) return "";
  try {
    const [datePart, timePart] = String(dateStr).trim().split(" ");
    const [d, m, y] = datePart.split(".");
    const date = new Date(Number(y), Number(m) - 1, Number(d));
    const base = date.toLocaleDateString(getLocale(), {
      day: "numeric", month: "short", year: "numeric",
    });
    return timePart ? `${base}, ${timePart}` : base;
  } catch { return ""; }
}

// Обратный отсчёт из unix timestamp (для блокчейн событий)
function buildDeadlineInfoFromUnix(deadlineUnix) {
  const utcDt = new Date(deadlineUnix * 1000);
  const diff  = utcDt - Date.now();

  let countdown = eventActionText("Ended", "Завершён");
  if (diff > 0) {
    const d = Math.floor(diff / 86400000);
    const h = Math.floor((diff % 86400000) / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    countdown = d > 0 ? eventActionText(`${d}d ${h}h ${m}m`, `${d}д ${h}ч ${m}м`) : h > 0 ? eventActionText(`${h}h ${m}m`, `${h}ч ${m}м`) : eventActionText(`${m}m`, `${m}м`);
  }

  const localStr = utcDt.toLocaleString(getLocale(), {
    day: "numeric", month: "long", hour: "2-digit", minute: "2-digit"
  }) + eventActionText(" (your local time)", " (ваш час)");

  const pad = n => String(n).padStart(2, "0");
  const utcStr = `${pad(utcDt.getUTCDate())}.${pad(utcDt.getUTCMonth()+1)}.${utcDt.getUTCFullYear()} ${pad(utcDt.getUTCHours())}:${pad(utcDt.getUTCMinutes())} UTC`;

  return { countdown, localStr, utcStr, isPast: diff <= 0 };
}

// Обратный отсчёт из строки "dd.mm.yyyy" + "hh:mm" (для mock событий)
function buildDeadlineInfoFromStr(deadline, deadlineTime) {
  if (!deadline) return { countdown: "—", localStr: "—", utcStr: "—", isPast: true };
  try {
    const parts = deadline.split(".");
    const time  = deadlineTime || "23:59";
    const utcDt = new Date(`${parts[2]}-${parts[1]}-${parts[0]}T${time}:00Z`);
    const diff  = utcDt - Date.now();

    let countdown = eventActionText("Ended", "Завершён");
    if (diff > 0) {
      const d = Math.floor(diff / 86400000);
      const h = Math.floor((diff % 86400000) / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      countdown = d > 0 ? eventActionText(`${d}d ${h}h ${m}m`, `${d}д ${h}ч ${m}м`) : h > 0 ? eventActionText(`${h}h ${m}m`, `${h}ч ${m}м`) : eventActionText(`${m}m`, `${m}м`);
    }

    const localStr = new Date(utcDt).toLocaleString(getLocale(), {
      day: "numeric", month: "long", hour: "2-digit", minute: "2-digit"
    }) + eventActionText(" (your local time)", " (ваш час)");
    const utcStr = `${deadline} ${time} UTC`;

    return { countdown, localStr, utcStr, isPast: diff <= 0 };
  } catch {
    return { countdown: "—", localStr: deadline, utcStr: deadline, isPast: true };
  }
}

// ── Регистрация экрана ────────────────────────────────────────────────────

 function formatPool(val, symbol = "NACKL") {
  if (!val) return `0 ${symbol}`;
  if (typeof val === "string") return `${val} ${symbol}`; // число уже верное, единицу добавляем сами
  if (val >= 1000) return (val / 1000).toFixed(1) + "k " + symbol;
  return val.toFixed(0) + " " + symbol;
}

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
  const creatorLine = creator.name ? `<div class="ev-card-creator">${escape(creator.name)}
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
      <div class="market-event-pool"><span>${text.pool}: ${escape(formatPool(ev.pool, tokenSymbol(ev.bet_token)))}</span>${guestHeart(ev, phase, text, escape)}</div>
      <dl class="market-event-deadlines">
        <div><dt>${text.betsClose}</dt><dd>${escape(marketDeadlineText(raw.betting_deadline, locale))}</dd></div>
        <div><dt>${text.eventEnds}</dt><dd>${escape(marketDeadlineText(raw.deadline, locale))}</dd></div>
      </dl>
      ${role ? `<div class="market-event-role">${role}</div>` : ""}

    </div>`;
}
 // Гость видит число лайков; нажатие ♡ предлагает войти в кошелёк (main.js).
 function guestHeart(ev, phase, text, escape) {
  const likes = likesOf(ev.id);
  if (phase === "betting") return `<button type="button" class="ev-like" data-guest-like="${escape(ev.id)}" title="${text.likeLogin}" aria-label="${text.like}">♡ ${likes}</button>`;
  return likes > 0 ? `<span class="ev-like">♡ ${likes}</span>` : "";
 }

 return {card:renderEventCard,detail(ev,participantCounts=null){
  if(ev._raw?.is_private&&!ev._raw?.is_published)throw Error('GUEST_PRIVATE_EVENT');
  const isChainEvent=true,marketOperationBlocked=true,betTokenId=ev.bet_token,betTokenSymbol=tokenSymbol(betTokenId),myBets={},hasAnyBet=()=>false,betOn=()=>0;
  const claimQuote=null,claimableAmountNano=null,claimCheckFailed=false,settlementState=null,opponentName=ev.opponentName||null;
  let bettingDeadlineInfo,deadlineInfo;
    function refreshDeadlineInfos() {
    if (isChainEvent && ev._raw?.deadline) {
      bettingDeadlineInfo = buildDeadlineInfoFromUnix(ev._raw?.betting_deadline || ev._raw.deadline);
      deadlineInfo = buildDeadlineInfoFromUnix(ev._raw.deadline);
    }
  }

    function computeShares() {
    if (ev.shares) return ev.shares; // mock: уже проценты

    // Блокчейн: ev.pools = ["1.25 NACKL", "2.50 NACKL", ...]
    if (ev.pools && ev.pools.length > 0) {
      const vals  = ev.pools.map(p => parseFloat(p) || 0);
      const total = vals.reduce((a, b) => a + b, 0);
      if (total > 0) return vals.map(v => Math.round(v * 100 / total));
    }
    // Нет данных — равные доли
    const n = (ev.outcomes || []).length || 1;
    return (ev.outcomes || []).map(() => Math.round(100 / n));
  }

    function renderContent() {
    refreshDeadlineInfos();
    // Контракт держит статус OPEN до объявления результата — даже после дедлайна,
    // когда ставки уже не принимаются. Показываем это как «Закрыто», иначе
    // событие выглядит активным, хотя поставить уже нельзя.
    const nowSec = Math.floor(Date.now() / 1000);
    const publicStage = isChainEvent ? publicEventStage(ev, nowSec, getLocale()) : null;
    const shownStatus = publicStage?.status || ((ev.status === "active" && bettingDeadlineInfo.isPast && !deadlineInfo.isPast)
      ? "betting-closed"
      : (ev.status === "active" && deadlineInfo.isPast) ? "closed" : ev.status);
    const statusLabel = eventActionText(...(STATUS_LABELS[shownStatus] || STATUS_LABELS.unknown));
    // Для приватного пари подпись всегда «Частное пари» — что бы ни лежало в
    // поле категории. Приложение при создании ставит "private" само, но события,
    // созданные скриптами/старыми версиями, могут иметь "other" и показывались
    // как «Другое», хотя это частное пари.
    const isPrivateRaw = ev._raw?.is_private === true;
    const catEmoji    = isPrivateRaw ? "🎲" : (CAT_EMOJI[ev.category] || "📋");
    const catLabel    = eventActionText(...(isPrivateRaw ? CAT_LABELS.private : CAT_LABELS[ev.category] || CAT_LABELS.other));
    // Определяем создателя ПЕРЕД canBet — чтобы запретить ставку на своё событие
    const creatorAddr = ev.creatorAddress || (typeof ev.creator === "string" ? ev.creator : ev.creator?.address);
    const isCreator   = isChainEvent && userAddress && creatorAddr && userAddress === creatorAddr;

    // Для приватного пари у оппонента позиция уже зафиксирована через acceptInvitation
    // (фиксированная сумма = ставке создателя) — обычная кнопка ставки ему не нужна и
    // не сработает: контракт (placeBet, exit 196) отклоняет её и для creator, и для
    // opponent приватного пари, даже после публикации. Раньше это не проверялось —
    // оппонент видел рабочую на вид кнопку «Ваш исход», которая всегда отклонялась
    // впустую тратя газ (деньги контракт возвращает сам, но опыт вводит в заблуждение).
    const isOpponentOfPrivateBet = ev._raw?.is_private === true && userAddress
      && toSdk3Address(ev._raw?.opponent || ev.opponent || "") === userAddress;

    // Контракт разрешает позиции на оба исхода; проверяем стадию и роли.
    const canBet = !marketOperationBlocked && (isChainEvent
      ? !!userAddress && primaryBetAvailable(ev, !!isCreator, !!isOpponentOfPrivateBet, nowSec)
      : ev.status === "active" && !bettingDeadlineInfo.isPast);
    const showBars = shownStatus !== "active";

    const outcomes  = ev.outcomes || [];
    const shares    = computeShares();

    // Пул — строка (с блокчейна, без единицы — добавляем токен события) или
    // число (mock-данные).
    const poolStr = typeof ev.pool === "string"
      ? `${ev.pool} ${betTokenSymbol}`
      : ev.pool >= 1000
        ? (ev.pool / 1000).toFixed(1) + "k " + betTokenSymbol
        : (ev.pool || 0).toFixed(0) + " " + betTokenSymbol;

    // `participant_count` в старом ответе — число позиций/ставок. На экране
    // написано «Участников», поэтому используем только отдельный точный
    // расчёт уникальных адресов. До его ответа честно показываем «—».
    const totalParticipants = Number.isFinite(Number(participantCounts?.total))
      ? Number(participantCounts.total)
      // Мок-экран не подключён к контракту и не имеет позиций для точного
      // расчёта; его старое демонстрационное число оставляем только там.
      : (!isChainEvent && Number.isFinite(Number(ev.participants)) ? Number(ev.participants) : null);
    // Для отмены события важен не человек, а сам факт хотя бы одной позиции:
    // повторная ставка одного человека тоже запрещает отмену.
    const betPositionCount = Number(ev._raw?.participant_count ?? ev.participant_count ?? ev.participants ?? 0);

    // Refunds do not require a winner. Unknown amounts allow only another read.
    const claimBaseOk = isChainEvent && ["finished", "refund"].includes(ev.status);
    const canClaim = claimBaseOk && !marketOperationBlocked && claimQuote?.positions.length > 0 && claimableAmountNano !== null
      && BigInt(claimableAmountNano) > 0n;

    // Кнопка "Объявить результат" — только создатель, дедлайн прошёл, не завершено, не отменено.
    // Баг найден 11.07.2026: раньше isCreator здесь не проверялся — кнопку с надписью
    // "(только создатель)" видел и мог нажать любой пользователь (сама транзакция потом
    // отклонялась контрактом — require(msg.sender == creator) — но впустую тратился газ).
    // 13.07.2026: добавлена проверка !ev._raw?.is_private — для приватных пари контракт
    // resolveEvent отклоняет целиком (require(!e.isPrivate, 212)), у них свой сценарий
    // из двух шагов (см. canProposeResult/canRespondToPrivateResult ниже).
    const canResolve = isChainEvent && !marketOperationBlocked
      && canAnnounceResult(ev, isCreator, Math.floor(Date.now() / 1000));
    const emptyPublicAwaiting = isChainEvent && ev._raw?.is_private === false && ev._raw.total_pool === "0"
      && ev.status === "active" && !ev.cancelled && Number(ev._raw.deadline) > 0 && nowSec >= ev._raw.deadline;
    const cancelMode = cancellationMode(ev, isCreator, Math.floor(Date.now() / 1000));
    const canCancel = isChainEvent && !marketOperationBlocked && cancelMode !== null;

    // Кнопка "Подать спор" — владелец текущей позиции, только пока
    // реально длится охлаждение. Статус контракта меняется на finished лишь
    // после finalizeEvent, поэтому одного status === "cooling" недостаточно.
    const canDispute = isChainEvent && !marketOperationBlocked
      && publicDisputeAvailable(ev, hasAnyBet(), nowSec, !!isCreator);

    // ── Результат приватного пари (1 на 1) — отдельный двухшаговый сценарий ──
    // Публичный resolveEvent контракт для приватных пари не принимает (см. canResolve
    // выше) — там свои функции: сперва один из двух участников предлагает исход
    // (proposePrivateResult), затем второй либо соглашается (confirmPrivateResult),
    // либо оспаривает несогласие (disputePrivateResult). До 13.07.2026 в приложении
    // не было ни одной кнопки под эти функции — экран события молча предлагал
    // неработающую для приватных пари кнопку "Объявить результат".
    const isPrivateChainBet  = isChainEvent && ev._raw?.is_private === true;
    // toSdk3Address(...) обязателен здесь: userAddress (из get_wallet_info) приходит
    // уже в формате SDK 3.0, а ev._raw.opponent/result_proposer — сырые адреса с
    // провода (легаси "0:..."), без конвертации сравнение всегда было бы false.
    const opponentAddr       = toSdk3Address(ev._raw?.opponent || ev.opponent || "");
    const isParticipant      = isChainEvent && userAddress
      && (userAddress === creatorAddr || userAddress === opponentAddr);
    const pendingWinnerIdx   = Number(ev._raw?.pending_winner);
    const hasPendingProposal = pendingWinnerIdx >= 1 && pendingWinnerIdx <= outcomes.length;
    const isResultProposer   = hasPendingProposal
      && toSdk3Address(ev._raw?.result_proposer || "") === userAddress;

    const privateAvailability = privateResultAvailability(ev, !!isParticipant, isResultProposer, Math.floor(Date.now() / 1000));
    const canProposeResult = !marketOperationBlocked && privateAvailability.propose;
    const waitingForPrivateConfirm = privateAvailability.waiting;
    const canRespondToPrivateResult = !marketOperationBlocked && privateAvailability.confirm;

    // Публикация приватного пари (requestPublication) — обе стороны должны подтвердить
    // и внести половину requiredPublicDeposit каждая, тогда isPublished=true и включается 1% комиссии.
    const myPublicationApproved = isCreator
      ? !!ev._raw?.creator_publication_approved
      : !!ev._raw?.opponent_publication_approved;
    // Другая сторона уже подтвердила публикацию, а я ещё нет — стоит показать
    // это явно (а не молча ту же кнопку), иначе легко не заметить, что дело за мной.
    const otherSideApprovedPublication = isCreator
      ? !!ev._raw?.opponent_publication_approved
      : !!ev._raw?.creator_publication_approved;
    const canRequestPublication = isChainEvent && !marketOperationBlocked
      && publicationAvailable(ev, !!isParticipant, !!isCreator, Math.floor(Date.now() / 1000));

    // Временные метки для проверки тайм-аута и охлаждения
    const deadlineUnix  = ev._raw?.deadline    || 0;
    const coolingEnd    = ev._raw?.cooling_end || ev.cooling_end || 0;
    const disputeEndsAt = ev._raw?.dispute_expires_at || 0;
    // Unknown contract timing must not turn into an invented seven-day deadline.
    const resolveByUnix = Number.isSafeInteger(ev._raw?.resolve_by) && ev._raw.resolve_by > 0
      ? ev._raw.resolve_by : 0;
    const timeout = timeoutDetails(ev, nowSec, getLocale());

    // ── Таймер вверху экрана: показывает веху ТЕКУЩЕЙ фазы ──────────────────
    // Раньше здесь всегда был дедлайн приёма ставок, поэтому после его
    // прохождения пользователь видел «Завершён» и больше не понимал, сколько
    // осталось до объявления результата / конца охлаждения / решения спора.
    let phaseTimer = { label: eventActionText("Betting deadline", "Дедлайн приёма ставок"), info: bettingDeadlineInfo, hint: "" };
    if (ev.cancelled) {
      phaseTimer = { label: eventActionText("Event cancelled — check your refund", "Событие отменено — проверьте возврат"), info: deadlineInfo, hint: "" };
    } else if (ev.status === "finished") {
      phaseTimer = { label: eventActionText("Event finished", "Событие завершено"), info: deadlineInfo, hint: "" };
    } else if (ev.disputed) {
      phaseTimer = disputeEndsAt > 0
        ? { label: eventActionText("⚖️ Dispute — administrator decision", "⚖️ Спор — решение администратора"), info: buildDeadlineInfoFromUnix(disputeEndsAt),
            hint: eventActionText("The administrator must decide by this time", "До этого времени администратор должен вынести решение") }
        : { label: eventActionText("⚖️ Dispute — administrator decision", "⚖️ Спор — решение администратора"), info: deadlineInfo, hint: "" };
    } else if (timeout?.refund_mode === 4) {
      phaseTimer = { label: timeout.ready ? eventActionText("Invitation expired", "Приглашение просрочено") : eventActionText("Invitation acceptance deadline", "Срок принятия приглашения"),
        info: buildDeadlineInfoFromUnix(timeout.deadline),
        hint: timeout.ready ? eventActionText("The bet can be cancelled to start refunds", "Можно отменить пари и начать возврат") : eventActionText("The bet can be cancelled after this deadline", "После истечения срока пари можно отменить") };
    } else if (ev.status === "cooling" && coolingEnd > nowSec) {
      phaseTimer = { label: eventActionText("❄️ Cooling period — the result can be disputed", "❄️ Охлаждение — можно оспорить результат"),
                     info: buildDeadlineInfoFromUnix(coolingEnd),
                     hint: eventActionText("After this time the event can be finalized to open payouts", "После этого событие можно завершить и получить выплаты") };
    } else if (ev.status === "cooling" && coolingEnd > 0) {
      phaseTimer = { label: eventActionText("✅ Cooling period ended", "✅ Охлаждение завершено"),
                     info: buildDeadlineInfoFromUnix(coolingEnd),
                     hint: eventActionText("The dispute period ended. Finalize the event to open payouts", "Срок для спора закончился. Событие можно завершить и получить выплаты") };
    } else if (ev.status === "active" && bettingDeadlineInfo.isPast && !deadlineInfo.isPast) {
      phaseTimer = { label: eventActionText("Event deadline", "Дедлайн события"), info: deadlineInfo,
                     hint: eventActionText("New stakes are closed; the secondary market remains open", "Новые ставки закрыты; вторичный рынок продолжает работать") };
    } else if (ev.status === "active" && deadlineInfo.isPast && resolveByUnix > 0 && ev._raw?.is_private === true
               && hasPendingProposal) {
      // PM5 v12 (22.11.2026): «молчание = согласие» — без ответа к сроку предложенный результат принимается.
      const responseInfo = buildDeadlineInfoFromUnix(resolveByUnix);
      phaseTimer = { label: responseInfo.isPast
                       ? eventActionText("✅ Response time ended — the proposed result is accepted", "✅ Время на ответ истекло — предложенный результат принимается")
                       : eventActionText("⏳ Result proposed — awaiting the other side", "⏳ Результат предложен — ждём ответа второй стороны"),
                     info: responseInfo,
                     hint: responseInfo.isPast
                       ? eventActionText("The contract accepts the result automatically within a few minutes", "Контракт примет результат автоматически в течение нескольких минут")
                       : eventActionText("Without a confirmation or dispute by this time, the proposed result is accepted", "Если до этого времени не будет подтверждения или спора, предложенный результат примут") };
    } else if (ev.status === "active" && deadlineInfo.isPast && resolveByUnix > 0) {
      phaseTimer = { label: eventActionText("⏳ Event ended — awaiting the result", "⏳ Событие завершено — ждём результат"),
                     info: buildDeadlineInfoFromUnix(resolveByUnix),
                     hint: eventActionText("After this deadline refunds can be started", "После истечения срока можно запустить возврат ставок") };
    }

    if (publicStage) {
      phaseTimer = { label: publicStage.label,
        info: publicStage.deadline === null
          ? { countdown: "—", localStr: "—", utcStr: "—", isPast: true }
          : buildDeadlineInfoFromUnix(publicStage.deadline), hint: publicStage.hint };
    }

    const canTimeout = isChainEvent && !marketOperationBlocked && timeout?.ready === true
      && (timeout.refund_mode !== 2 || settlementState?.status === 4 && !settlementState.completed
        && !settlementState.frozen && settlementState.next_index < settlementState.total);

    // Кнопка "Завершить событие" (finalizeEvent) — охлаждение закончилось, споров нет.
    // Открывает выплаты для всех участников. Может нажать любой пользователь.
    // Доступность определяется прочитанной стадией и журналом операций.
    const canFinalize = isChainEvent && !marketOperationBlocked
      && finalizationAvailable(ev, nowSec);

    // Блок исходов
    const outcomesHtml = outcomes.map((name, i) => {
      const share   = shares[i] ?? Math.round(100 / (outcomes.length || 1));
      const isWinner = ev.winner === (i + 1); // контракт хранит winner с индексом от 1
      const isMyBet  = betOn(i) > 0;
      const poolStr2 = ev.pools?.[i] !== undefined
        ? `${ev.pools[i]} ${betTokenSymbol}`
        : ((ev.pool || 0) * share / 100).toFixed(0) + " " + betTokenSymbol;
      // Доля пула — это деньги, а не люди. Счётчик берём из отдельного
      // точного ответа: уникальные владельцы позиций именно этого исхода.
      const exactOutcomeCount = participantCounts?.outcomes?.[i];
      const partCount = Number.isFinite(Number(exactOutcomeCount))
        ? Number(exactOutcomeCount)
        : (!isChainEvent && totalParticipants !== null
          ? Math.round(totalParticipants * share / 100)
          : null);
      // 06.08.2026: ставить можно на ЛЮБОЙ исход в любой момент, в том числе
      // на противоположный уже поставленному — сам контракт (placeBet) этого
      // не запрещает, поэтому и в интерфейсе ограничение снято (как на
      // Polymarket — там тоже можно держать обе стороны одновременно).
      const canBetOutcome = canBet;
      // 11.11.2026: пока ставки открыты, по исходам не показываем ни суммы, ни число людей —
      // только общий пул и общее число участников. Распределение видно после закрытия ставок.

      if (showBars) {
        const barColor = isWinner ? "#00e676" : isMyBet ? "#4fc3f7" : "#333";
        return `
          <div style="margin-bottom:16px;">
            <div class="event-outcome-summary" style="display:flex; justify-content:space-between; gap:12px; align-items:center; margin-bottom:5px;">
              <span style="font-size:14px; color:${isWinner ? "#00e676" : isMyBet ? "#4fc3f7" : "#e0e0e0"}; font-weight:500;">
                <span lang="en">${esc(name)}</span>${isWinner ? eventActionText(" ✓ Winner", " ✓ Победитель") : ""}${isMyBet ? eventActionText(" ← your stake", " ← ваша ставка") : ""}
              </span>
              <span style="flex-shrink:0; font-size:12px; color:#666; text-align:right; line-height:1.4;">
                
                <span style="color:#444;">${partCount === null ? "—" : partCount} ${eventActionText("participants", "чел.")}</span>
              </span>
            </div>
            <div class="outcome-bar-wrap">
              <div class="outcome-bar-fill" style="width:${share}%; background:${barColor};"></div>
            </div>
          </div>`;
      } else if (canBetOutcome) {
        return `
          <button class="outcome-btn" data-idx="${i}" data-name="${escAttr(name)}">
            <span lang="en">${esc(name)}</span>${isMyBet ? eventActionText(` · your stake: ${betOn(i)} ${betTokenSymbol}`, ` · ваша ставка: ${betOn(i)} ${betTokenSymbol}`) : ""}
          </button>`;
      } else {
        return `
          <div style="margin-bottom:12px;">
            <div class="event-outcome-summary" style="font-size:14px; color:#888;"><span lang="en">${esc(name)}</span></div>
          </div>`;
      }
    }).join("");

    // Блок после ставки — перечисляем ВСЕ исходы, на которые есть ставка
    // (теперь их может быть несколько, включая противоположные — см. myBets).
    const myBetsLines = Object.entries(myBets)
      .filter(([, amount]) => amount > 0)
      .map(([idx, amount]) => eventActionText(`${amount} ${betTokenSymbol} on “${esc(outcomes[idx] || "—")}”`, `${amount} ${betTokenSymbol} на «${esc(outcomes[idx] || "—")}»`))
      .join(", ");
    const betConfirmedHtml = hasAnyBet() && shownStatus === "active" ? `
      <div style="background:#0d1f0d; border:1px solid #00e676; border-radius:12px;
                  padding:12px 14px; margin-bottom:16px;">
        <div style="color:#00e676; font-size:14px; font-weight:600; margin-bottom:4px;">${eventActionText("✅ Stake confirmed", "✅ Ставка принята")}</div>
        <div style="color:#aaa; font-size:13px;">${myBetsLines}</div>
        <div style="color:#555; font-size:12px; margin-top:4px;">${eventActionText("Your current stakes are shown above. The result can be announced after the event deadline.", "Ваши текущие ставки показаны выше. Результат можно объявить после дедлайна события.")}</div>
      </div>` : "";

    // До первой ставки поясняем доли денег в пуле. Это не число участников.
    // Суммы и проценты по исходам во время приёма ставок скрыты, подсказка о них не нужна.
    const hintHtml = "";

    // Кнопка "Завершить событие" — охлаждение закончилось, открыть выплаты
    const finalizeHtml = canFinalize ? `
      <button class="btn-secondary" id="btnFinalize"
        style="width:100%; margin-bottom:12px; border-color:#00e676; color:#00e676;">
        ${eventActionText("✅ Finalize event — open participant payouts", "✅ Завершить событие — открыть выплаты участникам")}
      </button>` : "";

    // Кнопка "Получить выплату"
    const claimHtml = canClaim ? `
      <button class="btn-primary" id="btnClaim"
        style="width:100%; margin-bottom:12px; background:#ffc107; color:#000;">
        ${ev.status === "refund" ? eventActionText("↩ Claim next refund", "↩ Получить следующий возврат") : eventActionText("💰 Claim next payout", "💰 Получить следующую выплату")} (${claimQuote.positions.length})
      </button>
      <p style="font-size:12px; color:#888;">${eventActionText("Available:", "Доступно:")} ${formatTokenAmount(claimQuote.total_amount, tokenDecimals(claimQuote.bet_token))} ${tokenSymbol(claimQuote.bet_token)}. ${eventActionText("Each position is confirmed separately.", "Каждая позиция подтверждается отдельно.")}</p>` : claimBaseOk && !marketOperationBlocked && (claimCheckFailed || claimableAmountNano === null) ? `
      <p role="status" style="font-size:13px; color:#aaa;">${claimCheckFailed
        ? eventActionText("Could not load your payout. Retrying automatically…", "Не удалось загрузить выплату. Повторяем автоматически…")
        : eventActionText("Loading your payout…", "Загружаем выплату…")}</p>` : "";

    // Кнопка "Объявить результат"
    const resolveHtml = canResolve ? `
      <button class="btn-secondary" id="btnResolve"
        style="width:100%; margin-bottom:12px; border-color:#ff9800; color:#ff9800;">
        ${eventActionText("🏆 Announce result (creator only)", "🏆 Объявить результат (только создатель)")}
      </button>` : "";

    // Результат приватного пари — предложить исход / ждать подтверждения / согласиться или оспорить
    let privateResultHtml = "";
    if (canProposeResult) {
      privateResultHtml = `
        <div style="background:#111; border:1px solid #1e1e1e; border-radius:10px; padding:14px; margin-bottom:12px;">
          <div style="font-size:13px; font-weight:600; color:#e0e0e0; margin-bottom:8px;">${eventActionText("🏆 Propose a result", "🏆 Предложить результат")}</div>
          <div style="font-size:11px; color:#666; margin-bottom:10px;">
            ${eventActionText("The deadline has passed. Choose an outcome; the other participant must confirm or dispute it.", "Дедлайн прошёл. Выберите исход — второй участник должен будет подтвердить его или оспорить.")}
          </div>
          ${outcomes.map((name, i) => `
            <button class="btn-secondary propose-outcome-btn" data-widx="${i}"
              style="width:100%; margin-bottom:8px; padding:12px; text-align:left; font-size:13px;
                     border-color:#ff9800; color:#ff9800;">
              ${i + 1}. <span lang="en">${esc(name)}</span>
            </button>`).join("")}
        </div>`;
    } else if (waitingForPrivateConfirm) {
      const proposedName = outcomes[pendingWinnerIdx - 1] || eventActionText(`Outcome ${pendingWinnerIdx}`, `Исход ${pendingWinnerIdx}`);
      privateResultHtml = `
        <div style="padding:12px 14px; background:#1a1000; border:1px solid #3a2800; border-radius:10px;
                    margin-bottom:12px; font-size:12px; color:#ff9800;">
          ${eventActionText(`⏳ You proposed “${esc(proposedName)}”. Awaiting the other participant’s confirmation.${resolveByUnix > 0 ? ` If there is no answer by ${buildDeadlineInfoFromUnix(resolveByUnix).localStr}, the result is accepted automatically.` : ""}`, `⏳ Вы предложили исход «${esc(proposedName)}». Ждём подтверждения от второго участника.${resolveByUnix > 0 ? ` Если ответа не будет до ${buildDeadlineInfoFromUnix(resolveByUnix).localStr}, результат примут автоматически.` : ""}`)}
        </div>`;
    } else if (canRespondToPrivateResult) {
      const proposedName = outcomes[pendingWinnerIdx - 1] || eventActionText(`Outcome ${pendingWinnerIdx}`, `Исход ${pendingWinnerIdx}`);
      privateResultHtml = `
        <div style="background:#111; border:1px solid #1e1e1e; border-radius:10px; padding:14px; margin-bottom:12px;">
          <div style="font-size:13px; font-weight:600; color:#e0e0e0; margin-bottom:8px;">${eventActionText("🏆 Result proposed", "🏆 Предложен результат")}</div>
          <div style="font-size:12px; color:#aaa; margin-bottom:12px;">
            ${eventActionText("The other participant proposed:", "Второй участник предложил исход:")} «<b style="color:#ff9800;">${esc(proposedName)}</b>»
          </div>
          ${resolveByUnix > 0 ? `<div style="font-size:12px; color:#ff9800; margin-bottom:12px;">
            ${eventActionText(`Confirm or dispute by ${buildDeadlineInfoFromUnix(resolveByUnix).localStr}. If you do not answer, the proposed result is accepted.`, `Подтвердите или оспорьте до ${buildDeadlineInfoFromUnix(resolveByUnix).localStr}. Если не ответите, предложенный результат примут.`)}
          </div>` : ""}
          <div style="display:flex; gap:10px;">
            <button class="btn-primary" id="btnConfirmPrivateResult" style="flex:1; padding:10px; font-size:13px;">
              ${eventActionText("✅ Agree", "✅ Согласен")}
            </button>
            <button class="btn-secondary" id="btnDisputePrivateResult"
              style="flex:1; padding:10px; font-size:13px; border-color:#ff5252; color:#ff5252;">
              ${eventActionText("⚖️ Disagree", "⚖️ Не согласен")}
            </button>
          </div>
        </div>`;
    } else if (isPrivateChainBet && isParticipant && ev.disputed && hasPendingProposal) {
      privateResultHtml = `
        <div style="padding:12px 14px; background:#1a0000; border:1px solid #3a0000; border-radius:10px;
                    margin-bottom:12px; font-size:12px; color:#ff5252;">
          ${eventActionText("⚖️ Dispute opened — the administrator will decide the result.", "⚖️ Спор открыт — решение по результату примет администратор.")}
        </div>`;
    }

    // Кнопка "Подать спор" (участник, фаза охлаждения)
    const disputeHtml = canDispute ? `
      <button class="btn-secondary" id="btnDispute"
        style="width:100%; margin-bottom:12px; border-color:#ff9800; color:#ff9800;">
        ${eventActionText("⚖️ Dispute the result", "⚖️ Подать спор — результат неверный")}
      </button>` : (isChainEvent && hasAnyBet() && ev.status === "cooling" && ev.disputed ? `
      <div style="padding:10px 14px; background:#1a1000; border:1px solid #3a2800;
                  border-radius:10px; margin-bottom:12px; font-size:12px; color:#ff9800;">
        ${eventActionText("⚖️ Dispute already opened — awaiting the administrator’s decision", "⚖️ Спор уже подан — ожидайте решения администрации")}
      </div>` : "");

    // При тайм-ауте публичного события участники получают ставки и
    // пропорциональные доли залога создателя.
    const timeoutHtml = canTimeout ? `
      <button class="btn-secondary" id="btnTimeout"
        style="width:100%; margin-bottom:12px; border-color:#ff5252; color:#ff5252;">
        ⏰ ${timeout.title}
      </button>` : isChainEvent && ev.status === "active" && !timeout
        ? `<p style="font-size:12px; color:#888;">${eventActionText("The refund deadline could not be read. Refresh the event before acting.", "Срок возврата не получен. Обновите событие перед действием.")}</p>` : "";

    // Кнопка "Отменить событие" (только создатель, только без ставок)
    const cancelHtml = canCancel ? `
      <button class="btn-secondary" id="btnCancelEvent"
        style="width:100%; margin-bottom:12px; border-color:#ff5252; color:#ff5252; opacity:0.8;">
        🗑 ${cancelMode === 4 ? eventActionText("Withdraw invitation", "Отозвать приглашение") : eventActionText("Cancel empty event", "Отменить пустое событие")}
    </button>` : (isCreator && ev.status === "active" && betPositionCount > 0 && !(ev._raw?.is_private && ev._raw?.invite_accepted === false) ? `
      <div style="padding:10px 14px; background:#1a0a0a; border:1px solid #3a1a1a;
                  border-radius:10px; margin-bottom:12px; font-size:12px; color:#666;">
          ${eventActionText("🔒 Cannot cancel —", "🔒 Отменить нельзя —")} ${totalParticipants === null
            ? eventActionText("there are already stakes on this event", "по событию уже есть ставки")
            : eventActionText(`there are already ${totalParticipants} participants`, `уже есть ${totalParticipants} участник(ов)`)}
      </div>` : "");

    // Создатель
    const creator  = ev.creator || {};
    const creatorName = typeof creator === "string"
      ? shortAddress(creator, 12, 8)        // имя кошелька ещё не подгрузилось
      : creator.name || "";
    const creatorScore = typeof creator === "object" ? (creator.score || 0) : 0;
    const rank     = getRank(creatorScore);
    const isPrivateBet = ev.category === "private" && ev.opponent;

    const creatorHtml = creatorName ? `
      <div style="background:#111; border:1px solid #1e1e1e; border-radius:10px;
                  padding:10px 14px; margin-bottom:14px;">
        ${isPrivateBet ? `
          <div style="display:flex; align-items:center; gap:8px; margin-bottom:8px; flex-wrap:wrap;">
            <span style="font-size:14px; color:#aaa;">👤 ${esc(creatorName)}</span>
            <span style="font-size:14px; color:#555; margin:0 4px;">🤝</span>
            <span style="font-size:14px; color:#aaa;">${esc(opponentName || shortAddress(ev.opponent, 10, 6))}</span>
            <span style="font-size:11px; color:#ffd600; margin-left:auto; font-weight:600;">${eventActionText("🔒 Private bet", "🔒 Частное пари")}</span>
          </div>` : `
          <div style="display:flex; align-items:center; flex-wrap:wrap; gap:4px; margin-bottom:5px;">
            <span style="font-size:14px; color:#aaa;">👤 ${esc(creatorName)}</span>
            ${creatorScore > 0
              ? `<span style="font-size:11px; font-weight:700; color:${rank.color}; margin-left:6px;">${rank.emoji} ${eventActionText(({"Даймонд":"Diamond", "Золото":"Gold", "Серебро":"Silver", "Бронза":"Bronze"})[rank.label] || rank.label, rank.label)}</span>`
              : ""}
          </div>`}
        ${canRequestPublication ? `
          ${otherSideApprovedPublication ? `
          <div style="width:100%; margin-top:10px; background:#1a1000; border:1px solid #3a2800;
                      border-radius:8px; color:#ff9800; font-size:12px; padding:8px; text-align:center;">
            ✅ ${esc(isCreator ? (opponentName || eventActionText("The other participant", "Вторая сторона")) : (creatorName || eventActionText("The other participant", "Вторая сторона")))} ${eventActionText("already approved publication — your approval is next", "уже подтвердил(а) публикацию — очередь за вами")}
          </div>` : ""}
          <button id="btnMakePublic"
            style="width:100%; margin-top:${otherSideApprovedPublication ? "8" : "10"}px;
                   background:${otherSideApprovedPublication ? "#1a1000" : "#111"};
                   border:1px solid ${otherSideApprovedPublication ? "#ff9800" : "#444"};
                   border-radius:8px; color:${otherSideApprovedPublication ? "#ff9800" : "#aaa"};
                   font-size:12px; padding:8px; cursor:pointer;">
            ${eventActionText("🌐 Publish bet", "🌐 Опубликовать пари")}
          </button>` : isPrivateBet && myPublicationApproved && !ev._raw?.is_published ? `
          <div style="width:100%; margin-top:10px; background:#111; border:1px solid #333;
                      border-radius:8px; color:#888; font-size:12px; padding:8px; text-align:center;">
            ${eventActionText("⏳ Awaiting the other participant’s approval", "⏳ Ждём подтверждения второй стороны")}
          </div>` : isPrivateBet && ev._raw?.is_published ? `
          <div style="width:100%; margin-top:10px; background:#111; border:1px solid #00e676;
                      border-radius:8px; color:#00e676; font-size:12px; padding:8px; text-align:center;">
            ${eventActionText("✅ Bet published", "✅ Пари опубликовано")}
          </div>` : ""}
      </div>` : "";

    // Неизменяемое правило определения результата. У старых событий это поле
    // пустое: до 18.09.2026 приложение не передавало его в уже существующий
    // параметр PM5.createEvent.
    const conditionsRaw = ev.conditions || ev._raw?.conditions || "";
    const conditionsHtml = conditionsRaw ? `
      <div style="margin-bottom:12px;">
        <div style="font-size:11px; color:#555; margin-bottom:4px; text-transform:uppercase; letter-spacing:0.4px;">${eventActionText("Resolution rule", "Правило определения результата")}</div>
        <div style="font-size:12px; color:#ccc; word-break:break-word; white-space:pre-wrap; line-height:1.5;" lang="en">${esc(conditionsRaw)}</div>
      </div>` : "";

    // Источник — либо ссылка, либо свободное текстовое описание. Ссылка
    // открывается во внешнем браузере, а любой источник можно скопировать.
    const sourceRaw = ev.source || ev.sources || "";
    const sourceUrl = isProbablyUrl(sourceRaw) ? sourceRaw.trim() : "";
    const sourceHtml = sourceRaw ? `
      <div style="margin-bottom:12px;">
        <div style="font-size:11px; color:#555; margin-bottom:4px; text-transform:uppercase; letter-spacing:0.4px;">${eventActionText("Result source", "Источник результата")}</div>
        <div style="font-size:11px; color:#444; margin-bottom:4px; line-height:1.5;">
          ${eventActionText("ℹ️ The source is the sole basis for resolving this event.", "ℹ️ Источник — единственное основание для разрешения события.")}
        </div>
        <div style="display:flex; align-items:flex-start; gap:8px;">
          ${sourceUrl
            ? `<button id="btnOpenSource" data-url="${escAttr(sourceUrl)}" style="flex:1; min-width:0; padding:0; border:0; background:none; color:#4fc3f7; font-size:12px; line-height:1.5; word-break:break-all; text-align:left; cursor:pointer;">${esc(sourceRaw)}</button>`
            : `<div style="flex:1; min-width:0; font-size:12px; color:#ccc; word-break:break-word; white-space:pre-wrap; line-height:1.5;">${esc(sourceRaw)}</div>`}
          <button id="btnCopySource" data-source="${escAttr(sourceRaw)}" title="${eventActionText("Copy result source", "Скопировать источник")}" aria-label="${eventActionText("Copy result source", "Скопировать источник")}"
            style="flex:0 0 auto; min-width:38px; min-height:34px; border:1px solid #27404a; border-radius:8px; background:#101b21; color:#a8d9ec; font-size:16px; cursor:pointer;">📋</button>
        </div>
      </div>` : "";

    // Блок комиссий
    let feeSummary;
    try {
      feeSummary = marketPoolFeeSummary(isChainEvent ? ev._raw : {
        bet_token: betTokenId, min_bet: "1", max_bet: "0", platform_percent: 2,
        fee_percent: ev.fee_percent ?? ev.creatorFee ?? 1, is_private: false, is_published: false,
      }, betTokenId, getLocale());
    } catch { feeSummary = eventActionText("Pool fees could not be verified. Refresh the event.", "Не удалось проверить комиссии пулов. Обновите карточку."); }
    const feeHtml = emptyPublicAwaiting ? "" : `
      <div style="background:#111; border-radius:10px; padding:10px 14px; font-size:12px;">
        <div style="color:#666;">💰 ${feeSummary}</div>
      </div>`;

    const deadlinesSummaryHtml = isChainEvent
      && Number(ev._raw?.betting_deadline || ev._raw?.deadline || 0) !== Number(ev._raw?.deadline || 0)
      ? `<div style="display:flex; justify-content:space-between; gap:12px; margin:-8px 0 18px;
                     padding:10px 14px; background:#0d151a; border:1px solid #1d2a32; border-radius:10px;
                     font-size:11px; color:#777;">
           <span>${eventActionText("Betting until", "Ставки до")}<br><b style="color:#aaa;">${bettingDeadlineInfo.utcStr}</b></span>
           <span style="text-align:right;">${eventActionText("Event deadline", "Дедлайн события")}<br><b style="color:#aaa;">${deadlineInfo.utcStr}</b></span>
         </div>`
      : "";

    return `
      <!-- Таймер -->
      <div class="event-timer-box" ${emptyPublicAwaiting ? 'style="display:none"' : ""}>
        <div class="event-timer-sub">${phaseTimer.label}</div>
        <div class="event-timer-main">${phaseTimer.info.countdown}</div>
        <div style="font-size:12px; color:#666; margin-top:4px;">${phaseTimer.info.localStr}</div>
        <div style="font-size:11px; color:#444; margin-top:2px;">${phaseTimer.info.utcStr}</div>
        ${phaseTimer.hint ? `<div style="font-size:11px; color:#666; margin-top:6px;">${phaseTimer.hint}</div>` : ""}
      </div>
      ${deadlinesSummaryHtml}

      <!-- Заголовок -->
      <h2 class="event-detail-title" lang="en">${esc(ev.title || "—")}</h2>

      <!-- Статус и категория -->
      <div class="event-creator-row">
        <span class="ev-status ev-status-${shownStatus}">${statusLabel}</span>
        ${typeof ev.id === "number" ? `<span style="font-size:11px; color:#3a3a3a; margin-left:6px; font-family:monospace;">#${ev.id}</span>` : ""}
        <span style="font-size:13px; color:#555; margin-left:6px;">${catEmoji} ${catLabel}</span>
        ${ev.createdAt ? `<span style="font-size:11px; color:#666; margin-left:auto;">📅 ${formatCreatedAt(ev.createdAt)}</span>` : ""}
      </div>

      <!-- Создатель -->
      ${creatorHtml}

      <!-- Статистика пула -->
      <div style="display:flex; flex-wrap:wrap; gap:24px; margin-bottom:16px; padding:12px 0;
                  border-top:1px solid #1a1a1a; border-bottom:1px solid #1a1a1a;">
        <div style="text-align:center;">
          <div style="font-size:18px; font-weight:700; color:#00e676;">${poolStr}</div>
          <div style="font-size:11px; color:#555; margin-top:2px;">${eventActionText("Total pool", "Общий пул")}</div>
        </div>
        <div style="text-align:center;">
          <div style="font-size:18px; font-weight:700; color:#e0e0e0;">${totalParticipants ?? "—"}</div>
          <div style="font-size:11px; color:#555; margin-top:2px;">${eventActionText("Participants", "Участников")}</div>
        </div>
        <div style="text-align:center;">
          <div style="font-size:18px; font-weight:700; color:#e0e0e0;">${outcomes.length}</div>
          <div style="font-size:11px; color:#555; margin-top:2px;">${eventActionText("Outcomes", "Исходов")}</div>
        </div>
      </div>

      ${betConfirmedHtml}

      ${conditionsHtml}
      ${sourceHtml}

      <!-- Кнопки действий (завершение / выплата / результат / спор / тайм-аут / отмена) -->
      ${finalizeHtml}
      
      ${claimHtml}
      ${resolveHtml}
      ${privateResultHtml}
      ${disputeHtml}
      ${timeoutHtml}
      ${cancelHtml}

      <!-- Исходы -->
      <div style="margin-bottom:16px;">
        <div style="font-size:12px; color:#555; text-transform:uppercase; letter-spacing:0.5px; margin-bottom:12px;">
          ${canBet && !hasAnyBet() ? eventActionText("Choose an outcome:", "Выберите исход:") : canBet && hasAnyBet() ? eventActionText("You can stake on any outcome, including your current selection:", "Можно поставить на любой исход, включая уже выбранный:") : showBars ? eventActionText("Stake distribution:", "Распределение ставок:") : eventActionText("Outcomes:", "Исходы:")}
        </div>
        ${outcomesHtml}
      </div>

      ${hintHtml}
      ${feeHtml}
    `;

  }
  return renderContent();
 }};
}
