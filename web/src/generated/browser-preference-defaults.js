export const MESSAGE_KEYS=['directMessages','groupMessages','groupInvites'];
const KEYS=['myDispute','eventResult','newEvent','newSecondaryListing','creatorDeadline','privateBet','winnings','secondarySale','secondaryPurchase','incomingTransfer','privateBetPublicRequest','appUpdate',...MESSAGE_KEYS,'sound','vibration','adminNewDispute','dappConfigLowBalance'];
export function defaultPreferences(){return Object.fromEntries(KEYS.map(k=>[k,k!=='sound']));}
