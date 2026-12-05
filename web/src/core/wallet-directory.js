import {ChainWorker,marketSnapshot} from './chain.js';
import {fetchAccount} from './read-network.js';import {CONFIG} from '../config.js';import {canonicalAddress} from './bytes.js';
export class WalletDirectory{
 #chain;#account;#snapshot;
 constructor({chain=new ChainWorker(),account=fetchAccount,snapshot=marketSnapshot}={}){this.#chain=chain;this.#account=account;this.#snapshot=snapshot;}
 async #read(signal){const account=await this.#account(CONFIG.market,{signal});signal?.throwIfAborted();return this.#snapshot(this.#chain,account,signal);}
 address(value){const a=canonicalAddress(value,CONFIG.dapp);if(/^0:0+$/.test(a))throw Error('RECIPIENT_NOT_FOUND');return a;}
 async resolve(name,{signal}={}){if(typeof name!=='string'||!/^[A-Za-z0-9_-]{3,20}$/.test(name))throw Error('RECIPIENT_NOT_FOUND');const s=await this.#read(signal),r=await s.get('getAddressByWalletName',{walletName:name});signal?.throwIfAborted();try{return this.address(r.value0);}catch{throw Error('RECIPIENT_NOT_FOUND');}}
 async names(addresses,{signal}={}){if(!Array.isArray(addresses)||addresses.length>200)throw Error('RECIPIENT_INVALID_ARGUMENT');const checked=addresses.map(a=>this.address(a)),s=await this.#read(signal),r=await s.get('walletNamesByAddress');signal?.throwIfAborted();const names=r.walletNamesByAddress;if(!names||typeof names!=='object'||Array.isArray(names))throw Error('RECIPIENT_INVALID_RESPONSE');const result={};for(const address of checked){const name=names[address]||'';if(typeof name!=='string'||name.length>64)throw Error('RECIPIENT_INVALID_RESPONSE');if(name)result[address]=name;}return result;}
 async name(address,options={}){address=this.address(address);return (await this.names([address],options))[address]||'';}

}
