import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { IDBFactory } from 'fake-indexeddb';
import { BrowserVault } from '../src/core/vault.js';
import { publicKey, sealWallet } from '../src/core/wallet-crypto.js';
import { WalletRegistration, validateChallenge, postRegistration } from '../src/core/wallet-registration.js';
import { CONFIG } from '../src/config.js';
const protocol = createRequire(import.meta.url)('../../media-server/wallet-registrar/protocol.cjs');
// Public BIP39 vector; no live registration/funding and no native secrets.
const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const password = 'WebTest123', key = await publicKey(phrase), time = 1_800_000_000_000;
const identity = { name: 'Synthetic_1', publicKey: key, binding: { address: '0:' + 'a'.repeat(64), codeHash: 'b'.repeat(64), kind: 'new' } };
const context = { origin: CONFIG.api, marketCodeHash: 'c'.repeat(64), walletCodeHash: identity.binding.codeHash };
const reader = { registrationContext: async () => context };
function challenge(action, requestId, id = 'd'.repeat(64)) {
  const expiresAt = time + 90_000;
  return { challengeId: id, address: identity.binding.address, expiresAt,
    message: protocol.payload({ ...context, market: CONFIG.market, dapp: CONFIG.dapp }, id,
      { publicKey: key, walletName: identity.name }, identity.binding.address, action, requestId, expiresAt) };
}
async function fixture(post) {
  const vault = new BrowserVault({ indexedDB: new IDBFactory() });
  await vault.create(await sealWallet({ phrase, name: identity.name, binding: identity.binding }, password));
  return { vault, client: new WalletRegistration(vault, reader, {}, { post }) };
}

test('registration proof matches the native server protocol; intent commits before POST and contains no secret', async () => {
  let ch, authorized = false;
  const { vault, client } = await fixture(async (path, body) => {
    if (path === '/v1/challenges') { ch = challenge(body.action, body.requestId); return ch; }
    assert.equal(path, '/v1/registrations'); assert.equal(authorized, true);
    const pending = await vault.readRegistration(identity);
    // Запись о заявке сохранена до отправки (при повторе — прежняя, со статусом от службы).
    assert.ok(['uncertain', 'queued'].includes(pending.status)); assert.equal(pending.requestId, ch.challengeId);
    assert.ok(!JSON.stringify(pending).includes(phrase)); assert.ok(!JSON.stringify(pending).includes(password));
    assert.deepEqual(Object.keys(body).sort(), ['challengeId', 'signature']);
    assert.doesNotThrow(() => protocol.proof(key, ch.message, body.signature));
    return { requestId: ch.challengeId, address: identity.binding.address, status: 'queued', error: null };
  });
  const result = await client.run(identity, password, { start: true, onAuthorized: () => { authorized = true; } });
  assert.equal(result.status, 'queued'); assert.deepEqual(await client.read(identity), result);
  // «Попробовать снова» (20.11.2026): новая подписанная заявка register; служба узнаёт прежнюю по владельцу и имени.
  const again = await client.run(identity, password, { start: true });
  assert.equal(again.requestId, result.requestId); assert.equal(ch.message.includes('"action":"register"'), true);
});

test('lost response recovers only by signed status, retaining the original request ID across a new client', async () => {
  let calls = 0;
  const { vault, client } = await fixture(async (path, body) => {
    if (path === '/v1/challenges') return challenge(body.action, body.requestId);
    calls++; throw new Error('REGISTRATION_NETWORK');
  });
  await assert.rejects(client.run(identity, password, { start: true }), /REGISTRATION_NETWORK/);
  const pending = await client.read(identity); assert.equal(pending.status, 'uncertain');
  const restarted = new WalletRegistration(vault, reader, {}, { post: async (path, body) => {
    if (path === '/v1/challenges') {
      assert.equal(body.action, 'status'); assert.equal(body.requestId, pending.requestId);
      return challenge(body.action, body.requestId, 'e'.repeat(64));
    }
    calls++;
    return { requestId: pending.requestId, address: identity.binding.address, status: 'active' };
  } });
  assert.equal((await restarted.run(identity, password, { start: false })).status, 'active'); assert.equal(calls, 2);
});

test('wrong password and substituted or expired challenges never reach registration or save an intent', async () => {
  for (const change of [null, ch => ch.address = '0:' + 'f'.repeat(64), ch => ch.expiresAt = time - 1,
    ch => ch.message = ch.message.replace('"action":"register"', '"action":"status"'), ch => ch.message += ' ',
    ch => ch.message = ch.message.replace(context.marketCodeHash, 'f'.repeat(64)), ch => ch.extra = phrase]) {
    const { vault, client } = await fixture(async (path, body) => {
      assert.equal(path, '/v1/challenges'); const ch = challenge(body.action, body.requestId); change?.(ch); return ch;
    });
    await assert.rejects(client.run(identity, change ? password : 'wrong', { start: true }));
    assert.equal(await vault.readRegistration(identity), null);
  }
});

test('device clock and time zone do not matter: the registrar checks expiry itself', async () => {
  // The challenge expires at time + 90 s (Jan 2027), the real clock of this run is
  // months away from it — like a phone whose time is set wrong.
  assert.ok(Math.abs(Date.now() - time) > 3600_000);
  assert.equal(typeof validateChallenge(challenge('register', null), identity, context, 'register', null), 'string');
  let registered = 0;
  const { client } = await fixture(async (path, body) => {
    if (path === '/v1/challenges') return challenge(body.action, body.requestId);
    registered++; return { requestId: 'd'.repeat(64), status: 'queued', address: identity.binding.address };
  });
  assert.equal((await client.run(identity, password, { start: true })).status, 'queued');
  assert.equal(registered, 1);
});

test('storage failure and cancellation after confirmation prevent any registration POST', async () => {
  for (const mode of ['cancel', 'storage']) {
    const controller = new AbortController(); let submitted = 0;
    const { vault, client } = await fixture(async (path, body) => {
      if (path === '/v1/challenges') return challenge(body.action, body.requestId);
      submitted++; throw new Error('UNEXPECTED');
    });
    if (mode === 'storage') vault.writeRegistration = async () => { throw new Error('DISK_FULL'); };
    await assert.rejects(client.run(identity, password, { start: true, signal: controller.signal,
      onAuthorized: () => { if (mode === 'cancel') controller.abort(); } }));
    assert.equal(submitted, 0); assert.equal(await vault.readRegistration(identity), null);
  }
});

test('simultaneous tabs can persist only one registration intent before posting', async () => {
  let submitted = 0, challenges = 0, release;
  const barrier = new Promise(resolve => { release = resolve; });
  const { vault } = await fixture();
  const post = async (path, body) => {
    if (path === '/v1/challenges') { if (++challenges === 2) release(); await barrier; return challenge(body.action, body.requestId); }
    submitted++; return { requestId: 'd'.repeat(64), address: identity.binding.address, status: 'queued' };
  };
  const a = new WalletRegistration(vault, reader, {}, { post });
  const b = new WalletRegistration(vault, reader, {}, { post });
  const results = await Promise.allSettled([a.run(identity, password, { start: true }), b.run(identity, password, { start: true })]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1); assert.equal(submitted, 1);
});

test('missing server request retains its durable identity and never permits blind resubmission', async () => {
  let action = 'register';
  const { client } = await fixture(async (path, body) => {
    if (path === '/v1/challenges') { action = body.action; return challenge(body.action, body.requestId); }
    if (action === 'register') throw new Error('REGISTRATION_NETWORK');
    throw new Error('REQUEST_NOT_FOUND');
  });
  await assert.rejects(client.run(identity, password, { start: true }));
  await assert.rejects(client.run(identity, password, { start: false }), /REQUEST_NOT_FOUND/);
  const pending = await client.read(identity); assert.equal(pending.error, 'REQUEST_NOT_FOUND');
  assert.equal(pending.requestId, 'd'.repeat(64));
  // Повтор идёт только новой подписанной заявкой register; сохранённая запись не теряется.
  await assert.rejects(client.run(identity, password, { start: true }), /REGISTRATION_NETWORK/);
  assert.equal((await client.read(identity)).requestId, 'd'.repeat(64));
});

test('HTTP transport permits only two fixed same-origin POST routes without cookies or redirects', async () => {
  let count = 0;
  const fetchImpl = async (url, options) => {
    count++; assert.equal(url, '/wallet-registrar/v1/challenges'); assert.equal(options.credentials, 'omit');
    assert.equal(options.mode, 'same-origin'); assert.equal(options.redirect, 'error'); assert.equal(options.cache, 'no-store');
    return new Response(JSON.stringify({ error: 'REGISTRATION_DISABLED', diagnostic: phrase }), { status: 503 });
  };
  await assert.rejects(postRegistration('/v1/challenges', {}, { fetchImpl }), /^Error: REGISTRATION_DISABLED$/);
  await assert.rejects(postRegistration('/other', {}, { fetchImpl }), /PROOF_CONTEXT/); assert.equal(count, 1);
});

test('late status replies cannot overwrite a newer result saved by another tab', async () => {
  const { vault, client } = await fixture(async (path, body) => path === '/v1/challenges'
    ? challenge(body.action, body.requestId) : { requestId: 'd'.repeat(64), address: identity.binding.address, status: 'queued' });
  await client.run(identity, password, { start: true });
  const previous = await client.read(identity), wallet = await vault.read();
  const next = { ...previous, status: 'active' };
  await vault.writeRegistration(next, { expectedWallet: wallet, expectedRegistration: previous });
  await assert.rejects(vault.writeRegistration({ ...previous, status: 'checking' }, { expectedWallet: wallet, expectedRegistration: previous }));
  assert.equal((await client.read(identity)).status, 'active');
});

test('invalid receipts leave the original durable intent intact', async () => {
  for (const reply of [null, { requestId: 'd'.repeat(64), address: '0:' + 'f'.repeat(64), status: 'active' },
    { requestId: 'd'.repeat(64), address: identity.binding.address, status: 'invented' },
    { requestId: 'd'.repeat(64), address: identity.binding.address, status: 'active', password }]) {
    const { client } = await fixture(async (path, body) => path === '/v1/challenges' ? challenge(body.action, body.requestId) : reply);
    await assert.rejects(client.run(identity, password, { start: true }), /REGISTRATION_RESPONSE/);
    const pending = await client.read(identity); assert.equal(pending.status, 'uncertain');
    assert.ok(!JSON.stringify(pending).includes(password));
  }
});
