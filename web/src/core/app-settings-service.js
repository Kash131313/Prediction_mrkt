import {canonicalAddress} from './bytes.js';
import {CONFIG} from '../config.js';
import {nativeWalletUpgrade} from './wallet-upgrade-model.js';
import {APP_SETTINGS_COMMANDS} from './app-settings-commands.js';
export {APP_SETTINGS_COMMANDS,appSettingsError} from './app-settings-commands.js';
// Reuse the existing guarded update signer; this adapter only translates app DTOs.
export class AppSettingsService{
 #session;#vault;#upgrades;#review=null;
 constructor({session,vault,upgrades}){this.#session=session;this.#vault=vault;this.#upgrades=upgrades;}
 handles(command){return APP_SETTINGS_COMMANDS.includes(command);}
 close(){this.#review=null;}
 async invoke(command,args={}, {signal}={}){
  if(!this.handles(command))throw Error('WEB_COMMAND_NOT_CONNECTED');
  const identity=this.#session.identity,access=this.#session.actionSignal;
  const check=()=>{signal?.throwIfAborted();access.throwIfAborted();if(!identity?.binding||access!==this.#session.actionSignal||JSON.stringify(identity)!==JSON.stringify(this.#session.identity))throw Error('APP_LOCKED');};
  const own=address=>{if(canonicalAddress(address,CONFIG.dapp)!==identity.binding.address)throw Error('WEB_FEATURE_SCOPE');};
  const state=async()=>{const all=await this.#vault.operationState(identity.binding.address);check();if(all.records.some(r=>r.entry.signer!==identity.publicKey))throw Error('WALLET_UPDATE_JOURNAL');const records=all.records.filter(r=>r.kind==='wallet_upgrade'),pending=records.filter(r=>r.entry.outcome==='pending'),completed=records.filter(r=>r.entry.outcome!=='pending');if(pending.length>256)throw Error('WALLET_UPDATE_JOURNAL');return {entries:[...pending,...completed.slice(0,256-pending.length)].map(r=>nativeWalletUpgrade(r.entry)),blocked:all.blocked,other_pending:all.blocked&&!pending.length};};
  check();
  if(command==='check_wallet_code_update'){const value=await this.#upgrades.status();check();if(typeof value.needsUpdate!=='boolean'||![value.onchainCodeHash,value.targetCodeHash].every(h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h))||value.needsUpdate!==(value.onchainCodeHash!==value.targetCodeHash))throw Error('WALLET_UPDATE_READ');this.#review={wallet:identity.binding.address,onchainCodeHash:value.onchainCodeHash,targetCodeHash:value.targetCodeHash};return {needs_update:value.needsUpdate,onchain_code_hash:value.onchainCodeHash,bundled_code_hash:value.targetCodeHash};}
  if(command==='upgrade_wallet_code_with_password'){let password=args.password;delete args.password;try{own(args.expectedWallet);if(!this.#review||this.#review.wallet!==identity.binding.address||this.#review.onchainCodeHash!==args.reviewedCodeHash)throw Error('WALLET_UPDATE_CHANGED');await this.#upgrades.submit({...this.#review},password);check();return await state();}finally{password='';}}
  own(args.expectedWallet);
  if(command==='recheck_wallet_code_update_operations'){const saved=await state();for(const entry of saved.entries.filter(e=>e.outcome==='pending')){check();await this.#upgrades.recheck(entry.message_id);check();}}
  return state();
 }
}
