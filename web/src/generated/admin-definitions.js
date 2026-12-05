export const ADMIN_CONFIG_GROUPS = [
  {
    title: "Комиссии и залоги (NACKL)",
    items: [
      { key: 1, label: "Залог создателя — Бронза", type: "nano", unitLabel: "NACKL" },
      { key: 2, label: "Залог создателя — Серебро", type: "nano", unitLabel: "NACKL" },
      { key: 3, label: "Залог создателя — Золото", type: "nano", unitLabel: "NACKL" },
      { key: 70, label: "Залог создателя — Даймонд", type: "nano", unitLabel: "NACKL" },
      { key: 4, label: "Комиссия создания события", type: "nano", unitLabel: "NACKL" },
      { key: 9, label: "Комиссия создания частного пари", type: "nano", unitLabel: "NACKL" },
      { key: 10, label: "Минимальная ставка", type: "nano", unitLabel: "NACKL" },
      { key: 11, label: "Максимальная ставка (0 = без лимита)", type: "nano", unitLabel: "NACKL" },
      { key: 40, label: "Комиссия листинга на вторичке", type: "nano", unitLabel: "NACKL" },
    ],
  },
  // 31.07.2026, Шаг 5 мультитокена: те же самые 8 денежных конфигов, что и
  // для NACKL выше, только для SHELL и USDC — те же базовые ключи со сдвигом
  // +1000 (SHELL) / +2000 (USDC), см. _tokenConfigKey в PredictionMarketV5.sol
  // и MULTITOKEN_MAP.md. USDC отображается/вводится с 6 знаками после запятой
  // (decimalsForItem), остальные — с 9, как обычно.
  {
    title: "Комиссии и залоги (SHELL)",
    items: [
      { key: 1001, label: "Залог создателя — Бронза", type: "nano", unitLabel: "SHELL" },
      { key: 1002, label: "Залог создателя — Серебро", type: "nano", unitLabel: "SHELL" },
      { key: 1003, label: "Залог создателя — Золото", type: "nano", unitLabel: "SHELL" },
      { key: 1070, label: "Залог создателя — Даймонд", type: "nano", unitLabel: "SHELL" },
      { key: 1004, label: "Комиссия создания события", type: "nano", unitLabel: "SHELL" },
      { key: 1009, label: "Комиссия создания частного пари", type: "nano", unitLabel: "SHELL" },
      { key: 1010, label: "Минимальная ставка", type: "nano", unitLabel: "SHELL" },
      { key: 1011, label: "Максимальная ставка (0 = без лимита)", type: "nano", unitLabel: "SHELL" },
      { key: 1040, label: "Комиссия листинга на вторичке", type: "nano", unitLabel: "SHELL" },
    ],
  },
  {
    title: "Комиссии и залоги (USDC)",
    items: [
      { key: 2001, label: "Залог создателя — Бронза", type: "nano", unitLabel: "USDC" },
      { key: 2002, label: "Залог создателя — Серебро", type: "nano", unitLabel: "USDC" },
      { key: 2003, label: "Залог создателя — Золото", type: "nano", unitLabel: "USDC" },
      { key: 2070, label: "Залог создателя — Даймонд", type: "nano", unitLabel: "USDC" },
      { key: 2004, label: "Комиссия создания события", type: "nano", unitLabel: "USDC" },
      { key: 2009, label: "Комиссия создания частного пари", type: "nano", unitLabel: "USDC" },
      { key: 2010, label: "Минимальная ставка", type: "nano", unitLabel: "USDC" },
      { key: 2011, label: "Максимальная ставка (0 = без лимита)", type: "nano", unitLabel: "USDC" },
      { key: 2040, label: "Комиссия листинга на вторичке", type: "nano", unitLabel: "USDC" },
    ],
  },
  {
    title: "Проценты",
    items: [
      { key: 5, label: "Доля платформы с выигрышного пула", type: "percent" },
      { key: 65, label: "Комиссия создателя — Бронза", type: "percent" },
      { key: 66, label: "Комиссия создателя — Серебро", type: "percent" },
      { key: 67, label: "Комиссия создателя — Золото", type: "percent" },
      { key: 69, label: "Комиссия создателя — Даймонд", type: "percent" },
      { key: 41, label: "Комиссия площадки на вторичке", type: "percent" },
    ],
  },
  {
    title: "Тайминги",
    items: [
      { key: 12, label: "Таймаут разрешения события", type: "durationDHM" },
      { key: 13, label: "Период «охлаждения» после дедлайна", type: "durationDHM" },
      { key: 14, label: "Время для решения спора", type: "durationDHM" },
      { key: 28, label: "Минимальная длительность события", type: "durationDHM" },
      { key: 29, label: "Максимальная длительность события", type: "durationDHM" },
    ],
  },
  {
    title: "Рейтинг и репутация",
    items: [
      { key: 15, label: "Стартовая репутация", type: "int" },
      { key: 16, label: "Бонус за честное завершение", type: "int" },
      { key: 17, label: "Штраф — обычный resolve", type: "int" },
      { key: 18, label: "Штраф — возврат/отмена", type: "int" },
      { key: 19, label: "Штраф — лёгкое нарушение", type: "int" },
      { key: 20, label: "Штраф — мошенничество", type: "int" },
      { key: 21, label: "Штраф — таймаут", type: "int" },
      { key: 22, label: "Минимальная репутация для создания события", type: "int" },
      { key: 23, label: "Порог уровня «Бронза»", type: "int" },
      { key: 24, label: "Порог уровня «Серебро»", type: "int" },
      { key: 25, label: "Порог уровня «Золото»", type: "int" },
      { key: 68, label: "Порог уровня «Даймонд»", type: "int" },
      { key: 26, label: "Максимум активных событий на создателя", type: "int" },
    ],
  },
  {
    title: "Лимиты текста (символов)",
    items: [
      { key: 30, label: "Максимальная длина заголовка", type: "int" },
      { key: 31, label: "Максимальная длина условий", type: "int" },
      { key: 54, label: "Максимальная длина названия исхода", type: "int" },
      { key: 55, label: "Максимальная длина категории", type: "int" },
      { key: 56, label: "Максимальная длина описания источника", type: "int" },
    ],
  },
  {
    title: "Обслуживание сети",
    items: [
      { key: 57, label: "Порог автопополнения VMSHELL", type: "nano", unitLabel: "VMSHELL" },
      { key: 58, label: "Сумма автопополнения VMSHELL", type: "nano", unitLabel: "VMSHELL" },
      { key: 59, label: "Размер партии авторасчёта выплат (1–8)", type: "int" },
      { key: 61, label: "Лимит получателей в batch-переводе", type: "int" },
      { key: 63, label: "Стартовый баланс нового кошелька", type: "nano", unitLabel: "VMSHELL" },
    ],
  },
  {
    title: "Прочее",
    items: [
      { key: 64, label: "Разрешить скриншоты в приложении (общее для всех)", type: "bool" },
    ],
  },
];
