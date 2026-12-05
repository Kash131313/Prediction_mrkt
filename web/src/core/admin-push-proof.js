import {ed25519} from '@noble/curves/ed25519.js';import {hex,unhex,utf8} from './bytes.js';import {CONFIG} from '../config.js';
const DOMAIN='#4ALL administrator notification delegation\n';
export function signAdminNotificationProof(response,key,expected,now=Date.now()){
 let bytes;try{
  bytes=unhex(key,32);key='';const owner=hex(ed25519.getPublicKey(bytes));if(owner!==expected.owner)throw Error('ADMIN_OWNER');
  if(typeof response.message!=='string'||!response.message.startsWith(DOMAIN)||response.message.length>8192)throw Error('ADMIN_PUSH_PROOF');const p=JSON.parse(response.message.slice(DOMAIN.length));
  if(response.message!==DOMAIN+JSON.stringify(p)||Object.keys(p).sort().join(',')!=='challengeId,dapp,deviceId,expiresAt,grantExpiresAt,origin,owner,settings,version,wallet'||p.version!==1||p.origin!==CONFIG.api||p.dapp!==CONFIG.dapp||p.wallet!==expected.wallet||p.deviceId!==expected.deviceId||p.owner!==owner||JSON.stringify(p.settings)!==JSON.stringify(expected.settings)||!Number.isSafeInteger(p.expiresAt)||p.expiresAt<=now||p.expiresAt>now+180000||!Number.isSafeInteger(p.grantExpiresAt)||p.grantExpiresAt<=now||p.grantExpiresAt>now+31*86400000||!/^[a-f0-9]{64}$/.test(p.challengeId)||p.challengeId!==response.challengeId)throw Error('ADMIN_PUSH_PROOF');
  return {challengeId:p.challengeId,signature:hex(ed25519.sign(utf8(response.message),bytes))};
 }finally{key='';bytes?.fill(0);}
}
