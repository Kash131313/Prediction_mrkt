import { termsHtml } from './onboarding.js';
// i18n.js — Модуль локализации (переводы)
// Поддерживает русский и английский языки

const translations = {
  ru: {
    // Навигация
    navBack: "Назад",

    // Экран приветствия
    welcomeTitle: "Добро пожаловать в #4ALL!",
    welcomeDesc: "Платформа #4ALL — это маркет для создания и предсказаний событий + защищённый мессенджер на блокчейне Acki Nacki.",
    welcomeFeature1: "Маркет предсказаний — создавайте события и делайте ставки на исходы",
    welcomeFeature2: "Переписка — сообщения и вложения шифруются на устройстве",
    welcomeFeature3: "Ваши ключи хранятся только на устройстве",
    welcomeRulesNotice: "До настройки доступа прочитайте и примите условия. Затем создайте или восстановите кошелёк.",
    welcomeRulesLocation: "Настройки → Правила и условия",
    welcomeNext: "Продолжить",

    // Splash
    splashLoading: "Загрузка...",

    // Выбор языка
    langTitle: "Выберите язык",
    langSubtitle: "Choose language",
    langHint: "Язык можно изменить в настройках в любое время.",
    langSaveError: "Не удалось сохранить язык. Попробуйте ещё раз.",
    langSaving: "Сохраняем…",

    // Правила
    rulesTitle: "Правила и условия",
    rulesAccept: "Подтверждаю",
    rulesCheckboxLabel: "Я ознакомился с правилами и условиями и принимаю их",
    rulesBack: "← Назад",
    rulesText: termsHtml("ru"),

    // PIN
    pinCreateTitle: "Создайте PIN",
    pinCreateSubtitle: "Ровно 4 цифры для входа в приложение",
    pinConfirmTitle: "Повторите PIN",
    pinConfirmSubtitle: "Введите PIN ещё раз для подтверждения",
    pinMismatch: "PIN не совпадают. Попробуйте снова",
    appLoginTitle: "Вход в #4ALL",
    pinEnterTitle: "Введите PIN",
    pinEnterSubtitle: "Для входа в приложение",
    pinWrong: "Неверный PIN",
    pinLocked: "Слишком много попыток. Подождите",
    pinLockedSeconds: "сек.",

    // Кодовая фраза (бывший «Секретный вопрос»)
    secretTitle: "Кодовая фраза",
    secretSubtitle: "Нужна для сброса PIN. Это не 12 резервных слов кошелька. Запишите её отдельно в безопасном месте.",
    secretAnswerPlaceholder: "Придумайте кодовую фразу",
    secretRepeat: "Повторите кодовую фразу",
    secretMismatch: "Фразы не совпадают. Введите их заново.",
    secretSave: "Сохранить",
    secretEmpty: "Введите кодовую фразу",
    secretSameAsCurrent: "Новая кодовая фраза должна отличаться от текущей",
    secretPhraseHint: "Придумайте отдельную фразу, которую другим трудно угадать. Не используйте 12 резервных слов кошелька. Запишите её в безопасном месте.",

    // Биометрия
    bioTitle: "Вход по отпечатку",
    bioSubtitle: "Хотите использовать отпечаток пальца для быстрого входа?",
    bioEnable: "Включить",
    bioSkip: "Позже",

    // Главный экран
    mainMarket: "Маркет",
    mainChat: "Чат",
    mainSettings: "Настройки",
    mainIntroduction: "Рынок прогнозов на блокчейне Acki Nacki.",
    mainDescription: "Делайте ставки на события и зарабатывайте на своих.",
    networkWorking: "Блокчейн",
    networkUnavailable: "Сеть не отвечает",
    networkChecking: "Проверяем сеть…",
    networkWorkingHint: "Соединение установлено",
    networkUnknown: "Сеть не подтверждена",
    networkUnknownHint: "Нет свежих данных. Это не подтверждает остановку всей сети.",
    serverUnknown: "Связь с сервером не подтверждена",
    serverUnknownHint: "Обновите статус или проверьте соединение.",
    networkUnavailableHint: "Нет свежего подтверждения от блокчейна",
    networkCheckingHint: "Секунду, идёт проверка блокчейна",
    networkTps: "TPS сети",
    networkLastBlock: "Последний блок",
    networkWindow: "среднее за {seconds} сек.",
    serverConnected: "Сервер",
    serverUnavailable: "Сервер недоступен",
    serverChecking: "Проверяем сервер…",
    serverConnectedHint: "Соединение установлено",
    serverUnavailableHint: "Мессенджер и обновления могут быть недоступны",
    serverCheckingHint: "Секунду, идёт проверка",
    updateWhatsNew: "Что нового",
    updateOptional: "Доступна новая версия. Можно обновить позже.",
    updateUntrusted: "Подлинность обновления не подтверждена. Установка запрещена.",
    updateChanged: "Условия обновления изменились. Повторите проверку перед загрузкой.",
    updateStorageError: "Не удалось сохранить файл обновления. Повторите попытку.",
    updateNoSpace: "Недостаточно места для обновления. Освободите память и повторите попытку.",
    updateCacheBusy: "Завершите установку уже скачанного обновления и повторите попытку.",
    updateInvalidFile: "Файл обновления повреждён или несовместим. Установка запрещена.",
    updateRetryError: "Не удалось завершить обновление. Проверьте соединение и повторите попытку.",
    updateCheckConnectionError: "Не удалось связаться с сервером. Повторим автоматически.",
    updateOpenInstaller: "Открыть установщик снова",
    updateInstallingMac: "Установка и перезапуск…",

    // Настройки
    settingsTitle: "Настройки",
    settingsSecurity: "Безопасность",
    settingsChangePin: "Изменить основной PIN",
    settingsChangeBackupPin: "Изменить запасной PIN",
    settingsChangeSecret: "Изменить кодовую фразу",
    settingsLanguage: "Язык",
    settingsRules: "О платформе",
    settingsBiometrics: "Биометрия",
    settingsActionBiometrics: "Биометрия для действий",
    settingsActionBiometricToggle: "Подтверждать действия отпечатком / Face ID",
    settingsActionBiometricSetup: "Настройте на телефоне",
    settingsActionBiometricSetupHint: "Сначала добавьте отпечаток пальца или Face ID в настройках телефона.",
    settingsActionBiometricHint: "Заменяет ввод пароля при переводах, ставках, обмене, в мессенджере и других защищённых действиях. PIN для входа настраивается отдельно.",
    settingsActionBiometricTitle: "Подтверждение действий",
    settingsActionBiometricPasswordHint: "Введите пароль один раз. Устройство сохранит его в защищённом виде и будет выдавать только после проверки биометрии.",
    settingsActionBiometricPassword: "Пароль кошелька",
    settingsActionBiometricEnterPassword: "Введите пароль кошелька",
    settingsActionBiometricEnable: "Включить",
    settingsActionBiometricConfirm: "Подтвердите на телефоне…",
    settingsBiometricToggle: "Отпечаток пальца / Face ID",
    settingsBiometricChecking: "Проверка...",
    settingsBiometricSetup: "Не настроено",
    settingsBiometricSetupHint: "Добавьте отпечаток или Face ID в Настройках телефона → Вход через Face ID и код. Или просто используйте PIN.",
    settingsBiometricAvailableHint: "Телефон сам выбирает метод входа (отпечаток или распознавание лица) — в зависимости от того, что настроено в Настройках телефона. Можно всегда войти по PIN.",

    // Биометрия при входе
    bioLoginBtn: "Войти по биометрии",
    bioLoginBtnFingerprint: "👆 Войти по отпечатку",
    bioLoginBtnFace: "👤 Войти по Face ID",
    bioAuthReason: "Вход в #4ALL",
    bioFailed: "Биометрия не прошла. Повторите попытку.",

    // Выбор метода биометрии (не используется в UI, сохранено для совместимости)
    bioMethodLabel: "Способ входа",
    bioMethodFingerprint: "👆 Отпечаток пальца",
    bioMethodFace: "👤 Face ID",

    // Заблокированные вкладки
    tabLockedTitle: "Раздел заблокирован",
    tabLockedMsg: "Для доступа примите Правила и условия использования.",
    tabLockedLocation: "Нажмите «Правила» в верхней части экрана",

    // Вкладки (когда разблокированы — заглушка)
    tabMarketTitle: "Маркет предсказаний",
    tabMarketHint: "В разработке — Этап 2",
    tabChatTitle: "Защищённый мессенджер",
    tabChatHint: "В разработке — Этап 3",

    // Мессенджер — экраны
    messengerTitle:              "Сообщения",
    messengerNewChat:            "Новый чат",
    messengerNoChats:            "Нет диалогов",
    messengerNoChatsHint:        "Нажмите ✏️ чтобы начать новый чат",
    messengerNewDlgTitle:        "Новый диалог",
    messengerNewDlgHint:         "Введите адрес SDK 3.0 или wallet name получателя",
    messengerNewDlgSearch:       "Найти",
    messengerGroupSearch:        "Поиск по названию группы",
    messengerGroupSearchEmpty:   "Группы не найдены",
    groupPrivate:                "Частная",
    groupPublic:                 "Открытая",
    groupPrivateHint:            "Не видна в поиске, вход только по приглашению",
    groupPublicHint:             "Видна в поиске, вступление после одобрения",
    groupNameRules:              "Название: 2–30 символов, только A–Z, a–z, 0–9, - и _. Регистр имеет значение.",
    groupMineSection:            "Ваши группы",
    groupPublicSection:          "Открытые группы",
    groupMembersCount:           "Участников",
    groupSendJoinRequest:        "Подать заявку",
    groupJoinRequestSent:        "Заявка отправлена",
    groupSendingRequest:         "Отправляем...",
    groupSearchMin:              "Введите минимум 2 символа для поиска открытых групп.",
    groupPrivateSearchHidden:    "Частные группы других пользователей не отображаются в поиске.",
    groupSettings:               "Настройки группы",
    groupSave:                   "Сохранить",
    groupSaving:                 "Сохраняем...",
    groupJoinRequests:           "Заявки на вступление",
    groupNoJoinRequests:         "Новых заявок нет.",
    groupPrivateNoRequests:      "Частные группы не принимают заявки.",
    groupAccept:                 "Принять",
    groupAccepting:              "Принимаем...",
    groupReject:                 "Отклонить",
    groupAddMember:              "Добавить участника",
    groupLeave:                  "Выйти из группы",
    groupDelete:                 "Удалить группу",
    messengerTypePlaceholder:    "Сообщение...",
    messengerLoading:            "Загрузка...",
    messengerSending:            "Отправка...",
    messengerUnlockTitle:        "Введите пароль кошелька для чтения сообщений",
    messengerPasswordPh:         "Пароль",
    messengerUnlock:             "Разблокировать",
    messengerEncrypted:          "[зашифровано]",
    messengerYou:                "Вы",
    messengerContact:            "Собеседник",
    messengerNotFound:           "Пользователь не найден",
    messengerEmpty:              "Начните переписку — отправьте первое сообщение",
    messengerSelf:               "Нельзя написать самому себе",
    messengerNeedWallet:         "Сначала создайте кошелёк",
    messengerNeedDeploy:         "Сначала зарегистрируйтесь в сети (кошелёк → Записать в блокчейн)",
    messengerDialogBlocked:      "Диалог заблокирован на стороне контракта",
    messengerFileLabel:          "Файл",
    messengerDownloadFile:       "Скачать",
    messengerDownloadingFile:    "Скачивание...",
    messengerOpenFile:           "Открыть",
    messengerUploadingFile:      "Загрузка файла...",
    messengerFileTooLarge:       "Файл слишком большой. Лимит: 50 МБ",
    messengerAttachFile:         "Прикрепить файл",
    messengerTranslateWithGoogle:"Перевести с Google",
    messengerShowOriginal:       "Показать оригинал",
    messengerTranslating:        "Перевод…",
    messengerTranslationDownloadHint: "При первом переводе может загрузиться языковая модель (около 30 МБ).",
    messengerTranslatedByGoogle: "Переведено Google",
    messengerTranslationUnavailable: "Перевод на этот язык пока недоступен.",
    messengerTranslationLanguageUnknown: "Не удалось определить язык сообщения.",
    messengerTranslationChooseSource: "Не удалось определить язык. Выберите язык оригинала:",
    messengerTranslationSourceLabel: "Язык оригинала",
    messengerTranslationTranslateAs: "Перевести",
    messengerTranslationTooLong: "Сообщение слишком длинное для перевода.",
    messengerDialogTranslationOn: "Перевод диалога: вкл",
    messengerDialogTranslationOff: "Перевод диалога",
    messengerDialogHideOriginal: "Скрыть оригинал",
    messengerDialogShowOriginal: "Показать оригинал",
    messengerVoiceMessage: "Голосовое сообщение",
    messengerVoiceRecord: "Записать голосовое сообщение",
    messengerVoiceRecording: "Запись",
    messengerVoiceStop: "Стоп",
    messengerVoiceCancel: "Отмена",
    messengerVoiceDelete: "Удалить",
    messengerVoiceReady: "Голосовое сообщение готово к отправке.",
    messengerVoiceSending: "Шифруем и отправляем голосовое сообщение…",
    messengerVoicePermissionDenied: "Для записи разрешите приложению доступ к микрофону.",
    messengerVoiceRecordingFailed: "Не удалось начать запись. Проверьте микрофон и попробуйте ещё раз.",
    messengerVoiceTooShort: "Запись слишком короткая. Попробуйте ещё раз.",
    messengerVoicePlay: "Воспроизвести голосовое сообщение",
    messengerVoiceProgress: "Позиция воспроизведения",
    messengerVoicePlaybackFailed: "Не удалось загрузить или воспроизвести голосовое сообщение.",
    messengerTranslationFailed:  "Не удалось загрузить языковую модель Google. Проверьте интернет и нажмите «Перевести» ещё раз.",
    messengerTranslationSameLanguage: "Сообщение уже написано на выбранном языке.",
    messengerChatActions: "Действия с диалогом",
    messengerSelectMessages: "Выбрать сообщения",
    messengerClearDialog: "Удалить все сообщения",
    messengerSelectMessage: "Выбрать сообщение",
    messengerDeselectMessage: "Снять выбор сообщения",
    messengerCancelSelection: "Отменить выбор",
    messengerSelected: "выбрано",
    messengerSelectAll: "Выбрать все",
    messengerDeselectAll: "Снять все",
    messengerDeleteSelected: "Удалить выбранные",
    messengerDeleteSelectedTitle: "Удалить выбранные сообщения?",
    messengerDeleteSelectedHint: "Будет удалено сообщений:",
    messengerDeleteAllTitle: "Удалить все сообщения?",
    messengerDeleteAllHint: "Вся видимая история этого диалога будет удалена с вашего устройства.",
    messengerDeleteOnlyForMe: "Обычные сообщения исчезнут только у вас. Эфемерные сообщения по правилам режима могут удалиться у обоих.",
    messengerUnlockBeforeDelete: "Сначала разблокируйте диалог.",
    messengerDeleting: "Удаляем...",
    messengerDelete: "Удалить",
    messengerCancel: "Отмена",
    messengerNothingToDelete: "В этом диалоге нет сообщений для удаления.",

    // Безопасность — проверка кодовой фразы
    securityVerifyTitle: "Подтверждение",
    securityVerifySubtitle: "Введите вашу кодовую фразу для продолжения",
    securityAnswerPlaceholder: "Кодовая фраза...",
    securityVerifyBtn: "Подтвердить",
    securityWrongAnswer: "Неверная кодовая фраза",

    // Смена PIN
    changePinTitle: "Новый PIN",
    changePinSubtitle: "Введите новый основной PIN (4 цифры)",
    changePinSuccess: "PIN успешно изменён",
    changeBackupPinTitle: "Новый запасной PIN",
    changeBackupPinSubtitle: "Введите новый запасной PIN (4 цифры)",
    changeBackupPinSuccess: "Запасной PIN успешно изменён",

    // Смена кодовой фразы
    changeSecretTitle: "Новая кодовая фраза",
    changeSecretSuccess: "Кодовая фраза обновлена",

    // Кошелёк — выбор
    walletChoiceTitle: "Кошелёк",
    walletChoiceSubtitle: "PrivateNote — ваш личный смарт-контракт в блокчейне",
    walletCreate: "Создать новый",
    walletCreateHint: "Сгенерировать новые ключи",
    walletRestore: "Войти в существующий",
    walletRestoreHint: "Использовать seed-фразу",

    // Кошелёк — восстановление
    walletRestoreTitle: "Восстановление кошелька",
    walletRestoreSubtitle: "Введите 12 слов seed-фразы через пробел",
    walletRestorePlaceholder: "слово1 слово2 слово3 ... слово12",
    walletRestoreBtn: "Восстановить",
    walletSeedInvalid: "Seed-фраза должна содержать ровно 12 слов",

    // Кошелёк — пароль
    walletPasswordTitle: "Пароль кошелька",
    walletPasswordSubtitle: "Запрашивается при каждом входе в раздел Кошелёк и при значимых операциях",
    walletPasswordPlaceholder: "Придумайте пароль (4–30 символов)",
    walletPasswordConfirmPlaceholder: "Повторите пароль",
    walletPasswordMismatch: "Пароли не совпадают",
    walletPasswordTooShort: "Минимум 4 символа",
    walletPasswordSave: "Сохранить и продолжить",

    // Кошелёк — пополнение и деплой
    walletFundTitle: "Пополните кошелёк",
    walletFundSubtitle: "Отправьте минимум 10 SHELL на этот адрес из официального кошелька Ackinacki",
    walletCopyAddress: "📋 Копировать адрес",
    walletAddressCopied: "✓ Скопировано!",
    walletDeployBtn: "Я отправил → Проверить",
    walletDeploying: "Деплой PrivateNote...",
    walletDeploySuccess: "✅ Кошелёк активен!",
    walletDeploySuccessHint: "Теперь можно использовать Маркет и Мессенджер",
    walletGoToDashboard: "Перейти в кошелёк",
    walletFundSkip: "Пропустить (позже)",

    // Кошелёк — вход
    walletEnterTitle: "Введите пароль кошелька",
    walletEnterBtn: "Войти",
    walletWrongPassword: "Неверный пароль",

    // Кошелёк — дашборд
    walletDashTitle: "Кошелёк",
    walletMyAddress: "Мой адрес",
    walletBalances: "Балансы",
    walletTransferBtn: "💸 Перевести",
    walletTopupBtn: "📥 Пополнить",
    walletSeedBtn: "👁 Seed",
    walletNotDeployed: "⚠️ Кошелёк не зарегистрирован",
    walletNotDeployedHint: "Нажмите кнопку ниже, чтобы записать кошелёк в блокчейн. Это бесплатно.",
    walletActivate: "Зарегистрировать",

    // Кошелёк — перевод
    walletTransferTitle: "Перевод",
    walletRecipientPlaceholder: "dapp_id::account_id или WalletName",
    walletTokenLabel: "Токен",
    walletAmountPlaceholder: "Сумма",
    walletAvailable: "Доступно",
    walletFeeLabel: "Сетевой сбор",
    walletFeeValue: "~0.01 SHELL",
    walletConfirmTransfer: "Подтвердить перевод",
    walletIrreversible: "⚠️ Перевод необратим. Проверь адрес получателя.",
    walletTransferSuccess: "✅ Перевод отправлен",
    // 17.08.2026: кнопка "Перевести" на экране перевода — раньше был просто
    // текст в HTML, английский вариант подхватывался автопереводчиком
    // (utils/ui-localizer.js) вслепую по точному совпадению текста узла. Слово
    // "Перевести" неоднозначно — тем же словом подписана кнопка "Перевести [текст]"
    // в переводчике сообщений мессенджера (messengerTranslationTranslateAs), и
    // именно её английский вариант ("Translate") побеждал в поиске, потому что
    // t()-ключи проверяются раньше словаря ui-localizer.js (см. translateKnownUiText
    // в этом файле). Явный ключ снимает неоднозначность раз и навсегда.
    walletTransferSubmit: "Перевести",

    // Кошелёк — пополнение
    walletTopupTitle: "Пополнить",
    walletTopupHint: "Отправь NACKL, SHELL или USDC на этот адрес через официальный кошелёк Ackinacki. Средства появятся автоматически.",

    // Кошелёк — seed-фраза
    walletSeedTitle: "Seed-фраза",
    walletSeedWarning: "Кто знает эти 12 слов — контролирует кошелёк. Никому не сообщай. Не делай скриншот.",
    walletSeedShowBtn: "Показать seed-фразу",
    walletSeedHide: "Скрыть",
    walletSeedCopy: "📋 Копировать",
    walletSeedCopied: "✓ Скопировано!",
    walletSeedConfirmMsg: "Убедись, что никто не видит экран.",
    walletSeedConfirmBtn: "Показать",
    walletSeedCancel: "Отмена",

    // Автообновление
    updateAvailable: "🔄 Доступно обновление",
    updateLater: "Позже",
    updateNow: "Обновить",
    updateDownloading: "⏳ Скачивание...",
    updateForced: "Для продолжения обновите приложение.",
  },

  en: {
    navBack: "Back",

    welcomeTitle: "Welcome to #4ALL!",
    welcomeDesc: "#4ALL is a market for creating and predicting events, plus a secure messenger on the Acki Nacki blockchain.",
    welcomeFeature1: "Prediction Market — create events and bet on outcomes",
    welcomeFeature2: "Messaging — messages and attachments are encrypted on your device",
    welcomeFeature3: "Your keys stay only on your device",
    welcomeRulesNotice: "Read and accept the terms before setting up access. Then create or restore your wallet.",
    welcomeRulesLocation: "Settings → Rules & Instructions",
    welcomeNext: "Continue",

    splashLoading: "Loading...",

    langTitle: "Choose your language",
    langSubtitle: "Choose language",
    langHint: "You can change the language in Settings at any time.",
    langSaveError: "Could not save the language. Please try again.",
    langSaving: "Saving…",

    rulesTitle: "Terms & Conditions",
    rulesAccept: "I Confirm",
    rulesCheckboxLabel: "I have read and accept the Terms & Conditions",
    rulesBack: "← Back",
    rulesText: termsHtml("en"),

    pinCreateTitle: "Create PIN",
    pinCreateSubtitle: "Exactly 4 digits to enter the app",
    pinConfirmTitle: "Confirm PIN",
    pinConfirmSubtitle: "Enter PIN again to confirm",
    pinMismatch: "PINs don't match. Try again",
    appLoginTitle: "Sign in to #4ALL",
    pinEnterTitle: "Enter PIN",
    pinEnterSubtitle: "To enter the app",
    pinWrong: "Wrong PIN",
    pinLocked: "Too many attempts. Please wait",
    pinLockedSeconds: "sec.",

    secretTitle: "Secret Phrase",
    secretSubtitle: "Needed to reset your PIN. This is not the wallet’s 12 recovery words. Record it separately in a safe place.",
    secretAnswerPlaceholder: "Create a PIN reset phrase",
    secretRepeat: "Repeat the PIN reset phrase",
    secretMismatch: "The phrases do not match. Enter them again.",
    secretSave: "Save",
    secretEmpty: "Enter your secret phrase",
    secretSameAsCurrent: "New secret phrase must differ from the current one",
    secretPhraseHint: "Choose a separate phrase that others cannot easily guess. Do not use your 12 wallet recovery words. Keep a safe record.",

    bioTitle: "Fingerprint login",
    bioSubtitle: "Would you like to use fingerprint for quick access?",
    bioEnable: "Enable",
    bioSkip: "Later",

    mainMarket: "Market",
    mainChat: "Chat",
    mainSettings: "Settings",
    mainIntroduction: "Prediction market on the Acki Nacki blockchain.",
    mainDescription: "Bet on events and earn from your own events.",
    networkWorking: "Blockchain",
    networkUnavailable: "Network is not responding",
    networkChecking: "Checking network…",
    networkWorkingHint: "Connection established",
    networkUnknown: "Network status is unknown",
    networkUnknownHint: "No recent data. This does not prove the entire network has stopped.",
    serverUnknown: "Server connection is unconfirmed",
    serverUnknownHint: "Refresh the status or check connectivity.",
    networkUnavailableHint: "No fresh confirmation from the blockchain",
    networkCheckingHint: "One moment, verifying the blockchain",
    networkTps: "Network TPS",
    networkLastBlock: "Latest block",
    networkWindow: "average over {seconds} sec.",
    serverConnected: "Server",
    serverUnavailable: "Server unavailable",
    serverChecking: "Checking server…",
    serverConnectedHint: "Connection established",
    serverUnavailableHint: "Messenger and updates may be unavailable",
    serverCheckingHint: "One moment, checking",
    updateWhatsNew: "What’s new",
    updateOptional: "A new version is available. You can update later.",
    updateUntrusted: "The update’s authenticity could not be verified. Installation is blocked.",
    updateChanged: "The update has changed. Check again before downloading.",
    updateStorageError: "Could not save the update file. Please try again.",
    updateNoSpace: "Not enough space for the update. Free up storage and try again.",
    updateCacheBusy: "Complete installation of an already downloaded update and try again.",
    updateInvalidFile: "The update file is damaged or incompatible. Installation is blocked.",
    updateRetryError: "Could not complete the update. Check your connection and try again.",
    updateCheckConnectionError: "Could not connect to the server. We will retry automatically.",
    updateOpenInstaller: "Open installer again",
    updateInstallingMac: "Installing and restarting…",

    settingsTitle: "Settings",
    settingsSecurity: "Security",
    settingsChangePin: "Change main PIN",
    settingsChangeBackupPin: "Change backup PIN",
    settingsChangeSecret: "Change secret phrase",
    settingsLanguage: "Language",
    settingsRules: "Rules & Instructions",
    settingsBiometrics: "Biometrics",
    settingsActionBiometrics: "Biometrics for actions",
    settingsActionBiometricToggle: "Confirm actions with fingerprint / Face ID",
    settingsActionBiometricSetup: "Set up on your phone",
    settingsActionBiometricSetupHint: "First add a fingerprint or Face ID in your phone settings.",
    settingsActionBiometricHint: "Use biometrics instead of a password for transfers, bets, swaps, messaging and other protected actions. Sign-in PIN is configured separately.",
    settingsActionBiometricTitle: "Confirm actions",
    settingsActionBiometricPasswordHint: "Enter your password once. Your device will protect it and release it only after biometric verification.",
    settingsActionBiometricPassword: "Wallet password",
    settingsActionBiometricEnterPassword: "Enter your wallet password",
    settingsActionBiometricEnable: "Enable",
    settingsActionBiometricConfirm: "Confirm on your phone…",
    settingsBiometricToggle: "Fingerprint / Face ID",
    settingsBiometricChecking: "Checking...",
    settingsBiometricSetup: "Not configured",
    settingsBiometricSetupHint: "Add fingerprint or Face ID in Phone Settings → Face ID & Passcode. Or just use your PIN.",
    settingsBiometricAvailableHint: "Your phone decides which biometric method to use (fingerprint or face) based on your Phone Settings. You can always sign in with PIN.",

    bioLoginBtn: "Sign in with biometrics",
    bioLoginBtnFingerprint: "👆 Sign in with Fingerprint",
    bioLoginBtnFace: "👤 Sign in with Face ID",
    bioAuthReason: "Sign in to #4ALL",
    bioFailed: "Biometric check failed. Try again.",

    bioMethodLabel: "Login method",
    bioMethodFingerprint: "👆 Fingerprint",
    bioMethodFace: "👤 Face ID",

    tabLockedTitle: "Section locked",
    tabLockedMsg: "To access this section, accept the Terms of Use.",
    tabLockedLocation: "Tap «Rules» at the top of the screen",

    tabMarketTitle: "Prediction Market",
    tabMarketHint: "In development — Stage 2",
    tabChatTitle: "Secure Messenger",
    tabChatHint: "In development — Stage 3",

    // Messenger screens
    messengerTitle:              "Messages",
    messengerNewChat:            "New chat",
    messengerNoChats:            "No conversations",
    messengerNoChatsHint:        "Tap ✏️ to start a new chat",
    messengerNewDlgTitle:        "New conversation",
    messengerNewDlgHint:         "Enter SDK 3.0 address or wallet name",
    messengerNewDlgSearch:       "Find",
    messengerGroupSearch:        "Search by group name",
    messengerGroupSearchEmpty:   "No groups found",
    groupPrivate:                "Private",
    groupPublic:                 "Public",
    groupPrivateHint:            "Hidden from search, invitation only",
    groupPublicHint:             "Visible in search, joining requires approval",
    groupNameRules:              "Name: 2–30 characters using only A–Z, a–z, 0–9, - and _. Letter case matters.",
    groupMineSection:            "Your groups",
    groupPublicSection:          "Public groups",
    groupMembersCount:           "Members",
    groupSendJoinRequest:        "Request to join",
    groupJoinRequestSent:        "Request sent",
    groupSendingRequest:         "Sending...",
    groupSearchMin:              "Enter at least 2 characters to search public groups.",
    groupPrivateSearchHidden:    "Other users' private groups never appear in search.",
    groupSettings:               "Group settings",
    groupSave:                   "Save",
    groupSaving:                 "Saving...",
    groupJoinRequests:           "Join requests",
    groupNoJoinRequests:         "No new requests.",
    groupPrivateNoRequests:      "Private groups do not accept join requests.",
    groupAccept:                 "Accept",
    groupAccepting:              "Accepting...",
    groupReject:                 "Reject",
    groupAddMember:              "Add member",
    groupLeave:                  "Leave group",
    groupDelete:                 "Delete group",
    messengerTypePlaceholder:    "Message...",
    messengerLoading:            "Loading...",
    messengerSending:            "Sending...",
    messengerUnlockTitle:        "Enter wallet password to read messages",
    messengerPasswordPh:         "Password",
    messengerUnlock:             "Unlock",
    messengerEncrypted:          "[encrypted]",
    messengerYou:                "You",
    messengerContact:            "Contact",
    messengerNotFound:           "User not found",
    messengerEmpty:              "Start the conversation — send the first message",
    messengerSelf:               "Cannot message yourself",
    messengerNeedWallet:         "Create a wallet first",
    messengerNeedDeploy:         "Register on the network first (Wallet → Write to blockchain)",
    messengerDialogBlocked:      "This dialog is blocked on the contract side",
    messengerFileLabel:          "File",
    messengerDownloadFile:       "Download",
    messengerDownloadingFile:    "Downloading...",
    messengerOpenFile:           "Open",
    messengerUploadingFile:      "Uploading file...",
    messengerFileTooLarge:       "File is too large. Limit: 50 MB",
    messengerAttachFile:         "Attach file",
    messengerTranslateWithGoogle:"Translate with Google",
    messengerShowOriginal:       "Show original",
    messengerTranslating:        "Translating…",
    messengerTranslationDownloadHint: "The first translation may download a language model (about 30 MB).",
    messengerTranslatedByGoogle: "Translated by Google",
    messengerTranslationUnavailable: "Translation into this language is not available yet.",
    messengerTranslationLanguageUnknown: "Could not identify the message language.",
    messengerTranslationChooseSource: "Could not identify the language. Choose the original language:",
    messengerTranslationSourceLabel: "Original language",
    messengerTranslationTranslateAs: "Translate",
    messengerTranslationTooLong: "This message is too long to translate.",
    messengerDialogTranslationOn: "Chat translation: on",
    messengerDialogTranslationOff: "Translate chat",
    messengerDialogHideOriginal: "Hide original",
    messengerDialogShowOriginal: "Show original",
    messengerVoiceMessage: "Voice message",
    messengerVoiceRecord: "Record a voice message",
    messengerVoiceRecording: "Recording",
    messengerVoiceStop: "Stop",
    messengerVoiceCancel: "Cancel",
    messengerVoiceDelete: "Delete",
    messengerVoiceReady: "Voice message is ready to send.",
    messengerVoiceSending: "Encrypting and sending voice message…",
    messengerVoicePermissionDenied: "Allow microphone access to record a voice message.",
    messengerVoiceRecordingFailed: "Could not start recording. Check the microphone and try again.",
    messengerVoiceTooShort: "The recording is too short. Please try again.",
    messengerVoicePlay: "Play voice message",
    messengerVoiceProgress: "Playback position",
    messengerVoicePlaybackFailed: "Could not load or play this voice message.",
    messengerTranslationFailed:  "Could not download the Google language model. Check your connection and tap Translate again.",
    messengerTranslationSameLanguage: "This message is already in the selected language.",
    messengerChatActions: "Chat actions",
    messengerSelectMessages: "Select messages",
    messengerClearDialog: "Delete all messages",
    messengerSelectMessage: "Select message",
    messengerDeselectMessage: "Deselect message",
    messengerCancelSelection: "Cancel selection",
    messengerSelected: "selected",
    messengerSelectAll: "Select all",
    messengerDeselectAll: "Deselect all",
    messengerDeleteSelected: "Delete selected",
    messengerDeleteSelectedTitle: "Delete selected messages?",
    messengerDeleteSelectedHint: "Messages to delete:",
    messengerDeleteAllTitle: "Delete all messages?",
    messengerDeleteAllHint: "All visible history in this chat will be deleted from your device.",
    messengerDeleteOnlyForMe: "Normal messages will disappear only for you. Ephemeral messages may be removed for both participants according to that mode.",
    messengerUnlockBeforeDelete: "Unlock the chat first.",
    messengerDeleting: "Deleting...",
    messengerDelete: "Delete",
    messengerCancel: "Cancel",
    messengerNothingToDelete: "There are no messages to delete in this chat.",

    securityVerifyTitle: "Verification",
    securityVerifySubtitle: "Enter your secret phrase to continue",
    securityAnswerPlaceholder: "Secret phrase...",
    securityVerifyBtn: "Confirm",
    securityWrongAnswer: "Wrong secret phrase",

    changePinTitle: "New PIN",
    changePinSubtitle: "Enter new main PIN (4 digits)",
    changePinSuccess: "PIN changed successfully",
    changeBackupPinTitle: "New backup PIN",
    changeBackupPinSubtitle: "Enter new backup PIN (4 digits)",
    changeBackupPinSuccess: "Backup PIN changed successfully",

    changeSecretTitle: "New secret phrase",
    changeSecretSuccess: "Secret phrase updated",

    walletChoiceTitle: "Wallet",
    walletChoiceSubtitle: "PrivateNote — your personal smart-contract on the blockchain",
    walletCreate: "Create new",
    walletCreateHint: "Generate new keys",
    walletRestore: "Restore existing",
    walletRestoreHint: "Use seed phrase",
    walletRestoreTitle: "Restore wallet",
    walletRestoreSubtitle: "Enter your 12 seed words separated by spaces",
    walletRestorePlaceholder: "word1 word2 word3 ... word12",
    walletRestoreBtn: "Restore",
    walletSeedInvalid: "Seed phrase must contain exactly 12 words",
    walletPasswordTitle: "Wallet password",
    walletPasswordSubtitle: "Required each time you open the Wallet section and for significant operations",
    walletPasswordPlaceholder: "Create password (4–30 chars)",
    walletPasswordConfirmPlaceholder: "Confirm password",
    walletPasswordMismatch: "Passwords don't match",
    walletPasswordTooShort: "Minimum 4 characters",
    walletPasswordSave: "Save and continue",
    walletFundTitle: "Fund your wallet",
    walletFundSubtitle: "Send at least 10 SHELL to this address from the official Ackinacki wallet",
    walletCopyAddress: "📋 Copy address",
    walletAddressCopied: "✓ Copied!",
    walletDeployBtn: "I sent it → Check",
    walletDeploying: "Deploying PrivateNote...",
    walletDeploySuccess: "✅ Wallet is active!",
    walletDeploySuccessHint: "You can now use the Market and Messenger",
    walletGoToDashboard: "Go to wallet",
    walletFundSkip: "Skip (later)",
    walletEnterTitle: "Enter wallet password",
    walletEnterBtn: "Unlock",
    walletWrongPassword: "Wrong password",
    walletDashTitle: "Wallet",
    walletMyAddress: "My address",
    walletBalances: "Balances",
    walletTransferBtn: "💸 Transfer",
    walletTopupBtn: "📥 Top Up",
    walletSeedBtn: "👁 Seed",
    walletNotDeployed: "⚠️ Wallet not registered",
    walletNotDeployedHint: "Tap the button below to register your wallet on-chain. It's free.",
    walletActivate: "Register",
    walletTransferTitle: "Transfer",
    walletRecipientPlaceholder: "dapp_id::account_id or WalletName",
    walletTokenLabel: "Token",
    walletAmountPlaceholder: "Amount",
    walletAvailable: "Available",
    walletFeeLabel: "Network fee",
    walletFeeValue: "~0.01 SHELL",
    walletConfirmTransfer: "Confirm transfer",
    walletIrreversible: "⚠️ Transfer is irreversible. Double-check the recipient.",
    walletTransferSuccess: "✅ Transfer sent",
    walletTransferSubmit: "Send",
    walletTopupTitle: "Top Up",
    walletTopupHint: "Send NACKL, SHELL or USDC to this address via the official Ackinacki wallet. Funds appear automatically.",
    walletSeedTitle: "Seed Phrase",
    walletSeedWarning: "Anyone with these 12 words controls the wallet. Never share them. Don't screenshot.",
    walletSeedShowBtn: "Show seed phrase",
    walletSeedHide: "Hide",
    walletSeedCopy: "📋 Copy",
    walletSeedCopied: "✓ Copied!",
    walletSeedConfirmMsg: "Make sure no one can see your screen.",
    walletSeedConfirmBtn: "Show",
    walletSeedCancel: "Cancel",

    // Auto-update
    updateAvailable: "🔄 Update available",
    updateLater: "Later",
    updateNow: "Update",
    updateDownloading: "⏳ Downloading...",
    updateForced: "Update the app to continue.",
  },
};

// Интерфейс поддерживает только русский и английский.
export const SUPPORTED_LANGUAGES = [
  { code: "en", name: "English", flag: "🇬🇧", ready: true },
  { code: "ru", name: "Русский", flag: "🇷🇺", ready: true },
];

export const INTERFACE_LANGUAGES = SUPPORTED_LANGUAGES.filter(({ ready }) => ready);

// Английский используется до загрузки настроек и для неизвестных старых кодов.
let currentLang = "en";

/** Установить текущий язык */
export function setLang(lang) {
  const info = INTERFACE_LANGUAGES.find(l => l.code === lang) || INTERFACE_LANGUAGES[0];
  currentLang = info.code;
  if (typeof document !== "undefined") {
    document.documentElement.lang = currentLang;
    document.documentElement.dir = info?.rtl ? "rtl" : "ltr";
  }
}

/** Получить текущий язык */
export function getLang() {
  return currentLang;
}

/** Locale для дат и времени в двух полностью поддерживаемых интерфейсах. */
export function getLocale() {
  return currentLang === "en" ? "en-US" : "ru-RU";
}

/** Получить объект текущего языка из SUPPORTED_LANGUAGES */
export function getCurrentLangInfo() {
  return SUPPORTED_LANGUAGES.find((l) => l.code === currentLang)
    || SUPPORTED_LANGUAGES[0];
}

/**
 * Получить перевод по ключу.
 * Если перевод для текущего языка отсутствует — fallback на английский.
 * @param {string} key
 * @returns {string}
 */
export function t(key) {
  const dict = translations[currentLang];
  if (dict && dict[key] !== undefined) return dict[key];
  // Fallback: English
  return translations.en[key] || key;
}

/**
 * Перевести уже существующую русскую строку интерфейса, если для неё есть
 * обычный i18n-ключ. Это переходный мост для старых экранов: их бизнес-логика
 * остаётся нетронутой, а видимый текст можно локализовать централизованно.
 */
export function translateKnownUiText(value) {
  if (currentLang !== "en" || typeof value !== "string") return value;

  for (const [key, ruValue] of Object.entries(translations.ru)) {
    if (
      typeof ruValue === "string"
      && !ruValue.includes("<")
      && ruValue === value
      && typeof translations.en[key] === "string"
    ) {
      return translations.en[key];
    }
  }

  return value;
}
