// Amounts stay decimal strings; a malformed/partial quote never enables a payment.
export function validateClaimQuote(quote, eventId) {
  const uint128 = value => typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value)
    && BigInt(value) <= (1n << 128n) - 1n;
  if (!quote || quote.event_id !== eventId || ![1,2,3].includes(quote.bet_token)
      || !Array.isArray(quote.positions) || !uint128(quote.total_amount)) throw new Error("Invalid payout quote");
  let sum = 0n;
  const ids = new Set();
  const positions = quote.positions.map(position => {
    if (!Number.isSafeInteger(position.bet_id) || position.bet_id <= 0 || ids.has(position.bet_id)
        || !uint128(position.amount) || BigInt(position.amount) === 0n) throw new Error("Invalid payout position");
    ids.add(position.bet_id); sum += BigInt(position.amount);
    return Object.freeze({bet_id:position.bet_id, amount:position.amount});
  });
  if (sum !== BigInt(quote.total_amount)) throw new Error("Incomplete payout quote");
  return Object.freeze({event_id:eventId,bet_token:quote.bet_token,total_amount:quote.total_amount,positions:Object.freeze(positions)});
}
