// wallet-gate.js — единая точка проверки «кошелёк зарегистрирован в блокчейне».
//
// До 31.07.2026 эта проверка была продублирована вручную в 5 разных экранах
// (exchange-main.js, messenger-*.js) с небольшими расхождениями, а в Маркете
// и в Переводе кошелька — забыта полностью: пользователь с незарегистрированным
// кошельком мог дойти до кнопки "Отправить" и потратить время/газ на заведомо
// обречённую операцию, не получив внятного объяснения. Разбор — New_datafiles.md.
//
// Использование в экране:
//   import { requireDeployedWallet, notDeployedScreenHtml } from "../utils/wallet-gate.js";
//   const gate = await requireDeployedWallet();
//   if (!gate.ok) {
//     container.innerHTML = notDeployedScreenHtml(gate);
//     return; // не навешивать обработчики действий дальше
//   }
//   const walletInfo = gate.walletInfo;

import { invoke } from "./tauri-mock.js";
import { getLang } from "./i18n.js";

const walletGateCopy = {
  no_wallet: {
    title: ["Create a wallet first", "Сначала создайте кошелёк"],
    hint: ["This section uses money. Open Wallet and create or restore your wallet first.",
      "Этот раздел использует деньги — сначала откройте «Кошелёк» и создайте или восстановите его."],
    alert: ["Create a wallet in the Wallet section first.", "Сначала создайте кошелёк в разделе «Кошелёк»."],
  },
  network_error: {
    title: ["Unable to verify the wallet", "Не удалось проверить кошелёк"],
    hint: ["Unable to connect to the network to check wallet registration. Check your connection and try again.",
      "Нет связи с сетью, чтобы убедиться, что кошелёк зарегистрирован. Проверьте соединение и попробуйте снова."],
    alert: ["Unable to verify the wallet. Check your network connection and try again.",
      "Не удалось проверить кошелёк — проверьте соединение с сетью и попробуйте снова."],
  },
  not_deployed: {
    title: ["Activate your wallet first", "Сначала активируйте кошелёк"],
    hint: ["Activate the wallet to place bets and create events. Activation is free — the app pays for it. Open Wallet and tap Activate.",
      "Чтобы делать ставки и создавать события, активируйте кошелёк. Это бесплатно — активацию оплачивает приложение. Откройте «Кошелёк» и нажмите «Активировать»."],
    alert: ["Activate your wallet first: open Wallet and tap Activate. It is free.",
      "Сначала активируйте кошелёк: откройте «Кошелёк» и нажмите «Активировать». Это бесплатно."],
  },
  identity_error: {
    title: ["Wallet ownership could not be verified", "Владелец кошелька не подтверждён"],
    hint: ["The account does not match your saved wallet. Payments are blocked. Keep your recovery phrase and check the original wallet name; do not create a replacement address or send funds here.",
      "Данные в сети не совпадают с вашим сохранённым кошельком. Платежи заблокированы. Сохраните фразу и проверьте прежнее имя кошелька; не создавайте замену и не пополняйте этот адрес."],
    alert: ["The account does not match your saved wallet. Payments are blocked. Check the original wallet name.",
      "Данные в сети не совпадают с вашим кошельком. Платежи заблокированы. Проверьте прежнее имя кошелька."],
  },
};
function walletGateText(reason, locale = getLang()) {
  const copy = Object.hasOwn(walletGateCopy, reason) ? walletGateCopy[reason] : walletGateCopy.not_deployed;
  return Object.fromEntries(Object.entries(copy).map(([key, pair]) => [key, pair[locale === "ru" ? 1 : 0]]));
}

/**
 * Проверить, готов ли кошелёк к действиям с деньгами.
 * Возвращает { ok: true, walletInfo } либо { ok: false, reason, walletInfo }.
 * reason: "no_wallet" | "not_deployed" | "network_error" (fail-closed — в
 * отличие от бана, здесь при сетевой ошибке лучше лишний раз показать
 * предупреждение, чем дать потратить деньги на несуществующий кошелёк).
 */
export async function requireDeployedWallet() {
  let walletInfo = null;
  try {
    walletInfo = await invoke("get_wallet_info");
  } catch {
    return { ok: false, reason: "network_error", walletInfo: null };
  }
  if (!walletInfo) {
    return { ok: false, reason: "no_wallet", walletInfo: null };
  }
  if (walletInfo.activation_error) {
    return { ok:false, reason:walletInfo.activation_error === 'WALLET_ACTIVATION_IDENTITY' ? 'identity_error' : 'network_error', walletInfo };
  }
  if (!walletInfo.deployed) {
    return { ok: false, reason: "not_deployed", walletInfo };
  }
  return { ok: true, walletInfo };
}

function esc(s = "") {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

/**
 * Полноэкранная заглушка при попытке зайти в раздел без готового кошелька.
 * opts.locale — язык явного предпросмотра; по умолчанию выбранный язык приложения.
 * Обработчик кнопки подключается через attachWalletGateOpenHandler.
 */
export function notDeployedScreenHtml(gate, opts = {}) {
  const locale = opts.locale ?? getLang();
  const { title, hint } = walletGateText(gate.reason, locale);
  const openWallet = locale === "ru" ? "Открыть кошелёк" : "Open Wallet";
  return `
    <div class="wallet-gate-screen" style="display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; padding:48px 24px; min-height:60vh;">
      <div style="font-size:48px; margin-bottom:12px;">⚠️</div>
      <p style="font-size:17px; font-weight:700; color:#ffb300;">${esc(title)}</p>
      <p style="font-size:13px; color:#999; margin-top:8px; line-height:1.5;">${esc(hint)}</p>
      <button id="btnWalletGateOpen" style="margin-top:20px; background:#00e676; border:none; border-radius:12px; color:#041a0b; font-weight:700; padding:12px 20px; cursor:pointer;">💼 ${esc(openWallet)}</button>
    </div>`;
}

/** Навесить обработчик на кнопку из notDeployedScreenHtml — вызвать сразу после innerHTML. */
export function attachWalletGateOpenHandler(container, navigateTo) {
  container.querySelector("#btnWalletGateOpen")?.addEventListener("click", () => navigateTo("wallet-dashboard"));
}

/**
 * Точечная проверка перед ОДНИМ конкретным денежным действием (ставка,
 * покупка листинга и т.п.) на экране, который в остальном доступен для
 * просмотра без кошелька (market-event.js, market-main.js). В отличие от
 * requireDeployedWallet()+notDeployedScreenHtml(), НЕ подменяет весь экран —
 * только предупреждает и отменяет конкретное действие.
 * Возвращает true, если можно продолжать.
 */
export async function ensureWalletDeployedOrAlert() {
  const gate = await requireDeployedWallet();
  if (gate.ok) return true;
  alert(walletGateText(gate.reason).alert);
  return false;
}
