import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { BrowserVault, VaultSession } from '../src/core/vault.js';
import { sealWallet } from '../src/core/wallet-crypto.js';

const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const record = await sealWallet({ phrase, name: 'Synthetic_1' }, 'WebTest123');
const factory = () => new BrowserVault({ indexedDB: new IDBFactory() });
test('encrypted wallet creation commits atomically and never overwrites an existing wallet', async () => {
  const vault = factory(); assert.equal(await vault.read(), null);
  await vault.create(record); assert.deepEqual(await vault.read(), record);
  await assert.rejects(vault.create(record)); assert.deepEqual(await vault.read(), record);
  await vault.forget(); assert.equal(await vault.read(), null);
});
test('session exposes only identity; failed password cannot leave the previous session open', async () => {
  const vault = factory(); await vault.create(record);
  const session = new VaultSession(vault);
  assert.deepEqual(Object.keys(await session.unlock('WebTest123')).sort(), ['name', 'publicKey']);
  assert.ok(!JSON.stringify(session.identity).includes(phrase));
  await assert.rejects(session.unlock('wrong')); assert.equal(session.identity, null);
});
test('locking during decryption prevents a late unlock result from reopening the wallet', async () => {
  const vault = factory(); await vault.create(record); let finish;
  const session = new VaultSession(vault, { decrypt: () => new Promise(resolve => { finish = resolve; }) });
  const result = session.unlock('irrelevant');
  while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
  session.lock(); finish({ phrase, name: record.name, publicKey: record.publicKey });
  await assert.rejects(result, /SESSION_CHANGED/); assert.equal(session.identity, null);
});
test('deleting the wallet in another tab and close revoke pending unlocks', async () => {
  for (const action of ['forget', 'close']) {
    const vault = factory(); await vault.create(record); let finish;
    const session = new VaultSession(vault, { decrypt: () => new Promise(resolve => { finish = resolve; }) });
    const result = session.unlock('irrelevant');
    while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
    if (action === 'forget') await vault.forget(); else session.close();
    finish({ phrase, name: record.name, publicKey: record.publicKey });
    await assert.rejects(result, /SESSION_CHANGED/); assert.equal(session.identity, null);
  }
});
