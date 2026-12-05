import { CONFIG } from '../config.js';
import { canonicalAddress } from './bytes.js';
import { uint, small, boolean, string, TOKENS } from './market.js';
import { invitationIntent } from './market-action-model.js';
import { publicationAvailable, validatePublicationQuote } from '../generated/native/market-publication.js';

export async function publicationQuote(snapshot, wallet, eventId, now, signal) {
  invitationIntent(wallet, eventId); signal?.throwIfAborted();
  if (!Number.isSafeInteger(now) || now <= 0 || now > 0xffffffff) throw new Error('INVALID_TIME');
  const events = (await snapshot.get('events')).events;
  if (!events || typeof events !== 'object' || Array.isArray(events) || !Object.hasOwn(events, eventId)) throw new Error('PUBLICATION_UNAVAILABLE');
  const raw = events[eventId];
  const creator = canonicalAddress(raw.creator, CONFIG.dapp), opponent = canonicalAddress(raw.opponent, CONFIG.dapp);
  const mine = creator === wallet, other = opponent === wallet;
  if (mine === other) throw new Error('PUBLICATION_UNAVAILABLE');
  const timing = await snapshot.get('getEventTimingV2', {eventId});
  const bettingDeadline = small(timing.bettingDeadline, 0xffffffff);
  const ownApproved = boolean(mine ? raw.creatorPublicationApproved : raw.opponentPublicationApproved);
  const otherApproved = boolean(mine ? raw.opponentPublicationApproved : raw.creatorPublicationApproved);
  const view = {status:small(raw.status,7)===1?'active':'unavailable', _raw:{
    is_private:boolean(raw.isPrivate), invite_accepted:boolean(raw.inviteAccepted), is_published:boolean(raw.isPublished),
    status_code:small(raw.status,7), betting_deadline:bettingDeadline,
    creator_publication_approved:mine?ownApproved:otherApproved, opponent_publication_approved:mine?otherApproved:ownApproved,
  }};
  if (!publicationAvailable(view, true, mine, now)) throw new Error('PUBLICATION_UNAVAILABLE');
  const amountNano = (BigInt(uint(raw.requiredPublicDeposit))/2n).toString();
  if (amountNano==='0') throw new Error('PUBLICATION_ZERO_DEPOSIT');
  const tokenId=small((await snapshot.get('getEventToken',{eventId})).value0,3);
  if (!TOKENS[tokenId]) throw new Error('INVALID_EVENT_TOKEN');
  try { validatePublicationQuote({event_id:Number(eventId),bet_token:tokenId,amount:amountNano,other_approved:otherApproved},Number(eventId)); }
  catch { throw new Error('PUBLICATION_TERMS'); }
  // Private text is read only after proving membership and availability.
  const details=await snapshot.get('getEventText',{eventId});signal?.throwIfAborted();
  return {wallet,eventId,creator,opponent,tokenId,amountNano,otherApproved,bettingDeadline,
    title:string(details.title),conditions:string(details.conditions),source:string(details.sources)};
}
// The other participant can approve concurrently without changing our consent
// or payment. Our own approval is checked afresh and prevents a second payment.
export const publicationTerms = q => JSON.stringify(['wallet','eventId','creator','opponent','tokenId','amountNano','bettingDeadline','title','conditions','source'].map(key=>q[key]));
