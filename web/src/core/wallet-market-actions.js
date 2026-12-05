import {SECONDARY_ACTIONS} from './secondary-action-model.js';
import {secondaryQuote,secondaryTerms} from './secondary-market.js';
import { CONFIG } from '../config.js';
import { canonicalAddress, unhex, hex, random } from './bytes.js';
import { small, boolean, string, TOKENS } from './market.js';
import { invitationIntent, validateMarketAction, marketActionKind, marketPayment } from './market-action-model.js';
import { validateOperation, validOperationUpdate, units, recipient, operationBlocked } from './transfer-model.js';
import { signBytes } from './wallet-crypto.js';
import { deadline, fetchAccount } from './read-network.js';
import { readMessages, submitMarketAction } from './transfer-network.js';
import { publicBetOptions, publicBetQuote, publicBetTerms } from './public-bet.js';
import { creationOptions, creationQuote, creationTerms, creationWallet, creationDraft } from './event-creation.js';
import { acceptanceQuote, acceptanceTerms } from './invitation-acceptance.js';
import { publicationQuote, publicationTerms } from './private-publication.js';
import { positionClaimQuote, positionClaimTerms } from './position-claim.js';
import { settlementBatchQuote, settlementBatchTerms } from './settlement-batch.js';
import { completionQuote, completionTerms } from './event-completion.js';
import { disputeQuote, disputeTerms } from './event-dispute.js';
import { privateResultQuote, privateResultTerms } from './private-result.js';
import { cancellationQuote, cancellationTerms } from './event-cancellation.js';
import { resolutionQuote, resolutionTerms } from './public-resolution.js';
import { batchDrafts, validateCreationBatch } from './creation-batch.js';
import { readMarketActionHistory } from './transfer-history.js';

// Original market_funds: 0.01 VMSHELL minimum; execute attaches 0.001.
// The minimum is a reserve, not a promised final network fee.
export const MARKET_RESERVE = '10000000';
const MARKET_KINDS = ['messenger_registration','invitation_rejection','invitation_acceptance','public_bet','public_event_creation','private_event_creation','private_publication','public_resolution','event_cancellation','private_result','event_dispute','event_finalization','event_timeout','settlement_batch','position_claim','secondary_trade'];

function batchPause(signal) {
  return new Promise((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);reject(signal.reason||new DOMException('Aborted','AbortError'));};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},500);
    signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
  });
}
function accessScope(session, parent, timeout = 45_000) {
  const access = session.actionSignal, request = deadline(parent, timeout), c = new AbortController();
  const abort = () => c.abort();
  access.addEventListener('abort', abort, { once: true }); request.signal.addEventListener('abort', abort, { once: true });
  if (access.aborted || request.signal.aborted) abort();
  return { signal: c.signal, close() { c.abort(); request.close(); access.removeEventListener('abort', abort); request.signal.removeEventListener('abort', abort); } };
}
export async function invitationQuote(snapshot, wallet, eventId, signal) {
  invitationIntent(wallet, eventId); signal?.throwIfAborted();
  const meta = await snapshot.get('getEventMeta', { eventId });
  if (!boolean(meta.isPrivate) || boolean(meta.inviteAccepted) || small(meta.status, 7) !== 2
      || canonicalAddress(meta.opponent, CONFIG.dapp) !== wallet) throw new Error('INVITATION_UNAVAILABLE');
  const tokenId = small((await snapshot.get('getEventToken', { eventId })).value0, 3);
  if (!tokenId) throw new Error('INVALID_EVENT_TOKEN');
  // Text is read only after checking private membership. An expired invitation
  // is still rejectable: PM5 rejectInvitation does not call _syncEvent.
  const text = await snapshot.get('getEventText', { eventId }); signal?.throwIfAborted();
  return { wallet, eventId, tokenId, title: string(text.title) };
}
export class WalletMarketActions {
  #vault; #session; #reader; #chain; #abi; #pmAbi; #account; #snapshot; #send; #messages; #history; #now; #pause; #busy = false;
  constructor({ vault, session, reader, chain, abi, pmAbi, account = fetchAccount, snapshot,
    send = submitMarketAction, messages = readMessages, history = readMarketActionHistory, now = Date.now, pause = batchPause }) {
    this.#vault = vault; this.#session = session; this.#reader = reader; this.#chain = chain;
    this.#abi = JSON.stringify(abi); this.#pmAbi = JSON.stringify(pmAbi); this.#account = account; this.#snapshot = snapshot;
    this.#pause=pause; this.#send = send; this.#messages = messages; this.#history = history; this.#now = now;
  }
  #identity() { const i = this.#session.identity; if (!i?.binding) throw new Error('SESSION_CHANGED'); return i; }
  #check(i, signal) { signal?.throwIfAborted(); if (JSON.stringify(this.#session.identity) !== JSON.stringify(i)) throw new Error('SESSION_CHANGED'); }
  async #state(i, signal) {
    const state = await this.#vault.operationState(i.binding.address); this.#check(i, signal);
    if (state.records.some(r => r.entry.signer !== i.publicKey)||state.creationBatches?.some(p=>p.signer!==i.publicKey)) throw new Error('OPERATION_RECORD_INVALID');
    return state;
  }
  async state() {
    const scope = accessScope(this.#session);
    try { const state = await this.#state(this.#identity(), scope.signal); return { ...state, records: state.records.filter(r => MARKET_KINDS.includes(r.kind)) }; }
    finally { scope.close(); }
  }
  async #context(i,signal,batchId,parallel=false) {
    this.#check(i, signal);
    const state=await this.#state(i,signal);
    if(state.records.some(r=>MARKET_KINDS.includes(r.kind)&&r.entry.outcome==='pending'))throw Error('MARKET_PENDING');
    if(batchId&&state.batch?.id!==batchId)throw new Error('SESSION_CHANGED');
    if(state.blocked && !(batchId&&state.batch?.id===batchId&&state.records.every(r=>!operationBlocked(r))))throw new Error('MARKET_PENDING');
    let wallet,account;
    if(parallel){[wallet,account]=await Promise.all([this.#reader.snapshot(i,signal),this.#account(CONFIG.market,{signal})]);this.#check(i,signal);}
    else{wallet=await this.#reader.snapshot(i,signal);this.#check(i,signal);if(units(wallet.balances.vmshell)<BigInt(MARKET_RESERVE))throw Error('MARKET_RESERVE');account=await this.#account(CONFIG.market,{signal});this.#check(i,signal);}
    if (units(wallet.balances.vmshell) < BigInt(MARKET_RESERVE)) throw new Error('MARKET_RESERVE');
    const info = await this.#chain.call({ op: 'inspect', account, address: CONFIG.market }, { signal }); this.#check(i, signal);
    if (!info.active || !/^[0-9a-f]{64}$/.test(info.codeHash)) throw new Error('INVALID_MARKET_ACCOUNT');
    const snapshot = this.#snapshot(this.#chain, account, signal);
    const registered = canonicalAddress((await snapshot.get('getAddressByWalletName', { walletName: i.name })).value0, CONFIG.dapp);
    if (registered !== i.binding.address) throw new Error('WALLET_IDENTITY_MISMATCH');
    return {snapshot,wallet};
  }
  async #review(i, eventId, action, signal, selection, context) {
    const {snapshot,wallet}=context||await this.#context(i,signal,undefined,['create','create-options','create-private'].includes(action));
    if(['claim','claim-options'].includes(action)) {
      const quote=await positionClaimQuote(snapshot,i.binding.address,eventId,Math.floor(this.#now()/1000),selection,{signal,options:action==='claim-options'});this.#check(i,signal);
      return {...quote,action,signer:i.publicKey,reserveNano:MARKET_RESERVE,expiresAt:Math.floor(this.#now()/1000)+120};
    }
    if(SECONDARY_ACTIONS.includes(action)){
      const q=await secondaryQuote(snapshot,i.binding.address,{action:action==='purchase'?'purchase':action.slice(8),eventId,betId:selection.betId},{signal});this.#check(i,signal);
      const priceNano=action==='listing-cancel'?'0':action==='purchase'?q.priceNano:selection.priceNano;
      if(action!=='purchase'&&action!=='listing-cancel'&&selection.options!==true&&units(priceNano)===0n)throw new Error('INVALID_AMOUNT');
      const amountNano=action==='purchase'?q.priceNano:q.feeNano;
      if(units(wallet.balances[TOKENS[q.tokenId].name.toLowerCase()])<BigInt(amountNano))throw new Error('MARKET_BALANCE');
      return {...q,action,priceNano,amountNano,title:'',signer:i.publicKey,reserveNano:MARKET_RESERVE,expiresAt:Math.floor(this.#now()/1000)+120};
    }
    if(action==='settle') {
      const quote=await settlementBatchQuote(snapshot,i.binding.address,eventId,Math.floor(this.#now()/1000),{signal});this.#check(i,signal);
      return {...quote,action,signer:i.publicKey,reserveNano:MARKET_RESERVE,expiresAt:Math.floor(this.#now()/1000)+120};
    }
    if(['finalize','timeout'].includes(action)) {
      const quote=await completionQuote(snapshot,i.binding.address,eventId,Math.floor(this.#now()/1000),{signal,timeout:action==='timeout'});this.#check(i,signal);
      return {...quote,action,signer:i.publicKey,reserveNano:MARKET_RESERVE,expiresAt:Math.floor(this.#now()/1000)+120};
    }
    if(['dispute','private-dispute'].includes(action)) {
      const quote=await disputeQuote(snapshot,i.binding.address,eventId,Math.floor(this.#now()/1000),{signal,privateResult:action==='private-dispute'});this.#check(i,signal);
      return {...quote,action,signer:i.publicKey,reserveNano:MARKET_RESERVE,expiresAt:Math.floor(this.#now()/1000)+120};
    }
    if(['private-propose','private-confirm','private-result-options'].includes(action)) {
      const quote=await privateResultQuote(snapshot,i.binding.address,eventId,Math.floor(this.#now()/1000),selection,{signal,confirm:action==='private-confirm',options:action==='private-result-options'});this.#check(i,signal);
      return {...quote,action,signer:i.publicKey,reserveNano:MARKET_RESERVE,expiresAt:Math.floor(this.#now()/1000)+120};
    }
    if(action==='cancel') {
      const quote=await cancellationQuote(snapshot,i.binding.address,eventId,Math.floor(this.#now()/1000),{signal});this.#check(i,signal);
      return {...quote,action,signer:i.publicKey,reserveNano:MARKET_RESERVE,expiresAt:Math.floor(this.#now()/1000)+120};
    }
    if(action==='resolve'||action==='resolve-options') {
      const quote=await resolutionQuote(snapshot,i.binding.address,eventId,Math.floor(this.#now()/1000),selection,{signal,options:action==='resolve-options'});this.#check(i,signal);
      return {...quote,action,signer:i.publicKey,reserveNano:MARKET_RESERVE,expiresAt:Math.floor(this.#now()/1000)+120};
    }
    if (action === 'create' || action === 'create-options' || action === 'create-private') {
      const privateMode=action==='create-private';
      let draft=selection.draft, opponentRef;
      if(privateMode) {
        draft=creationDraft(draft); if(!draft.privateBet)throw new Error('PRIVATE_CREATION_FORM');
        opponentRef=selection.opponentRef ?? draft.privateBet.opponent;
        const ref=recipient(opponentRef);
        if(ref.dapp && ref.dapp!==CONFIG.dapp)throw new Error('PRIVATE_OPPONENT_DAPP');
        const address=ref.name ? canonicalAddress((await snapshot.get('getAddressByWalletName',{walletName:ref.name})).value0,CONFIG.dapp) : ref.address;
        if(/^0:0{64}$/.test(address))throw new Error('PRIVATE_OPPONENT_NOT_FOUND');
        if(address===i.binding.address)throw new Error('PRIVATE_OPPONENT_SELF');
        draft={...draft,privateBet:{...draft.privateBet,opponent:address}};
      }
      const options = await creationOptions(snapshot,i.binding.address,selection.tokenId,selection.wantsFee,Math.floor(this.#now()/1000),signal,{privateMode});
      const quote = action !== 'create-options' ? creationQuote(options,draft,Math.floor(this.#now()/1000)) : options;
      if(privateMode)quote.opponentRef=opponentRef;
      this.#check(i,signal);
      if(units(wallet.balances[TOKENS[quote.tokenId].name.toLowerCase()])<BigInt(quote.amountNano))throw new Error('MARKET_BALANCE');
      return {...quote,action,eventId:'0',balanceNano:wallet.balances[TOKENS[quote.tokenId].name.toLowerCase()],signer:i.publicKey,reserveNano:MARKET_RESERVE,expiresAt:Math.floor(this.#now()/1000)+120};
    }
    const options = action === 'bet' || action === 'bet-options' ? await publicBetOptions(snapshot, i.binding.address, eventId, Math.floor(this.#now() / 1000), signal) : null;
    const quote = action === 'bet-options' ? options : action === 'bet' ? publicBetQuote(options, selection) : action === 'accept' ? await acceptanceQuote(snapshot, i.binding.address, eventId, Math.floor(this.#now() / 1000), signal)
      : action==='publish' ? await publicationQuote(snapshot,i.binding.address,eventId,Math.floor(this.#now()/1000),signal) : await invitationQuote(snapshot, i.binding.address, eventId, signal); this.#check(i, signal);
    if (['accept', 'bet','publish'].includes(action) && units(wallet.balances[TOKENS[quote.tokenId].name.toLowerCase()]) < BigInt(quote.amountNano)) throw new Error('MARKET_BALANCE');
    return { ...quote, ...(options ? { balanceNano: wallet.balances[TOKENS[quote.tokenId].name.toLowerCase()] } : {}), action, signer: i.publicKey, reserveNano: MARKET_RESERVE, expiresAt: Math.floor(this.#now() / 1000) + 120 };
  }
  async prepare(eventId, { signal, action = 'reject', selection } = {}) {
    if (![...SECONDARY_ACTIONS,'reject', 'accept', 'bet', 'bet-options', 'create', 'create-options', 'create-private','publish','resolve','resolve-options','cancel','claim','claim-options','settle','finalize','timeout','dispute','private-dispute','private-propose','private-confirm','private-result-options'].includes(action)) throw new Error('MARKET_ACTION_INVALID');
    const scope = accessScope(this.#session, signal);
    try { const i = this.#identity(); if (['create','create-options','create-private'].includes(action)) { creationWallet(i.binding.address); if(eventId!=='0')throw new Error('MARKET_ACTION_INVALID'); } else invitationIntent(i.binding.address, eventId); return await this.#review(i, eventId, action, scope.signal, selection); }
    finally { scope.close(); }
  }
  async #batchQuote(i,draft,tokenIds,signal,batchId) {
    const drafts=batchDrafts(draft,tokenIds),context=await this.#context(i,signal,batchId,true);
    // All currencies use one frozen PM account and one balance read. A getter
    // is evaluated at most once within this preflight, never on a later head.
    const get=context.snapshot.get.bind(context.snapshot),cache=new Map();
    context.snapshot={...context.snapshot,get:async(name,input={})=>{
      const key=JSON.stringify([name,input]);if(!cache.has(key))cache.set(key,get(name,input));
      return structuredClone(await cache.get(key));
    }};
    const reserveNano=(BigInt(MARKET_RESERVE)*BigInt(drafts.length)).toString();
    if(units(context.wallet.balances.vmshell)<BigInt(reserveNano))throw new Error('CREATION_BATCH_RESERVE');
    const quotes=[];
    for(const draft of drafts){
      const q=await this.#review(i,'0','create',signal,{draft,tokenId:draft.tokenId,wantsFee:draft.wantsFee},context);
      if(q.activeCount+drafts.length>q.maxActive)throw new Error('CREATION_ACTIVE_LIMIT');
      quotes.push(q);
    }
    return {action:'create-batch',wallet:i.binding.address,signer:i.publicKey,draft:drafts[0],tokenIds:[...tokenIds],quotes,reserveNano,expiresAt:Math.min(...quotes.map(q=>q.expiresAt))};
  }
  async prepareBatch(draft,tokenIds,{signal}={}) {
    const scope=accessScope(this.#session,signal);
    try{return await this.#batchQuote(this.#identity(),draft,tokenIds,scope.signal);}finally{scope.close();}
  }
  async cancelCreationBatch(id) {
    const i=this.#identity(),state=await this.#state(i,this.#session.actionSignal);
    const plan=state.creationBatches?.find(p=>p.id===id);if(!plan)throw new Error('CREATION_BATCH_RECORD');
    const encrypted=await this.#vault.read();this.#check(i,this.#session.actionSignal);
    return this.#vault.finishCreationBatch(i.binding.address,id,encrypted,{reason:'cancelled'});
  }
  // The original screen already reviewed its quote. Decrypt first, then perform one fresh
  // chain preflight and bind it to that exact reviewed quote before any signing.
  async submitBatchFromForm(draft,tokenIds,password,{validateReview,...options}={}) {
    batchDrafts(draft,tokenIds);if(typeof validateReview!=='function')throw Error('CREATION_BATCH_FORM');
    const i=this.#identity(),review={action:'create-batch',wallet:i.binding.address,signer:i.publicKey,draft,tokenIds:[...tokenIds],quotes:[],expiresAt:Math.floor(this.#now()/1000)+120};
    return this.submitBatch(review,password,{...options,validateReview});
  }
  async submitBatch(review,password,{signal,onAuthorized=()=>{},onProgress=()=>{},validateReview=null}={}) {
    if(this.#busy)throw new Error('MARKET_PENDING');
    const flight=Symbol();this.#busy=flight;const access=accessScope(this.#session,signal,300_000);
    let authorized,plan;
    try{
      const i=this.#identity();
      if(review.action!=='create-batch'||review.wallet!==i.binding.address||review.signer!==i.publicKey||!Array.isArray(review.quotes))throw new Error('SESSION_CHANGED');
      const fresh=()=>{this.#check(i,access.signal);const left=review.expiresAt-Math.floor(this.#now()/1000);if(!Number.isSafeInteger(review.expiresAt)||left<=0||left>120)throw new Error('MARKET_REVIEW_EXPIRED');};
      const terms=r=>JSON.stringify(r.quotes.map(creationTerms));fresh();
      authorized=await this.#session.withSecret(password,async(payload,scope)=>{
        scope.checkpoint();fresh();onAuthorized();scope.checkpoint();
        const current=await this.#batchQuote(i,review.draft,review.tokenIds,scope.signal);scope.checkpoint();fresh();
        if(validateReview){validateReview(current);review={...current,expiresAt:review.expiresAt};}
        else if(terms(current)!==terms(review)||current.reserveNano!==review.reserveNano)throw new Error('MARKET_REVIEW_CHANGED');
        const checkedAt=this.#now(),prepared=[];
        for(const q of current.quotes)prepared.push(await this.#sign(i,q,payload.phrase,scope,fresh));
        return {prepared,checkedAt,encrypted:scope.record};
      },{signal:access.signal});password='';fresh();
      plan=validateCreationBatch({version:1,id:hex(random(32)),wallet:i.binding.address,signer:i.publicKey,createdAt:Math.floor(this.#now()/1000),status:'active',reason:null,
        items:authorized.prepared.map(p=>({tokenId:p.entry.creation.token_id,messageId:p.entry.message_id}))});
      await this.#vault.startCreationBatch(plan,authorized.encrypted,{signal:access.signal});
      let reason='done';
      const progress=async()=>{const state=await this.state();this.#check(i,access.signal);onProgress(structuredClone(state));};
      try{
        await progress();
        for(let index=0;index<authorized.prepared.length;index++){
          fresh();
          // Reuse only the first quote from this authorization, for at most
          // 500 ms. Later currencies always see the preceding send's effects.
          const age=this.#now()-authorized.checkedAt;
          const remaining=index===0&&age>=0&&age<500?review:await this.#batchQuote(i,review.draft,review.tokenIds.slice(index),access.signal,plan.id);fresh();
          if(terms(remaining)!==JSON.stringify(review.quotes.slice(index).map(creationTerms)))throw new Error('MARKET_REVIEW_CHANGED');
          const prepared=authorized.prepared[index],record=validateOperation({version:1,kind:'public_event_creation',entry:prepared.entry});
          await this.#vault.reserveOperation(record,authorized.encrypted,{signal:access.signal,batchId:plan.id});
          await progress();
          try{this.#check(i,access.signal);await this.#send(prepared,{signal:access.signal,now:this.#now});}catch{/* Never repeat an uncertain POST. */}
          let current=record;
          for(let check=0;check<3;check++){
            this.#check(i,access.signal);
            try{current=await this.recheck(record.entry.message_id,{signal:access.signal});}catch{this.#check(i,access.signal);}
            await progress();
            if(current.entry.outcome!=='pending')break;
            if(check<2)await this.#pause(access.signal);
          }
          if(current.entry.outcome==='pending'){reason='unconfirmed';break;}
        }
      }catch(error){reason=error.name==='AbortError'||error.message==='SESSION_CHANGED'?'cancelled':error.message==='MARKET_REVIEW_EXPIRED'?'expired':error.message==='MARKET_REVIEW_CHANGED'?'changed':'unavailable';}
      finally{
        // Cleanup may cancel unsent work even after session revocation. It
        // never removes a child's unresolved financial lock or sends a POST.
        plan=await this.#vault.finishCreationBatch(i.binding.address,plan.id,authorized.encrypted,{reason});
      }
      this.#check(i,access.signal);const state=await this.state();onProgress(structuredClone(state));return {...state,batch:plan};
    }finally{password='';if(authorized)authorized.prepared.length=0;if(this.#busy===flight)this.#busy=false;access.close();}
  }
  async #sign(i,current,phrase,scope,fresh) {
    const request = { address: i.binding.address, publicKey: i.publicKey, eventId: current.eventId,
      abi: this.#abi, pmAbi: this.#pmAbi, nowMs: this.#now(),
      ...(SECONDARY_ACTIONS.includes(current.action)?{secondary:{token_id:current.tokenId,action:current.action==='purchase'?'purchase':current.action.slice(8),bet_id:current.betId,price_nano:current.priceNano,fee_nano:current.feeNano||'0',seller:current.seller||i.binding.address,sale_percent:current.salePercent,fee_recipient:current.feeRecipient}}:{}),
      ...(current.action==='claim'?{claim:{token_id:current.tokenId,bet_id:current.betId,amount_nano:current.amountNano}}:{}),
      ...(current.action==='settle'?{settlement:{token_id:current.tokenId,start_index:current.startIndex,total:current.total,next_index:null}}:{}),
      ...(current.action==='finalize'?{finalization:{token_id:current.tokenId,winner:current.winner,refund_mode:null}}:{}),
      ...(current.action==='timeout'?{timeout:{token_id:current.tokenId,expected_mode:current.expectedMode,refund_mode:null}}:{}),
      ...(['dispute','private-dispute'].includes(current.action)?{dispute:{token_id:current.tokenId,private_result:current.privateResult,refund_mode:null}}:{}),
      ...(['private-propose','private-confirm'].includes(current.action)?{private_result:{token_id:current.tokenId,winner:current.winner,confirm:current.confirm,cooling_end:null,refund_mode:null}}:{}),
      ...(current.action==='cancel'?{cancellation:{token_id:current.tokenId,expected_mode:current.expectedMode,refund_mode:null}}:{}),
      ...(current.action==='resolve'?{resolution:{token_id:current.tokenId,winner:current.winner,cooling_end:null,refund_mode:null}}:{}),
      ...(current.action==='publish'?{publication:{token_id:current.tokenId,amount_nano:current.amountNano,refund_id:null,published:null}}:{}),
      ...(['create','create-private'].includes(current.action) ? {creation:{token_id:current.tokenId,amount_nano:current.amountNano,draft:current.draft}} : {}),
      ...(['accept', 'bet'].includes(current.action) ? { [current.action === 'bet' ? 'bet' : 'acceptance']: { token_id: current.tokenId, amount_nano: current.amountNano,
        outcome_index: current.outcomeIndex, bet_id: null, refund_id: null } } : {}) };
    const unsigned = await this.#chain.call({ ...request, op: 'marketActionPrepare' }, { signal: scope.signal }); scope.checkpoint(); fresh();
    const signature = await signBytes(phrase, unhex(unsigned.hashToSign, 32), i.publicKey); scope.checkpoint();
    const prepared = await this.#chain.call({ ...request, op: 'marketActionAttach', signature }, { signal: scope.signal }); scope.checkpoint(); fresh();
    validateMarketAction(prepared.entry);
    if (marketActionKind(prepared.entry) !== (SECONDARY_ACTIONS.includes(current.action)?'secondary_trade':current.action==='claim'?'position_claim':current.action==='settle'?'settlement_batch':current.action==='finalize'?'event_finalization':current.action==='timeout'?'event_timeout':['dispute','private-dispute'].includes(current.action)?'event_dispute':['private-propose','private-confirm'].includes(current.action)?'private_result':current.action==='cancel'?'event_cancellation':current.action==='resolve'?'public_resolution':current.action==='publish'?'private_publication':['create','create-private'].includes(current.action) ? (current.action==='create-private'?'private_event_creation':'public_event_creation') : current.action === 'bet' ? 'public_bet' : current.action === 'accept' ? 'invitation_acceptance' : 'invitation_rejection')
        || prepared.entry.wallet !== i.binding.address || prepared.entry.event_id !== current.eventId || prepared.entry.signer !== i.publicKey
        || SECONDARY_ACTIONS.includes(current.action)&&Object.keys(request.secondary).some(key=>prepared.entry.secondary[key]!==request.secondary[key])
        || current.action==='claim' && Object.keys(request.claim).some(key=>prepared.entry.claim[key]!==request.claim[key])
        || current.action==='settle' && Object.keys(request.settlement).some(key=>prepared.entry.settlement[key]!==request.settlement[key])
        || current.action==='finalize' && Object.keys(request.finalization).some(key=>prepared.entry.finalization[key]!==request.finalization[key])
        || current.action==='timeout' && Object.keys(request.timeout).some(key=>prepared.entry.timeout[key]!==request.timeout[key])
        || ['dispute','private-dispute'].includes(current.action) && Object.keys(request.dispute).some(key=>prepared.entry.dispute[key]!==request.dispute[key])
        || ['private-propose','private-confirm'].includes(current.action) && Object.keys(request.private_result).some(key=>prepared.entry.private_result[key]!==request.private_result[key])
        || current.action==='cancel' && Object.keys(request.cancellation).some(key=>prepared.entry.cancellation[key]!==request.cancellation[key])
        || current.action==='resolve' && Object.keys(request.resolution).some(key=>prepared.entry.resolution[key]!==request.resolution[key])
        || ['create','create-private'].includes(current.action) && (prepared.entry.creation.token_id!==current.tokenId||prepared.entry.creation.amount_nano!==current.amountNano||prepared.entry.creation.deadline!==current.draft.deadline||prepared.entry.creation.payload_hash!==unsigned.payloadHash||Boolean(prepared.entry.creation.private_bet)!==Boolean(current.draft.privateBet)||current.draft.privateBet&&(prepared.entry.creation.private_bet.opponent!==current.draft.privateBet.opponent||prepared.entry.creation.private_bet.creator_outcome!==current.draft.privateBet.creatorOutcome||prepared.entry.creation.private_bet.stake_nano!==current.draft.privateBet.stakeNano))
        || ['accept', 'bet','publish'].includes(current.action) && Object.keys(marketPayment(request)).some(key => marketPayment(prepared.entry)[key] !== marketPayment(request)[key])) throw new Error('MARKET_ACTION_INVALID');
    return prepared;
  }
  async submitPrivateCreationFromForm(draft,password,{validateReview,...options}={}) {
    draft=creationDraft(draft);if(!draft.privateBet||typeof validateReview!=='function')throw Error('PRIVATE_CREATION_FORM');
    const i=this.#identity(),review={action:'create-private',wallet:i.binding.address,signer:i.publicKey,eventId:'0',tokenId:draft.tokenId,wantsFee:false,draft,opponentRef:draft.privateBet.opponent,reserveNano:MARKET_RESERVE,expiresAt:Math.floor(this.#now()/1000)+120};
    return this.submit(review,password,{...options,validatePrivateCreationReview:validateReview});
  }
  async submit(review, password, { signal, onAuthorized = () => {}, onReserved = () => {},validatePrivateCreationReview=null } = {}) {
    if (this.#busy) throw new Error('MARKET_PENDING');
    const flight = Symbol(); this.#busy = flight; const access = accessScope(this.#session, signal);
    try {
      const i = this.#identity();
      if(['create','create-private'].includes(review.action)) {creationWallet(review.wallet);if(review.eventId!=='0')throw new Error('MARKET_ACTION_INVALID');}
      const intent = ['create','create-private'].includes(review.action) ? {wallet:review.wallet,eventId:'0'} : invitationIntent(review.wallet, review.eventId);
      if (![...SECONDARY_ACTIONS,'reject', 'accept', 'bet', 'create', 'create-private','publish','resolve','cancel','claim','settle','finalize','timeout','dispute','private-dispute','private-propose','private-confirm'].includes(review.action) || intent.wallet !== i.binding.address || review.signer !== i.publicKey || review.reserveNano !== MARKET_RESERVE) throw new Error('SESSION_CHANGED');
      const fresh = () => { const left = review.expiresAt - Math.floor(this.#now() / 1000);
        if (!Number.isSafeInteger(review.expiresAt) || left <= 0 || left > 120) throw new Error('MARKET_REVIEW_EXPIRED'); };
      fresh();
      const authorized = await this.#session.withSecret(password, async (payload, scope) => {
        scope.checkpoint(); fresh(); onAuthorized(); scope.checkpoint();
        const current = await this.#review(i, intent.eventId, review.action, scope.signal, review); scope.checkpoint(); fresh();
        if(validatePrivateCreationReview){if(review.action!=='create-private')throw Error('PRIVATE_CREATION_FORM');validatePrivateCreationReview(current);}
        else if (current.tokenId !== review.tokenId || current.title !== review.title || review.action === 'accept' && acceptanceTerms(current) !== acceptanceTerms(review)
            || review.action === 'bet' && publicBetTerms(current) !== publicBetTerms(review)
            || SECONDARY_ACTIONS.includes(review.action)&&secondaryTerms(current)!==secondaryTerms(review)
            || review.action==='claim' && positionClaimTerms(current)!==positionClaimTerms(review)
            || review.action==='settle' && settlementBatchTerms(current)!==settlementBatchTerms(review)
            || ['finalize','timeout'].includes(review.action) && completionTerms(current)!==completionTerms(review)
            || ['dispute','private-dispute'].includes(review.action) && disputeTerms(current)!==disputeTerms(review)
            || ['private-propose','private-confirm'].includes(review.action) && privateResultTerms(current)!==privateResultTerms(review)
            || review.action === 'cancel' && cancellationTerms(current)!==cancellationTerms(review)
            || review.action === 'resolve' && resolutionTerms(current)!==resolutionTerms(review)
            || review.action === 'publish' && publicationTerms(current)!==publicationTerms(review)
            || ['create','create-private'].includes(review.action) && creationTerms(current) !== creationTerms(review)) throw new Error('MARKET_REVIEW_CHANGED');
        const prepared=await this.#sign(i,current,payload.phrase,scope,fresh);
        return { prepared, encrypted: scope.record };
      }, { signal: access.signal });
      password = ''; this.#check(i, access.signal); fresh();
      const record = validateOperation({ version: 1, kind: marketActionKind(authorized.prepared.entry), entry: authorized.prepared.entry });
      await this.#vault.reserveOperation(record, authorized.encrypted, { signal: access.signal });
      if (this.#busy === flight) this.#busy = false;
      onReserved(structuredClone(record));
      let acceptedByNode = false;
      try { this.#check(i, access.signal); acceptedByNode = Boolean((await this.#send(authorized.prepared, { signal: access.signal, now: this.#now })).acceptedByNode); }
      catch { /* Durable request is checked, never re-signed/resubmitted. */ }
      return { record, acceptedByNode };
    } finally { password = ''; if (this.#busy === flight) this.#busy = false; access.close(); }
  }
  async recheck(messageId, { signal } = {}) {
    const scope = accessScope(this.#session, signal, 40_000);
    try {
      const i = this.#identity();
      const state = await this.#state(i, scope.signal);
      let previous = state.records.find(r => MARKET_KINDS.includes(r.kind) && r.entry.message_id === messageId);
      if (!previous) throw new Error('OPERATION_NOT_FOUND');
      if (previous.entry.outcome !== 'pending') return previous;
      const save = async entry => {
        this.#check(i, scope.signal); const next = validateOperation({ version: 1, kind: previous.kind, entry }); validOperationUpdate(previous, next);
        if (JSON.stringify(previous) !== JSON.stringify(next)) { await this.#vault.updateOperation(previous, next, { signal: scope.signal }); this.#reader.invalidate?.(i); previous = next; }
        return previous;
      };
      const proof = async (message, calls, refunds = []) => this.#chain.call({ op: 'marketActionReceipt', abi: this.#abi, pmAbi: this.#pmAbi, entry: previous.entry, message, calls, refunds }, { signal: scope.signal });
      let message, source;
      const index = deadline(scope.signal, 8_000);
      try { [message] = await this.#messages([messageId], { signal: index.signal }); if (message) source = await proof(message, []); }
      catch { this.#check(i, scope.signal); } finally { index.close(); }
      if (!source) {
        const recovered = await this.#history(previous.entry, { chain: this.#chain, signal: scope.signal }); this.#check(i, scope.signal);
        if (recovered?.entry) return await save(recovered.entry);
        if (recovered?.message) { message = recovered.message; source = await proof(message, []); }
      }
      if (!source) return previous;
      await save(source.entry);
      let calls = [], refunds = [];
      for (let phase = 0; phase < 2 && previous.entry.outcome === 'pending' && source.follow.length; phase++) {
        const follow = deadline(scope.signal, ['private_publication','public_resolution','event_cancellation','private_result','event_dispute','event_finalization','event_timeout','settlement_batch','position_claim','secondary_trade'].includes(previous.kind)?24_000:8_000);
        try {
          if(source.follow.length>512)throw new Error('MARKET_PROOF_INVALID');
          const replies=[];
          for(let offset=0;offset<source.follow.length;offset+=100) {
            replies.push(...await this.#messages(source.follow.slice(offset,offset+100),{signal:follow.signal}));
            this.#check(i,scope.signal);
          }
          if (['private_publication','public_resolution','event_cancellation','private_result','event_dispute','event_finalization','event_timeout','settlement_batch','position_claim','secondary_trade'].includes(previous.kind) && source.follow.every(id=>id!==previous.entry.call_id)) {
            if(source.follow.length>512)throw new Error('MARKET_PROOF_INVALID');
            const byId=new Map(refunds.filter(Boolean).map(reply=>[reply.id,reply]));
            for(const reply of replies.filter(Boolean))byId.set(reply.id,reply);
            refunds=[...byId.values()];
          }
          else if (source.follow.length !== 1) throw new Error('MARKET_PROOF_INVALID');
          else if (source.follow[0] === previous.entry.call_id) calls = replies;
          else if (source.follow[0] === marketPayment(previous.entry)?.refund_id) refunds = replies;
          else throw new Error('MARKET_PROOF_INVALID');
          source = await proof(message, calls, refunds); await save(source.entry);
        } catch { this.#check(i, scope.signal); return previous; }
        finally { follow.close(); }
      }
      return previous;
    } finally { scope.close(); }
  }
}
