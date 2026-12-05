import { parseTokenAmount, parseTokenUnits, formatTokenAmount } from "./token-amount.js";

export function readMarketBetTerms(raw, token) {
  if (![1, 2, 3].includes(token) || raw?.bet_token !== token) {
    throw new Error("Не удалось проверить валюту события. Обновите карточку.");
  }
  let min, max;
  try { min = parseTokenUnits(raw.min_bet); max = parseTokenUnits(raw.max_bet); }
  catch { throw new Error("Не удалось проверить лимиты ставки. Обновите карточку."); }
  if (min === 0n || (max !== 0n && max < min)) {
    throw new Error("Не удалось проверить лимиты ставки. Обновите карточку.");
  }
  const platform = raw.platform_percent, creator = raw.fee_percent;
  if (![platform, creator].every(value => Number.isInteger(value) && value >= 0 && value <= 100)
      || ((raw.is_private !== true || raw.is_published !== false) && platform + creator > 100)) {
    throw new Error("Не удалось проверить комиссию пула. Обновите карточку.");
  }
  return Object.freeze({token, decimals: token === 3 ? 6 : 9,
    min: raw.min_bet, max: raw.max_bet, platform, creator});
}

export function validateMarketBetAmount(text, terms, balance) {
  let units;
  try { units = parseTokenAmount(text, terms.decimals); }
  catch { throw new Error("Введите положительную сумму с допустимым числом знаков после точки"); }
  const value = BigInt(units);
  const symbol = {1: "NACKL", 2: "SHELL", 3: "USDC"}[terms.token];
  if (value < parseTokenUnits(terms.min)) {
    throw new Error(`Минимальная ставка — ${formatTokenAmount(terms.min, terms.decimals)} ${symbol}`);
  }
  const max = parseTokenUnits(terms.max);
  if (max !== 0n && value > max) {
    throw new Error(`Максимальная ставка — ${formatTokenAmount(terms.max, terms.decimals)} ${symbol}`);
  }
  let available;
  try { available = parseTokenUnits(balance); }
  catch { throw new Error("Не удалось проверить доступный баланс. Обновите карточку."); }
  if (value > available) {
    throw new Error(`Сумма превышает доступный баланс (${formatTokenAmount(balance, terms.decimals)} ${symbol})`);
  }
  return units;
}

export function marketPoolFeeSummary(raw, token, locale = "ru-RU") {
  const terms = readMarketBetTerms(raw, token);
  if (typeof raw.is_private !== "boolean" || typeof raw.is_published !== "boolean") {
    throw new Error("Не удалось проверить комиссии пулов. Обновите карточку.");
  }
  const text = (en, ru) => locale === "ru-RU" || locale === "ru" ? ru : en;
  const publicText = text(
    `Public pool: platform ${terms.platform}% + ${raw.is_private ? "creators" : "creator"} ${terms.creator}% = ${terms.platform + terms.creator}%.`,
    `Публичный пул: платформа ${terms.platform}% + ${raw.is_private ? "создатели" : "создатель"} ${terms.creator}% = ${terms.platform + terms.creator}%.`);
  if (!raw.is_private) return `${publicText} ${text("Fees are deducted from the pool at payout.", "Комиссии вычитаются из пула при выплате.")}`;
  const privateText = text(`Private pool: platform ${terms.platform}%, no creator fee.`,
    `Частный пул: платформа ${terms.platform}%, комиссии создателю нет.`);
  return raw.is_published ? `${privateText} ${publicText}` : privateText;
}
