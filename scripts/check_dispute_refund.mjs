// Offline execution of the real dispute-expiry path. Delivery uses an in-memory ledger.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {checkPaymentTraces} from './market-payment-trace-checks.mjs';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source=fs.readFileSync(path.join(root,'contracts/PredictionMarketV5.sol'),'utf8');
function extract(kind,name) {
  const start=source.indexOf(`    ${kind} ${name}${kind==='function'?'(':' {'}`);
  assert.ok(start>=0,`Missing ${kind} ${name}`);
  const brace=source.indexOf('{',start);let depth=1,end=brace+1;
  while(depth&&end<source.length) {if(source[end]==='{')depth++;if(source[end]==='}')depth--;end++;}
  assert.equal(depth,0);
  const body=source.slice(start,end);
  return name==='continueAutoSettlement'?body.replace(' external {',' private {'):body;
}
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'astra-dispute-refund-'));
try {
  const harness=`pragma ever-solidity >= 0.64.0;
pragma AbiHeader expire;
pragma AbiHeader pubkey;
contract DisputeRefundRegression {
    uint16 constant HARD_MAX_SETTLEMENT_BATCH_SIZE = 8;
${['PaymentTrace','MarketEvent','EventConfigSnapshot','BetPosition','Listing','AutoSettlementState','Dispute','CreatorStats'].map(n=>extract('struct',n)).join('\n')}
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
    uint8 constant STATUS_WAIT_OPPONENT=2;
    uint8 constant STATUS_COOLING=3;
    uint8 constant STATUS_DISPUTED=4;
    uint8 constant STATUS_RESOLVED=5;
    uint8 constant STATUS_CANCELLED=6;
    uint8 constant STATUS_FROZEN=7;
    uint8 constant REFUND_CREATOR_TIMEOUT=1;
    uint8 constant REFUND_ADMIN_TIMEOUT=2;
    uint32 tokenId;
    mapping(uint64=>MarketEvent) events;
    mapping(uint64=>EventConfigSnapshot) eventConfigs;
    mapping(uint64=>mapping(uint8=>uint128)) privateOutcomePools;
    mapping(uint64=>mapping(uint8=>uint128)) publicOutcomePools;
    mapping(uint64=>BetPosition) betPositions;
    mapping(uint64=>uint64[]) eventBetIds;
    mapping(uint64=>AutoSettlementState) autoSettlementStates;
    mapping(uint64=>Dispute) disputes;
    mapping(address=>CreatorStats) creatorStats;
    mapping(address=>uint64) activeEventCount;
    mapping(uint64=>bool) listingExists;
    mapping(uint64=>Listing) listings;
    mapping(address=>uint128) credits;
    uint128 sentTotal;
    event EventCancelled(uint64 eventId,uint8 refundMode);
    event EventResolved(uint64 eventId,uint8 winner,bool payWinners);
    event TestTransfer(address recipient,uint128 amount);
    event MarketPaymentsV1(uint64 eventId,uint32 tokenId,PaymentTrace[] payments);
    event AutoSettlementProgress(uint64 eventId,uint64 nextBetIndex,uint64 totalBetCount,uint64 paidPositions,uint128 totalAutoPaid,bool completed);
    constructor(uint32 currency,uint8 initialStatus,uint8 boundary,bool privateEvent,uint8 queueCase,
        address creator,address opponent,address participant) public {
        tvm.accept();tokenId=currency;
        events[73].id=73;events[73].status=initialStatus;events[73].isPrivate=privateEvent;
        events[73].creator=creator;events[73].opponent=opponent;events[73].totalPool=60;
        events[73].creatorDeposit=99;
        if(privateEvent) {events[73].creatorPublicationDeposit=3;events[73].opponentPublicationDeposit=7;}
        // 0: before expiry, 1: exact deadline, 2: first expired second, 3: unknown.
        uint32 nowTs=uint32(block.timestamp);
        events[73].disputeExpiresAt=boundary==0?nowTs+1:boundary==1?nowTs:boundary==2?nowTs-1:0;
        disputes[73].opened=true;activeEventCount[creator]=3;
        if(queueCase!=1) {
            for(uint64 i=1;i<=3;i++) {
                betPositions[i].betId=i;betPositions[i].eventId=73;
                betPositions[i].owner=i==2?opponent:participant;
                betPositions[i].poolKind=privateEvent?1:2;betPositions[i].outcome=uint8(i%2+1);
                betPositions[i].amount=uint128(i*10);eventBetIds[73].push(i);
            }
        }
        if(queueCase==2) {autoSettlementStates[73].nextBetIndex=3;autoSettlementStates[73].completed=true;}
        continueAutoSettlement(73);
        bool applied=initialStatus==4 && boundary==2 && queueCase==0;
        if(applied) {
            require(events[73].status==6 && events[73].refundMode==2 && disputes[73].resolved,901);
            require(creatorStats[creator].eventsCancelled==1 && activeEventCount[creator]==2,902);
            require(autoSettlementStates[73].nextBetIndex==2 && !autoSettlementStates[73].completed,903);
            require(events[73].totalPaid==30 && autoSettlementStates[73].paidPositions==2,904);
            require(credits[creator]==(privateEvent?102:99) && credits[opponent]==(privateEvent?27:20) && credits[participant]==10,905);
            require(events[73].creatorDeposit==0 && events[73].creatorPublicationDeposit==0 && events[73].opponentPublicationDeposit==0,906);
            continueAutoSettlement(73);
            require(autoSettlementStates[73].nextBetIndex==3 && autoSettlementStates[73].completed,907);
            require(events[73].totalPaid==60 && credits[participant]==40,908);
            uint128 before=sentTotal;
            continueAutoSettlement(73);
            require(sentTotal==before && sentTotal==(privateEvent?169:159),909);
            require(creatorStats[creator].eventsCancelled==1 && activeEventCount[creator]==2,910);
            for(uint64 i=1;i<=3;i++) require(betPositions[i].claimed,911);
        } else {
            require(events[73].status==initialStatus && events[73].refundMode==0,912);
            require(!disputes[73].resolved && events[73].creatorDeposit==99 && sentTotal==0,913);
            require(creatorStats[creator].eventsCancelled==0 && activeEventCount[creator]==3,914);
        }
    }
    function _autoSettlementBatchSize() private pure returns(uint16) {return 2;}
    function _eventTokenOf(uint64) private view returns(uint32) {return tokenId;}
    function _creatorTimeoutRewardOf(uint64) private pure returns(uint128) {return 0;}
    function _sendCurrency(address dest,uint32 currency,uint128 amount) private {
        require(currency==tokenId,915);credits[dest]+=amount;sentTotal+=amount;
        if(amount>0) emit TestTransfer(dest,amount);
    }
    function _removeActiveListing(uint64) private pure {require(false,916);}
    function _bettingDeadlineOf(uint64) private pure returns(uint32) {return 0;}
    function _cancelExpiredInvitationWithSettlementBudget(uint64,uint16) private pure {require(false,917);}
    function _applyCreatorTimeoutWithSettlementBudget(uint64,uint16) private pure {require(false,918);}
    function _finishHonestResolution(uint64) private pure {require(false,919);}
    function _rejectIncoming(uint16 reason) private pure {require(false,reason);}
    function _refundIncomingFunds() private pure {}
    function getTokens() private pure {}
${['_positionPaymentTrace','continueAutoSettlement','_syncEvent','_syncEventWithSettlementBudget','_returnEventDeposits','_runAutoSettlement','_claimOnePosition','_calculatePositionPayout'].map(n=>extract('function',n)).join('\n')}
}
`;
  fs.writeFileSync(path.join(scratch,'DisputeRefundRegression.sol'),harness);
  execFileSync(path.join(root,'tools/sold'),['--tvm-version','gosh','DisputeRefundRegression.sol'],{cwd:scratch,stdio:'pipe'});
  const creator='0:'+'1'.repeat(64),opponent='0:'+'2'.repeat(64),participant='0:'+'3'.repeat(64);
  const cases=[
    {name:'before',initialStatus:4,boundary:0,privateEvent:false,queueCase:0},
    {name:'equality',initialStatus:4,boundary:1,privateEvent:false,queueCase:0},
    {name:'public_expired_batches',initialStatus:4,boundary:2,privateEvent:false,queueCase:0},
    {name:'private_expired_batches',initialStatus:4,boundary:2,privateEvent:true,queueCase:0},
    {name:'frozen',initialStatus:7,boundary:2,privateEvent:false,queueCase:0},
    {name:'unknown_deadline',initialStatus:4,boundary:3,privateEvent:false,queueCase:0},
    {name:'empty_queue',initialStatus:4,boundary:2,privateEvent:false,queueCase:1},
    {name:'completed_queue',initialStatus:4,boundary:2,privateEvent:false,queueCase:2},
  ];
  let count=0;
  for(const c of cases) for(const currency of [1,2,3]) {
    const {name,...input}=c;
    const output=execFileSync(process.env.ASTRA_TVM_CLI||path.join(os.homedir(),'.local/bin/tvm-cli-3'),
      ['--url','http://127.0.0.1:9','--json','debug','deploy','--init_balance',path.join(scratch,'DisputeRefundRegression.tvc'),
        JSON.stringify({currency:String(currency),...input,initialStatus:String(input.initialStatus),boundary:String(input.boundary),queueCase:String(input.queueCase),creator,opponent,participant}),
        '--abi',path.join(scratch,'DisputeRefundRegression.abi.json')],{cwd:scratch,encoding:'utf8',timeout:30000});
    assert.equal(JSON.parse(output).description?.exit_code,0,`${name}/${currency}: ${output}`);
    console.log(`PASS: dispute refund ${name}, currency ${currency}`);count++;
  }
  console.log(`PASS: ${count} offline TVM dispute-refund cases (real sync and continuation; delivery replaced by ledger)`);
} catch(error) {
  if(error.stderr) console.error(error.stderr.toString());
  throw error;
} finally {fs.rmSync(scratch,{recursive:true,force:true});}
