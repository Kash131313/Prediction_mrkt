import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {ed25519} from '@noble/curves/ed25519.js';
import init, {execute} from '../public/sdk/fourall_web_chain.js';
import {keeperAction, transientNodeError} from '../server/market-keeper.mjs';

test('keeper moves events only when their deadline has passed', () => {
  const now = 1_000_000;
  assert.equal(keeperAction({status: 3, coolingEnd: now - 1}, now), 'finalizeEvent');
  assert.equal(keeperAction({status: 3, coolingEnd: now + 60}, now), null);
  assert.equal(keeperAction({status: 1, resolveBy: now - 1}, now), 'syncEvent');
  assert.equal(keeperAction({status: 1, resolveBy: now + 1}, now), null);
  assert.equal(keeperAction({status: 2, deadline: now - 1}, now), 'syncEvent');
  assert.equal(keeperAction({status: 4, disputeExpiresAt: now - 1}, now), 'syncEvent');
  assert.equal(keeperAction({status: 4, disputeExpiresAt: 0}, now), null);
  assert.equal(keeperAction({status: 6}, now, {completed: false}), 'continueAutoSettlement');
  assert.equal(keeperAction({status: 5}, now, {completed: true}), null);
  assert.equal(keeperAction({status: 7, coolingEnd: 1}, now), null);
});

test('keeper builds signed external calls only for the three public PM5 functions', async () => {
  await init({module_or_path: await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm', import.meta.url))});
  const run = r => JSON.parse(execute(JSON.stringify(r)));
  const sk = ed25519.utils.randomSecretKey(), publicKey = Buffer.from(ed25519.getPublicKey(sk)).toString('hex');
  for (const method of ['continueAutoSettlement', 'finalizeEvent', 'syncEvent']) {
    const args = {op: 'keeperPrepare', method, eventId: 28, publicKey, nowMs: 1_794_000_000_000};
    const {hashToSign} = run(args);
    const signature = Buffer.from(ed25519.sign(Buffer.from(hashToSign, 'hex'), sk)).toString('hex');
    const out = run({...args, op: 'keeperAttach', signature});
    assert.match(out.messageId, /^[a-f0-9]{64}$/); assert.ok(out.body.length > 100); assert.equal(out.expiresAt, 1_794_000_060);
    assert.throws(() => run({...args, op: 'keeperAttach', signature: '00'.repeat(64)}));
  }
  for (const method of ['upgradeCode', 'setConfig', 'claimWinnings', 'withdraw']) assert.throws(() => run({op: 'keeperPrepare', method, eventId: 1, publicKey, nowMs: 1_794_000_000_000}));
  assert.equal(transientNodeError('The message redirection to the Block Producer has failed'), true);
});
