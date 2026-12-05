import {exchangeQuote} from '../generated/exchange-native.js';
import {canonicalAddress} from './bytes.js';
import {CONFIG} from '../config.js';
const Q='wallet,from_token,to_token,amount_in_nano,amount_out_nano,rate_num,rate_den,min_amount_nano,max_amount_nano,max_amount_in_nano,available_amount_out_nano,wallet_amount_nano,vmshell_nano,vault_value_nano,reserve_vmshell_nano,expires_at';
const E='message_id,body_hash,signer,quote,expires_at,created_at,outcome,received_nano,receipt_id,wallet,execution';
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.split(',').sort().join(',');
const hash=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const units=v=>{if(typeof v!=='string'||!/^(0|[1-9]\d*)$/.test(v)||v.length>39||BigInt(v)>((1n<<128n)-1n))throw new Error('EXCHANGE_JOURNAL');return BigInt(v);};
export function validateExchangeQuote(q){
 if(!exact(q,Q)||q.wallet!==canonicalAddress(q.wallet,CONFIG.dapp)||/^0:0{64}$/.test(q.wallet)||!['NACKL','SHELL','USDC'].includes(q.from_token)||!['NACKL','SHELL','USDC'].includes(q.to_token)||q.from_token===q.to_token||!Number.isSafeInteger(q.expires_at)||q.expires_at<=0||q.expires_at>0xffffffff)throw new Error('EXCHANGE_JOURNAL');
 exchangeQuote(q,q.wallet,{from:q.from_token,to:q.to_token,amount:q.amount_in_nano},q.expires_at*1000-1);
 return structuredClone(q);
}
export function validateExchangeEntry(e){
 if(!exact(e,E))throw new Error('EXCHANGE_JOURNAL');validateExchangeQuote(e.quote);
 if(e.wallet!==e.quote.wallet||![e.message_id,e.body_hash,e.signer].every(hash)||/^0{64}$/.test(e.signer)||!Number.isSafeInteger(e.created_at)||e.created_at<=0||!Number.isSafeInteger(e.expires_at)||e.expires_at!==e.created_at+30||e.expires_at>0xffffffff||!['pending','delivered','refunded','rejected'].includes(e.outcome)||e.execution!==({pending:null,rejected:false,delivered:true,refunded:true}[e.outcome]))throw new Error('EXCHANGE_JOURNAL');
 if(['pending','rejected'].includes(e.outcome)){if(e.received_nano!==null||e.receipt_id!==null)throw new Error('EXCHANGE_JOURNAL');}
 else if(!hash(e.receipt_id)||e.receipt_id===e.message_id||(e.outcome==='refunded'?units(e.received_nano)!==units(e.quote.amount_in_nano):units(e.received_nano)<units(e.quote.amount_out_nano)))throw new Error('EXCHANGE_JOURNAL');
 return structuredClone(e);
}
export function validExchangeUpdate(old,next){
 validateExchangeEntry(old);validateExchangeEntry(next);
 const immutable=e=>JSON.stringify(['message_id','body_hash','signer','wallet','expires_at','created_at'].map(k=>e[k]).concat(Q.split(',').map(k=>e.quote[k])));
 if(immutable(old)!==immutable(next)||old.outcome!=='pending'&&JSON.stringify(old)!==JSON.stringify(next))throw new Error('EXCHANGE_PROOF_CONFLICT');
}
