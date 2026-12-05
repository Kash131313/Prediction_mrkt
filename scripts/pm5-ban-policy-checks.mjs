// Actual TVM execution on synthetic full-account copies, never a network send.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

export const MARKET_BAN_POLICY = Object.freeze({
  createEvent: 'restricted', createEventWithBettingDeadline: 'restricted',
  acceptInvitation: 'restricted', requestPublication: 'restricted',
  placeBet: 'restricted', listBetForSale: 'restricted', editListing: 'restricted', buyBet: 'restricted',
  rejectInvitation: 'exit', resolveEvent: 'exit', proposePrivateResult: 'exit',
  confirmPrivateResult: 'exit', disputePrivateResult: 'exit', openDispute: 'exit',
  triggerTimeout: 'exit', cancelEvent: 'exit', claimWinnings: 'exit', claimPosition: 'exit',
  cancelListing: 'exit', syncEvent: 'exit',
  finalizeEvent: 'maintenance', continueAutoSettlement: 'maintenance', cleanupListing: 'maintenance',
});

// Remaining mutable entry points are outside user market participation.
export const OTHER_MUTATION_POLICY = Object.freeze({
  prefundNote:'owner-disabled',exchangeToken:'owner-disabled',sendMessage:'owner-disabled',sendBatch:'owner-disabled',
  configureWalletRegistrar:'owner',deployNewContract:'owner-disabled',deployNamedWallet:'owner-disabled',
  deployNamedWalletWithDefaultBalance:'owner-disabled',setRevenueAddress:'owner',setMarketBan:'owner',clearMarketBan:'owner',
  setConfig:'owner',upgradeCode:'owner',upgradeCodeWithMigration:'owner',adminResolve:'owner',
  activateNamedWallet:'registrar',retryNamedWalletActivation:'registrar',distributeIncomingBatch:'revenue',setMessengerKey:'profile',
});

export function checkMarketBanPolicy({work,run,probe,abi,old,upgraded,base,inspect,execute}) {
  const actor='0:'+'4'.repeat(64),creator='0:'+'3'.repeat(64),other='0:'+'6'.repeat(64),buyer='0:'+'5'.repeat(64);
  const eventId='990001',betId='990001',secondId='990002',future=String(Math.floor(Date.now()/1000)+86400),rows=[];
  const write=(name,value)=>{const file=path.join(work,name);fs.writeFileSync(file,JSON.stringify(value));return file;};
  const business=d=>Object.fromEntries(Object.entries(d).filter(([k])=>!['_timestamp','lastUserActionAt'].includes(k)));
  const payments=r=>r.messages.filter(m=>m.Type==='internal message'&&Object.keys(m.Header.value.other).length)
    .map(m=>({to:m.Header.destination,cc:m.Header.value.other}));
  const rejected=r=>r.messages.some(m=>m.BodyCall?.OperationRejected);
  const stats=Object.values(base.creatorStats)[0],eventTemplate=Object.values(base.events).find(e=>!e.isPrivate);
  const positionTemplate=Object.values(base.betPositions)[0],cfgTemplate=base.eventConfigs[eventTemplate.id];
  const banned=(mode)=>({...stats,permanentBan:mode==='permanent',tempBanUntil:mode==='temporary'?future:'0'});
  function fixture(method,mode='permanent',token=3) {
    const d=structuredClone(base);
    d.__fixture_native_balance='1000000000000';d.__fixture_other_balances={'1':'10000000000','2':'10000000000','3':'10000000000'};
    for(const user of [actor,creator,other,buyer]) {
      d.creatorStats[user]=banned(user===actor?mode:'none');d.creatorStats[user].reputation='1000';
      d.walletNamesByAddress[user]='fixture'+user.slice(-3);delete d.lastUserActionAt[user];
    }
    if(mode==='expired')d.creatorStats[actor].tempBanUntil='1';
    const e={...eventTemplate,id:eventId,creator,opponent:actor,status:'1',deadline:future,resolveBy:future,
      winner:'1',pendingWinner:'255',coolingEnd:future,inviteAccepted:false,isPrivate:false,isPublished:false,
      privateResultProposer:creator,creatorPrivateResultApproved:false,opponentPrivateResultApproved:false,
      creatorPublicationApproved:false,opponentPublicationApproved:false,creatorPublicationDeposit:'0',opponentPublicationDeposit:'0',
      totalPool:'200',publicPool:'200',privatePool:'0',totalPaid:'0',creatorDeposit:'0',requiredPublicDeposit:'200',
      depositsReturned:'0',depositsConfiscated:'0',platformRevenuePaid:'0',creatorRevenuePaid:'0',
      creatorFeePercent:'0',feesSettled:true,payWinnersEnabled:false,refundPublicPool:false,refundMode:'0',betCount:'2',participantCount:'2'};
    const privateMethods=['acceptInvitation','rejectInvitation','requestPublication','proposePrivateResult','confirmPrivateResult','disputePrivateResult'];
    if(privateMethods.includes(method)) {
      Object.assign(e,{isPrivate:true,inviteAccepted:true,privatePool:'200',publicPool:'0'});
      if(['acceptInvitation','rejectInvitation'].includes(method))Object.assign(e,{status:'2',inviteAccepted:false,privatePool:'100',totalPool:'100',betCount:'1'});
      if(['proposePrivateResult','confirmPrivateResult','disputePrivateResult'].includes(method))e.deadline='1';
      if(['confirmPrivateResult','disputePrivateResult'].includes(method))Object.assign(e,{pendingWinner:'1',creatorPrivateResultApproved:true});
    }
    if(method==='resolveEvent')Object.assign(e,{creator:actor,deadline:'1'});
    if(method==='cancelEvent')Object.assign(e,{creator:actor,totalPool:'0',publicPool:'0',betCount:'0',creatorDeposit:'101'});
    if(method==='triggerTimeout')Object.assign(e,{deadline:'1',resolveBy:'1'});
    if(['claimWinnings','claimPosition','continueAutoSettlement','cleanupListing'].includes(method))Object.assign(e,{status:'6',refundMode:'3'});
    if(['openDispute','finalizeEvent','syncEvent'].includes(method))Object.assign(e,{status:'3',coolingEnd:method==='openDispute'?future:'1',deadline:'1'});
    d.events[eventId]=e;d.eventConfigs[eventId]={...cfgTemplate,minBet:'1',secondaryListingFee:'3',platformPercent:'2',secondarySalePercent:'2'};
    d.eventToken[eventId]=String(token);d.publicOutcomePools[eventId]={'1':'100','2':'100'};d.privateOutcomePools[eventId]={'1':'100','2':'100'};
    d.eventBetIds[eventId]=[];d.eventUserBetIds[eventId]={};d.ownedPositionCount[eventId]={};
    d.autoSettlementStates[eventId]={completed:method==='claimWinnings'||method==='claimPosition',nextBetIndex:'0',paidPositions:'0',totalAutoPaid:'0',updatedAt:'0'};
    const owners=e.isPrivate?[creator,actor]:[actor,other];
    for(const [i,id] of [betId,secondId].entries()) {
      if(i>=Number(e.betCount))break;
      d.betPositions[id]={...positionTemplate,betId:id,eventId,owner:owners[i],outcome:String(i+1),amount:'100',poolKind:e.isPrivate?'1':'2',claimed:false,listed:false,askPrice:'0'};
      d.eventBetIds[eventId].push(id);d.eventUserBetIds[eventId][owners[i]]=[id];d.ownedPositionCount[eventId][owners[i]]='1';
    }
    for(const user of [creator,actor])d.activeEventCount[user]='1';
    if(['editListing','cancelListing','buyBet','cleanupListing'].includes(method)) {
      d.listingExists[betId]=true;d.listings[betId]={betId,eventId,seller:actor,price:'100',active:true,createdAt:'1'};
      d.betPositions[betId].listed=true;d.betPositions[betId].askPrice='100';
      const index=d.activeListingCount;d.activeListingByIndex[index]=betId;d.activeListingIndex[betId]=index;
      d.activeListingCount=(BigInt(index)+1n).toString();
    }
    return d;
  }
  function input(method,token=3) {
    if(method.startsWith('createEvent'))return {title:'Offline ban policy',outcome1:'Yes',outcome2:'No',category:'other',sources:'official fixture',conditions:'',deadline:future,
      ...(method==='createEventWithBettingDeadline'?{bettingDeadline:future}:{}),wantsFee:false,isPrivate:false,opponent:other,creatorOutcome:'1',betToken:String(token)};
    if(['claimPosition','cleanupListing'].includes(method))return {betId};
    return {eventId,...(['resolveEvent','proposePrivateResult','confirmPrivateResult'].includes(method)?{winner:'1'}:{}),
      ...(method==='openDispute'?{comment:'Existing position dispute'}:{}),...(method==='placeBet'?{outcomeIndex:'1'}:{}),
      ...(['listBetForSale','editListing','cancelListing','buyBet'].includes(method)?{betId}:{}),
      ...(method==='listBetForSale'?{price:'100'}:{}),...(method==='editListing'?{newPrice:'101'}:{})};
  }
  let sequence=0;
  function trial(method,data,{source=upgraded,sender=actor,incoming={},params=input(method),label=method,external=false}={}) {
    const name=`ban-${++sequence}-${label}`,account=path.join(work,name+'.boc');
    run(probe,['fixture',source,abi,write(name+'-fixture.json',data),account]);
    const before=inspect(account,name+'-before.json').data;
    let result;
    try {result=execute(account,method,external?params:{...params,__fixture_sender:sender,__fixture_other_balances:incoming},external,name);}
    catch(error) {
      // onlyOwner rejects before acceptance. Do not mask unrelated CLI errors.
      let envelope;try{envelope=JSON.parse(error.stdout);}catch{throw error;}
      if(method!=='clearMarketBan'||external||error.status!==1||envelope.Error?.exit_code!==100
        ||!envelope.Error.message?.startsWith('Contract did not accept message'))throw error;
      result={ok:false,result:{description:{exit_code:100,accepted:false},messages:[]}};
    }
    const after=inspect(account,name+'-after.json').data;
    rows.push({method,label,sender,ok:result.ok,exit_code:result.result.description.exit_code,rejected:rejected(result.result),payments:payments(result.result)});
    return {...result,before,after,account,name};
  }
  function success(t) {assert.ok(t.ok,`${t.name}: ${JSON.stringify(t.result.description)}`);assert.equal(rejected(t.result),false,t.name);}
  // Demonstrate the deployed bug with valid inputs and the same synthetic user.
  // SKIP_OLD_BASELINE=1: в живом коде эта ошибка уже исправлена (10.11.2026), старый код её не воспроизводит.
  for(const [method,kind] of Object.entries(MARKET_BAN_POLICY))if(kind==='exit'&&!process.env.SKIP_OLD_BASELINE) {
    const t=trial(method,fixture(method),{source:old,label:'baseline-'+method});
    assert.equal(t.ok,false,t.name);assert.equal(t.result.description.exit_code,101,t.name);
    assert.deepEqual(business(t.after),business(t.before));assert.deepEqual(payments(t.result),[]);
  }
  // Every exit and permissionless maintenance path executes with both ban types.
  for(const mode of ['permanent','temporary'])for(const [method,kind] of Object.entries(MARKET_BAN_POLICY))if(kind!=='restricted') {
    const t=trial(method,fixture(method,mode),{label:mode+'-'+method});success(t);
    assert.equal(t.after.creatorStats[actor].permanentBan,t.before.creatorStats[actor].permanentBan);
    assert.equal(t.after.creatorStats[actor].tempBanUntil,t.before.creatorStats[actor].tempBanUntil);
    if(method==='rejectInvitation'||method==='triggerTimeout'||method==='cancelEvent')assert.equal(t.after.events[eventId].status,'6');
    if(method==='resolveEvent')assert.equal(t.after.events[eventId].status,'3');
    if(method==='proposePrivateResult')assert.equal(t.after.events[eventId].pendingWinner,'1');
    if(method==='confirmPrivateResult'||method==='finalizeEvent'||method==='syncEvent')assert.equal(t.after.events[eventId].status,'5');
    if(method==='disputePrivateResult'||method==='openDispute')assert.equal(t.after.events[eventId].status,'4');
    if(method==='cancelListing'||method==='cleanupListing')assert.equal(t.after.listings[betId].active,false);
    if(method==='claimPosition'||method==='claimWinnings') {
      assert.equal(t.after.betPositions[betId].claimed,true);assert.equal(t.after.events[eventId].totalPaid,'100');
      assert.deepEqual(payments(t.result),[{to:actor,cc:{'3':'100'}}]);
    }
    if(method==='continueAutoSettlement')assert.equal(t.after.autoSettlementStates[eventId].completed,true);
  }
  // No new participation. All incoming supported currencies must return intact.
  for(const mode of ['permanent','temporary'])for(const [method,kind] of Object.entries(MARKET_BAN_POLICY))if(kind==='restricted') {
    const incoming=method==='editListing'?{}:{'1':'123','2':'456','3':'789'};
    const d=fixture(method,mode);
    // For buying, ban the buyer, with a separate, unbanned existing seller.
    if(method==='buyBet'){d.listings[betId].seller=other;d.betPositions[betId].owner=other;}
    const t=trial(method,d,{incoming,label:mode+'-restricted-'+method});
    if(method==='editListing'){assert.equal(t.ok,false);assert.equal(t.result.description.exit_code,101);}
    else {
      assert.ok(t.ok);assert.equal(rejected(t.result),true,t.name);
      const returned={};for(const m of payments(t.result)){assert.equal(m.to,actor);for(const [id,n] of Object.entries(m.cc))returned[id]=(BigInt(returned[id]||0)+BigInt(n)).toString();}
      assert.deepEqual(returned,incoming,t.name);
    }
    assert.deepEqual(business(t.after),business(t.before));
  }
  // Expired/no ban positive controls ensure forbidden tests do not pass merely
  // because their roles, deadlines, registration or amounts were invalid.
  for(const mode of ['none','expired'])for(const [method,kind] of Object.entries(MARKET_BAN_POLICY))if(kind==='restricted') {
    const d=fixture(method,mode);let sender=actor;
    if(method==='buyBet'){d.creatorStats[buyer]=banned(mode);sender=buyer;}
    const t=trial(method,d,{sender,incoming:method==='editListing'?{}:{'3':'1000000000'},label:mode+'-control-'+method});success(t);
    if(method==='buyBet')assert.equal(t.after.betPositions[betId].owner,buyer);
    if(method==='editListing')assert.equal(t.after.listings[betId].price,'101');
  }
  // Old offers can fill at their original price, but only an unbanned buyer.
  for(const token of [1,2,3]) {
    const d=fixture('buyBet','permanent',token);
    const t=trial('buyBet',d,{sender:buyer,incoming:{[token]:'100'},label:'banned-seller-'+token});success(t);
    assert.equal(t.after.betPositions[betId].owner,buyer);assert.equal(t.after.listings[betId].active,false);
    assert.ok(payments(t.result).some(m=>m.to===actor&&m.cc[token]==='98'));
  }
  // Claims retain ownership and exactly-once protection for every currency.
  for(const token of [1,2,3])for(const method of ['claimPosition','claimWinnings']) {
    const d=fixture(method,'permanent',token),t=trial(method,d,{label:'claim-'+token+'-'+method});success(t);
    assert.deepEqual(payments(t.result),[{to:actor,cc:{[token]:'100'}}]);
    const foreign=trial(method,d,{sender:other,label:'foreign-'+token+'-'+method});
    if(method==='claimPosition'){success(foreign);assert.deepEqual(payments(foreign.result),[]);assert.equal(foreign.after.betPositions[betId].claimed,false);}
    else {success(foreign);assert.deepEqual(payments(foreign.result),[{to:other,cc:{[token]:'100'}}]);assert.equal(foreign.after.betPositions[betId].claimed,false);}
    // Old timestamps are synthetic only, so repeat is allowed after cooldown.
    const repeat=structuredClone(t.after);delete repeat.lastUserActionAt[actor];
    const repeated=trial(method,repeat,{label:'repeat-'+token+'-'+method});success(repeated);
    assert.deepEqual(payments(repeated.result),[]);assert.equal(repeated.after.events[eventId].totalPaid,'100');
  }
  // Actual winnings (public/private) and a losing position, not only refunds.
  for(const token of [1,2,3])for(const method of ['claimPosition','claimWinnings'])for(const kind of ['public-win','private-win','loss']) {
    const d=fixture(method,'permanent',token),e=d.events[eventId];
    Object.assign(e,{status:'5',winner:kind==='loss'?'2':'1',payWinnersEnabled:true});
    if(kind==='private-win') {
      Object.assign(e,{isPrivate:true,inviteAccepted:true,privatePool:'200',publicPool:'0'});
      d.betPositions[betId].poolKind='1';d.betPositions[secondId].poolKind='1';
    }
    const expected=kind==='loss'?[]:[{to:actor,cc:{[token]:'196'}}];
    const t=trial(method,d,{label:kind+'-'+token+'-'+method});success(t);
    assert.deepEqual(payments(t.result),expected);assert.equal(t.after.betPositions[betId].claimed,true);
    assert.equal(t.after.events[eventId].totalPaid,kind==='loss'?'0':'196');
    const repeat=structuredClone(t.after);delete repeat.lastUserActionAt[actor];
    const repeated=trial(method,repeat,{label:'repeat-'+kind+'-'+token+'-'+method});success(repeated);
    assert.deepEqual(payments(repeated.result),[]);assert.equal(repeated.after.events[eventId].totalPaid,t.after.events[eventId].totalPaid);
  }
  // Ban exemptions do not grant somebody else's administrative/participant role.
  for(const [method,code] of [['rejectInvitation',172],['resolveEvent',211],['proposePrivateResult',223],['confirmPrivateResult',233],
    ['disputePrivateResult',242],['openDispute',263],['cancelEvent',281],['cancelListing',343]]) {
    const d=fixture(method);d.creatorStats[buyer]=banned('permanent');
    const t=trial(method,d,{sender:buyer,label:'wrong-role-'+method});assert.equal(t.ok,false);assert.equal(t.result.description.exit_code,code,t.name);
    assert.deepEqual(business(t.after),business(t.before));assert.deepEqual(payments(t.result),[]);
  }
  // Shared rate limiting still applies to exits, even for banned users.
  for(const [method,kind] of Object.entries(MARKET_BAN_POLICY))if(kind==='exit') {
    const d=fixture(method);d.lastUserActionAt[actor]=future;
    const t=trial(method,d,{label:'cooldown-'+method});assert.equal(t.ok,false);assert.equal(t.result.description.exit_code,102,t.name);
    assert.deepEqual(business(t.after),business(t.before));assert.deepEqual(payments(t.result),[]);
  }
  // State, deadline and counterparty agreement remain mandatory after exemption.
  const invalid=[
    ['rejectInvitation',173,d=>d.events[eventId].inviteAccepted=true],
    ['resolveEvent',214,d=>d.events[eventId].deadline=future],
    ['proposePrivateResult',222,d=>d.events[eventId].inviteAccepted=false],
    ['confirmPrivateResult',234,d=>d.events[eventId].privateResultProposer=actor],
    ['disputePrivateResult',245,d=>d.events[eventId].privateResultProposer=actor],
    ['openDispute',262,d=>d.events[eventId].status='1'],
    ['triggerTimeout',273,d=>d.events[eventId].resolveBy=future],
    ['cancelEvent',284,d=>d.events[eventId].totalPool='100'],
    ['claimPosition',304,d=>d.events[eventId].status='1'],
    ['claimWinnings',301,d=>d.events[eventId].status='1'],
    ['cancelListing',341,d=>d.listings[betId].active=false],
  ];
  for(const [method,code,corrupt] of invalid) {
    const d=fixture(method);corrupt(d);
    const t=trial(method,d,{label:'invalid-state-'+method});assert.equal(t.ok,false);assert.equal(t.result.description.exit_code,code,t.name);
    assert.deepEqual(business(t.after),business(t.before));assert.deepEqual(payments(t.result),[]);
  }
  // Removing the actual saved ban re-enables a valid new action; the user
  // cannot remove it themselves. This uses only the synthetic fixture owner.
  const d=fixture('placeBet'),cleared=trial('clearMarketBan',d,{external:true,params:{user:actor},label:'owner-clear'});success(cleared);
  assert.equal(cleared.after.creatorStats[actor].permanentBan,false);assert.equal(cleared.after.creatorStats[actor].tempBanUntil,'0');
  const resumed=trial('placeBet',cleared.after,{incoming:{'3':'100'},label:'after-clear'});success(resumed);
  assert.equal(resumed.after.events[eventId].totalPool,'300');
  const forbidden=trial('clearMarketBan',d,{params:{user:actor},label:'user-cannot-clear'});
  assert.equal(forbidden.ok,false);assert.equal(forbidden.result.description.exit_code,100);
  assert.deepEqual(business(forbidden.after),business(forbidden.before));
  console.log(`PASS: ${rows.length} full-account ban policy checks (baseline, exits, new risks, roles, currencies, repeat, cooldown)`);
  return rows;
}
