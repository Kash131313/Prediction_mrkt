// Read-only stage information. Sending commands still check a fresh PM snapshot.
function knownTime(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff;
}

export function primaryBetAvailable(event, isCreator, isOpponent, now) {
  const raw = event?._raw;
  return event?.status === "active" && !event.cancelled && !event.resolved && !event.disputed
    && raw?.status_code === 1 && typeof raw.is_private === "boolean"
    && (!raw.is_private || raw.is_published === true && isCreator === false && isOpponent === false)
    && knownTime(raw.betting_deadline) && Number.isSafeInteger(now) && now >= 0
    && now < raw.betting_deadline;
}

export function finalizationAvailable(event, now) {
  const raw = event?._raw;
  return event?.status === "cooling" && raw?.status_code === 3
    && !event.cancelled && !event.resolved && !event.disputed
    && [1, 2].includes(raw.winner) && knownTime(raw.cooling_end)
    && Number.isSafeInteger(now) && now >= raw.cooling_end;
}

export function publicDisputeAvailable(event, hasPosition, now, isCreator) {
  const raw = event?._raw;
  return event?.status === "cooling" && raw?.status_code === 3
    && !event.cancelled && !event.resolved && !event.disputed
    && typeof raw.is_private === "boolean" && (raw.is_private ? raw.is_published === true : isCreator === false)
    && raw.outcome_count === 2 && [1, 2].includes(raw.winner)
    && hasPosition === true && knownTime(raw.cooling_end)
    && Number.isSafeInteger(now) && now >= 0 && now < raw.cooling_end;
}

export function publicEventStage(event, now, locale = "ru-RU") {
  const raw = event?._raw;
  if (raw?.is_private !== false) return null;
  const text = (en, ru) => locale === "ru-RU" || locale === "ru" ? ru : en;
  const stage = (phase, status, label, deadline = null, hint = "") => Object.freeze({phase, status, label, deadline, hint});
  const unknown = () => stage("unknown", "unknown", text("Event stage unknown", "Стадия события неизвестна"), null,
    text("Refresh the event to verify its state and deadlines on the blockchain", "Обновите карточку, чтобы проверить состояние и сроки в блокчейне"));
  if (!Number.isSafeInteger(now) || now < 0) return unknown();
  switch (raw.status_code) {
    case 1:
      if (event.status !== "active" || event.cancelled || event.resolved || event.disputed
          || ![raw.betting_deadline, raw.deadline, raw.resolve_by].every(knownTime)
          || raw.betting_deadline > raw.deadline || raw.deadline > raw.resolve_by) return unknown();
      if (now > raw.resolve_by) return stage("timeout", "timeout", text("Result announcement deadline passed", "Срок объявления результата истёк"), raw.resolve_by,
        text("Refunds can be started. Payouts become available after the contract confirms cancellation", "Можно начать возврат. Выплаты появятся после подтверждения отмены контрактом"));
      if (now >= raw.deadline) return stage("result", "closed", text("\u23f3 Awaiting the event result", "⏳ Ждём результат события"), raw.resolve_by,
        text("The creator can still announce the result; timeout refunds are available from the next second after this deadline", "Создатель ещё может объявить результат; возврат по сроку доступен со следующей секунды после указанного времени"));
      if (now >= raw.betting_deadline) return stage("betting-closed", "betting-closed", text("Event deadline", "Дедлайн события"), raw.deadline,
        text("New stakes are closed; the secondary market remains open", "Новые ставки закрыты; вторичный рынок продолжает работать"));
      return stage("betting", "active", text("Betting deadline", "Дедлайн приёма ставок"), raw.betting_deadline);
    case 3:
      if (event.status !== "cooling" || event.cancelled || event.resolved || event.disputed
          || !knownTime(raw.cooling_end) || ![1, 2].includes(raw.winner)) return unknown();
      return now < raw.cooling_end
        ? stage("cooling", "cooling", text("\u2744\ufe0f Cooling period \u2014 the result can be disputed", "❄️ Охлаждение — можно оспорить результат"), raw.cooling_end,
            text("After this time the event can be finalized to open payouts", "После этого событие можно завершить и открыть выплаты"))
        : stage("finalize", "ready", text("\u2705 Cooling period ended", "✅ Охлаждение завершено"), raw.cooling_end,
            text("The dispute period ended. Opening payouts requires the contract to confirm finalization", "Срок для спора закончился. Для открытия выплат нужно подтверждение завершения контрактом"));
    case 4:
      if (event.status !== "disputed" || event.cancelled || event.resolved || !event.disputed
          || !knownTime(raw.dispute_expires_at)) return unknown();
      return stage("disputed", "disputed", now > raw.dispute_expires_at ? text("Dispute decision deadline passed", "Срок решения спора истёк") : text("\u2696\ufe0f Awaiting the administrator\u2019s decision", "⚖️ Ждём решение администратора"),
        raw.dispute_expires_at, now > raw.dispute_expires_at
          ? text("Refunds can be started after the dispute deadline. Contract confirmation is required", "Можно начать возврат после срока спора. Он требует подтверждения контрактом")
          : text("The administrator can decide by this time", "До этого времени администратор может вынести решение"));
    case 5:
      return event.resolved === true && event.cancelled !== true
        ? stage("finished", event.status === "refund" ? "refund" : "finished", text("Event finished \u2014 check your payouts", "Событие завершено — проверьте выплаты")) : unknown();
    case 6:
      return event.cancelled === true ? stage("refund", "refund", text("Event cancelled \u2014 check your refund", "Событие отменено — проверьте возврат")) : unknown();
    case 7:
      return event.status === "frozen" ? stage("frozen", "frozen", text("Event frozen", "Событие заморожено"), null,
        text("Actions are paused until the administrator decides", "Действия приостановлены до решения администратора")) : unknown();
    default: return unknown();
  }
}
