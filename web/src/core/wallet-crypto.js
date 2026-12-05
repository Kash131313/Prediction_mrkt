import { generateMnemonic, validateMnemonic, mnemonicToSeed } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { hex, unhex, utf8, text, random } from './bytes.js';

const ITERATIONS = 600_000;
const MAX_ENVELOPE_BYTES = 64 * 1024;

export function normalizePhrase(phrase) {
  if (typeof phrase !== 'string' || phrase.length > 1024) throw new Error('INVALID_PHRASE');
  const normalized = phrase.normalize('NFKD').trim().replace(/\s+/g, ' ');
  if (normalized.split(' ').length !== 12 || !validateMnemonic(normalized, wordlist)) throw new Error('INVALID_PHRASE');
  return normalized;
}

export function newPhrase() { return generateMnemonic(wordlist, 128); }

export function validateName(name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{3,20}$/.test(name)) throw new Error('INVALID_WALLET_NAME');
  return name;
}

export function validatePassword(password) {
  if (typeof password !== 'string' || [...password].length < 8 || [...password].length > 30
      || !/[A-Z]/.test(password) || !/\d/.test(password) || /\p{Cc}/u.test(password)) throw new Error('INVALID_NEW_PASSWORD');
}

// Binding is encrypted alongside the seed. Never trust an address from a label
// or replace a historical registered wallet with today's derived address.
export function validateBinding(binding) {
  if (!binding || Object.keys(binding).sort().join(',') !== 'address,codeHash,kind'
      || !/^0:[0-9a-f]{64}$/.test(binding.address) || /^0:0{64}$/.test(binding.address)
      || !/^[0-9a-f]{64}$/.test(binding.codeHash)
      || !['existing', 'new'].includes(binding.kind)) throw new Error('WALLET_IDENTITY_MISMATCH');
  return { ...binding };
}

// Matches wallet.rs exactly: BIP39 with empty passphrase, first 32 seed bytes.
// This is intentionally not the SDK's default HD derivation path.
export async function withSigningKey(phrase, callback) {
  const seed = await mnemonicToSeed(normalizePhrase(phrase), '');
  const secret = seed.slice(0, 32);
  try { return await callback(secret, hex(ed25519.getPublicKey(secret))); }
  finally { secret.fill(0); seed.fill(0); }
}

export async function publicKey(phrase) { return withSigningKey(phrase, (_, key) => key); }

export async function signBytes(phrase, bytes, expectedPublicKey) {
  if (!(bytes instanceof Uint8Array) || bytes.length > 1024 * 1024) throw new Error('INVALID_SIGNING_BYTES');
  return withSigningKey(phrase, (secret, key) => {
    if (key !== expectedPublicKey) throw new Error('WALLET_IDENTITY_MISMATCH');
    return hex(ed25519.sign(bytes, secret));
  });
}

async function passwordKey(password, salt, iterations, usages) {
  if (typeof password !== 'string' || password.length > 256) throw new Error('INVALID_PASSWORD');
  const bytes = utf8(password);
  try {
    const material = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
    return await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
      material, { name: 'AES-GCM', length: 256 }, false, usages);
  } finally { bytes.fill(0); }
}

function metadata(record) {
  return { format: '4all-web-wallet', version: 1, name: record.name, publicKey: record.publicKey,
    kdf: { name: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: record.kdf.salt },
    cipher: { name: 'AES-256-GCM', iv: record.cipher.iv } };
}

export function validateEnvelope(record) {
  const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === expected.split(',').sort().join(',');
  if (!record || JSON.stringify(record).length > MAX_ENVELOPE_BYTES
      || !keys(record, 'format,version,name,publicKey,kdf,cipher,ciphertext')
      || !keys(record.kdf, 'name,iterations,salt') || !keys(record.cipher, 'name,iv')
      || record.format !== '4all-web-wallet' || record.version !== 1
      || record.kdf?.name !== 'PBKDF2-SHA256' || record.kdf.iterations !== ITERATIONS
      || record.cipher?.name !== 'AES-256-GCM') throw new Error('INVALID_WALLET_FILE');
  validateName(record.name);
  unhex(record.publicKey, 32); unhex(record.kdf.salt, 16); unhex(record.cipher.iv, 12);
  if (typeof record.ciphertext !== 'string' || record.ciphertext.length > 8192 || record.ciphertext.length < 32) throw new Error('INVALID_WALLET_FILE');
  unhex(record.ciphertext);
  return record;
}

export async function sealWallet({ phrase, name, binding }, password) {
  phrase = normalizePhrase(phrase); validateName(name); validatePassword(password);
  const record = { format: '4all-web-wallet', version: 1, name, publicKey: await publicKey(phrase),
    kdf: { name: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: hex(random(16)) },
    cipher: { name: 'AES-256-GCM', iv: hex(random(12)) } };
  const plaintext = utf8(JSON.stringify({ phrase, name, publicKey: record.publicKey,
    ...(binding ? { binding: validateBinding(binding) } : {}) }));
  try {
    const key = await passwordKey(password, unhex(record.kdf.salt), ITERATIONS, ['encrypt']);
    record.ciphertext = hex(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM',
      iv: unhex(record.cipher.iv), additionalData: utf8(JSON.stringify(metadata(record))) }, key, plaintext)));
    return record;
  } finally { plaintext.fill(0); phrase = ''; }
}

export async function openWallet(record, password) {
  validateEnvelope(record);
  record = structuredClone(record);
  let bytes;
  try {
    const key = await passwordKey(password, unhex(record.kdf.salt), ITERATIONS, ['decrypt']);
    bytes = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unhex(record.cipher.iv),
      additionalData: utf8(JSON.stringify(metadata(record))) }, key, unhex(record.ciphertext)));
  } catch { throw new Error('WALLET_DECRYPT_FAILED'); }
  try {
    const payload = JSON.parse(text(bytes));
    if (payload.name !== record.name || payload.publicKey !== record.publicKey
        || await publicKey(payload.phrase) !== record.publicKey) throw new Error('WALLET_IDENTITY_MISMATCH');
    return { phrase: normalizePhrase(payload.phrase), name: payload.name, publicKey: payload.publicKey,
      ...(payload.binding ? { binding: validateBinding(payload.binding) } : {}) };
  } finally { bytes.fill(0); }
}
