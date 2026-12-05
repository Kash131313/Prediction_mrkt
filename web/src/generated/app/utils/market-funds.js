import { invoke } from "./tauri-mock.js";
import { getLang } from "./i18n.js";
import { tokenSymbol, tokenDecimals } from "./market-data.js";
import { parseTokenUnits, formatTokenAmount } from "./token-amount.js";

// Compare only exact units. An unreadable balance never becomes a guessed zero.
export async function readMarketPaymentBalance(token, amount) {
  const text = (en, ru) => getLang() === "ru" ? ru : en;
  if (![1, 2, 3].includes(token)) throw text("Unknown payment currency.", "Валюта оплаты неизвестна.");
  let required;
  try { required = parseTokenUnits(amount); }
  catch (_) { throw text("Cannot verify the payment amount.", "Не удалось проверить сумму оплаты."); }
  // Editing/removing a listing (or a free listing) transfers no stake tokens.
  // The backend still checks the independent native reserve before signing.
  if (required === 0n) return Object.freeze({token, required: amount, available: null});
  let available;
  try {
    const info = await invoke("get_wallet_info");
    if (typeof info?.address !== "string" || !info.address) throw new Error("Unknown wallet");
    const balances = await invoke("get_wallet_balances", {address: info.address});
    available = balances?.token_balances_nano?.[token];
    parseTokenUnits(available);
  } catch (_) { throw text("Exact balance is unavailable. Refresh the wallet and reopen the action.",
    "Точный баланс недоступен. Обновите кошелёк и откройте действие заново."); }
  if (required > parseTokenUnits(available)) {
    const money = units => `${formatTokenAmount(units, tokenDecimals(token))} ${tokenSymbol(token)}`;
    throw text(`Insufficient balance. Required: ${money(amount)}; available: ${money(available)}.`,
      `Недостаточно средств. Нужно: ${money(amount)}; доступно: ${money(available)}.`);
  }
  return Object.freeze({token, required: amount, available});
}
