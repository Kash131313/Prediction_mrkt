// Сверка часов устройства с сервером (11.11.2026).
// Запросы в сеть и подписи операций используют время устройства. Если часы сбиты,
// сеть отклоняет их (TVM 52 — защита от повторов, истёкшие операции живут 30 секунд).
// Сайт не подменяет время, а честно говорит человеку, что часы надо исправить.
// Источник — заголовок Date нашего сайта: запрос HEAD не перехватывает приложение (sw.js).
export const CLOCK_LIMIT_MS = 20_000;
let state = { checked: false, skewMs: 0 };
const listeners = new Set();

export async function checkDeviceClock({ fetchImpl = fetch, now = Date.now, url = '/manifest.webmanifest' } = {}) {
  try {
    const start = now();
    const response = await fetchImpl(url, { method: 'HEAD', cache: 'no-store', credentials: 'omit', redirect: 'error' });
    const end = now();
    const server = Date.parse(response.headers.get('date') || '');
    // Заголовок Date точен до секунды: берём середину секунды и середину запроса.
    if (Number.isFinite(server) && end - start <= 10_000) {
      state = { checked: true, skewMs: Math.round((start + end) / 2 - (server + 500)) };
      for (const listener of listeners) listener(state);
    }
  } catch { /* Нет связи — промолчим: о сети скажут другие сообщения. */ }
  return state;
}

export const clockWrong = (s = state) => s.checked && Math.abs(s.skewMs) > CLOCK_LIMIT_MS;
export function onClockChange(listener) { listeners.add(listener); return () => listeners.delete(listener); }

export function clockMessage(lang = 'ru', s = state) {
  const minutes = Math.max(1, Math.round(Math.abs(s.skewMs) / 60_000)), h = Math.floor(minutes / 60), m = minutes % 60;
  const behind = s.skewMs < 0;
  if (lang === 'en') {
    const amount = [h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ');
    return `The time on this device is wrong: the clock is ${behind ? 'behind' : 'ahead'} by ${amount}. The network rejects wallet operations because of this. Turn on automatic (network) date and time in the device settings, then come back to the site.`;
  }
  const amount = [h && `${h} ч`, m && `${m} мин`].filter(Boolean).join(' ');
  return `На устройстве неверное время: часы ${behind ? 'отстают' : 'спешат'} на ${amount}. Из-за этого сеть отклоняет операции кошелька. Включите в настройках устройства «Дата и время сети» (автоматически) и вернитесь на сайт.`;
}
