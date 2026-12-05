import {validateWalletUpgrade,validWalletUpgradeUpdate} from './wallet-upgrade-model.js';
import {validateExchangeEntry,validExchangeUpdate} from './exchange-model.js';
import { canonicalAddress, formatUnits, parseUnits } from './bytes.js';
import { TOKENS } from './market.js';
import { CONFIG } from '../config.js';
import { validateMarketAction, validMarketUpdate, marketActionKind } from './market-action-model.js';

const MAX = (1n << 128n) - 1n;
export const TRANSFER_TOKENS = Object.freeze(Object.fromEntries(Object.entries(TOKENS).map(([id, token]) => [token.name, Object.freeze({ ...token, id: Number(id) })])));
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join(',') === keys.split(',').sort().join(',');
export const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
export function units(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value) || value.length > 39 || BigInt(value) > MAX) throw new Error('TRANSFER_AMOUNT');
  return BigInt(value);
}
export function recipient(value) {
  if (typeof value !== 'string' || value.length > 132) throw new Error('TRANSFER_RECIPIENT');
  value = value.trim();
  const normalized = value.toLowerCase();
  const sdk = /^([0-9a-f]{64})::([0-9a-f]{64})$/.exec(normalized);
  if (sdk && !/^0{64}$/.test(sdk[1]) && !/^0{64}$/.test(sdk[2])) return { value, address: '0:' + sdk[2], dapp: sdk[1] };
  if (/^0:[0-9a-f]{64}$/.test(normalized) && !/^0:0{64}$/.test(normalized)) return { value, address: normalized, dapp: null };
  if (/^[A-Za-z0-9_-]{3,20}$/.test(value)) return { value, name: value };
  throw new Error('TRANSFER_RECIPIENT');
}
export function recipientList(value, batch) {
  const values = typeof value === 'string' ? value.trim().split(/[\s,;]+/).filter(Boolean) : value;
  if (!Array.isArray(values) || !values.length || values.length > 100 || (!batch && values.length !== 1)) throw new Error('TRANSFER_COUNT');
  return values.map(recipient);
}
export function transferIntent(wallet, recipients, token, amount, batchMode) {
  wallet = canonicalAddress(wallet, CONFIG.dapp);
  if (/^0:0{64}$/.test(wallet) || !TRANSFER_TOKENS[token]) throw new Error('TRANSFER_WALLET');
  if (typeof batchMode !== 'boolean' || !Array.isArray(recipients) || !recipients.length || recipients.length > 100 || (!batchMode && recipients.length !== 1)) throw new Error('TRANSFER_COUNT');
  const amountEach = units(amount), total = amountEach * BigInt(recipients.length);
  if (amountEach === 0n || total > MAX) throw new Error('TRANSFER_AMOUNT');
  const seen = new Set();
  for (const address of recipients) {
    if (!/^0:[0-9a-f]{64}$/.test(address) || /^0:0{64}$/.test(address)) throw new Error('TRANSFER_RECIPIENT');
    if (address === wallet) throw new Error('TRANSFER_SELF');
    if (seen.has(address)) throw new Error('TRANSFER_DUPLICATE'); seen.add(address);
  }
  return { wallet, recipients: [...recipients], token, amountEachNano: amountEach.toString(), totalNano: total.toString(), batchMode };
}
export function humanAmount(value, token) {
  if (!TRANSFER_TOKENS[token]) throw new Error('TRANSFER_TOKEN');
  return parseUnits(value, TRANSFER_TOKENS[token].decimals);
}
export function displayAmount(value, token) { return formatUnits(value, TRANSFER_TOKENS[token].decimals); }
export function transferOutcome(progress) {
  if (progress.every(p => p.status === 'credited')) return 'delivered';
  if (progress.every(p => p.status === 'not_sent')) return 'rejected';
  return progress.some(p => p.status === 'pending') ? 'pending' : 'partial';
}
export function validateTransferEntry(entry) {
  if (!exact(entry, 'message_id,body_hash,signer,wallet,recipients,token,amount_each_nano,batch_mode,expires_at,created_at,execution,progress,outcome')) throw new Error('TRANSFER_RECORD_INVALID');
  transferIntent(entry.wallet, entry.recipients, entry.token, entry.amount_each_nano, entry.batch_mode);
  if (![entry.message_id, entry.body_hash, entry.signer].every(hash) || /^0{64}$/.test(entry.signer)
      || !Number.isSafeInteger(entry.expires_at) || entry.expires_at <= 0 || entry.expires_at > 0xffffffff
      || !Number.isSafeInteger(entry.created_at) || entry.created_at <= 0
      || ![null, true, false].includes(entry.execution) || !Array.isArray(entry.progress) || entry.progress.length !== entry.recipients.length
      || !['pending', 'delivered', 'rejected', 'partial'].includes(entry.outcome)) throw new Error('TRANSFER_RECORD_INVALID');
  const seen = new Set();
  for (const [i, p] of entry.progress.entries()) {
    if (!exact(p, 'address,message_id,status') || p.address !== entry.recipients[i] || !['pending', 'credited', 'not_sent'].includes(p.status)
        || (p.message_id !== null && (!hash(p.message_id) || seen.has(p.message_id) || p.message_id === entry.message_id))
        || (p.status === 'credited' && p.message_id === null) || (p.status === 'not_sent' && p.message_id !== null)
        || (entry.execution === null && (p.status !== 'pending' || p.message_id !== null))) throw new Error('TRANSFER_RECORD_INVALID');
    if (p.message_id) seen.add(p.message_id);
  }
  if (transferOutcome(entry.progress) !== entry.outcome) throw new Error('TRANSFER_RECORD_INVALID');
  return structuredClone(entry);
}
export function validateOperation(record) {
  if (!exact(record, 'version,kind,entry') || record.version !== 1 || !['messenger_registration','transfer', 'invitation_rejection', 'invitation_acceptance', 'public_bet', 'public_event_creation', 'private_event_creation','private_publication','public_resolution','event_cancellation','private_result','event_dispute','event_finalization','event_timeout','settlement_batch','position_claim','secondary_trade','exchange','wallet_upgrade'].includes(record.kind)) throw new Error('OPERATION_RECORD_INVALID');
  if(record.kind==='wallet_upgrade')validateWalletUpgrade(record.entry);else if (record.kind === 'exchange') validateExchangeEntry(record.entry); else if (record.kind === 'transfer') validateTransferEntry(record.entry); else {
    validateMarketAction(record.entry);
    if (record.kind !== marketActionKind(record.entry)) throw new Error('OPERATION_RECORD_INVALID');
  }
  return structuredClone(record);
}
// Wallet serialization ends at proven dispatch; downstream settlement is separate.
export const operationBlocked = record => record.kind==='transfer'?record.entry.execution===null:record.kind==='wallet_upgrade'?record.entry.outcome==='pending':record.entry.execution!==true&&record.entry.outcome==='pending';
export const operationGroup = record => record.kind==='transfer'?null:record.kind==='exchange'?'exchange':record.kind==='wallet_upgrade'?'upgrade':'market';
export const businessConflict = (left,right) => operationGroup(left)!==null&&operationGroup(left)===operationGroup(right)&&left.entry.outcome==='pending';
export function validOperationUpdate(previous, next) {
  validateOperation(previous); validateOperation(next);
  if (previous.kind !== next.kind) throw new Error('OPERATION_RECORD_INVALID');
  if(previous.kind==='wallet_upgrade')validWalletUpgradeUpdate(previous.entry,next.entry);else if(previous.kind==='exchange') validExchangeUpdate(previous.entry,next.entry); else if (previous.kind === 'transfer') validUpdate(previous.entry, next.entry); else validMarketUpdate(previous.entry, next.entry);
}
export function immutableEntry(entry) {
  return JSON.stringify(['message_id', 'body_hash', 'signer', 'wallet', 'recipients', 'token', 'amount_each_nano', 'batch_mode', 'expires_at', 'created_at'].map(key => entry[key]));
}
export function validUpdate(previous, next) {
  validateTransferEntry(previous); validateTransferEntry(next);
  if (immutableEntry(previous) !== immutableEntry(next) || (previous.execution !== null && previous.execution !== next.execution)
      || (previous.outcome !== 'pending' && JSON.stringify(previous) !== JSON.stringify(next))) throw new Error('TRANSFER_PROOF_CONFLICT');
  for (const [i, old] of previous.progress.entries()) {
    const p = next.progress[i];
    if (old.message_id && old.message_id !== p.message_id || old.status === 'credited' && p.status !== 'credited'
        || previous.execution !== null && old.status === 'not_sent' && p.status !== 'not_sent') throw new Error('TRANSFER_PROOF_CONFLICT');
  }
}
