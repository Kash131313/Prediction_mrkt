import { invoke } from "./tauri-mock.js";
import { getLang } from "./i18n.js";
import { marketActionErrorText } from "./market-action-error.js";
import { ensureWalletDeployedOrAlert } from "./wallet-gate.js";

// An expired but still waiting invitation may be declined. Acceptance has its own deadline.
export function incomingInvitationAvailability(event, now) {
  const visible = event?.is_private === true && event.invite_accepted === false && event.status_code === 2
    && !event.cancelled && !event.resolved;
  const deadline = event?.betting_deadline;
  return {visible, accept:visible && Number.isSafeInteger(deadline) && deadline > 0 && deadline <= 0xffffffff
    && Number.isSafeInteger(now) && now >= 0 && now < deadline};
}

export function mountInvitationRejection(el, {isBlocked, refreshOperations, onDeclined}) {
  const overlay=el.querySelector("#declineOverlay");
  const description=el.querySelector("#declineDescription");
  const password=el.querySelector("#declinePassword");
  const error=el.querySelector("#declineError");
  const confirm=el.querySelector("#declineConfirm");
  const cancel=el.querySelector("#declineCancel");
  let request=null, loading=false, inFlight=false, unknown=false, generation=0;
  const text=(en,ru)=>getLang()==="ru"?ru:en;
  el.querySelector("#declineTitle").textContent=text("Decline invitation","Отклонить приглашение");
  password.placeholder=text("Wallet password","Пароль кошелька");
  cancel.textContent=text("Cancel","Отмена");
  const showError=e=>{
    error.textContent=marketActionErrorText(e,getLang(),
      text("Unable to verify the invitation. Check saved operations in the market.","Не удалось проверить приглашение. Проверьте сохранённые операции в маркете."));
    error.style.display="block";
  };
  function updateButton() {
    confirm.disabled=loading || inFlight || unknown || !request || isBlocked();
    confirm.textContent=loading || inFlight?text("Checking…","Проверяем…")
      :text("Confirm decline","Подтвердить отказ");
    cancel.disabled=inFlight;
  }
  async function open(eventId) {
    if (loading || inFlight || isBlocked()) return;
    const turn=++generation;
    password.dataset.passwordBiometricGeneration=String(generation);
    request=null;unknown=false;loading=true;password.value="";error.style.display="none";
    description.textContent=text("Checking invitation…","Проверяем приглашение…");
    overlay.style.display="flex";updateButton();
    try {
      if (!Number.isSafeInteger(eventId) || eventId<=0) throw new Error("Invalid invitation");
      const quote=await invoke("get_invitation_rejection_quote",{eventId});
      if (turn!==generation || !overlay.isConnected) return;
      if (quote?.event_id!==eventId || ![1,2,3].includes(quote.bet_token)) throw new Error("Invalid quote");
      request=Object.freeze({event_id:eventId});
      description.textContent=`${text("Invitation","Приглашение")} #${eventId}\n\n`+text(
        "Declining cancels this bet. It does not transfer the creator's stake back immediately: the creator must collect the refund or continue settlement. No new stake, deposit or platform fee is required. Network fees apply; the wallet’s network reserve is checked before signing.",
        "Отказ отменит пари. Ставка создателя не возвращается этой операцией: создателю нужно получить возврат или продолжить расчёт. Новая ставка, залог и сбор площадки не нужны. Сетевая комиссия учитывается отдельно; перед подписью проверяется технический резерв кошелька.");
    } catch(e) {if (turn===generation && overlay.isConnected) showError(e);}
    finally {if (turn===generation && overlay.isConnected) {loading=false;updateButton();if(request&&!confirm.disabled)password.focus();}}
  }
  cancel.addEventListener("click",()=>{
    if (inFlight) return;
    ++generation;request=null;loading=false;unknown=false;password.value="";overlay.style.display="none";
    password.dataset.passwordBiometricGeneration=String(generation);
  });
  confirm.addEventListener("click",async()=>{
    if (loading || inFlight) return;
    if (unknown) return;
    if (!request || isBlocked()) return;
    const captured=request,pwd=password.value;
    if (!pwd) {showError(text("Enter wallet password","Введите пароль кошелька"));return;}
    inFlight=true;error.style.display="none";updateButton();
    try {
      if (!(await ensureWalletDeployedOrAlert()) || !overlay.isConnected || isBlocked()) return;
      const result=await invoke("reject_private_invitation",{password:pwd,eventId:captured.event_id});
      if (result?.state!=="invitation_declined" || result.event_id!==captured.event_id) {
        throw "[CREATE_PENDING] Результат отказа неизвестен. Проверьте операцию в маркете.";
      }
      request=null;password.value="";overlay.style.display="none";
      if (overlay.isConnected) {try {await onDeclined();} catch (_) { /* A refresh failure cannot repeat the operation. */ }}
    } catch(e) {
      unknown=typeof e==="string" && e.startsWith("[CREATE_PENDING]");
      if (unknown) {request=null;password.value="";}
      if (overlay.isConnected) showError(e);
      if (unknown && overlay.isConnected) {password.value="";overlay.style.display="none";}
    } finally {
      try {await refreshOperations();} catch (_) { /* Rust preserves the durable lock. */ }
      inFlight=false;if (overlay.isConnected) updateButton();
    }
  });
  return {open};
}
