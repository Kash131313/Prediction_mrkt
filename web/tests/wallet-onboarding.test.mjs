import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { BrowserVault, VaultSession } from '../src/core/vault.js';
import { WalletOnboarding } from '../src/core/wallet-onboarding.js';
import { normalizePhrase, openWallet, publicKey, sealWallet } from '../src/core/wallet-crypto.js';
import { CONFIG } from '../src/config.js';

const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const binding = { address: '0:' + 'a'.repeat(64), codeHash: 'b'.repeat(64), kind: 'existing' };
const password = 'WebTest123';
const vault = () => new BrowserVault({ indexedDB: new IDBFactory() });
const reader = { restore: async () => binding, create: async () => ({ ...binding, kind: 'new' }) };

test('new wallet requires a three-word backup check before an encrypted atomic save', async () => {
  const store = vault(), setup = new WalletOnboarding(store, reader);
  const draft = await setup.prepare('new', 'Synthetic_1');
  assert.equal(normalizePhrase(draft.phrase), draft.phrase);
  assert.equal(await store.read(), null);
  await assert.rejects(setup.save(password), /BACKUP_REQUIRED/);
  const indices = setup.challenge(); assert.equal(new Set(indices).size, 3);
  assert.throws(() => setup.confirmBackup(['wrong', 'wrong', 'wrong']), /BACKUP_CHECK_FAILED/);
  setup.confirmBackup(indices.map(i => draft.phrase.split(' ')[i]));
  await setup.save(password);
  const record = await store.read(), payload = await openWallet(record, password);
  assert.equal(payload.phrase, draft.phrase); assert.equal(payload.binding.kind, 'new');
  assert.ok(!JSON.stringify(record).includes(draft.phrase)); assert.ok(!JSON.stringify(record).includes(binding.address));
  assert.throws(() => setup.challenge(), /SETUP_INVALID/);
  await assert.rejects(setup.prepare('new', 'OtherName'), /ALREADY_SAVED/);
});

test('restoration saves the verified historical address inside ciphertext and opens only by password', async () => {
  const store = vault(), setup = new WalletOnboarding(store, reader);
  const draft = await setup.prepare('existing', 'Synthetic_1', phrase);
  assert.ok(!('phrase' in draft));
  await setup.save(password);
  const session = new VaultSession(store), identity = await session.unlock(password);
  assert.deepEqual(identity.binding, binding); assert.equal(identity.publicKey, await publicKey(phrase));
  identity.binding.address = '0:' + 'f'.repeat(64);
  assert.equal(session.identity.binding.address, binding.address);
  await assert.rejects(session.unlock('wrong')); assert.equal(session.identity, null);
});

test('cancellation revokes a late restore and never leaves plaintext or a saved wallet', async () => {
  const store = vault(); let finish;
  const setup = new WalletOnboarding(store, { ...reader, restore: () => new Promise(resolve => { finish = resolve; }) });
  const pending = setup.prepare('existing', 'Synthetic_1', phrase);
  while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
  setup.cancel(); finish(binding);
  await assert.rejects(pending, /SESSION_CHANGED/); assert.equal(await store.read(), null);
  await assert.rejects(setup.save(password), /BACKUP_REQUIRED/);
});

test('cancellation during encryption cannot commit the draft or overwrite a different wallet', async () => {
  const store = vault(), setup = new WalletOnboarding(store, reader);
  await setup.prepare('existing', 'Synthetic_1', phrase);
  const pending = setup.save(password); setup.cancel();
  await assert.rejects(pending, /SESSION_CHANGED/); assert.equal(await store.read(), null);
  const foreign = await sealWallet({ phrase, name: 'OtherName', binding }, password);
  await setup.prepare('existing', 'Synthetic_1', phrase);
  await store.create(foreign);
  await assert.rejects(setup.save(password)); assert.deepEqual(await store.read(), foreign);
});

test('deletion compares the selected wallet and cannot remove a replacement from another tab', async () => {
  const store = vault();
  const old = await sealWallet({ phrase, name: 'Synthetic_1', binding }, password);
  const next = await sealWallet({ phrase, name: 'OtherName', binding }, password);
  await store.create(old); await store.forget(old); await store.create(next);
  await assert.rejects(store.forget(old)); assert.deepEqual(await store.read(), next);
  await store.forget(next); assert.equal(await store.read(), null);
});

test('a cross-tab lock revokes both existing sessions and in-flight password checks', async () => {
  const store = vault(); await store.create(await sealWallet({ phrase, name: 'Synthetic_1', binding }, password));
  let locked = 0, finish;
  const channel = { onmessage: null, postMessage() {}, close() {} };
  const session = new VaultSession(store, { channel, onLock: () => locked++, decrypt: () => new Promise(resolve => { finish = resolve; }) });
  const pending = session.unlock(password);
  while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
  channel.onmessage({ data: { type: 'lock' } }); finish({ phrase, name: 'Synthetic_1', publicKey: await publicKey(phrase), binding });
  await assert.rejects(pending, /SESSION_CHANGED/); assert.equal(session.identity, null); assert.equal(locked, 1);
});

test('forgetting the encrypted copy retains the public pending intent for seed-based recovery', async () => {
  const store = vault(), key = await publicKey(phrase);
  const record = await sealWallet({ phrase, name: 'Synthetic_1', binding: { ...binding, kind: 'new' } }, password);
  await store.create(record);
  const pending = { version: 1, context: { origin: CONFIG.api, marketCodeHash: 'c'.repeat(64), walletCodeHash: binding.codeHash },
    address: binding.address, publicKey: key, walletName: 'Synthetic_1', requestId: 'd'.repeat(64), status: 'uncertain', error: null };
  await store.writeRegistration(pending, { create: true, expectedWallet: record });
  await store.forget(record);
  const setup = new WalletOnboarding(store, { ...reader, restore: async () => { throw new Error('WALLET_RESTORE_NOT_FOUND'); },
    resumeRegistration: async (publicKey, name, intent) => {
      assert.equal(publicKey, key); assert.equal(name, 'Synthetic_1'); assert.deepEqual(intent, pending);
      return { ...binding, kind: 'new' };
    } });
  await setup.prepare('existing', 'Synthetic_1', phrase); await setup.save(password);
  assert.deepEqual(await store.readRegistration({ publicKey: key, name: 'Synthetic_1' }), pending);
  assert.equal((await openWallet(await store.read(), password)).binding.kind, 'new');
});
