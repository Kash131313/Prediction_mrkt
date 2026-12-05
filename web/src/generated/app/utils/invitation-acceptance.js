import { invoke } from "./tauri-mock.js";
import { getLang } from "./i18n.js";
import { marketActionErrorText } from "./market-action-error.js";
import { tokenSymbol, tokenDecimals } from "./market-data.js";
import { formatTokenAmount, parseTokenUnits } from "./token-amount.js";
import { ensureWalletDeployedOrAlert } from "./wallet-gate.js";

export function validateInvitationQuote(raw, id) {
  if (raw?.event_id !== id || ![1,2,3].includes(raw.bet_token) || ![1,2].includes(raw.outcome_index)
      || typeof raw.wallet !== "string" || !raw.wallet || typeof raw.outcome_name !== "string" || !raw.outcome_name
      || !Number.isInteger(raw.platform_percent) || raw.platform_percent < 0 || raw.platform_percent > 100
      || !Number.isInteger(raw.betting_deadline) || raw.betting_deadline <= 0 || raw.betting_deadline > 0xffffffff
      || parseTokenUnits(raw.amount) === 0n) throw new Error("Invalid invitation quote");
  return Object.freeze({...raw});
}

// Capture a fresh, exact quote; never send the rounded invitation-card amount.
export function mountInvitationAcceptance(el, { isBlocked, refreshOperations, onAccepted }) {
  const overlay = el.querySelector("#acceptOverlay");
  const amount = el.querySelector("#acceptAmountInput");
  const password = el.querySelector("#acceptPwdInput");
  const error = el.querySelector("#acceptError");
  const confirm = el.querySelector("#btnConfirmAccept");
  const label = el.querySelector("#acceptOutcomeLabel");
  const balance = el.querySelector("#acceptAvailBalance");
  let request = null, loading = false, inFlight = false, unknown = false, generation = 0;
  const text = (en, ru) => getLang() === "ru" ? ru : en;
  const showError = e => {
    error.textContent = marketActionErrorText(e, getLang(),
      text("Unable to verify the invitation. Check saved operations in the market.", "Не удалось проверить приглашение. Проверьте сохранённые операции в маркете."));
    error.style.display = "block";
  };
  function updateButton() {
    confirm.disabled = loading || inFlight || unknown || !request || isBlocked();
    confirm.textContent = loading || inFlight ? text("Checking…", "Проверяем…")
      : text("Confirm acceptance", "Подтвердить принятие");
  }
  async function open(invitation) {
    if (inFlight || isBlocked()) return;
    const turn = ++generation;
    password.dataset.passwordBiometricGeneration=String(generation);
    request = null; unknown = false; loading = true;
    password.value = ""; amount.value = ""; balance.textContent = text("Checking…", "Проверяем…"); error.style.display = "none";
    label.textContent = text("Loading invitation…", "Проверяем приглашение…");
    overlay.style.display = "flex";
    updateButton();
    try {
      const id = Number(invitation.id);
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid event");
      const quote = validateInvitationQuote(await invoke("get_private_invitation_quote", {eventId: id}), id);
      if (turn !== generation || !overlay.isConnected) return;
      amount.value = formatTokenAmount(quote.amount, tokenDecimals(quote.bet_token));
      label.textContent = `${text("Your outcome", "Ваш исход")}: «${quote.outcome_name}» · ${tokenSymbol(quote.bet_token)}. ${text("No acceptance fee. Private pool platform fee at payout", "Сбора за принятие нет. Комиссия платформы из частного пула при выплате")}: ${quote.platform_percent}%.`;
      const balances = await invoke("get_wallet_balances", {address: quote.wallet});
      if (turn !== generation || !overlay.isConnected) return;
      let available;
      try { available = parseTokenUnits(balances?.token_balances_nano?.[quote.bet_token]); }
      catch { throw text("Unable to verify available balance. Reopen the invitation.", "Не удалось проверить доступный баланс. Откройте приглашение заново."); }
      balance.textContent = `${formatTokenAmount(available.toString(), tokenDecimals(quote.bet_token))} ${tokenSymbol(quote.bet_token)}`;
      if (available < BigInt(quote.amount)) throw text("Insufficient tokens to accept this bet.", "Недостаточно токенов для принятия пари.");
      request = quote;
    } catch (e) { if (turn === generation && overlay.isConnected) showError(e); }
    finally { if (turn === generation && overlay.isConnected) { loading = false; updateButton(); if(request&&!confirm.disabled)password.focus(); } }
  }
  el.querySelector("#btnCancelAccept").addEventListener("click", () => {
    if (inFlight) return;
    ++generation; request = null; loading = false; password.value = "";
    password.dataset.passwordBiometricGeneration=String(generation);
    overlay.style.display = "none";
  });
  confirm.addEventListener("click", async () => {
    if (inFlight || loading) return;
    if (unknown) return;
    if (!request || isBlocked()) return;
    const captured = request;
    const pwd = password.value;
    if (!pwd) { showError(text("Enter wallet password", "Введите пароль кошелька")); return; }
    inFlight = true; error.style.display = "none"; updateButton();
    try {
      if (!(await ensureWalletDeployedOrAlert())) return;
      await invoke("accept_private_invitation", {
        password: pwd, eventId: captured.event_id, stakeNacklNano: captured.amount, betToken: captured.bet_token, quote: captured,
      });
      request = null; password.value = "";
      overlay.style.display = "none";
      if (overlay.isConnected) { try { await onAccepted(); } catch (_) { /* Payment is already confirmed. */ } }
    } catch (e) {
      unknown = typeof e === "string" && e.startsWith("[CREATE_PENDING]");
      if (unknown) request = null;
      if (overlay.isConnected) showError(e);
      if (unknown && overlay.isConnected) {password.value = ""; overlay.style.display = "none";}
    } finally {
      // Keep the send guard until the persisted state has been reread.
      try { await refreshOperations(); } catch (_) { /* Backend also enforces the journal lock. */ }
      inFlight = false;
      if (overlay.isConnected) updateButton();
    }
  });
  return { open };
}
