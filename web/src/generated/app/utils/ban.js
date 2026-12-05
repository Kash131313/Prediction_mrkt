// ban.js — единая точка проверки бана пользователя маркета.
//
// Бан хранится в PM5 (setMarketBan/clearMarketBan). Запрещено новое участие;
// доступность выходов определяется фактическим кодом контракта.
// Здесь читаем статус и показываем ограничения в интерфейсе.
// Market viewing remains available. Its mutations use the actual contract
// capability; unknown status does not authorize a payment. Other sections keep
// their existing rules until their separate review.
import { invoke } from "./tauri-mock.js";
import { marketBanDecision } from './market-ban-policy.js';


// Кэш на время сессии экрана — чтобы не дёргать сеть на каждый переход.
let _cache = null; // { banned, permanent, temp_ban_until, reason } | null
let readGeneration=0;

/** Прочитать статус бана текущего кошелька. force=true — игнорировать кэш. */
export async function refreshBanStatus(force = false) {
  if (_cache && !force) return _cache;
  const turn=++readGeneration;
  let result=null;
  try {
    const info = await invoke("get_wallet_info");
    const addr = info?.address || "";
    if (!addr) { if(turn===readGeneration)_cache=null;return null; }
    const st = await invoke("get_market_ban_status", { pnAddress: addr });
    if(marketBanDecision(st,'maintenance')==='MARKET_BAN_UNAVAILABLE')throw Error('MARKET_BAN_UNAVAILABLE');
    result = {
      banned:         !!st?.banned,
      permanent:      !!st?.permanent,
      temp_ban_until: Number(st?.temp_ban_until || 0),
      reason:         st?.reason || "",
      ban_policy_version: st?.ban_policy_version === 1 ? 1 : 0,
    };
  } catch {
    result = null;
  }
  if(turn===readGeneration)_cache=result;
  return result;
}

/** Синхронно вернуть уже загруженный статус (или null, если ещё не грузили). */


/** Сбросить кэш (например, после выхода/смены кошелька). */


/** Человекочитаемая дата конца временного бана. */




/** Короткий баннер для главного экрана. Пустая строка, если бана нет. */


/**
 * Полноэкранная заглушка при входе в закрытый раздел.
 * opts.withWallet=true — показать кнопку «Открыть кошелёк» (для раздела маркета,
 * т.к. кошелёк открывается изнутри него).
 */

