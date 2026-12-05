import { formatTokenAmount } from './native/token-amount.js';

const U128 = (1n << 128n) - 1n;
const U32 = (1n << 32n) - 1n;

const ru = {
  save: 'Сохранить', loading: 'Загрузка…', current: 'Текущее значение', unknown: 'Значение не прочитано',
  failedRead: 'Не удалось прочитать настройки. Изменения недоступны. Обновите список.', empty: 'Ничего не найдено',
  search: 'Поиск по номеру или названию', notice: 'Изменение настройки — операция в блокчейне. Отправка не подтверждает её исполнение.',
  configPreflightFailed:'Предварительная проверка или сохранение запроса не выполнены. Настройка не отправлена. Обновите список и откройте подтверждение заново.',configReview:'Подтвердите изменение', configConfirm:'Подтвердить и отправить',configCancel:'Закрыть', configTechnical:'Технические сведения',configCheck:'Проверить результат',configJournal:'Запросы настроек',configEmpty:'Запросов настроек пока нет.', configChanged:'Параметры изменились. Откройте подтверждение заново.',configRelation:'Значение не согласуется с другими настройками. Проверьте пределы суммы, сроки, рейтинг или комиссии.', configApplied:'Сохранено.',configAppliedChanged:'Изменение исполнено, но прежнее значение изменилось во время доставки. Ниже показано фактическое значение из операции.', configRejected:'Настройка не сохранена. Попробуйте ещё раз.',configReadFailed:'Не удалось проверить журнал настроек. Новые решения и изменения настроек заблокированы.',configLegacyUnknown:'У старого запроса нет номера сообщения. Автоматическая проверка невозможна; не отправляйте его повторно.', policyFailed:'Настройка контракта подтверждена, но защитный режим устройства не удалось обновить. Повторно отправлять настройку не нужно.', configBefore:'Было',configAfter:'Будет', configActualBefore:'Прежнее значение в операции',configValue:'Новое значение в операции', configSending:'Сохраняем…',configReviewHint:'При подтверждении приложение ещё раз проверит владельца и связанные настройки. Во время доставки условия могут измениться.',
  invalid: 'Проверьте значение: требуется число в допустимом диапазоне, без округления.',
  pending: 'Сохраняем настройку… Результат обновится автоматически.',
  storage: 'Не удалось сохранить запись запроса на устройстве. Изменение не отправлено.',
  days: 'Дни', hours: 'Часы', minutes: 'Минуты', seconds: 'Секунды', yes: 'Да', no: 'Нет',
  timingHint: 'Дни · часы 0–23 · минуты и секунды 0–59. Значение сохраняется точно, в секундах.',
  amountHint: n => `До ${n} знаков после запятой. Ноль допустим только для настроек, разрешающих его.`,
  accessNotice: 'Только для администратора платформы. Введите ключ владельца маркета.',
  savedNotice: 'На устройстве сохранены зашифрованные ключи. Для доступа нужен пароль кошелька.',
  password: 'Пароль кошелька', unlock: 'Разблокировать', otherKey: 'Ввести другой ключ',
  keyLabel: 'Приватный ключ маркета: 64 шестнадцатеричных символа', keyPlaceholder: '64 символа: 0–9, a–f',
  remember: 'Запомнить ключ на этом устройстве', login: 'Войти', checking: 'Проверка…',
  saveHint: 'Запомнить этот ключ на устройстве?', saveYes: 'Сохранить', saveNo: 'Не сохранять', saving: 'Сохранение…',
  deleteKeys: 'Удалить сохранённые ключи', deleteError: 'Не удалось удалить ключи. Они могут оставаться на устройстве.',
  passwordRequired: 'Введите пароль кошелька', accessError: 'Не удалось открыть доступ. Проверьте пароль, ключ и соединение.',
  ownerError: 'Этот ключ не принадлежит текущему владельцу маркета.', missingKey: 'Ключ маркета не сохранён. Введите его вручную.',
  saveError: 'Не удалось сохранить ключ. Проверьте пароль и повторите сохранение.',
};
const en = {
  save: 'Save', loading: 'Loading…', current: 'Current value', unknown: 'Value not read',
  failedRead: 'Settings could not be read. Changes are unavailable. Refresh the list.', empty: 'No matches',
  search: 'Search by number or name', notice: 'Changing a setting is a blockchain operation. Sending does not confirm execution.',
  configPreflightFailed:'Preflight checking or saving the request failed. No setting was sent. Refresh the list and open a new review.',configReview:'Confirm setting change',configConfirm:'Confirm and send',configCancel:'Close',configTechnical:'Technical details',configCheck:'Check result',configJournal:'Setting requests',configEmpty:'No setting requests yet.',configChanged:'Settings changed. Open the review again.',configRelation:'The value conflicts with related settings. Check amount limits, time periods, rating or fees.',configApplied:'Saved.',configAppliedChanged:'The change executed, but the previous value changed during delivery. The actual previous value is shown below.',configRejected:'The setting was not saved. Please try again.',configReadFailed:'The settings journal could not be verified. New decisions and setting changes are blocked.',configLegacyUnknown:'The old request has no message ID. Automatic checking is unavailable; do not resend it.',policyFailed:'The contract setting is confirmed, but this device’s protection mode could not be updated. Do not resend the setting.',configBefore:'Before',configAfter:'After',configActualBefore:'Previous value in the operation',configValue:'New value in the operation',configSending:'Saving…',configReviewHint:'Confirmation checks the owner and related settings again. Conditions may change during delivery.',
  invalid: 'Check the value: enter a number within the allowed range, without rounding.',
  pending: 'Saving the setting… The result will update automatically.',
  storage: 'Could not save the request record on this device. No change was sent.',
  days: 'Days', hours: 'Hours', minutes: 'Minutes', seconds: 'Seconds', yes: 'Yes', no: 'No',
  timingHint: 'Days · hours 0–23 · minutes and seconds 0–59. Stored exactly in seconds.',
  amountHint: n => `Up to ${n} decimal places. Zero is allowed only for settings that permit it.`,
  accessNotice: 'Platform administrators only. Enter the market owner key.',
  savedNotice: 'Encrypted keys are stored on this device. Enter the wallet password to unlock them.',
  password: 'Wallet password', unlock: 'Unlock', otherKey: 'Enter another key',
  keyLabel: 'Market private key: 64 hexadecimal characters', keyPlaceholder: '64 characters: 0–9, a–f',
  remember: 'Remember the key on this device', login: 'Sign in', checking: 'Checking…',
  saveHint: 'Remember this key on the device?', saveYes: 'Save', saveNo: 'Do not save', saving: 'Saving…',
  deleteKeys: 'Delete saved keys', deleteError: 'Could not delete the keys. They may still be stored on this device.',
  passwordRequired: 'Enter the wallet password', accessError: 'Could not unlock access. Check the password, key and connection.',
  ownerError: 'This key does not belong to the current market owner.', missingKey: 'No market key is saved. Enter it manually.',
  saveError: 'Could not save the key. Check the password and try saving again.',
};
export function adminSettingsText(locale) { return String(locale).toLowerCase().split('-')[0] === 'ru' ? ru : en; }
const englishItems = {
  1:'Creator deposit — Bronze', 2:'Creator deposit — Silver', 3:'Creator deposit — Gold', 70:'Creator deposit — Diamond', 68:'Diamond threshold', 69:'Diamond creator fee',
  4:'Event creation fee',9:'Private bet creation fee',10:'Minimum stake',11:'Maximum stake (0 = unlimited)',40:'Secondary listing fee',
  6:'Maximum creator fee',65:'Bronze creator fee',66:'Silver creator fee',67:'Gold creator fee',
  5:'Platform share of winning pool',41:'Secondary sale platform fee',12:'Event resolution timeout',13:'Cooling period after deadline',14:'Dispute resolution window',
  28:'Minimum event duration',29:'Maximum event duration',15:'Initial reputation',16:'Honest completion bonus',17:'Resolution penalty',18:'Refund / cancellation penalty',
  19:'Minor violation penalty',20:'Fraud penalty',21:'Timeout penalty',22:'Minimum reputation to create events',23:'Bronze threshold',24:'Silver threshold',25:'Gold threshold',26:'Maximum active events per creator',
  30:'Maximum title length',31:'Maximum conditions length',54:'Maximum outcome name length',55:'Maximum category length',56:'Maximum source description length',
  57:'VMSHELL automatic refill threshold',58:'VMSHELL automatic refill amount',59:'Automatic settlement batch size (1–8)',61:'Batch transfer recipient limit',63:'Initial balance of new wallet',64:'Allow app screenshots (all users)',
};
export function adminConfigLabel(item, locale) { return adminSettingsText(locale) === ru ? item.label : englishItems[item.key % 1000] || `Setting ${item.key}`; }
export function adminConfigGroupTitle(group, index, locale) {
  return adminSettingsText(locale) === ru ? group.title : ['Fees and deposits (NACKL)','Fees and deposits (SHELL)','Fees and deposits (USDC)','Percentages','Time periods','Rating and reputation','Text limits (characters)','Network maintenance','Other'][index];
}
function integer(value, max) {
  if (typeof value !== 'string' || value.length > 78 || !/^(0|[1-9][0-9]*)$/.test(value) || BigInt(value) > max) throw new Error('ADMIN_CONFIG_INVALID');
  return BigInt(value);
}
export function formatAdminTokenAmount(raw, decimals = 9) { return formatTokenAmount(raw, decimals); }
export function parseAdminTokenAmount(value, decimals = 9) {
  const normalized = String(value ?? '').trim().replace(',', '.');
  if (![6,9].includes(decimals) || normalized.length > 60 || !new RegExp(`^[0-9]+(?:\\.[0-9]{1,${decimals}})?$`).test(normalized)) throw new Error('ADMIN_CONFIG_INVALID');
  const [whole, fraction = ''] = normalized.split('.');
  const units = BigInt(whole + fraction.padEnd(decimals, '0'));
  if (units > U128) throw new Error('ADMIN_CONFIG_INVALID');
  return units.toString();
}
export function secondsToDHM(raw) {
  const total = Number(integer(raw, U32));
  return {days:Math.floor(total/86400),hours:Math.floor(total%86400/3600),minutes:Math.floor(total%3600/60),seconds:total%60};
}
export function dhmToSeconds(days, hours, minutes, seconds = '0') {
  const total = integer(days,U32)*86400n + integer(hours,23n)*3600n + integer(minutes,59n)*60n + integer(seconds,59n);
  if (total > U32) throw new Error('ADMIN_CONFIG_INVALID');
  return Number(total);
}
export function formatDHM(raw, locale) {
  const t = adminSettingsText(locale), parts = secondsToDHM(raw);
  return Object.entries(parts).filter(([name,n])=>n || name==='seconds').map(([name,n])=>`${n} ${t[name]}`).join(' ');
}
// Bounds mirror _validateConfigValue in the local PM5 source. The contract
// remains authoritative for relations between settings and owner rights.
export function validateAdminConfigUnits(item, raw) {
  if (!item) throw new Error('ADMIN_CONFIG_INVALID');
  let max = U32, min = 0n;
  if (item.type === 'nano') { max = U128; if ([57,58,63].includes(item.key)) {max=1000000000000n;min=1n;} }
  if (item.type === 'percent') max=100n;
  if (item.type === 'bool') max=1n;
  if ([12,13,14].includes(item.key)) min=1n;
  if ([15,22,23,24,25,68].includes(item.key)) max=1000n;
  const limited = {26:255,30:300,31:400,54:300,55:100,56:1024,59:8,61:240};
  if (limited[item.key]) {min=1n;max=BigInt(limited[item.key]);}
  const n=integer(raw,max);if(n<min)throw new Error('ADMIN_CONFIG_INVALID');
  return raw;
}
export function encodeAdminConfigValue(item, value) {
  const units = item?.type === 'nano' ? parseAdminTokenAmount(value,item.unitLabel === 'USDC' ? 6 : 9)
    : item?.type === 'durationDHM' ? String(dhmToSeconds(value.days,value.hours,value.minutes,value.seconds)) : String(value ?? '').trim();
  return validateAdminConfigUnits(item,units);
}
export function validateAdminConfigResponse(items, definitions) {
  if (!Array.isArray(items)) throw new Error('ADMIN_CONFIG_READ');
  const allowed = new Map(definitions.map(item=>[item.key,item])), result=new Map();
  for (const entry of items) {
    if (!entry || !Number.isSafeInteger(entry.key) || !allowed.has(entry.key) || result.has(entry.key)) throw new Error('ADMIN_CONFIG_READ');
    result.set(entry.key, validateAdminConfigUnits(allowed.get(entry.key),entry.value));
  }
  return result; // Missing entries stay unknown and cannot be edited.
}

