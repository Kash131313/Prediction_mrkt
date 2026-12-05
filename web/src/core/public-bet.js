import { readMarketBetTerms } from '../generated/native/market-bet-amount.js';
import { CONFIG } from '../config.js';
import { canonicalAddress } from './bytes.js';
import { uint, small, boolean, string, TOKENS } from './market.js';
import { invitationIntent } from './market-action-model.js';
const MAX = (1n << 128n) - 1n;
// Original market_bet::validate_from_snapshot, using one immutable PM account.
// Read public availability before requesting any event text.
export async function publicBetOptions(snapshot, wallet, eventId, now, signal) {
  invitationIntent(wallet, eventId); signal?.throwIfAborted();
  if (!Number.isSafeInteger(now) || now <= 0 || now > 0xffffffff) throw new Error('INVALID_TIME');
  const meta = await snapshot.get('getEventMeta', { eventId });
  const isPrivate = boolean(meta.isPrivate), isCreator = canonicalAddress(meta.creator, CONFIG.dapp) === wallet;
  if (small(meta.status, 7) !== 1 || isPrivate && (!boolean(meta.isPublished) || isCreator
      || canonicalAddress(meta.opponent, CONFIG.dapp) === wallet)) throw new Error('BET_UNAVAILABLE');
  const count = small(meta.outcomeCount, 2);
  if (count !== 2) throw new Error('INVALID_BET_TERMS');
  const bettingDeadline = small((await snapshot.get('getEventTimingV2', { eventId })).bettingDeadline, 0xffffffff);
  if (!bettingDeadline || now >= bettingDeadline) throw new Error('BET_UNAVAILABLE');
  if (isCreator) {
    // Outcome 0 reports creator support. Older PM5 code reports zero.
    const creatorPool = await snapshot.get('getOutcomePools', { eventId, outcomeIndex: '0' });
    if (uint(creatorPool.publicBets) !== '1') throw new Error('BET_UNAVAILABLE');
  }
  const tokenId = small((await snapshot.get('getEventToken', { eventId })).value0, 3);
  if (!TOKENS[tokenId]) throw new Error('INVALID_EVENT_TOKEN');
  const map = (await snapshot.get('eventConfigs')).eventConfigs;
  if (!map || typeof map !== 'object' || Array.isArray(map) || !Object.hasOwn(map, eventId)) throw new Error('INVALID_BET_TERMS');
  const minNano = uint(map[eventId].minBet), maxNano = uint(map[eventId].maxBet);
  const platformPercent = small(map[eventId].platformPercent, 100), creatorPercent = small(meta.creatorFeePercent, 100);
  // app owns the min/max and fee policy; browser transport keeps strict chain decoding.
  try { readMarketBetTerms({bet_token:tokenId,min_bet:minNano,max_bet:maxNano,platform_percent:platformPercent,fee_percent:creatorPercent,
    is_private:isPrivate,is_published:boolean(meta.isPublished)},tokenId); }
  catch { throw new Error('INVALID_BET_TERMS'); }
  const outcomes = [];
  for (let index = 1; index <= count; index++) {
    const input = { eventId, outcomeIndex: String(index) };
    const name = string((await snapshot.get('getOutcomeName', input)).value0);
    if (!name) throw new Error('INVALID_BET_TERMS');
    outcomes.push({ index, name, poolNano: uint((await snapshot.get('getOutcomePools', input)).publicPool) });
  }
  const details = await snapshot.get('getEventText', { eventId }); signal?.throwIfAborted();
  return { wallet, eventId, tokenId, minNano, maxNano, platformPercent, creatorPercent, bettingDeadline, outcomes,
    totalPoolNano: uint(meta.totalPool), publicPoolNano: uint(meta.publicPool),
    title: string(details.title), conditions: string(details.conditions), source: string(details.sources) };
}
export function publicBetQuote(options, selection) {
  if (!selection || selection.tokenId !== options.tokenId || !Number.isInteger(selection.outcomeIndex)) throw new Error('INVALID_BET_TERMS');
  const amountNano = uint(selection.amountNano), amount = BigInt(amountNano);
  const outcome = options.outcomes.find(o => o.index === selection.outcomeIndex);
  if (!outcome) throw new Error('INVALID_BET_TERMS');
  if (!amount || amount < BigInt(options.minNano) || options.maxNano !== '0' && amount > BigInt(options.maxNano)) throw new Error('BET_LIMIT');
  for (const pool of [options.totalPoolNano, options.publicPoolNano, outcome.poolNano]) if (BigInt(pool) + amount > MAX) throw new Error('BET_POOL_OVERFLOW');
  return { ...options, amountNano, outcomeIndex: outcome.index, outcomeName: outcome.name };
}
// Pool sizes may change between review and signing; the reviewed financial terms may not.
export const publicBetTerms = review => JSON.stringify(['wallet', 'eventId', 'tokenId', 'amountNano', 'outcomeIndex', 'outcomeName',
  'minNano', 'maxNano', 'platformPercent', 'creatorPercent', 'bettingDeadline', 'title', 'conditions', 'source'].map(k => review[k]));
