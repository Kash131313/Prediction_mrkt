// wallet-identity.js — адрес АКТИВНОГО кошелька, в памяти на время работы
// вкладки (не в localStorage — сам адрес не секрет, но переменная нужна
// только чтобы синхронно строить ключи localStorage, привязанные к
// конкретному кошельку, без похода в Rust через invoke на каждое обращение).
//
// 17.08.2026: до этой правки кэш мессенджера (контакты/переписка/настройки
// перевода диалогов/состояние групп) хранился под общими на всё приложение
// ключами localStorage — при выходе из одного кошелька и входе в другой (или
// просто при наличии нескольких кошельков на одном телефоне) один кошелёк
// видел контакты и расшифрованный текст переписки другого. Теперь ключ
// строится с явной привязкой к адресу — walletScopedKey().
//
// Кто вызывает setCurrentWalletAddress(): notifications.js (initNotificationService,
// на самом старте приложения) и wallet-dashboard.js (при каждом входе на
// главный экран кошелька — то есть сразу после создания/восстановления/
// переключения кошелька, единственная точка, куда ведут все эти пути).
let currentWalletAddress = "";

export function setCurrentWalletAddress(address) {
  const next=address||"";
  if(next===currentWalletAddress)return;
  currentWalletAddress=next;
  if(typeof window!=="undefined" && typeof Event==="function")window.dispatchEvent?.(new Event("wallet-identity-changed"));
}

export function getCurrentWalletAddress() {
  return currentWalletAddress;
}

// Строит ключ localStorage, привязанный к текущему кошельку. Если адрес ещё
// не установлен (короткое окно в начале запуска приложения, до первого
// get_wallet_info) — возвращает исходный ключ без изменений: аварийный
// запасной вариант (например, счётчик непрочитанных в нижнем меню на секунду
// покажет 0 вместо реального числа), а не тихая потеря или подмена данных.
export function walletScopedKey(baseKey) {
  return currentWalletAddress ? `${baseKey}::${currentWalletAddress}` : baseKey;
}
