// market-event.js — Детальная страница события + ставка (паримутуэль)
// Спринт 3: реальный баланс, place_bet + пароль, claim_winnings, resolve_event
import { invoke } from "../utils/tauri-mock.js";
import { mountMarketBanAccess } from "../utils/market-ban-access.js";
import { listen } from "../utils/tauri-mock.js";
import { registerScreen, navigateTo } from "../utils/router.js";
import { startSmartPoll } from "../utils/smart-poll.js";
import { createMarketReadScope } from "../utils/market-read-scope.js";
import { attachPullToRefresh, spinRefreshButton, refreshButtonHtml, PTR_INDICATOR_HTML } from "../utils/pull-to-refresh.js";
import { mapBlockchainEvent, tokenSymbol, tokenDecimals } from "../utils/market-data.js";
import { shortAddress, toSdk3Address } from "../utils/address.js";
import { getRank, loadRatingThresholds } from "../utils/rating.js";
import { mountMarketRecovery } from "../utils/market-creations.js";
import { validateSettlementState, settlementMarkup } from "../utils/market-settlement.js";
import { readMarketPaymentBalance } from "../utils/market-funds.js";
import { publicationAvailable, validatePublicationQuote } from "../utils/market-publication.js";
import { privateResultAvailability } from "../utils/market-private-result.js";
import { cancellationMode } from "../utils/market-cancellation.js";
import { canAnnounceResult } from "../utils/market-resolution.js";
import { primaryBetAvailable, finalizationAvailable, publicDisputeAvailable, publicEventStage } from "../utils/market-stage.js";
import { timeoutDetails } from "../utils/market-timeout.js";
import { validateClaimQuote } from "../utils/market-claim-quote.js";
import { parseTokenAmount, parseTokenUnits, formatTokenAmount } from "../utils/token-amount.js";
import { readMarketBetTerms, validateMarketBetAmount, marketPoolFeeSummary } from "../utils/market-bet-amount.js";
import { getLocale } from "../utils/i18n.js";
import { marketActionErrorText } from "../utils/market-action-error.js";
import { ensureWalletDeployedOrAlert } from "../utils/wallet-gate.js";
import { publicEventUrl } from "../../../core/app-navigation.js";

function eventActionText(en, ru) {
  return getLocale() === "ru-RU" ? ru : en;
}
function eventActionError(error, fallback) {
  return marketActionErrorText(error, getLocale() === "ru-RU" ? "ru" : "en", fallback);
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
registerScreen("market-event", (params = {}) => {
  const el = document.createElement("div");
  el.className = "event-detail-page" + (params.returnTo?.tab === "secondary" ? " secondary-event-page" : params.returnTo?.tab === "my" ? " profile-event-page" : "");
  el.innerHTML = `
    <div class="screen-nav" style="flex-shrink:0;">
      <button class="back-btn" id="btnBack">
        <span class="back-arrow">←</span><span>${eventActionText("Back", "Назад")}</span>
      </button>
      <span style="margin-left:auto; display:flex; align-items:center;">
        <span id="shareEventAction" hidden><button class="back-btn" type="button">${eventActionText("Share", "Поделиться")}</button></span>
        ${window.__webEventsMode ? '<button id="btnRefresh" hidden></button>' : refreshButtonHtml("btnRefresh", eventActionText("Refresh event", "Обновить событие"))}
      </span>
    </div>

    <p id="eventShareStatus" class="market-operation-status" role="status" style="overflow-wrap:anywhere;" hidden></p>
    <div id="eventActionStatus" role="status" hidden style="padding:12px 20px;overflow-wrap:anywhere;"></div>
    ${PTR_INDICATOR_HTML}

    <div class="event-detail-content" id="evContent">
      <!-- Заполняется динамически -->
    </div>

    <!-- Bottom sheet: форма ставки -->
    <div class="bet-sheet-overlay" id="betOverlay" style="display:none;" role="dialog" aria-labelledby="betTitle">
      <div class="bet-sheet" id="betSheet">
        <div class="bet-sheet-handle"></div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
          <div class="bet-sheet-title" id="betTitle">${eventActionText("Place a bet", "Сделать ставку")}</div>
          <button id="btnCloseBet" style="background:none;border:none;color:#666;font-size:22px;cursor:pointer;padding:4px;">✕</button>
        </div>
        <div class="bet-sheet-outcome" id="betOutcomeName">—</div>
        <input type="text" id="betAmountInput" class="bet-amount-input"
          placeholder="${eventActionText("Amount", "Сумма")}" inputmode="decimal" />
        <div style="font-size:12px; color:#555; margin:8px 0 4px;">
          ${eventActionText("Available", "Доступно")}: <span id="betAvailable">— NACKL</span>
        </div>
        <div style="font-size:11px; color:#444; margin-bottom:10px; line-height:1.5;">
          🔒 ${eventActionText("Amounts on each outcome stay hidden until betting closes for everyone. Only the number of participants is shown.", "Суммы по исходам скрыты, пока идёт приём ставок, — для всех, включая вас. Видно только число участников.")}
        </div>
        <div id="betFeeInfo" style="background:#1a1a1a; border-radius:8px; padding:8px 12px;
             margin-bottom:12px; font-size:12px; color:#666; line-height:1.6;">
          ${eventActionText("Checking event fees…", "Проверяем комиссии события…")}
        </div>
        <div id="betError" role="alert" style="display:none; color:#ff5252; font-size:13px; margin-bottom:8px; overflow-wrap:anywhere;"></div>
        <button class="bet-confirm-btn" id="btnConfirmBet">${eventActionText("Continue", "Далее")}</button>
        <div style="font-size:11px; color:#555; text-align:center; margin-top:8px;">
          ⚠️ ${eventActionText("A confirmed bet cannot be cancelled", "Ставку нельзя отменить после подтверждения")}
        </div>
      </div>
    </div>

    <!-- Bottom sheet: оверлей пароля -->
    <div id="pwdOverlay" role="dialog" aria-labelledby="pwdTitle" style="display:none; position:fixed; inset:0; background:rgba(0,0,0,0.92);
         z-index:300; align-items:flex-end; justify-content:center;">
      <div style="background:#1a1a1a; border-radius:20px 20px 0 0; padding:20px 20px 40px;
                  width:100%; max-width:480px; box-sizing:border-box; max-height:90dvh; overflow:auto;">
        <div style="width:36px; height:4px; background:#333; border-radius:2px; margin:0 auto 16px;"></div>
        <div style="font-size:16px; font-weight:700; color:#e0e0e0; margin-bottom:4px;" id="pwdTitle">
          🔑 ${eventActionText("Confirmation", "Подтверждение")}
        </div>
        <div id="pwdDesc" style="font-size:13px; color:#888; margin-bottom:16px; white-space:pre-line; overflow-wrap:anywhere;"></div>
        <div class="password-field-wrap" style="margin-bottom:12px;">
          <input type="password" id="pwdInput" class="form-input"
            data-wallet-password="true"
            data-password-biometric-confirm="#btnPwdConfirm"
            placeholder="${eventActionText("Wallet password", "Пароль кошелька")}" autocomplete="current-password" />
          <button class="pwd-toggle" id="pwdToggle" tabindex="-1">👁</button>
        </div>
        <div id="pwdError" role="alert" style="display:none; color:#ff5252; font-size:13px; margin-bottom:10px; overflow-wrap:anywhere;"></div>
        <button class="bet-confirm-btn" id="btnPwdConfirm">✓ ${eventActionText("Confirm", "Подтвердить")}</button>
        <button id="btnPwdCancel"
          style="width:100%; margin-top:10px; background:none; border:none; color:#aaa;
                 font-size:14px; padding:10px; cursor:pointer;">${eventActionText("Cancel", "Отмена")}</button>
      </div>
    </div>

    <!-- Bottom sheet: объявить победителя -->
    <div id="resolveOverlay" role="dialog" aria-labelledby="resolveTitle" style="display:none; position:fixed; inset:0; background:rgba(0,0,0,0.92);
         z-index:300; align-items:flex-end; justify-content:center;">
      <div style="background:#1a1a1a; border-radius:20px 20px 0 0; padding:20px 20px 40px;
                  width:100%; max-width:480px; box-sizing:border-box; max-height:90dvh; overflow:auto;">
        <div style="width:36px; height:4px; background:#333; border-radius:2px; margin:0 auto 16px;"></div>
        <div id="resolveTitle" style="font-size:16px; font-weight:700; color:#e0e0e0; margin-bottom:12px;">
          🏆 ${eventActionText("Announce winner", "Объявить победителя")}
        </div>
        <div id="resolveOutcomes" style="margin-bottom:16px;"></div>
        <div id="resolveError" role="alert" style="display:none; color:#ff5252; font-size:13px; margin-bottom:10px; overflow-wrap:anywhere;"></div>
        <button id="btnResolveCancel"
          style="width:100%; background:none; border:none; color:#aaa;
                 font-size:14px; padding:10px; cursor:pointer;">${eventActionText("Cancel", "Отмена")}</button>
      </div>
    </div>
  `;
  return el;
}, (el, params = {}) => {
  const ev = params.event || {};

  // Блокчейн-событие: ev.id — число; mock: ev.id — строка "ev1"
  const isChainEvent = typeof ev.id === "number";
  const shareAction = el.querySelector("#shareEventAction");
  const shareButton = shareAction.querySelector("button");
  const shareStatus = el.querySelector("#eventShareStatus");

  shareButton.addEventListener("click", async () => {
    if (shareAction.hidden) return;
    const url = publicEventUrl(ev.id);
    shareStatus.hidden = true;
    shareButton.disabled = true;
    try {
      if (navigator.share) {
        try {
          await navigator.share({ title: ev.title || "#4ALL", url });
          return;
        } catch (error) {
          if (error?.name === "AbortError") return;
        }
      }
      await navigator.clipboard.writeText(url);
      shareStatus.textContent = eventActionText("Link copied", "Ссылка скопирована");
    } catch {
      shareStatus.textContent = `${eventActionText("Copy the link manually", "Скопируйте ссылку вручную")} ${url}`;
    } finally {
      shareButton.disabled = false;
    }
    shareStatus.hidden = shareAction.hidden;
  });

  // 31.07.2026, Шаг 5 мультитокена: токен события — влияет на все суммы на
  // этой странице (пул, ставка, залог, доступный баланс). Для mock-событий
  // (ev.bet_token не задан) — NACKL, как и раньше. Не const — обновляется
  // после refreshEvent(), если событие перезагружается с сервера.
  let betTokenId = Number(ev.bet_token) || 1;
  let betTokenSymbol = tokenSymbol(betTokenId);

  // Локальное состояние
  // 06.08.2026: раньше ставка хранилась тремя переменными (hasBet/betOutIdx/
  // betAmount), то есть ровно ОДНА ставка на ОДИН исход — интерфейс запрещал
  // ставить на противоположный. Сам контракт этого никогда не запрещал (см.
  // placeBet в PredictionMarketV5.sol — проверки на «уже есть ставка на другой
  // исход» там нет), и на биржах предсказаний (Polymarket) держать обе стороны
  // разрешено. Теперь храним карту {индекс исхода (0-based): сумма}.
  let myBets      = {};
  let myBetReadGeneration = 0;
  let selectedIdx = -1;
  let marketOperationBlocked = isChainEvent;
  let refreshOperations = async () => {};
  let marketFeeQuote = {};
  // Точные уникальные участники загружаются отдельно и только для открытой
  // карточки. До ответа не подменяем их долей денег из пула.
  let participantCounts = window.__webEventsMode&&ev._raw?._webCounts ? structuredClone(ev._raw._webCounts) : null;
  let participantReadGeneration = 0;

  const hasAnyBet = () => Object.keys(myBets).length > 0;
  const betOn     = (outcomeIdx) => isChainEvent
    ? (myBets[outcomeIdx] || "0") : Number(myBets[outcomeIdx] || 0);

  // Сколько NACKL реально ещё можно забрать (null — ещё не проверяли,
  // число — проверили через блокчейн). Нужно, чтобы не показывать кнопку
  // "Получить выплату" повторно после того как выплата уже получена —
  // раньше кнопка ориентировалась только на статус события, а не на то,
  // забирал ли пользователь лично свой выигрыш, и позволяла тратить газ
  // впустую на повторный (ничего не делающий) вызов claimWinnings.
  let claimableAmountNano = null;
  let claimQuote = null;
  let claimReadGeneration = 0;
  let claimOpening = false;
  let resolutionOpening = false;
  let cancellationOpening = false;
  let privateResultOpening = false;
  let publicationOpening = false;
  let claimCheckFailed = false;
  let settlementState = null;
  let settlementReadGeneration = 0;
  let settlementOpening = false;
  let settlementCheckFailed = false, readRetryTimer, readsClosed = false;
  let _deadlinePhaseTimer = null;
  const liveScope = createMarketReadScope(() => !readsClosed && el.isConnected);
  liveScope.own(() => clearTimeout(_deadlinePhaseTimer));
  function retryFailedReads() {
    clearTimeout(readRetryTimer);
    if (readsClosed || !el.isConnected || !claimCheckFailed && !settlementCheckFailed) return;
    readRetryTimer = setTimeout(async () => {
      if (readsClosed || !el.isConnected) return;
      if (document.hidden || _actionInFlight) {retryFailedReads();return;}
      await Promise.allSettled([claimCheckFailed ? loadClaimableAmount() : null,
        settlementCheckFailed ? loadSettlementState() : null]);
    },5000);
  }
  const resumeFailedReads = () => {if (!document.hidden) retryFailedReads();};
  document.addEventListener("visibilitychange",resumeFailedReads);
  el.__cleanupMarketReads = () => {readsClosed = true;liveScope.close();clearTimeout(readRetryTimer);document.removeEventListener("visibilitychange",resumeFailedReads);};


  // Баланс в токене события и адрес пользователя
  let nacklBalanceNano = null;
  let nacklBalanceStr = `— ${betTokenSymbol}`;
  let userAddress     = null; // PN-адрес пользователя (для проверки isCreator)

  // Два срока: первичные ставки закрываются раньше, само событие и вторичный
  // рынок продолжаются до исторического deadline контракта.
  let bettingDeadlineInfo = { countdown: "—", localStr: "—", utcStr: "—", isPast: true };
  let deadlineInfo = { countdown: "—", localStr: "—", utcStr: "—", isPast: true };
  if (isChainEvent && ev._raw?.deadline) {
    bettingDeadlineInfo = buildDeadlineInfoFromUnix(ev._raw?.betting_deadline || ev._raw.deadline);
    deadlineInfo = buildDeadlineInfoFromUnix(ev._raw.deadline);
  } else if (ev.deadline) {
    bettingDeadlineInfo = buildDeadlineInfoFromStr(ev.deadline, ev.deadlineTime);
    deadlineInfo = buildDeadlineInfoFromStr(ev.deadline, ev.deadlineTime);
  }

  function refreshDeadlineInfos() {
    if (isChainEvent && ev._raw?.deadline) {
      bettingDeadlineInfo = buildDeadlineInfoFromUnix(ev._raw?.betting_deadline || ev._raw.deadline);
      deadlineInfo = buildDeadlineInfoFromUnix(ev._raw.deadline);
    }
  }

  // Не обновляем экран каждую секунду: достаточно перерисовать его в
  // ближайшую временную веху либо раз в минуту для точного текста таймера.
  // Это не создаёт ни сетевых запросов, ни лишней нагрузки на телефон.
  function scheduleDeadlinePhaseRefresh() {
    if (_deadlinePhaseTimer) {
      clearTimeout(_deadlinePhaseTimer);
      _deadlinePhaseTimer = null;
    }
    if (!isChainEvent) return;

    const nowMs = Date.now();
    const nextBoundaryMs = [
      ev._raw?.betting_deadline,
      ev._raw?.deadline,
      ev._raw?.cooling_end,
      ev._raw?.resolve_by,
      ev._raw?.dispute_expires_at,
      // triggerTimeout requires strictly later than the deadline, not equality.
      Number(ev._raw?.betting_deadline) + 1,
      Number(ev._raw?.resolve_by) + 1,
      Number(ev._raw?.dispute_expires_at) + 1,
    ]
      .map(value => Number(value || 0) * 1000)
      .filter(value => value > nowMs)
      .sort((a, b) => a - b)[0];

    if (!nextBoundaryMs) return;
    const nextMinuteMs = nowMs + (60_000 - (nowMs % 60_000));
    _deadlinePhaseTimer = setTimeout(() => {
      // Экран уже мог быть закрыт: не трогаем отсоединённый DOM и не
      // оставляем за ним повторяющийся таймер.
      if (!el.isConnected) {
        _deadlinePhaseTimer = null;
        return;
      }
      refreshDeadlineInfos();
      renderContent();
    // setTimeout не принимает задержку больше примерно 24 дней. Для далёкого
    // события проснёмся раньше и спокойно назначим оставшееся ожидание заново.
    }, Math.min(Math.min(nextBoundaryMs, nextMinuteMs) - nowMs + 100, 2_147_483_647));
  }

  // `returnTo` хранит вкладку Маркета; `returnToScreen` — самостоятельный
  // предыдущий экран, например центр уведомлений. Не смешиваем их: иначе
  // возврат из уведомления ошибочно попадал в Маркет.
  el.querySelector("#btnBack").addEventListener("click", () => {
    if (params.returnToScreen) {
      navigateTo(params.returnToScreen);
      return;
    }
    navigateTo("market-main", params.returnTo || {});
  });

  async function getActionFee(action) {
    if (!isChainEvent) return null;
    if (marketFeeQuote[action]) return marketFeeQuote[action];
    try {
      const quote = await invoke("estimate_market_action_fee", {
        action,
        eventId: ev.id,
      });
      marketFeeQuote[action] = quote;
      return quote;
    } catch {
      return null;
    }
  }

  async function decorateActionDesc(baseText, action) {
    if (["claim", "settlement", "finalize", "timeout", "resolve", "cancel",
        "propose_private_result", "confirm_private_result"].includes(action)) {
      return `${baseText}\n\n${eventActionText("This request does not spend stake tokens: no new stake, deposit or platform fee is required. Network fees are separate; the app checks the wallet's network reserve before signing.", "Токены ставки за этот запрос не списываются: новая ставка, залог и сбор площадки не нужны. Сетевая комиссия учитывается отдельно; перед подписью приложение проверит технический резерв кошелька.")}`;
    }
    return baseText;
  }

  // ── Загрузка баланса и адреса пользователя ───────────────────────────────
  async function loadBalance() {
    try {
      const info = await invoke("get_wallet_info");
      if (!info?.address) throw new Error("Wallet unavailable");
      userAddress = toSdk3Address(info.address); // единый формат для проверки создателя
      const bals = await invoke("get_wallet_balances", { address: info.address });
      const exact = bals.token_balances_nano?.[betTokenId];
      parseTokenUnits(exact);
      nacklBalanceNano = exact;
      nacklBalanceStr = `${formatTokenAmount(exact, tokenDecimals(betTokenId))} ${betTokenSymbol}`;
      // Обновим поле в открытом bet sheet
      const avail = el.querySelector("#betAvailable");
      if (avail) avail.textContent = nacklBalanceStr;
      renderContent(); // перерисовываем чтобы показать/скрыть кнопку "Отмена"
    } catch {
      nacklBalanceNano = null;
      nacklBalanceStr = eventActionText("Could not verify balance", "Не удалось проверить");
      const avail = el.querySelector("#betAvailable");
      if (avail) avail.textContent = nacklBalanceStr;
    }
  }

  loadBalance(); // запускаем в фоне, не блокируем рендер

  // ── Загрузка моей ставки из блокчейна ─────────────────────────────────────
  // Вызывается только для блокчейн-событий. Проверяем каждый исход (с 1).
  async function loadMyBet() {
    if (!isChainEvent || readsClosed || !el.isConnected) return;
    const generation = ++myBetReadGeneration;
    const current = () => generation === myBetReadGeneration && !readsClosed && el.isConnected;
    try {
      const info = await invoke("get_wallet_info");
      if (!current() || !info?.address) return;
      const outCount = ev.outcomes?.length || 2;
      // Проверяем КАЖДЫЙ исход, а не останавливаемся на первом найденном —
      // теперь ставки на несколько исходов сразу разрешены (см. myBets выше).
      const next = {};
      for (let i = 1; i <= outCount; i++) {
        const amountStr = await invoke("get_my_bet", {
          eventId:       ev.id,
          bettorAddress: info.address,
          outcomeIndex:  i,
        });
        if (!current()) return;
        if (amountStr !== "0") {
          parseTokenAmount(amountStr, tokenDecimals(betTokenId));
          next[i - 1] = amountStr; // Keep every digit for the personal-stake display.
        }
      }
      myBets = next;
      renderContent();
    } catch { /* нет ставки или нет сети */ }
  }

  loadMyBet(); // запускаем в фоне, не блокируем рендер

  async function loadParticipantCounts() {
    if(window.__webEventsMode&&ev._raw?._webCounts){participantCounts=structuredClone(ev._raw._webCounts);return;}
    if (!isChainEvent || readsClosed || !el.isConnected) return;
    const generation = ++participantReadGeneration;
    try {
      const counts = await invoke("get_event_participant_counts", { eventId: ev.id });
      if (generation !== participantReadGeneration || readsClosed || !el.isConnected) return;
      participantCounts = counts;
      renderContent();
    } catch {
      if (generation !== participantReadGeneration || readsClosed || !el.isConnected) return;
      // Не показываем выдуманные числа, если точные данные временно недоступны.
      participantCounts = null;
      renderContent();
    }
  }

  loadParticipantCounts();

  async function loadClaimableAmount() {
    const generation = ++claimReadGeneration;
    if (!isChainEvent || !["finished", "refund"].includes(ev.status)) {
      claimQuote = null; claimableAmountNano = null; return null;
    }
    try {
      const quote = validateClaimQuote(await invoke("get_market_claim_quote", { eventId: ev.id }), ev.id);
      if (generation !== claimReadGeneration || readsClosed || !el.isConnected) return null;
      claimQuote = quote;
      claimableAmountNano = quote.total_amount;
      claimCheckFailed = false;
      renderContent();
      return quote;
    } catch {
      if (generation !== claimReadGeneration || readsClosed || !el.isConnected) return null;
      claimQuote = null;
      claimableAmountNano = null;
      claimCheckFailed = true;
      renderContent();
      return null;
    } finally {retryFailedReads();}
  }

  loadClaimableAmount();

  async function loadSettlementState() {
    if (!isChainEvent) return null;
    const generation = ++settlementReadGeneration;
    // Remove stale permission while a fresh snapshot is being read.
    settlementState = null;
    renderContent();
    try {
      const state = validateSettlementState(await invoke("get_market_settlement_state", { eventId: ev.id }), ev.id);
      if (generation !== settlementReadGeneration || !el.isConnected) return null;
      settlementState = state;
      settlementCheckFailed = false;
      renderContent();
      return state;
    } catch {
      if (generation === settlementReadGeneration && !readsClosed && el.isConnected) {settlementCheckFailed = true;renderContent();}
      return null;
    } finally {retryFailedReads();}
  }

  // ── Имя кошелька создателя/соперника (вместо голого адреса) ────────────────
  // Раньше здесь показывался никнейм. Никнейма больше нет — вместо него
  // подставляем Wallet Name (если создатель/соперник его зарегистрировал),
  // иначе остаёмся на сокращённом адресе.
  let opponentName = null;

  async function resolveCreatorName() {
    const addr = typeof ev.creator === "string" ? ev.creator : ev.creator?.address;
    if (!addr) return;
    try {
      const [walletName, stats] = await Promise.all([
        invoke("get_wallet_name", { pnAddress: addr }).catch(() => ""),
        invoke("get_creator_stats", { pnAddress: addr }).catch(() => null),
      ]);
      ev.creator = {
        name:    (walletName && walletName.trim()) ? walletName.trim() : shortAddress(addr, 12, 8),
        score:   stats?.reputation || 0,
        address: addr,
        stats,
      };
      renderContent();
    } catch { /* нет сети — оставляем то, что уже показано */ }
  }

  async function resolveOpponentName() {
    if (!ev.opponent) return;
    try {
      const walletName = await invoke("get_wallet_name", { pnAddress: ev.opponent }).catch(() => "");
      opponentName = (walletName && walletName.trim()) ? walletName.trim() : shortAddress(ev.opponent, 10, 6);
      renderContent();
    } catch { /* нет сети — оставляем то, что уже показано */ }
  }

  resolveCreatorName();
  resolveOpponentName();
  // Реальные пороги рейтинга (Бронза/Серебро/Золото) из конфига контракта —
  // до ответа сети используются дефолты, совпадающие с реальными настройками
  // контракта по умолчанию, так что бейджи верны уже с первой отрисовки.
  loadRatingThresholds(renderContent);

  // ── Обновить (кнопка / свайп вниз / market_update) ─────────────────────────
  // Раньше на этом экране обновлялись только баланс и "моя ставка" — сам пул
  // и статус события так и оставались снимком на момент открытия экрана.
  // Теперь перезапрашиваем событие целиком через get_market_event.
  let eventRefreshPromise = null, queuedEventRefresh = null;
  function refreshEvent() {
    if (!isChainEvent || readsClosed || !el.isConnected) return Promise.resolve();
    if (eventRefreshPromise) {
      // Coalesce activity into one subsequent read. Earlier callers can finish
      // even when the market keeps changing throughout the next request.
      if (!queuedEventRefresh) queuedEventRefresh = eventRefreshPromise.then(() => {
        queuedEventRefresh = null;
        return refreshEvent();
      });
      return queuedEventRefresh;
    }
    eventRefreshPromise = Promise.resolve().then(async () => {
      if (readsClosed || !el.isConnected) return;
      try {
        const prevCreator = ev.creator;
        const raw = await invoke("get_market_event", { eventId: ev.id });
        if (readsClosed || !el.isConnected) return;
        if (ev.cancelled && raw.cancelled !== true) throw new Error("Stale event snapshot");
        if(window.__webEventsMode && JSON.stringify(ev._raw)===JSON.stringify(raw))return;
        Object.assign(ev, mapBlockchainEvent(raw));
        betTokenId = Number(ev.bet_token) || 1;
        betTokenSymbol = tokenSymbol(betTokenId);
        // mapBlockchainEvent всегда возвращает creator как голый адрес — если
        // это тот же адрес, для которого уже узнали имя кошелька, не затираем.
        if (typeof prevCreator === "object" && prevCreator?.address === ev.creator) {
          ev.creator = prevCreator;
        } else {
          resolveCreatorName();
        }
        if (ev._raw?.deadline) {
          bettingDeadlineInfo = buildDeadlineInfoFromUnix(ev._raw?.betting_deadline || ev._raw.deadline);
          deadlineInfo = buildDeadlineInfoFromUnix(ev._raw.deadline);
        }
        participantCounts = window.__webEventsMode&&raw._webCounts ? structuredClone(raw._webCounts) : null;
        renderContent();
        loadParticipantCounts();
      } catch { /* Keep confirmed data; queued callers still get a fresh read. */ }
    }).finally(() => { eventRefreshPromise = null; });
    return eventRefreshPromise;
  }

  el.querySelector("#btnRefresh").addEventListener("click", () => {
    spinRefreshButton(el.querySelector("#btnRefresh"));
    refreshEvent().then(() => {
      if (liveScope.active()) return Promise.allSettled([loadClaimableAmount(), loadSettlementState()]);
    });
    loadBalance();
    loadMyBet();
  });

  if(!window.__webEventsMode)attachPullToRefresh(el.querySelector("#evContent"), el.querySelector("#ptrIndicator"), () => {
    refreshEvent().then(() => {
      if (liveScope.active()) return Promise.allSettled([loadClaimableAmount(), loadSettlementState()]);
    });
    loadBalance();
    loadMyBet();
  });

  // ── Вычислить доли исходов ────────────────────────────────────────────────
  // Возвращает массив процентов для каждого исхода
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

  // ── Отрисовка содержимого ─────────────────────────────────────────────────
  function renderContent() {
    shareAction.hidden = !Number.isSafeInteger(ev.id) || ev.id <= 0
      || !(ev._raw?.is_private === false || ev._raw?.is_published === true);
    if (shareAction.hidden) shareStatus.hidden = true;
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
                ${poolStr2}<br>
                <span style="color:#444;">${share}% · ${partCount === null ? "—" : partCount} ${eventActionText("participants", "чел.")}</span>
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
    // Блок «Ставка принята» уместен, только пока событие идёт; у отменённых и завершённых свой статус.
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
        ${ev.status === "refund" ? eventActionText("↩ Get refund", "↩ Вернуть") : eventActionText("💰 Claim", "💰 Забрать")} ${formatTokenAmount(claimQuote.total_amount, tokenDecimals(claimQuote.bet_token))} ${tokenSymbol(claimQuote.bet_token)}
      </button>
      ${claimQuote.positions.length > 1 ? `<p style="font-size:12px; color:#888;">${eventActionText(`You have ${claimQuote.positions.length} positions — each is confirmed separately.`, `У вас ${claimQuote.positions.length} позиции — каждая подтверждается отдельно.`)}</p>` : ""}` : claimBaseOk && !marketOperationBlocked && (claimCheckFailed || claimableAmountNano === null) ? `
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

    // 18.11.2026: четыре группы для монитора — «таймер» и «событие» рядом, ниже «правило» и «действия».
    // Порядок в разметке прежний (на телефоне всё идёт одной колонкой), расположение задаёт CSS.
    el.querySelector("#evContent").innerHTML = `
      <div class="ev-grp ev-timer${emptyPublicAwaiting && !String(deadlinesSummaryHtml).trim() ? " ev-grp-empty" : ""}">
      <!-- Таймер -->
      <div class="event-timer-box" ${emptyPublicAwaiting ? 'style="display:none"' : ""}>
        <div class="event-timer-sub">${phaseTimer.label}</div>
        <div class="event-timer-main">${phaseTimer.info.countdown}</div>
        <div style="font-size:12px; color:#666; margin-top:4px;">${phaseTimer.info.localStr}</div>
        <div style="font-size:11px; color:#444; margin-top:2px;">${phaseTimer.info.utcStr}</div>
        ${phaseTimer.hint ? `<div style="font-size:11px; color:#666; margin-top:6px;">${phaseTimer.hint}</div>` : ""}
      </div>
      ${deadlinesSummaryHtml}
      </div>

      <div class="ev-grp ev-main">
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
      </div>

      <div class="ev-grp ev-rules">
      ${conditionsHtml}
      ${sourceHtml}
      </div>

      <div class="ev-grp ev-actions">
      <!-- Кнопки действий (завершение / выплата / результат / спор / тайм-аут / отмена) -->
      ${finalizeHtml}
      ${isChainEvent ? settlementMarkup(settlementState, marketOperationBlocked, getLocale(), canClaim) : ""}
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
      </div>
    `;

    // Обработчики кнопок исходов
    if (canBet) {
      el.querySelector("#evContent").querySelectorAll(".outcome-btn").forEach(btn => {
        btn.addEventListener("click", () => {
          selectedIdx = parseInt(btn.dataset.idx);
          openBetSheet(btn.dataset.name);
        });
      });
    }

    const btnOpenSource = el.querySelector("#btnOpenSource");
    if (btnOpenSource) {
      btnOpenSource.addEventListener("click", async () => {
        try {
          await invoke("plugin:opener|open_url", {
            url: btnOpenSource.dataset.url,
            with: null,
          });
        } catch {
          // Не открываем адрес во встроенном WebView: он может иметь другие
          // cookies/авторизацию. Если браузер недоступен, пользователь всё
          // равно сразу получает ссылку в буфер обмена.
          await invoke("copy_to_clipboard", { text: btnOpenSource.dataset.url }).catch(() => {});
          btnOpenSource.textContent = eventActionText("Could not open — link copied", "Не удалось открыть — ссылка скопирована");
        }
      });
    }

    const btnCopySource = el.querySelector("#btnCopySource");
    if (btnCopySource) {
      btnCopySource.addEventListener("click", async () => {
        await invoke("copy_to_clipboard", { text: btnCopySource.dataset.source }).catch(() => {});
        btnCopySource.textContent = "✓";
        setTimeout(() => { btnCopySource.textContent = "📋"; }, 1600);
      });
    }

    el.querySelector("#btnMakePublic")?.addEventListener("click", openPublication);

    // "Получить выплату" / возврат при отмене
    el.querySelector("#btnContinueSettlement")?.addEventListener("click", openSettlement);
    const btnClaim = el.querySelector("#btnClaim");
    if (btnClaim) {
      btnClaim.addEventListener("click", openClaim);
    }

    // "Объявить результат"
    const btnResolve = el.querySelector("#btnResolve");
    if (btnResolve) {
      btnResolve.addEventListener("click", () => openResolveOverlay());
    }

    el.querySelectorAll(".propose-outcome-btn").forEach(btn => {
      btn.addEventListener("click", () => openPrivateResultOverlay(false, Number(btn.dataset.widx) + 1));
    });
    const btnConfirmPrivateResult = el.querySelector("#btnConfirmPrivateResult");
    if (btnConfirmPrivateResult) {
      btnConfirmPrivateResult.addEventListener("click", () => openPrivateResultOverlay(true, pendingWinnerIdx));
    }

    // "Не согласен" (приватное пари, шаг 2 — второй участник оспаривает предложенный исход)
    const btnDisputePrivateResult = el.querySelector("#btnDisputePrivateResult");
    if (btnDisputePrivateResult) {
      btnDisputePrivateResult.disabled = marketOperationBlocked;
      btnDisputePrivateResult.addEventListener("click", () => openDisputeConfirmation(true));
    }

    const btnCancelEvent = el.querySelector("#btnCancelEvent");
    if (btnCancelEvent) btnCancelEvent.addEventListener("click", openCancellationOverlay);

    // ── Кнопка "Подать спор" ─────────────────────────────────────────────────
    const btnDispute = el.querySelector("#btnDispute");
    if (btnDispute) {
      btnDispute.disabled = marketOperationBlocked;
      btnDispute.addEventListener("click", () => openDisputeConfirmation(false));
    }

    // Фиксируем событие и повторно проверяем доступность после ожиданий.
    const btnFinalize = el.querySelector("#btnFinalize");
    if (btnFinalize) btnFinalize.addEventListener("click", () => openTimedAction("finalize"));
    const btnTimeout = el.querySelector("#btnTimeout");
    if (btnTimeout) btnTimeout.addEventListener("click", () => openTimedAction("timeout"));

    scheduleDeadlinePhaseRefresh();
  }

  // ── Bottom sheet: ставка ──────────────────────────────────────────────────
  function currentBetTerms() {
    return readMarketBetTerms(isChainEvent ? ev._raw : {
      bet_token: betTokenId, min_bet: "1", max_bet: "0", platform_percent: 2,
      fee_percent: ev.fee_percent ?? ev.creatorFee ?? 1,
    }, betTokenId);
  }

  function betAllowedNow(eventId = ev.id) {
    if (marketOperationBlocked || !el.isConnected || ev.id !== eventId) return false;
    if (!isChainEvent) return ev.status === "active" && !bettingDeadlineInfo.isPast;
    const creator = toSdk3Address(ev.creatorAddress || (typeof ev.creator === "string" ? ev.creator : ev.creator?.address) || "");
    const opponent = toSdk3Address(ev._raw?.opponent || ev.opponent || "");
    return !!userAddress && primaryBetAvailable(ev, userAddress === creator,
      ev._raw?.is_private === true && userAddress === opponent, Math.floor(Date.now() / 1000));
  }

  function openBetSheet(outcomeName) {
    if (_actionInFlight || !betAllowedNow()) return;
    el.querySelector("#betOutcomeName").textContent = outcomeName;
    const amountInput = el.querySelector("#betAmountInput");
    amountInput.value = "";
    el.querySelector("#betError").style.display = "none";
    el.querySelector("#betAvailable").textContent = nacklBalanceStr;
    const feeInfo = el.querySelector("#betFeeInfo");
    try {
      const terms = currentBetTerms();
      amountInput.placeholder = eventActionText(`Amount (min. ${formatTokenAmount(terms.min, terms.decimals)} ${betTokenSymbol})`, `Сумма (мин. ${formatTokenAmount(terms.min, terms.decimals)} ${betTokenSymbol})`);
      feeInfo.textContent = eventActionText(`Pool fees at payout: platform ${terms.platform}% + creator ${terms.creator}% = ${terms.platform + terms.creator}%. Your full stake goes into the pool.`, `Комиссия из пула при выплате: платформа ${terms.platform}% + создатель ${terms.creator}% = ${terms.platform + terms.creator}%. Ставка идёт в пул целиком.`);
      el.querySelector("#btnConfirmBet").disabled = false;
    } catch (error) {
      amountInput.placeholder = eventActionText("Amount", "Сумма");
      feeInfo.textContent = eventActionError(error, eventActionText("Cannot verify event fees. Refresh the event.", "Не удалось проверить комиссии события. Обновите карточку."));
      el.querySelector("#btnConfirmBet").disabled = true;
    }
    el.querySelector("#betOverlay").style.display = "flex";
    setTimeout(() => {
      if (el.isConnected && el.querySelector("#betOverlay")?.style.display === "flex")
        el.querySelector("#betAmountInput")?.focus();
    }, 100);
  }

  function closeBetSheet() {
    el.querySelector("#betOverlay").style.display = "none";
  }

  el.querySelector("#btnCloseBet").addEventListener("click", closeBetSheet);
  el.querySelector("#betOverlay").addEventListener("click", e => {
    if (e.target === el.querySelector("#betOverlay")) closeBetSheet();
  });

  el.querySelector("#betAmountInput").addEventListener("input", (e) => {
    const errEl = el.querySelector("#betError");
    errEl.style.display = "none";
    if (!e.target.value.trim()) return;
    try {
      validateMarketBetAmount(e.target.value.trim(), currentBetTerms(),
        isChainEvent ? nacklBalanceNano : ((1n << 128n) - 1n).toString());
    } catch (error) {
      errEl.textContent = eventActionError(error, eventActionText("Cannot verify the bet amount. Refresh the event.", "Не удалось проверить сумму ставки. Обновите карточку."));
      errEl.style.display = "block";
    }
  });

  // Подтверждение ставки → открыть оверлей пароля
  el.querySelector("#btnConfirmBet").addEventListener("click", () => {
    if (_actionInFlight || !betAllowedNow()) return;
    const chosenIdx = selectedIdx;
    const eventId = ev.id;
    const amountText = el.querySelector("#betAmountInput").value.trim();
    let betNacklNano;
    const errEl = el.querySelector("#betError");
    errEl.style.display = "none";
    try {
      betNacklNano = validateMarketBetAmount(amountText, currentBetTerms(),
        isChainEvent ? nacklBalanceNano : ((1n << 128n) - 1n).toString());
    } catch (error) {
      errEl.textContent = eventActionError(error, eventActionText("Cannot verify the bet amount. Refresh the event.", "Не удалось проверить сумму ставки. Обновите карточку."));
      errEl.style.display = "block";
      return;
    }

    closeBetSheet();

    decorateActionDesc(eventActionText(`${amountText} ${betTokenSymbol} on “${ev.outcomes?.[chosenIdx] || "—"}”`, `${amountText} ${betTokenSymbol} на «${ev.outcomes?.[chosenIdx] || "—"}»`), "place_bet").then((desc) => openPwdOverlay(
      eventActionText("✓ Confirm bet", "✓ Подтвердить ставку"),
      desc,
      async (password) => {
        if (!betAllowedNow(eventId)) throw "Приём ставок закрыт или событие изменилось. Обновите карточку.";
        if (!isChainEvent) {
          // Mock-режим: имитируем успех без блокчейна
          await new Promise(r => setTimeout(r, 500));
        } else {
          // Сумма уже переведена из текста в точные минимальные единицы:
          // NACKL/SHELL — 9 знаков, USDC — 6; без округления Number.
          // Контракт нумерует исходы с 1 (require outcomeIndex >= 1 && <= outcomeCount)
          // UI использует 0-based индекс → добавляем +1 для контракта
          try {
            await invoke("place_bet", {
              password,
              eventId,
              outcomeIndex: chosenIdx + 1,
              betNacklNano,
              betToken: betTokenId,
            });
          } finally { await refreshOperations(); }
          // The chain may already have refreshed this screen while we waited.
          // Read authoritative totals; adding the stake locally would count twice.
          if (window.__marketMyBetsCache !== undefined) window.__marketMyBetsCache = null;
          await Promise.allSettled([refreshEvent(), loadBalance(), loadMyBet()]);
          return;
        }

        // Запоминаем состояние ДО изменения: оно нужно для корректного
        // локального счётчика уникальных участников до следующей синхронизации.
        const val = Number(amountText); // Only the demo path uses approximate totals.
        const hadAnyBetBefore = hasAnyBet();
        const hadBetOnOutcomeBefore = betOn(chosenIdx) > 0;

        // Суммируем с уже имеющейся ставкой НА ЭТОТ ЖЕ исход (если она была) —
        // ставки на другие исходы (включая противоположный) в myBets не трогаем.
        myBets[chosenIdx] = betOn(chosenIdx) + val;

        // Сбросить кеш ставок на главном экране, чтобы "Мои ставки" обновились при следующем входе
        if (window.__marketMyBetsCache !== undefined) window.__marketMyBetsCache = null;

        // Обновить локальные данные для отображения пулов
        if (ev.pools && ev.pools[chosenIdx] !== undefined) {
          const oldVal = parseFloat(ev.pools[chosenIdx]) || 0;
          // Без единицы — так же, как приходит с блокчейна (единицу добавляет
          // рендер через betTokenSymbol, см. poolStr2 выше).
          ev.pools[chosenIdx] = (oldVal + val).toFixed(2);
        }
        if (typeof ev.pool === "number") {
          ev.pool += val;
          ev.participants = (ev.participants || 0) + 1;
        }

        // После успешной ставки сразу обновляем именно уникальные счётчики:
        // повторная ставка на тот же исход не добавляет человека, а ставка на
        // другой исход добавляет его только этому исходу, но не общему итогу.
        if (participantCounts && Array.isArray(participantCounts.outcomes)
            && !hadBetOnOutcomeBefore) {
          const oldOutcomeCount = Number(participantCounts.outcomes[chosenIdx]);
          participantCounts.outcomes[chosenIdx] = Number.isFinite(oldOutcomeCount)
            ? oldOutcomeCount + 1
            : 1;
          if (!hadAnyBetBefore) {
            const oldTotal = Number(participantCounts.total);
            participantCounts.total = Number.isFinite(oldTotal) ? oldTotal + 1 : 1;
          }
        }

        renderContent();
      },
      () => betAllowedNow(eventId)
    ));
  });

  async function openClaim() {
    if (marketOperationBlocked || _actionInFlight || claimOpening) return;
    claimOpening = true;
    try {
      const quote = await loadClaimableAmount();
      if (!quote?.positions.length || marketOperationBlocked || _actionInFlight) return;
      const selected = Object.freeze({...quote.positions[0], event_id: quote.event_id, bet_token: quote.bet_token});
      await openPwdOverlay(
        ev.status === "refund" ? eventActionText("↩ Collect position refund", "↩ Получить возврат позиции") : eventActionText("💰 Collect position payout", "💰 Получить выплату позиции"),
        await decorateActionDesc(eventActionText(`Event: “${ev.title}”\nPosition #${selected.bet_id}: ${formatTokenAmount(selected.amount, tokenDecimals(selected.bet_token))} ${tokenSymbol(selected.bet_token)}.\nRemaining positions: ${quote.positions.length}. This request collects one position only; each request uses a network fee.`, `Событие: «${ev.title}»\nПозиция #${selected.bet_id}: ${formatTokenAmount(selected.amount, tokenDecimals(selected.bet_token))} ${tokenSymbol(selected.bet_token)}.\nОсталось позиций: ${quote.positions.length}. Это запрос только на одну позицию; для каждой используется сетевая комиссия.`), "claim"),
        password => submitClaim(password, selected)
      );
    } finally { claimOpening = false; }
  }

  async function submitClaim(password, selected) {
    if (!isChainEvent) throw "Выплата доступна только для события в блокчейне";
    if (marketOperationBlocked) throw "[CREATE_PENDING] Проверьте предыдущую операцию в маркете.";
    if (!selected || selected.event_id !== ev.id) throw "Обновите доступную выплату.";
    let result;
    try {
      result = await invoke("claim_winnings", { password, eventId: ev.id, betId: selected.bet_id,
        expectedAmount: selected.amount, betToken: selected.bet_token });
      if (!["payout_received", "payout_empty"].includes(result?.state) || result.event_id !== ev.id) {
        throw "[CREATE_PENDING] Результат выплаты неизвестен. Проверьте операцию в маркете.";
      }
    } finally {
      try { await refreshOperations(); } catch (_) { /* Preserve the receipt result. */ }
    }
    // Never zero the amount merely because the node accepted the request.
    ++claimReadGeneration;
    claimQuote = null;
    claimableAmountNano = null;
    if (window.__marketMyBetsCache !== undefined) window.__marketMyBetsCache = null;
    await Promise.allSettled([refreshEvent(), loadClaimableAmount(), loadBalance()]);
    return result;
  }

  async function openSettlement() {
    if (marketOperationBlocked || _actionInFlight || settlementOpening) return;
    settlementOpening = true;
    try {
      const state = await loadSettlementState();
      if (!state?.can_continue || marketOperationBlocked || _actionInFlight || !el.isConnected) return;
      const description = await decorateActionDesc(eventActionText(`Event: “${ev.title}”\nPaid: ${state.next_index} of ${state.total} positions. One run pays up to ${state.batch_size} more.\nMoney goes to the participants themselves. It is free: the app pays the network fee.`, `Событие: «${ev.title}»\nВыплачено: ${state.next_index} из ${state.total} позиций. За один запуск — до ${state.batch_size} следующих.\nДеньги уйдут самим участникам. Это бесплатно: газ оплачивает приложение.`), "settlement");
      if (!el.isConnected || marketOperationBlocked || _actionInFlight || state !== settlementState) return;
      await openPwdOverlay(eventActionText("Send payouts", "Отправить выплаты"), description, password => submitSettlement(password, state.event_id));
    } finally { settlementOpening = false; }
  }

  async function submitSettlement(password, eventId) {
    if (!isChainEvent || eventId !== ev.id) throw "Обновите событие перед продолжением расчёта.";
    if (marketOperationBlocked) throw "[CREATE_PENDING] Проверьте предыдущую операцию в маркете.";
    let result;
    try {
      result = await invoke("continue_market_settlement", { password, eventId });
      if (!["settlement_advanced", "settlement_unchanged"].includes(result?.state) || result.event_id !== eventId) {
        throw "[CREATE_PENDING] Результат расчёта неизвестен. Проверьте операцию в маркете.";
      }
    } finally {
      try { await refreshOperations(); } catch (_) { /* Preserve the receipt result. */ }
    }
    ++settlementReadGeneration;
    settlementState = null;
    await Promise.allSettled([refreshEvent(), loadSettlementState(), loadClaimableAmount(), loadBalance()]);
    return result;
  }

  let timedActionOpening = false;
  function timedActionAllowed(selected) {
    if (!selected || !["finalize", "timeout"].includes(selected.action)
        || !isChainEvent || !el.isConnected || marketOperationBlocked || ev.id !== selected.event_id) return false;
    const now = Math.floor(Date.now() / 1000);
    if (selected.action === "finalize") return finalizationAvailable(ev, now) && ev._raw.winner === selected.winner;
    const details = timeoutDetails(ev, now, getLocale());
    return details?.ready === true && details.refund_mode === selected.refund_mode && details.deadline === selected.deadline;
  }

  async function openTimedAction(action) {
    if (timedActionOpening || _actionInFlight || _pendingAction) return;
    const details = timeoutDetails(ev, Math.floor(Date.now() / 1000), getLocale());
    const selected = Object.freeze({action, event_id: ev.id, winner: ev._raw?.winner,
      refund_mode: details?.refund_mode, deadline: details?.deadline});
    if (!timedActionAllowed(selected)) return;
    timedActionOpening = true;
    let queue = null;
    try {
      if (action === "timeout" && selected.refund_mode === 2) {
        queue = await loadSettlementState();
        if (!queue || queue.status !== 4 || queue.completed || queue.frozen || queue.next_index >= queue.total
            || !timedActionAllowed(selected) || _actionInFlight || _pendingAction) return;
      }
      const title = action === "finalize" ? eventActionText("✅ Finalize event", "✅ Завершить событие") : `⏰ ${details.title}`;
      const text = action === "finalize"
        ? eventActionText(`“${ev.title}”\n\nThe dispute window has ended with no disputes. After the contract confirms finalization, participants can collect their winnings.`, `«${ev.title}»\n\nФаза охлаждения завершена, споров нет. После подтверждения контрактом участники смогут получить выигрыш.`)
        : `«${ev.title}»\n\n${details.description}\n\n${queue ? eventActionText(`First batch: up to ${queue.batch_size} positions. `, `Первая партия: до ${queue.batch_size} позиций. `) : ""}${eventActionText("Large sets of positions are processed in batches; you can continue the remaining settlement separately.", "Большое число позиций обрабатывается партиями; оставшийся расчёт можно продолжить отдельно.")}`;
      const description = await decorateActionDesc(text, action);
      if (!timedActionAllowed(selected) || _actionInFlight || _pendingAction || queue && queue !== settlementState) return;
      await openPwdOverlay(title, description,
        password => {
          if (queue && queue !== settlementState) throw "Условия расчёта изменились. Откройте подтверждение заново.";
          return action === "finalize" ? submitFinalization(password, selected)
            : submitTimeout(password, selected.refund_mode, selected);
        },
        () => timedActionAllowed(selected) && (!queue || queue === settlementState));
    } finally { timedActionOpening = false; }
  }

  async function submitFinalization(password, selected) {
    if (!isChainEvent) throw "Завершение доступно только для события в блокчейне.";
    if (marketOperationBlocked) throw "[CREATE_PENDING] Проверьте предыдущую операцию в маркете.";
    if (!timedActionAllowed(selected)) throw "Условия завершения изменились. Обновите карточку.";
    const eventId = selected.event_id;
    let result;
    try {
      result = await invoke("finalize_event", { password, eventId });
      if (!["event_finalized", "finalization_unchanged"].includes(result?.state) || result.event_id !== eventId
          || (result.state === "event_finalized" && typeof result.cancelled !== "boolean")) {
        throw "[CREATE_PENDING] Результат завершения неизвестен. Проверьте операцию в маркете.";
      }
    } finally {
      try { await refreshOperations(); } catch (_) { /* Preserve the receipt result. */ }
    }
    if (window.__marketMyBetsCache !== undefined) window.__marketMyBetsCache = null;
    // The operation can end in cancellation or no new transition. Never guess its status.
    await Promise.allSettled([refreshEvent()]);
    await Promise.allSettled([loadSettlementState(), loadClaimableAmount(), loadBalance()]);
    return result;
  }

  async function submitTimeout(password, refundMode, selected) {
    if (!isChainEvent || ![1,2,4].includes(refundMode)) throw "Обновите событие перед возвратом.";
    if (marketOperationBlocked) throw "[CREATE_PENDING] Проверьте предыдущую операцию в маркете.";
    if (!timedActionAllowed(selected) || selected.refund_mode !== refundMode) throw "Условия возврата изменились. Обновите карточку.";
    const eventId = selected.event_id;
    let result;
    try {
      result = await invoke("trigger_timeout", { password, eventId, expectedRefundMode: refundMode, reviewedDisputeDeadline: refundMode === 2 ? selected.deadline : null });
      const unchanged = refundMode === 2 && result?.state === "timeout_unchanged";
      if (result?.event_id !== eventId || !unchanged && (result?.state !== "timeout_applied" || result.refund_mode !== refundMode)) {
        throw "[CREATE_PENDING] Результат возврата неизвестен. Проверьте операцию в маркете.";
      }
    } finally {
      try { await refreshOperations(); } catch (_) { /* Preserve the receipt result. */ }
    }
    if (window.__marketMyBetsCache !== undefined) window.__marketMyBetsCache = null;
    await Promise.allSettled([refreshEvent()]);
    await Promise.allSettled([loadSettlementState(), loadClaimableAmount(), loadBalance()]);
    return result;
  }

  function publicationAllowedNow(eventId) {
    const creator = toSdk3Address(ev.creatorAddress || (typeof ev.creator === "string" ? ev.creator : ev.creator?.address) || "");
    const opponent = toSdk3Address(ev._raw?.opponent || "");
    const participant = !!userAddress && (userAddress === creator || userAddress === opponent);
    return isChainEvent && ev.id === eventId && !marketOperationBlocked && !_actionInFlight
      && !_pendingAction && el.isConnected
      && publicationAvailable(ev, participant, userAddress === creator, Math.floor(Date.now() / 1000));
  }

  async function openPublication() {
    const eventId = ev.id;
    if (publicationOpening || !publicationAllowedNow(eventId)) return;
    publicationOpening = true;
    try {
      const selected = validatePublicationQuote(await invoke("get_publication_quote", {eventId}), eventId);
      if (!publicationAllowedNow(eventId)) return;
      const funds = await readMarketPaymentBalance(selected.bet_token, selected.amount);
      if (!publicationAllowedNow(eventId)) return;
      const description = await decorateActionDesc(eventActionText(`Your half of the deposit: ${formatTokenAmount(selected.amount, tokenDecimals(selected.bet_token))} ${tokenSymbol(selected.bet_token)}.\nAvailable balance: ${formatTokenAmount(funds.available, tokenDecimals(selected.bet_token))} ${tokenSymbol(selected.bet_token)}.\nThe creation fee is not paid again.\n\n${selected.other_approved ? "The other party has already approved." : "The other party must also approve after you."} Once both parties approve, the bet becomes public. The creators receive 1% of the public pool, split equally at 0.5% each. Network fees are separate.`, `Ваша половина залога: ${formatTokenAmount(selected.amount, tokenDecimals(selected.bet_token))} ${tokenSymbol(selected.bet_token)}.\nДоступный баланс: ${formatTokenAmount(funds.available, tokenDecimals(selected.bet_token))} ${tokenSymbol(selected.bet_token)}.\nСбор за создание повторно не оплачивается.\n\n${selected.other_approved ? "Вторая сторона уже согласилась." : "После вашего согласия потребуется согласие второй стороны."} Когда согласятся обе стороны, пари станет публичным. Комиссия создателей — 1% публичного пула, по 0,5% каждому. Сетевая комиссия оплачивается отдельно.`), "request_private_publication");
      if (!publicationAllowedNow(eventId)) return;
      await openPwdOverlay(eventActionText("🌐 Approve publication", "🌐 Согласиться на публикацию"), description,
        password => submitPublication(password, selected), () => publicationAllowedNow(eventId));
    } catch (error) {
      if (el.isConnected) alert(eventActionError(error, eventActionText("Cannot verify publication conditions. Reopen the event.", "Не удалось получить условия публикации. Откройте пари заново.")));
    } finally { publicationOpening = false; }
  }

  async function submitPublication(password, selected) {
    selected = validatePublicationQuote(selected, ev.id);
    if (!isChainEvent) throw "Публикация доступна только для пари в блокчейне.";
    if (marketOperationBlocked) throw "[CREATE_PENDING] Проверьте предыдущую операцию в маркете.";
    let result;
    try {
      result = await invoke("request_private_publication", {password,eventId:selected.event_id,amount:selected.amount,betToken:selected.bet_token});
      const approved = result?.state === "publication_approved" && typeof result.published === "boolean";
      const refunded = result?.state === "publication_refunded" && result.amount === selected.amount;
      if (result?.event_id !== selected.event_id || !(approved || refunded)) {
        throw "[CREATE_PENDING] Результат публикации неизвестен. Проверьте операцию в маркете.";
      }
    } finally {
      try { await refreshOperations(); } catch (_) { /* Preserve the receipt or original error. */ }
    }
    if (window.__marketMyBetsCache !== undefined) window.__marketMyBetsCache = null;
    await Promise.allSettled([refreshEvent()]);
    await Promise.allSettled([loadSettlementState(), loadClaimableAmount(), loadBalance()]);
    return result;
  }

  function privateResultChoiceAllowed(selected) {
    if (!isChainEvent || marketOperationBlocked || _actionInFlight || selected.event_id !== ev.id
        || typeof selected.confirm !== "boolean" || ![1,2].includes(selected.winner)) return false;
    const creator = toSdk3Address(ev.creatorAddress || (typeof ev.creator === "string" ? ev.creator : ev.creator?.address) || "");
    const opponent = toSdk3Address(ev._raw?.opponent || "");
    const participant = !!userAddress && (userAddress === creator || userAddress === opponent);
    const proposer = !!userAddress && userAddress === toSdk3Address(ev._raw?.result_proposer || "");
    const available = privateResultAvailability(ev, participant, proposer, Math.floor(Date.now() / 1000));
    return selected.confirm ? available.confirm && available.winner === selected.winner : available.propose;
  }

  async function openPrivateResultOverlay(confirm, winner) {
    const selected = Object.freeze({event_id:ev.id,winner,confirm});
    if (privateResultOpening || !privateResultChoiceAllowed(selected)) return;
    privateResultOpening = true;
    const name = ev.outcomes?.[winner - 1] || eventActionText(`Outcome ${winner}`, `Исход ${winner}`);
    try {
      const description = await decorateActionDesc(confirm
        ? eventActionText(`You agree with the outcome: “${name}”.\n\nA published bet with public stakes enters a dispute window. Otherwise the contract finalizes the bet and starts settlement. Receipt of money is checked separately. This request uses a network fee.`, `Вы соглашаетесь с исходом: «${name}».\n\nОпубликованное пари с публичными ставками перейдёт в период для спора. В остальных случаях контракт завершит пари и начнёт расчёт. Получение денег проверяется отдельно. За запрос используется сетевая комиссия.`)
        : eventActionText(`You propose the outcome: “${name}”.\n\nThe other party can confirm it or open a dispute. If they do not answer within the result time for this bet, counted from your proposal, the result is accepted automatically. This request uses a network fee.`, `Вы предлагаете исход: «${name}».\n\nВторая сторона может подтвердить его или открыть спор. Если она не ответит за время на результат этого пари (отсчёт от вашего предложения), результат примут автоматически. За запрос используется сетевая комиссия.`),
        confirm ? "confirm_private_result" : "propose_private_result");
      if (!el.isConnected || !privateResultChoiceAllowed(selected)) return;
      await openPwdOverlay(confirm ? eventActionText("✅ Confirm result", "✅ Подтвердить результат") : eventActionText("🏆 Propose result", "🏆 Предложить результат"), description,
        password => submitPrivateResult(password, selected));
    } finally { privateResultOpening = false; }
  }

  async function submitPrivateResult(password, selected) {
    if (!isChainEvent || selected?.event_id !== ev.id || typeof selected.confirm !== "boolean"
        || ![1,2].includes(selected.winner)) throw "Обновите пари и выберите исход заново.";
    if (marketOperationBlocked) throw "[CREATE_PENDING] Проверьте предыдущую операцию в маркете.";
    let result;
    try {
      result = await invoke(selected.confirm ? "confirm_private_result" : "propose_private_result",
        {password,eventId:selected.event_id,winner:selected.winner});
      const proposed = !selected.confirm && result?.state === "private_result_proposed" && result.winner === selected.winner;
      const cooling = selected.confirm && result?.state === "private_result_cooling" && result.winner === selected.winner
        && Number.isSafeInteger(result.cooling_end) && result.cooling_end > 0 && result.cooling_end <= 0xffffffff;
      const resolved = selected.confirm && result?.state === "private_result_resolved" && result.winner === selected.winner;
      const cancelled = result?.state === "private_result_cancelled" && [1,2].includes(result.refund_mode);
      if (result?.event_id !== selected.event_id || !(proposed || cooling || resolved || cancelled || result?.state === "private_result_unchanged")) {
        throw "[CREATE_PENDING] Результат действия с пари неизвестен. Проверьте операцию в маркете.";
      }
    } finally {
      try { await refreshOperations(); } catch (_) { /* Preserve the receipt or original error. */ }
    }
    if (window.__marketMyBetsCache !== undefined) window.__marketMyBetsCache = null;
    await Promise.allSettled([refreshEvent()]);
    await Promise.allSettled([loadSettlementState(), loadClaimableAmount(), loadBalance()]);
    return result;
  }

  function cancellationAllowedNow() {
    const creator = ev.creatorAddress || (typeof ev.creator === "string" ? ev.creator : ev.creator?.address);
    if (!isChainEvent || marketOperationBlocked || _actionInFlight) return null;
    return cancellationMode(ev, !!userAddress && !!creator && userAddress === creator, Math.floor(Date.now() / 1000));
  }

  async function openCancellationOverlay() {
    const mode = cancellationAllowedNow();
    if (cancellationOpening || mode === null) return;
    cancellationOpening = true;
    const selected = Object.freeze({event_id:ev.id,refund_mode:mode});
    try {
      const description = mode === 4
        ? eventActionText("Withdraw this invitation?", "Отозвать приглашение?") : "";
      if (!el.isConnected || cancellationAllowedNow() !== selected.refund_mode || ev.id !== selected.event_id) return;
      await openPwdOverlay(mode === 4 ? eventActionText("🗑 Withdraw invitation", "🗑 Отозвать приглашение") : eventActionText("🗑 Cancel event", "🗑 Отменить событие"), description,
        password => submitCancellation(password, selected));
    } finally { cancellationOpening = false; }
  }

  async function submitCancellation(password, selected) {
    if (!isChainEvent || selected?.event_id !== ev.id || ![3,4].includes(selected.refund_mode)) throw "Обновите событие и условия отмены.";
    if (marketOperationBlocked) throw "[CREATE_PENDING] Проверьте предыдущую операцию в маркете.";
    let result;
    try {
      result = await invoke("cancel_event", {password, eventId:selected.event_id, expectedRefundMode:selected.refund_mode});
      const cancelled = result?.state === "cancellation_applied" && [1,2,selected.refund_mode].includes(result.refund_mode);
      if (result?.event_id !== selected.event_id || !(cancelled || result?.state === "cancellation_unchanged")) {
        throw "[CREATE_PENDING] Результат отмены неизвестен. Проверьте операцию в маркете.";
      }
    } finally {
      void Promise.resolve().then(() => refreshOperations()).catch(() => {});
    }
    if (window.__marketMyBetsCache !== undefined) window.__marketMyBetsCache = null;
    if (result?.state === "cancellation_applied") {
      // A checked native receipt proves cancellation, not a credited refund.
      ev.cancelled = true;
      ev.status = "refund";
      renderContent();
    }
    void Promise.allSettled([refreshEvent(), loadSettlementState(), loadClaimableAmount(), loadBalance()]);
    return result;
  }

  async function submitResolution(password, selected) {
    if (!isChainEvent || selected?.event_id !== ev.id || ![1,2].includes(selected.winner)) throw "Обновите событие и выберите исход заново.";
    if (marketOperationBlocked) throw "[CREATE_PENDING] Проверьте предыдущую операцию в маркете.";
    let result;
    try {
      result = await invoke("resolve_event", { password, eventId: selected.event_id, winnerIndex: selected.winner });
      const announced = result?.state === "result_announced" && result.winner === selected.winner
        && Number.isSafeInteger(result.cooling_end) && result.cooling_end > 0 && result.cooling_end <= 0xffffffff;
      const cancelled = result?.state === "resolution_cancelled" && [1,2,6].includes(result.refund_mode);
      if (result?.event_id !== selected.event_id || !(announced || cancelled || result?.state === "resolution_unchanged")) {
        throw "[CREATE_PENDING] Результат объявления неизвестен. Проверьте операцию в маркете.";
      }
    } finally {
      try { await refreshOperations(); } catch (_) { /* Preserve the receipt result. */ }
    }
    if (window.__marketMyBetsCache !== undefined) window.__marketMyBetsCache = null;
    await Promise.allSettled([refreshEvent()]);
    await Promise.allSettled([loadSettlementState(), loadClaimableAmount(), loadBalance()]);
    return result;
  }

  let disputeOpening = false;
  function disputeAllowed(eventId) {
    return isChainEvent && Number.isSafeInteger(eventId) && eventId > 0 && ev.id === eventId
      && !marketOperationBlocked && !_actionInFlight && !_pendingAction && el.isConnected;
  }
  async function openDisputeConfirmation(privateResult) {
    const eventId = ev.id;
    if (disputeOpening || !disputeAllowed(eventId)) return;
    disputeOpening = true;
    try {
      const raw = await invoke("get_dispute_quote", {eventId,privateResult});
      if (!disputeAllowed(eventId)) return;
      if (raw?.event_id !== eventId || raw.private_result !== privateResult || ![1,2].includes(raw.winner)
          || typeof raw.wallet !== "string" || !raw.wallet || typeof raw.outcome_name !== "string" || !raw.outcome_name
          || !Number.isInteger(raw.end) || raw.end <= 0 || raw.end > 0xffffffff) throw new Error("Invalid dispute quote");
      const selected = Object.freeze({...raw});
      const description = eventActionText(`“${ev.title}”\n\nDisputed outcome: “${selected.outcome_name}”.\nThe dispute will be submitted to administrators. No stake, deposit or dispute opening fee is charged; network fees apply.`, `«${ev.title}»\n\nОспаривается исход: «${selected.outcome_name}».\nСпор будет передан администрации. Ставка, залог и сбор за открытие спора не списываются; используется сетевая комиссия.`);
      await openPwdOverlay(eventActionText("⚖️ Dispute result", "⚖️ Оспорить результат"),description,
        password => submitDispute(privateResult ? "dispute_private_result" : "open_dispute",password,selected),
        () => disputeAllowed(eventId));
    } catch (error) {
      if (el.isConnected) alert(eventActionError(error, eventActionText("Cannot verify dispute conditions. Reopen the event.", "Не удалось проверить условия спора. Откройте событие заново.")));
    } finally { disputeOpening = false; }
  }

  async function submitDispute(command, password, selected) {
    if (marketOperationBlocked) throw "[CREATE_PENDING] Check the previous operation in Market before opening a dispute.";
    try {
      if (!selected || selected.event_id !== ev.id || selected.private_result !== (command === "dispute_private_result")) throw "Откройте подтверждение спора заново.";
      await invoke(command, { password, eventId: selected.event_id, quote: selected });
    } finally {
      try { await refreshOperations(); } catch (_) { /* Preserve the operation result. */ }
    }
    // Success is already confirmed; a failed screen refresh must not invite another send.
    if (window.__marketMyBetsCache !== undefined) window.__marketMyBetsCache = null;
    await Promise.allSettled([refreshEvent()]);
  }

  // ── Оверлей пароля ────────────────────────────────────────────────────────
  let _pendingAction = null;
  let _actionInFlight = false;
  let _operationUnknown = false;

  async function openPwdOverlay(title, desc, action, stillAllowed = () => true) {
    if (_actionInFlight || !stillAllowed()) return;
    if (!(await ensureWalletDeployedOrAlert()) || _actionInFlight || !stillAllowed()) return;
    _operationUnknown = false;
    _pendingAction = action;
    el.querySelector("#btnPwdConfirm").textContent = eventActionText("✓ Confirm", "✓ Подтвердить");
    el.querySelector("#btnPwdConfirm").disabled = false;
    el.querySelector("#pwdTitle").textContent = title;
    el.querySelector("#pwdDesc").textContent  = desc;
    el.querySelector("#pwdDesc").hidden = !desc;
    el.querySelector("#pwdInput").value       = "";
    el.querySelector("#pwdInput").dataset.passwordBiometricGeneration=String(Number(el.querySelector("#pwdInput").dataset.passwordBiometricGeneration||0)+1);
    el.querySelector("#pwdInput").type        = "password";
    el.querySelector("#pwdError").style.display = "none";
    el.querySelector("#pwdOverlay").style.display = "flex";
    setTimeout(() => {
      if (el.isConnected && el.querySelector("#pwdOverlay")?.style.display === "flex")
        el.querySelector("#pwdInput")?.focus();
    }, 100);
  }

  el.querySelector("#pwdToggle").addEventListener("click", () => {
    const inp = el.querySelector("#pwdInput");
    inp.type  = inp.type === "password" ? "text" : "password";
  });

  el.querySelector("#btnPwdCancel").addEventListener("click", () => {
    if (_actionInFlight) return;
    el.querySelector("#pwdOverlay").style.display = "none";
    el.querySelector("#pwdInput").value='';
    el.querySelector("#pwdInput").dataset.passwordBiometricGeneration=String(Number(el.querySelector("#pwdInput").dataset.passwordBiometricGeneration||0)+1);
    _pendingAction = null;
  });

  el.querySelector("#btnPwdConfirm").addEventListener("click", async () => {
    if (_actionInFlight) return;
    if (_operationUnknown) return;
    if (!_pendingAction) return;
    const pwd   = el.querySelector("#pwdInput").value;
    const errEl = el.querySelector("#pwdError");
    errEl.style.display = "none";

    if (!pwd) {
      errEl.textContent   = eventActionText("Enter wallet password", "Введите пароль кошелька");
      errEl.style.display = "block";
      return;
    }

    const btn = el.querySelector("#btnPwdConfirm");
    btn.textContent = eventActionText("Checking…", "Проверяем…");
    btn.disabled    = true;
    _actionInFlight = true;

    const action = _pendingAction;
    _pendingAction = null;
    el.querySelector("#pwdOverlay").style.display = "none";
    const actionStatus = el.querySelector("#eventActionStatus");
    actionStatus.hidden = false;
    actionStatus.textContent = eventActionText("Sending request…", "Отправляем запрос…");
    try {
      await action(pwd);
      actionStatus.textContent = eventActionText("Action confirmed", "Действие подтверждено");
      el.querySelector("#pwdOverlay").style.display = "none";
      _pendingAction = null;
    } catch(e) {
      _operationUnknown = typeof e === "string" && e.startsWith("[CREATE_PENDING]");
      if (_operationUnknown) {
        _pendingAction = null;
        el.querySelector("#pwdOverlay").style.display = "none";
        void refreshOperations(true);
      }
      actionStatus.textContent = eventActionError(e, eventActionText("Cannot verify the action. Check saved operations in the market.", "Не удалось проверить действие. Проверьте сохранённые операции в маркете."));
    } finally {
      _actionInFlight = false;
      void refreshOperations(true);
      el.querySelector("#pwdInput").value = "";
      btn.textContent = eventActionText("✓ Confirm", "✓ Подтвердить");
      btn.disabled = _operationUnknown;
    }
  });

  // ── Оверлей "Объявить результат" ─────────────────────────────────────────
  function resolutionAllowedNow() {
    const creator = ev.creatorAddress || (typeof ev.creator === "string" ? ev.creator : ev.creator?.address);
    return isChainEvent && !marketOperationBlocked && !_actionInFlight
      && canAnnounceResult(ev, !!userAddress && !!creator && userAddress === creator, Math.floor(Date.now() / 1000));
  }

  function openResolveOverlay() {
    if (resolutionOpening || !resolutionAllowedNow()) return;
    const outcomes = ev.outcomes || [];
    if (outcomes.length !== 2) return;
    const choices = el.querySelector("#resolveOutcomes");
    choices.replaceChildren();
    outcomes.forEach((name, index) => {
      const btn = document.createElement("button");
      btn.className = "btn-secondary resolve-outcome-btn";
      btn.style.cssText = "width:100%; margin-bottom:10px; padding:14px; text-align:left; font-size:14px; white-space:normal; overflow-wrap:anywhere;";
      btn.textContent = `${index + 1}. ${name}`;
      btn.addEventListener("click", async () => {
        if (resolutionOpening || !resolutionAllowedNow()) return;
        resolutionOpening = true;
        const selected = Object.freeze({event_id:ev.id,winner:index + 1});
        el.querySelector("#resolveOverlay").style.display = "none";
        try {
          const description = await decorateActionDesc(eventActionText(`Selected outcome: “${name}”.\n\nAnnouncing a result normally starts a dispute window. If stakes were placed on only one outcome, the contract cancels the event and starts refunds. This request uses a network fee.`, `Выбранный исход: «${name}».\n\nОбычно после объявления начинается период для спора. Если ставки были только на один исход, контракт отменит событие и начнёт возврат. За запрос используется сетевая комиссия.`), "resolve");
          if (!el.isConnected || !resolutionAllowedNow()) return;
          await openPwdOverlay(eventActionText("🏆 Announce result", "🏆 Объявить результат"), description, password => submitResolution(password, selected));
        } finally { resolutionOpening = false; }
      });
      choices.append(btn);
    });
    el.querySelector("#resolveError").style.display = "none";
    el.querySelector("#resolveOverlay").style.display = "flex";
  }

  el.querySelector("#btnResolveCancel").addEventListener("click", () => {
    el.querySelector("#resolveOverlay").style.display = "none";
  });

  // ── Real-time: обновить событие/баланс/ставку при активности на PM-контракте ──
  // Основной механизм теперь — SSE (см. §29.1 плана, market_sse.rs): сервер сам
  // раз в секунду опрашивает PM5 и толкает изменение всем открытым телефонам.
  // Опрос раз в 30 сек — запасной канал на случай обрыва SSE-соединения.
  const applyLiveUpdate = () => {
    if (!liveScope.active()) return;
    refreshEvent().then(() => {
      if (liveScope.active()) return Promise.allSettled([loadClaimableAmount(), loadSettlementState()]);
    });
    loadBalance(); loadMyBet();
  };
  invoke("start_market_sse").catch(() => {});
  void liveScope.subscribe(listen, "market_activity", applyLiveUpdate);

  liveScope.own(startSmartPoll({
    ownerScreen: "market-event",
    marker: () => invoke("get_market_activity_marker"),
    onChange: applyLiveUpdate,
    intervalMs: 30000,
  }));
  // WebSocket — запасной канал на будущее (сейчас молча не подключается).
  invoke("start_market_subscription").catch(() => {});
  void liveScope.subscribe(listen, "market_update", applyLiveUpdate);

  // Recovery uses the same journal as creation; never resends a payment.
  if (isChainEvent) refreshOperations = mountMarketRecovery(el, {
    anchor: ".screen-nav",
    canCheck: () => !_actionInFlight,
    onRecovered: () => applyLiveUpdate(),
    onBlocked: blocked => { marketOperationBlocked = blocked; renderContent(); },
  });
  mountMarketBanAccess(el);
  // Первичная отрисовка
  renderContent();
  void loadSettlementState();
});

export function initMarketEventScreen() {}
