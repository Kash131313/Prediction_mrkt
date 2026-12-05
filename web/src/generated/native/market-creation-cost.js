import { parseTokenAmount, parseTokenUnits } from "./token-amount.js";

export function readCreationQuote(raw, token, isPrivate, wantsFee) {
  if (![1, 2, 3].includes(token) || raw?.bet_token !== token || raw.is_private !== isPrivate
      || raw.wants_fee !== (!isPrivate && wantsFee) || typeof raw.wallet !== "string" || !raw.wallet) {
    throw new Error("Не удалось проверить условия создания. Повторите проверку.");
  }
  for (const key of ["deposit_nano", "creation_fee_nano", "publication_half_nano", "min_bet_nano", "max_bet_nano"]) {
    parseTokenUnits(raw[key]);
  }
  const min = BigInt(raw.min_bet_nano), max = BigInt(raw.max_bet_nano);
  if (!min || (max && max < min) || (isPrivate && raw.deposit_nano !== "0")
      || (!isPrivate && raw.publication_half_nano !== "0")
      || ![raw.platform_percent, raw.creator_percent].every(n => Number.isInteger(n) && n >= 0 && n <= 100)
      || raw.platform_percent + raw.creator_percent > 100 || (isPrivate && raw.creator_percent !== 0)
      || ![raw.min_duration, raw.max_duration].every(n => Number.isInteger(n) && n > 0 && n <= 0xffffffff)
      || raw.min_duration > raw.max_duration) {
    throw new Error("Не удалось проверить условия создания. Повторите проверку.");
  }
  return Object.freeze({...raw});
}

export function creationPayment(quote, stakeText = "", balance = null, checkBalance = false) {
  let principal;
  if (quote.is_private) {
    try { principal = parseTokenAmount(stakeText, quote.bet_token === 3 ? 6 : 9); }
    catch { throw new Error("Введите положительную ставку с допустимым числом знаков после точки."); }
    const stake = BigInt(principal), min = parseTokenUnits(quote.min_bet_nano), max = parseTokenUnits(quote.max_bet_nano);
    if (stake < min || (max !== 0n && stake > max)) throw new Error("Ставка частного пари вне лимитов.");
  } else { principal = quote.deposit_nano; }
  const total = (parseTokenUnits(principal) + parseTokenUnits(quote.creation_fee_nano)).toString();
  try { parseTokenUnits(total); }
  catch { throw new Error("Общая сумма создания превышает допустимый предел."); }
  if (checkBalance) {
    let available;
    try { available = parseTokenUnits(balance); }
    catch { throw new Error("Не удалось проверить доступный баланс. Повторите проверку."); }
    if (BigInt(total) > available) throw new Error("Недостаточно токенов для создания события или пари.");
  }
  return Object.freeze({betToken: quote.bet_token, depositNano: total, principalNano: principal, quote});
}
