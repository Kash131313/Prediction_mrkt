import { CONFIG } from '../config.js';
import { canonicalAddress } from './bytes.js';
import { creationDraft } from './event-creation.js';

export function batchDrafts(draft, tokenIds) {
  if (!Array.isArray(tokenIds)||tokenIds.length<1||tokenIds.length>3||new Set(tokenIds).size!==tokenIds.length
      ||tokenIds.some(id=>!Number.isInteger(id)||![1,2,3].includes(id)))throw new Error('CREATION_BATCH_FORM');
  const base=creationDraft(draft);
  if(base.privateBet)throw new Error('CREATION_BATCH_FORM');
  return tokenIds.map(tokenId=>creationDraft({...base,tokenId}));
}
export function validateCreationBatch(plan) {
  const keys='createdAt,id,items,reason,signer,status,version,wallet';
  const hash=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
  if(!plan||typeof plan!=='object'||Array.isArray(plan)||Object.keys(plan).sort().join(',')!==keys
      ||plan.version!==1||!hash(plan.id)||!hash(plan.signer)||/^0{64}$/.test(plan.signer)
      ||canonicalAddress(plan.wallet,CONFIG.dapp)!==plan.wallet||/^0:0{64}$/.test(plan.wallet)
      ||!Number.isSafeInteger(plan.createdAt)||plan.createdAt<=0||plan.createdAt>0xffffffff
      ||!['active','stopped','completed'].includes(plan.status)
      ||![null,'done','unconfirmed','cancelled','changed','expired','unavailable'].includes(plan.reason)
      ||(plan.status==='active')!==(plan.reason===null)||plan.status==='completed'&&plan.reason!=='done'
      ||plan.status==='stopped'&&plan.reason==='done'||!Array.isArray(plan.items)||plan.items.length<1||plan.items.length>3
      ||new Set(plan.items.map(i=>i?.tokenId)).size!==plan.items.length||new Set(plan.items.map(i=>i?.messageId)).size!==plan.items.length
      ||plan.items.some(item=>!item||Object.keys(item).sort().join(',')!=='messageId,tokenId'||![1,2,3].includes(item.tokenId)||!hash(item.messageId)||item.messageId===plan.id))throw new Error('CREATION_BATCH_RECORD');
  return structuredClone(plan);
}
export function batchMember(plan,record) {
  const item=plan.items.find(item=>item.messageId===record.entry.message_id);
  return record.kind==='public_event_creation'&&record.entry.wallet===plan.wallet&&record.entry.signer===plan.signer
    &&item?.tokenId===record.entry.creation.token_id&&Math.abs(record.entry.created_at-plan.createdAt)<=120;
}
