# Authority and payouts

This note describes the current PM5 behavior for a reviewer. The deployed market
is on Acki Nacki Mainnet. Exact addresses, code hashes and the upgrade transaction
are in [DEPLOYMENT.md](DEPLOYMENT.md).

## Who decides a result

For a public event, the event creator announces the outcome after the event
deadline. The contract stores that announcement and opens a review period. The
contract does not independently verify a BTC price, a news report or another
external source. The event's source and resolution rule must therefore be read
before staking.

During public result review, current owners of positions can dispute the
announcement. The creator cannot dispute their own public result. A position's
current owner matters because a position can be sold on the secondary market.

For a private bet, one party proposes an outcome and the other party can confirm
or dispute it. The configured reply interval starts when the proposal is made.
Since PM5 version 12, silence accepts the proposal after that interval.

## What the administrator and owner key can do

PM5 uses one owner public key for owner-authorized operations. In the application
we call this the administrator authority. It is not a community vote or a
timelocked governance system.

The owner-authorized key can:

- resolve a disputed or frozen event, choose winner payouts or choose refunds;
- freeze an event;
- change supported market configuration values, revenue settings and bans;
- configure the wallet registrar and its market code reference;
- withdraw owner-authorized platform or exchange revenue;
- upgrade PM5 code with `upgradeCode` or `upgradeCodeWithMigration`.

An upgrade keeps the PM5 address and balance. A plain `upgradeCode` requires the
same storage layout. A layout-changing update needs the migration path. A wrong
layout can make the contract unusable, so the owner key is a material trust and
operational risk.

The settlement keeper does not have this authority. `finalizeEvent`,
`continueAutoSettlement` and `syncEvent` are public functions. The keeper uses
them to move an event forward and continue work, but it cannot change the result,
change configuration or upgrade the contract.

## How payouts are calculated

Every event stores its currency, platform fee, creator fee and other relevant
configuration in its event data. The contract uses those stored values when the
event is settled. There is no single permanent percentage that applies to every
event.

For a resolved event, the contract first applies the configured platform and
creator fee rules. A winning public position receives its proportional share of
the net winning pool. A winning private position follows the private-bet rules.
All arithmetic uses integer token units and rounds down to the smallest unit.

The exact amount for one position can be read from the claim calculation before
the wallet signs a claim. A result announcement alone does not prove that a
recipient received money. Reviewers should distinguish these stages:

1. the creator announced an outcome;
2. the review period ended or an administrator resolved the event;
3. the contract recorded a payout or refund for a position;
4. the recipient wallet received the transfer in a confirmed transaction.

## Refunds and missed deadlines

If an event is cancelled, the current owner can receive the refundable stake.
If a public creator misses the result deadline, the creator's stake is returned
and the creator deposit is shared among other current position owners in
proportion to their eligible stakes. If every position belongs to the creator,
the creator deposit returns to the creator. Private-bet timeout rules are
separate.

When a position was sold, the buyer is the current owner and is the person who
can claim the position's payout or refund. The previous seller does not claim it.

## Interrupted settlement and duplicate protection

Large events settle in batches. PM5 stores settlement progress and marks each
position after it is paid. `continueAutoSettlement` processes the next batch.
The keeper can call it repeatedly, and a user can use the claim path for an
eligible position.

Before paying, PM5 checks the position owner, event status, amount and claimed
flag. Once a position is marked claimed, a second claim returns zero and does
not create a second payout. A failed or uncertain message must be reconciled by
its original message and transaction identity before anyone submits another
message. An HTTP timeout is not proof that the original operation failed.

## What a reviewer should verify

For a complete payout review, record the source commit, PM5 code-cell hash,
event ID, position ID, event currency, event configuration, result transaction,
settlement progress, payout or refund trace and recipient wallet transaction.
The public source repository provides the code and offline fixtures. A live
Mainnet payout example is a separate evidence task and is not implied by this
document.
