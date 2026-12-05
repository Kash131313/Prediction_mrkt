// settings.js — Экран настроек приложения
// Вкладка "Настройки" в нижней навигации

import { navHtml, NAV_ROUTES } from '../../../ui-kit.js';
import { invoke } from "../utils/tauri-mock.js";
import { registerScreen, navigateTo } from "../utils/router.js";
import { t, getCurrentLangInfo, getLang } from "../utils/i18n.js";
import { isAuthenticated, getSessionGeneration } from "../utils/session.js";
import { getCurrentWalletAddress } from "../utils/wallet-identity.js";
import { readAutoLockMinutes, autoLockLabel } from "../../../core/auto-lock.js";
import { createWalletActionAuth } from "../utils/wallet-action-auth.js";
import { installWalletCodeUpdate } from "../utils/wallet-code-update.js";
import { productHelp } from "../utils/product-help.js";


import { getUnreadNotificationCount, subscribeNotificationCount } from "../utils/notifications.js";

export function initSettingsScreen() {
  registerScreen(
    "settings",
    () => `
      <div class="settings-container">
        <div class="settings-header">
          <button class="back-btn" id="btnBackMain" style="visibility:hidden">
            <span class="back-arrow">‹</span> ${t("navBack")}
          </button>
          <h1 class="settings-title">${t("settingsTitle")}</h1>
          <button class="header-ai-btn" id="btnSettingsAssistant" type="button" title="Помощник #4ALL"
            style="margin-left:auto;">✦</button>
          <!-- Скрытая зона входа в админку (7 тапов) — раньше занимала весь
               верхний правый угол абсолютным позиционированием (84×64px),
               теперь стоит обычным элементом сразу ПОСЛЕ видимой кнопки
               помощника ✦ (30.07.2026), чтобы клики по ✦ не попадали в неё. -->
          <button id="adminHotspot" type="button" aria-label="hidden-admin-trigger"
            style="width:44px; height:44px; flex-shrink:0; opacity:0;
                   background:transparent; border:none; padding:0; margin:0; cursor:default;">
          </button>
        </div>

        <div class="settings-body">
          <p id="settingsStatus" role="status" aria-live="polite"></p>
          <button id="settingsRetry" class="btn-secondary" type="button" hidden>${getLang() === 'ru' ? 'Повторить загрузку' : 'Retry loading'}</button>

          <!-- Безопасность -->
          <div class="settings-section">
            <div class="settings-section-label">${t("settingsSecurity")}</div>

            <div class="settings-group">
              <button class="settings-row" id="btnChangePin">
                <div class="settings-row-left">
                  <span class="settings-row-icon">🔑</span>
                  <span class="settings-row-text">${t("settingsChangePin")}</span>
                </div>
                <span class="settings-row-arrow">›</span>
              </button>


              <button class="settings-row" id="btnAutoLock" type="button">
                <div class="settings-row-left">
                  <span class="settings-row-icon" aria-hidden="true">⏱</span>
                  <span class="settings-row-text">${getLang() === 'en' ? 'Auto-lock' : 'Автоблокировка'}</span>
                </div>
                <span class="settings-row-value" style="margin-left:auto;color:var(--ui-text-secondary)">${autoLockLabel(readAutoLockMinutes(getCurrentWalletAddress()), getLang() === 'en')}</span>
                <span class="settings-row-arrow" aria-hidden="true">›</span>
              </button>

            </div>
          </div>

          <!-- Кошелёк: обновление кода на месте (PN.upgradeCode). Скрыто по
               умолчанию — появляется только если версия кода в блокчейне
               отличается от той, что вшита в эту сборку приложения (см.
               check_wallet_code_update в lib.rs). Адрес/баланс/токены при
               обновлении не меняются. -->
          <div class="settings-section" id="walletUpdateSection" style="display:none;">
            <div class="settings-section-label">Кошелёк</div>
            <div class="settings-group">
              <button class="settings-row" id="btnWalletCodeUpdate">
                <div class="settings-row-left">
                  <span class="settings-row-icon">🔄</span>
                  <span class="settings-row-text">Доступно обновление кошелька</span>
                </div>
                <span class="settings-row-arrow">›</span>
              </button>
            </div>
            <div class="bio-setup-hint">Кошелёк получит новые возможности контракта. Адрес, баланс и токены не меняются.</div>
          </div>

          <div class="settings-section">
            <div class="settings-section-label">${t("settingsLanguage")}</div>
            <div class="settings-group">
              <button class="settings-row" id="btnLanguage" type="button">
                <div class="settings-row-left">
                  <span class="settings-row-icon" aria-hidden="true">🌐</span>
                  <span class="settings-row-text" lang="${getCurrentLangInfo().code}">${getCurrentLangInfo().name}</span>
                </div>
                <span class="settings-row-arrow" aria-hidden="true">›</span>
              </button>
            </div>
          </div>

            <div class="settings-section">
              <div class="settings-section-label">Уведомления</div>
              <div class="settings-group">
                <button class="settings-row" id="btnNotificationSettings">
                  <div class="settings-row-left">
                    <span class="settings-row-icon">⚙️</span>
                    <span class="settings-row-text">Настройки уведомлений</span>
                  </div>
                  <span class="settings-row-arrow">›</span>
                </button>
                <button class="settings-row" id="btnNotificationCenter">
                  <div class="settings-row-left">
                    <span class="settings-row-icon">🔔</span>
                    <span class="settings-row-text">Центр уведомлений</span>
                  </div>
                  <span class="settings-row-value" id="settingsNotifBadge" style="color:#00e676; font-size:13px;">${getUnreadNotificationCount()}</span>
                </button>
              </div>
            </div>

          <div class="settings-section">
            <div class="settings-section-label">${getLang()==='ru'?'Подключения':'Connections'}</div>
            <div class="settings-group">
              <button class="settings-row" id="btnSettingsAgents" type="button">
                <div class="settings-row-left">
                  <span class="settings-row-icon">🤖</span>
                  <span class="settings-row-text">${getLang()==='ru'?'ИИ-агенты / MCP':'AI agents / MCP'}</span>
                </div>
                <span class="settings-row-arrow">›</span>
              </button>
            </div>
          </div>

          <div class="settings-section">
            <div class="settings-section-label">${productHelp(getLang()).title}</div>
            <div class="settings-group">
              ${[['btnSettingsHelp', 'title'], ['btnSettingsPrivacy', 'privacyTitle'], ['btnSettingsTerms', 'terms'], ['btnSettingsAbout', 'about']].map(([id, key]) => `<button type="button" class="settings-row" id="${id}"><span class="settings-row-text">${productHelp(getLang())[key]}</span><span class="settings-row-arrow">›</span></button>`).join('')}
            </div>
          </div>

        </div>

        <!-- Версия приложения -->
        <div style="text-align:center; padding:24px 16px 40px; color:#888;
                    font-size:13px; user-select:none;" id="appVersion">
          —
        </div>
        ${navHtml(getLang() === 'ru' ? 'ru' : 'en', 'settings')}
      </div>

      <!-- Update progress belongs to the durable wallet request. -->
      <div id="walletUpdateOverlay" style="display:none; position:fixed; inset:0;
           background:rgba(0,0,0,0.94); z-index:500; align-items:center;
           justify-content:center; padding:24px;">
        <div style="background:#1a1a1a; border-radius:16px; padding:24px;
                    width:100%; max-width:380px; border:1px solid #2a2a2a;">
          <div style="font-size:15px; font-weight:700; color:#e0e0e0; margin-bottom:6px;">
            🔄 Обновление кошелька
          </div>
          <div style="font-size:12px; color:#888; margin-bottom:16px; line-height:1.5;">
            ${getLang() === 'ru' ? 'Обновление меняет программу кошелька на том же адресе. Не удаляйте приложение. После отправки дождитесь проверки результата.' : 'An update changes the wallet program at the same address. Do not remove the app. After submitting, wait for the result to be verified.'}
          </div>
          <p id="walletUpdateAddress" dir="ltr" style="overflow-wrap:anywhere;font-size:12px;"></p>
          <div id="walletUpdateError" style="display:none; color:#ff5252; font-size:12px;
               margin-bottom:12px; line-height:1.4;"></div>
          <div style="display:flex; gap:8px;" id="walletUpdateBtns">
            <button id="btnWalletUpdateCancel" class="btn-secondary" style="flex:1;">Отмена</button>
            <button id="btnWalletUpdateConfirm" class="btn-primary" style="flex:2;">
              ✓ Обновить
            </button>
          </div>
        </div>
      </div>
    `,
	    async (root, params = {}) => {
      let stopNotifBadge = null, alive = true, adminSequenceTimer = null;
      let bioBusy = false, passwordBioBusy = false, adminBusy = false, adminEpoch = 0;
      let walletCodeController = null, walletCodeAuth = null;
      const timers = new Set(), generation = getSessionGeneration(), wallet = getCurrentWalletAddress();
      const current = () => alive && root.isConnected && document.visibilityState !== 'hidden'
        && isAuthenticated() && generation === getSessionGeneration() && wallet === getCurrentWalletAddress();
      const message = (ru, en) => getLang() === 'ru' ? ru : en;
      const status = root.querySelector('#settingsStatus');
      const report = (ru, en) => { if (current()) status.textContent = message(ru, en); };
      const delay = (callback, ms) => {
        const id = setTimeout(() => { timers.delete(id); if (current()) callback(); }, ms);
        timers.add(id);
      };
      const release = () => {
        alive = false;
        walletCodeController?.dispose();
        walletCodeAuth?.cleanup();
        for (const id of timers) clearTimeout(id);
        timers.clear();
        if (adminSequenceTimer) clearTimeout(adminSequenceTimer);
        if (stopNotifBadge) { stopNotifBadge(); stopNotifBadge = null; }
        root.querySelectorAll('input').forEach(input => { input.value = ''; input.type = 'password'; });
        document.removeEventListener('visibilitychange', hidden);
        window.removeEventListener('app-access-locked', release);
        window.removeEventListener('wallet-identity-changed', release);
      };
      const hidden = () => { if (!isAuthenticated()) release(); };
      document.addEventListener('visibilitychange', hidden);
      window.addEventListener('app-access-locked', release);
      window.addEventListener('wallet-identity-changed', release);
      root.__cleanupSettings = release;
      root.addEventListener('click', event => { if (!current()) { event.preventDefault(); event.stopImmediatePropagation(); } }, true);
      root.querySelector('#settingsRetry').onclick = () => { if (current()) navigateTo('settings'); };
      root.querySelector('#btnChangePin').onclick = () => navigateTo('wallet-password-change');
      // Экран работает во встроенной рамке (app.html): окно «ИИ-агенты / MCP» открывает основная страница (wallet-ui.js, там сервис агентов и сеанс кошелька).
      root.querySelector('#btnSettingsAgents').onclick = () => parent.postMessage({type: '4all-app-open-agents'}, location.origin);
      root.querySelector('#btnNotificationSettings').onclick = () => navigateTo('notification-settings');
      root.querySelector('#btnNotificationCenter').onclick = () => navigateTo('notifications-center');
      stopNotifBadge = subscribeNotificationCount(count => {
        if (!current()) return;
        const badge = root.querySelector('#settingsNotifBadge');
        if (badge) badge.textContent = count ? String(count) : '0';
      });

	      // Назад на главный экран
	      root.querySelector("#btnBackMain").addEventListener("click", () => {
	        navigateTo(params.fromWallet?"wallet-settings":"main");
      });


      // Помощник #4ALL
      root.querySelector("#btnSettingsAssistant").addEventListener("click", () => {
        navigateTo("ai-manager", { from: "settings" });
      });

      // Реальная версия установленной сборки (не заглушка)
      const versionEl = root.querySelector("#appVersion");
      invoke("get_app_version").then((version) => {
        if (current() && versionEl && version) versionEl.textContent = /^\d/.test(version) ? `v${version}` : version;
      }).catch(() => {});

      for (const button of root.querySelectorAll(".bottom-nav .nav-btn[data-tab]")) button.addEventListener("click", () => { if (button.dataset.tab !== "settings") navigateTo(NAV_ROUTES[button.dataset.tab]); });
      root.querySelector('#btnAutoLock').addEventListener('click', () => navigateTo('auto-lock'));
      root.querySelector("#btnLanguage").addEventListener("click", () => {
        navigateTo("language", { from: "settings" });
      });
      for (const [id, screen] of [['btnSettingsHelp', 'help'], ['btnSettingsPrivacy', 'data-privacy']]) {
        root.querySelector('#' + id).onclick = () => navigateTo(screen, {backTo: 'settings', backParams: {}});
      }
      root.querySelector('#btnSettingsTerms').onclick = () => navigateTo('rules', {readonly: true, backTo: 'settings'});
      root.querySelector('#btnSettingsAbout').onclick = () => navigateTo('about-platform', {from: 'settings'});

      walletCodeAuth=createWalletActionAuth({el:root,getLocale:getLang});
      walletCodeController = installWalletCodeUpdate({root,invoke,current,wallet,locale:getLang(),requestAuth:()=>walletCodeAuth.request(current),cancelAuth:()=>walletCodeAuth.cancel()});

      // ── Секретный вход для администратора ────────────────────────────────────
      // Целевая схема: 7 быстрых тапов по невидимой зоне в правом верхнем углу.
      // Ключ проверяется запросом в блокчейн — в приложении ничего не хранится.
      const adminHotspot = root.querySelector("#adminHotspot");
      let adminTapCount = 0;

      function resetAdminSequence() {
        if (adminSequenceTimer) {
          clearTimeout(adminSequenceTimer);
          adminSequenceTimer = null;
        }
        adminTapCount = 0;
      }

      function startAdminTapWindow() {
        if (adminSequenceTimer) clearTimeout(adminSequenceTimer);
        adminSequenceTimer = setTimeout(() => {
          resetAdminSequence();
        }, 2000);
      }

      async function openAdminEntry() {
        if(!current()||adminBusy)return;resetAdminSequence();navigateTo('web-admin');return;
      }

      adminHotspot.addEventListener("click", () => {
        adminTapCount += 1;
        if (adminTapCount >= 7) {
          openAdminEntry();
          return;
        }
        startAdminTapWindow();
      });



	    }
	  );
	}
