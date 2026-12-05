// Автоблокировка кошелька при бездействии (11.11.2026). Пользователь выбирает время в Настройках.
// Хранится в этом браузере отдельно для каждого кошелька. 0 — не блокировать (только при закрытии вкладки).
// Переводы, ставки и обмен всё равно каждый раз просят пароль, поэтому «Никогда» не открывает доступ к деньгам.
export const AUTO_LOCK_OPTIONS = Object.freeze([5, 10, 15, 30, 60, 0]);
export const AUTO_LOCK_DEFAULT = 15;
const key = address => '4all_auto_lock_minutes::' + String(address || '').toLowerCase();

export function readAutoLockMinutes(address, storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(key(address));
    const value = raw === null || raw === undefined ? NaN : Number(raw);
    return AUTO_LOCK_OPTIONS.includes(value) ? value : AUTO_LOCK_DEFAULT;
  } catch { return AUTO_LOCK_DEFAULT; }
}

export function writeAutoLockMinutes(address, minutes, storage = globalThis.localStorage) {
  const value = Number(minutes);
  if (!address || !AUTO_LOCK_OPTIONS.includes(value)) throw Error('AUTO_LOCK_VALUE');
  storage.setItem(key(address), String(value));
  return value;
}

// Миллисекунды до блокировки; Infinity — не блокировать.
export const autoLockLimitMs = minutes => minutes > 0 ? minutes * 60_000 : Infinity;

export function autoLockLabel(minutes, en) {
  if (!minutes) return en ? 'Never' : 'Никогда';
  if (minutes === 60) return en ? '1 hour' : '1 час';
  return en ? `${minutes} min` : `${minutes} мин`;
}
