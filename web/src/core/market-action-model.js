import {validateSecondary} from './secondary-action-model.js';
import { CONFIG } from '../config.js';
import { canonicalAddress } from './bytes.js';

const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join(',') === keys.split(',').sort().join(',');
const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const positive = (value, max) => typeof value === 'string' && /^[1-9]\d*$/.test(value) && value.length <= 39 && BigInt(value) <= max;
export function invitationIntent(wallet, eventId) {
  if (canonicalAddress(wallet, CONFIG.dapp) !== wallet || /^0:0{64}$/.test(wallet)
      || !positive(eventId, BigInt(Number.MAX_SAFE_INTEGER))) throw new Error('MARKET_ACTION_INVALID');
  return { wallet, eventId };
}
export const marketActionKind = entry => Object.hasOwn(entry,'messenger') ? 'messenger_registration' : Object.hasOwn(entry,'secondary') ? 'secondary_trade' : Object.hasOwn(entry,'claim') ? 'position_claim' : Object.hasOwn(entry,'settlement') ? 'settlement_batch' : Object.hasOwn(entry,'finalization') ? 'event_finalization' : Object.hasOwn(entry,'timeout') ? 'event_timeout' : Object.hasOwn(entry,'dispute') ? 'event_dispute' : Object.hasOwn(entry,'private_result') ? 'private_result' : Object.hasOwn(entry,'cancellation') ? 'event_cancellation' : Object.hasOwn(entry,'resolution') ? 'public_resolution' : Object.hasOwn(entry,'publication') ? 'private_publication' : Object.hasOwn(entry, 'creation') ? entry.creation && Object.hasOwn(entry.creation,'private_bet') ? 'private_event_creation' : 'public_event_creation' : Object.hasOwn(entry, 'bet') ? 'public_bet' : Object.hasOwn(entry, 'acceptance') ? 'invitation_acceptance' : 'invitation_rejection';
export const marketPayment = entry => entry.publication || entry.creation || entry.bet || entry.acceptance;
export function validateMarketAction(entry) {
  const messenger=entry&&Object.hasOwn(entry,'messenger');
  const secondary=entry&&Object.hasOwn(entry,'secondary');
  const claim=entry&&Object.hasOwn(entry,'claim');
  const settlement=entry&&Object.hasOwn(entry,'settlement');
  const finalization=entry&&Object.hasOwn(entry,'finalization'),timeout=entry&&Object.hasOwn(entry,'timeout');
  const dispute=entry&&Object.hasOwn(entry,'dispute');
  const acceptance = entry && Object.hasOwn(entry, 'acceptance'), bet = entry && Object.hasOwn(entry, 'bet'), creation = entry && Object.hasOwn(entry, 'creation'), publication=entry&&Object.hasOwn(entry,'publication'), resolution=entry&&Object.hasOwn(entry,'resolution'), cancellation=entry&&Object.hasOwn(entry,'cancellation'), privateResult=entry&&Object.hasOwn(entry,'private_result');
  if ([messenger, secondary, acceptance, bet, creation, publication, resolution, cancellation, privateResult, dispute, finalization, timeout, settlement, claim].filter(Boolean).length > 1) throw new Error('OPERATION_RECORD_INVALID');
  const paid = acceptance || bet;
  if (!exact(entry, 'message_id,body_hash,signer,wallet,event_id,expires_at,created_at,execution,call_id,outcome' + (messenger ? ',messenger' : secondary ? ',secondary' : claim ? ',claim' : settlement ? ',settlement' : finalization ? ',finalization' : timeout ? ',timeout' : dispute ? ',dispute' : acceptance ? ',acceptance' : bet ? ',bet' : creation ? ',creation' : publication ? ',publication' : resolution ? ',resolution' : cancellation ? ',cancellation' : privateResult ? ',private_result' : ''))) throw new Error('OPERATION_RECORD_INVALID');
  invitationIntent(entry.wallet, (creation||messenger) && entry.event_id === '0' ? '1' : entry.event_id);
  if(messenger&&(!hash(entry.messenger)||/^0+$/.test(entry.messenger)||entry.event_id!=='0'))throw Error('OPERATION_RECORD_INVALID');
  if (creation && entry.event_id !== '0') throw new Error('OPERATION_RECORD_INVALID');
  if (creation) validateCreation(entry);
  if(secondary)validateSecondary(entry.secondary,entry);
  if(claim) {
    const c=entry.claim;
    if(!exact(c,'token_id,bet_id,amount_nano')||![1,2,3].includes(c.token_id)||!positive(c.bet_id,(1n<<64n)-1n)||!positive(c.amount_nano,(1n<<128n)-1n))throw new Error('OPERATION_RECORD_INVALID');
  }
  if(settlement) {
    const b=entry.settlement,u64=n=>typeof n==='string'&&/^(0|[1-9]\d*)$/.test(n)&&n.length<=20&&BigInt(n)<(1n<<64n);
    if(!exact(b,'token_id,start_index,total,next_index')||![1,2,3].includes(b.token_id)||!u64(b.start_index)||!u64(b.total)||BigInt(b.start_index)>=BigInt(b.total)
      ||(entry.outcome==='advanced')!==(b.next_index!==null)||b.next_index!==null&&(!u64(b.next_index)||BigInt(b.next_index)<=BigInt(b.start_index)||BigInt(b.next_index)>BigInt(b.total)))throw new Error('OPERATION_RECORD_INVALID');
  }
  if(finalization||timeout) {
    const c=finalization?entry.finalization:entry.timeout;
    if(!exact(c,finalization?'token_id,winner,refund_mode':'token_id,expected_mode,refund_mode')||![1,2,3].includes(c.token_id)
      ||!(finalization?[1,2].includes(c.winner):[1,2,4].includes(c.expected_mode))
      ||(entry.outcome==='cancelled')!==(c.refund_mode!==null)
      ||c.refund_mode!==null&&!(finalization?[1,2,3,4,5,6].includes(c.refund_mode):c.refund_mode===c.expected_mode))throw new Error('OPERATION_RECORD_INVALID');
  }
  if(dispute) {
    const d=entry.dispute;
    if(!exact(d,'token_id,private_result,refund_mode')||![1,2,3].includes(d.token_id)||typeof d.private_result!=='boolean'
      ||(entry.outcome==='cancelled')!==(d.refund_mode!==null)||d.refund_mode!==null&&![1,2].includes(d.refund_mode))throw new Error('OPERATION_RECORD_INVALID');
  }
  if(privateResult) {
    const p=entry.private_result;
    if(!exact(p,'token_id,winner,confirm,cooling_end,refund_mode')||![1,2,3].includes(p.token_id)||![1,2].includes(p.winner)||typeof p.confirm!=='boolean'
      ||entry.outcome==='proposed'&&p.confirm||['cooling','resolved'].includes(entry.outcome)&&!p.confirm
      ||(entry.outcome==='cooling')!==(p.cooling_end!==null)||p.cooling_end!==null&&(!Number.isSafeInteger(p.cooling_end)||p.cooling_end<=0||p.cooling_end>0xffffffff)
      ||(entry.outcome==='cancelled')!==(p.refund_mode!==null)||p.refund_mode!==null&&![1,2].includes(p.refund_mode))throw new Error('OPERATION_RECORD_INVALID');
  }
  if(cancellation) {
    const c=entry.cancellation;
    if(!exact(c,'token_id,expected_mode,refund_mode')||![1,2,3].includes(c.token_id)||![3,4].includes(c.expected_mode)
      ||(entry.outcome==='cancelled')!==(c.refund_mode!==null)||c.refund_mode!==null&&![1,2,c.expected_mode].includes(c.refund_mode))throw new Error('OPERATION_RECORD_INVALID');
  }
  if(resolution) {
    const r=entry.resolution;
    if(!exact(r,'token_id,winner,cooling_end,refund_mode')||![1,2,3].includes(r.token_id)||![1,2].includes(r.winner)
      ||(entry.outcome==='announced')!==(r.cooling_end!==null)||(r.cooling_end!==null&&(!Number.isSafeInteger(r.cooling_end)||r.cooling_end<=0||r.cooling_end>0xffffffff))
      ||(entry.outcome==='cancelled')!==(r.refund_mode!==null)||r.refund_mode!==null&&![1,2,6].includes(r.refund_mode))throw new Error('OPERATION_RECORD_INVALID');
  }
  if (publication) {
    const p=entry.publication;
    if(!exact(p,'token_id,amount_nano,refund_id,published')||![1,2,3].includes(p.token_id)||!positive(p.amount_nano,(1n<<128n)-1n)
      ||![null,true,false].includes(p.published)||(entry.outcome==='approved')!==(p.published!==null)
      ||p.refund_id!==null&&(!hash(p.refund_id)||p.refund_id===entry.message_id||p.refund_id===entry.call_id||entry.execution!==true||!['pending','refunded'].includes(entry.outcome))
      ||entry.outcome==='refunded'&&p.refund_id===null||entry.outcome==='approved'&&p.refund_id!==null
      ||entry.outcome==='rejected'&&entry.execution!==false)throw new Error('OPERATION_RECORD_INVALID');
  }
  const a = marketPayment(entry);
  if (paid && (!exact(a, 'token_id,amount_nano,outcome_index,bet_id,refund_id') || ![1, 2, 3].includes(a.token_id)
      || !positive(a.amount_nano, (1n << 128n) - 1n) || ![1, 2].includes(a.outcome_index)
      || a.bet_id !== null && !positive(a.bet_id, (1n << 64n) - 1n)
      || a.refund_id !== null && (!hash(a.refund_id) || a.refund_id === entry.message_id || a.refund_id === entry.call_id)
      || a.bet_id !== null && (entry.outcome !== 'accepted' || a.refund_id !== null)
      || a.refund_id !== null && (entry.execution !== true || !['pending', 'refunded'].includes(entry.outcome))
      || entry.outcome === 'accepted' && a.bet_id === null || entry.outcome === 'refunded' && a.refund_id === null
      || entry.outcome === 'rejected' && entry.execution !== false)) throw new Error('OPERATION_RECORD_INVALID');
  if (![entry.message_id, entry.body_hash, entry.signer].every(hash) || /^0{64}$/.test(entry.signer)
      || !Number.isSafeInteger(entry.created_at) || entry.created_at <= 0
      || !Number.isSafeInteger(entry.expires_at) || entry.expires_at !== entry.created_at + 180 || entry.expires_at > 0xffffffff
      || ![null, true, false].includes(entry.execution) || !(messenger ? ['pending','registered','rejected'] : secondary ? ['pending','changed','bought','refunded','unchanged','rejected'] : claim ? ['pending','credited','empty','rejected'] : settlement ? ['pending','advanced','unchanged','rejected'] : finalization ? ['pending','finalized','cancelled','unchanged','rejected'] : timeout ? ['pending','cancelled','unchanged','rejected'] : dispute ? ['pending','opened','cancelled','unchanged','rejected'] : privateResult ? ['pending','proposed','cooling','resolved','cancelled','unchanged','rejected'] : cancellation ? ['pending','cancelled','unchanged','rejected'] : resolution ? ['pending','announced','cancelled','unchanged','rejected'] : publication ? ['pending','approved','refunded','rejected'] : creation ? ['pending', 'created', 'refunded', 'rejected'] : paid ? ['pending', 'accepted', 'refunded', 'rejected'] : ['pending', 'declined', 'rejected']).includes(entry.outcome)
      || entry.call_id !== null && (!hash(entry.call_id) || entry.call_id === entry.message_id)
      || entry.execution === true && entry.call_id === null || entry.execution !== true && entry.call_id !== null
      || entry.execution === null && entry.outcome !== 'pending' || entry.execution === false && entry.outcome !== 'rejected'
      || ['registered','changed','bought','credited','empty','advanced','finalized','opened','declined', 'accepted', 'created', 'refunded','approved','announced','proposed','cooling','resolved','cancelled','unchanged'].includes(entry.outcome) && entry.execution !== true) throw new Error('OPERATION_RECORD_INVALID');
  return structuredClone(entry);
}
export function validMarketUpdate(previous, next) {
  validateMarketAction(previous); validateMarketAction(next);
  const fixed = entry => JSON.stringify(['message_id', 'body_hash', 'signer', 'wallet', 'event_id', 'expires_at', 'created_at'].map(key => entry[key])
    .concat([marketActionKind(entry)], entry.messenger ? [entry.messenger] : [], entry.secondary ? ['token_id','action','bet_id','price_nano','fee_nano','seller','sale_percent','fee_recipient'].map(k=>entry.secondary[k]) : [], entry.claim ? [entry.claim.token_id,entry.claim.bet_id,entry.claim.amount_nano] : [], entry.settlement ? [entry.settlement.token_id,entry.settlement.start_index,entry.settlement.total] : [], entry.finalization ? [entry.finalization.token_id,entry.finalization.winner] : [], entry.timeout ? [entry.timeout.token_id,entry.timeout.expected_mode] : [], entry.dispute ? [entry.dispute.token_id,entry.dispute.private_result] : [], entry.private_result ? [entry.private_result.token_id,entry.private_result.winner,entry.private_result.confirm] : [], entry.cancellation ? [entry.cancellation.token_id,entry.cancellation.expected_mode] : [], entry.resolution ? [entry.resolution.token_id,entry.resolution.winner] : [], marketPayment(entry) ? [marketPayment(entry).token_id, marketPayment(entry).amount_nano, marketPayment(entry).outcome_index, ...(entry.creation ? [entry.creation.deadline, entry.creation.payload_hash, ...(entry.creation.private_bet ? [entry.creation.private_bet.opponent,entry.creation.private_bet.creator_outcome,entry.creation.private_bet.stake_nano] : [])] : [])] : []));
  if (fixed(previous) !== fixed(next) || previous.execution !== null && previous.execution !== next.execution
      || previous.call_id !== null && previous.call_id !== next.call_id
      || marketPayment(previous)?.refund_id && marketPayment(previous).refund_id !== marketPayment(next)?.refund_id
      || previous.outcome !== 'pending' && JSON.stringify(previous) !== JSON.stringify(next)) throw new Error('MARKET_PROOF_CONFLICT');
}

function validateCreation(entry) {
  const c = entry.creation, privateMode=c && Object.hasOwn(c,'private_bet');
  if (!exact(c,'token_id,amount_nano,deadline,payload_hash,created_event_id,refund_id'+(privateMode?',private_bet':'')) || ![1,2,3].includes(c.token_id)
      || typeof c.amount_nano !== 'string' || !/^(0|[1-9]\d*)$/.test(c.amount_nano) || c.amount_nano.length>39 || BigInt(c.amount_nano)>((1n<<128n)-1n)
      || !Number.isSafeInteger(c.deadline) || c.deadline<=entry.created_at || c.deadline>0xffffffff || !hash(c.payload_hash)
      || c.created_event_id!==null && !positive(c.created_event_id,BigInt(Number.MAX_SAFE_INTEGER))
      || (entry.outcome==='created') !== (c.created_event_id!==null) || c.created_event_id!==null && c.refund_id!==null
      || c.refund_id!==null && (!hash(c.refund_id)||c.refund_id===entry.message_id||c.refund_id===entry.call_id||entry.execution!==true||!['pending','refunded'].includes(entry.outcome)||c.amount_nano==='0')
      || entry.outcome==='refunded'&&c.refund_id===null || entry.outcome==='rejected'&&entry.execution!==false&&!(entry.execution===true&&c.amount_nano==='0')) throw new Error('OPERATION_RECORD_INVALID');
  if(privateMode) {
    const b=c.private_bet;
    if(!exact(b,'opponent,creator_outcome,stake_nano,bet_id,actual_stake_nano')||![1,2].includes(b.creator_outcome)||!positive(b.stake_nano,(1n<<128n)-1n)||BigInt(b.stake_nano)>BigInt(c.amount_nano))throw new Error('OPERATION_RECORD_INVALID');
    invitationIntent(b.opponent,'1');if(b.opponent===entry.wallet)throw new Error('OPERATION_RECORD_INVALID');
    if(entry.outcome==='created') {if(!positive(b.bet_id,(1n<<64n)-1n)||!positive(b.actual_stake_nano,(1n<<128n)-1n)||BigInt(b.actual_stake_nano)>BigInt(c.amount_nano))throw new Error('OPERATION_RECORD_INVALID');}
    else if(b.bet_id!==null||b.actual_stake_nano!==null)throw new Error('OPERATION_RECORD_INVALID');
  }
}
