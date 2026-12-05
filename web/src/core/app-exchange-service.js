import {CONFIG} from '../config.js';
import {canonicalAddress} from './bytes.js';
import {deadline} from './read-network.js';
import {exchangeFormat,exchangeQuote,exchangeState} from '../generated/exchange-native.js';
import {validateExchangeQuote} from './exchange-model.js';

import {APP_EXCHANGE_COMMANDS} from './app-exchange-commands.js';
export {APP_EXCHANGE_COMMANDS,appExchangeError} from './app-exchange-commands.js';
// Platform adapter only. Quotes, signatures and receipt proof remain in WalletExchange.
export class AppExchangeService{
 #session;#exchange;#vault;#archive;#transfers;#upgrades;#stream;#quarantined=false;#notify;
 constructor({session,exchange,vault,archive,transfers,upgrades,onActivity=()=>{}}){this.#session=session;this.#exchange=exchange;this.#vault=vault;this.#archive=archive;this.#transfers=transfers;this.#upgrades=upgrades;this.#notify=onActivity;}
 handles(command,args={}){return APP_EXCHANGE_COMMANDS.includes(command)||command==='financial_archive_action'&&(args.action==='connect'||args.action==='exchange-put'||args.action==='history'&&args.args?.category==='exchange');}
 close(){this.#stream?.close();this.#stream=null;}
 async invoke(command,args={},options={}){
  if(!this.handles(command,args))throw Error('WEB_COMMAND_NOT_CONNECTED');
  const identity=this.#session.identity,access=this.#session.actionSignal,request=deadline(options.signal,150000),signal=AbortSignal.any([access,request.signal]);
  const check=()=>{signal.throwIfAborted();if(!identity?.binding||access!==this.#session.actionSignal||JSON.stringify(identity)!==JSON.stringify(this.#session.identity))throw Error('APP_LOCKED');};
  const own=address=>{if(canonicalAddress(address,CONFIG.dapp)!==identity.binding.address)throw Error('WEB_FEATURE_SCOPE');};
  try{check();let result;
   if(command==='start_exchange_sse'){if(!this.#stream&&typeof EventSource==='function'){this.#stream=new EventSource(CONFIG.api+'/api/exchange/events');this.#stream.onmessage=()=>{if(!access.aborted&&access===this.#session.actionSignal)this.#notify();};}result=null;}
   else if(command==='stop_exchange_sse'){this.close();result=null;}
   else if(command==='get_exchange_rates')result=await this.#exchange.rates({signal});
   else if(command==='get_exchange_preview'){own(args.expectedWallet);result=await this.#exchange.preview({from:args.fromToken,to:args.toToken,amount:exchangeFormat(args.amountInNano,args.fromToken)},{signal});}
   else if(['get_exchange_operations','recheck_exchange_operations'].includes(command)){
    own(args.expectedWallet);if(args.quarantine===true)this.#quarantined=true;
    if(command==='recheck_exchange_operations'){const state=await this.#exchange.state({signal});check();for(const row of state.records.filter(r=>r.entry.outcome==='pending')){await this.#exchange.recheck(row.entry.message_id,{signal});check();}}
    const state=await this.#vault.operationState(identity.binding.address);check();
    if(state.records.some(row=>row.entry.signer!==identity.publicKey))throw Error('EXCHANGE_JOURNAL');
    const entries=state.records.filter(r=>r.kind==='exchange').map(r=>r.entry),pending=entries.filter(e=>e.outcome==='pending'),completed=entries.filter(e=>e.outcome!=='pending');
    if(pending.length>256)throw Error('EXCHANGE_JOURNAL');
    const other=state.blocked&&!pending.length;
    result=exchangeState({entries:[...pending,...completed.slice(0,256-pending.length)],blocked:state.blocked||this.#quarantined,other_pending:other,unidentified:this.#quarantined},identity.binding.address);
   }
   else if(command==='exchange_tokens_with_password'){
    let password=args.password;delete args.password;
    try{if(this.#quarantined)throw Error('EXCHANGE_JOURNAL');const quote=structuredClone(args.reviewed);validateExchangeQuote(quote);own(quote.wallet);exchangeQuote(quote,identity.binding.address,{from:quote.from_token,to:quote.to_token,amount:quote.amount_in_nano});
     const review={quote,signer:identity.publicKey,intent:{from:quote.from_token,to:quote.to_token,amount:exchangeFormat(quote.amount_in_nano,quote.from_token)}};
     const submitted=await this.#exchange.submit(review,password,{signal});check();let row=submitted.record;
     // Сразу ищем результат несколько раз с паузой, как кошелёк после перевода.
     for(let i=0;i<6&&row.entry.outcome==='pending';i++){await new Promise(ok=>setTimeout(ok,i?1000:500));check();try{row=await this.#exchange.recheck(row.entry.message_id,{signal});}catch{}check();}
     result=structuredClone(row.entry);
    }finally{password='';}
   }
   else if(command==='financial_archive_action'){
    const input=args.args||{};own(input.expectedWallet);if(!this.#archive)throw Error('ARCHIVE_AUTH_REQUIRED');
    if(args.action==='connect'){let password=input.password;delete input.password;try{result=await this.#archive.connect(password);}finally{password='';}check();this.#notify();}
    else if(args.action==='history')result=await this.#archive.history({category:'exchange',before:input.before??null,signal});
    else{const state=await this.#exchange.state({signal});check();if(!Array.isArray(input.entries)||input.entries.length>100)throw Error('ARCHIVE_QUERY');const entries=input.entries.map(entry=>{const local=state.records.find(r=>r.entry.message_id===entry.message_id)?.entry;if(!local||JSON.stringify(local)!==JSON.stringify(entry))throw Error('ARCHIVE_PROOF');return local;});result=await this.#archive.exchangePut({entries,signal});}
   }
   else{own(args.expectedWallet);const service=command==='recheck_wallet_transfer_operations'?this.#transfers:this.#upgrades;if(!service)throw Error('EXCHANGE_PENDING');const state=await this.#vault.operationState(identity.binding.address);check();const kind=command==='recheck_wallet_transfer_operations'?'transfer':'wallet_upgrade';for(const row of state.records.filter(r=>r.kind===kind&&r.entry.outcome==='pending')){await service.recheck(row.entry.message_id,{signal});check();}result=null;}
   check();return result;
  }finally{request.close();}
 }
}
