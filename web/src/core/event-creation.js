import { CONFIG } from '../config.js';
import { isLatinText, textLength } from './latin-text.js';
import { canonicalAddress, formatUnits } from './bytes.js';
import { uint, small, boolean, TOKENS } from './market.js';
import { readCreationQuote, creationPayment } from '../generated/native/market-creation-cost.js';
export const CATEGORIES = ['sports','crypto','politics','finance','world','entertainment','esports','tech','science','celebrities','weather','other'];
export function creationWallet(wallet) {
  if (canonicalAddress(wallet, CONFIG.dapp) !== wallet || /^0:0{64}$/.test(wallet)) throw new Error('MARKET_ACTION_INVALID');
}
function contractCreationQuote(options) {
  try {
    return readCreationQuote({ wallet: options.wallet, bet_token: options.tokenId,
      is_private: Boolean(options.isPrivate), wants_fee: options.wantsFee,
      deposit_nano: options.depositNano, creation_fee_nano: options.feeNano,
      publication_half_nano: options.publicationHalfNano || '0', min_bet_nano: options.minNano,
      max_bet_nano: options.maxNano, platform_percent: options.platformPercent,
      creator_percent: options.creatorPercent, min_duration: options.minDuration,
      max_duration: options.maxDuration }, options.tokenId, Boolean(options.isPrivate), options.wantsFee);
  } catch { throw new Error('CREATION_TERMS'); }
}
function contractCreationPayment(quote, stakeNano) {
  try { return creationPayment(quote, stakeNano === undefined ? '' : formatUnits(stakeNano, quote.bet_token === 3 ? 6 : 9)).depositNano; }
  catch { throw new Error('CREATION_TERMS'); }
}
export function resultSource(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\u0000-\u0020\u007f\\]/.test(value) || /%(?![0-9a-f]{2})/i.test(value)) return false;
  try { const u = new URL(value); return ['http:','https:'].includes(u.protocol) && !!u.hostname && !u.username && !u.password; } catch { return false; }
}
export function creationDraft(input) {
  const privateMode = input && Object.hasOwn(input,'privateBet');
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).sort().join(',') !== (privateMode ? 'bettingDeadline,category,conditions,deadline,outcomes,privateBet,source,title,tokenId,wantsFee' : 'bettingDeadline,category,conditions,deadline,outcomes,source,title,tokenId,wantsFee')
      || !TOKENS[input.tokenId] || !Number.isInteger(input.tokenId) || typeof input.wantsFee !== 'boolean'
      || !Array.isArray(input.outcomes) || input.outcomes.length !== 2) throw new Error('CREATION_FORM');
  const text = (value, min, max) => {
    if (typeof value !== 'string' || value !== value.trim() || textLength(value) < min || textLength(value) > max || !isLatinText(value)) throw new Error('CREATION_TEXT');
    return value;
  };
  const title = text(input.title,5,300), conditions = text(input.conditions,1,400), source = text(input.source,1,512);
  const outcomes = input.outcomes.map(v => text(v,1,200));
  if (outcomes[0] === outcomes[1] || !(privateMode ? input.category==='private' && input.wantsFee===false : CATEGORIES.includes(input.category))) throw new Error('CREATION_FORM');
  if (!resultSource(source)) throw new Error('CREATION_SOURCE');
  if (![input.bettingDeadline,input.deadline].every(n=>Number.isSafeInteger(n)&&n>0&&n<=0xffffffff) || input.deadline<=input.bettingDeadline) throw new Error('CREATION_TIME');
  const draft = {title,outcomes,category:input.category,source,conditions,bettingDeadline:input.bettingDeadline,deadline:input.deadline,tokenId:input.tokenId,wantsFee:input.wantsFee};
  if(privateMode) {
    const b=input.privateBet;
    if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).sort().join(',')!=='creatorOutcome,opponent,stakeNano'||typeof b.opponent!=='string'||!b.opponent||b.opponent!==b.opponent.trim()||b.opponent.length>132||![1,2].includes(b.creatorOutcome)||typeof b.stakeNano!=='string'||! /^[1-9]\d*$/.test(b.stakeNano)||uint(b.stakeNano)!==b.stakeNano)throw new Error('PRIVATE_CREATION_FORM');
    draft.privateBet={opponent:b.opponent,creatorOutcome:b.creatorOutcome,stakeNano:b.stakeNano};
  }
  return draft;
}
// Original market_creation_cost, plus the contract's current text/rating/active limits.
export async function creationOptions(snapshot, wallet, tokenId, wantsFee, now, signal, {privateMode=false}={}) {
  creationWallet(wallet); signal?.throwIfAborted();
  if (!Number.isSafeInteger(now) || now<=0 || now>0xffffffff || !TOKENS[tokenId] || !Number.isInteger(tokenId) || typeof wantsFee !== 'boolean') throw new Error('CREATION_FORM');
  if(typeof privateMode!=='boolean'||privateMode&&wantsFee)throw new Error('PRIVATE_CREATION_FORM');
  const stats = await snapshot.get('getCreatorStats',{creator:wallet});
  const reputation = small(stats.reputation,0xffffffff);
  if (boolean(stats.permanentBan) || small(stats.tempBanUntil,0xffffffff)>now) throw new Error('CREATION_BLOCKED');
  const config = async key => uint((await snapshot.get('getConfig',{key:String(key)})).value0);
  const shifted = key => key+(tokenId-1)*1000;
  // 10.11.2026: ранг как в PM5 _rankOf (24 Серебро, 25 Золото, 68 Даймонд; 68 = 0 — Даймонд выключен).
  const silver = small(await config(24),0xffffffff), gold = small(await config(25),0xffffffff), diamond = small(await config(68),0xffffffff);
  const rank = diamond>0&&reputation>=diamond?3:reputation>=gold?2:reputation>=silver?1:0;
  const diamondDeposit = rank===3 ? await config(shifted(70)) : 0n;
  const depositNano = rank===3 && diamondDeposit>0n ? diamondDeposit : await config(shifted([1,2,3,3][rank])), feeNano = await config(shifted(privateMode?9:4));
  const minNano = await config(shifted(10)), maxNano = await config(shifted(11));
  const platformPercent = small(await config(5),100);
  const diamondFee = rank===3 ? small(await config(69),100) : 0;
  const creatorPercent = wantsFee ? (diamondFee>0 ? diamondFee : small(await config([65,66,67,67][rank]),100)) : 0;
  const minDuration = small(await config(28),0xffffffff), maxDuration = small(await config(29),0xffffffff);
  const ratingMin = small(await config(22),0xffffffff), maxActive = small(await config(26),255);
  if (reputation<ratingMin) throw new Error('CREATION_BLOCKED');
  const counts=(await snapshot.get('activeEventCount')).activeEventCount;
  if (!counts || typeof counts!=='object' || Array.isArray(counts)) throw new Error('CREATION_TERMS');
  let active=0, found=false;
  for (const [address,value] of Object.entries(counts)) if(canonicalAddress(address,CONFIG.dapp)===wallet) {
    if(found)throw new Error('CREATION_TERMS');found=true;active=small(value,255);
  }
  if (active>=maxActive) throw new Error('CREATION_ACTIVE_LIMIT');
  const lengths={};
  for (const [name,key] of [['title',30],['conditions',31],['outcome',54],['category',55],['source',56]]) lengths[name]=small(await config(key),65535);
  if(Object.values(lengths).some(n=>!n)) throw new Error('CREATION_TERMS');
  const options = {wallet,tokenId,wantsFee,depositNano:privateMode?'0':depositNano,feeNano,minNano,maxNano,platformPercent,creatorPercent,minDuration,maxDuration,lengths,activeCount:active,maxActive,...(privateMode?{isPrivate:true,publicationHalfNano:(BigInt(depositNano)/2n).toString()}: {})};
  const quote = contractCreationQuote(options);
  const amountNano = privateMode ? feeNano : contractCreationPayment(quote);
  signal?.throwIfAborted();
  return {...options,amountNano};
}
export function creationQuote(options, input, now) {
  const draft=creationDraft(input);
  if(Boolean(draft.privateBet)!==Boolean(options.isPrivate))throw new Error('CREATION_TERMS');
  if(draft.tokenId!==options.tokenId||draft.wantsFee!==options.wantsFee)throw new Error('CREATION_TERMS');
  if(draft.bettingDeadline<=now||draft.deadline-now<options.minDuration||draft.deadline-now>options.maxDuration)throw new Error('CREATION_TIME');
  for(const key of ['title','conditions','category','source'])if(textLength(draft[key])>options.lengths[key])throw new Error('CREATION_TEXT');
  if(draft.outcomes.some(o=>textLength(o)>options.lengths.outcome))throw new Error('CREATION_TEXT');
  if(draft.privateBet) {
    const stake=BigInt(draft.privateBet.stakeNano);
    if(stake<BigInt(options.minNano)||options.maxNano!=='0'&&stake>BigInt(options.maxNano))throw Object.assign(new Error('BET_LIMIT'),{limits:{minNano:options.minNano,maxNano:options.maxNano,tokenId:options.tokenId}});
    return {...options,draft,title:draft.title,amountNano:contractCreationPayment(contractCreationQuote(options),draft.privateBet.stakeNano)};
  }
  return {...options,draft,title:draft.title};
}
export const creationTerms = q => JSON.stringify([q.wallet,q.tokenId,q.wantsFee,q.depositNano,q.feeNano,q.amountNano,q.minNano,q.maxNano,q.platformPercent,q.creatorPercent,q.minDuration,q.maxDuration,q.lengths,q.draft,q.opponentRef,q.publicationHalfNano]);
