import { canonicalAddress, digest, hex, utf8, formatUnits } from './bytes.js';
import { validateName } from './wallet-crypto.js';

const zero = /^0:0{64}$/;
const integer = value => {
  if (typeof value !== 'string' || !/^(?:0x[0-9a-f]+|[0-9]+)$/i.test(value)) throw new Error('WALLET_IDENTITY_MISMATCH');
  return BigInt(value);
};

export async function verifyWalletAccount(info, { address, publicKey, name, market, codeHashes }) {
  validateName(name);
  if (!/^[0-9a-f]{64}$/.test(publicKey) || /^0{64}$/.test(publicKey)) throw new Error('WALLET_IDENTITY_MISMATCH');
  const fields = info?.fields, key = BigInt('0x' + publicKey);
  if (info?.address !== address || !info.active || !codeHashes.includes(info.codeHash)
      || !fields || integer(fields._pubkey) !== key || integer(fields._ownerPubkey) !== key
      || fields._constructorFlag !== true || fields.predictionMarket !== market
      || integer(fields._walletNameHash) !== BigInt('0x' + hex(await digest(utf8(name))))) {
    throw new Error('WALLET_IDENTITY_MISMATCH');
  }
  const nativeBalance = formatUnits(info.balance);
  const balances = {};
  for (const name of ['vmshell', 'nackl', 'shell', 'usdc']) {
    formatUnits(info.balances?.[name], name === 'usdc' ? 6 : 9);
    balances[name] = info.balances[name];
  }
  if (balances.vmshell !== info.balance || !/^[0-9a-f]{64}$/.test(info.snapshotHash)) throw new Error('WALLET_IDENTITY_MISMATCH');
  return { address, codeHash: info.codeHash, nativeBalance, balances, snapshotHash: info.snapshotHash };
}

// Dependencies are explicit so compatibility/error tests use fixed snapshots,
// never real user secrets or live registration/funding.
export function walletReader({ chain, fetchAccount, marketSnapshot, contracts, config }) {
  const templatesCache=new Map(),accounts=new Map();
  const identityKey=identity=>JSON.stringify([identity.publicKey,identity.name,identity.binding?.address]);
  async function templates(publicKey,name,signal){
    signal?.throwIfAborted();const key=JSON.stringify([publicKey,name]);
    if(!templatesCache.has(key)){if(templatesCache.size>=64)templatesCache.delete(templatesCache.keys().next().value);
      const task=Promise.all([contracts.walletCurrent,contracts.walletLegacy].map(tvc=>chain.call({op:'derive',publicKey,name,tvc,abi:JSON.stringify(contracts.wallet)})));
      templatesCache.set(key,task);void task.catch(()=>templatesCache.delete(key));}
    const value=await templatesCache.get(key);signal?.throwIfAborted();return value;
  }
  async function sharedOwned(identity,signal,fresh=false){
    signal?.throwIfAborted();const key=identityKey(identity),saved=accounts.get(key);
    if(saved&&!saved.signal?.aborted&&(!fresh&&(saved.pending||Date.now()-saved.at<3000))){
      const value=await saved.value;signal?.throwIfAborted();return structuredClone(value);
    }
    if(accounts.size>=64)accounts.delete(accounts.keys().next().value);
    const entry={pending:true,signal,at:0,value:owned(identity.publicKey,identity.name,identity.binding.address,signal)};accounts.set(key,entry);
    try{const value=await entry.value;signal?.throwIfAborted();entry.pending=false;entry.at=Date.now();return structuredClone(value);}
    catch(error){if(accounts.get(key)===entry)accounts.delete(key);throw error;}
  }
  async function registeredAddress(name, signal) {
    validateName(name);
    const account = await fetchAccount(config.market, { signal });
    const result = await marketSnapshot(chain, account, signal).get('getAddressByWalletName', { walletName: name });
    const address = canonicalAddress(result.value0, config.dapp);
    return zero.test(address) ? null : address;
  }
  async function owned(publicKey, name, address, signal) {
    address = canonicalAddress(address, config.dapp);
    const [current, legacy] = await templates(publicKey, name, signal);
    const account = await fetchAccount(address, { signal });
    const info = await chain.call({ op: 'account', account, address, abi: JSON.stringify(contracts.wallet) }, { signal });
    signal?.throwIfAborted();
    const verified = await verifyWalletAccount(info, { address, publicKey, name, market: config.market, codeHashes: [current.codeHash, legacy.codeHash] });
    signal?.throwIfAborted();
    return { ...verified, account, codeHashes: [current.codeHash, legacy.codeHash] };
  }
  return {
    registeredAddress,
    invalidate(identity){accounts.delete(identityKey(identity));},
    async codeHashes(identity, signal) { return (await templates(identity.publicKey, identity.name, signal)).map(template => template.codeHash); },
    async resolveNames(names, signal) {
      if (!names.length) return new Map();
      names.forEach(validateName);
      const account = await fetchAccount(config.market, { signal });
      const snapshot = marketSnapshot(chain, account, signal), result = new Map();
      for (const name of new Set(names)) {
        signal?.throwIfAborted();
        const value = await snapshot.get('getAddressByWalletName', { walletName: name });
        const address = canonicalAddress(value.value0, config.dapp);
        if (zero.test(address)) throw new Error('TRANSFER_NAME_NOT_REGISTERED');
        result.set(name, address);
      }
      return result;
    },
    async snapshot(identity, signal) {
      if (!identity.binding) throw new Error('WALLET_IDENTITY_MISMATCH');
      return sharedOwned(identity,signal,true);
    },
    async create(publicKey, name, signal) {
      if (await registeredAddress(name, signal)) throw new Error('WALLET_NAME_TAKEN');
      const [current] = await templates(publicKey, name, signal);
      return { address: current.address, codeHash: current.codeHash, kind: 'new' };
    },
    async restore(publicKey, name, signal) {
      const address = await registeredAddress(name, signal);
      if (!address) throw new Error('WALLET_RESTORE_NOT_FOUND');
      const verified = await owned(publicKey, name, address, signal);
      return { address, codeHash: verified.codeHash, kind: 'existing' };
    },
    async resumeRegistration(publicKey, name, pending, signal) {
      const [current] = await templates(publicKey, name, signal);
      if (pending.publicKey !== publicKey || pending.walletName !== name || pending.address !== current.address
          || pending.context.walletCodeHash !== current.codeHash) throw new Error('WALLET_IDENTITY_MISMATCH');
      return { address: current.address, codeHash: current.codeHash, kind: 'new' };
    },
    async overview(identity, signal) {
      if (!identity.binding) throw new Error('WALLET_IDENTITY_MISMATCH');
      if(identity.binding.kind!=='new')return {state:'active',...await sharedOwned(identity,signal)};
      const address = await registeredAddress(identity.name, signal);
      if (!address && identity.binding.kind === 'new') return { state: 'unregistered', address: identity.binding.address };
      if (!address || address !== identity.binding.address) throw new Error('WALLET_IDENTITY_MISMATCH');
      const info = await owned(identity.publicKey, identity.name, address, signal);
      return { state: 'active', ...info };
    },
    async registrationContext(identity, trust, signal) {
      if (!trust?.enabled || trust.version !== 1 || trust.origin !== config.api) throw new Error('REGISTRATION_DISABLED');
      const [current] = await templates(identity.publicKey, identity.name, signal);
      if (identity.binding?.address !== current.address || identity.binding.codeHash !== current.codeHash) throw new Error('WALLET_IDENTITY_MISMATCH');
      const account = await fetchAccount(config.market, { signal });
      const market = await chain.call({ op: 'inspect', account, address: config.market }, { signal });
      // Доверенных версий кода маркета может быть несколько: сайт заранее знает и прежнюю, и новую
      // (обновление PM5 проходит без выпуска сайта в ту же минуту).
      const trusted = Array.isArray(trust.marketCodeHashes) ? trust.marketCodeHashes : [trust.marketCodeHash];
      if (!market.active || !trusted.includes(market.codeHash)) throw new Error('CODE_MISMATCH');
      return { origin: trust.origin, marketCodeHash: market.codeHash, walletCodeHash: current.codeHash };
    },
  };
}
