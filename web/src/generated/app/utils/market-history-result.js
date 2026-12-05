// An event may contain both positions the user sold and positions still owned.
const escapeOutcome = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

export function marketHistoryResultLine(ev, myBet, soldBet, locale = "ru") {
  const en = locale !== "ru";
  const hasWinner = ev.winner && ev.winner !== 255 && ev.outcomes?.[ev.winner - 1];
  const winnerName = hasWinner ? escapeOutcome(ev.outcomes[ev.winner - 1]) : '';
  const lines = [];
  if (soldBet) {
    const saleText = myBet ? (en ? 'Some positions were sold · you still own other positions' : 'Есть проданные позиции · другие позиции остаются у вас')
      : `${en ? "Position sold" : "Ставка продана на вторичке"}${hasWinner ? ` · ${en ? "winning outcome" : "победил"} «${winnerName}»` : ''}`;
    lines.push(`<div style="font-size:11px; color:#4fc3f7; margin-top:3px;">💱 ${saleText}</div>`);
  }
  if (hasWinner && (ev.status === 'finished' || ev.status === 'resolved')) {
    if (myBet) {
      const won = myBet.positions.some(position => Number(position.outcomeIndex) === Number(ev.winner));
      const lost = myBet.positions.some(position => Number(position.outcomeIndex) !== Number(ev.winner));
      lines.push(won && lost
        ? `<div style="font-size:11px; color:#ffb74d; margin-top:3px;">${en ? "You own winning and losing positions · winning outcome" : "У вас есть выигравшие и проигравшие позиции · победил"} «${winnerName}»</div>`
        : won
          ? `<div style="font-size:11px; color:#00e676; margin-top:3px;">🏆 ${en ? "You hold winning positions" : "Вы выиграли"} · «${winnerName}»</div>`
          : `<div style="font-size:11px; color:#ff5252; margin-top:3px;">❌ ${en ? "Your positions lost · winning outcome" : "Вы проиграли · победил"} «${winnerName}»</div>`);
    } else if (!soldBet) {
      lines.push(`<div style="font-size:11px; color:#ff9800; margin-top:3px;">🏆 ${en ? "Winning outcome" : "Победил"} «${winnerName}»</div>`);
    }
  }
  return lines.join('');
}
