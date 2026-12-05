import { openWallet, signBytes, validateName, validateBinding } from './wallet-crypto.js';
import { utf8 } from './bytes.js';
import { CONFIG } from '../config.js';

export const REGISTRATION_DOMAIN = '#4ALL wallet registration proof\n';
const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) && !/^0{64}$/.test(value);
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join(',') === keys.split(',').sort().join(',');
const phases = ['queued', 'checking', 'prepared', 'sending', 'uncertain', 'active', 'failed', 'blocked'];
const errors = ['PROCESS_INTERRUPTED', 'RECEIPT_REQUIRED', 'VERIFICATION_UNAVAILABLE', 'WALLET_ACTIVATION_IDENTITY',
  'CODE_MISMATCH', 'NAME_CONFLICT', 'WALLET_INACTIVE', 'INVALID_PREPARED_MESSAGE', 'REGISTRATION_NO_DEPLOYMENT',
  'REGISTRATION_REJECTED', 'JOURNAL_RESTORED', 'REQUEST_NOT_FOUND', 'REGISTRATION_RECOVERY_REQUIRED',
  'NOT_CREATED', 'NAME_WITHOUT_WALLET'];
const remoteErrors = ['REGISTRATION_DISABLED', 'RATE_LIMIT', 'DAILY_LIMIT', 'REQUEST_NOT_FOUND', 'NAME_PENDING',
  'CODE_MISMATCH', 'PROOF_EXPIRED', 'REGISTRATION_RECOVERY_REQUIRED'];
export function validateRegistration(record) {
  if (!exact(record, 'version,context,address,publicKey,walletName,requestId,status,error') || record.version !== 1
      || !exact(record.context, 'origin,marketCodeHash,walletCodeHash') || record.context.origin !== CONFIG.api
      || !hash(record.context.marketCodeHash) || !hash(record.context.walletCodeHash)
      || !hash(record.publicKey) || !hash(record.requestId) || !phases.includes(record.status)
      || (record.error !== null && !errors.includes(record.error))) throw new Error('REGISTRATION_RECORD_INVALID');
  validateName(record.walletName);
  validateBinding({ address: record.address, codeHash: record.context.walletCodeHash, kind: 'new' });
  return structuredClone(record);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function matches(record, identity, context) {
  return record.address === identity.binding.address && record.publicKey === identity.publicKey
    && record.walletName === identity.name && same(record.context, context);
}

// The device clock is NOT compared with expiresAt: phones and PCs are often
// minutes or hours off. The registrar checks expiry with its own NTP clock
// (PROOF_EXPIRED), and expiresAt is part of the signed message.
export function validateChallenge(challenge, identity, context, action, requestId) {
  if (!exact(challenge, 'challengeId,message,expiresAt,address') || !hash(challenge.challengeId)
      || typeof challenge.message !== 'string' || challenge.message.length > 2048
      || !Number.isSafeInteger(challenge.expiresAt) || challenge.expiresAt <= 0
      || challenge.address !== identity.binding.address || !['register', 'status'].includes(action)
      || (action === 'register' ? requestId !== null : !hash(requestId))) throw new Error('REGISTRATION_PROOF_CONTEXT');
  const message = REGISTRATION_DOMAIN + JSON.stringify({ version: 1, origin: context.origin, market: CONFIG.market,
    dapp: CONFIG.dapp, marketCodeHash: context.marketCodeHash, walletCodeHash: context.walletCodeHash,
    action, requestId, challengeId: challenge.challengeId, publicKey: identity.publicKey,
    walletName: identity.name, address: identity.binding.address, expiresAt: challenge.expiresAt });
  if (challenge.message !== message) throw new Error('REGISTRATION_PROOF_CONTEXT');
  return message;
}

// Same-origin gateway is required: the existing registrar is a native-client
// endpoint and does not grant browser CORS. No dynamic URL, cookies or keys.
export async function postRegistration(path, body, { signal, fetchImpl = fetch } = {}) {
  if (!['/v1/challenges', '/v1/registrations'].includes(path)) throw new Error('REGISTRATION_PROOF_CONTEXT');
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetchImpl('/wallet-registrar' + path, { method: 'POST', mode: 'same-origin', credentials: 'omit',
      redirect: 'error', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal });
    const raw = await response.text();
    if (raw.length > 8192) throw new Error('REGISTRATION_RESPONSE');
    let result; try { result = JSON.parse(raw); } catch { throw new Error('REGISTRATION_RESPONSE'); }
    if (!response.ok) throw new Error(remoteErrors.includes(result.error) ? result.error : 'REGISTRATION_NETWORK');
    return result;
  } catch (error) {
    signal?.throwIfAborted();
    if (remoteErrors.includes(error.message) || error.message === 'REGISTRATION_RESPONSE') throw error;
    throw new Error('REGISTRATION_NETWORK');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}

export class WalletRegistration {
  #vault; #reader; #trust; #post; #busy = false;
  constructor(vault, reader, trust, { post = postRegistration } = {}) {
    this.#vault = vault; this.#reader = reader; this.#trust = trust; this.#post = post;
  }
  async read(identity) {
    const record = await this.#vault.readRegistration(identity);
    if (!record) return null;
    validateRegistration(record);
    if (record.address !== identity.binding.address || record.publicKey !== identity.publicKey || record.walletName !== identity.name) throw new Error('REGISTRATION_PROOF_CONTEXT');
    return record;
  }
  async run(identity, password, { start, signal, onAuthorized = () => {} } = {}) {
    if (this.#busy) throw new Error('REGISTRATION_BUSY');
    this.#busy = true;
    const checkpoint = () => signal?.throwIfAborted();
    let payload;
    try {
      checkpoint();
      if (identity.binding?.kind !== 'new') throw new Error('REGISTRATION_ALREADY_ACTIVE');
      const record = await this.#vault.read();
      if (!record || record.publicKey !== identity.publicKey || record.name !== identity.name) throw new Error('SESSION_CHANGED');
      const context = await this.#reader.registrationContext(identity, this.#trust, signal); checkpoint();
      let pending = await this.read(identity); checkpoint();
      // Новая заявка разрешена и при сохранённой (20.11.2026, «Попробовать снова»): служба сама
      // сопоставит её с прежней и повторит только если в сети ничего не осталось.
      if (!start && (!pending || !matches(pending, identity, context))) throw new Error('REGISTRATION_PROOF_CONTEXT');
      const action = start ? 'register' : 'status', requestId = start ? null : pending.requestId;
      const challenge = await this.#post('/v1/challenges', { publicKey: identity.publicKey, walletName: identity.name, action, requestId }, { signal });
      checkpoint();
      validateChallenge(challenge, identity, context, action, requestId);
      // Decrypt only after checking exactly what will be signed. The proof has
      // a separate domain; it cannot be submitted as a blockchain transaction.
      payload = await openWallet(record, password); checkpoint();
      if (!same(payload.binding, identity.binding)) throw new Error('WALLET_IDENTITY_MISMATCH');
      validateChallenge(challenge, identity, context, action, requestId);
      const signature = await signBytes(payload.phrase, utf8(challenge.message), identity.publicKey);
      payload.phrase = ''; payload = null; password = ''; checkpoint();
      if (!same(await this.#vault.read(), record)) throw new Error('SESSION_CHANGED');
      checkpoint();
      onAuthorized(); checkpoint();
      if (!pending) {
        pending = validateRegistration({ version: 1, context, address: identity.binding.address,
          publicKey: identity.publicKey, walletName: identity.name, requestId: challenge.challengeId, status: 'uncertain', error: null });
        await this.#vault.writeRegistration(pending, { create: true, expectedWallet: record, signal });
      }
      checkpoint();
      validateChallenge(challenge, identity, context, action, requestId);
      let reply;
      try { reply = await this.#post('/v1/registrations', { challengeId: challenge.challengeId, signature }, { signal }); }
      catch (error) {
        if (['REQUEST_NOT_FOUND', 'REGISTRATION_RECOVERY_REQUIRED'].includes(error.message)) {
          await this.#vault.writeRegistration({ ...pending, error: error.message }, { expectedWallet: record, expectedRegistration: pending, signal });
        }
        throw error;
      }
      checkpoint();
      if (!exact(reply, reply?.error === undefined ? 'requestId,status,address' : 'requestId,status,address,error')
          || !hash(reply.requestId) || reply.address !== identity.binding.address || !phases.includes(reply.status)
          || (reply.error != null && !errors.includes(reply.error))) throw new Error('REGISTRATION_RESPONSE');
      const next = validateRegistration({ ...pending, context, requestId: reply.requestId, status: reply.status, error: reply.error || null });
      await this.#vault.writeRegistration(next, { expectedWallet: record, expectedRegistration: pending, signal });
      return next;
    } finally { if (payload) payload.phrase = ''; password = ''; this.#busy = false; }
  }
}
