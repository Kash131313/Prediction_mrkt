// Retired message metadata is not part of this application's notification feed.
// Stored financial journals and browser push subscription identities stay intact.
export const isRetiredNoticeId=id=>typeof id==='string'&&(/^(?:messenger|invite)-/.test(id));
export const isAppNotification=card=>!!card&&!String(card.targetScreen||'').startsWith('messenger')&&!['directMessages','groupMessages','groupInvites'].includes(card.preferenceKey)&&!isRetiredNoticeId(card.id);
export const appNotificationResult=value=>value&&Array.isArray(value.cards)?{...value,cards:value.cards.filter(isAppNotification)}:value;
