// Only deadlines read from the contract may enable a paid timeout request.
export function timeoutDetails(event, now, locale = "ru-RU") {
  const text = (en, ru) => locale === "ru-RU" ? ru : en;
  const raw = event?._raw;
  const disputed = event?.status === "disputed" && event.disputed === true && raw?.status_code === 4;
  if (disputed) {
    const deadline = raw.dispute_expires_at;
    if (event.cancelled || event.resolved || typeof raw.is_private !== "boolean"
      || !Number.isSafeInteger(deadline) || deadline <= 0 || deadline > 0xffffffff
      || !Number.isSafeInteger(now) || now < 0) return null;
    return Object.freeze({refund_mode:2,deadline,ready:now>deadline,
      title:text("Start refunds after dispute expiry", "Начать возврат после срока спора"),
      description:text("The dispute review deadline has passed. The contract may cancel the event and start stake refunds with the first batch. Deposits return to the parties that paid them; the creator's deposit is not added to stake refunds. If another request has already resolved the dispute, this refund request may have no effect.", "Срок рассмотрения спора истёк. Контракт может отменить событие и начать возврат ставок первой партией. Залоги возвращаются внесшим их сторонам; доля залога создателя к ставкам не добавляется. Если спор уже решён другим запросом, наш запуск возврата может не примениться.")});
  }
  if (event?.status !== "active" || event.cancelled || event.resolved || event.disputed
      || ![1,2].includes(raw?.status_code) || typeof raw.is_private !== "boolean"
      || (raw.status_code === 2 && !raw.is_private)) return null;
  // PM5 v12 (22.11.2026): у частного пари с предложенным результатом по истечении срока
  // контракт принимает предложение («молчание = согласие»), а не возвращает ставки.
  if (raw.status_code === 1 && raw.is_private && [1, 2].includes(Number(raw.pending_winner))) return null;
  const invitation = raw.status_code === 2;
  const deadline = invitation ? raw.betting_deadline : raw.resolve_by;
  if (!Number.isSafeInteger(deadline) || deadline <= 0 || deadline > 0xffffffff
      || !Number.isSafeInteger(now) || now < 0) return null;
  return Object.freeze({
    refund_mode: invitation ? 4 : 1,
    deadline,
    ready: now > deadline,
    title: invitation ? text("Cancel expired invitation", "Отменить просроченное приглашение") : text("Start refunds after result expiry", "Начать возврат по истечении срока"),
    description: invitation
      ? text("The invitation acceptance deadline has passed. The contract cancels the bet and starts returning funds to its creator.", "Срок принятия приглашения истёк. Контракт отменит пари и начнёт возврат средств создателю.")
      : raw.is_private === false
        ? text("The contract starts refunding stakes. The creator’s deposit is shared among the other position owners in proportion to their stakes. If only the creator holds positions, the deposit is returned to the creator.", "Контракт начнёт возврат ставок. Залог создателя делится между другими владельцами ставок пропорционально их суммам. Если все ставки принадлежат создателю, залог возвращается ему.")
        : text("The result announcement deadline has passed. The contract starts refunding private bet stakes. The creator's deposit is not added to these refunds.", "Срок объявления результата истёк. Контракт начнёт возврат ставок частного пари. Доля залога создателя к этим возвратам не добавляется."),
  });
}
