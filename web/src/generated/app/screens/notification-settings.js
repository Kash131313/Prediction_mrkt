import { cachedPreferences } from "../utils/notification-preferences.js";
import { getCurrentWalletAddress, setCurrentWalletAddress } from "../utils/wallet-identity.js";
import { isAuthenticated, getSessionGeneration } from "../utils/session.js";
import { invoke } from "../utils/tauri-mock.js";
import { getLocale } from "../utils/i18n.js";
import { registerScreen, navigateTo } from "../utils/router.js";
import { getNotificationPrefs, patchNotificationPreference, loadNotificationPreferences, getNotificationPreferenceStatus, restoreNotificationPreferences } from "../utils/notifications.js";
import { syncPushNotificationPreferences } from "../utils/push-notifications.js";

const GROUPS = [
  {
    title: "Маркет и кошелёк", titleEn: "Market and wallet",
    items: [
      { key: "myDispute", label: "Спор по моему событию", labelEn: "Dispute on my event", hint: "Когда моё событие перешло в спор", hintEn: "When my event enters a dispute" },
      { key: "eventResult", label: "Результат события", labelEn: "Event result", hint: "Объявили результат, завершили событие или вернули ставки", hintEn: "A result was announced, the event ended, or bets were refunded" },
      { key: "newEvent", label: "Новое событие", labelEn: "New event", hint: "Когда кто-то создаёт новое публичное событие", hintEn: "When a new public event is created" },
      { key: "newSecondaryListing", label: "Позицию выставили на продажу", labelEn: "New position listing", hint: "Когда кто-то выставляет позицию на продажу", hintEn: "When a position is offered for sale" },
      { key: "creatorDeadline", label: "Дедлайн моего события", labelEn: "My event deadline", hint: "Проверить событие и доступные действия после дедлайна", hintEn: "Check the event and available actions after its deadline" },
      { key: "privateBet", label: "Входящее частное пари", labelEn: "Private bet invitation", hint: "Вас пригласили в частное пари", hintEn: "New private bet invitation" },
      { key: "privateBetPublicRequest", label: "Хотят сделать пари публичным", labelEn: "Bet publication request", hint: "Соперник по частному пари предложил сделать его публичным", hintEn: "My opponent proposed publishing our private bet" },
      { key: "winnings", label: "Доступен выигрыш", labelEn: "Check winnings", hint: "Напомнить проверить доступные выплаты", hintEn: "Reminder to check available payments" },
      { key: "secondarySale", label: "Вашу позицию купили", labelEn: "Position sold", hint: "Когда покупатель приобрёл мою выставленную позицию", hintEn: "When my position sale is confirmed" },
      { key: "secondaryPurchase", label: "Покупка позиции", labelEn: "Position purchase", hint: "Когда моя покупка подтверждена контрактом", hintEn: "When the contract confirms my purchase" },
      { key: "incomingTransfer", label: "Поступление в кошелёк", labelEn: "Incoming transfer", hint: "Новый входящий перевод токенов", hintEn: "A confirmed incoming token transfer" },
    ],
  },
  {
    title: "Внутри приложения", titleEn: "Inside the app",
    items: [
      { key: "sound", label: "Звук", labelEn: "Sound", hint: "Короткий сигнал, когда приложение открыто", hintEn: "A short sound while the app is open" },
      { key: "vibration", label: "Вибрация", labelEn: "Vibration", hint: "Короткая вибрация, когда приложение открыто", hintEn: "A short vibration while the app is open" },
    ],
  },
  {
    title: "Приложение", titleEn: "Application",
    items: [
      { key: "appUpdate", label: "Доступно обновление", labelEn: "App update", hint: "Когда выходит новая версия приложения", hintEn: "When a new app version is available" },
    ],
  },
  {
    title: "Администратор", titleEn: "Administrator",
    items: [
      { key: "adminNewDispute", label: "Новый спор", labelEn: "New dispute", hint: "Только для администратора", hintEn: "Administrator only" },
      // Порог (в SHELL) задаётся отдельно, в админке → Конфиги — не здесь,
      // это осознанное решение пользователя (13.08.2026): порог должен жить
      // рядом с самим балансом, не в общих настройках уведомлений.
      { key: "dappConfigLowBalance", label: "Мало газа у приложения", labelEn: "App gas is running low", hint: "Только для администратора; порог задаётся в админке, раздел «Конфиги»", hintEn: "With a saved administrator key; threshold is in Configuration" },
    ],
  },
];

export function initNotificationSettingsScreen() {
  registerScreen(
    "notification-settings",
    () => {
      const prefs = getNotificationPrefs();
      const ru=String(getLocale()).startsWith("ru");
      return `
        <div class="market-page" style="background:#0d0d0d;">
          <div class="market-header">
            <button class="back-btn" id="btnNotifSettingsBack">
              <span class="back-arrow">←</span><span>${ru ? "Назад" : "Back"}</span>
            </button>
            <span class="market-title">⚙️ ${ru ? "Уведомления" : "Notifications"}</span>
            <div style="width:60px;"></div>
          </div>

          <div style="padding:16px 16px 24px;">
            <p id="notificationSettingsStatus" role="status" style="font-size:13px;color:#aaa;line-height:1.5;margin:0;"></p>
            <div id="notificationSettingsError" hidden style="margin-bottom:12px;">
              <p id="prefsStorageError" role="alert" style="font-size:13px;color:#ff9999;line-height:1.5;"></p>
              <button id="prefsRetry" type="button" class="btn-secondary">${ru ? "Повторить" : "Try again"}</button>
            </div>
            <button id="notificationPhoneSettings" type="button" class="btn-primary" style="width:100%;margin:12px 0 4px;padding:12px;">${ru ? "Настройки уведомлений телефона" : "Phone notification settings"}</button>
            <div id="notifSettingsList">
              ${GROUPS.filter(group => group.titleEn !== "Administrator" || globalThis.__4allAdminUnlocked?.() === true).map(group => `
                <div style="font-size:12px; color:#7f8b96; font-weight:700; margin:18px 2px 9px; text-transform:uppercase; letter-spacing:.04em;">${ru ? group.title : group.titleEn}</div>
                ${group.items.map(item => `
                <label data-pref-row="${item.key}"
                  style="display:flex; align-items:flex-start; justify-content:space-between; gap:12px;
                         background:#111; border:1px solid #1f1f1f; border-radius:12px; padding:12px; margin-bottom:10px; cursor:pointer;">
                  <div>
                    <div style="font-size:13px; color:#e0e0e0; font-weight:600; margin-bottom:4px;">${ru ? item.label : item.labelEn || item.label}</div>
                    <div style="font-size:11px; color:#666; line-height:1.45;">${ru ? item.hint : item.hintEn || item.hint}</div>
                  </div>
                  <input type="checkbox" data-pref="${item.key}" ${prefs[item.key] ? "checked" : ""}
                    style="margin-top:3px; width:18px; height:18px; accent-color:#00e676;" />
                </label>
                `).join("")}
              `).join("")}
            </div>
          </div>
        </div>
      `;
    },
    (root, params) => { const screen=installPushSettings(root, params); return screen.cleanup; }
  );
}
export function installPushSettings(root, params = {}) {
  const ru = String(getLocale()).startsWith('ru');
  const node = id => root.querySelector('#' + id);
  const inputs = [...root.querySelectorAll('[data-pref]')];
  const generation = getSessionGeneration();
  let alive = true, wallet = getCurrentWalletAddress(), revision = 0, loading = false, loadFailed = false;
  const saving = new Map();
  const visible = () => alive && root.isConnected !== false && !document.hidden
    && isAuthenticated() && generation === getSessionGeneration();
  const current = () => visible() && !!wallet && wallet === getCurrentWalletAddress();
  function renderPreferences() {
    const ready = current() && !loading && !loadFailed && getNotificationPreferenceStatus().ready;
    // Render the actual saved choices, including message choices awaiting sync.
    // Delivery stays muted until the device reads remote message preferences.
    const prefs = cachedPreferences() || getNotificationPrefs();
    inputs.forEach(input => {
      const pending = saving.get(input.dataset.pref);
      input.disabled = !ready || !!pending;
      input.checked = pending ? pending.value : prefs[input.dataset.pref] === true;
    });
  }
  function status(text = '') { node('notificationSettingsStatus').textContent = text; }
  function error(text = '') {
    node('prefsStorageError').textContent = text;
    node('notificationSettingsError').hidden = !text;
  }
  // Phone delivery is independent of local settings. A token, network request
  // or message preference sync must never hold the checkbox form open or disabled.
  function syncInBackground() {
    if (!current()) return;
    void Promise.allSettled([syncPushNotificationPreferences()]);
  }
  async function load() {
    if (!visible() || loading) return;
    const ticket = ++revision, previousWallet = getCurrentWalletAddress();
    loading = true; error(); status(ru ? 'Загрузка настроек…' : 'Loading settings…'); renderPreferences();
    try {
      const info = await invoke('get_local_wallet_info');
      if (!visible() || ticket !== revision) return;
      if (!info?.address) throw Error('WALLET_REQUIRED');
      // Establish identity before starting wallet-scoped preference requests.
      // Never let a delayed read switch a newly selected wallet back.
      const selected = getCurrentWalletAddress();
      if (selected !== previousWallet && selected !== info.address) return;
      wallet = info.address;
      setCurrentWalletAddress(wallet);
      try { await loadNotificationPreferences(); }
      catch (e) {
        // Recovery preserves the damaged original and uses a validated backup.
        // Never replace unreadable choices with default notifications silently.
        if (String(e?.message || e) !== 'NOTIFICATION_PREFS_STORAGE' || !current() || ticket !== revision) throw e;
        await restoreNotificationPreferences();
      }
      if (!current() || ticket !== revision) return;
      loadFailed = false;
      status();
    } catch (e) {
      if (!visible() || ticket !== revision) return;
      loadFailed = true;
      status();
      error(ru ? 'Не удалось загрузить настройки. Повторите попытку.' : 'Could not load settings. Please try again.');
    } finally {
      loading = false;
      if (alive) renderPreferences();
    }
  }
  const backTo = ['settings', 'notifications-center', 'messenger-main'].includes(params.from) ? params.from : 'settings';
  node('btnNotifSettingsBack').addEventListener('click', () => navigateTo(backTo));
  node('prefsRetry').addEventListener('click', () => void load());
  node('notificationPhoneSettings').addEventListener('click', async () => {
    if (!current()) return;
    const ticket = revision;
    try { await invoke('plugin:PushNotificationPlugin|open_notification_settings', {}); }
    catch {
      if (current() && ticket === revision) error(ru ? 'Не удалось открыть настройки телефона.' : 'Could not open phone settings.');
    }
  });
  inputs.forEach(input => input.addEventListener('change', async () => {
    const key = input.dataset.pref;
    if (!current() || loading || loadFailed || !getNotificationPreferenceStatus().ready || saving.has(key)) { renderPreferences(); return; }
    const pending = {value: input.checked}, ticket = revision;
    saving.set(key, pending);
    error(); status(ru ? 'Сохранение…' : 'Saving…'); renderPreferences();
    try {
      await patchNotificationPreference(key, pending.value);
      if (!current() || ticket !== revision) return;
      status(ru ? 'Сохранено на этом устройстве.' : 'Saved on this device.');
      syncInBackground();
    } catch {
      if (current() && ticket === revision) {
        status();
        error(ru ? 'Не удалось сохранить. Повторите выбор.' : 'Could not save. Please select again.');
      }
    } finally {
      if (saving.get(key) === pending) saving.delete(key);
      if (current() && ticket === revision) { renderPreferences(); if (saving.size) status(ru ? 'Сохранение…' : 'Saving…'); }
    }
  }));
  const onPreferences = () => renderPreferences();
  const onWallet = () => { if (wallet !== getCurrentWalletAddress()) { revision++; saving.clear(); status(); } renderPreferences(); };
  const onVisibility = () => { if (document.hidden) { revision++; saving.clear(); } renderPreferences(); };
  window.addEventListener('acki-notifications-changed', onPreferences);
  window.addEventListener('wallet-identity-changed', onWallet);
  document.addEventListener('visibilitychange', onVisibility);
  renderPreferences();
  const ready = load();
  return {ready, cleanup() {
    alive = false; revision++; saving.clear();
    window.removeEventListener('acki-notifications-changed', onPreferences);
    window.removeEventListener('wallet-identity-changed', onWallet);
    document.removeEventListener('visibilitychange', onVisibility);
  }};
}
