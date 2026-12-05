// ai-manager.js — единственный ИИ-помощник приложения ("Помощник #4ALL"),
// работает через media-server (модель OpenAI, раньше Ollama Cloud). Прежний Gemini-помощник
// через Firebase удалён 30.07.2026, этот файл сохранил старое имя ("Manager"
// внутри кода/id) просто чтобы не переименовывать всё подряд без необходимости.
//
// Conversation is kept only while this screen and app session remain open.
// The provider receives a bounded recent context, never wallet state.

import { registerScreen, navigateTo } from "../utils/router.js";
import { invoke } from "../utils/tauri-mock.js";
import { getLang } from "../utils/i18n.js";
import { isAuthenticated, getSessionGeneration } from "../utils/session.js";
import { getCurrentWalletAddress } from "../utils/wallet-identity.js";
import { aiHistoryContext } from "../utils/ai-context.js";

const QUICK_QUESTIONS = {
  ru: [
    "Как создать событие?",
    "Как сделать ставку?",
    "Как работает вторичный рынок?",
    "Как проверить историю переводов?",
  ],
  en: [
    "How do I create an event?",
    "How do I place a bet?",
    "How does the secondary market work?",
    "How do I check transfer history?",
  ],
};

function copy(lang) {
  return lang === "en"
    ? {
        title: "#4ALL Assistant",
        introTitle: "How can I help?",
        intro: "Ask about markets, wallet, exchange, messaging or notifications.",
        placeholder: "Ask a question…",
        send: "Send",
        loading: "Thinking…",
        reset: "New dialog",
        styleShort: "⚡ Short",
        styleDetailed: "📖 Detailed",
        empty: "Enter a question first.",
        tooLong: "Please shorten the question to 1,200 characters.",
        sensitive: "For your security, do not send PINs, passwords, seed phrases, or private keys here.",
        knowledgeUnavailable: "The verified help information is temporarily unavailable. Please try again later.",
        rateLimited: "The AI provider limit is temporarily exhausted. Please try again later.",
        providerAuth: "The AI assistant is temporarily misconfigured. Please try again later.",
        invalidContext: "The conversation could not be sent. Start a new dialog and try again.",
        failed: "The assistant is temporarily unavailable. Check your connection and try again.",
      }
    : {
        title: "Помощник #4ALL",
        introTitle: "Чем помочь?",
        intro: "Спросите о маркете, кошельке, обмене или уведомлениях.",
        placeholder: "Введите вопрос…",
        send: "Отправить",
        loading: "Думаю…",
        reset: "Новый диалог",
        styleShort: "⚡ Коротко",
        styleDetailed: "📖 Подробно",
        empty: "Сначала введите вопрос.",
        tooLong: "Сократите вопрос до 1 200 символов.",
        sensitive: "Для безопасности не отправляйте сюда PIN, пароль, seed-фразу или приватный ключ.",
        knowledgeUnavailable: "Проверенная справочная информация временно недоступна. Повторите попытку позже.",
        rateLimited: "Лимит AI-провайдера временно исчерпан. Повторите попытку позже.",
        providerAuth: "Помощник временно не настроен. Повторите попытку позже.",
        invalidContext: "Не удалось передать диалог. Начните новый диалог и попробуйте снова.",
        failed: "Помощник временно недоступен. Проверьте интернет и повторите попытку.",
      };
}

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function errorText(error, strings) {
  const value = String(error?.message || error || "");
  if (value.includes("EMPTY_QUESTION")) return strings.empty;
  if (value.includes("QUESTION_TOO_LONG")) return strings.tooLong;
  if (value.includes("SENSITIVE_DATA_BLOCKED")) return strings.sensitive;
  if (value.includes("KNOWLEDGE_BASE_UNAVAILABLE")) return strings.knowledgeUnavailable;
  if (value.includes("AI_PROVIDER_RATE_LIMITED") || value.includes("AI_RATE_LIMITED") || value.includes("слишком много вопросов")) return strings.rateLimited;
  if (value.includes("AI_PROVIDER_AUTH") || value.includes("AI_NOT_CONFIGURED")) return strings.providerAuth;
  if (value.includes("AI_HISTORY_INVALID")) return strings.invalidContext;
  return strings.failed;
}

export function initAiManagerScreen() {
  registerScreen(
    "ai-manager",
    (params) => {
      const lang = getLang() === "en" ? "en" : "ru";
      const strings = copy(lang);
      const quickQuestions = QUICK_QUESTIONS[lang];
      return `
        <section class="ai-manager-page">
          <header class="ai-manager-header">
            <button class="back-btn" id="btnAiManagerBack" type="button">‹ ${lang === "en" ? "Back" : "Назад"}</button>
            <h1 class="ai-manager-title">✦ ${strings.title}</h1>
            <button class="ai-manager-reset-btn" id="btnAiManagerReset" type="button" title="${strings.reset}">🔄 ${strings.reset}</button>
          </header>
          <main class="ai-manager-body" id="aiManagerBody">
            <section class="ai-manager-intro" id="aiManagerIntro">
              <h2>${strings.introTitle}</h2>
              <p>${strings.intro}</p>
            </section>
            <div class="ai-manager-quick" id="aiManagerQuick">
              ${quickQuestions.map((question) => `<button type="button" data-ai-question="${escapeHtml(question)}">${escapeHtml(question)}</button>`).join("")}
            </div>
            <div class="ai-manager-thread" id="aiManagerThread" aria-live="polite"></div>
          </main>
          <div class="ai-manager-style" id="aiManagerStyle" role="group" aria-label="${lang === "en" ? "Answer format" : "Формат ответа"}">
            <button type="button" data-ai-style="short">${strings.styleShort}</button>
            <button type="button" data-ai-style="detailed">${strings.styleDetailed}</button>
          </div>
          <form class="ai-manager-compose" id="aiManagerForm">
            <textarea id="aiManagerInput" maxlength="1200" placeholder="${strings.placeholder}" aria-label="${strings.placeholder}"></textarea>
            <button class="ai-manager-send" id="btnAiManagerSend" type="submit" aria-label="${strings.send}">➤</button>
          </form>
        </section>
      `;
    },
    (root, params) => {
      const lang = getLang() === "en" ? "en" : "ru";
      const strings = copy(lang);
      const input = root.querySelector("#aiManagerInput");
      const form = root.querySelector("#aiManagerForm");
      const send = root.querySelector("#btnAiManagerSend");
      const resetBtn = root.querySelector("#btnAiManagerReset");
      const intro = root.querySelector("#aiManagerIntro");
      const quickWrap = root.querySelector("#aiManagerQuick");
      const thread = root.querySelector("#aiManagerThread");
      const quick = root.querySelectorAll("[data-ai-question]");

      // Память текущего диалога: только подтверждённые пары вопрос/ответ.
      // Вопрос, на который не пришёл ответ (ошибка сети и т.п.), в контекст
      // следующего запроса не попадает — история остаётся "чистой".
      let history = [];
      let pendingError = null;
      let thinking = false;
      let alive = true;
      const generation = getSessionGeneration();
      const wallet = getCurrentWalletAddress();
      const current = () => alive && root.isConnected && isAuthenticated()
        && generation === getSessionGeneration() && wallet === getCurrentWalletAddress();

      // Формат ответа: "short" (коротко) / "detailed" (подробно, по умолчанию).
      // Выбор запоминается между визитами на экран (localStorage).
      let answerStyle = "detailed";
      try { if (localStorage.getItem("ai_manager_style") === "short") answerStyle = "short"; } catch {}
      const styleButtons = root.querySelectorAll("[data-ai-style]");

      function renderStyleButtons() {
        styleButtons.forEach((button) => {
          button.classList.toggle("active", button.dataset.aiStyle === answerStyle);
          button.setAttribute("aria-pressed", String(button.dataset.aiStyle === answerStyle));
        });
      }

      styleButtons.forEach((button) => {
        button.addEventListener("click", () => {
          if (!current()) return;
          answerStyle = button.dataset.aiStyle === "short" ? "short" : "detailed";
          try { localStorage.setItem("ai_manager_style", answerStyle); } catch {}
          renderStyleButtons();
        });
      });
      renderStyleButtons();

      root.querySelector("#btnAiManagerBack").addEventListener("click", () => {
        navigateTo(params?.from || "main", params?.from === 'help' ? (params.helpReturn || {}) : {});
      });

      function renderThread() {
        if (!current()) return;
        const hasTurns = history.length > 0;
        intro.classList.toggle("hidden", hasTurns);
        quickWrap.classList.toggle("hidden", hasTurns);

        const bubbles = history.map((turn) => `
          <div class="ai-manager-msg ai-manager-msg--${turn.role === "user" ? "user" : "assistant"}">${escapeHtml(turn.content)}</div>
        `).join("");
        const thinkingBubble = thinking
          ? `<div class="ai-manager-msg ai-manager-msg--assistant ai-manager-msg--thinking">${escapeHtml(strings.loading)}</div>`
          : "";
        const errorBubble = pendingError
          ? `<div class="ai-manager-msg ai-manager-msg--error">${escapeHtml(pendingError)}</div>`
          : "";

        thread.innerHTML = bubbles + thinkingBubble + errorBubble;
        thread.scrollIntoView({ behavior: "smooth", block: "end" });
      }

      function resetDialog() {
        if (!current() || thinking) return;
        history = [];
        pendingError = null;
        thinking = false;
        renderThread();
      }

      resetBtn.addEventListener("click", resetDialog);

      async function ask(question) {
        if (!current() || thinking) return;
        const normalized = String(question || "").trim();
        if (!normalized) {
          pendingError = strings.empty;
          renderThread();
          return;
        }
        if (normalized.length > 1200) {
          pendingError = strings.tooLong;
          renderThread();
          return;
        }

        pendingError = null;
        send.disabled = true;
        resetBtn.disabled = true;
        quick.forEach((button) => { button.disabled = true; });
        input.value = "";

        history.push({ role: "user", content: normalized });
        thinking = true;
        renderThread();

        try {
          // Передаём только уже подтверждённые предыдущие ходы диалога —
          // текущий вопрос сервер добавит сам последним.
          const priorHistory = aiHistoryContext(history.slice(0, -1));
          const response = await invoke("ai_manager_ask", { question: normalized, history: priorHistory, style: answerStyle });
          if (!current()) return;
          const answer = String(response?.answer || "").trim();
          if (!answer) throw new Error("EMPTY_AI_RESPONSE");
          history.push({ role: "assistant", content: answer });
          // Keep a bounded view; the provider receives a smaller recent context.
          history = history.slice(-40);
        } catch (error) {
          if (!current()) return;
          history.pop(); // вопрос без ответа не запоминаем
          pendingError = errorText(error, strings);
          if (!String(error?.message || error).includes("SENSITIVE_DATA_BLOCKED") && !input.value) {
            input.value = normalized;
          }
        } finally {
          if (!current()) return;
          thinking = false;
          renderThread();
          send.disabled = false;
          resetBtn.disabled = false;
          quick.forEach((button) => { button.disabled = false; });
        }
      }

      form.addEventListener("submit", (event) => {
        event.preventDefault();
        ask(input.value);
      });

      quick.forEach((button) => {
        button.addEventListener("click", () => {
          const question = button.dataset.aiQuestion || button.textContent;
          ask(question);
        });
      });

      renderThread();
      function cleanup() {
        if (!alive) return;
        alive = false;
        history = [];
        pendingError = null;
        thinking = false;
        input.value = "";
        thread.replaceChildren();
        send.disabled = true;
        resetBtn.disabled = true;
        quick.forEach(button => { button.disabled = true; });
        window.removeEventListener("app-access-locked", cleanup);
        window.removeEventListener("wallet-identity-changed", cleanup);
      }
      window.addEventListener("app-access-locked", cleanup);
      window.addEventListener("wallet-identity-changed", cleanup);
      return cleanup;
    },
  );
}
