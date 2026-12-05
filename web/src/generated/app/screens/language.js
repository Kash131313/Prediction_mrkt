// language.js — выбор полностью поддерживаемого языка интерфейса.
import { invoke } from "../utils/tauri-mock.js";
import { registerScreen, navigateTo } from "../utils/router.js";
import { getLang, setLang, t, INTERFACE_LANGUAGES } from "../utils/i18n.js";

export function initLanguageScreen() {
  registerScreen(
    "language",
    () => `
      <div class="lang-screen">
        <div class="screen-nav">
          <button class="back-btn" id="btnBack" type="button">
            <span class="back-arrow" aria-hidden="true">‹</span> ${t("navBack")}
          </button>
        </div>
        <div class="lang-screen-header">
          <div class="lang-signal-mark" aria-hidden="true">
            <svg viewBox="0 0 48 48" focusable="false">
              <path d="M8 25h10l4-11 7 22 5-11h6" />
            </svg>
          </div>
          <h1 class="lang-screen-title">${t("langTitle")}</h1>
        </div>
        <div class="lang-list">
          <div class="lang-list-card" role="group" aria-label="${t("settingsLanguage")}">
            ${INTERFACE_LANGUAGES.map((lang) => `
              <button class="lang-list-item ${lang.code === getLang() ? "lang-selected" : ""}"
                type="button" data-lang="${lang.code}"
                aria-pressed="${lang.code === getLang()}">
                <span class="lang-list-name" lang="${lang.code}" dir="auto">${lang.name}</span>
                <span class="lang-list-code" aria-hidden="true">${lang.code.toUpperCase()}</span>
              </button>
            `).join("")}
          </div>
          <p class="lang-list-hint">${t("langHint")}</p>
          <p class="lang-list-hint" id="langStatus" role="status" aria-live="polite"></p>
        </div>
      </div>
    `,
    (root, params) => {
      const destination = params?.from === "settings" ? "settings" : "welcome";
      const view = root.querySelector(".lang-screen");
      const back = root.querySelector("#btnBack");
      const status = root.querySelector("#langStatus");
      const buttons = Array.from(root.querySelectorAll(".lang-list-item"));
      let saving = false, alive = true, epoch = 0;
      const active = version => alive && root.isConnected && version === epoch && document.visibilityState !== "hidden";
      const hide = () => { epoch++; status.textContent = ""; };
      document.addEventListener("visibilitychange", hide);
      back.addEventListener("click", () => { if (!saving && active(epoch)) navigateTo(destination); });
      buttons.forEach((button) => {
        button.addEventListener("click", async () => {
          if (saving || !active(epoch)) return;
          const version = epoch;
          saving = true;
          back.disabled = true;
          buttons.forEach((item) => { item.disabled = true; });
          status.textContent = t("langSaving");
          try {
            await invoke("set_language", { lang: button.dataset.lang });
            if (!active(version)) return;
            setLang(button.dataset.lang);
            if (root.querySelector(".lang-screen") === view) navigateTo(destination);
          } catch (_) {
            // Keep the previously saved selection and allow an explicit retry.
            if (active(version)) status.textContent = t("langSaveError");
          } finally {
            saving = false;
            back.disabled = false;
            buttons.forEach((item) => { item.disabled = false; });
          }
        });
      });
      return () => { alive = false; epoch++; document.removeEventListener("visibilitychange", hide); };
    }
  );
}
