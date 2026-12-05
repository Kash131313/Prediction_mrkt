import { CONFIG } from '../config.js';
import { canonicalAddress } from './bytes.js';
import { uint, small, boolean, string, TOKENS } from './market.js';
import { invitationIntent } from './market-action-model.js';
const MAX = (1n << 128n) - 1n;
// Original market_participation::invitation_from_snapshot. One immutable PM
// snapshot, no current minimum or second creation fee applied to an invitation.
export async function acceptanceQuote(snapshot, wallet, eventId, now, signal) {
  invitationIntent(wallet, eventId); signal?.throwIfAborted();
  if (!Number.isSafeInteger(now) || now <= 0 || now > 0xffffffff) throw new Error('INVALID_TIME');
  const meta = await snapshot.get('getEventMeta', { eventId });
  if (!boolean(meta.isPrivate) || boolean(meta.inviteAccepted) || boolean(meta.isPublished) || small(meta.status, 7) !== 2
      || canonicalAddress(meta.opponent, CONFIG.dapp) !== wallet || canonicalAddress(meta.creator, CONFIG.dapp) === wallet) throw new Error('INVITATION_UNAVAILABLE');
  const bettingDeadline = small((await snapshot.get('getEventTimingV2', { eventId })).bettingDeadline, 0xffffffff);
  if (!bettingDeadline || now >= bettingDeadline) throw new Error('INVITATION_UNAVAILABLE');
  const amountNano = uint(meta.privatePool), amount = BigInt(amountNano);
  const side = await snapshot.get('getPrivateBetMeta', { eventId });
  const outcomeIndex = small(side.opponentOutcome, 2), creatorOutcome = small(side.creatorOutcome, 2);
  if (!amount || small(meta.outcomeCount, 2) !== 2 || !outcomeIndex || creatorOutcome !== 3 - outcomeIndex) throw new Error('INVALID_INVITATION_TERMS');
  const tokenId = small((await snapshot.get('getEventToken', { eventId })).value0, 3);
  if (!TOKENS[tokenId]) throw new Error('INVALID_EVENT_TOKEN');
  const pools = await snapshot.get('getOutcomePools', { eventId, outcomeIndex: String(outcomeIndex) });
  for (const pool of [amountNano, uint(meta.totalPool), uint(pools.privatePool)]) if (BigInt(pool) + amount > MAX) throw new Error('INVALID_INVITATION_TERMS');
  const map = (await snapshot.get('eventConfigs')).eventConfigs;
  if (!map || typeof map !== 'object' || Array.isArray(map) || !Object.hasOwn(map, eventId)) throw new Error('INVALID_INVITATION_TERMS');
  const platformPercent = small(map[eventId].platformPercent, 100);
  const outcomeName = string((await snapshot.get('getOutcomeName', { eventId, outcomeIndex: String(outcomeIndex) })).value0);
  if (!outcomeName) throw new Error('INVALID_INVITATION_TERMS');
  const details = await snapshot.get('getEventText', { eventId }); signal?.throwIfAborted();
  return { wallet, eventId, tokenId, amountNano, outcomeIndex, outcomeName, platformPercent, bettingDeadline,
    title: string(details.title), conditions: string(details.conditions), source: string(details.sources) };
}
export const acceptanceTerms = review => JSON.stringify(['wallet', 'eventId', 'tokenId', 'amountNano', 'outcomeIndex', 'outcomeName', 'platformPercent', 'bettingDeadline', 'title', 'conditions', 'source'].map(key => review[key]));
