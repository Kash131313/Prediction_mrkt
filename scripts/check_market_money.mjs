// Offline differential monetary checks. No endpoints, keys or transactions are used.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {checkPaymentTraces} from './market-payment-trace-checks.mjs';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source=fs.readFileSync(path.join(root,'contracts/PredictionMarketV5.sol'),'utf8');
const matrix=JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/market-money-scenarios.json'),'utf8'));
// Exercise the default-size automatic batch and one shared signal.
matrix.cases.push({name:'eight_position_auto_batch',private:false,published:false,status:5,
  refund_mode:0,winner:1,pay_winners:true,refund_public:false,platform_percent:0,
  creator_percent:0,deposit:'0',publication_half:'0',reward:'0',private_pool:'0',
  public_pool:'8',total_pool:'8',positions:Array.from({length:8},()=>({amount:'1',
    outcome:1,pool_kind:2,owner:matrix.addresses.other})),expected_payouts:Array(8).fill('1'),
  expected_platform:'0',expected_creator_revenue:'0',expected_returned:'0',expected_paid:'8',
  expected_dust:'0',expected_credits:{[matrix.addresses.other]:'8'},batch:8});
function extract(kind,name) {
  const start=source.indexOf(`    ${kind} ${name}${kind==='function'?'(':' {'}`);
  assert.ok(start>=0,`Missing ${kind} ${name}`);
  const brace=source.indexOf('{',start);let depth=1,end=brace+1;
  while(depth&&end<source.length) {if(source[end]==='{')depth++;if(source[end]==='}')depth--;end++;}
  assert.equal(depth,0);
  const body=source.slice(start,end);
  // Call the original purchase body inside the fixture constructor; only visibility changes.
  return name==='buyBet'?body.replace(' external {',' private {'):body;
}
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'astra-market-money-'));
try {
  const harness=`pragma ever-solidity >= 0.64.0;
pragma AbiHeader expire;
pragma AbiHeader pubkey;
contract MarketMoneyRegression {
    uint16 constant HARD_MAX_SETTLEMENT_BATCH_SIZE = 8;
${['PaymentTrace','MarketEvent','EventConfigSnapshot','BetPosition','Listing','AutoSettlementState'].map(n=>extract('struct',n)).join('\n')}
    uint8 constant PAYMENT_WIN = 1;
    uint8 constant PAYMENT_STAKE_REFUND = 2;
    uint8 constant PAYMENT_PUBLIC_REFUND = 3;
    uint8 constant PAYMENT_CREATOR_FEE = 4;
    uint8 constant PAYMENT_CREATOR_DEPOSIT = 5;
    uint8 constant PAYMENT_PUBLICATION_DEPOSIT = 6;
    uint8 constant PAYMENT_SALE = 7;
    uint8 constant PAYMENT_SALE_FEE = 8;
    uint8 constant PAYMENT_PURCHASE_CHANGE = 9;
    uint8 constant PAYMENT_PLATFORM_FEE = 10;
    uint8 constant PAYMENT_CONFISCATED_DEPOSIT = 11;
    uint8 constant PAYMENT_CREATION_FEE = 12;
    uint8 constant PAYMENT_LISTING_FEE = 13;

    uint8 constant STATUS_OPEN=1;
    bool MARKET_PAUSED=false;
    bool SECONDARY_ENABLED=true;
    uint8 constant STATUS_RESOLVED=5;
    uint8 constant STATUS_CANCELLED=6;
    uint8 constant REFUND_CREATOR_TIMEOUT=1;
    uint8 constant REFUND_NONE=0;
    uint32 tokenId;
    uint128 timeoutReward;
    uint128 incoming;
    mapping(address=>string) walletNamesByAddress;
    mapping(uint64=>mapping(address=>uint64)) ownedPositionCount;
    mapping(uint64=>mapping(address=>uint64[])) eventUserBetIds;
    mapping(address=>uint64[]) userBetIds;
    address revenueAddress;
    mapping(uint64=>MarketEvent) events;
    mapping(uint64=>EventConfigSnapshot) eventConfigs;
    mapping(uint64=>mapping(uint8=>uint128)) privateOutcomePools;
    mapping(uint64=>mapping(uint8=>uint128)) publicOutcomePools;
    mapping(uint64=>BetPosition) betPositions;
    mapping(uint64=>uint64[]) eventBetIds;
    mapping(uint64=>AutoSettlementState) autoSettlementStates;
    mapping(uint64=>bool) listingExists;
    mapping(uint64=>Listing) listings;
    uint64 activeListingCount;
    mapping(uint64=>uint64) activeListingIndex;
    mapping(uint64=>uint64) activeListingByIndex;
    mapping(address=>uint128) credits;
    uint128 sentTotal;
    event ListingBought(uint64 betId,uint64 eventId,address seller,address buyer,uint128 price);
    event PublicationDepositsResolved(uint64 eventId,uint8 fault,uint128 returnedAmount,uint128 confiscatedAmount);
    event TestTransfer(address recipient,uint128 amount);
    event MarketPaymentsV1(uint64 eventId,uint32 tokenId,PaymentTrace[] payments);
    event AutoSettlementProgress(uint64 eventId,uint64 nextBetIndex,uint64 totalBetCount,uint64 paidPositions,uint128 totalAutoPaid,bool completed);
    constructor(uint32 currency,MarketEvent e,EventConfigSnapshot cfg,BetPosition[] positions,
        uint128 reward,uint16 batch,uint8 depositCase,uint128[] payouts,uint128 expectedPlatform,uint128 expectedCreator,
        uint128 expectedReturned,uint128 expectedPaid,uint128 expectedDust,
        address[] recipients,uint128[] expectedCredits,address platform,bool testSale,address seller) public {
        tvm.accept();
        tokenId=currency;timeoutReward=reward;revenueAddress=platform;
        events[73]=e;eventConfigs[73]=cfg;
        if(depositCase>0) {
            if(depositCase==1) _returnCreatorDeposit(73);
            else if(depositCase==2) _confiscateCreatorDeposit(73);
            else _resolvePublicationDeposits(73,depositCase-3);
            require(events[73].depositsReturned==expectedReturned,930);
            require(events[73].depositsConfiscated==expectedPlatform,931);
            for(uint32 i=0;i<recipients.length;i++) require(credits[recipients[i]]==expectedCredits[i],932);
            uint128 before=sentTotal;
            if(depositCase==1) _returnCreatorDeposit(73);
            else if(depositCase==2) _confiscateCreatorDeposit(73);
            else _resolvePublicationDeposits(73,depositCase-3);
            require(sentTotal==before,933);
            return;
        }
        for(BetPosition bp:positions) {
            betPositions[bp.betId]=bp;eventBetIds[73].push(bp.betId);
            ownedPositionCount[73][bp.owner]+=1;
            if(bp.poolKind==1) privateOutcomePools[73][bp.outcome]+=bp.amount;
            else publicOutcomePools[73][bp.outcome]+=bp.amount;
        }
        if(testSale) {
            incoming=102;
            walletNamesByAddress[msg.sender]="buyer";
            events[73].status=STATUS_OPEN;
            events[73].deadline=uint32(block.timestamp)+3600;
            eventConfigs[73].secondarySalePercent=3;
            betPositions[1].owner=seller;
            betPositions[1].listed=true;
            betPositions[1].askPrice=99;
            listings[1]=Listing(1,73,seller,99,true,uint32(block.timestamp));
            listingExists[1]=true;activeListingCount=1;
            activeListingIndex[1]=0;activeListingByIndex[0]=1;
            ownedPositionCount[73][positions[0].owner]-=1;
            ownedPositionCount[73][seller]+=1;
            buyBet(73,1);
            require(betPositions[1].owner==msg.sender && msg.sender==positions[0].owner,916);
            require(!betPositions[1].listed && !listings[1].active && activeListingCount==0,917);
            require(credits[seller]==97 && credits[revenueAddress]==2 && credits[msg.sender]==3,918);
            require(ownedPositionCount[73][seller]==1 && ownedPositionCount[73][msg.sender]==1,919);
            require(events[73].totalPool==e.totalPool && betPositions[1].amount==positions[0].amount,920);
            // The sale must not duplicate fees or money during the later settlement.
            credits[seller]=0;credits[revenueAddress]=0;credits[msg.sender]=0;
            sentTotal=0;events[73].platformRevenuePaid=0;
            events[73].status=e.status;
        }
        for(uint32 i=0;i<positions.length;i++) {
            (uint128 amount,bool finalizable)=_calculatePositionPayout(73,positions[i],e);
            require(amount==payouts[i],901);
            require(finalizable==(e.status==5||e.status==6),902);
        }
        if(e.status==5) _settlePublicFees(73);
        if(e.status==5||e.status==6) _returnEventDeposits(73);
        uint32 rounds=uint32((positions.length+batch-1)/batch);
        for(uint32 i=0;i<rounds;i++) {_runAutoSettlement(73,batch);}
        require(events[73].platformRevenuePaid==expectedPlatform,903);
        require(events[73].creatorRevenuePaid==expectedCreator,904);
        require(events[73].depositsReturned==expectedReturned,905);
        require(events[73].totalPaid==expectedPaid,906);
        require(uint256(expectedPaid)+expectedPlatform+expectedCreator+expectedDust==uint256(e.totalPool)+reward,907);
        for(uint32 i=0;i<recipients.length;i++) require(credits[recipients[i]]==expectedCredits[i],908);
        if(e.status==5||e.status==6) {
            require(autoSettlementStates[73].completed,909);
            for(BetPosition bp:positions) require(betPositions[bp.betId].claimed,910);
            uint128 before=sentTotal;
            if(e.status==5) _settlePublicFees(73);
            _returnEventDeposits(73);
            _runAutoSettlement(73,batch);
            for(BetPosition bp:positions) require(_claimOnePosition(73,bp.betId,bp.owner)==0,911);
            require(sentTotal==before,912);
        } else {
            require(sentTotal==0,913);
            for(BetPosition bp:positions) require(!betPositions[bp.betId].claimed,914);
        }
    }
    function getTokens() private pure {} // Native replenishment is outside the monetary ledger.
    function _consumeUserCooldown(address) private pure returns(bool) {return true;}
    function _syncEvent(uint64) private pure {}
    function _hasStrayCurrency(uint32) private pure returns(bool) {return false;}
    function _incomingCurrency(uint32) private view returns(uint128) {return incoming;}
    function _rejectIncoming(uint16 reason) private pure {require(false,reason);}
    function _refundIncomingFunds() private pure {require(false,921);}
    function _eventTokenOf(uint64) private view returns(uint32) {return tokenId;}
    function _creatorTimeoutRewardOf(uint64) private view returns(uint128) {return timeoutReward;}
    // Replace delivery only: verify currency and collect actual transfer amounts by recipient.
    function _sendCurrency(address dest,uint32 currency,uint128 amount) private {
        require(currency==tokenId,915);credits[dest]+=amount;sentTotal+=amount;
        if(amount>0) emit TestTransfer(dest,amount);
    }
${['_emitMarketPayment','_returnCreatorDeposit','_confiscateCreatorDeposit','_resolvePublicationDeposits','_positionPaymentTrace','buyBet','_calculatePositionPayout','_claimOnePosition','_runAutoSettlement','_settlePublicFees','_returnEventDeposits','_sendPlatformRevenue','_removeActiveListing'].map(n=>extract('function',n)).join('\n')}
}
`;
  fs.writeFileSync(path.join(scratch,'MarketMoneyRegression.sol'),harness);
  execFileSync(path.join(root,'tools/sold'),['--tvm-version','gosh','MarketMoneyRegression.sol'],{cwd:scratch,stdio:'pipe'});
  const abi=JSON.parse(fs.readFileSync(path.join(scratch,'MarketMoneyRegression.abi.json'),'utf8'));
  const fields=name=>abi.functions.find(f=>f.name==='constructor').inputs.find(p=>p.name===name).components;
  const blank=name=>Object.fromEntries(fields(name).map(p=>[p.name,p.type==='bool'?false:p.type==='string'?'':p.type==='address'?'0:'+'0'.repeat(64):'0']));
  let count=0;
  for(const c of matrix.cases) for(const currency of matrix.currencies) {
    const e={...blank('e'),id:'73',creator:matrix.addresses.creator,opponent:matrix.addresses.opponent,
      status:String(c.status),winner:String(c.winner),isPrivate:c.private,isPublished:c.published,payWinnersEnabled:c.pay_winners,
      refundMode:String(c.refund_mode),refundPublicPool:c.refund_public,creatorFeePercent:String(c.creator_percent),
      privatePool:c.private_pool,publicPool:c.public_pool,totalPool:c.total_pool,creatorDeposit:c.deposit,
      creatorPublicationDeposit:c.publication_half,opponentPublicationDeposit:c.publication_half};
    const cfg={...blank('cfg'),platformPercent:String(c.platform_percent)};
    const positions=c.positions.map((p,i)=>({...blank('positions'),betId:String(i+1),eventId:'73',owner:p.owner,
      outcome:String(p.outcome),poolKind:String(p.pool_kind),amount:p.amount}));
    const params={currency:String(currency),e,cfg,positions,reward:c.reward,batch:String(c.batch||2),depositCase:0,payouts:c.expected_payouts,
      expectedPlatform:c.expected_platform,expectedCreator:c.expected_creator_revenue,expectedReturned:c.expected_returned,
      expectedPaid:c.expected_paid,expectedDust:c.expected_dust,recipients:Object.keys(c.expected_credits),
      expectedCredits:Object.values(c.expected_credits),platform:matrix.addresses.platform,
      testSale:c.name==='public_separate_rounding',seller:matrix.addresses.seller};
    const output=execFileSync(process.env.ASTRA_TVM_CLI||path.join(os.homedir(),'.local/bin/tvm-cli-3'),
      ['--url','http://127.0.0.1:9','--json','debug','deploy','--init_balance',path.join(scratch,'MarketMoneyRegression.tvc'),
      JSON.stringify(params),'--abi',path.join(scratch,'MarketMoneyRegression.abi.json')],{cwd:scratch,encoding:'utf8',timeout:30000});
    assert.equal(JSON.parse(output).description?.exit_code,0,`${c.name}/${currency}: ${output}`);
    const traces=checkPaymentTraces(JSON.parse(output),currency);
    if(c.batch===8) {
      const signals=JSON.parse(output).messages.filter(m=>m.BodyCall?.MarketPaymentsV1);
      assert.equal(signals.length,1);assert.equal(signals[0].BodyCall.MarketPaymentsV1.payments.length,8);
    }
    const total=kinds=>traces.filter(t=>kinds.includes(Number(t.kind))).reduce((sum,t)=>sum+BigInt(t.amount),0n);
    assert.equal(total([1,2,3]),BigInt(c.expected_paid));
    assert.equal(total([4]),BigInt(c.expected_creator_revenue));
    assert.equal(total([5,6]),BigInt(c.expected_returned));
    assert.equal(total([10]),BigInt(c.expected_platform));
    for(const t of traces.filter(t=>Number(t.kind)<=3)) {
      const bp=positions[Number(t.betId)-1];
      assert.equal(t.recipient,bp.owner);
      assert.equal(Number(t.kind),c.status===6?2:c.refund_public&&Number(bp.poolKind)!==1?3:1);
      assert.equal(Number(t.refundMode),c.status===6?c.refund_mode:0);
    }
    console.log(`PASS: ${c.name}, currency ${currency}, paid ${c.expected_paid}, retained ${c.expected_dust}`);count++;
  }
  for(const currency of matrix.currencies) for(let depositCase=1;depositCase<=6;depositCase++) {
    const creator=matrix.addresses.creator,opponent=matrix.addresses.opponent,platform=matrix.addresses.platform;
    const fault=depositCase-3;
    const creatorReturn=depositCase===1?99:depositCase>=3&&!(fault&1)?3:0;
    const opponentReturn=depositCase>=3&&!(fault&2)?7:0;
    const confiscated=depositCase===2?99:depositCase>=3?10-creatorReturn-opponentReturn:0;
    const params={currency:String(currency),e:{...blank('e'),id:'73',creator,opponent,
        creatorDeposit:'99',creatorPublicationDeposit:'3',opponentPublicationDeposit:'7'},
      cfg:blank('cfg'),positions:[],reward:'0',batch:'2',depositCase,payouts:[],expectedPlatform:String(confiscated),
      expectedCreator:'0',expectedReturned:String(creatorReturn+opponentReturn),expectedPaid:'0',expectedDust:'0',
      recipients:[creator,opponent,platform],expectedCredits:[creatorReturn,opponentReturn,confiscated].map(String),
      platform,testSale:false,seller:matrix.addresses.seller};
    const output=JSON.parse(execFileSync(process.env.ASTRA_TVM_CLI||path.join(os.homedir(),'.local/bin/tvm-cli-3'),
      ['--url','http://127.0.0.1:9','--json','debug','deploy','--init_balance',path.join(scratch,'MarketMoneyRegression.tvc'),
       JSON.stringify(params),'--abi',path.join(scratch,'MarketMoneyRegression.abi.json')],{cwd:scratch,encoding:'utf8',timeout:30000}));
    assert.equal(output.description?.exit_code,0,JSON.stringify(output));
    const traces=checkPaymentTraces(output,currency);
    for(const trace of traces) assert.equal(Number(trace.kind),trace.recipient===platform?11:depositCase===1?5:6);
    console.log(`PASS: deposit path ${depositCase}, currency ${currency}`);count++;
  }
  console.log(`PASS: ${count} offline TVM monetary cases (real PM5 functions; delivery replaced by ledger)`);
} catch(error) {
  if(error.stderr) console.error(error.stderr.toString());
  throw error;
} finally {fs.rmSync(scratch,{recursive:true,force:true});}
