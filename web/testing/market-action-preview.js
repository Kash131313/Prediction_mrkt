// Development-only UI harness. No private key, wallet access, network or signer.
import { openMarketProfile } from '../src/market-profile-ui.js';
import { creationDraft } from '../src/core/event-creation.js';
import { publicBetQuote } from '../src/core/public-bet.js';
import { openMarketAction } from '../src/market-action-ui.js';
if (!['127.0.0.1', 'localhost'].includes(location.hostname)) throw new Error('LOCAL_TEST_ONLY');
const c = new AbortController(), session = { identity: { name: 'Synthetic_1' }, actionSignal: c.signal };
let sends = 0, reads = 0, replies = 0, current = null;
const state = () => { document.querySelector('#state').textContent = `Отправок: ${sends}; проверок: ${reads}; ответов: ${replies}`; };
const delay = (ms, signal) => new Promise((resolve, reject) => { const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); }, { once: true }); });
const open = (mode, action = 'reject') => {
  const amountNano = document.querySelector('#amount-case').value, end = Math.floor(Date.now()/1000)+3600;
  let operationChecks = 0;
  const scenario = document.querySelector('#scenario').value;
  const service = {
    async prepare(id, options = {}) { const requested = options.action || action; if (scenario === 'error') throw new Error('INVITATION_UNAVAILABLE');
      if(requested==='create'||requested==='create-private') {let draft=creationDraft(options.selection.draft);const opponentRef=draft.privateBet?.opponent; if(draft.privateBet)draft={...draft,privateBet:{...draft.privateBet,opponent:'0:'+'b'.repeat(64)}}; return {opponentRef,...(draft.privateBet?{isPrivate:true,publicationHalfNano:'1000000'}:{}),action:requested,eventId:'0',title:draft.title,draft,tokenId:draft.tokenId,wantsFee:draft.wantsFee,depositNano:draft.privateBet?'0':'2000000',feeNano:'10000',amountNano:draft.privateBet?(BigInt(draft.privateBet.stakeNano)+10000n).toString():'2010000',balanceNano:'9007199254740993',platformPercent:2,creatorPercent:draft.wantsFee?2:0,minNano:'1',maxNano:'0',reserveNano:'10000000'};}
      const quote = {otherApproved:scenario==='published', title: 'Личное приглашение <img src=x onerror=alert(1)>', eventId: '73', reserveNano: '10000000', action: requested, tokenId: 3, amountNano, outcomeIndex: 2, outcomeName: 'No <b>plain text</b>', platformPercent: 7, bettingDeadline: end, conditions: '<script>Не исполняемый текст условия</script>', source: 'javascript:alert(1)' };
      if (requested === 'bet-options' || requested === 'bet') {
        Object.assign(quote, { title: 'Публичное событие <b>обычный текст</b>', minNano: '1', maxNano: '0', balanceNano: amountNano, creatorPercent: 3, totalPoolNano: '0', publicPoolNano: '0', outcomes: [{index:1,name:'Yes',poolNano:'0'},{index:2,name:'No <b>plain text</b>',poolNano:'0'}] });
        return requested === 'bet-options' ? quote : publicBetQuote(quote, options.selection);
      }
      return quote; },
    async state() { return { records: current ? [structuredClone(current)] : [], blocked: current?.entry.outcome === 'pending' }; },
    async submit(review, password, { signal, onAuthorized, onReserved }) {
      if (password !== 'Demo1234') throw new Error('WALLET_DECRYPT_FAILED');
      onAuthorized(); await delay(100, signal);
      current = { kind: review.action === 'publish' ? 'private_publication' : review.action === 'create-private' ? 'private_event_creation' : review.action === 'create' ? 'public_event_creation' : review.action === 'bet' ? 'public_bet' : review.action === 'accept' ? 'invitation_acceptance' : 'invitation_rejection', version: 1, entry: { event_id: review.eventId, message_id: 'a'.repeat(64), created_at: 1800000000, outcome: 'pending', ...(review.action==='publish'?{publication:{token_id:review.tokenId,amount_nano:review.amountNano,refund_id:null,published:null}}:{}), ...(['create','create-private'].includes(review.action)?{creation:{token_id:review.tokenId,amount_nano:review.amountNano,created_event_id:null,refund_id:null,...(review.draft.privateBet?{private_bet:{opponent:review.draft.privateBet.opponent,creator_outcome:review.draft.privateBet.creatorOutcome,stake_nano:review.draft.privateBet.stakeNano,bet_id:null,actual_stake_nano:null}}:{})}}:{}), ...(['accept','bet'].includes(review.action) ? { [review.action === 'bet' ? 'bet' : 'acceptance']: { token_id:3,amount_nano:review.amountNano,outcome_index:review.outcomeIndex,bet_id:null,refund_id:null } } : {}) } };
      const initial = structuredClone(current); onReserved(initial); sends++; state(); await delay(8000, signal); replies++; state();
      return { record: initial, acceptedByNode: scenario !== 'pending' };
    },
    async recheck(id, { signal }) { reads++; state(); await delay(150, signal);
      operationChecks++;
      const paid = current.entry.publication || current.entry.creation || current.entry.bet || current.entry.acceptance;
      if (scenario === 'success' || scenario === 'published' || scenario === 'changed-stake') { current.entry.outcome = current.entry.publication ? 'approved' : current.entry.creation ? 'created' : paid ? 'accepted' : 'declined'; if(current.entry.creation) {paid.created_event_id='91';if(paid.private_bet){paid.private_bet.bet_id='115';paid.private_bet.actual_stake_nano=(BigInt(paid.private_bet.stake_nano)+(scenario==='changed-stake'?1n:0n)).toString();}} else if(current.entry.publication)paid.published=scenario==='published';else if (paid) paid.bet_id='91'; }
      if (scenario === 'refund' && paid) {paid.refund_id='b'.repeat(64); if(operationChecks>1) current.entry.outcome='refunded';}
      return structuredClone(current); },
  };
  const language = document.querySelector('#locale').value;
  if (mode === 'profile') {
    const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64);
    openMarketProfile({ actions: service, session, language, service: { async load() {return {
      name:'Synthetic_1',wallet:A,created:action==='publish'?['73']:[],invited:action==='publish'?[]:['73'],positions:[],profile:{rating:800,eventsTotal:0,eventsResolved:0,eventsCancelled:0,eventsTimedOut:0,eventsDisputed:0,tempBanUntil:0,permanentBan:false},
      events:[{id:'73',title:'Личное приглашение',creator:action==='publish'?A:B,opponent:action==='publish'?B:A,status:action==='publish'?1:2,isPrivate:true,isPublished:false,inviteAccepted:action==='publish',creatorPublicationApproved:false,opponentPublicationApproved:false,tokenId:3,totalPool:'0.000001',bettingDeadline:end,deadline:end+3600,winner:255,conditions:'Rules',source:'https://example.org/result',outcomes:[{index:1,name:'Yes',pool:'0.000001'},{index:2,name:'No',pool:'0'}]}]
    }; } } });
  } else openMarketAction({ service, session, language, eventId: '73', mode, action });
};
document.querySelector('#publish').onclick=()=>open('review','publish');
document.querySelector('#publication-profile').onclick=()=>open('profile','publish');
document.querySelector('#private-create').onclick=()=>open('review','create-private');
document.querySelector('#create').onclick=()=>open('review','create');
document.querySelector('#bet').onclick = () => open('review','bet');
document.querySelector('#accept').onclick = () => open('review','accept');
document.querySelector('#profile').onclick = () => open('profile','accept');
document.querySelector('#decline').onclick = () => open('review');
document.querySelector('#history').onclick = () => open('history');
window.addEventListener('pagehide', () => c.abort());
