import {marketCardPhase,createMarketCatalogSelector} from '../generated/native/market-catalog.js';
import { personalRecordMatches, personalStatusChoices } from '../generated/native/market-personal-view.js';
import { likesOf } from './community.js';

// Read-only adaptation of already validated web data to the app view model.
// This is not an authorization check; sending still verifies a fresh PM account.
export function nativeMarketEvent(event) {
  const cancelled = event.status === 6, resolved = event.status === 5, disputed = event.status === 4;
  const status = cancelled || event.refundable ? 'refund' : resolved ? 'finished'
    : disputed ? 'disputed' : event.status === 7 ? 'frozen' : event.status === 3 ? 'cooling' : 'active';
  return { id: event.id, title: event.title, category: event.category, bet_token: event.tokenId,
    participants: event.betCount, status, cancelled, resolved, disputed,
    _raw: { is_private: event.isPrivate, is_published: event.isPublished,
      status_code: event.status, created_at: event.createdAt, betting_deadline: event.bettingDeadline,
      deadline: event.deadline, resolve_by: event.resolveBy, cooling_end: event.coolingEnd,
      dispute_expires_at: event.disputeExpiresAt, winner: event.winner,
      total_pool:event.totalPoolNano,outcome_count:event.outcomeCount,
      invite_accepted:event.inviteAccepted,creator_publication_approved:event.creatorPublicationApproved,
      opponent_publication_approved:event.opponentPublicationApproved } };
}
export const eventPhase = (event, now) => marketCardPhase(nativeMarketEvent(event), now);


// Native selector caches by object identity; preserve it until validated data changes.
export function createCatalogView() {
  const select = createMarketCatalogSelector();
  const adapted = new WeakMap();
  let views = [];
  return (events, { filter = '', search = '' } = {}, now) => {
    const next = events.map(event => {
      let view = adapted.get(event);
      if (!view) { view = {}; adapted.set(event, view); }
      return Object.assign(view, nativeMarketEvent(event));
    });
    if (next.length !== views.length || next.some((view, index) => view !== views[index])) views = next;
    const visible = select(views, { status: 'all', search }, now);
    const byId = new Map(events.map(event => [event.id, event]));
    // По умолчанию показываем только незавершённые события; архив — отдельным фильтром.
    const done = event => ['finished', 'refund'].includes(marketCardPhase(event, now));
    // «❤ Топ»: понравившиеся людям события, по убыванию лайков.
    if (filter === 'liked') return visible.filter(view => likesOf(view.id) > 0)
      .sort((a, b) => likesOf(b.id) - likesOf(a.id) || Number(b.id) - Number(a.id)).map(view => byId.get(view.id));
    const keep = filter === 'done' ? done
      : filter === 'open' ? event => marketCardPhase(event, now) === 'betting'
      : filter === 'closed' ? event => !done(event) && marketCardPhase(event, now) !== 'betting'
      : search.trim() ? () => true : event => !done(event);
    return visible.filter(keep).map(view => byId.get(view.id));
  };
}
export function personalRowMatches(event, positions, filter) {
  return personalRecordMatches({ title: event.title, id: event.id,
    status: nativeMarketEvent(event).status, sold: positions.some(position => !position.owned) }, filter);
}
export { personalStatusChoices };
