// Public fixture identity only. Never import Test13's seed or native wallet data.
import { readFile } from 'node:fs/promises';
import init, { execute } from '../public/sdk/fourall_web_chain.js';
import { walletReader } from '../src/core/wallet-identity.js';
import { fetchAccount } from '../src/core/read-network.js';
import { CONFIG } from '../src/config.js';
await init({ module_or_path: await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm', import.meta.url)) });
const contracts = JSON.parse(await readFile(new URL('../src/generated/contracts.json', import.meta.url)));
const fixtures = JSON.parse(await readFile(new URL('../tests/fixtures/wallet-notification-identity.json', import.meta.url)));
const chain = { call: async request => JSON.parse(execute(JSON.stringify(request))) };
const marketSnapshot = (_, account) => ({ get: async (name, input) => chain.call({ op: 'getter', account,
  address: CONFIG.market, abi: JSON.stringify(contracts.pm), decodeAbi: JSON.stringify(contracts.pmDecode), name, input, now: Math.floor(Date.now() / 1000) }) });
const reader = walletReader({ chain, fetchAccount, marketSnapshot, contracts, config: CONFIG });
const f = fixtures.find(item => item.name === 'Test13');
try {
  const binding = await reader.restore(f.publicKey, f.name);
  const snapshot = await reader.snapshot({ publicKey: f.publicKey, name: f.name, binding });
  const quote = name => chain.call({ op: 'getter', account: snapshot.account, address: binding.address,
    abi: JSON.stringify(contracts.wallet), decodeAbi: JSON.stringify(contracts.wallet), name,
    input: name === 'estimateBatchTransferGas' ? { recipientCount: '2' } : {}, now: Math.floor(Date.now() / 1000) });
  const single = await quote('estimateWithdrawGas'), batch = await quote('estimateBatchTransferGas');
  console.log(JSON.stringify({ checkedAt: new Date().toISOString(), name: f.name, address: binding.address,
    codeHash: binding.codeHash, ownedActiveAccountVerified: true, snapshotHash: snapshot.snapshotHash,
    balancesNano: snapshot.balances, networkReserveNano: { single: single.value0, batchTwo: batch.value0 },
    sendsTransactions: false }, null, 2));
} catch (error) {
  const safe = ['CHAIN_NETWORK', 'CHAIN_QUERY_FAILED', 'ACCOUNT_NOT_FOUND', 'WALLET_IDENTITY_MISMATCH', 'WALLET_RESTORE_NOT_FOUND'];
  console.error('PUBLIC_WALLET_CHECK_FAILED', safe.includes(error.message) ? error.message : 'VALIDATION_FAILED');
  process.exitCode = 1;
}
