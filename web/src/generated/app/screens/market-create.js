// market-create.js — Форма создания нового события предсказания
// Пять шагов; окончательное создание — через общий защищённый запрос действия.
import { invoke } from "../utils/tauri-mock.js";
import { registerScreen, navigateTo } from "../utils/router.js";
import { mountMarketBanAccess } from "../utils/market-ban-access.js";
import { resolveRecipient } from "../utils/recipient-resolver.js";
import { getLocale } from "../utils/i18n.js";
import { requireDeployedWallet, notDeployedScreenHtml, attachWalletGateOpenHandler } from "../utils/wallet-gate.js";
import { readCreationQuote, creationPayment } from "../utils/market-creation-cost.js";
import { formatTokenAmount } from "../utils/token-amount.js";
import { marketActionErrorText } from "../utils/market-action-error.js";
import { isLatinText } from "../../../core/latin-text.js";

// Даты вводятся по местному времени устройства; в контракт уходит точный момент (секунды UTC).
const localDay = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
export function isResultSourceUrl(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\u0000-\u001f\u007f\s\\]/.test(value) || /%(?![0-9a-f]{2})/i.test(value)) return false;
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !!url.hostname && !url.username && !url.password; }
  catch { return false; }
}

function createText(en, ru) {
  return getLocale() === "ru-RU" ? ru : en;
}
function createError(error) {
  return marketActionErrorText(error, getLocale() === "ru-RU" ? "ru" : "en",
    createText("Could not complete this step. Review the conditions and try again. If a request was sent, check its result in the market first.",
      "Не удалось выполнить этот шаг. Проверьте условия. Если запрос был отправлен, сначала проверьте его результат в маркете."));
}

function creationReviewText(privateMode) {
  return createText("Continue", "Продолжить");
}
function creationConfirmText(privateMode) {
  return privateMode ? createText("✓ Create invitation", "✓ Создать приглашение")
    : createText("✓ Create event", "✓ Создать событие");
}

const CATEGORIES = [
  { id: "sports",        label: ["⚽ Sports", "⚽ Спорт"] },
  { id: "crypto",        label: ["₿ Crypto", "₿ Крипто"] },
  { id: "politics",      label: ["🏛 Politics", "🏛 Политика"] },
  { id: "finance",       label: ["💰 Finance", "💰 Финансы"] },
  { id: "world",         label: ["🌍 Economy / World", "🌍 Экономика / Мир"] },
  { id: "entertainment", label: ["🎬 Film & TV", "🎬 Кино и ТВ"] },
  { id: "esports",       label: ["🎮 Esports", "🎮 Киберспорт"] },
  { id: "tech",          label: ["💻 Technology", "💻 Технологии"] },
  { id: "science",       label: ["🔬 Science", "🔬 Наука"] },
  { id: "celebrities",   label: ["⭐ Celebrities", "⭐ Знаменитости"] },
  { id: "weather",       label: ["🌤 Weather", "🌤 Погода"] },
  { id: "other",         label: ["📦 Other", "📦 Другое"] },
];

registerScreen("market-create", () => {
  const el = document.createElement("div");
  el.className = "create-event-page";

  const today = new Date();
  const defaultDate = localDay(new Date(today.getTime() + 7 * 24 * 3600 * 1000));
  const defaultEventDate = localDay(new Date(today.getTime() + 8 * 24 * 3600 * 1000));

  const catsHtml = CATEGORIES.map((c, i) =>
    `<button class="category-picker-chip" data-catid="${c.id}">${createText(...c.label)}</button>`
  ).join("");

  el.innerHTML = `
    <div class="screen-nav" style="flex-shrink:0;">
      <button class="back-btn" id="btnBack">
        <span class="back-arrow">←</span><span>${createText("Back", "Назад")}</span>
      </button>
    </div>

    <div class="create-event-content">
      <div class="create-step-heading"><p id="creationStepCounter" class="create-step-counter" role="status">${createText("Step 1 of 5", "Шаг 1 из 5")}</p><h2 id="creationStepTitle" tabindex="-1">${createText("Format", "Формат")}</h2></div>
      <section id="creationStep0" class="creation-step" aria-labelledby="creationStepTitle">
      <!-- Тип события -->
      <div style="margin-bottom:20px;">
        <label class="form-label" style="display:block; font-size:11px; color:#555; margin-bottom:10px; text-transform:uppercase; letter-spacing:0.5px;">
          ${createText("Event type *", "Тип события *")}
        </label>
        <div style="display:flex; gap:10px;">
          <button class="event-type-btn active" id="btnTypePublic">
            <div style="font-size:22px; margin-bottom:5px;">📢</div>
            <div style="font-size:13px; font-weight:600; margin-bottom:2px;">${createText("Public", "Публичное")}</div>
            <div class="type-hint">${createText("Open to everyone", "Открыто для всех")}</div>
          </button>
          <button class="event-type-btn" id="btnTypePrivate">
            <div style="font-size:22px; margin-bottom:5px;">🤝</div>
            <div style="font-size:13px; font-weight:600; margin-bottom:2px;">${createText("Private bet", "Частное пари")}</div>
            <div class="type-hint">${createText("Between two people", "Только для двоих")}</div>
          </button>
        </div>
      </div>

      <!-- Валюта ставок (31.07.2026, Шаг 5 мультитокена; 02.08.2026 — для
           публичных событий можно выбрать несколько токенов сразу, тогда
           создастся по отдельному событию на каждый). -->
      <div style="margin-bottom:20px;">
        <label class="form-label" style="display:block; font-size:11px; color:#555; margin-bottom:10px; text-transform:uppercase; letter-spacing:0.5px;">
          ${createText("Stake currency *", "Валюта ставок *")}
        </label>
        <div style="display:flex; gap:8px;">
          <button type="button" class="event-type-btn active" id="btnTokenNackl" data-token="1"><img class="create-token-logo" src="/tokens/nackl.png" alt="">NACKL</button>
          <button type="button" class="event-type-btn" id="btnTokenShell" data-token="2"><img class="create-token-logo" src="/tokens/shell.png" alt="">SHELL</button>
          <button type="button" class="event-type-btn" id="btnTokenUsdc" data-token="3"><img class="create-token-logo" src="/tokens/usdc.svg" alt="">USDC</button>
        </div>
        <div style="font-size:11px; color:#555; margin-top:6px;" id="tokenSelectHint">${createText("ℹ️ Collateral, the creation fee and all stakes use this currency.", "ℹ️ Залог, сбор платформы и все ставки события будут в этой валюте.")}</div>
      </div>

      <!-- Wallet name оппонента — только для частного пари -->
      <div id="opponentBlock" style="display:none; margin-bottom:18px;">
        <label class="form-label" style="display:block; font-size:11px; color:#555; margin-bottom:8px; text-transform:uppercase; letter-spacing:0.5px;">
          ${createText("Opponent wallet name or address *", "Имя или адрес кошелька оппонента *")}
        </label>
        <div style="display:flex; align-items:center; background:#111; border:1px solid #2a2a2a; border-radius:10px; overflow:hidden;">
          <input type="text" id="inpOpponent" class="form-input"
            style="border:none; border-radius:0; background:transparent; padding-left:14px;"
            placeholder="WalletName / 0:…" autocomplete="off" autocorrect="off" autocapitalize="off" />
        </div>
        <div style="font-size:11px; color:#555; margin-top:6px; line-height:1.5;">
          ${createText("ℹ️ The opponent will see the invitation in Profile.", "ℹ️ Оппонент увидит приглашение в разделе «Профиль».")}
        </div>

      </div>

      </section>
      <section id="creationStep1" class="creation-step" aria-labelledby="creationStepTitle" style="display:none;">
      <p class="create-hint" style="margin-bottom:18px;">${createText("Write the title, outcomes, rule and source in English so everyone can read the event.", "Заполните название, исходы, правило и источник на английском, чтобы событие было понятно всем.")}</p>

      <!-- Название -->
      <div style="margin-bottom:18px;">
        <label class="form-label" style="display:block; font-size:11px; color:#555; margin-bottom:6px; text-transform:uppercase; letter-spacing:0.5px;">
          ${createText("Event title *", "Название события *")}
        </label>
        <input type="text" id="inpTitle" class="form-input"
          placeholder="Example: Will Team A win the final?" maxlength="300" />
        <div style="font-size:11px; color:#444; margin-top:4px;" id="titleCount">0 / 300</div>
        <div style="font-size:11px; color:#555; margin-top:3px;">
          ${createText("ℹ️ Describe the event clearly and unambiguously.", "ℹ️ Формулируй событие однозначно.")}
        </div>
      </div>

      <!-- Категория (скрыта для частного пари) -->
      <div id="categoryBlock" style="margin-bottom:18px;">
        <label class="form-label" style="display:block; font-size:11px; color:#555; margin-bottom:8px; text-transform:uppercase; letter-spacing:0.5px;">
          ${createText("Category *", "Категория *")}
        </label>
        <div class="category-picker">${catsHtml}</div>
      </div>

      <!-- Исходы (PM5: ровно 2, без вариантов) -->
      <div style="margin-bottom:18px;">
        <label class="form-label" style="display:block; font-size:11px; color:#555; margin-bottom:8px; text-transform:uppercase; letter-spacing:0.5px;">
          ${createText("Event outcomes * (exactly 2)", "Исходы события * (ровно 2)")}
        </label>
        <div class="outcomes-list" id="outcomesList"></div>
        <div style="font-size:11px; color:#555; margin-top:6px;">
          ${createText("ℹ️ The outcomes must be mutually exclusive.", "ℹ️ Исходы должны исключать друг друга.")}
        </div>
      </div>

      <div id="predictionBlock" style="display:none;">
        <label class="form-label" style="display:block; font-size:11px; color:#555; margin:16px 0 8px; text-transform:uppercase; letter-spacing:0.5px;">
          ${createText("Your prediction *", "Твой прогноз *")}
        </label>
        <div style="display:flex; gap:10px;">
          <button type="button" class="event-type-btn" id="btnCreatorOutcome1" data-outcome="1">${createText("Outcome 1", "Исход 1")}</button>
          <button type="button" class="event-type-btn" id="btnCreatorOutcome2" data-outcome="2">${createText("Outcome 2", "Исход 2")}</button>
        </div>
      </div>

      </section>
      <section id="creationStep2" class="creation-step" aria-labelledby="creationStepTitle" style="display:none;">
      <!-- Время, до которого ставки можно принять. -->
      <div style="margin-bottom:18px;">
        <label class="form-label" style="display:block; font-size:11px; color:#555; margin-bottom:8px; text-transform:uppercase; letter-spacing:0.5px;">
          ${createText("Betting closes * (your time)", "Приём ставок до * (ваше время)")}
        </label>
        <div style="display:flex; gap:8px; margin-bottom:6px;">
          <input type="date" id="inpDate" class="form-input" style="flex:1;" value="${defaultDate}" />
          <input type="time" id="inpTime" class="form-input" style="flex:0 0 132px;" value="12:00" />
        </div>
        <div class="deadline-display" id="deadlineDisplay">📅 ${defaultDate} 12:00</div>
        <div style="font-size:11px; color:#555; margin-top:6px;" id="deadlineUtcHint"></div>
        <div style="font-size:11px; color:#555; margin-top:3px;">
          ${createText("ℹ️ New stakes close at this time. Positions can be traded until the event deadline.", "ℹ️ Новые ставки закроются. Продавать позиции можно до дедлайна события.")}
        </div>
      </div>

      <!-- Момент, после которого результат уже можно объявить. -->
      <div style="margin-bottom:18px;">
        <label class="form-label" style="display:block; font-size:11px; color:#555; margin-bottom:8px; text-transform:uppercase; letter-spacing:0.5px;">
          ${createText("Event deadline * (your time)", "Срок события * (ваше время)")}
        </label>
        <div style="display:flex; gap:8px; margin-bottom:6px;">
          <input type="date" id="inpEventDate" class="form-input" style="flex:1;" value="${defaultEventDate}" />
          <input type="time" id="inpEventTime" class="form-input" style="flex:0 0 132px;" value="12:00" />
        </div>
        <div class="deadline-display" id="eventDeadlineDisplay">📅 ${defaultEventDate} 12:00</div>
        <div style="font-size:11px; color:#555; margin-top:6px;" id="eventDeadlineUtcHint"></div>
        <div style="font-size:11px; color:#555; margin-top:3px;">
          ${createText("ℹ️ Position trading closes at this time. The result can then be announced.", "ℹ️ Продажа позиций закроется. Можно объявить результат.")}
        </div>
      </div>

      <!-- Неизменяемые правила — сохраняются контрактом вместе с событием. -->
      <div style="margin-bottom:18px;">
        <label class="form-label" style="display:block; font-size:11px; color:#555; margin-bottom:8px; text-transform:uppercase; letter-spacing:0.5px;">
          ${createText("Resolution rule *", "Правило определения результата *")}
        </label>
        <textarea id="inpConditions" class="form-input" rows="4" maxlength="400" style="resize:vertical;"
          placeholder="Example: Outcome A wins if the official match report lists Team A as the winner. Otherwise, outcome B wins."></textarea>
        <div style="font-size:11px; color:#555; margin-top:6px; line-height:1.5;">
          ${createText("ℹ️ State how the winning outcome is determined. This cannot be changed after creation.", "ℹ️ Укажите правило определения исхода. Изменить нельзя.")}
        </div>
      </div>

      <!-- Источник -->
      <div style="margin-bottom:18px;">
        <label class="form-label" style="display:block; font-size:11px; color:#555; margin-bottom:8px; text-transform:uppercase; letter-spacing:0.5px;">
          ${createText("Result source *", "Источник результата *")}
        </label>
        <textarea id="inpSource1" class="form-input" rows="2" style="resize:vertical;"
          placeholder="Example: https://official-league.example/match-report"></textarea>
        <div style="font-size:11px; color:#555; margin-top:6px;">
          ${createText("ℹ️ Enter a complete http:// or https:// link. This cannot be changed after creation.", "ℹ️ Укажите полную ссылку с http:// или https://. Изменить нельзя.")}
        </div>
      </div>

      </section>
      <section id="creationStep3" class="creation-step" aria-labelledby="creationStepTitle" style="display:none;">
      <!-- Комиссия создателя (публичное событие) — фиксирована рангом рейтинга,
           создатель лишь решает, хочет ли он вообще её получать. -->
      <div id="feeRatingBlock" style="margin-bottom:20px;">
        <label class="form-label" style="display:block; font-size:11px; color:#555; margin-bottom:10px; text-transform:uppercase; letter-spacing:0.5px;">
          ${createText("Creator fee", "Комиссия создателя")}
        </label>
        <div style="display:flex; gap:10px;">
          <button class="event-type-btn" id="btnFeeNone">
            <div style="font-size:13px; font-weight:600; margin-bottom:2px;">${createText("No creator fee", "Без комиссии")}</div>
            <div class="type-hint">0%</div>
          </button>
          <button class="event-type-btn active" id="btnFeeRating">
            <div style="font-size:13px; font-weight:600; margin-bottom:2px;">${createText("Based on rating", "По рейтингу")}</div>
            <div class="type-hint" id="feeRatingHint">...</div>
          </button>
        </div>
        <div style="font-size:12px; color:#555; margin-top:6px;">
          + <span id="platformPercentDisplay">…</span>% ${createText("platform fee. Total deducted from the pool:", "платформы. Итого с пула:")} <span id="totalFeeDisplay" style="color:#e0e0e0;">...</span>
        </div>
        <div style="font-size:11px; color:#555; margin-top:3px;">${createText("ℹ️ The percentage depends on your creator rank.", "ℹ️ Размер зависит от вашего ранга.")}</div>
      </div>

      <!-- Комиссия создателя у частного пари отсутствует (всегда 0%), поэтому
           отдельного блока выбора комиссии для приватных пари больше нет
           (убран 22.07.2026, см. §7.8 плана). -->

      <div id="privateStakeBlock" style="display:none; margin-bottom:16px;">
        <label for="inpPrivateStake">${createText("Initial private stake", "Начальная ставка частного пари")}</label>
        <input id="inpPrivateStake" type="text" inputmode="decimal" placeholder="1.5" style="width:100%; box-sizing:border-box; margin-top:8px; padding:12px; background:#111; color:#eee; border:1px solid #333; border-radius:8px;">
        <div id="privateStakeHint" style="font-size:12px; color:#aaa; margin-top:8px;"></div>
        <div id="publicationDepositHint" style="font-size:12px; color:#aaa; margin-top:8px;"></div>
      </div>
      <!-- Залог (автоматически по рейтингу) -->
      <div id="creationCostCard" style="background:#111; border:1px solid #1e1e1e; border-radius:12px; padding:14px 16px; margin-bottom:20px;">
        <div style="font-size:12px; color:#555; margin-bottom:8px; text-transform:uppercase; letter-spacing:0.4px;">${createText("Creation cost", "Стоимость создания")}</div>
        <div id="creationCostCurrencies" class="create-cost-currencies"></div>
        <div style="display:flex; justify-content:space-between; font-size:14px; color:#aaa; margin-bottom:6px;">
          <span id="principalLabel">${createText("Creator collateral", "Залог создателя")}</span>
          <span style="color:#e0e0e0;" id="depositAmountDisplay">${createText("Checking conditions…", "Проверяем условия…")}</span>
        </div>
        <div style="display:flex; justify-content:space-between; font-size:14px; color:#aaa; margin-bottom:6px;">
          <span>${createText("Creation fee", "Сбор платформы")} <span style="font-size:11px; color:#555;">${createText("(non-refundable)", "(не возвращается)")}</span></span>
          <span style="color:#ff9800;" id="platformCreateFeeDisplay">...</span>
        </div>
        <div style="border-top:1px solid #2a2a2a; margin:8px 0;"></div>
        <div style="display:flex; justify-content:space-between; font-size:15px; font-weight:600; color:#e0e0e0;">
          <span>${createText("Total token payment", "Итого спишется")}</span>
          <span id="totalDebit" style="color:#00e676;">...</span>
        </div>
        <div style="font-size:11px; color:#555; margin-top:6px; line-height:1.5;" id="createFeeHint">
          ${createText("ℹ️ Collateral is returned if the event is resolved correctly. The creation fee is non-refundable.", "ℹ️ Залог возвращается при честном разрешении. Сбор платформы не возвращается.")}
        </div>
      </div>

      <button type="button" id="btnCreationQuoteRetry" class="btn-secondary" style="display:none;">${createText("Retry checking conditions", "Повторить проверку условий")}</button>
      </section>
      <!-- Ошибка -->
      <div id="errCreate" role="alert" style="display:none; color:#ff5252; font-size:13px; background:#1a0a0a;
           border:1px solid #ff5252; border-radius:10px; padding:10px 14px; margin-bottom:12px;"></div>

      <div class="creation-step-actions">
      <button type="button" id="btnCreationNext" class="btn-primary">${createText("Continue", "Продолжить")}</button>
      <button type="button" class="btn-primary" id="btnSubmit" style="display:none;width:100%; margin-bottom:8px;">
        ${creationReviewText(false)}
      </button>
      </div>

      <div id="creationResultNote" style="display:none;font-size:11px; color:#444; text-align:center; margin-bottom:24px; line-height:1.6;">
        ${createText("The event will be recorded on the blockchain.", "Событие будет записано в блокчейн.")}<br>
        <span id="creationResultHint">${createText("As the creator, you announce the result using the stated source.", "Вы как создатель объявляете результат по указанному источнику.")}</span>
      </div>

    <section id="pwdOverlay" class="creation-step creation-review" style="display:none;" aria-labelledby="creationStepTitle">
      <div id="createReviewPanel">
        <p class="create-hint">${createText("Check all details; they cannot be changed after creation.", "Проверьте все данные — после создания изменить их будет нельзя.")}</p>
        <div class="creation-edit-actions" aria-label="${createText("Edit details", "Изменить данные")}">
          <button type="button" data-create-edit="0">${createText("Format", "Формат")}</button>
          <button type="button" data-create-edit="1">${createText("Event", "Событие")}</button>
          <button type="button" data-create-edit="2">${createText("Conditions and deadlines", "Условия и сроки")}</button>
          <button type="button" data-create-edit="3">${createText("Finances", "Финансы")}</button>
        </div>
        <div id="pwdSummary" style="flex:0 0 auto; min-height:0; padding:0 20px;"></div>
        <form id="creationConfirmation" class="creation-confirmation" novalidate>
      <!-- Тогл подтверждения -->
      <label id="confirmToggleArea" style="display:flex; align-items:flex-start; gap:12px; margin-bottom:16px;
           padding:14px; background:#0d1a0d; border:1px solid #1a3a1a; border-radius:12px; cursor:pointer;">
        <input type="checkbox" id="confirmCheckIcon" style="width:20px; height:20px; flex-shrink:0; margin:1px 0 0; accent-color:#00e676;">
        <span style="font-size:13px; color:#aaa; line-height:1.5;">
          ${createText("I confirm that betting closes before decisive information becomes available, and the rule and source allow the result to be determined unambiguously.", "Подтверждаю, что приём ставок закрывается до появления решающей информации, а правило и источник позволяют однозначно определить результат")}
        </span>
      </label>

          <div class="password-field-wrap" style="display:none;" aria-hidden="true">

            <input type="password" id="pwdInput" class="form-input"
              data-wallet-password="true"
              data-password-biometric-confirm="#btnPwdConfirm"
              placeholder="${createText("Wallet password", "Пароль кошелька")}" autocomplete="current-password" />
            <button class="pwd-toggle" id="pwdToggle" tabindex="-1">👁</button>
          </div>
          <div id="pwdError" role="alert" style="display:none; color:#ff5252; font-size:13px; margin-bottom:10px;"></div>
          <button type="button" class="bet-confirm-btn" id="btnPwdConfirm" disabled>${createText("✓ Create event", "✓ Создать событие")}</button>
          <p id="creationPendingHint" class="create-hint" role="status" style="display:none;">${createText("Checking the result in the background. You can leave this screen.", "Проверяем результат в фоне. Можно покинуть этот экран.")}</p>
          <button type="button" id="btnPwdCancel"
            style="width:100%; margin-top:10px; background:none; border:none; color:#aaa;
                   font-size:14px; padding:10px; cursor:pointer;">${createText("Back", "Назад")}</button>
        </form>
      </div>
    </section>
    </div>
  `;
  return el;
}, async (el) => {
  mountMarketBanAccess(el,{creation:true});
  let alive=true,wizardReady=false,currentStep=0,quoteGeneration=0;
  let creationQuoteTimer=null;
  const creationChanged=()=>{if(alive&&currentStep<4)loadDepositAndFeeForSelected();};
  window.addEventListener('4all-market-changed',creationChanged);
  el.__cleanupCreationWizard=()=>{alive=false;quoteGeneration++;clearTimeout(creationQuoteTimer);window.removeEventListener('4all-market-changed',creationChanged);};
  el.querySelector("#btnBack")?.addEventListener("click", () => {
    if(!wizardReady || currentStep===0 || !canEdit())navigateTo("market-main");
    else showStep(currentStep-1);
  });

  const gate = await requireDeployedWallet();
  if(!alive || !el.isConnected)return;
  if (!gate.ok) {
    const content = el.querySelector(".create-event-content");
    if (content) {
      content.innerHTML = notDeployedScreenHtml(gate);
      attachWalletGateOpenHandler(content, navigateTo);
    }
    return;
  }

  // Категорию выбирает сам создатель: без выбора по умолчанию события не попадают не в тот раздел.
  let selectedCategory = "";
  let outcomeCounter   = 0;
  let isPrivate        = false;
  let opponentNick     = "";
  let creatorOutcome   = 0; // 1 или 2 — какой исход выбрал создатель (только частное пари)
  const NANO = 1_000_000_000n;
  // 31.07.2026, Шаг 5 мультитокена: валюта события — влияет на все суммы
  // ниже (залог/сбор/лимиты) и на то, каким токеном отправлять createEvent.
  //
  // 02.08.2026: для публичных событий пользователь может выбрать НЕСКОЛЬКО
  // токенов сразу — тогда одно и то же событие (название/условия/дедлайн)
  // создаётся отдельно в каждом выбранном токене (контракт не поддерживает
  // "одно событие — несколько валют").
  // Для частного пари остаётся ровно один токен — оппонент подтверждает
  // конкретную сумму в конкретной валюте, размножать приглашение на 3 валюты
  // не нужно и только запутает. selectedTokens — общее состояние; в приватном
  // режиме клики по кнопкам ведут себя как раньше (выбор ровно одного).
  let selectedTokens = new Set([1]); // 1=NACKL/2=SHELL/3=USDC — та же кодировка, что в контракте
  function primaryToken() {
    return [...selectedTokens][0];
  }
  const TOKEN_INFO = {
    1: { symbol: "NACKL", decimals: 9 },
    2: { symbol: "SHELL", decimals: 9 },
    3: { symbol: "USDC",  decimals: 6 },
  };
  function tokenLogo(symbol) {
    return `<img class="create-token-logo" src="/tokens/${symbol.toLowerCase()}.${symbol==='USDC'?'svg':'png'}" alt="">`;
  }
  const creationQuotes = new Map();
  let wantsFee = true;
  let minEventDurationSec = 10 * 60;
  let maxEventDurationSec = 365 * 24 * 3600;

  function totalNanoFor(token) {
    const quote = creationQuotes.get(token);
    if (!quote) throw new Error(createText("Creation conditions have not been verified yet.", "Условия создания ещё не проверены."));
    return creationPayment(quote, el.querySelector("#inpPrivateStake").value.trim()).depositNano;
  }
  function getCreateNacklTotalNano() { return totalNanoFor(primaryToken()); }

  function updateCreateCostDisplay() {
    const tokens = [...selectedTokens];
    const quote = creationQuotes.get(primaryToken());
    el.querySelector('#creationCostCurrencies').innerHTML=tokens.map(t=>`<span>${tokenLogo(TOKEN_INFO[t].symbol)}${TOKEN_INFO[t].symbol}</span>`).join('');
    el.querySelector("#privateStakeBlock").style.display = isPrivate ? "block" : "none";
    el.querySelector("#principalLabel").textContent = isPrivate ? createText("Initial stake", "Начальная ставка") : createText("Creator collateral", "Залог создателя");
    el.querySelector("#createFeeHint").textContent = isPrivate
      ? createText("The initial stake and private creation fee are paid now. The opponent accepts with an equal stake. Publication collateral is not paid now.", "Сейчас отправляется ставка и частный сбор создания. Оппонент принимает пари такой же ставкой. Залог за публикацию сейчас не оплачивается.")
      : createText("Collateral is returned if the event is resolved correctly. The creation fee is non-refundable.", "Залог возвращается при честном разрешении. Сбор создания не возвращается.");
    const join = fn => tokens.map(t => {
      const q = creationQuotes.get(t);
      if (!q) return createText("Conditions not verified", "Условия не проверены");
      try { return formatNano(fn(q), TOKEN_INFO[t].symbol); }
      catch { return isPrivate ? createText("Enter a stake", "Введите ставку") : createText("Conditions not verified", "Условия не проверены"); }
    }).join("\n");
    el.querySelector("#depositAmountDisplay").textContent = join(q => creationPayment(q, el.querySelector("#inpPrivateStake").value.trim()).principalNano);
    el.querySelector("#platformCreateFeeDisplay").textContent = join(q => q.creation_fee_nano);
    el.querySelector("#totalDebit").textContent = join(q => creationPayment(q, el.querySelector("#inpPrivateStake").value.trim()).depositNano);
    el.querySelector("#privateStakeHint").textContent = quote && isPrivate
      ? `${createText("Currency:", "Валюта:")} ${TOKEN_INFO[primaryToken()].symbol}. ${createText("Minimum:", "Минимум:")} ${formatNano(quote.min_bet_nano, TOKEN_INFO[primaryToken()].symbol)}. ${createText("Maximum:", "Максимум:")} ${quote.max_bet_nano === "0" ? createText("no maximum", "без ограничения") : formatNano(quote.max_bet_nano, TOKEN_INFO[primaryToken()].symbol)}.` : createText("Stake limits have not been verified yet.", "Лимиты ещё не проверены.");
    el.querySelector("#publicationDepositHint").textContent = quote && isPrivate
      ? createText(`If the bet is published later, each participant separately pays collateral of ${formatNano(quote.publication_half_nano, TOKEN_INFO[primaryToken()].symbol)}.`, `При последующей публикации каждая сторона отдельно внесёт залог ${formatNano(quote.publication_half_nano, TOKEN_INFO[primaryToken()].symbol)}.`) : "";
    updateFeeRatingDisplay();
  }

  function updateFeeRatingDisplay() {
    const quote = creationQuotes.get(primaryToken());
    el.querySelector("#feeRatingHint").textContent = quote ? createText(`${quote.creator_percent}% under current conditions`, `${quote.creator_percent}% по текущим условиям`) : createText("Conditions not verified", "Условия не проверены");
    el.querySelector("#platformPercentDisplay").textContent = quote ? String(quote.platform_percent) : "…";
    el.querySelector("#totalFeeDisplay").textContent = quote ? `${quote.platform_percent + quote.creator_percent}%` : "…";
  }

  function loadDepositAndFeeForSelected(debounce=true) {
    if(!alive||!el.isConnected)return;
    const generation=++quoteGeneration,privateMode=isPrivate,feeMode=!isPrivate&&wantsFee,tokens=[...selectedTokens];
    clearTimeout(creationQuoteTimer);creationQuotes.clear();updateCreateCostDisplay();el.querySelector('#btnCreationQuoteRetry').style.display='none';
    creationQuoteTimer=setTimeout(async()=>{
      try{
        const result=await invoke('get_web_creation',{tokens,privateMode,wantsFee:feeMode});
        if(!alive||!el.isConnected||generation!==quoteGeneration)return;
        if(!Array.isArray(result.quotes)||result.quotes.length!==tokens.length)throw Error('CREATION_QUOTE');
        const quotes=result.quotes.map((q,index)=>readCreationQuote(q,tokens[index],privateMode,feeMode));
        quotes.forEach(q=>creationQuotes.set(q.bet_token,q));minEventDurationSec=quotes[0].min_duration;maxEventDurationSec=quotes[0].max_duration;updateDeadlineLimits();
      }catch{if(!alive||!el.isConnected||generation!==quoteGeneration)return;el.querySelector('#btnCreationQuoteRetry').style.display='block';}
      if(alive&&el.isConnected&&generation===quoteGeneration)updateCreateCostDisplay();
    },debounce?150:0);
  }
  setTimeout(()=>loadDepositAndFeeForSelected(false),0);
  el.querySelector("#inpPrivateStake").addEventListener("input", updateCreateCostDisplay);

  // JS-переменные для даты/времени (WebView игнорирует value из HTML)
  const _defaultDate = localDay(new Date(Date.now() + 7 * 24 * 3600000));
  const _defaultEventDate = localDay(new Date(Date.now() + 8 * 24 * 3600000));
  let selectedDate = _defaultDate;
  let selectedTime = "12:00";
  let selectedEventDate = _defaultEventDate;
  let selectedEventTime = "12:00";
  el.querySelector("#inpDate").value = _defaultDate;
  el.querySelector("#inpTime").value = "12:00";
  el.querySelector("#inpEventDate").value = _defaultEventDate;
  el.querySelector("#inpEventTime").value = "12:00";

  // #btnBack уже подключён выше, до проверки гейта кошелька.

  // 31.07.2026, Шаг 5 мультитокена: раньше делили жёстко на 1e9 для любой
  // валюты — у USDC 6 знаков, а не 9, суммы отображались бы в 1000 раз меньше.
  function formatNano(value, symbol) {
    try {
      if (!["NACKL", "SHELL", "USDC"].includes(symbol)) throw new Error("Unknown currency");
      return `${formatTokenAmount(value, symbol === "USDC" ? 6 : 9)} ${symbol}`;
    } catch { return createText("Amount could not be verified", "Не удалось проверить сумму"); }
  }

  function getDraftFeePayload() {
    const title = el.querySelector("#inpTitle").value.trim() || createText("New event", "Новое событие");
    const outcomes = getOutcomes();
    const safeOutcomes = outcomes.length >= 2
      ? outcomes
      : ["Yes", "No"];
    const category = isPrivate ? "private" : selectedCategory;
    const sources = el.querySelector("#inpSource1").value.trim() || "https://example.com";
    const conditions = el.querySelector("#inpConditions").value.trim() || "Result is determined by the stated source.";
    const date = el.querySelector("#inpDate").value || selectedDate;
    const time = el.querySelector("#inpTime").value || selectedTime;
    const eventDate = el.querySelector("#inpEventDate").value || selectedEventDate;
    const eventTime = el.querySelector("#inpEventTime").value || selectedEventTime;
    const bettingDeadlineMs = new Date(`${date}T${time}:00`).getTime();
    const eventDeadlineMs = new Date(`${eventDate}T${eventTime}:00`).getTime();
    const bettingDeadlineSec = Number.isFinite(bettingDeadlineMs) && bettingDeadlineMs > Date.now()
      ? Math.floor(bettingDeadlineMs / 1000)
      : Math.floor(Date.now() / 1000) + 7 * 24 * 3600;
    const deadlineSec = Number.isFinite(eventDeadlineMs) && eventDeadlineMs > bettingDeadlineMs
      ? Math.floor(eventDeadlineMs / 1000)
      : bettingDeadlineSec + 24 * 3600;
    const depositNacklNano = getCreateNacklTotalNano();
    return { title, outcomes: safeOutcomes, category, sources, conditions, bettingDeadlineSec, deadlineSec, wantsFee, depositNacklNano };
  }

  // Технические расходы сети покрывает платформа; пользователю их не показываем
  // и не запрашиваем отдельные оценки при заполнении формы.
  function refreshCreateFee() {}
  function scheduleCreateFeeRefresh() {}

  // ── Валюта ставок (31.07.2026, Шаг 5 мультитокена; 02.08.2026 — мультивыбор
  // для публичных событий) ────────────────────────────────────────────────────
  const tokenButtons = {
    1: el.querySelector("#btnTokenNackl"),
    2: el.querySelector("#btnTokenShell"),
    3: el.querySelector("#btnTokenUsdc"),
  };
  const tokenHintEl = el.querySelector("#tokenSelectHint");
  function updateTokenButtonsUI() {
    el.querySelector("#creationResultHint").textContent = isPrivate
      ? createText("One participant proposes the result; the other confirms it or opens a dispute.",
          "Один участник предлагает результат; второй подтверждает его или открывает спор.")
      : createText("As the creator, you announce the result using the stated source.",
          "Вы как создатель объявляете результат по указанному источнику.");
    Object.entries(tokenButtons).forEach(([tokenStr, btn]) => {
      btn.classList.toggle("active", selectedTokens.has(Number(tokenStr)));
    });
    if (!creationOpening && !creationInFlight && !creationUnconfirmed && !creationFinished) {
      el.querySelector("#btnSubmit").textContent = creationReviewText(isPrivate);
    }
    if (tokenHintEl) {
      tokenHintEl.textContent = selectedTokens.size > 1
        ? createText(`ℹ️ ${selectedTokens.size} separate events will be created. Collateral and creation fees are paid for each event.`, `ℹ️ Будет создано ${selectedTokens.size} отдельных события. Залог и сбор — отдельно для каждого.`)
        : isPrivate ? createText("ℹ️ Both participants’ stakes and the private creation fee use this currency.", "ℹ️ Ставки обеих сторон и частный сбор будут в этой валюте.") : createText("ℹ️ Collateral, the creation fee and all stakes use this currency.", "ℹ️ Залог, сбор платформы и все ставки события будут в этой валюте.");
    }
  }
  Object.entries(tokenButtons).forEach(([tokenStr, btn]) => {
    btn.addEventListener("click", () => {
      const token = Number(tokenStr);
      if (isPrivate) {
        // Частное пари — ровно один токен (оппонент подтверждает конкретную
        // сумму в конкретной валюте, размножать приглашение на несколько
        // валют не нужно). Прежнее "радио"-поведение.
        if (selectedTokens.size === 1 && selectedTokens.has(token)) return;
        selectedTokens = new Set([token]);
      } else {
        // Публичное событие — переключаем токен, но не даём снять последний.
        if (selectedTokens.has(token)) {
          if (selectedTokens.size === 1) return;
          selectedTokens.delete(token);
        } else {
          selectedTokens.add(token);
        }
      }
      updateTokenButtonsUI();
      loadDepositAndFeeForSelected();
      scheduleCreateFeeRefresh();
    });
  });

  // ── Тип события ─────────────────────────────────────────────────────────────
  el.querySelector("#btnTypePublic").addEventListener("click", () => {
    isPrivate = false;
    const activeCategory = el.querySelector(".category-picker-chip.active")?.dataset.catid;
    selectedCategory = CATEGORIES.some(c => c.id === activeCategory) ? activeCategory : "";
    el.querySelector("#btnTypePublic").classList.add("active");
    el.querySelector("#btnTypePrivate").classList.remove("active");
    el.querySelector("#opponentBlock").style.display = "none";
    el.querySelector("#predictionBlock").style.display = "none";
    el.querySelector("#categoryBlock").style.display = "block";
    el.querySelector("#feeRatingBlock").style.display = "block";
    updateTokenButtonsUI();
    loadDepositAndFeeForSelected();
    scheduleCreateFeeRefresh();
  });
  el.querySelector("#btnTypePrivate").addEventListener("click", () => {
    isPrivate = true;
    el.querySelector("#btnTypePrivate").classList.add("active");
    el.querySelector("#btnTypePublic").classList.remove("active");
    el.querySelector("#opponentBlock").style.display = "block";
    el.querySelector("#predictionBlock").style.display = "block";
    el.querySelector("#categoryBlock").style.display = "none";
    // Частное пари: комиссии создателя нет вовсе (0%), поэтому блок выбора
    // комиссии не показываем. Решено 22.07.2026 — см. §7.8 плана.
    el.querySelector("#feeRatingBlock").style.display = "none";
    selectedCategory = "private";
    // Мультивыбор — только для публичных. При переходе в частное пари
    // схлопываем выбор до одного токена (первого из уже выбранных).
    if (selectedTokens.size > 1) {
      selectedTokens = new Set([primaryToken()]);
      updateTokenButtonsUI();
      updateCreateCostDisplay();
    }
    updateTokenButtonsUI();
    loadDepositAndFeeForSelected();
    scheduleCreateFeeRefresh();
  });
  el.querySelector("#inpOpponent").addEventListener("input", (e) => {
    opponentNick = e.target.value.trim();
  });

  // ── Комиссия по рейтингу (публичное событие) ──────────────────────────────────
  el.querySelector("#btnFeeNone").addEventListener("click", () => {
    wantsFee = false;
    el.querySelector("#btnFeeNone").classList.add("active");
    el.querySelector("#btnFeeRating").classList.remove("active");
    loadDepositAndFeeForSelected();
    scheduleCreateFeeRefresh();
  });
  el.querySelector("#btnFeeRating").addEventListener("click", () => {
    wantsFee = true;
    el.querySelector("#btnFeeRating").classList.add("active");
    el.querySelector("#btnFeeNone").classList.remove("active");
    loadDepositAndFeeForSelected();
    scheduleCreateFeeRefresh();
  });

  // ── Твой прогноз (только частное пари) ───────────────────────────────────
  function selectCreatorOutcome(idx) {
    creatorOutcome = idx;
    el.querySelector("#btnCreatorOutcome1").classList.toggle("active", idx === 1);
    el.querySelector("#btnCreatorOutcome2").classList.toggle("active", idx === 2);
    scheduleCreateFeeRefresh();
  }
  el.querySelector("#btnCreatorOutcome1").addEventListener("click", () => selectCreatorOutcome(1));
  el.querySelector("#btnCreatorOutcome2").addEventListener("click", () => selectCreatorOutcome(2));

  function updateCreatorOutcomeLabels() {
    const outcomes = getOutcomes();
    el.querySelector("#btnCreatorOutcome1").textContent = outcomes[0] ? createText(`Outcome 1: ${outcomes[0]}`, `Исход 1: ${outcomes[0]}`) : createText("Outcome 1", "Исход 1");
    el.querySelector("#btnCreatorOutcome2").textContent = outcomes[1] ? createText(`Outcome 2: ${outcomes[1]}`, `Исход 2: ${outcomes[1]}`) : createText("Outcome 2", "Исход 2");
  }

  // ── Счётчик символов ─────────────────────────────────────────────────────────
  el.querySelector("#inpTitle").addEventListener("input", (e) => {
    el.querySelector("#titleCount").textContent = `${e.target.value.length} / 300`;
    scheduleCreateFeeRefresh();
  });

  // ── Категория ────────────────────────────────────────────────────────────────
  el.querySelectorAll(".category-picker-chip").forEach(chip => {
    chip.addEventListener("click", () => {
      el.querySelectorAll(".category-picker-chip").forEach(c => c.classList.remove("active"));
      chip.classList.add("active");
      selectedCategory = chip.dataset.catid;
      scheduleCreateFeeRefresh();
    });
  });

  // ── Исходы (PM5: ровно 2, без добавления/удаления) ──────────────────────────
  function addOutcome(value = "") {
    outcomeCounter++;
    const num = el.querySelector("#outcomesList").children.length + 1;
    const row = document.createElement("div");
    row.className = "outcome-row";

    const numSpan = document.createElement("span");
    numSpan.style.cssText = "min-width:20px; font-size:13px; color:#555; text-align:right; flex-shrink:0;";
    numSpan.textContent = num;

    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = "form-input outcome-input";
    inp.placeholder = createText("Outcome...", "Вариант исхода...");
    inp.maxLength = 60;
    if (value) inp.value = value;
    inp.addEventListener("input", () => {
      scheduleCreateFeeRefresh();
      updateCreatorOutcomeLabels();
    });

    row.appendChild(numSpan);
    row.appendChild(inp);
    el.querySelector("#outcomesList").appendChild(row);
  }

  function getOutcomes() {
    return Array.from(el.querySelector("#outcomesList").querySelectorAll(".outcome-input"))
      .map(inp => inp.value.trim())
      .filter(v => v.length > 0);
  }

  // Ровно 2 исхода — PM5 других не принимает
  const defaultOutcomes = ["Yes", "No"];
  addOutcome(defaultOutcomes[0]);
  addOutcome(defaultOutcomes[1]);
  updateCreatorOutcomeLabels();

  // Native checkbox works with touch, keyboard and accessibility tools.
  let isConfirmed = false;
  el.querySelector("#confirmCheckIcon").addEventListener("change", (event) => {
    isConfirmed = event.target.checked;
    el.querySelector("#btnPwdConfirm").disabled=!isConfirmed||creationInFlight||creationUnconfirmed||creationFinished;
  });

  // ── Два независимых срока ─────────────────────────────────────────────────────
  el.querySelector("#inpDate").min = localDay(new Date());
  el.querySelector("#inpEventDate").min = localDay(new Date());

  // Верхняя граница календаря — из config key 29 (CFG_MAX_EVENT_DURATION).
  // До ответа сети используется дефолт контракта (365 дней), обновляется как
  // только придут реальные значения конфига (см. setTimeout выше).
  function updateDeadlineLimits() {
    const maxDate = new Date(Date.now() + maxEventDurationSec * 1000);
    el.querySelector("#inpDate").max = localDay(maxDate);
    el.querySelector("#inpEventDate").max = localDay(maxDate);
  }
  updateDeadlineLimits();

  function updateDeadlineDisplay() {
    const date = el.querySelector("#inpDate").value || selectedDate;
    const time = el.querySelector("#inpTime").value || selectedTime;
    if (el.querySelector("#inpDate").value)  selectedDate = el.querySelector("#inpDate").value;
    if (el.querySelector("#inpTime").value)  selectedTime = el.querySelector("#inpTime").value;
    const disp = el.querySelector("#deadlineDisplay");
    const hint = el.querySelector("#deadlineUtcHint");
    if (date && time) {
      disp.textContent = `📅 ${date} ${time}`;
      disp.classList.remove("empty");
      try {
        const utcDt   = new Date(`${date}T${time}:00`);
        const localStr = utcDt.toLocaleString(getLocale(), {
          day: "numeric", month: "long", year: "numeric",
          hour: "2-digit", minute: "2-digit"
        });
        hint.textContent = `= ${utcDt.toISOString().slice(0,16).replace("T"," ")} UTC`;
      } catch { hint.textContent = ""; }
    } else {
      disp.textContent = createText("Not selected", "Не выбрано");
      disp.classList.add("empty");
      hint.textContent = "";
    }
  }

  function updateEventDeadlineDisplay() {
    const date = el.querySelector("#inpEventDate").value || selectedEventDate;
    const time = el.querySelector("#inpEventTime").value || selectedEventTime;
    if (el.querySelector("#inpEventDate").value) selectedEventDate = el.querySelector("#inpEventDate").value;
    if (el.querySelector("#inpEventTime").value) selectedEventTime = el.querySelector("#inpEventTime").value;
    const disp = el.querySelector("#eventDeadlineDisplay");
    const hint = el.querySelector("#eventDeadlineUtcHint");
    if (date && time) {
      disp.textContent = `📅 ${date} ${time}`;
      disp.classList.remove("empty");
      try {
        const utcDt = new Date(`${date}T${time}:00`);
        const localStr = utcDt.toLocaleString(getLocale(), {
          day: "numeric", month: "long", year: "numeric",
          hour: "2-digit", minute: "2-digit"
        });
        hint.textContent = `= ${utcDt.toISOString().slice(0,16).replace("T"," ")} UTC`;
      } catch { hint.textContent = ""; }
    } else {
      disp.textContent = createText("Not selected", "Не выбрано");
      disp.classList.add("empty");
      hint.textContent = "";
    }
  }

  el.querySelector("#inpDate").addEventListener("change", updateDeadlineDisplay);
  el.querySelector("#inpTime").addEventListener("change", updateDeadlineDisplay);
  el.querySelector("#inpDate").addEventListener("change", scheduleCreateFeeRefresh);
  el.querySelector("#inpTime").addEventListener("change", scheduleCreateFeeRefresh);
  el.querySelector("#inpEventDate").addEventListener("change", updateEventDeadlineDisplay);
  el.querySelector("#inpEventTime").addEventListener("change", updateEventDeadlineDisplay);
  el.querySelector("#inpEventDate").addEventListener("change", scheduleCreateFeeRefresh);
  el.querySelector("#inpEventTime").addEventListener("change", scheduleCreateFeeRefresh);

  // (Ползунок комиссии частного пари убран — у частного пари комиссии нет.)
  el.querySelector("#inpSource1").addEventListener("input", scheduleCreateFeeRefresh);

  // Содержание новых событий — латиницей, независимо от языка интерфейса, чтобы
  // события были читаемы всем. Ограничены только буквы (core/latin-text.js):
  // знаки, символы, эмодзи и переносы строк разрешены во всех полях.
  function isLatinOnly(text) {
    return isLatinText(text);
  }

  // ── Ошибки ───────────────────────────────────────────────────────────────────
  function showError(msg) {
    const errEl = el.querySelector("#errCreate");
    errEl.textContent   = msg;
    errEl.style.display = "block";
    errEl.scrollIntoView({ behavior: "smooth", block: "nearest" });

  }

  // ── Валидация формы → возвращает данные или null ──────────────────────────────
  function validateForm(lastStep=3) {
    let validationStep=0;
    const validationError=message=>{showStep(validationStep);showError(message);};
    if (isPrivate && opponentNick.length < 2) {
      validationError(createText("Enter the opponent’s wallet name or address", "Введите wallet name оппонента"));
      el.querySelector("#inpOpponent").focus();
      return null;
    }
    if(lastStep===0)return {};
    validationStep=1;
    const title = el.querySelector("#inpTitle").value.trim();
    if (!title) {
      validationError(createText("Enter the event title", "Введите название события"));
      el.querySelector("#inpTitle").focus();
      return null;
    }
    if (!isPrivate && !CATEGORIES.some(c => c.id === selectedCategory)) {
      validationError(createText("Choose a category", "Выберите категорию"));
      return null;
    }
    if (title.length < 5) {
      validationError(createText("The title must contain at least 5 characters", "Название слишком короткое (минимум 5 символов)"));
      return null;
    }
    if (!isLatinOnly(title)) {
      validationError(createText("Only Latin letters in the title: other alphabets are not allowed. Numbers, punctuation, symbols and line breaks are fine", "Только латинские буквы — другие алфавиты нельзя. Цифры, знаки, символы и переносы строк можно"));
      el.querySelector("#inpTitle").focus();
      return null;
    }

    const outcomes = getOutcomes();
    if (outcomes.length < 2) {
      validationError(createText("Fill in both outcomes", "Нужно минимум 2 заполненных исхода"));
      return null;
    }
    if (outcomes.some((o) => !isLatinOnly(o))) {
      validationError(createText("Only Latin letters in the outcomes: other alphabets are not allowed. Numbers, punctuation, symbols and line breaks are fine", "Только латинские буквы в исходах — другие алфавиты нельзя. Цифры, знаки, символы и переносы строк можно"));
      return null;
    }

    if (isPrivate && creatorOutcome !== 1 && creatorOutcome !== 2) {
      validationError(createText("Choose the outcome you are staking on", "Выбери свой прогноз — на какой исход ты ставишь"));
      el.querySelector("#btnCreatorOutcome1").scrollIntoView({ behavior: "smooth", block: "center" });
      return null;
    }

    if(lastStep===1)return {};
    validationStep=2;
    const date = el.querySelector("#inpDate").value || selectedDate;
    const time = el.querySelector("#inpTime").value || selectedTime;
    if (!date || !time) {
      validationError(createText("Choose the betting deadline date and time", "Выберите дату и время закрытия ставок"));
      return null;
    }
    const bettingDeadlineMs = new Date(`${date}T${time}:00`).getTime();
    if (isNaN(bettingDeadlineMs) || bettingDeadlineMs <= Date.now()) {
      validationError(createText("The betting deadline must be in the future", "Время закрытия ставок должно быть в будущем"));
      return null;
    }

    const eventDate = el.querySelector("#inpEventDate").value || selectedEventDate;
    const eventTime = el.querySelector("#inpEventTime").value || selectedEventTime;
    if (!eventDate || !eventTime) {
      validationError(createText("Choose the event deadline date and time", "Выберите дату и время дедлайна события"));
      return null;
    }
    const deadlineMs = new Date(`${eventDate}T${eventTime}:00`).getTime();
    if (isNaN(deadlineMs) || deadlineMs <= bettingDeadlineMs) {
      validationError(createText("The event deadline must be after the betting deadline", "Дедлайн события должен быть позже дедлайна приёма ставок"));
      return null;
    }

    // Лимиты длительности из живого конфига контракта (key 28/29) — без этой
    // проверки форма пропускала дедлайн дальше допустимого, а контракт потом
    // тихо отклонял createEvent без ошибки (см. _rejectIncoming в PM5.sol).
    const secondsFromNow = Math.floor((deadlineMs - Date.now()) / 1000);
    if (secondsFromNow > maxEventDurationSec) {
      const maxDays = Math.floor(maxEventDurationSec / 86400);
      validationError(createText(`The event deadline is too far away — at most ${maxDays} days from now (contract limit)`, `Дедлайн события слишком далеко — максимум ${maxDays} дн. от текущего момента (ограничение контракта)`));
      return null;
    }
    if (secondsFromNow < minEventDurationSec) {
      const minMinutes = Math.ceil(minEventDurationSec / 60);
      validationError(createText(`The event deadline is too soon — at least ${minMinutes} minutes from now (contract limit)`, `Дедлайн события слишком близко — минимум ${minMinutes} мин. от текущего момента (ограничение контракта)`));
      return null;
    }

    const source1 = el.querySelector("#inpSource1").value.trim();
    if (!isResultSourceUrl(source1)) {
      validationError(createText("Enter a valid source link starting with http:// or https://", "Укажите корректную ссылку источника, начинающуюся с http:// или https://"));
      el.querySelector("#inpSource1").focus();
      return null;
    }
    if (!isLatinOnly(source1)) {
      validationError(createText("Only Latin letters in the source: other alphabets are not allowed. Numbers, punctuation, symbols and line breaks are fine", "Только латинские буквы в источнике — другие алфавиты нельзя. Цифры, знаки, символы и переносы строк можно"));
      el.querySelector("#inpSource1").focus();
      return null;
    }

    const conditions = el.querySelector("#inpConditions").value.trim();
    if (!conditions) {
      validationError(createText("Describe the resolution rule", "Опишите правило определения результата"));
      el.querySelector("#inpConditions").focus();
      return null;
    }
    if (!isLatinOnly(conditions)) {
      validationError(createText("Only Latin letters in the rule: other alphabets are not allowed. Numbers, punctuation, symbols and line breaks are fine", "Только латинские буквы в правиле — другие алфавиты нельзя. Цифры, знаки, символы и переносы строк можно"));
      el.querySelector("#inpConditions").focus();
      return null;
    }

    // Частное пари: комиссии создателя нет вовсе (0%, wantsFee=false). Решено
    // 22.07.2026 — создатели частного пари комиссию не получают (возможно,
    // добавим позже). Публичное событие: фиксированный % по рангу (wantsFee).
    return {
      title,
      outcomes,
      category: isPrivate ? "private" : selectedCategory,
      sources: source1,
      conditions,
      bettingDeadlineSec: Math.floor(bettingDeadlineMs / 1000),
      deadlineSec: Math.floor(deadlineMs / 1000),
      wantsFee: isPrivate ? false : wantsFee,
      date,
      time,
      eventDate,
      eventTime,
    };
  }

  // ── Итоговая проверка и прежняя защита создания ──────────────────────────────
  const pwdOverlay = el.querySelector("#pwdOverlay");
  let creationOpening = false;
  let creationInFlight = false;
  let creationUnconfirmed = false;
  let creationFinished = false;

  function updateCreationCheck() {
    updateWizardButtons();
    if (!creationUnconfirmed || !el.isConnected) return;
    el.querySelector("#pwdInput").value = "";
    pwdOverlay.style.display = "none";
    el.querySelector("#btnSubmit").disabled = true;
    navigateTo("market-main");
  }

  el.querySelector("#pwdToggle").addEventListener("click", () => {
    const inp  = el.querySelector("#pwdInput");
    inp.type   = inp.type === "password" ? "text" : "password";
  });

  el.querySelector("#btnPwdCancel").addEventListener("click", () => {
    if(!canEdit())navigateTo('market-main');else showStep(3);
  });

  // Сохраняем проверенный снимок между обзором и окончательным действием.
  let _formData = null;
  let _pendingTokens = null; // токены, которые ещё нужно создать (для повтора после частичного сбоя)

  function canEdit() {
    return !creationOpening&&!creationInFlight&&!creationUnconfirmed&&!creationFinished
      && (!_formData || _pendingTokens?.length===_formData.betTokens.length);
  }
  function updateWizardButtons() {
    if(!alive||!el.isConnected)return;
    const editing=canEdit();
    for(const field of el.querySelectorAll('.creation-step input,.creation-step textarea,.creation-step .event-type-btn,.creation-step .category-picker-chip'))field.disabled=creationOpening||creationInFlight||creationUnconfirmed||creationFinished;
    for(const button of el.querySelectorAll('[data-create-edit]'))button.disabled=!editing;
    el.querySelector('#btnCreationNext').disabled=!editing;
    el.querySelector('#creationPendingHint').style.display=creationInFlight?'block':'none';
    el.querySelector('#btnPwdCancel').textContent=editing?createText('Back','Назад'):createText('To market','В Маркет');
  }
  function showStep(step) {
    if(!alive||!el.isConnected)return;
    if(currentStep===4 && step<4){
      if(!canEdit())return;
      _formData=null;_pendingTokens=null;
      isConfirmed=false;el.querySelector('#confirmCheckIcon').checked=false;
      el.querySelector('#pwdInput').value='';
      el.querySelector('#pwdInput').dataset.passwordBiometricGeneration=String(Number(el.querySelector('#pwdInput').dataset.passwordBiometricGeneration||0)+1);
      el.querySelector('#btnSubmit').disabled=false;
      el.querySelector('#btnSubmit').textContent=creationReviewText(isPrivate);
      el.querySelector('#btnSubmit').style.opacity='1';
    }
    currentStep=step;
    for(let i=0;i<4;i++)el.querySelector('#creationStep'+i).style.display=i===step?'block':'none';
    pwdOverlay.style.display=step===4?'flex':'none';
    el.querySelector('#btnCreationNext').style.display=step<3?'block':'none';
    el.querySelector('#btnSubmit').style.display=step===3?'block':'none';
    el.querySelector('#creationResultNote').style.display=step===4?'block':'none';
    el.querySelector('#errCreate').style.display='none';
    const titles=[createText('Format','Формат'),createText('Event','Событие'),createText('Conditions and deadlines','Условия и сроки'),createText('Finances','Финансы'),createText('Review','Проверка')];
    el.querySelector('#creationStepTitle').textContent=titles[step];
    el.querySelector('#creationStepCounter').textContent=createText(`Step ${step+1} of 5`,`Шаг ${step+1} из 5`);
    el.querySelector('.create-event-content').scrollTop=0;
    el.querySelector('#creationStepTitle').focus({preventScroll:true});
    updateWizardButtons();
  }
  el.querySelector('#btnCreationNext').addEventListener('click',()=>{
    if(currentStep<3 && canEdit() && validateForm(currentStep))showStep(currentStep+1);
  });
  for(const button of el.querySelectorAll('[data-create-edit]'))button.addEventListener('click',()=>{if(canEdit())showStep(Number(button.dataset.createEdit));});
  el.querySelector('#btnCreationQuoteRetry').addEventListener('click',()=>{if(canEdit())void loadDepositAndFeeForSelected();});
  el.querySelector('#creationConfirmation').addEventListener('submit',event=>event.preventDefault());

  el.querySelector("#btnPwdConfirm").addEventListener("click", async () => {
    if (creationInFlight || creationUnconfirmed || creationFinished || !_formData) return;
    const pwd = el.querySelector("#pwdInput").value;
    const pwdErrEl = el.querySelector("#pwdError");
    pwdErrEl.style.display = "none";
    pwdErrEl.style.color   = ""; // сброс: могло остаться жёлтым/красным от прошлой попытки (частичный сбой)

    if (!pwd) {
      pwdErrEl.textContent   = createText("Enter wallet password", "Введите пароль кошелька");
      pwdErrEl.style.display = "block";
      return;
    }

    const confirmBtn = el.querySelector("#btnPwdConfirm");
    confirmBtn.textContent = createText("⏳ Sending to the blockchain...", "⏳ Отправка в блокчейн...");
    confirmBtn.disabled    = true;
    creationInFlight = true;
    updateWizardButtons();

    try {
      if (_formData.isPrivate) {
        await invoke("create_private_bet", {
          password:         pwd,
          title:            _formData.title,
          outcomes:         _formData.outcomes,
          sources:          _formData.sources,
          conditions:       _formData.conditions,
          bettingDeadline:  _formData.bettingDeadlineSec,
          deadline:         _formData.deadlineSec,
          wantsFee:         _formData.wantsFee,
          creatorOutcome:   _formData.creatorOutcome,
          opponentAddress:  _formData.opponentAddress,
          depositNacklNano: _formData.payments[0].depositNano,
          quote:            _formData.payments[0].quote,
          betToken:         _formData.betToken,
        });

        const btn = el.querySelector("#btnSubmit");
        btn.textContent      = createText("✅ Invitation created!", "✅ Приглашение создано!");
        btn.style.background = "#00e676";
        btn.style.color      = "#000";
        btn.style.opacity    = "1";
        btn.disabled         = true;
        creationFinished = true;
        confirmBtn.textContent=btn.textContent;
        confirmBtn.disabled=true;
        setTimeout(() => { if (el.isConnected) navigateTo("market-main"); }, 1500);
        return;
      }

      // Публичное — один вызов на все выбранные токены (1..3), кошелёк
      // расшифровывается один раз внутри create_market_events_multi. На
      // цепочке нет отката — если часть событий уже создалась, а часть
      // упала, это не общая ошибка вызова, а результат по каждому токену
      // отдельно (см. TokenCreateOutcome в market.rs).
      const tokensPayload = _pendingTokens.map(t => {
        const p = _formData.payments.find(p => p.betToken === t);
        return {betToken: p.betToken, depositNano: p.depositNano, quote: p.quote};
      });
      const results = await invoke("create_market_events_multi", {
        password:  pwd,
        title:     _formData.title,
        outcomes:  _formData.outcomes,
        category:  _formData.category,
        sources:   _formData.sources,
        conditions: _formData.conditions,
        bettingDeadline: _formData.bettingDeadlineSec,
        deadline:  _formData.deadlineSec,
        wantsFee:  _formData.wantsFee,
        tokens:    tokensPayload,
      });

      const succeeded = results.filter((r) => r.success);
      const failed    = results.filter((r) => !r.success);
      creationUnconfirmed = results.some((r) => r.pending === true);

      // Напоминание живёт на сервере и придёт даже при закрытом приложении.
      // Номер события подтверждает сам наблюдатель по публичному состоянию
      // блокчейна, поэтому неверная/устаревшая запись не даст push другому
      // кошельку.
      void Promise.all(succeeded
        .filter((r) => Number.isInteger(r.event_id))
        .map((r) => invoke("register_creator_event_reminder", {
          eventId: r.event_id,
          // Напоминание относится к объявлению результата, поэтому ждёт
          // именно окончания события, а не закрытия первичных ставок.
          deadline: _formData.deadlineSec,
        }).catch(() => {})));

      if (failed.length === 0) {
        const btn = el.querySelector("#btnSubmit");
        btn.textContent      = results.length > 1 ? createText(`✅ ${results.length} events created!`, `✅ Создано ${results.length} событий!`) : createText("✅ Event created!", "✅ Событие создано!");
        btn.style.background = "#00e676";
        btn.style.color      = "#000";
        btn.style.opacity    = "1";
        btn.disabled         = true;
        creationFinished = true;
        confirmBtn.textContent=btn.textContent;
        confirmBtn.disabled=true;
        setTimeout(() => { if (el.isConnected) navigateTo("market-main"); }, 1500);
        return;
      }

      // Частичный сбой оставляет пользователя на итоговом экране: показываем что именно создалось, а что нет,
      // чтобы пользователь не терял из виду уже опубликованные события.
      // Сужаем _pendingTokens до только неудавшихся — повторное нажатие
      // "Повторить" отправит только их, не пересоздавая уже опубликованные.
      _pendingTokens = failed.filter((r) => !r.pending).map((r) => r.bet_token);
      const lines = results.map((r) => {
        const symbol = TOKEN_INFO[r.bet_token].symbol;
        return r.success
          ? `✅ ${symbol}: ${createText("created", "создано")}`
          : `${r.pending ? "⏳" : "❌"} ${symbol}: ${createError(r.pending ? "[CREATE_PENDING]" : r.error)}`;
      });
      pwdErrEl.style.whiteSpace = "pre-wrap";
      pwdErrEl.textContent = (succeeded.length > 0
        ? createText(`Partially created (${succeeded.length} of ${results.length}):\n`,
          `Частично создано (${succeeded.length} из ${results.length}):\n`)
        : "") + lines.join("\n");
      pwdErrEl.style.color = succeeded.length > 0 ? "#ffc107" : "#ff5252";
      pwdErrEl.style.display = "block";
      confirmBtn.textContent = creationUnconfirmed ? createText("Result not confirmed yet", "Результат ещё не подтверждён") : createText("✓ Retry remaining currencies", "✓ Повторить оставшиеся");
      confirmBtn.disabled    = creationUnconfirmed;

    } catch(e) {
      pwdErrEl.style.color   = "#ff5252";
      creationUnconfirmed = typeof e === "string" && e.startsWith("[CREATE_PENDING]");
      pwdErrEl.textContent = createError(e);
      pwdErrEl.style.display = "block";
      confirmBtn.textContent = creationUnconfirmed ? createText("Result not confirmed yet", "Результат ещё не подтверждён") : creationConfirmText(_formData.isPrivate);
      confirmBtn.disabled    = creationUnconfirmed;
    } finally {
      creationInFlight = false;
      updateCreationCheck();
    }
  });

  // ── Основная кнопка отправки ──────────────────────────────────────────────────
  el.querySelector("#btnSubmit").addEventListener("click", async () => {
    if (currentStep!==3 || creationOpening || creationInFlight || creationUnconfirmed || creationFinished) return;
    el.querySelector("#errCreate").style.display  = "none";

    // Валидация
    const data = validateForm();
    if (!data) return;

    const btn = el.querySelector("#btnSubmit");

    // Capture the form before any asynchronous lookup; later edits cannot change the review.
    const snapshot = {...data, isPrivate, creatorOutcome, opponentNick,
      betTokens: Object.freeze([...selectedTokens]), stakeText: el.querySelector("#inpPrivateStake").value.trim()};
    const costTokens = snapshot.isPrivate ? [snapshot.betTokens[0]] : snapshot.betTokens;
    let opponentAddress = "", opponentLabel = "", payments, checkingStep=3;
    creationOpening = true;
    updateWizardButtons();
    btn.disabled = true;
    btn.textContent = createText("Checking conditions and balance…", "Проверяем условия и баланс…");
    try {
      const [preflight,recipient]=await Promise.all([
        invoke('get_web_creation_review',{tokens:costTokens,privateMode:snapshot.isPrivate,wantsFee:snapshot.wantsFee}),
        snapshot.isPrivate?resolveRecipient(snapshot.opponentNick):Promise.resolve(null),
      ]);
      if(!alive||!el.isConnected)return;
      if(!Array.isArray(preflight.quotes)||preflight.quotes.length!==costTokens.length)throw Error('CREATION_QUOTE');
      const quotes=preflight.quotes.map((q,index)=>readCreationQuote(q,costTokens[index],snapshot.isPrivate,snapshot.wantsFee)),balances=preflight.balances;
      minEventDurationSec=quotes[0].min_duration;maxEventDurationSec=quotes[0].max_duration;
      if(!validateForm())return;
      payments = quotes.map(q => creationPayment(q, snapshot.stakeText, balances?.token_balances_nano?.[q.bet_token], true));
      if (snapshot.isPrivate) {
        checkingStep=0;
        // Recipient was resolved in parallel with the independent cost/balance read.
        if(!recipient?.address)throw Error(createText('Opponent wallet could not be found','Кошелёк оппонента не найден'));
        opponentAddress = recipient.address;
        opponentLabel = recipient.label;
      }
    } catch (e) {
      if(!alive||!el.isConnected)return;
      showStep(checkingStep);
      showError(createError(e));
      if(checkingStep===0)el.querySelector('#inpOpponent').focus();
      btn.disabled = false;
      btn.textContent = creationReviewText(isPrivate);
      return;
    } finally {
      creationOpening=false;
      if(alive&&el.isConnected){btn.disabled=false;btn.textContent=creationReviewText(isPrivate);updateWizardButtons();}
    }
    if(!alive||!el.isConnected)return;
    _formData = Object.freeze({...snapshot, outcomes: Object.freeze([...snapshot.outcomes]),
      opponentAddress, opponentLabel, betToken: costTokens[0],
      payments: Object.freeze(payments), feePercent: payments[0].quote.creator_percent});
    _pendingTokens = [...costTokens];
    const reviewed = _formData;
    const platformPercent = payments[0].quote.platform_percent;
    const totalFee = reviewed.feePercent + platformPercent;
    const winners = String(100 - totalFee);
    const escape = value => String(value).replace(/[&<>"']/g, c => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[c]));
    const typeRow = reviewed.isPrivate
      ? `<div class="create-summary-row"><span class="label">${createText("Type", "Тип")}</span><span>${createText("🤝 Private bet", "🤝 Частное пари")}</span></div>
         <div class="create-summary-row"><span class="label">${createText("Opponent", "Оппонент")}</span><span>${escape(reviewed.opponentLabel)}</span></div>
         <div class="create-summary-row"><span class="label">${createText("Your prediction", "Твой прогноз")}</span><span>${escape(reviewed.outcomes[reviewed.creatorOutcome - 1])}</span></div>`
      : `<div class="create-summary-row"><span class="label">${createText("Type", "Тип")}</span><span>${createText("Public event", "Публичное событие")}</span></div>
         <div class="create-summary-row"><span class="label">${createText("Category", "Категория")}</span><span>${escape(CATEGORIES.find(c => c.id === reviewed.category) ? createText(...CATEGORIES.find(c => c.id === reviewed.category).label) : reviewed.category)}</span></div>`;
    const costRows = payments.map(p => {
      const symbol = TOKEN_INFO[p.betToken].symbol;
      const row = (label, value) => `<div class="create-summary-row"><span class="label">${label}</span><span>${formatNano(value, symbol)}</span></div>`;
      return `<p class="create-cost-currency">${tokenLogo(symbol)}${symbol}</p>` + row(reviewed.isPrivate ? createText("Initial stake", "Начальная ставка") : createText("Creator collateral", "Залог создателя"), p.principalNano)
        + row(reviewed.isPrivate ? createText("Private creation fee (non-refundable)", "Частный сбор создания (невозвратно)") : createText("Creation fee (non-refundable)", "Сбор создания (невозвратно)"), p.quote.creation_fee_nano)
        + row(createText(`Total paid now in ${symbol}`, `Итого сейчас по ${symbol}`), p.depositNano)
        + (reviewed.isPrivate ? row(createText("Future publication collateral per participant (not paid now)", "Будущий залог публикации с каждой стороны (сейчас не платится)"), p.quote.publication_half_nano) : "");
    }).join("");

    // Полный чек — отдельный пятый шаг. Общая авторизация запускается
    // только кнопкой создания; скрытое поле служит мостом прежнего обработчика.
    el.querySelector("#pwdSummary").innerHTML = `
      <div class="create-summary" style="display:block; margin:0;">
        <div style="font-size:12px; color:#555; margin-bottom:10px; text-transform:uppercase;">${createText("Event summary:", "Итог события:")}</div>
        <div class="create-summary-row"><span class="label">${createText("Title", "Название")}</span><span style="color:#e0e0e0; font-size:13px;">${escape(reviewed.title)}</span></div>
        ${typeRow}
        ${reviewed.betTokens.length>1?`<p class="create-hint">${createText(`${reviewed.betTokens.length} separate events will be created, one per selected currency.`, `Будет создано ${reviewed.betTokens.length} отдельных события — по одному на выбранную валюту.`)}</p>`:''}
        <div class="create-summary-row"><span class="label">${createText("Outcomes", "Исходов")}</span><span style="color:#e0e0e0;">${reviewed.outcomes.length} (${escape(reviewed.outcomes.join(", "))})</span></div>
        <div class="create-summary-row"><span class="label">${createText("Betting until", "Приём ставок до")}</span><span style="color:#e0e0e0;">${reviewed.date} ${reviewed.time} ${createText("(your time)","(ваше время)")}</span></div>
        <div class="create-summary-row"><span class="label">${createText("Event deadline", "Дедлайн события")}</span><span style="color:#e0e0e0;">${reviewed.eventDate} ${reviewed.eventTime} ${createText("(your time)","(ваше время)")}</span></div>
        <div class="create-summary-row"><span class="label">${createText("Source", "Источник")}</span><span style="color:#4fc3f7; word-break:break-all; font-size:11px;">${escape(reviewed.sources)}</span></div>
        <div class="create-summary-row"><span class="label">${createText("Resolution rule", "Правило результата")}</span><span style="word-break:break-word;">${escape(reviewed.conditions)}</span></div>
        <div class="create-summary-row"><span class="label">${createText("Pool fees", "Комиссии")}</span><span style="color:#e0e0e0;">${createText("platform", "платформа")} ${platformPercent}% + ${createText("creator", "создатель")} ${reviewed.feePercent}% = ${totalFee}%</span></div>
        <div class="create-summary-row"><span class="label">${createText("Winners", "Победителям")}</span><span style="color:#00e676;">${winners}% ${createText("of the pool", "пула")}</span></div>
        <div style="border-top:1px solid #2a2a2a; margin:10px 0 8px;"></div>
        ${costRows}
      </div>
    `;

    // Дизейблим кнопку и открываем экран подтверждения
    btn.textContent  = createText("⏳ Awaiting confirmation...", "⏳ Ожидание подтверждения...");
    btn.disabled     = true;
    btn.style.opacity = "0.7";

    el.querySelector("#btnPwdConfirm").textContent = creationConfirmText(reviewed.isPrivate);
    el.querySelector("#btnPwdConfirm").disabled = !isConfirmed;
    el.querySelector("#pwdInput").value = "";
    el.querySelector("#pwdError").style.display = "none";
    el.querySelector("#pwdInput").dataset.passwordBiometricGeneration=String(Number(el.querySelector("#pwdInput").dataset.passwordBiometricGeneration||0)+1);
    el.querySelector("#pwdInput").type = "password";

    showStep(4);

  });

  wizardReady=true;
  showStep(0);
  updateDeadlineDisplay();
  updateEventDeadlineDisplay();
  updateCreateCostDisplay();
  refreshCreateFee();
});

export function initMarketCreateScreen() {}
