import {canonicalAddress} from './bytes.js';
import {CONFIG} from '../config.js';
import {parseTokenUnits as units} from '../generated/native/token-amount.js';
export const SECONDARY_ACTIONS=['listing-create','listing-edit','listing-cancel','purchase'];
export function validateSecondary(s,entry){
 const keys='action,bet_id,fee_nano,fee_recipient,price_nano,sale_percent,seller,token_id';
 if(!s||Object.keys(s).sort().join(',')!==keys||![1,2,3].includes(s.token_id)||!['create','edit','cancel','purchase'].includes(s.action)||!Number.isInteger(s.sale_percent)||s.sale_percent<0||s.sale_percent>100||typeof s.bet_id!=='string'||! /^[1-9]\d*$/.test(s.bet_id)||s.bet_id.length>20||BigInt(s.bet_id)>((1n<<64n)-1n))throw new Error('OPERATION_RECORD_INVALID');
 const price=units(s.price_nano),fee=units(s.fee_nano),addr=a=>{try{return /^0:[a-f0-9]{64}$/.test(a)&&!/^0:0{64}$/.test(a)&&canonicalAddress(a,CONFIG.dapp)===a;}catch{return false;}};
 if((s.action==='cancel')!==(price===0n)||s.action!=='create'&&fee!==0n||!addr(s.seller)||s.action==='purchase'&&(s.seller===entry.wallet||!addr(s.fee_recipient))||s.action!=='purchase'&&(s.seller!==entry.wallet||(fee===0n)!==(s.fee_recipient==='')||fee>0n&&!addr(s.fee_recipient))||entry.outcome==='bought'&&s.action!=='purchase'||entry.outcome==='changed'&&s.action==='purchase'||entry.outcome==='refunded'&&s.action!=='purchase'&&!(s.action==='create'&&fee>0n)||entry.outcome==='unchanged'&&!(s.action==='create'&&fee===0n))throw new Error('OPERATION_RECORD_INVALID');
}
