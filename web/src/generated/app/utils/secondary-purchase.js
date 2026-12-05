import { invoke } from "./tauri-mock.js";
import { getLang } from "./i18n.js";
import { marketActionErrorText } from "./market-action-error.js";
import { tokenSymbol, tokenDecimals } from "./market-data.js";
import { readMarketPaymentBalance } from "./market-funds.js";
import { parseTokenUnits, formatTokenAmount } from "./token-amount.js";
import { ensureWalletDeployedOrAlert } from "./wallet-gate.js";

export function mountSecondaryPurchase(el, { isBlocked, refreshOperations, onPurchased }) {
  const overlay = el.querySelector("#purchaseOverlay");
  const description = el.querySelector("#purchaseDescription");
  const password = el.querySelector("#purchasePassword");
  const error = el.querySelector("#purchaseError");
  const confirm = el.querySelector("#purchaseConfirm");
  const cancel = el.querySelector("#purchaseCancel");
  let request = null, loading = false, inFlight = false, unknown = false, generation = 0;
  const text = (en, ru) => getLang() === "ru" ? ru : en;
  el.querySelector("#purchaseTitle").textContent = text("Buy position", "Купить позицию");
  password.placeholder = text("Wallet password", "Пароль кошелька");
  cancel.textContent = text("Cancel", "Отмена");
  const showError = e => {
    error.textContent = marketActionErrorText(e, getLang(),
      text("Unable to verify the purchase. Check saved operations in the market.", "Не удалось проверить покупку. Проверьте сохранённые операции в маркете."));
    error.style.display = "block";
  };
  function updateButton() {
    confirm.disabled = loading || inFlight || unknown || !request || isBlocked();
    confirm.textContent = loading || inFlight ? text("Checking…", "Проверяем…")
      : text("Confirm purchase", "Подтвердить покупку");
    cancel.disabled = inFlight;
  }
  async function open(betId, eventId) {
    if (inFlight || isBlocked()) return;
    const turn = ++generation;
    password.dataset.passwordBiometricGeneration=String(generation);
    request = null; unknown = false; loading = true;
    password.value = ""; error.style.display = "none";
    description.textContent = text("Checking listing…", "Проверяем предложение…");
    overlay.style.display = "flex"; updateButton();
    try {
      if (![betId, eventId].every(id => Number.isSafeInteger(id) && id > 0)) throw new Error("Invalid position");
      const quote = await invoke("get_purchase_quote", {betId});
      if (turn !== generation || !overlay.isConnected) return;
      if (quote.bet_id !== betId || quote.event_id !== eventId || ![1, 2, 3].includes(quote.bet_token)
          || !/^0:[0-9a-f]{64}$/i.test(quote.seller)
          || !/^0:[0-9a-f]{64}$/i.test(quote.fee_recipient)
          || !Number.isInteger(quote.sale_percent) || quote.sale_percent < 0 || quote.sale_percent > 100) {
        throw new Error("Invalid quote");
      }
      if (parseTokenUnits(quote.price) === 0n) throw new Error("Invalid price");
      const captured = Object.freeze({...quote});
      const funds = await readMarketPaymentBalance(captured.bet_token, captured.price);
      if (turn !== generation || !overlay.isConnected || isBlocked()) return;
      const price = formatTokenAmount(captured.price, tokenDecimals(captured.bet_token));
      request = captured;
      description.textContent = `${text("Position", "Позиция")} #${betId} · ${text("event", "событие")} #${eventId}\n`
        + `${text("Maximum price", "Максимальная цена")}: ${price} ${tokenSymbol(captured.bet_token)}\n`
        + `${text("Available balance", "Доступный баланс")}: ${formatTokenAmount(funds.available, tokenDecimals(captured.bet_token))} ${tokenSymbol(captured.bet_token)}\n`
        + `${text("Seller", "Продавец")}: ${captured.seller}\n`
        + `${text("Platform commission", "Комиссия площадки")}: ${captured.sale_percent}% ${text("of the price, included above", "от цены, уже включена в сумму выше")}\n`
        + text("Network fees are separate. If the price decreases during execution, the difference must be returned.",
          "Сетевая комиссия учитывается отдельно. Если цена снизится во время исполнения, разница должна вернуться.");
    } catch (e) { if (turn === generation && overlay.isConnected) showError(e); }
    finally { if (turn === generation && overlay.isConnected) { loading = false; updateButton(); if(request&&!confirm.disabled)password.focus(); } }
  }
  cancel.addEventListener("click", () => {
    if (inFlight) return;
    ++generation; request = null; loading = false; password.value = ""; overlay.style.display = "none";
    password.dataset.passwordBiometricGeneration=String(generation);
  });
  confirm.addEventListener("click", async () => {
    if (inFlight || loading) return;
    if (unknown) return;
    if (!request || isBlocked()) return;
    const captured = request, pwd = password.value;
    if (!pwd) { showError(text("Enter wallet password", "Введите пароль кошелька")); return; }
    inFlight = true; error.style.display = "none"; updateButton();
    try {
      if (!(await ensureWalletDeployedOrAlert())) return;
      if (!overlay.isConnected || isBlocked()) return;
      await invoke("buy_secondary_listing", {password: pwd, eventId: captured.event_id,
        quote: captured, betId: captured.bet_id, priceNacklNano: captured.price, betToken: captured.bet_token,
        seller: captured.seller, salePercent: captured.sale_percent, feeRecipient: captured.fee_recipient});
      request = null; password.value = ""; overlay.style.display = "none";
      if (overlay.isConnected) { try { await onPurchased(); } catch (_) { /* Purchase is already confirmed. */ } }
    } catch (e) {
      unknown = typeof e === "string" && e.startsWith("[CREATE_PENDING]");
      // A refunded/rejected request also consumes this quote: reopen before another purchase.
      request = null; password.value = "";
      if (overlay.isConnected) showError(e);
      if (unknown && overlay.isConnected) {password.value = ""; overlay.style.display = "none";}
    } finally {
      try { await refreshOperations(); } catch (_) { /* The backend enforces the journal lock too. */ }
      inFlight = false;
      if (overlay.isConnected) updateButton();
    }
  });
  return {open};
}
