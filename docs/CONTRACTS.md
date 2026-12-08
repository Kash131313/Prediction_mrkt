# Contracts and authority

Addresses and upgrade history below describe Mainnet. The independent Shellnet
uses PM5-S with a bootstrap `createDappConfig` method and the same business rules.
See [testnet identities](../shellnet/deployment-manifest.json) and
[verification evidence](../shellnet/IMPLEMENTATION_STATE.md).

The sources and compiled artifacts are under `contracts/`. ABI files describe
call inputs and outputs. The deployed market is PredictionMarketV5, codeVersion
13, on Mainnet. Exact identifiers are in [DEPLOYMENT.md](DEPLOYMENT.md).

## Events and positions

A public event defines outcomes, a source, resolution conditions, currency and
deadlines. Its creator pays the creation charge and a deposit. Primary stakes
are accepted until the betting deadline. The creator may also stake on their
own public event in version 13. A position records its current owner and amount.
Eligible positions can be listed and sold until the event deadline.

A private bet starts with a creator stake and an invitation to one opponent.
The opponent accepts with an equal stake or declines. Both sides must approve
publication before spectators can stake. Private-party positions have separate
restrictions from spectator positions.

## Result and dispute

The public event creator declares an outcome according to the event's written
conditions after the event deadline. Other current position owners can open a
dispute during the cooling period. An undisputed outcome can be finalized after
that period. The contract does not independently verify external prices, news
or source corrections.

For private bets, one party proposes an outcome and the other has the configured
reply interval to confirm or dispute it. Since version 12, silence accepts the
proposed outcome after the reply interval.

The administrator can resolve disputes, choose an outcome or refunds, and freeze
an event. Frozen events wait for an administrative decision. Administrator
resolution paths can also intervene in public result review. Review
`adminResolve` and its action modes in PM5 for the exact permitted transitions.

## Money and timeout

A resolved event distributes winner payouts after applicable fees. Cancelled
or timed-out events use refund rules. If a public creator misses the result
deadline, stakes return to their current owners and the creator deposit is
shared among other current position owners proportionally to their stakes.
When all positions belong to the creator, that deposit returns to the creator.
Private-bet timeout deposit rules are separate.

Primary public creator stakes use reserved outcome index `0` in the existing
`publicOutcomePools` mapping for accounting. `getOutcomePools(eventId, 0)` reports
the creator's stake total and `publicBets = 1` as the capability marker for an
existing public event. Earlier code returns zero for the marker.

## Interrupted settlement and repeat protection

Settlement is batched. The contract stores progress and position payment state.
`continueAutoSettlement` resumes a batch, and `claimPosition` supports an owner's
claim path. Their checks prevent an already paid position from being paid again.
The keeper calls public finalization, synchronization and continuation methods.
It has no contract-owner privilege. Exact payout evidence still needs review
through recipients and transaction receipts, including bounced payments.

The browser stores operation/message identities. When delivery is uncertain,
rechecking the original operation is required before creating another one.
An HTTP timeout alone does not prove that the chain rejected a message.

## Privileged operations

The contract owner can update code, change platform settings and perform the
owner-authorized administrative and revenue operations exposed by PM5. The
exchange has owner-controlled rates, pair settings and liquidity withdrawals.
These are trust assumptions for reviewers. Source availability does not remove
owner upgrade authority. No timelock or community governance guarantee is made.

PM5 has two update paths. `upgradeCode` changes logic with the same storage
layout. `upgradeCodeWithMigration` serializes/restores state for compatible
layout migrations. A layout change through a plain update can break the account.

The version 12 to 13 update preserved the field layout. Returning to version 12
after accepting creator stakes would lose the new deposit accounting behavior.
Any rollback must account for the current state and accepted creator stakes.

User wallets also expose owner-authorized code update functionality. The wallet
owner controls their signing key. Operator/administrator authority must be
assessed from contract code, rather than inferred from the browser labels.

## Named-wallet activation

The registrar accepts a user-signed request, verifies the expected market code
hash and asks PM5 to deploy a named wallet with a configured gas allowance.
Version 11 added bounce handling that clears a failed registration. The service
tracks messages and reconciles uncertain delivery before retrying. It must be
rebound to the new expected code hash after a PM5 update.
