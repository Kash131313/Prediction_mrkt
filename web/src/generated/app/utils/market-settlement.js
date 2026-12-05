// Counts describe queue processing, not receipt of payments from previous batches.
export function validateSettlementState(value, eventId) {
  const fail = () => { throw new Error("Invalid settlement state"); };
  if (!value || value.event_id !== eventId || !Number.isSafeInteger(eventId) || eventId <= 0) fail();
  for (const name of ["status", "bet_token", "next_index", "total", "batch_size"]) {
    if (!Number.isSafeInteger(value[name]) || value[name] < 0) fail();
  }
  for (const name of ["completed", "frozen", "can_continue"]) if (typeof value[name] !== "boolean") fail();
  if (value.status < 1 || value.status > 7 || ![1,2,3].includes(value.bet_token)
      || value.next_index > value.total || value.batch_size < 1 || value.batch_size > 240
      || value.completed !== (value.next_index === value.total)) fail();
  if (value.status === 7 && !value.frozen) fail();
  const available = [5,6].includes(value.status) && !value.frozen && !value.completed;
  if (value.can_continue !== available) fail();
  return Object.freeze({...value});
}

// 10.11.2026: если у человека есть свои деньги к получению — блок не показываем (их забирает одна
// кнопка с суммой). Общий расчёт предлагается, только когда другим участникам ещё не выплачено.
export function settlementMarkup(state, blocked, locale = "ru-RU", ownClaim = false) {
  const text = (en, ru) => locale === "ru-RU" || locale === "ru" ? ru : en;
  if (!state || ownClaim) return "";
  if (![4,5,6].includes(state.status)) return "";
  const note = state.frozen ? text("Payouts are frozen by the administrator.", "Выплаты заморожены администратором.")
    : state.status === 4 ? text("Payouts are paused while the dispute is open.", "Выплаты приостановлены, пока идёт спор.")
    : ![5,6].includes(state.status) ? ""
    : state.completed ? text("All payouts for this event have been sent.", "Все выплаты по событию отправлены.")
    : text("Some participants have not received their money yet. You can send their payouts now — it is free.", "Часть участников ещё не получила деньги. Можно отправить им выплаты сейчас — это бесплатно.");
  if (!note) return "";
  return `<section aria-label="${text("Event payouts", "Выплаты по событию")}" style="margin-bottom:16px; font-size:13px;">
    <p>${note}</p>
    ${state.can_continue && !blocked ? `<button class="btn-secondary" id="btnContinueSettlement" style="width:100%">${text("Send payouts to other participants", "Отправить выплаты остальным участникам")}</button>` : ""}
    </section>`;
}
