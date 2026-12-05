// smart-poll.js — «умный» polling вместо WebSocket.
//
// Почему polling, а не WebSocket: GraphQL-сервер ноды Acki Nacki (gql-server)
// работает только на чтение и НЕ поддерживает подписки/WebSocket — проверено и
// подтверждено официальной документацией.
// Поэтому единственный рабочий способ real-time для блокчейн-данных — опрос.
//
// «Умный» — чтобы не грузить лишнего (батарея/трафик телефона):
//  1) опрашиваем только пока экран-владелец реально открыт (getCurrentScreen)
//     И приложение на переднем плане (document.visibilityState === "visible");
//  2) сначала дёшево спрашиваем marker() — id последней транзакции; полную
//     (тяжёлую) перезагрузку onChange() запускаем ТОЛЬКО если маркер изменился.
//
// Кнопка «Обновить» на экранах остаётся запасным вариантом (если сеть отвалилась).

import { getCurrentScreen } from "./router.js";

/**
 * @param {object}   o
 * @param {string}   o.ownerScreen  имя экрана-владельца (как в registerScreen); опрос
 *                                   сам останавливается навсегда, когда экран сменился —
 *                                   так setInterval не «утекает» при навигации.
 * @param {Function} o.marker       async () => string — дешёвый маркер (id последней транзакции)
 * @param {Function} o.onChange     () => void — что делать, когда маркер изменился (перезагрузка)
 * @param {number}   [o.intervalMs] период опроса, по умолчанию 5000 мс
 * @returns {Function} stop() — остановить опрос вручную (обычно не нужно — см. ownerScreen)
 */
export function startSmartPoll({ ownerScreen, marker, onChange, intervalMs = 5000, enabled = () => true }) {
  let lastMarker = null;  // null — базовое значение ещё не зафиксировано
  let stopped = false;
  let inFlight = false;

  async function checkOnce() {
    if (stopped || !enabled()) return;
    // Ушли с экрана-владельца (навигация внутри приложения) — стоп навсегда.
    if (getCurrentScreen() !== ownerScreen) { stop(); return; }
    // Приложение свёрнуто (кнопка «Домой») — пауза, но опрос не убиваем:
    // при возврате на передний план onVisible ниже сразу его продолжит.
    if (document.visibilityState !== "visible") return;
    if (inFlight) return; // прошлый запрос ещё не вернулся — пропускаем тик
    inFlight = true;
    try {
      const m = await marker();
      // A response can arrive after stop(), navigation or backgrounding.
      if (stopped) return;
      if (getCurrentScreen() !== ownerScreen) { stop(); return; }
      if (document.visibilityState !== "visible") return;
      if (lastMarker !== null && m !== lastMarker) {
        onChange();
      }
      lastMarker = m;
    } catch {
      // Сеть недоступна — тихо ждём следующий тик, ничего не ломаем.
    } finally {
      inFlight = false;
    }
  }

  const timer = setInterval(checkOnce, intervalMs);
  // Зафиксировать базовый маркер сразу (не ждать первые intervalMs), но через
  // setTimeout(0), а НЕ синхронно: startSmartPoll вызывается внутри render-функции
  // экрана, а роутер (router.js) выставляет currentScreen ТОЛЬКО после render.
  // Синхронный вызов checkOnce увидел бы ещё «предыдущий» экран, решил бы что мы
  // ушли, и сразу вызвал stop() — polling бы не запустился. Отложенный вызов
  // срабатывает уже после того, как navigateTo выставил currentScreen.
  const initialTimer = setTimeout(checkOnce, 0);

  // Возврат приложения на передний план — немедленная проверка, не дожидаясь тика.
  const onVisible = () => { if (document.visibilityState === "visible") checkOnce(); };
  document.addEventListener("visibilitychange", onVisible);

  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    clearTimeout(initialTimer);
    document.removeEventListener("visibilitychange", onVisible);
  }

  return stop;
}
