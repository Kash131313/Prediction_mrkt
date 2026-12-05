// market-data.js — преобразование сырых данных события из Rust (market::EventData,
// snake_case поля как есть с провода) в форму, которую ждут экраны маркета.
// Общий код для market-main.js (список событий) и market-event.js (одно
// событие, в т.ч. при обновлении/свайпе на странице события).
import { toSdk3Address } from "./address.js";

// 31.07.2026, Шаг 5 мультитокена: 1=NACKL/2=SHELL/3=USDC — та же кодировка,
// что в контракте (NACKL_ID/SHELL_ID/USDC_ID, PredictionMarketV5.sol:24-26).
export function tokenSymbol(tokenId) {
  return { 1: "NACKL", 2: "SHELL", 3: "USDC" }[Number(tokenId)] || "Неизвестный токен";
}

// У USDC 6 знаков после запятой, у NACKL/SHELL — 9 (как и остальные ECC-токены
// сети). Нужно везде, где сумма приходит уже готовой десятичной строкой с
// сервера (fmt_nano_token в market.rs уже поделила верно) — эта функция
// нужна только там, где JS сам делит сырые нано на десятичные.
export function tokenDecimals(tokenId) {
  const token = Number(tokenId);
  if (![1, 2, 3].includes(token)) throw new Error("Unknown market currency");
  return token === 3 ? 6 : 9;
}

export function mapBlockchainEvent(ev) {
  if (![1, 2, 3].includes(ev.bet_token)) throw new Error("Не удалось проверить валюту события");
  // Статус. status_code === 3 — контракт в фазе "охлаждение" (STATUS_COOLING,
  // окно на спор после объявления результата). Раньше эта ветка отсутствовала —
  // событие в охлаждении везде показывалось как "active", из-за чего кнопка
  // "Подать спор" (требует status === "cooling") никогда не появлялась.
  let status = "active";
  if (ev.cancelled)                     status = "refund";
  else if (ev.resolved && ev.winner === 0) status = "refund";
  else if (ev.resolved)                 status = "finished";
  else if (ev.disputed)                 status = "disputed";
  else if (ev.status_code === 7)        status = "frozen";
  else if (ev.status_code === 3)        status = "cooling";

  // Дедлайн из unix timestamp → dd.mm.yyyy + hh:mm
  const dt  = new Date(ev.deadline * 1000);
  const pad = n => String(n).padStart(2, "0");
  const deadline     = `${pad(dt.getUTCDate())}.${pad(dt.getUTCMonth()+1)}.${dt.getUTCFullYear()}`;
  const deadlineTime = `${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}`;

  // Конец фазы охлаждения (для карточек: "⏰ Охлаждение: осталось Xч") —
  // раньше эти поля нигде не заполнялись для реальных блокчейн-событий
  // (существовали только в старых mock-данных), отсчёт всегда падал
  // на заглушку "скоро закончится".
  const coolingEndDt = ev.cooling_end
    ? new Date(ev.cooling_end * 1000)
    : null;
  const coolingUntil = coolingEndDt
    ? `${pad(coolingEndDt.getUTCDate())}.${pad(coolingEndDt.getUTCMonth()+1)}.${coolingEndDt.getUTCFullYear()}`
    : "";
  const coolingUntilTime = coolingEndDt
    ? `${pad(coolingEndDt.getUTCHours())}:${pad(coolingEndDt.getUTCMinutes())}`
    : "";

  // Дата и время создания — из ev.created_at (unix timestamp с блокчейна).
  // Формат "дд.мм.гггг чч:мм" в МЕСТНОМ времени пользователя (как дедлайн
  // на экране события показывается «ваш час»). Раньше время не выводилось
  // вовсе, а дата бралась в UTC.
  const createdAt = ev.created_at
    ? (() => {
        const cdt = new Date(ev.created_at * 1000);
        return `${pad(cdt.getDate())}.${pad(cdt.getMonth()+1)}.${cdt.getFullYear()} ${pad(cdt.getHours())}:${pad(cdt.getMinutes())}`;
      })()
    : "";

  // Вычислить доли из пулов (массив строк "1.25 NACKL")
  let shares = [];
  if (ev.pools && ev.pools.length > 0) {
    const vals  = ev.pools.map(p => parseFloat(p) || 0);
    const total = vals.reduce((a, b) => a + b, 0);
    shares = total > 0
      ? vals.map(v => Math.round(v * 100 / total))
      : ev.outcomes.map(() => Math.round(100 / Math.max(ev.outcomes.length, 1)));
  } else {
    const n = Math.max(ev.outcome_count || ev.outcomes.length, 1);
    shares = Array.from({ length: n }, () => Math.round(100 / n));
  }

  // Исходы: если outcomes пуст — подставляем названия-заглушки
  const outcomes = ev.outcomes.length > 0
    ? ev.outcomes
    : Array.from({ length: ev.outcome_count || 2 }, (_, i) => `Исход ${i + 1}`);

  return {
    id:           ev.id,              // number (u64) — для blockchain-операций
    title:        ev.title,
    category:     ev.category || "other",
    status,
    outcomes,
    pools:        ev.pools,
    pool:         ev.total_pool,      // форматированная строка ("1.25 NACKL")
    participants: ev.participant_count,
    deadline,
    deadlineTime,
    coolingUntil,
    coolingUntilTime,
    shares,
    winner:       ev.winner > 0 ? ev.winner : undefined,
    resolved:     ev.resolved,
    cancelled:    ev.cancelled,
    disputed:     ev.disputed,
    isNew:        false,
    createdAt,
    source:       ev.sources,
    sources:      ev.sources,
    conditions:   ev.conditions || "",
    creator:      ev._webCreator ? {...ev._webCreator,address:toSdk3Address(ev.creator),score:Number(ev._webCreator.score)} : toSdk3Address(ev.creator),
    creatorAddress: toSdk3Address(ev.creator),
    opponent:     ev.is_private === true && ev.opponent ? toSdk3Address(ev.opponent) : "",
    fee_percent:  ev.fee_percent,
    // 31.07.2026, Шаг 5 мультитокена: токен события (1=NACKL/2=SHELL/3=USDC).
    // Legacy fallback belongs to the contract getter, never a failed client read.
    bet_token:    ev.bet_token,
    _raw:         ev,                 // оригинальные данные из Rust
  };
}
