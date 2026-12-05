import {createAppNavigation,safeAppTarget} from './core/app-navigation.js';
import {readAutoLockMinutes,autoLockLimitMs} from './core/auto-lock.js';
import {connectHomeStatus} from './core/home-connection.js';
import {WalletUpgrade} from './core/wallet-upgrade.js';
import {openWalletUpgradeUI} from './wallet-upgrade-ui.js';
import {openWalletSecurity} from './wallet-security-ui.js';
import {AgentClient} from './core/agent-client.js';
import {createAgentAdapter} from './core/agent-adapter.js';
import {authorizeAgentRequest,openAgentsUI} from './agents-ui.js';
import {BrowserNotifications} from './core/browser-notifications.js';
import {WalletExchange} from './core/wallet-exchange.js';
import {FinancialArchive} from './core/financial-archive.js';
import { BrowserVault, VaultSession } from './core/vault.js';
import { WalletOnboarding } from './core/wallet-onboarding.js';
import { WalletRegistration } from './core/wallet-registration.js';
import { walletReader } from './core/wallet-identity.js';
import contracts from './generated/contracts.json';
import { ChainWorker, fetchAccount, marketSnapshot } from './core/chain.js';
import { CONFIG } from './config.js';
import {createWalletOperationRecovery} from './core/wallet-operation-recovery.js';
import { WalletTransfers } from './core/wallet-transfers.js';
import { TRANSFER_TOKENS } from './core/transfer-model.js';
import { formatUnits } from './core/bytes.js';
import { openTransferUI } from './transfer-ui.js';
import { walletNamesReader } from './core/wallet-names.js';
import { WalletSignals } from './core/wallet-signals.js';
import { personalMarketService } from './core/personal-market.js';
import { openMarketProfile } from './market-profile-ui.js';
import { openMarketAction } from './market-action-ui.js';
import { openCreationBatch } from './creation-batch-ui.js';
import { WalletMarketActions } from './core/wallet-market-actions.js';

const strings = {
  ru: {
    connect: 'Подключить кошелёк', wallet: 'Кошелёк', create: 'Создать кошелёк', restore: 'Восстановить кошелёк',
    close: 'Закрыть', back: 'Назад', name: 'Постоянное имя кошелька', nameHint: 'От 3 до 20 латинских букв, цифр, знаков _ или -. Регистр букв имеет значение.',
    phrase: 'Seed-фраза — 12 слов', password: 'Пароль кошелька', repeat: 'Повторите пароль', continue: 'Продолжить', unlock: 'Войти',
    wait: 'Проверяем…', saving: 'Сохраняем зашифрованный кошелёк…', backup: 'Сохраните 12 слов',
    backupHint: 'Запишите слова по порядку и постоянное имя, храните их отдельно. Они потребуются после очистки данных браузера или на другом устройстве. Никому не сообщайте слова. Пароль и seed-фраза не отправляются на сервер.',
    backupNext: 'Я записал слова', backupCheck: 'Проверим сохранённую фразу', word: 'Слово №', check: 'Проверить',
    setPassword: 'Установите пароль для этого браузера', passwordHint: '8–30 символов, минимум одна заглавная латинская буква и цифра. Этот пароль защищает локальную копию; на другом устройстве он может отличаться.',
    save: 'Сохранить кошелёк', locked: 'Кошелёк заблокирован', lock: 'Заблокировать', active: 'Кошелёк подтверждён в сети',
    checking: 'Проверяем состояние в сети…', address: 'Адрес', balance: 'Сетевой баланс', pending: 'Кошелёк подготовлен, но ещё не зарегистрирован в сети.',
    pendingHint: 'Зашифрованная копия сохранена. Зарегистрируйте кошелёк в сети. После обрыва связи используйте проверку существующего запроса.',
    register: 'Зарегистрировать кошелёк', registrationCheck: 'Проверить запрос регистрации', authorize: 'Подтверждение регистрации',
    processing: 'Запрос регистрации', processingHint: 'Подготавливаем или проверяем запрос. Повторное создание не запускается.',
    phases: { queued: 'В очереди', checking: 'Проверяется', prepared: 'Подготовлен', sending: 'Отправляется', uncertain: 'Ожидаем подтверждение', active: 'Подтверждён регистратором', failed: 'Не выполнен', blocked: 'Нужна проверка состояния' },
    prototype: 'Основная сеть Acki Nacki.', transfer: 'Перевести', operations: 'История операций', profile: 'Профиль маркета',
    offline: 'Не удалось проверить состояние в сети. Сохранённый кошелёк остаётся на устройстве; денежные действия недоступны.',
    retry: 'Проверить ещё раз', forget: 'Удалить кошелёк из браузера', forgetTitle: 'Удалить локальную копию?',
    forgetHint: 'Средства в сети не удаляются. Для восстановления понадобятся все 12 слов seed-фразы и постоянное имя.',
    forgetConfirm: 'У меня сохранены фраза и имя', remove: 'Удалить локальную копию',
    errors: {
      INVALID_WALLET_NAME: 'Проверьте имя: 3–20 латинских букв, цифр, _ или -.', INVALID_PHRASE: 'Проверьте все 12 английских слов и их порядок.',
      WALLET_RESTORE_NOT_FOUND: 'Кошелёк с таким точным именем не зарегистрирован. Проверьте имя и регистр букв.',
      WALLET_NAME_TAKEN: 'Это имя уже занято. Выберите другое.', WALLET_IDENTITY_MISMATCH: 'Не удалось подтвердить, что фраза, имя и кошелёк в сети относятся к одному владельцу.',
      BACKUP_CHECK_FAILED: 'Слова не совпали. Проверьте сохранённую фразу.', INVALID_NEW_PASSWORD: 'Пароль: 8–30 символов, заглавная латинская буква и цифра.',
      PASSWORD_MISMATCH: 'Пароли не совпадают.', WALLET_DECRYPT_FAILED: 'Неверный пароль или повреждена локальная копия.',
      WALLET_STORAGE_UNAVAILABLE: 'Браузер не предоставил хранилище. Проверьте приватный режим и разрешения сайта.',
      WALLET_STORAGE_COMMIT_FAILED: 'Не удалось сохранить данные. Проверьте свободное место и другую вкладку приложения.',
      WALLET_STORAGE_BLOCKED: 'Хранилище занято другой вкладкой. Закройте её и повторите.', WALLET_ALREADY_SAVED: 'В этом браузере уже сохранён кошелёк.',
      REGISTRATION_NETWORK: 'Ответ регистратора не получен. Сохранённый запрос можно проверить; новая регистрация не запускается.',
      REGISTRATION_PENDING: 'Запрос уже сохранён. Используйте проверку регистрации.', REGISTRATION_PROOF_CONTEXT: 'Контекст регистрации не прошёл проверку. Подпись не отправлена.',
      CODE_MISMATCH: 'Код контракта изменился. Для регистрации требуется проверенная новая версия приложения.',
      REGISTRATION_DISABLED: 'Регистрация новых кошельков временно недоступна.', RATE_LIMIT: 'Слишком много запросов. Повторите проверку позже.',
      REQUEST_NOT_FOUND: 'Регистратор не нашёл сохранённый запрос. Требуется проверка на сервере; повторное создание заблокировано.',
      REGISTRATION_RECOVERY_REQUIRED: 'Сохранённый запрос требует восстановления на сервере. Новое создание заблокировано.',
      generic: 'Не удалось завершить проверку. Данные не заменены. Проверьте соединение и повторите.',
    },
  },
  en: {
    connect: 'Connect wallet', wallet: 'Wallet', create: 'Create wallet', restore: 'Restore wallet', close: 'Close', back: 'Back',
    name: 'Permanent wallet name', nameHint: '3–20 Latin letters, digits, _ or -. Names are case sensitive.',
    phrase: 'Seed phrase — 12 words', password: 'Wallet password', repeat: 'Repeat password', continue: 'Continue', unlock: 'Sign in',
    wait: 'Checking…', saving: 'Saving encrypted wallet…', backup: 'Save your 12 words',
    backupHint: 'Write down the words in order and the permanent name. Keep them separately: you will need them after clearing browser data or on another device. Never share the words. Your password and seed phrase are not sent to the server.',
    backupNext: 'I wrote down the words', backupCheck: 'Check your backup', word: 'Word #', check: 'Check',
    setPassword: 'Set a password for this browser', passwordHint: '8–30 characters, including an uppercase Latin letter and a digit. This protects your local copy; passwords on other devices may differ.',
    save: 'Save wallet', locked: 'Wallet locked', lock: 'Lock', active: 'Wallet verified on the network', checking: 'Checking network state…',
    address: 'Address', balance: 'Network balance', pending: 'Wallet prepared, but not registered on the network yet.',
    pendingHint: 'Your encrypted copy is saved. Register the wallet on the network. After a connection failure, check the existing request.',
    register: 'Register wallet', registrationCheck: 'Check registration request', authorize: 'Confirm registration',
    processing: 'Registration request', processingHint: 'Preparing or checking the request. No duplicate registration is started.',
    phases: { queued: 'Queued', checking: 'Checking', prepared: 'Prepared', sending: 'Sending', uncertain: 'Awaiting confirmation', active: 'Confirmed by registrar', failed: 'Not completed', blocked: 'State check required' },
    prototype: 'Acki Nacki mainnet.', transfer: 'Transfer', operations: 'Operation history', profile: 'Market profile',
    offline: 'Could not verify network state. Your saved wallet remains on this device; financial actions are unavailable.', retry: 'Check again',
    forget: 'Remove wallet from browser', forgetTitle: 'Remove local copy?', forgetHint: 'Funds on the network remain. You will need all 12 seed words and the permanent name to restore access.',
    forgetConfirm: 'I have saved the phrase and name', remove: 'Remove local copy',
    errors: {
      INVALID_WALLET_NAME: 'Use 3–20 Latin letters, digits, _ or -.', INVALID_PHRASE: 'Check all 12 English words and their order.',
      WALLET_RESTORE_NOT_FOUND: 'This exact name is not registered. Check the spelling and letter case.', WALLET_NAME_TAKEN: 'This name is already taken.',
      WALLET_IDENTITY_MISMATCH: 'Could not prove that the phrase, name and network wallet belong to the same owner.',
      BACKUP_CHECK_FAILED: 'The words do not match. Check your backup.', INVALID_NEW_PASSWORD: 'Use 8–30 characters with an uppercase Latin letter and a digit.',
      PASSWORD_MISMATCH: 'Passwords do not match.', WALLET_DECRYPT_FAILED: 'Incorrect password or damaged local copy.',
      WALLET_STORAGE_UNAVAILABLE: 'Browser storage is unavailable. Check private mode and site permissions.',
      WALLET_STORAGE_COMMIT_FAILED: 'Could not save. Check available space and other app tabs.', WALLET_STORAGE_BLOCKED: 'Another tab is blocking storage. Close it and retry.',
      WALLET_ALREADY_SAVED: 'A wallet is already saved in this browser.', generic: 'Could not complete verification. Existing data was not replaced. Check your connection and retry.',
      REGISTRATION_NETWORK: 'No registrar response. Check the saved request; no new registration is started.',
      REGISTRATION_PENDING: 'A request is already saved. Check registration.', REGISTRATION_PROOF_CONTEXT: 'The registration context failed validation. No signature was submitted.',
      CODE_MISMATCH: 'Contract code changed. Registration requires a verified app update.', REGISTRATION_DISABLED: 'New wallet registration is currently unavailable.',
      RATE_LIMIT: 'Too many requests. Check again later.', REQUEST_NOT_FOUND: 'The registrar could not find this request. Server recovery is required; duplicate registration is blocked.',
      REGISTRATION_RECOVERY_REQUIRED: 'The saved request requires server recovery. Duplicate registration is blocked.',
    },
  },
};
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

// The dialog is outside the catalog DOM: polling/translation cannot replace
// password inputs or the seed backup while a user is completing onboarding.
export function createWalletUI(language, changed, setLanguage = () => {}, isPublicEventLink = () => false) {
  const chain = new ChainWorker();
  const reader = walletReader({ chain, fetchAccount, marketSnapshot, contracts, config: CONFIG });
  let nativeWallet,nativeOpening=false,ready=false,bootError=false,catalogVisible=false,unloading=false,preparingUpdate=false,unreadCount=0;
  const navigation=createAppNavigation(globalThis.sessionStorage);
  let activeSection, sectionRevision = 0;
  let walletSignals,upgrades,agents,notifications,featuresService,vault, session, archive, onboarding, registrar, transfers, exchanges, admin, registration, registrationError, dialog, revision = 0, controller, busy = false, overview, overviewError = false, identity, localSaved = false, inactivity, suppressLock = false;
  const s = () => strings[language()] || strings.ru;
  function invalidate() {
    revision++; controller?.abort(); controller = null; onboarding?.cancel(); chain.close();
    walletSignals?.stop();walletSignals=null;agents?.clear();featuresService?.close();featuresService=null;notifications?.clear();archive?.clear();exchanges?.clear();admin?.clear();
    overview = null; overviewError = false; identity = null; registration = null; registrationError = null; changed();
  }
  function initialize() {
    if (vault) return;
    vault = new BrowserVault();
    onboarding = new WalletOnboarding(vault, reader);
    registrar = new WalletRegistration(vault, reader, contracts.registrarTrust);
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('4all-web-wallet-session-v1') : null;
    session = new VaultSession(vault, { channel, onLock() {
      catalogVisible=false;unreadCount=0;invalidate();nativeWallet?.locked();if(localSaved&&!unloading&&!preparingUpdate&&!isPublicEventLink())void open();
      // Clear secrets and avoid replacing an active native password/keyboard UI.
      if (dialog?.open && !suppressLock) { busy = false; frame(s().locked, ''); void initial(); }
    } });

    archive = new FinancialArchive({session,chain});
    notifications=new BrowserNotifications({session,chain,archive,admin:()=>admin,language,onChange:state=>{unreadCount=Array.isArray(state?.cards)?state.cards.filter(card=>!card.read).length:unreadCount;nativeWallet?.notificationNotice?.();window.dispatchEvent(new CustomEvent('4all-notifications-changed'));},onOpen:async card=>{if(!session.identity?.binding)return;dialog?.close();if(card.targetScreen==='admin-market'){const [{AdminMarket},{openAdminUI}]=await Promise.all([import('./core/admin-market.js'),import('./admin-ui.js')]);if(!session.identity?.binding)return;admin ||= new AdminMarket({session,chain,archive});openAdminUI({service:admin,session,notifications,language:language(),onBack:open});return;}if(card.targetScreen==='wallet-history'){openTransferUI({service:transfers,session,language:language(),mode:'history',onBack:open});return;}if(card.targetScreen==='market-event'){
        const target=safeAppTarget(card.targetScreen,{...card.params,returnToScreen:'notifications-center'});
        if(!target)return;
        navigation.writeTarget(target.screen,target.params);
        await launchSection(target.screen);
        return;
      }const {openAppFeatures,makeAppFeaturesService}=await import('./app-features-ui.js');featuresService||=makeAppFeaturesService({session,vault,reader,chain,archive,exchanges,transfers,upgrades,notifications,language,setLanguage});openAppFeatures({session,service:featuresService,keepAlive:true,language:language(),setLanguage,route:'notifications-center',params:card.params,appShell:true,onScreen:(name,params)=>navigation.writeTarget(name,params),onNavigate:name=>void open(name),onBack:open});}});
    const recoveryMarket=new WalletMarketActions({vault,session,reader,chain,abi:contracts.wallet,pmAbi:contracts.pm,snapshot:marketSnapshot});
    const recover=createWalletOperationRecovery({vault,session,transfer:(id,o)=>transfers.recheck(id,o),exchange:(id,o)=>exchanges.recheck(id,o),upgrade:id=>upgrades.recheck(id),market:(id,o)=>recoveryMarket.recheck(id,o)});
    transfers = new WalletTransfers({ vault, session, reader, chain, archive, abi: contracts.wallet, recover });
    exchanges=new WalletExchange({vault,session,reader,chain,archive,snapshot:marketSnapshot,abi:contracts.wallet});
    upgrades=new WalletUpgrade({vault,session,reader,chain});
    agents=new AgentClient({session,archive,authorize:(request,signal)=>authorizeAgentRequest({...request,language:language()},signal),adapter:createAgentAdapter({session,reader,transfers,upgrades,personal:()=>personalMarketService({session,reader,chain,fetchAccount,marketSnapshot,archive}),market:new WalletMarketActions({vault,session,reader,chain,abi:contracts.wallet,pmAbi:contracts.pm,snapshot:marketSnapshot}),exchange:exchanges,notifications,features:async()=>{const {makeAppFeaturesService}=await import('./app-features-ui.js');featuresService||=makeAppFeaturesService({session,vault,reader,chain,archive,exchanges,transfers,upgrades,notifications,language,setLanguage});return featuresService;},admin:async()=>{const {AdminMarket}=await import('./core/admin-market.js');admin ||=new AdminMarket({session,chain,archive});return admin;}})});

  }
  function connectArchive(password){const access=session.actionSignal;void agents.start(password).catch(()=>{});void notifications.connect(password).catch(()=>{});void archive.connect(password).then(()=>{if(session.actionSignal!==access||access.aborted)return;walletSignals?.stop();walletSignals=new WalletSignals({archive});walletSignals.start();return exchanges.syncHistoryNotes();}).catch(()=>{});}
  function frame(title, body, bind) {
    if (!dialog?.open) return;
    dialog.innerHTML = `<div class="wallet-heading"><h2>${escape(title)}</h2><button type="button" id="wallet-close" aria-label="${s().close}">×</button></div>${body}<p id="wallet-error" class="error" role="alert" hidden></p>`;
    dialog.querySelector('#wallet-close').onclick = () => dialog.close();
    bind?.();
    dialog.querySelector('input:not([type=checkbox])')?.focus();
  }
  const button = (id, label, primary = false) => `<button type="button" id="${id}" class="${primary ? 'primary' : ''}">${escape(label)}</button>`;
  const input = (id, label, type = 'text', extra = '') => `<label>${escape(label)}<input id="${id}" name="${id}" type="${type}" ${extra} required></label>`;
  const form = (body, label) => `<form id="wallet-form" autocomplete="off">${body}<button class="primary" type="submit">${escape(label)}</button></form>`;
  function error(err) {
    if (!dialog?.open || err.name === 'AbortError' || err.message === 'SESSION_CHANGED') return;
    const element = dialog.querySelector('#wallet-error');
    if (element) { element.hidden = false; element.textContent = s().errors[err.message] || s().errors.generic; }
    const safe = ['CHAIN_NETWORK', 'CHAIN_QUERY_FAILED', 'CHAIN_TIMEOUT', 'CHAIN_WORKER_FAILED', 'ACCOUNT_NOT_FOUND',
      'WALLET_IDENTITY_MISMATCH', 'WALLET_RESTORE_NOT_FOUND', 'WALLET_NAME_TAKEN'];
    if (safe.includes(err.message)) console.warn('WALLET_CHECK_FAILED', err.message);
  }
  async function run(task, label = s().wait) {
    if (busy) return;
    busy = true;
    const version = revision;
    const buttons = [...dialog.querySelectorAll('button')].filter(b => b.id !== 'wallet-close');
    for (const b of buttons) b.disabled = true;
    const status = document.createElement('p'); status.role = 'status'; status.textContent = label; dialog.append(status);
    try { await task(() => { if (version !== revision || !dialog?.open) throw new Error('SESSION_CHANGED'); }); }
    catch (err) { if (version === revision) error(err); }
    finally {
      status.remove();
      if (version === revision) { busy = false; for (const b of buttons) b.disabled = false; }
    }
  }
  function nameForm(kind) {
    frame(kind === 'new' ? s().create : s().restore,
      form(input('wallet-name', s().name, 'text', 'minlength="3" maxlength="20" pattern="[A-Za-z0-9_-]{3,20}" autocapitalize="off" spellcheck="false"')
        + `<p class="small muted">${s().nameHint}</p>`
        + (kind === 'existing' ? `<label>${s().phrase}<textarea id="wallet-phrase" rows="4" maxlength="1024" autocomplete="off" autocapitalize="off" spellcheck="false" required></textarea></label>` : ''), s().continue), () => {
        dialog.querySelector('#wallet-form').onsubmit = event => {
          event.preventDefault();
          void run(async check => {
            const name = dialog.querySelector('#wallet-name').value;
            const field = dialog.querySelector('#wallet-phrase');
            let phrase = field?.value;
            if (field) field.value = '';
            try {
              const draft = await onboarding.prepare(kind, name, phrase); check();
              if (kind === 'new') backup(draft); else passwordForm();
            } finally { phrase = ''; }
          });
        };
      });
  }
  function backup(draft) {
    frame(s().backup, `<p>${s().backupHint}</p><ol class="seed-words" translate="no">${draft.phrase.split(' ').map(word => `<li>${escape(word)}</li>`).join('')}</ol>`
      + button('wallet-backup-next', s().backupNext, true), () => {
      dialog.querySelector('#wallet-backup-next').onclick = () => {
        draft.phrase = '';
        const indices = onboarding.challenge();
        frame(s().backupCheck, form(indices.map((position, i) => input(`backup-${i}`, s().word + (position + 1), 'text', 'autocomplete="off" autocapitalize="off" spellcheck="false"')).join(''), s().check), () => {
          dialog.querySelector('#wallet-form').onsubmit = event => {
            event.preventDefault();
            try { onboarding.confirmBackup(indices.map((_, i) => dialog.querySelector(`#backup-${i}`).value)); passwordForm(); }
            catch (err) { error(err); }
          };
        });
      };
    });
  }
  function passwordForm() {
    frame(s().setPassword, `<p class="small muted">${s().passwordHint}</p>` + form(input('wallet-password', s().password, 'password', 'autocomplete="new-password" minlength="8" maxlength="60"')
      + input('wallet-password-repeat', s().repeat, 'password', 'autocomplete="new-password" minlength="8" maxlength="60"'), s().save), () => {
      dialog.querySelector('#wallet-form').onsubmit = event => {
        event.preventDefault();
        if (dialog.querySelector('#wallet-password').value !== dialog.querySelector('#wallet-password-repeat').value) { error(new Error('PASSWORD_MISMATCH')); return; }
        void run(async check => {
          let password = dialog.querySelector('#wallet-password').value;
          dialog.querySelector('#wallet-password').value = ''; dialog.querySelector('#wallet-password-repeat').value = '';
          try {
            await onboarding.save(password); localSaved = true; check();
            identity = await session.unlock(password); check(); connectArchive(password); changed(); showOverview();
          } finally { password = ''; }
        }, s().saving);
      };
    });
  }
  function login() {
    frame(s().locked, form(input('wallet-password', s().password, 'password', 'autocomplete="current-password" maxlength="256"'), s().unlock)
      + button('wallet-forget', s().forget), () => {
      dialog.querySelector('#wallet-forget').onclick = forget;
      dialog.querySelector('#wallet-form').onsubmit = event => {
        event.preventDefault();
        void run(async check => {
          let password = dialog.querySelector('#wallet-password').value; dialog.querySelector('#wallet-password').value = '';
          try { identity = await session.unlock(password); check(); connectArchive(password); changed(); showOverview(); }
          finally { password = ''; }
        });
      };
    });
  }
  function overviewFrame(reading = false) {
    if (!identity) return;
    frame(identity.name, `<p class="${overview?.state === 'active' && !overviewError ? 'success' : 'muted'}">${reading ? s().checking : overviewError ? s().offline : overview?.state === 'active' ? s().active : overview?.state === 'unregistered' ? s().pending : s().offline}</p>`
      + `<p class="small muted">${s().address}</p><p class="wallet-address" translate="no">${escape(identity.binding?.address || '—')}</p>`
      + (overview?.state === 'active' ? `<div class="wallet-balances">${Object.values(TRANSFER_TOKENS).map(token => `<div><span class="token"><img src="${token.icon}" alt="">${token.name}</span><strong>${escape(formatUnits(overview.balances[token.name.toLowerCase()], token.decimals))}</strong></div>`).join('')}</div><p class="small muted">${s().balance}: ${escape(overview.nativeBalance)} VMSHELL</p>` : '')
      + `<p class="small muted">${overview?.state === 'unregistered' ? s().pendingHint : s().prototype}</p><div class="wallet-actions">`
      + (identity.binding?.kind === 'new' && overview?.state !== 'active' ? button('wallet-register', registration ? s().registrationCheck : s().register, true) : '')
      + (overview?.state === 'active' ? button('wallet-transfer', s().transfer, true) : '') + button('wallet-operations', s().operations)
      + (overview?.state === 'active' ? button('wallet-profile', s().profile)+button('wallet-exchange',language()==='en'?'Exchange':'Обменник') : '')
      + button('wallet-features',language()==='en'?'Messages, settings and assistant':'Сообщения, настройки и помощник')+button('wallet-qr',language()==='en'?'Receive / QR':'Получить / QR')+ button('wallet-upgrade',language()==='en'?'Wallet code':'Код кошелька')+button('wallet-backup',language()==='en'?'Recovery phrase':'Фраза восстановления')+button('wallet-password',language()==='en'?'Change password':'Изменить пароль')+ button('wallet-agents',language()==='en'?'AI agents / MCP':'ИИ-агенты / MCP')+ button('wallet-admin',language()==='en'?'Administration':'Администрирование')+ button('wallet-check', s().retry) + button('wallet-lock', s().lock) + button('wallet-forget', s().forget) + '</div>'
      + (registration ? `<p class="small muted">${s().processing}: ${escape(s().phases[registration.status])}</p>` : '')
      + (registrationError ? `<p class="error" role="alert">${escape(registrationError)}</p>` : ''), () => {
      dialog.querySelector('#wallet-check').disabled = reading;
      dialog.querySelector('#wallet-check').onclick = () => showOverview();
      dialog.querySelector('#wallet-lock').onclick = () => session.lock();
      dialog.querySelector('#wallet-forget').onclick = forget;
      const register = dialog.querySelector('#wallet-register');
      if (register) { register.disabled = reading; register.onclick = () => { if (!busy) registrationForm(); }; }
      const launchTransfer = mode => { if (busy) return; dialog.close(); openTransferUI({ service: transfers, session, language: language(), mode, onBack: open }); };
      const transfer = dialog.querySelector('#wallet-transfer');
      if (transfer) { transfer.disabled = reading || overviewError; transfer.onclick = () => launchTransfer('transfer'); }
      dialog.querySelector('#wallet-operations').onclick = () => launchTransfer('history');
      dialog.querySelector('#wallet-qr').onclick=async()=>{const access=session.actionSignal,id=session.identity;if(!id?.binding)return;const {showWalletQr}=await import('./qr-ui.js');if(access.aborted||session.actionSignal!==access)return;await showWalletQr({value:CONFIG.dapp+'::'+id.binding.address.slice(2),language:language(),signal:access});};
      dialog.querySelector('#wallet-upgrade').disabled=overview?.state!=='active'||overviewError;dialog.querySelector('#wallet-upgrade').onclick=()=>{dialog.close();openWalletUpgradeUI({service:upgrades,session,language:language(),onBack:open});};
      for(const [id,mode]of [['wallet-backup','backup'],['wallet-password','password']])dialog.querySelector('#'+id).onclick=()=>{dialog.close();openWalletSecurity({session,vault,mode,language:language(),onBack:open});};
      dialog.querySelector('#wallet-agents').onclick=()=>{dialog.close();openAgentsUI({service:agents,session,language:language(),onBack:open});};
      dialog.querySelector('#wallet-features').disabled=!identity?.binding;dialog.querySelector('#wallet-features').onclick=async()=>{
       if(busy)return;busy=true;const version=revision,access=session.actionSignal;
       try{const {openAppFeatures,makeAppFeaturesService}=await import('./app-features-ui.js');if(version!==revision||access.aborted||!dialog?.open)return;dialog.close();featuresService||=makeAppFeaturesService({session,vault,reader,chain,archive,exchanges,transfers,upgrades,notifications,language,setLanguage});openAppFeatures({session,service:featuresService,keepAlive:true,language:language(),setLanguage,onBack:open});}
       catch(err){if(version===revision&&dialog?.open)error(err);}finally{busy=false;}
      };
      dialog.querySelector('#wallet-admin').disabled=!identity?.binding;dialog.querySelector('#wallet-admin').onclick=async()=>{
       if(busy)return;busy=true;const version=revision,access=session.actionSignal;
       try{const [{AdminMarket},{openAdminUI}]=await Promise.all([import('./core/admin-market.js'),import('./admin-ui.js')]);if(version!==revision||access.aborted||!dialog?.open)return;admin ||= new AdminMarket({session,chain,archive});dialog.close();openAdminUI({service:admin,session,notifications,language:language(),onBack:open});}
       catch(err){if(version===revision&&dialog?.open)error(err);}finally{busy=false;}
      };
      const exchange=dialog.querySelector('#wallet-exchange');if(exchange){exchange.disabled=!identity?.binding;exchange.onclick=()=>{dialog.close();void launchSection('exchange-main');};}
      const profile = dialog.querySelector('#wallet-profile');
      if (profile) { profile.disabled = !identity?.binding; profile.onclick = () => {
        if (busy) return; dialog.close();
        openMarketProfile({ service: personalMarketService({ session, reader, chain, fetchAccount, marketSnapshot, archive }),
          actions: new WalletMarketActions({ vault, session, reader, chain, abi: contracts.wallet, pmAbi: contracts.pm, snapshot: marketSnapshot }),
          session, language: language(), onBack: open });
      }; }
    });
  }
  async function showOverview() {
    controller?.abort(); controller = new AbortController();
    const signal = controller.signal, version = revision;
    overviewError = false; overviewFrame(true);
    try {
      const saved = await registrar.read(identity);
      if (version !== revision || signal.aborted) return;
      registration = saved;
      const result = await reader.overview(identity, signal); if (version === revision && !signal.aborted) overview = result;
    }
    catch { if (version === revision && !signal.aborted) overviewError = true; /* Keep confirmed values; stale data cannot authorize payment. */ }
    if (version === revision && !signal.aborted) overviewFrame();
  }
  function registrationForm() {
    const start = !registration;
    frame(s().authorize, form(input('wallet-password', s().password, 'password', 'autocomplete="current-password" maxlength="256"'), s().continue), () => {
      dialog.querySelector('#wallet-form').onsubmit = event => {
        event.preventDefault();
        void run(async check => {
          let password = dialog.querySelector('#wallet-password').value; dialog.querySelector('#wallet-password').value = '';
          controller?.abort(); controller = new AbortController(); registrationError = null;
          try {
            await registrar.run(identity, password, { start, signal: controller.signal, onAuthorized: () => {
              check(); frame(s().processing, `<p role="status">${s().processingHint}</p>`);
            } });
          } catch (err) {
            check(); registrationError = s().errors[err.message] || s().errors.generic;
          } finally { password = ''; }
          check(); await showOverview();
        });
      };
    });
  }
  async function forget() {
    controller?.abort();
    const version = revision;
    let expected;
    try { expected = await vault.read(); } catch (err) { error(err); return; }
    if (version !== revision) return;
    if (!dialog?.open) return;
    if (!expected) { await initial(); return; }
    frame(s().forgetTitle, `<p>${s().forgetHint}</p><label class="checkbox"><input id="wallet-forget-confirm" type="checkbox">${s().forgetConfirm}</label>`
      + button('wallet-remove', s().remove) + button('wallet-back', s().back), () => {
      dialog.querySelector('#wallet-remove').disabled = true;
      dialog.querySelector('#wallet-forget-confirm').onchange = event => { dialog.querySelector('#wallet-remove').disabled = !event.target.checked; };
      dialog.querySelector('#wallet-back').onclick = () => void initial();
      dialog.querySelector('#wallet-remove').onclick = async () => {
        if (busy) return;
        busy = true; suppressLock = true;
        // Suppress only the synchronous lock callback, never a later lock
        // received while the storage transaction is still pending.
        session.lock(); suppressLock = false;
        const deletingRevision = revision;
        frame(s().forgetTitle, `<p role="status">${s().wait}</p>`);
        try {
          // Compare-and-delete prevents removing a replacement from another tab.
          await vault.forget(expected);
          if (deletingRevision === revision) { localSaved = false; await initial(); }
        } catch (err) { if (deletingRevision === revision) error(err); }
        finally { if (deletingRevision === revision) busy = false; }
      };
    });
  }
  async function initial() {
    const version = revision;
    try {
      initialize();
      if (session.identity) { identity = session.identity; showOverview(); return; }
      const saved = await vault.read();
      if (version !== revision || !dialog?.open) return;
      localSaved = Boolean(saved);
      if (saved) login();
      else frame(s().connect, `<p class="small muted">${s().prototype}</p><div class="wallet-actions">${button('wallet-create', s().create, true)}${button('wallet-restore', s().restore)}</div>`, () => {
        dialog.querySelector('#wallet-create').onclick = () => nameForm('new');
        dialog.querySelector('#wallet-restore').onclick = () => nameForm('existing');
      });
    } catch (err) { frame(s().connect, ''); error(err); }
  }
  function legacyOpen() {
    if (dialog?.open) return;
    // close events are queued. Dispose the previous dialog before replacing
    // its reference, so a late close cannot erase a newly opened form.
    if (dialog) dialog.onclose();
    const opened = document.createElement('dialog'); dialog = opened;
    opened.className = 'wallet-dialog'; document.body.append(opened); opened.showModal();
    opened.onclose = () => {
      if (dialog !== opened) { opened.replaceChildren(); opened.remove(); return; }
      const pendingUnlock = busy && !session?.identity;
      revision++; controller?.abort(); onboarding?.cancel(); busy = false;
      for (const element of opened.querySelectorAll('input,textarea')) element.value = '';
      opened.replaceChildren(); opened.remove(); dialog = null;
      if (pendingUnlock) session?.lock();
    };
    void initial();
  }
  async function open(route,intent){
    if(typeof route==='string')navigation.write(route);
    if(nativeOpening)return;initialize();nativeOpening=true;
    try{if(!nativeWallet){const {createNativeWallet}=await import('./native-wallet-ui.js');nativeWallet=createNativeWallet({vault,session,onboarding,reader,registrar,transfers,upgrades,language,onUnlocked:password=>{identity=session.identity;localSaved=true;connectArchive(password);},onChanged:changed,onForgot:()=>{localSaved=false;catalogVisible=false;},navigation,onNavigate:launchSection,onHomeConnect:connectHome,getUnreadCount:()=>unreadCount,personal:signal=>personalMarketService({session,reader,chain,fetchAccount,marketSnapshot,archive}).load({signal}),setLanguage,walletNames:walletNamesReader({archive,chain,fetchAccount,marketSnapshot}),});}catalogVisible=false;nativeWallet.open(route,intent);changed();}finally{nativeOpening=false;}
  }
  function connectHome(accept){
    return connectHomeStatus({api:CONFIG.api,accept,signal:session.actionSignal});
  }
  globalThis.__4allAdminUnlocked=()=>admin?.unlocked===true;
  // Настройки → «ИИ-агенты / MCP»: окно открывается поверх, кошелёк должен быть разблокирован.
  window.addEventListener('4all-open-agents',()=>{
    // Если окно не открылось, человек должен увидеть причину, а не молчание (телефон, 12.11.2026).
    const en=language()==='en',fail=text=>{const d=document.createElement('dialog');d.className='wallet-dialog';const p=document.createElement('p'),b=document.createElement('button');p.textContent=text;b.type='button';b.textContent=en?'Close':'Закрыть';b.onclick=()=>d.close();d.onclose=()=>d.remove();d.append(p,b);document.body.append(d);d.showModal();};
    try{
      if(!session?.identity||!agents){fail(en?'Unlock the wallet first, then open AI agents again.':'Сначала разблокируйте кошелёк, затем снова откройте «ИИ-агенты».');return;}
      openAgentsUI({service:agents,session,language:language()});
    }catch(e){console.warn('[agents]',e);fail((en?'Could not open AI agents: ':'Не удалось открыть «ИИ-агенты»: ')+String(e?.message||e).slice(0,120));}
  });
  async function launchSection(route){
    if(!session?.identity)return;
    const access=session.actionSignal, revision=++sectionRevision;
    const current=()=>!access.aborted&&revision===sectionRevision;
    activeSection?.close();
    activeSection=null;
    nativeWallet?.close();
    if(route==='wallet-password-change'||route==='main'||route==='wallet-dashboard'||route==='wallet-history'){void open(route);return;}
    if(navigation.read()!==route)navigation.write(route);
    // Authenticated market uses the app screen; the public catalog remains guest-only.
    let opened,routed=false;
    const back=()=>{if(routed||!current())return;routed=true;void open(route==='web-admin'?'settings':'main');};
    try{
      if(route==='web-admin'){const [{AdminMarket},{openAdminUI}]=await Promise.all([import('./core/admin-market.js'),import('./admin-ui.js')]);if(!current())return;admin ||=new AdminMarket({session,chain,archive});opened=openAdminUI({service:admin,session,notifications,language:language(),onBack:back});}
      else{const {openAppFeatures,makeAppFeaturesService}=await import('./app-features-ui.js');if(!current())return;featuresService||=makeAppFeaturesService({session,vault,reader,chain,archive,exchanges,transfers,upgrades,notifications,language,setLanguage});opened=openAppFeatures({session,service:featuresService,keepAlive:true,language:language(),setLanguage,route,params:navigation.readTarget().params,onScreen:(name,params)=>navigation.writeTarget(name,params),onBack:back,onNavigate:name=>{routed=true;void open(name);},appShell:true});}
      opened?.addEventListener('close',()=>{if(!routed&&!access.aborted&&!unloading)back();},{once:true});
      activeSection=opened;
    }catch{if(current())void open('main');}
  }
  // Перед обновлением: закрыть окна кошелька и заблокировать его, чтобы после блокировки он не открылся заново.
  function prepareForUpdate(){preparingUpdate=true;nativeWallet?.close();session?.lock();}
  async function restoreAccess(){try{initialize();localSaved=Boolean(await vault.read());ready=true;bootError=false;changed();if(localSaved&&!isPublicEventLink())await open();}catch{ready=false;bootError=true;changed();}}
  queueMicrotask(()=>void restoreAccess());
  // Время автоблокировки выбирает пользователь в Настройках (core/auto-lock.js), по умолчанию 15 минут.
  const idleLimit = () => autoLockLimitMs(readAutoLockMinutes(session?.identity?.binding?.address));
  let lastActivity = Date.now();
  function lockIfExpired() {
    const now = Date.now(), elapsed = now - lastActivity;
    if (elapsed >= idleLimit() || elapsed < 0) {
      lastActivity = now;
      if (session) session.lock(); else dialog?.close();
    }
  }
  function idle() {
    // Timers can be suspended while a laptop sleeps or a browser freezes a
    // background tab. Check the deadline before the first returning action.
    lockIfExpired(); lastActivity = Date.now();
    clearTimeout(inactivity);
    const limit = idleLimit();
    if (Number.isFinite(limit)) inactivity = setTimeout(lockIfExpired, limit);
  }
  // Настройку меняют на экране внутри встроенного окна: перезапускаем таймер с новым временем.
  window.addEventListener('storage', event => { if (event.key?.startsWith('4all_auto_lock_minutes::')) idle(); });
  document.addEventListener('4all-feature-activity', idle);
  document.addEventListener('pointerdown', idle, { passive: true }); document.addEventListener('keydown', idle, { passive: true }); idle();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) lockIfExpired(); });
  window.addEventListener('focus', lockIfExpired); window.addEventListener('pageshow', lockIfExpired);
  window.addEventListener('pagehide', () => { unloading=true;dialog?.close(); session?.lock(); onboarding?.cancel(); });
  function bet(eventId) {
    lockIfExpired();
    if (!session?.identity?.binding) { open(); return; }
    openMarketAction({ service: new WalletMarketActions({ vault, session, reader, chain, abi: contracts.wallet, pmAbi: contracts.pm, snapshot: marketSnapshot }),
      session, language: language(), eventId, action: 'bet', onDone: changed });
  }
  function launchCreation(action) {
    lockIfExpired(); if(!session?.identity?.binding){open();return;}
    const options={service:new WalletMarketActions({vault,session,reader,chain,abi:contracts.wallet,pmAbi:contracts.pm,snapshot:marketSnapshot}),session,language:language(),eventId:'0',action,onDone:changed};
    if(action==='create')openCreationBatch(options);else openMarketAction(options);
  }
  const createEvent=()=>launchCreation('create'),createPrivateBet=()=>launchCreation('create-private');
  return { open, restoreAccess,prepareForUpdate, get busy(){return busy;}, home:()=>open('main'),restore:()=>open('wallet-dashboard','restore'),create:()=>open('wallet-dashboard','create'), get ready(){return ready;},get bootError(){return bootError;},get catalogVisible(){return catalogVisible;}, bet, createEvent, createPrivateBet, updateSafeOnLaunch:()=>!busy&&!session?.identity, get label() { return session?.identity ? s().wallet : s().connect; }, get connected() { return Boolean(session?.identity); }, get saved() { return localSaved; } };
}
