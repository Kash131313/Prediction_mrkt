'use strict';
const {createHash,createPublicKey,verify,randomBytes}=require('node:crypto');
const DOMAIN='#4ALL wallet registration proof\n';
// Итоги, после которых пользователь может нажать «Попробовать снова»: в сети ничего не осталось.
const RETRYABLE=Object.freeze(['NOT_CREATED','VERIFICATION_UNAVAILABLE']);
const hex64=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)&&v!=='0'.repeat(64);
function fail(code){throw Object.assign(new Error(code),{code});}
function exact(value,keys){if(!value||Array.isArray(value)||typeof value!=='object'||Object.keys(value).sort().join(',')!==keys.slice().sort().join(','))fail('INVALID_REQUEST');}
function config(c){
 exact(c,['origin','market','dapp','marketCodeHash','walletCodeHash','registrarPublicKey','dailyLimit','challengeSeconds','maxRecords']);
 let origin;try{origin=new URL(c.origin);}catch{fail('INVALID_CONFIG');}
 if(origin.origin!==c.origin||origin.protocol!=='https:'||!/^0:[a-f0-9]{64}$/.test(c.market)||c.market.slice(2)!==c.dapp||![c.dapp,c.marketCodeHash,c.walletCodeHash,c.registrarPublicKey].every(hex64)||!Number.isInteger(c.dailyLimit)||c.dailyLimit<0||c.dailyLimit>4294967295||!Number.isInteger(c.challengeSeconds)||c.challengeSeconds<30||c.challengeSeconds>120||!Number.isInteger(c.maxRecords)||c.maxRecords<100||c.maxRecords>100000)fail('INVALID_CONFIG');
 return Object.freeze({...c});
}
function identity(value){
 exact(value,['publicKey','walletName']);
 if(!hex64(value.publicKey)||typeof value.walletName!=='string'||!/^[A-Za-z0-9_-]{3,20}$/.test(value.walletName))fail('INVALID_IDENTITY');
 return {...value};
}
function digest(value){return createHash('sha256').update(value).digest('hex');}
function scope(c){return digest(JSON.stringify(c));}
function intent(c,identity,address){return digest(JSON.stringify([scope(c),identity.publicKey,identity.walletName,address]));}
function payload(c,id,who,address,action,requestId,expiresAt){
 if(!hex64(id)||!/^0:[a-f0-9]{64}$/.test(address)||!['register','status'].includes(action)||!Number.isSafeInteger(expiresAt)||expiresAt<=0||action==='register'&&requestId!==null||action==='status'&&!hex64(requestId))fail('INVALID_REQUEST');
 return DOMAIN+JSON.stringify({version:1,origin:c.origin,market:c.market,dapp:c.dapp,marketCodeHash:c.marketCodeHash,walletCodeHash:c.walletCodeHash,action,requestId,challengeId:id,publicKey:who.publicKey,walletName:who.walletName,address,expiresAt});
}
// Public encoding checks from RFC 8032; small-order encodings are the
// mathematical values listed by libsodium 1.0.18 ge25519_has_small_order.
// Node/OpenSSL alone accepts a forged proof for the identity public key.
const SMALL_ORDER=new Set(['00'.repeat(32),'01'+'00'.repeat(31),
 '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
 'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
 'ec'+'ff'.repeat(30)+'7f']);
const little=b=>BigInt('0x'+Buffer.from(b).reverse().toString('hex'));
function pointEncoding(bytes){
 const y=Buffer.from(bytes);y[31]&=0x7f;
 return y.length===32&&little(y)<(1n<<255n)-19n&&!SMALL_ORDER.has(y.toString('hex'));
}
function proof(publicKey,message,signature){
 if(!hex64(publicKey)||typeof signature!=='string'||!/^[a-f0-9]{128}$/.test(signature))fail('INVALID_PROOF');
 try{
  const pub=Buffer.from(publicKey,'hex'),sig=Buffer.from(signature,'hex');
  if(!pointEncoding(pub)||!pointEncoding(sig.subarray(0,32))||little(sig.subarray(32))>=(1n<<252n)+27742317777372353535851937790883648493n)fail('INVALID_PROOF');
  const key=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(publicKey,'hex')]),format:'der',type:'spki'});
  if(!verify(null,Buffer.from(message,'utf8'),key,Buffer.from(signature,'hex')))fail('INVALID_PROOF');
 }catch{fail('INVALID_PROOF');}
}
module.exports={RETRYABLE,DOMAIN,hex64,fail,exact,config,identity,digest,scope,intent,payload,proof,randomId:()=>randomBytes(32).toString('hex')};
