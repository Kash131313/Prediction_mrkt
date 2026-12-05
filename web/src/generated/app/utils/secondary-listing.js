import { invoke } from "./tauri-mock.js";
import { getLang } from "./i18n.js";
import { marketActionErrorText } from "./market-action-error.js";
import { tokenSymbol, tokenDecimals } from "./market-data.js";
import { readMarketPaymentBalance } from "./market-funds.js";
import { parseTokenAmount, formatTokenAmount } from "./token-amount.js";
import { ensureWalletDeployedOrAlert } from "./wallet-gate.js";

export function validateListingQuote(quote, action, eventId, betId) {
  const integer = value => typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value)
    && value.length <= 39 && BigInt(value) <= (1n << 128n) - 1n;
  if (!["create", "edit", "cancel"].includes(action) || quote?.action !== action
      || ![eventId, betId].every(id => Number.isSafeInteger(id) && id > 0)
      || quote.event_id !== eventId || quote.bet_id !== betId || ![1,2,3].includes(quote.bet_token)
      || !integer(quote.fee) || !integer(quote.current_price)
      || !Number.isInteger(quote.sale_percent) || quote.sale_percent < 0 || quote.sale_percent > 100
      || (action === "create" ? quote.current_price !== "0" : quote.current_price === "0")
      || (action !== "create" && quote.fee !== "0")
      || (quote.fee === "0" ? quote.fee_recipient !== "" : !/^0:[0-9a-f]{64}$/i.test(quote.fee_recipient))) {
    throw "Не удалось проверить условия предложения. Обновите список.";
  }
  return Object.freeze({...quote});
}

export function mountSecondaryListing(el, {isBlocked, refreshOperations, onChanged}) {
  const node = name => el.querySelector(`#listing${name}`);
  const overlay=node("Overlay"), description=node("Description"), price=node("Price"), password=node("Password"),
    error=node("Error"), confirm=node("Confirm"), cancel=node("Cancel");
  let request=null, loading=false, inFlight=false, unknown=false, generation=0;
  const text=(en,ru)=>getLang()==="ru"?ru:en;
  const money=(amount,token)=>`${amount === "0" ? "0" : formatTokenAmount(amount,tokenDecimals(token))} ${tokenSymbol(token)}`;
  const showError=e=>{error.textContent=marketActionErrorText(e,getLang(),
    text("Cannot verify the listing. Check saved operations in the market.","Не удалось проверить предложение. Проверьте сохранённые операции в маркете."));error.style.display="block";};
  password.placeholder=text("Wallet password","Пароль кошелька");cancel.textContent=text("Cancel","Отмена");
  function buttons() {
    confirm.disabled=loading||inFlight||unknown||!request||isBlocked();cancel.disabled=inFlight;
    price.disabled=loading||inFlight;password.disabled=loading||inFlight;
    confirm.textContent=loading||inFlight?text("Checking…","Проверяем…"):text("Confirm","Подтвердить");
  }
  async function open(action,betId,eventId) {
    if (inFlight||loading||isBlocked()) return;
    const turn=++generation;request=null;unknown=false;loading=true;password.value="";error.style.display="none";
    password.dataset.passwordBiometricGeneration=String(generation);
    node("Title").textContent=action==="create"?text("Sell position","Выставить на продажу"):
      action==="edit"?text("Change price","Изменить цену"):text("Remove from sale","Снять с продажи");
    description.textContent=text("Checking conditions…","Проверяем условия…");price.value="";
    node("PriceWrap").style.display=action==="cancel"?"none":"block";overlay.style.display="flex";buttons();
    try {
      if (!["create","edit","cancel"].includes(action)||![betId,eventId].every(id=>Number.isSafeInteger(id)&&id>0)) throw new Error("Invalid request");
      const quote=validateListingQuote(await invoke("get_listing_quote",{action,betId,eventId}),action,eventId,betId);
      if (turn!==generation||!overlay.isConnected||isBlocked()) return;
      const funds=await readMarketPaymentBalance(quote.bet_token,quote.fee);
      if (turn!==generation||!overlay.isConnected||isBlocked()) return;
      request=quote;
      node("PriceLabel").textContent=`${text("Sale price","Цена продажи")}, ${tokenSymbol(quote.bet_token)}`;
      price.value=action==="edit"?formatTokenAmount(quote.current_price,tokenDecimals(quote.bet_token)):"";
      // Только нужное (решение владельца 13.11.2026): событие; для выставления —
      // сбор, комиссия при продаже и доступный баланс; для снятия — только событие.
      description.textContent=`${text("Event","Событие")} #${eventId}`
        +(action==="cancel"?"":
          `\n${text("Listing fee","Сбор за выставление")}: ${money(quote.fee,quote.bet_token)}\n${text("Commission when sold","Комиссия при продаже")}: ${quote.sale_percent}%`
          +(funds.available===null?"":`\n${text("Available balance","Доступный баланс")}: ${money(funds.available,quote.bet_token)}`));
    } catch(e) {if (turn===generation&&overlay.isConnected) showError(e);}
    finally {if (turn===generation&&overlay.isConnected) {loading=false;buttons();if(request&&!confirm.disabled&&action==='cancel')password.focus();}}
  }
  cancel.addEventListener("click",()=>{
    if (inFlight) return;
    ++generation;request=null;loading=false;password.value="";overlay.style.display="none";
    password.dataset.passwordBiometricGeneration=String(generation);
  });
  confirm.addEventListener("click",async()=>{
    if (inFlight||loading) return;
    if (unknown) return;
    if (!request||isBlocked()) return;
    const captured=request,pwd=password.value;
    if (!pwd) {showError(text("Enter wallet password","Введите пароль кошелька"));return;}
    let amount;
    try {amount=captured.action==="cancel"?"0":parseTokenAmount(price.value.trim(),tokenDecimals(captured.bet_token));}
    catch(_) {showError(text("Enter a positive price with the token's precision.","Введите положительную цену с допустимым числом знаков после запятой."));return;}
    inFlight=true;error.style.display="none";buttons();
    try {
      if (!(await ensureWalletDeployedOrAlert())) return;
      if (!overlay.isConnected||isBlocked()) return;
      const result=await invoke("submit_listing_action",{password:pwd,quote:captured,price:amount});
      const changed=result?.state==="listing_changed"&&result.action===captured.action&&result.price===amount;
      const refunded=captured.action==="create"&&captured.fee!=="0"&&result?.state==="listing_refunded"&&result.amount===captured.fee;
      const unchanged=captured.action==="create"&&captured.fee==="0"&&result?.state==="listing_unchanged";
      if (result?.event_id!==captured.event_id||result?.bet_id!==captured.bet_id||!(changed||refunded||unchanged)) {
        throw "[CREATE_PENDING] Результат действия неизвестен. Проверьте сохранённую операцию.";
      }
      request=null;password.value="";overlay.style.display="none";
      if (overlay.isConnected) {try {await onChanged();} catch(_) { /* Receipt already confirmed. */ }}
    } catch(e) {
      unknown=typeof e==="string"&&e.startsWith("[CREATE_PENDING]");request=null;password.value="";
      if (overlay.isConnected) showError(e);
      if (unknown && overlay.isConnected) {password.value = ""; overlay.style.display = "none";}
    } finally {
      try {await refreshOperations();} catch(_) { /* Backend also enforces the journal. */ }
      inFlight=false;if (overlay.isConnected) buttons();
    }
  });
  return {open};
}
