// Deposits stay canonical integer strings from the fresh backend quote.
export function validatePublicationQuote(quote, eventId) {
  if (quote?.event_id !== eventId || !Number.isSafeInteger(eventId) || eventId <= 0
      || ![1, 2, 3].includes(quote.bet_token) || typeof quote.other_approved !== "boolean"
      || typeof quote.amount !== "string" || !/^[1-9][0-9]*$/.test(quote.amount)
      || quote.amount.length > 39 || BigInt(quote.amount) > (1n << 128n) - 1n) {
    throw "Не удалось проверить залог публикации. Обновите пари.";
  }
  return Object.freeze({event_id:eventId, amount:quote.amount, bet_token:quote.bet_token, other_approved:quote.other_approved});
}

export function publicationAvailable(event, participant, creator, now) {
  const raw = event?._raw;
  const mine = creator ? raw?.creator_publication_approved : raw?.opponent_publication_approved;
  const other = creator ? raw?.opponent_publication_approved : raw?.creator_publication_approved;
  return participant && raw?.is_private === true && raw.invite_accepted === true
    && raw.is_published === false && raw.status_code === 1 && event.status === "active"
    && mine === false && typeof other === "boolean" && Number.isSafeInteger(now)
    && Number.isSafeInteger(raw.betting_deadline) && raw.betting_deadline > now;
}
