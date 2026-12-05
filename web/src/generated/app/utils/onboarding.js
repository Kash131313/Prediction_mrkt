import termsVersion from '../terms-version.txt?raw';

// Rust includes the same file. A changed edition requires explicit acceptance.
export const TERMS_VERSION = termsVersion.trim();

export function onboardingText(locale) {
  const ru = String(locale).startsWith('ru');
  const pairs = {
    back: ['Back', 'Назад'], next: ['Continue', 'Продолжить'], about: ['About #4ALL', 'О #4ALL'],
    terms: ['Terms of use and risks', 'Условия использования и риски'], edition: ['Edition', 'Редакция'],
    accept: ['Accept and continue', 'Принять и продолжить'],
    checkbox: ['I am 18 or older. I have read and accept these terms and understand the risks.', 'Мне исполнилось 18 лет. Я прочитал и принимаю эти условия и понимаю риски.'],
    saveError: ['Could not save acceptance. Please try again. Your existing access has been preserved.', 'Не удалось сохранить принятие условий. Попробуйте снова. Существующий доступ сохранён.'],
    loading: ['Checking local access…', 'Проверяем локальный доступ…'], retry: ['Try again', 'Повторить'],
    readError: ['Could not read local wallet access. Try again; do not create a replacement wallet.', 'Не удалось прочитать локальный доступ к кошельку. Повторите проверку; не создавайте кошелёк взамен.'],
    summary: ['#4ALL is a simple prediction market of the Acki Nacki community: bet on events and earn from your own.', '#4ALL — простой маркет прогнозов сообщества Acki Nacki: делайте ставки на события и зарабатывайте на своих.'],
    firstSteps: ['First, read the terms. Then create a new wallet or restore yours with the wallet name and 12 words.', 'Сначала прочитайте условия. Затем создайте новый кошелёк или восстановите свой по имени и 12 словам.'],
    readTerms: ['Read terms', 'Прочитать условия'],
  };
  return Object.fromEntries(Object.entries(pairs).map(([key, pair]) => [key, pair[ru ? 1 : 0]]));
}

export function termsHtml(locale) {
  const ru = String(locale).startsWith('ru');
  const sections = ru ? [
    ['Что вы принимаете', 'Это условия использования #4ALL и описание основных рисков. Приложение объединяет кошелёк, маркет прогнозов и обмен. Принятие условий не создаёт кошелёк, не переводит деньги и не подтверждает отдельные операции.'],
    ['Кому доступно приложение', 'Использование предназначено для лиц от 18 лет. Не используйте функции, запрещённые в месте вашего проживания. Не используйте приложение для обмана, незаконных операций или нарушения прав других людей.'],
    ['Пароль и резервная копия', 'Пароль кошелька защищает его на этом устройстве и подтверждает действия. Для восстановления нужны 12 резервных слов в правильном порядке и точное имя кошелька. Запишите их отдельно и никому не передавайте. Очистка данных сайта удаляет доступ на этом устройстве; деньги в блокчейне при этом не удаляются.'],
    ['Кошелёк и подтверждение операций', 'Создание локального доступа и активация адреса в блокчейне — разные шаги. Подтвердите активацию и дождитесь проверенного состояния кошелька в сети; не отправляйте деньги на неактивированный адрес. При восстановлении проверьте имя, адрес и состояние кошелька. Перед каждой операцией проверьте получателя, валюту, сумму, комиссию и итог. Подтверждённую операцию в блокчейне обычно нельзя отменить. Ошибка адреса, утрата резервной копии или компрометация устройства могут привести к потере денег.'],
    ['Маркет, обмен и результат события', 'Прогноз не гарантирует выигрыш или доход: можно потерять всю участвующую сумму. Цена токенов меняется; продажа позиции зависит от покупателя, обмен — от доступных условий и ликвидности. Комиссии, залоги, сроки и итоговая сумма показываются для конкретного действия; общего обещания фиксированной комиссии нет. Прочитайте источник результата и порядок спора до участия. Результат может зависеть от действий создателя и администрации. Смарт-контракт — программа в блокчейне; он не гарантирует достоверность внешнего события. В проекте предусмотрены административные полномочия и обновление контрактов. Не считайте систему полностью независимой от людей.'],
    ['Данные', 'Резервная фраза защищается локально паролем кошелька. Никому её не отправляйте. Адреса и операции в блокчейне публичны. Сервисы приложения обрабатывают сетевые запросы, публичные идентификаторы и данные, необходимые для доставки и уведомлений; не воспринимайте приложение как гарантию полной анонимности.'],
    ['Ошибки, доступность и новые условия', 'Приложение, серверы, сеть и контракты могут содержать ошибки или временно не работать. Нельзя гарантировать срок подтверждения, доступность обмена или выплату при техническом сбое. Данные экрана не являются обещанием дохода или индивидуальной финансовой рекомендацией. Сохраняйте резервную копию и не используйте сумму, потерю которой не можете позволить. Новая редакция этих условий потребует отдельного подтверждения. Текст доступен в «О платформе» и настройках. Отказавшись, вы можете закрыть приложение; принятие не передаёт разработчику право распоряжаться вашим кошельком.'],
  ] : [
    ['What you accept', 'These are the terms of use for #4ALL and a description of its main risks. The app combines a wallet, prediction market and exchange. Acceptance does not create a wallet, transfer funds or confirm individual transactions.'],
    ['Who may use the app', 'The app is intended for adults aged 18 or older. Do not use functions prohibited where you live. Do not use the app for fraud, unlawful transactions or infringement of other people’s rights.'],
    ['Password and backup', 'The wallet password protects it on this device and confirms actions. Restoring requires 12 recovery words in the correct order and the exact wallet name. Record them separately and keep them private. Clearing the site data removes access on this device; funds on the blockchain are not deleted.'],
    ['Wallets and transaction confirmation', 'Creating local access and activating a blockchain address are different steps. Confirm activation and wait for the wallet to be verified as active on the network; do not fund an inactive address. When restoring, check the name, address and wallet state. Before each transaction check the recipient, currency, amount, fee and total. A confirmed blockchain transaction usually cannot be reversed. An incorrect address, lost backup or compromised device can cause loss of funds.'],
    ['Predictions, exchanges and event results', 'A prediction does not guarantee winnings or income: the entire participating amount can be lost. Token prices change; selling a position requires a buyer, and an exchange depends on available terms and liquidity. Fees, deposits, deadlines and totals are shown for the particular action; there is no general promise of a fixed fee. Read the result source and dispute procedure before participating. Results can depend on the creator and administrators. A smart contract is a blockchain program; it does not guarantee the truth of an external event. The project includes administrative powers and contract upgrades. Do not treat it as fully independent of people.'],
    ['Data', 'The recovery phrase is protected locally with the wallet password. Never send it to anyone. Blockchain addresses and transactions are public. App services process network requests, public identifiers and data needed for delivery and notifications; the app does not guarantee full anonymity.'],
    ['Errors, availability and updated terms', 'The app, servers, network and contracts can contain errors or be temporarily unavailable. Confirmation times, exchange availability or payment during a technical failure cannot be guaranteed. Screen information is not a promise of income or personalised financial advice. Keep a backup and do not use amounts you cannot afford to lose. A new edition of these terms will require separate confirmation. The text remains available in About and Settings. If you decline, you can close the app; acceptance does not authorise the developer to operate your wallet.'],
  ];
  return sections.map(([title, body]) => `<section><h2 style="font-size:18px;">${title}</h2><p>${body}</p></section>`).join('');
}

export function aboutHtml(locale) {
  const ru = String(locale).startsWith('ru');
  const sections = ru ? [
    ['Маркет прогнозов', 'Выберите событие, прочитайте правило и источник результата, сделайте ставку в NACKL, SHELL или USDC. Победители делят пул пропорционально ставкам. Создайте своё событие — и получайте комиссию создателя с пула. Участие связано с риском потери денег.'],
    ['Кошелёк', 'Ваш кошелёк #4ALL работает в сети Acki Nacki. Он хранится только у вас, в браузере, и защищён паролем. Для восстановления нужны имя кошелька и 12 слов. Активация бесплатна, пополнение — обычным переводом с официального кошелька Acki Nacki.'],
    ['Обмен', 'Обмен токенов по текущему курсу обменника. Перед подтверждением проверьте курс, комиссию и сумму к получению.'],
    ['Честность и правила', 'Деньги и правила хранятся в смарт-контракте — программе в блокчейне, а не у нас. Создатель отвечает за результат своим залогом и рейтингом. Спорные результаты решает администратор. Настройки комиссий и лимитов меняет администратор, текущие значения видны при создании события и ставке.'],
  ] : [
    ['Prediction market', 'Choose an event, read the rule and result source, and bet in NACKL, SHELL or USDC. Winners share the pool in proportion to their stakes. Create your own event to earn the creator fee from the pool. Participation carries a risk of losing money.'],
    ['Wallet', 'Your #4ALL wallet runs on the Acki Nacki network. It is stored only with you, in the browser, protected by your password. To restore it you need the wallet name and 12 words. Activation is free; top up with a regular transfer from your official Acki Nacki wallet.'],
    ['Exchange', 'Swap tokens at the exchanger’s current rate. Before confirming, check the rate, fee and amount to receive.'],
    ['Fairness and rules', 'Funds and rules live in a smart contract — a program on the blockchain, not with us. The creator vouches for the result with a deposit and rating. Disputed results are decided by the administrator. Fee and limit settings are managed by the administrator; current values are shown when you create an event or bet.'],
  ];
  return sections.map(([title, body]) => `<section><h2 style="font-size:18px;">${title}</h2><p>${body}</p></section>`).join('');
}
