import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, pbkdf2Sync, sign } from 'node:crypto';
import { normalizePhrase, newPhrase, publicKey, signBytes, sealWallet, openWallet, validateEnvelope, validatePassword } from '../src/core/wallet-crypto.js';
import { hex, utf8, parseUnits, formatUnits, canonicalAddress } from '../src/core/bytes.js';

// Public BIP39 test vector only. Never import user/test-account secret files.
const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const password = 'WebTest123';

test('wallet derivation and signatures match independent BIP39 + Ed25519 implementation', async () => {
  const seed = pbkdf2Sync(phrase.normalize('NFKD'), 'mnemonic', 2048, 64, 'sha512').subarray(0, 32);
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  const expected = createPublicKey(key).export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
  assert.equal(await publicKey(phrase), expected);
  const bytes = utf8('#4ALL synthetic compatibility proof');
  assert.equal(await signBytes(phrase, bytes, expected), sign(null, bytes, key).toString('hex'));
  await assert.rejects(signBytes(phrase, bytes, 'f'.repeat(64)), /IDENTITY_MISMATCH/);
  seed.fill(0);
});

test('mnemonic checksum/length and new password rules match the native wallet', () => {
  assert.equal(normalizePhrase(`  ${phrase.replaceAll(' ', '\n')}  `), phrase);
  assert.equal(normalizePhrase(newPhrase()).split(' ').length, 12);
  for (const bad of ['', phrase.replace('about', 'abandon'), phrase + ' about']) assert.throws(() => normalizePhrase(bad));
  for (const bad of ['1234', 'weakpassword', 'NoNumbers', 'lowercase123', 'Long123\n']) assert.throws(() => validatePassword(bad));
});

test('encrypted envelopes are randomized, authenticated and never contain cleartext secrets', async () => {
  const a = await sealWallet({ phrase, name: 'Synthetic_1' }, password);
  const b = await sealWallet({ phrase, name: 'Synthetic_1' }, password);
  assert.notEqual(a.ciphertext, b.ciphertext);
  assert.ok(!JSON.stringify(a).includes(phrase)); assert.ok(!JSON.stringify(a).includes(password));
  assert.equal((await openWallet(a, password)).phrase, phrase);
  await assert.rejects(openWallet(a, 'wrong'), /DECRYPT_FAILED/);
  for (const change of [r => r.name = 'Other_1', r => r.publicKey = 'f'.repeat(64),
    r => r.ciphertext = (parseInt(r.ciphertext.slice(0,2),16)^1).toString(16).padStart(2,'0') + r.ciphertext.slice(2), r => r.cipher.iv = '00'.repeat(12)]) {
    const tampered = structuredClone(a); change(tampered);
    await assert.rejects(openWallet(tampered, password));
  }
  const invalid = structuredClone(a); invalid.kdf.iterations = 999999999;
  assert.throws(() => validateEnvelope(invalid));
  assert.throws(() => validateEnvelope({ ...a, phrase }), /INVALID_WALLET_FILE/);
});

test('token arithmetic preserves values beyond Number precision and rejects ambiguous amounts', () => {
  for (const amount of ['0', '0.000000001', '9007199254740993.000000001', '123.123456789']) {
    assert.equal(formatUnits(parseUnits(amount)), amount);
  }
  for (const bad of ['1e3', '-1', '01', ' 1', '1,2', '0.0000000001', 'Infinity', '1.']) assert.throws(() => parseUnits(bad));
  assert.throws(() => parseUnits('340282366920938463463374607432'));
  assert.equal(hex(new Uint8Array([0, 255])), '00ff');
});

test('address parsing never discards a foreign DApp identifier', () => {
  const dapp = 'a'.repeat(64), account = 'b'.repeat(64);
  assert.equal(canonicalAddress(`${dapp}::${account}`, dapp), `0:${account}`);
  assert.throws(() => canonicalAddress(`${'c'.repeat(64)}::${account}`, dapp));
  assert.throws(() => canonicalAddress('0:invalid', dapp));
});
