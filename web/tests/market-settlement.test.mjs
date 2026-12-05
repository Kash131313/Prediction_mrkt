import {withReferenceClaim,positionPayout} from '../testing/settlement-reference.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readMarketSettlement} from '../src/core/market-settlement.js';
import {settlementHTML} from '../src/market-settlement-ui.js';
import {personalMarketService} from '../src/core/personal-market.js';
import {CONFIG} from '../src/config.js';
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),Z='0:'+'0'.repeat(64),U128=(1n<<128n)-1n;
function fixture(){
 const event={creator:A,opponent:B,isPrivate:false,isPublished:false,inviteAccepted:false,status:'5',outcomeCount:'2',deadline:'100',resolveBy:'200',coolingEnd:'150',disputeExpiresAt:'180',winner:'1',totalPool:'3000',privatePool:'1000',publicPool:'2000',creatorFeePercent:'3',refundMode:'0',payWinnersEnabled:true,refundPublicPool:false,pendingWinner:'255',privateResultProposer:Z,creatorPrivateResultApproved:false,opponentPrivateResultApproved:false};
 const ids=['1','2','1','3','4','5'];
 const positions={
  '1':{eventId:'73',owner:A,claimed:false,amount:'100',outcome:'1',poolKind:'2'},
  '2':{eventId:'73',owner:B,claimed:false,amount:'100',outcome:'1',poolKind:'2'},
  '3':{eventId:'73',owner:A,claimed:true,amount:'100',outcome:'1',poolKind:'2'},
  '4':{eventId:'74',owner:A,claimed:false,amount:'100',outcome:'1',poolKind:'2'},
  '5':{eventId:'73',owner:A,claimed:false,amount:'100',outcome:'2',poolKind:'2'},
 };
 const progress={nextBetIndex:'0',totalBetCount:'6',paidPositions:'0',completed:false},calls=[],owned={'73':{[A]:'1'}},token={value0:'3'};
 const snapshot={async get(name,input={}){
  calls.push([name,structuredClone(input)]);
  if(name==='events')return {events:{'73':structuredClone(event)}};
  if(name==='eventConfigs')return {eventConfigs:{'73':{platformPercent:'2'}}};
  if(name==='getEventToken')return structuredClone(token);
  if(name==='getEventText')return {title:'<img onerror=alert(1)> Event',conditions:'Rules',sources:'https://example.com/result'};
  if(name==='getOutcomeName')return {value0:input.outcomeIndex==='1'?'Yes':'No'};
  if(name==='getAutoSettlementState')return structuredClone(progress);
  if(name==='getConfig'){assert.equal(input.key,'59');return {value0:'8'};}
  if(name==='getEventTimingV2')return {bettingDeadline:'90'};
  if(name==='ownedPositionCount')return {ownedPositionCount:structuredClone(owned)};
  if(name==='getOutcomePools')return {privatePool:'500',publicPool:'1000'};
  if(name==='getCreatorTimeoutReward')return {rewardPool:'1000'};
  if(name==='getUserEventBetCount')return {value0:String(ids.length)};
  if(name==='getUserEventBetIdAt')return {value0:ids[Number(input.index)]};
  if(name==='getPosition')return structuredClone(positions[input.betId]);
  throw new Error('UNEXPECTED_GETTER_'+name);
 }};
 withReferenceClaim(snapshot);
 return {event,ids,positions,progress,calls,owned,token,snapshot,read:(wallet=A,now=160,options)=>readMarketSettlement(snapshot,wallet,'73',now,options)};
}
test('settlement quotes deduplicate repurchases, exclude sold/claimed/foreign positions and preserve exact payouts',async()=>{
 const f=fixture(),q=await f.read();assert.equal(q.claim.totalAmountNano,'190');assert.deepEqual(q.claim.positions,[{betId:'1',amountNano:'190'}]);
 assert.equal(f.calls.filter(([n,p])=>n==='getPosition'&&p.betId==='1').length,1);
 assert.equal(q.settlement.canContinue,true);assert.equal(q.settlement.batchSize,8);
 f.positions['2'].owner=A;assert.equal((await f.read()).claim.totalAmountNano,'380');
 f.positions['1'].owner=B;assert.equal((await f.read()).claim.totalAmountNano,'190');
});
test('fees floor independently and multiplication stays exact above JavaScript safe integers',async()=>{
 const f=fixture();f.event.publicPool='101';f.positions['1'].amount='1';
 const base=f.snapshot.get;f.snapshot.get=async(n,p)=>n==='getOutcomePools'?{privatePool:'0',publicPool:'3'}:base(n,p);
 assert.equal((await f.read()).claim.totalAmountNano,'32');
 const state={status:5,payWinners:true,winner:1,refundPublic:false,publicPool:U128,privatePool:0n,platformPercent:0n,creatorPercent:0n,publicWinnerPool:U128,privateWinnerPool:0n};
 assert.equal(positionPayout(state,U128.toString(),'1','2'),U128.toString());
 state.publicPool=9007199254740993n;state.publicWinnerPool=2n;assert.equal(positionPayout(state,'3','1','2'),'13510798882111489');
 state.publicPool=U128;state.publicWinnerPool=1n;assert.throws(()=>positionPayout(state,'2','1','2'),/PAYOUT_OVERFLOW/);
});
test('cancelled public events include timeout reward, private refunds do not',async()=>{
 const f=fixture();f.event.status='6';f.event.refundMode='1';assert.equal((await f.read()).claim.totalAmountNano,'266');
 f.event.isPrivate=true;assert.equal((await f.read()).claim.totalAmountNano,'200');
 f.event.isPrivate=false;f.event.refundMode='3';assert.equal((await f.read()).claim.totalAmountNano,'200');
});
test('private and public winner pools and public refunds use distinct formulas',async()=>{
 const f=fixture();f.positions['1'].poolKind='1';assert.equal((await f.read()).claim.totalAmountNano,'196');
 f.event.refundPublicPool=true;assert.equal((await f.read()).claim.totalAmountNano,'296');
 f.event.winner='0';assert.equal((await f.read()).claim.totalAmountNano,'100');
});
test('freeze and nonterminal events have no claim, unfreeze restores the exact amount',async()=>{
 const f=fixture();f.event.payWinnersEnabled=false;let q=await f.read();assert.equal(q.claim.totalAmountNano,'0');assert.equal(q.settlement.frozen,true);assert.equal(q.settlement.canContinue,false);
 assert.equal(f.calls.some(([n])=>n==='getUserEventBetCount'),false);
 f.event.payWinnersEnabled=true;assert.equal((await f.read()).claim.totalAmountNano,'190');
 for(const status of ['1','2','3','4','7']){f.event.status=status;q=await f.read();assert.equal(q.claim.totalAmountNano,'0');assert.equal(q.settlement.canContinue,false);}
});
test('public result uses creator, inclusive result window, and excludes empty pools',async()=>{
 const f=fixture();f.event.status='1';
 for(const now of [100,150,200])assert.equal((await f.read(A,now)).actions.resolve,true);
 for(const now of [99,201])assert.equal((await f.read(A,now)).actions.resolve,false);
 assert.equal((await f.read(B)).actions.resolve,false);f.event.isPrivate=true;assert.equal((await f.read()).actions.resolve,false);
 f.event.isPrivate=false;f.event.totalPool='0';const q=await f.read();assert.equal(q.actions.resolve,false);assert.equal(q.actions.cancelMode,3);
});
test('empty event cancellation and invitation cancellation have different strict time boundaries',async()=>{
 const f=fixture();f.event.status='1';f.event.totalPool='0';assert.equal((await f.read(A,200)).actions.cancelMode,3);assert.equal((await f.read(A,201)).actions.cancelMode,null);
 assert.equal((await f.read(B)).actions.cancelMode,null);f.event.totalPool='1';assert.equal((await f.read()).actions.cancelMode,null);
 f.event.status='2';f.event.isPrivate=true;assert.equal((await f.read(A,99)).actions.cancelMode,4);assert.equal((await f.read(A,100)).actions.cancelMode,null);
});
test('finalization starts at cooling end, public dispute requires a currently owned position before it',async()=>{
 const f=fixture();f.event.status='3';
 assert.equal((await f.read(A,149)).actions.dispute,true);assert.equal((await f.read(A,149)).actions.finalize,false);
 const boundary=await f.read(A,150);assert.equal(boundary.actions.dispute,false);assert.equal(boundary.actions.finalize,true);
 f.owned['73'][A]='0';assert.equal((await f.read(A,149)).actions.dispute,false);
 f.event.isPrivate=true;f.event.isPublished=false;assert.equal((await f.read(A,149)).actions.dispute,false);
 f.event.isPublished=true;f.owned['73'][A]='1';assert.equal((await f.read(A,149)).actions.dispute,true);
});
test('private proposals and confirmations require the other participant and exact approvals',async()=>{
 const f=fixture();Object.assign(f.event,{status:'1',isPrivate:true,inviteAccepted:true});
 for(const owner of [A,B])for(const now of [100,200])assert.equal((await f.read(owner,now)).actions.privatePropose,true);
 f.event.pendingWinner='2';f.event.privateResultProposer=B;f.event.opponentPrivateResultApproved=true;
 const q=await f.read();assert.equal(q.actions.privatePropose,false);assert.equal(q.actions.privateConfirm,true);assert.equal(q.actions.privateDispute,true);assert.equal(q.actions.privateWinner,2);
 assert.equal((await f.read(B)).actions.privateConfirm,false);assert.equal((await f.read(A,201)).actions.privateDispute,false);
 f.event.creatorPrivateResultApproved=true;assert.equal((await f.read()).actions.privateConfirm,false);
});
test('timeouts are strictly after deadlines and disputed timeout needs an unfinished queue',async()=>{
 const f=fixture();f.event.status='1';assert.equal((await f.read(A,200)).actions.timeoutMode,null);assert.equal((await f.read(A,201)).actions.timeoutMode,1);
 f.event.status='2';assert.equal((await f.read(A,90)).actions.timeoutMode,null);assert.equal((await f.read(A,91)).actions.timeoutMode,4);
 f.event.status='4';assert.equal((await f.read(A,180)).actions.timeoutMode,null);assert.equal((await f.read(A,181)).actions.timeoutMode,2);
 f.progress.nextBetIndex='6';f.progress.completed=true;assert.equal((await f.read(A,181)).actions.timeoutMode,null);
});
test('private nonmembers are rejected before text, position or progress reads',async()=>{
 const f=fixture();f.event.isPrivate=true;await assert.rejects(f.read('0:'+'c'.repeat(64)),/SETTLEMENT_PRIVATE/);assert.deepEqual(f.calls.map(([n])=>n),['events']);
 f.event.isPublished=true;assert.equal((await f.read('0:'+'c'.repeat(64))).claim.totalAmountNano,'0');
});
test('malformed event, progress, token, ownership and fees fail closed',async()=>{
 for(const patch of [e=>delete e.creator,e=>e.status='0',e=>e.outcomeCount='3',e=>e.payWinnersEnabled='true',e=>e.creatorFeePercent='101',e=>e.winner='255']){
  const f=fixture();patch(f.event);await assert.rejects(f.read());
 }
 for(const patch of [p=>p.nextBetIndex='7',p=>p.paidPositions='1',p=>p.completed=true,p=>p.totalBetCount='-1']){const f=fixture();patch(f.progress);await assert.rejects(f.read(),/SETTLEMENT_PROGRESS|INVALID_CHAIN_INTEGER/);}
 const f=fixture();f.token.value0='4';await assert.rejects(f.read());
 const o=fixture();o.event.status='3';o.owned['73'][A]='-1';await assert.rejects(o.read(A,149));
 const fee=fixture();fee.event.creatorFeePercent='99';fee.event.publicPool='100';const base=fee.snapshot.get;fee.snapshot.get=async(n,p)=>n==='eventConfigs'?{eventConfigs:{'73':{platformPercent:'99'}}}:base(n,p);await assert.rejects(fee.read(),/PAYOUT_OVERFLOW/);
});
test('position history is bounded and incomplete or malformed entries never become a partial total',async()=>{
 for(const id of ['0',undefined,'18446744073709551616']){const f=fixture();f.ids[1]=id;await assert.rejects(f.read());}
 for(const patch of [p=>p.amount='-1',p=>p.poolKind='3',p=>delete p.outcome,p=>p.claimed='false',p=>p.owner='broken']){const f=fixture();patch(f.positions['1']);await assert.rejects(f.read());}
 const f=fixture(),base=f.snapshot.get;f.snapshot.get=async(n,p)=>n==='getUserEventBetCount'?{value0:'10001'}:base(n,p);await assert.rejects(f.read());
});
test('sum overflow and refund overflow are rejected instead of wrapping',async()=>{
 const f=fixture();f.event.status='6';f.event.refundMode='3';f.positions['1'].amount=U128.toString();await assert.rejects(f.read(),/PAYOUT_OVERFLOW/);
 f.event.refundMode='1';f.event.totalPool='1';await assert.rejects(f.read(),/PAYOUT_OVERFLOW/);
});
test('snapshot reads are memoized and cancellation stops the next getter',async()=>{
 const f=fixture(),controller=new AbortController(),base=f.snapshot.get;
 f.snapshot.get=async(n,p)=>{const result=await base(n,p);if(n==='getUserEventBetIdAt')controller.abort();return result;};
 await assert.rejects(f.read(A,160,{signal:controller.signal}),/abort/i);assert.equal(f.calls.some(([n])=>n==='getPosition'),false);
 const good=fixture();await good.read();const keys=good.calls.map(([n,p])=>JSON.stringify([n,p]));assert.equal(new Set(keys).size,keys.length);
 for(const now of [0,-1,1.5,NaN,0x100000000])await assert.rejects(good.read(A,now),/INVALID_TIME/);
});
test('connected settlement service validates registry and revokes old responses without signing',async()=>{
 const f=fixture(),access=new AbortController(),identity={name:'Alice',publicKey:'c'.repeat(64),binding:{address:A}},calls=[];
 const session={identity,actionSignal:access.signal};
 const service=personalMarketService({session,reader:{async snapshot(){calls.push('reader');}},chain:{async call(){calls.push('inspect');return {active:true,codeHash:'d'.repeat(64)};}},fetchAccount:async()=>({public:true}),marketSnapshot:()=>({claim:f.snapshot.claim,get:async(n,p)=>n==='getAddressByWalletName'?{value0:A}:f.snapshot.get(n,p)})});
 assert.equal((await service.settlement('73')).wallet,A);assert.deepEqual(calls,['reader','inspect']);
 access.abort();await assert.rejects(service.settlement('73'));
 const replacement=new AbortController();session.actionSignal=replacement.signal;
 const original=f.snapshot.get;f.snapshot.get=async(n,p)=>{const result=await original(n,p);if(n==='getEventToken')session.identity={...identity,name:'Bob'};return result;};
 await assert.rejects(service.settlement('73'),/SESSION_CHANGED/);
});
test('settlement rendering escapes event text, uses local logos and never displays password or send controls',async()=>{
 const q=await fixture().read();
 for(const language of ['ru','en']){const html=settlementHTML(q,language);assert.ok(html.includes('&lt;img onerror=alert(1)&gt;'));assert.ok(html.includes('/tokens/usdc.svg'));assert.ok(html.includes('0.00019'));assert.ok(!html.includes('<input'));assert.ok(!html.includes('<button'));assert.ok(!html.includes('<img onerror'));}
});
