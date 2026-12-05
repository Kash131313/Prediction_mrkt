// auto-lock.js — выбор времени автоблокировки кошелька (11.11.2026). Оформление как у выбора языка.
// Выбор сохраняется сразу; главная страница сайта подхватывает новое время без перезагрузки.
import { registerScreen, navigateTo } from "../utils/router.js";
import { t, getLang } from "../utils/i18n.js";
import { getCurrentWalletAddress } from "../utils/wallet-identity.js";
import { AUTO_LOCK_OPTIONS, readAutoLockMinutes, writeAutoLockMinutes, autoLockLabel } from "../../../core/auto-lock.js";

const text = (ru, en) => getLang() === "en" ? en : ru;

export function initAutoLockScreen() {
  registerScreen(
    "auto-lock",
    () => {
      const current = readAutoLockMinutes(getCurrentWalletAddress()), en = getLang() === "en";
      return `
      <div class="lang-screen">
        <div class="screen-nav">
          <button class="back-btn" id="btnBack" type="button">
            <span class="back-arrow" aria-hidden="true">‹</span> ${t("navBack")}
          </button>
        </div>
        <div class="lang-screen-header">
          <h1 class="lang-screen-title">${text("Автоблокировка", "Auto-lock")}</h1>
        </div>
        <div class="lang-list">
          <p class="lang-list-hint">${text("Если столько времени ничего не нажимать, кошелёк снова попросит пароль.", "After this time without taps the wallet asks for the password again.")}</p>
          <div class="lang-list-card" role="group" aria-label="${text("Автоблокировка", "Auto-lock")}">
            ${AUTO_LOCK_OPTIONS.map(m => `
              <button class="lang-list-item ${m === current ? "lang-selected" : ""}" type="button" data-minutes="${m}" aria-pressed="${m === current}">
                <span class="lang-list-name">${autoLockLabel(m, en)}</span>
                <span class="lang-list-code" aria-hidden="true">${m === current ? "✓" : ""}</span>
              </button>`).join("")}
          </div>
          <p class="lang-list-hint">${text("«Никогда» — кошелёк заблокируется только при закрытии или перезагрузке вкладки. Переводы, ставки и обмен всё равно каждый раз просят пароль.", "“Never” — the wallet locks only when you close or reload the tab. Transfers, bets and exchange still ask for the password every time.")}</p>
          <p class="lang-list-hint" id="autoLockStatus" role="status" aria-live="polite"></p>
        </div>
      </div>`;
    },
    (root) => {
      root.querySelector("#btnBack").addEventListener("click", () => navigateTo("settings"));
      const status = root.querySelector("#autoLockStatus");
      for (const button of root.querySelectorAll(".lang-list-item")) {
        button.addEventListener("click", () => {
          try { writeAutoLockMinutes(getCurrentWalletAddress(), button.dataset.minutes); navigateTo("settings"); }
          catch { status.textContent = text("Не удалось сохранить. Попробуйте ещё раз.", "Could not save. Try again."); }
        });
      }
    }
  );
}
