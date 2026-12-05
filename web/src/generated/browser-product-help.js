// Встроенная справка сайта: без запросов в сеть и без личных данных. Тексты описывают веб-версию (10.11.2026).
export function productHelp(locale) {
  const ru = String(locale).startsWith('ru');
  return ru ? {
    title: 'Справка', privacyTitle: 'Данные и конфиденциальность', back: 'Назад',
    intro: 'Короткие ответы на частые вопросы. Здесь нет вашего баланса и операций — их видно на главной и в кошельке.',
    privacyIntro: 'Где хранятся ваши данные и что вы можете контролировать. Пароль и 12 слов никому не сообщайте — даже команде #4ALL.',
    terms: 'Условия использования', about: 'О проекте', assistant: 'Спросить Помощника',
    questions: [
      ['С чего начать?', 'Нажмите «Войти» → «Создать кошелёк». Придумайте имя кошелька, запишите 12 слов и имя в надёжное место, задайте пароль. Затем активируйте кошелёк — это бесплатно, активацию оплачивает приложение. После этого пополните баланс и делайте ставки.'],
      ['Как пополнить баланс?', 'Откройте «Кошелёк» → «Получить» и скопируйте адрес. В своём официальном кошельке Acki Nacki сделайте обычный перевод NACKL, SHELL или USDC на этот адрес. Пополняйте только активированный кошелёк.'],
      ['Чем отличаются пароль, имя кошелька и 12 слов?', 'Пароль защищает кошелёк только на этом устройстве. Имя кошелька и 12 слов восстанавливают доступ к деньгам на любом устройстве. Если потерять имя или слова, восстановить кошелёк не сможет никто, в том числе команда #4ALL.'],
      ['Как войти с другого устройства?', 'Нажмите «Войти» → «У меня уже есть кошелёк», введите точное имя кошелька и 12 слов по порядку, затем задайте пароль для этого устройства. Второй кошелёк при этом не создаётся.'],
      ['Как сделать ставку?', 'Откройте событие, выберите исход, введите сумму, нажмите «Далее» и подтвердите. Ставку нельзя отменить. Пока идёт приём ставок, по исходам не видно ни сумм, ни числа людей — только общий пул и общее число участников. Распределение по исходам открывается после закрытия ставок.'],
      ['Как создать событие и заработать?', 'Маркет → «Создать событие». Напишите название, исходы, правило и источник результата латиницей, выберите сроки и валюту. Вы вносите залог и сбор за создание. После срока события вы объявляете результат по указанному источнику. Честное событие возвращает залог, приносит комиссию создателя с пула и повышает рейтинг.'],
      ['Что такое ранг создателя?', 'У создателя событий четыре ранга: Бронза, Серебро, Золото и Даймонд. Ранг зависит от рейтинга: за честно завершённое событие рейтинг растёт, за нарушения и просрочку — падает. Чем выше ранг, тем больше комиссия создателя с пула и тем меньше залог при создании события. Точные значения видны в форме создания события.'],
      ['Как получить выигрыш?', 'Выплаты приходят на кошелёк автоматически. Если на главной появилось «Нужно ваше действие → Забрать», нажмите кнопку — выплата придёт сразу. С пула удерживаются комиссии платформы и создателя, они видны в событии.'],
      ['Что такое частное пари?', 'Спор двух людей. Вы делаете ставку и приглашаете соперника по имени кошелька. Он принимает, поставив столько же, или отказывается. Результат подтверждают оба. Если оба согласны, пари можно сделать публичным.'],
      ['Что если результат спорный или его не объявили?', 'Участник может оспорить результат во время, отведённое на спор, — спор решает администратор. Если создатель не объявил результат вовремя, ставки возвращаются, а его залог делится между участниками.'],
      ['Операция отправлена, но результат неизвестен', 'Ничего не отправляйте повторно — так можно заплатить дважды. Сайт сам проверяет операцию по её номеру. Подождите и обновите экран.'],
      ['Как включить уведомления?', 'Настройки → «Уведомления» → «Уведомления на этом устройстве». На iPhone сначала установите сайт на экран «Домой» через «Поделиться» в Safari.'],
      ['Как установить приложение на телефон?', 'На главной нажмите «Приложение». На iPhone откройте сайт в Safari и выберите «Поделиться» → «На экран Домой». Кошелёк при этом сохраняется.'],
      ['Как работает обмен?', 'Раздел «Обмен» меняет токены по текущему курсу обменника. Если нужная сумма недоступна, у обменника сейчас не хватает этой валюты — попробуйте меньшую сумму или позже.'],
      ['Что умеет Помощник?', 'Объясняет, как пользоваться #4ALL. Он может ошибаться, не видит ваш кошелёк и ничего не отправляет. Не пишите ему пароль и 12 слов.'],
    ],
    data: [
      ['На этом устройстве', 'Кошелёк хранится в браузере в зашифрованном виде — расшифровать его можно только вашим паролем. Здесь же настройки и журнал ваших операций. Если очистить данные сайта в браузере, доступ на этом устройстве пропадёт; вернуть его можно по имени кошелька и 12 словам.'],
      ['В блокчейне Acki Nacki', 'Адреса, имена кошельков, переводы, события и ставки публичны и видны всем. Удаление кошелька с устройства их не удаляет.'],
      ['На сервере #4ALL', 'Сервер хранит общий снимок событий, историю операций для быстрого показа и ленту уведомлений. Для активации кошелька он получает его имя и открытый ключ. Пароль и 12 слов сервер не получает и не может подписать операцию за вас.'],
      ['Уведомления', 'Если вы включите уведомления, сервер свяжет адрес кошелька с идентификатором вашего браузера, а доставку выполнит служба push-уведомлений браузера (Google, Apple или Mozilla). Отключить можно в настройках.'],
      ['Помощник и OpenAI', 'Ваш вопрос и недавний диалог передаются серверу #4ALL и сервису OpenAI, чтобы получить ответ. Баланс и ключи туда не попадают.'],
      ['Ваш выбор', 'Вы можете не пользоваться Помощником, отключить уведомления и выйти из кошелька на этом устройстве. Перед выходом убедитесь, что имя кошелька и 12 слов записаны.'],
    ],
  } : {
    title: 'Help', privacyTitle: 'Data and privacy', back: 'Back',
    intro: 'Short answers to common questions. Your balance and activity are on Home and in Wallet.',
    privacyIntro: 'Where your data lives and what you control. Never share your password or 12 words — not even with the #4ALL team.',
    terms: 'Terms of use', about: 'About', assistant: 'Ask the Assistant',
    questions: [
      ['How do I start?', 'Tap “Sign in” → “Create wallet”. Choose a wallet name, write down the 12 words and the name somewhere safe, and set a password. Then activate the wallet — it is free, the app pays for it. After that, top up and place bets.'],
      ['How do I top up?', 'Open Wallet → Receive and copy the address. In your official Acki Nacki wallet, send NACKL, SHELL or USDC to that address. Only top up an activated wallet.'],
      ['Password, wallet name and 12 words — what is the difference?', 'The password protects the wallet on this device only. The wallet name and 12 words restore access to your funds on any device. If you lose the name or the words, nobody can restore the wallet, including the #4ALL team.'],
      ['How do I sign in on another device?', 'Tap “Sign in” → “I already have a wallet”, enter the exact wallet name and the 12 words in order, then set a password for this device. No second wallet is created.'],
      ['How do I place a bet?', 'Open an event, pick an outcome, enter the amount, tap “Continue” and confirm. A bet cannot be cancelled. While betting is open, neither amounts nor the number of people per outcome are shown — only the total pool and the total number of participants. The split by outcome appears after betting closes.'],
      ['How do I create an event and earn?', 'Market → “Create event”. Write the title, outcomes, rule and result source in English, choose deadlines and a currency. You pay a deposit and a creation fee. After the deadline you announce the result using the stated source. An honest event returns your deposit, earns the creator fee from the pool and raises your rating.'],
      ['What is a creator rank?', 'Event creators have four ranks: Bronze, Silver, Gold and Diamond. The rank follows the rating: it grows for each honestly completed event and drops for violations and missed deadlines. A higher rank earns a bigger creator fee from the pool and needs a smaller deposit to create an event. Exact values are shown in the event creation form.'],
      ['How do I get my winnings?', 'Payouts arrive in your wallet automatically. If Home shows “Needs your action → Claim”, tap it and the payout arrives right away. Platform and creator fees are taken from the pool and are shown in the event.'],
      ['What is a private bet?', 'A bet between two people. You stake and invite an opponent by wallet name. They accept with an equal stake or decline. Both confirm the result. If both agree, the bet can be made public.'],
      ['What if the result is disputed or not announced?', 'A participant can dispute the result during the dispute window — the administrator decides. If the creator does not announce the result in time, stakes are refunded and the creator’s deposit is shared among participants.'],
      ['An operation was sent but the result is unknown', 'Do not send it again — you could pay twice. The site checks the operation by its number. Wait and refresh the screen.'],
      ['How do I turn on notifications?', 'Settings → Notifications → “Notifications on this device”. On iPhone, first add the site to the Home Screen via Share in Safari.'],
      ['How do I install the app on my phone?', 'On Home tap “Application”. On iPhone open the site in Safari and choose Share → Add to Home Screen. Your wallet is kept.'],
      ['How does Exchange work?', 'Exchange swaps tokens at the exchanger’s current rate. If an amount is unavailable, the exchanger is short of that currency right now — try a smaller amount or later.'],
      ['What can the Assistant do?', 'It explains how to use #4ALL. It can be wrong, does not see your wallet and never sends anything. Never give it your password or 12 words.'],
    ],
    data: [
      ['On this device', 'Your wallet is stored in the browser, encrypted — only your password can unlock it. Settings and your operation log are kept here too. Clearing the site data removes access on this device; restore it with the wallet name and 12 words.'],
      ['On the Acki Nacki blockchain', 'Addresses, wallet names, transfers, events and bets are public. Removing the wallet from a device does not remove them.'],
      ['On the #4ALL server', 'The server keeps a shared events snapshot, operation history for fast display and the notification feed. To activate a wallet it receives the wallet name and public key. It never receives your password or 12 words and cannot sign for you.'],
      ['Notifications', 'If you enable notifications, the server links your wallet address to your browser’s delivery ID, and the browser’s push service (Google, Apple or Mozilla) delivers them. You can turn them off in Settings.'],
      ['Assistant and OpenAI', 'Your question and recent conversation are sent to the #4ALL server and OpenAI to get an answer. Balances and keys are never included.'],
      ['Your choices', 'You can skip the Assistant, turn off notifications and sign out of the wallet on this device. Before signing out, make sure the wallet name and 12 words are written down.'],
    ],
  };
}

function escapeHelp(value) {
  return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

export function helpSectionsHtml(sections, collapsible = false) {
  return sections.map(([title, body]) => collapsible
    ? `<details class="product-help-topic"><summary>${escapeHelp(title)}</summary><p>${escapeHelp(body)}</p></details>`
    : `<section class="product-help-topic"><h2>${escapeHelp(title)}</h2><p>${escapeHelp(body)}</p></section>`).join('');
}
