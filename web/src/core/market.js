import { formatUnits } from './bytes.js';

export const TOKENS = Object.freeze({ 1: { name: 'NACKL', decimals: 9, icon: '/tokens/nackl.png' },
  2: { name: 'SHELL', decimals: 9, icon: '/tokens/shell.png' }, 3: { name: 'USDC', decimals: 6, icon: '/tokens/usdc.svg' } });

export function uint(value, max = 2n ** 128n - 1n) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*|0x[0-9a-f]+)$/i.test(value)) throw new Error('INVALID_CHAIN_INTEGER');
  const result = BigInt(value);
  if (result > max) throw new Error('INVALID_CHAIN_INTEGER');
  return result.toString();
}
export const small = (value, max) => Number(uint(value, BigInt(max)));
export function boolean(value) { if (typeof value !== 'boolean') throw new Error('INVALID_CHAIN_BOOLEAN'); return value; }
export function string(value) { if (typeof value !== 'string' || value.length > 100_000) throw new Error('INVALID_CHAIN_TEXT'); return value; }

// The caller checks membership/public visibility BEFORE requesting text.
export async function readCatalogEvent(snapshot, id, { meta, signal } = {}) {
  id = uint(id, BigInt(Number.MAX_SAFE_INTEGER));
  if (id === '0') throw new Error('INVALID_EVENT_ID');
  signal?.throwIfAborted();
  const input = { eventId: id };
  meta ||= await snapshot.get('getEventMeta', input);
  const status = small(meta.status, 7), count = small(meta.outcomeCount, 2);
  if (status < 1 || count !== 2) throw new Error('INVALID_EVENT_STATE');
  const winner = small(meta.winner, 255);
  // PN/PM5 can resolve a private disagreement with winner=0 (refund).
  if (status === 5 && winner > count) throw new Error('INVALID_EVENT_RESULT');
  const details = await snapshot.get('getEventText', input);
  const timing = await snapshot.get('getEventTimingV2', input);
  const tokenId = small((await snapshot.get('getEventToken', input)).value0, 3);
  const token = TOKENS[tokenId]; if (!token) throw new Error('INVALID_EVENT_TOKEN');
  const betCount = small((await snapshot.get('getEventBetCount', input)).value0, 2 ** 32 - 1);
  const outcomes = [];
  for (let index = 1; index <= count; index++) {
    signal?.throwIfAborted();
    const params = { ...input, outcomeIndex: String(index) };
    const name = string((await snapshot.get('getOutcomeName', params)).value0);
    const pools = await snapshot.get('getOutcomePools', params);
    const pool = uint((BigInt(uint(pools.privatePool)) + BigInt(uint(pools.publicPool))).toString());
    outcomes.push({ index, name, pool: formatUnits(pool, token.decimals) });
  }
  signal?.throwIfAborted();
  return { id, title: string(details.title), category: string(details.category), isPrivate: boolean(meta.isPrivate), isPublished: boolean(meta.isPublished), refundable: status === 6 || status === 5 && winner === 0,
    source: string(details.sources), conditions: string(details.conditions), creator: string(meta.creator), status, winner,
    createdAt: small(meta.createdAt, 2 ** 32 - 1), deadline: small(meta.deadline, 2 ** 32 - 1),
    bettingDeadline: small(timing.bettingDeadline, 2 ** 32 - 1), coolingEnd: small(timing.coolingEnd, 2 ** 32 - 1),
    resolveBy: small(timing.resolveBy, 2 ** 32 - 1), disputeExpiresAt: small(timing.disputeExpiresAt, 2 ** 32 - 1),
    totalPool: formatUnits(uint(meta.totalPool), token.decimals), tokenId, betCount, outcomes };
}

// A single immutable account snapshot is used throughout a refresh, as in the native catalog.
// Unpublished private events never enter the guest catalog or detail route.
export async function readPublicCatalog(snapshot, { signal, onProgress = () => {} } = {}) {
  const total = small((await snapshot.get('getTotalEvents')).value0, 100_000);
  const events = [];
  for (let id = total; id > 0; id--) {
    signal?.throwIfAborted();
    const input = { eventId: String(id) };
    const meta = await snapshot.get('getEventMeta', input);
    if (boolean(meta.isPrivate) && !boolean(meta.isPublished)) continue;
    events.push(await readCatalogEvent(snapshot, String(id), { meta, signal }));
    onProgress(events.length, total);
  }
  signal?.throwIfAborted();
  return events;
}

export function safeSource(value) {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}
