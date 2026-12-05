import {readSecondaryHistory} from './secondary-history.js';
import { CONFIG } from '../config.js';
import { canonicalAddress, formatUnits } from './bytes.js';
import { uint, small, boolean, readCatalogEvent, TOKENS } from './market.js';
import { deadline } from './read-network.js';
import { secondaryQuote,readSecondaryMarket } from './secondary-market.js';
import { readMarketSettlement } from './market-settlement.js';

const MAX_ID = BigInt(Number.MAX_SAFE_INTEGER), MAX_INDEX = 100_000;
export const LEGACY_PERSONAL_CODE = '18d700b97b9d01105a67889c63e2dfa6ba0a87b7093f3e731f9869d999d3bf75';
const id = value => { const result = uint(value, MAX_ID); if (result === '0') throw new Error('INVALID_PERSONAL_INDEX'); return result; };
const address = value => canonicalAddress(value, CONFIG.dapp);
const nonzero = value => { const result = address(value); if (/^0:0{64}$/.test(result)) throw new Error('INVALID_PERSONAL_OWNER'); return result; };

export async function readProfile(snapshot, wallet, { signal } = {}) {
  wallet = nonzero(wallet); signal?.throwIfAborted();
  const raw = await snapshot.get('getCreatorStats', { creator: wallet }), stats = {};
  for (const key of ['eventsTotal', 'eventsResolved', 'eventsCancelled', 'eventsTimedOut', 'eventsDisputed', 'warnings', 'tempBanUntil']) stats[key] = small(raw[key], 0xffffffff);
  stats.reputation = small(raw.reputation, 1000); stats.permanentBan = boolean(raw.permanentBan);
  // Match effectiveRating in the native UI, including older getters which
  // return zero until the first event. Never substitute a guessed default.
  stats.rating = stats.eventsTotal === 0 ? small((await snapshot.get('getConfig', { key: '15' })).value0, 1000) : stats.reputation;
  signal?.throwIfAborted(); return stats;
}

async function eventIndex(snapshot, wallet, countName, pageName, signal) {
  signal?.throwIfAborted();
  const count = small((await snapshot.get(countName, { user: wallet })).value0, MAX_INDEX), ids = new Set();
  for (let offset = 0; offset < count; offset += 100) {
    signal?.throwIfAborted();
    const limit = Math.min(100, count - offset);
    const page = (await snapshot.get(pageName, { user: wallet, offset: String(offset), limit: String(limit) })).value0;
    if (!Array.isArray(page) || page.length !== limit) throw new Error('INCOMPLETE_PERSONAL_INDEX');
    for (const value of page) {
      const valueId = id(value);
      if (ids.has(valueId)) throw new Error('INVALID_PERSONAL_INDEX');
      ids.add(valueId);
    }
  }
  return ids;
}
function indexedPosition(raw) {
  const row = { betId: id(raw.betId), eventId: id(raw.eventId), owner: nonzero(raw.owner), outcome: small(raw.outcome, 2), amountNano: uint(raw.amount) };
  if (!row.outcome || row.amountNano === '0') throw new Error('INVALID_PERSONAL_POSITION'); return row;
}
async function positionIndex(snapshot, wallet, signal) {
  signal?.throwIfAborted();
  const count = small((await snapshot.get('getUserBetCount', { user: wallet })).value0, MAX_INDEX), rows = new Map();
  const collect = raw => {
    const row = indexedPosition(raw), previous = rows.get(row.betId);
    // Repurchase repeats historical IDs; only identical current fields agree.
    if (previous && JSON.stringify(previous) !== JSON.stringify(row)) throw new Error('CONFLICTING_PERSONAL_POSITION');
    rows.set(row.betId, row);
  };
  if (snapshot.codeHash === LEGACY_PERSONAL_CODE) {
    if (count > 10_000) throw new Error('LEGACY_PERSONAL_LIMIT');
    const ids = new Set();
    for (let index = 0; index < count; index++) {
      signal?.throwIfAborted(); ids.add(id((await snapshot.get('getUserBetIdAt', { user: wallet, index: String(index) })).value0));
    }
    for (const betId of ids) {
      signal?.throwIfAborted(); collect({ ...await snapshot.get('getPosition', { betId }), betId });
    }
  } else for (let offset = 0; offset < count; offset += 100) {
    signal?.throwIfAborted();
    const limit = Math.min(100, count - offset);
    const page = (await snapshot.get('getUserPositionsPage', { user: wallet, offset: String(offset), limit: String(limit) })).value0;
    if (!Array.isArray(page) || page.length !== limit) throw new Error('INCOMPLETE_PERSONAL_INDEX');
    page.forEach(collect);
  }
  return rows;
}

// No partial successful result: complete indexes, events and positions all come
// from this one immutable account. Sold ownership comes from getPosition.
export async function readPersonalMarket(snapshot, wallet, { signal, onProgress = () => {} } = {}) {
  wallet = nonzero(wallet);
  const profile = await readProfile(snapshot, wallet, { signal });
  const created = await eventIndex(snapshot, wallet, 'getCreatedEventCount', 'getCreatedEventIdsPage', signal);
  const invited = await eventIndex(snapshot, wallet, 'getInvitationCount', 'getInvitationIdsPage', signal);
  const indexed = await positionIndex(snapshot, wallet, signal);
  const eventIds = new Set([...created, ...invited, ...[...indexed.values()].map(p => p.eventId)]);
  const events = [], byId = new Map();
  const sorted = [...eventIds].sort((a, b) => BigInt(a) > BigInt(b) ? -1 : 1);
  for (const eventId of sorted) {
    signal?.throwIfAborted();
    const meta = await snapshot.get('getEventMeta', { eventId });
    const creator = nonzero(meta.creator), opponent = address(meta.opponent), isPrivate = boolean(meta.isPrivate);
    const isPublished = boolean(meta.isPublished), inviteAccepted = boolean(meta.inviteAccepted);
    if (created.has(eventId) && creator !== wallet || invited.has(eventId) && (!isPrivate || opponent !== wallet)) throw new Error('PERSONAL_INDEX_OWNERSHIP');
    const event = { ...await readCatalogEvent(snapshot, eventId, { meta, signal }), creator, opponent, isPrivate, isPublished, inviteAccepted };
    if (isPrivate) {
      const privateMeta=await snapshot.get('getPrivateBetMeta',{eventId});
      event.creatorPublicationApproved=boolean(privateMeta.creatorPublicationApproved);
      event.opponentPublicationApproved=boolean(privateMeta.opponentPublicationApproved);
    }
    events.push(event); byId.set(eventId, event); onProgress(events.length, sorted.length);
  }
  const positions = [];
  for (const row of indexed.values()) {
    signal?.throwIfAborted();
    const full = await snapshot.get('getPosition', { betId: row.betId });
    if (JSON.stringify(indexedPosition({ ...full, betId: row.betId })) !== JSON.stringify(row)) throw new Error('CONFLICTING_PERSONAL_POSITION');
    const poolKind = small(full.poolKind, 2), claimed = boolean(full.claimed), listed = boolean(full.listed), askPriceNano = uint(full.askPrice);
    if (!poolKind || listed && (claimed || poolKind !== 2 || askPriceNano === '0') || !listed && askPriceNano !== '0') throw new Error('INVALID_PERSONAL_POSITION');
    const event = byId.get(row.eventId), token = TOKENS[event.tokenId];
    positions.push({ ...row, owned: row.owner === wallet, poolKind, claimed, listed, askPriceNano,
      amount: formatUnits(row.amountNano, token.decimals), askPrice: formatUnits(askPriceNano, token.decimals) });
  }
  signal?.throwIfAborted();
  return { wallet, profile, events, positions, created: [...created], invited: [...invited] };
}

// Only the connected identity can load this view. No seed, password or signing.
export function personalMarketService({ session, reader, chain, fetchAccount, marketSnapshot, archive, fetchImpl }) {
  async function withSnapshot(signal, task, {readAccount=true}={}) {
    const identity = session.identity, access = session.actionSignal;
    if (!identity?.binding) throw new Error('SESSION_CHANGED');
    const request = deadline(signal, 90_000);
    // Link UI cancellation, timeout and session revocation to all calls.
    const controller = new AbortController();
    const revoke = () => controller.abort();
    request.signal.addEventListener('abort', revoke, { once: true }); access.addEventListener('abort', revoke, { once: true });
    const check = () => { if (access.aborted || request.signal.aborted) revoke(); controller.signal.throwIfAborted();
      if (JSON.stringify(session.identity) !== JSON.stringify(identity)) throw new Error('SESSION_CHANGED'); };
    try {
      check();if(!readAccount){const result=await task(null,identity,controller.signal);check();return result;}
      await reader.snapshot(identity, controller.signal); check();
      const account = await fetchAccount(CONFIG.market, { signal: controller.signal }); check();
      const info = await chain.call({ op: 'inspect', account, address: CONFIG.market }, { signal: controller.signal }); check();
      if (!info.active || !/^[0-9a-f]{64}$/.test(info.codeHash)) throw new Error('INVALID_MARKET_ACCOUNT');
      const snapshot = { ...marketSnapshot(chain, account, controller.signal), codeHash: info.codeHash };
      const registered = address((await snapshot.get('getAddressByWalletName', { walletName: identity.name })).value0);
      if (registered !== identity.binding.address) throw new Error('WALLET_IDENTITY_MISMATCH');
      const result = await task(snapshot, identity, controller.signal); check();
      return result;
    } finally { controller.abort(); request.close(); request.signal.removeEventListener('abort', revoke); access.removeEventListener('abort', revoke); }
  }
  return {
    load({ signal, onProgress } = {}) {
      return withSnapshot(signal, async (snapshot, identity, access) => ({
        ...await readPersonalMarket(snapshot, identity.binding.address, { signal: access, onProgress }),
        name: identity.name, checkedAt: new Date().toISOString(),
      }));
    },
    trades({signal}={}) {
      return withSnapshot(signal,async(snapshot,identity,access)=>readSecondaryHistory({wallet:identity.binding.address,archive,chain,signal:access,fetchImpl,
        enrich:async(trades)=>{
          const account=await fetchAccount(CONFIG.market,{signal:access});access.throwIfAborted();
          const info=await chain.call({op:'inspect',account,address:CONFIG.market},{signal:access});if(!info.active||!/^[a-f0-9]{64}$/.test(info.codeHash))throw new Error('INVALID_MARKET_ACCOUNT');
          const snapshot=marketSnapshot(chain,account,access);
          const rows=[];for(const trade of trades){access.throwIfAborted();if(!trade.metadata_missing){rows.push(trade);continue;}
            const position=await snapshot.historyPosition(String(trade.bet_id),{signal:access});
            if(position.event_id!==trade.event_id)throw new Error('SECONDARY_HISTORY_READ');
            rows.push({...trade,event_title:position.event_title,outcome_label:position.outcome_label,amount_nano:position.amount_nano,bet_token:position.bet_token,metadata_missing:false});
          }return rows;
        }}),{readAccount:false});
    },
    offers({ signal } = {}) {
      return withSnapshot(signal, (snapshot, identity, access) => readSecondaryMarket(snapshot, identity.binding.address, { signal: access }));
    },
    secondary(request, { signal } = {}) {
      return withSnapshot(signal, (snapshot, identity, access) => secondaryQuote(snapshot, identity.binding.address, request, { signal: access }));
    },
    settlement(eventId, { signal } = {}) {
      return withSnapshot(signal, (snapshot, identity, access) => readMarketSettlement(snapshot, identity.binding.address, eventId, Math.floor(Date.now()/1000), { signal: access }));
    },
  };
}

