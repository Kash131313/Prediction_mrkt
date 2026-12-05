// rating.js — Медальные ранги создателей событий (Бронза/Серебро/Золото) +
// комиссия создателя, зависящая от ранга.
//
// Пороги рейтинга и проценты комиссии — НАСТРАИВАЕМЫЙ конфиг контракта
// (PM5.sol: CFG_RATING_THRESHOLD_BRONZE=23/SILVER=24/GOLD=25 и
// CFG_CREATOR_FEE_BRONZE=65/SILVER=66/GOLD=67; администратор меняет их через
// "Меню администратора → Конфиги"). Раньше пороги ранга были захардкожены в
// двух местах (market-main.js и market-event.js, по 250/500/750, с
// несуществующим 4-м уровнем "Легенда" сверху) — цифры не совпадали с
// реальными настройками контракта (по умолчанию 400/600/800), из-за чего,
// например, рейтинг 500 ошибочно показывался как "Золото" вместо "Бронза".
// Теперь единственный источник истины — реальные значения из блокчейна.
import { invoke } from "./tauri-mock.js";

// Дефолты — те же значения, что _initDefaults() в PredictionMarketV5.sol на момент деплоя.
// Используются как временная подстановка, пока loadRatingThresholds() не получит ответ
// от сети (и как отказоустойчивый резерв, если сеть недоступна).
let thresholds = { silver: 600, gold: 800, diamond: 0 };
let ratingDefault = 500;
let loaded = false;




// 10.11.2026: четыре ранга. Даймонд включается, когда задан порог 68 (> 0).
function getRankKey(score) {
  const s = score || 0;
  if (thresholds.diamond > 0 && s >= thresholds.diamond) return "diamond";
  if (s >= thresholds.gold) return "gold";
  if (s >= thresholds.silver) return "silver";
  return "bronze";
}

const RANK_INFO = {
  diamond: { emoji: "💎", label: "Даймонд", color: "#7fdbff" },
  gold:   { emoji: "🥇", label: "Золото",  color: "#ffc107" },
  silver: { emoji: "🥈", label: "Серебро", color: "#b0bec5" },
  bronze: { emoji: "🥉", label: "Бронза",  color: "#cd7f32" },
};

export function getRank(score) {
  return RANK_INFO[getRankKey(score)];
}

// Подтягивает реальные пороги рейтинга и дефолт (ключи конфига 23/24/25 и 15)
// из блокчейна и кеширует в памяти на время сессии — экран событий может
// отрисовывать десятки карточек с рангами, незачем запрашивать сеть на
// каждую. renderFn (если передан) вызывается один раз после успешной
// загрузки, чтобы перерисовать уже показанные ранги, если админ поменял
// пороги по умолчанию.
export async function loadRatingThresholds(renderFn) {
  if (loaded) return;
  try {
    const entries = await invoke("get_market_config_values", { keys: [15, 24, 25, 68] });
    const byKey = {};
    for (const e of entries || []) byKey[e.key] = Number(e.value);
    const diamond = byKey[68] || 0;
    if (byKey[24] > 0 && byKey[25] > byKey[24] && (!diamond || diamond > byKey[25])) {
      thresholds = { silver: byKey[24], gold: byKey[25], diamond };
      if (byKey[15] > 0) ratingDefault = byKey[15];
      loaded = true;
      if (renderFn) renderFn();
    }
  } catch {
    // Сеть недоступна — остаёмся на дефолтах, ничего не ломаем.
  }
}

// Комиссия создателя события больше не выбирается им вручную — это
// фиксированный процент по рангу (CFG_CREATOR_FEE_BRONZE/SILVER/GOLD).
// Подтягивается и кешируется тем же способом, что и пороги рейтинга.


// Процент комиссии, который контракт присвоит событию, если создатель
// включит wantsFee при данном рейтинге score.


// Эффективный рейтинг создателя для расчёта ранга/комиссии ДО создания им
// первого события. У пользователя, который ещё ни разу не создавал событие,
// записи CreatorStats в контракте физически ещё нет — getCreatorStats вернёт
// reputation: 0, хотя сам контракт при первом createEvent подставит
// CFG_RATING_DEFAULT (см. PredictionMarketV5.sol createEvent — creatorStats
// заводится с этим значением только в момент первого вызова). Чтобы экран
// создания события показывал именно то число, которое реально применит
// контракт, здесь воспроизводится то же правило.
export function effectiveRating(creatorStats) {
  if (!creatorStats || creatorStats.events_total === 0) return ratingDefault;
  return creatorStats.reputation;
}

export function applyProfileRating(entries){const v=Object.fromEntries(entries.map(e=>[e.key,Number(e.value)]));const diamond=v[68]||0;if(!(v[24]>0&&v[25]>v[24]&&(!diamond||diamond>v[25])&&v[15]>0))throw Error('PROFILE_RATING');thresholds={silver:v[24],gold:v[25],diamond};ratingDefault=v[15];loaded=true;}
