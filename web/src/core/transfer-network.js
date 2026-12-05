import {validateWalletUpgrade} from './wallet-upgrade-model.js';
import {validateExchangeEntry} from './exchange-model.js';
import { CONFIG } from '../config.js';
import { deadline, readGraphQL } from './read-network.js';
import { hash, validateTransferEntry } from './transfer-model.js';
import { validateMarketAction } from './market-action-model.js';

export async function readMessages(ids, options = {}) {
  if (!Array.isArray(ids) || ids.length > 100 || ids.some(id => !hash(id)) || new Set(ids).size !== ids.length) throw new Error('TRANSFER_PROOF_INVALID');
  const values = [];
  for (let offset = 0; offset < ids.length; offset += 32) {
    options.signal?.throwIfAborted();
    const batch = ids.slice(offset, offset + 32);
    const query = `{ blockchain { ${batch.map((id, index) => `m${index}:message(hash:"${id}") { id boc dst_transaction { id boc status_name } }`).join('\n')} } }`;
    const result = await readGraphQL(query, { ...options, select: data => {
      if (!data?.blockchain || batch.some((_, i) => !Object.hasOwn(data.blockchain, 'm' + i))) return undefined;
      return batch.map((_, i) => data.blockchain['m' + i]);
    } });
    values.push(...result);
  }
  return values;
}
export async function readFinalized(options) {
  return readGraphQL('{blockchain{finalizedTimestamp}}', { ...options, select: data => {
    const value = data?.blockchain?.finalizedTimestamp;
    return Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff ? value : undefined;
  } });
}
// Одна подпись — одна операция: новая подпись автоматически не создаётся. Повторяется только отправка той же подписи.
export async function submitTransfer(prepared, options = {}) {
  const entry = validateTransferEntry(prepared.entry);
  return submitSigned({ ...prepared, entry }, options);
}
export async function submitMarketAction(prepared, options) {
  const entry = validateMarketAction(prepared.entry);
  return submitSigned({ ...prepared, entry }, options);
}
export async function submitExchange(prepared,options){return submitSigned({...prepared,entry:validateExchangeEntry(prepared.entry)},options);}
export async function submitWalletUpgrade(prepared,options){return submitSigned({...prepared,entry:validateWalletUpgrade(prepared.entry)},options);}
// Временный сбой самой сети (нода не дозвонилась до производителя блоков, перегрузка, таймаут):
// сообщение не принято, ту же подпись безопасно отправить ещё раз. Отказ контракта (exit code) сюда не входит.
export function isTransientNodeError(raw) {
  const text = typeof raw === 'string' ? raw : (() => { try { return JSON.stringify(raw); } catch { return ''; } })();
  return /INTERNAL_ERROR|redirection to the Block Producer has failed|client error \(Connect\)|connection (refused|reset|closed)|timed? ?out|Too Many Requests|temporarily unavailable|Service Unavailable|BP_UNAVAILABLE/i.test(text || '');
}
export function isDuplicateOfSameMessage(raw, messageId) {
  if (typeof raw !== 'string' || !/\bDUPLICATE_MESSAGE\b/.test(raw)) return false;
  let value; try { value = JSON.parse(raw); } catch { return false; }
  const items = Array.isArray(value) ? value : [value];
  if (items.length !== 1 || !items[0] || typeof items[0] !== 'object') return false;
  const item = items[0], ids = [item.id, item.message_id, item.error?.id, item.error?.message_id, item.error?.data?.message_hash].filter(v => v !== undefined && v !== null);
  return ids.every(id => id === messageId) && JSON.stringify(item).includes('DUPLICATE_MESSAGE');
}
// Одна подпись — одна операция. Отправку той же подписи (тот же message_id) повторяем при сбое связи,
// пока не истёк срок подписи: если нода уже приняла сообщение, она отвечает DUPLICATE_MESSAGE и второй раз
// ничего не выполняется. Явный отказ ноды не повторяем. Результат всё равно проверяется потом по message_id.
const sleep = (ms, signal) => new Promise((resolve, reject) => { const t = setTimeout(resolve, ms); signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); }, { once: true }); });
async function submitSigned(prepared, { signal, fetchImpl = fetch, now = Date.now, pause = sleep, attempts = 4 } = {}) {
  const { entry } = prepared;
  if (typeof prepared.body !== 'string' || prepared.body.length > 256 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(prepared.body)) throw new Error('TRANSFER_MESSAGE_INVALID');
  signal?.throwIfAborted();
  if (Math.floor(now() / 1000) >= entry.expires_at) throw new Error('TRANSFER_EXPIRED');
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt) { await pause(1000 * attempt, signal); if (Math.floor(now() / 1000) >= entry.expires_at - 1) break; }
    signal?.throwIfAborted();
    const request = deadline(signal, 8_000);
    try {
      const response = await fetchImpl('https://mainnet.ackinacki.org/v2/messages', { method: 'POST', mode: 'cors', credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, signal: request.signal, body: JSON.stringify([{
          id: entry.message_id, body: prepared.body, expire_at: entry.expires_at, thread_id: null, ext_message_token: null,
          dapp_id: CONFIG.dapp, account_id: entry.wallet.slice(2),
        }]) });
      const raw = await response.text();
      if (raw.length > 64 * 1024) throw new Error('TRANSFER_SUBMISSION_UNKNOWN');
      // Нода 0.19.4+: повтор той же подписанной операции отклоняется как DUPLICATE_MESSAGE — значит, она уже у сети.
      if (isDuplicateOfSameMessage(raw, entry.message_id)) return { acceptedByNode: true, duplicate: true };
      if (isTransientNodeError(raw)) continue;
      if (!response.ok) { if ([408, 425, 429, 500, 502, 503, 504].includes(response.status)) continue; throw new Error('TRANSFER_REJECTED'); }
      let item = JSON.parse(raw); if (Array.isArray(item)) { if (item.length !== 1) throw new Error('TRANSFER_REJECTED'); item = item[0]; }
      if (!item || typeof item !== 'object' || item.error != null && item.error !== false
        || item.id !== undefined && item.id !== entry.message_id
        || !(item.result != null && item.result !== false || item.error === false && item.id === entry.message_id)) throw new Error('TRANSFER_REJECTED');
      return { acceptedByNode: true };
    } catch (error) {
      signal?.throwIfAborted();
      // Явный ответ ноды (отказ, непонятный ответ) — не повторяем. Сбой связи или нет ответа — повторяем.
      if (error?.message === 'TRANSFER_REJECTED' || error?.message === 'TRANSFER_SUBMISSION_UNKNOWN' || error instanceof SyntaxError) throw new Error('TRANSFER_SUBMISSION_UNKNOWN');
    } finally { request.close(); }
  }
  throw new Error('TRANSFER_SUBMISSION_UNKNOWN');
}
