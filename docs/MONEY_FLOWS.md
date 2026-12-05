# Money flows and payouts

This map follows tokens through #4ALL on Acki Nacki Mainnet. The event currency
is NACKL, SHELL or USDC. The contract stores integer token units. NACKL and SHELL
use nine decimal places, USDC uses six.

```mermaid
flowchart LR
    User[User wallet] -->|stake, fee, deposit| PM5[PredictionMarketV5]
    PM5 -->|platform fee| Revenue[Platform revenue address]
    PM5 -->|creator fee| Creator[Creator wallet]
    PM5 -->|winner payout or refund| Owner[Current position owner]
    Seller[Seller wallet] -->|position ownership| Position[Position]
    Buyer[Buyer wallet] -->|sale price| PM5
    PM5 -->|seller amount and change| Seller
    Position --> PM5
    PM5 -->|activation gas| NewWallet[New PrivateNoteV3 wallet]
    User -->|exchange request| Exchange[ExchangeVault5]
    Exchange -->|received token| User
```

## Funding and event creation

1. A user sends the selected event currency with the signed wallet action.
2. PM5 separates the creation fee, creator deposit and any initial stake.
3. The creation fee goes to the configured platform revenue address.
4. The creator deposit stays in PM5 until honest completion, cancellation or a
   timeout rule decides where it goes.
5. Any amount sent above the required amount is returned to the sender.

For a private bet, the creator's initial stake becomes the first private
position. The opponent later sends an equal stake to accept the invitation.
Rejecting the invitation cancels the event and returns the creator's stake.

## Primary stakes

For a public event, each accepted stake creates a position and increases the
pool for the selected outcome. In version 13 the creator may also stake on the
public event. The creator's own stake is tracked through reserved outcome index
`0` in `publicOutcomePools` for accounting.

For an accepted private bet, both parties have `poolKind = 1` positions. If the
private bet is published, spectator positions use the public pool rules. The
creator and opponent publication deposits are returned or confiscated according
to the publication result.

## Fees and winning payouts

The event stores the platform percentage and creator percentage when it is
created. Later configuration changes do not rewrite that event snapshot.

For a resolved public pool:

```text
platform fee = public pool × platform percentage / 100
creator fee  = public pool × creator percentage / 100
net pool     = public pool − platform fee − creator fee
winner share = position amount × net pool / winning outcome pool
```

Integer division rounds down to the smallest token unit. The platform fee goes
to the revenue address. The creator fee goes to the creator. For a published
private bet, the creator fee is split between the creator and opponent.

Private creator and opponent stakes also pay the stored platform percentage
when the private event is resolved. The winning private positions divide the
private pool after that fee. A losing position receives no winning payout.

Fees are settled once per event. Payment records include the payment kind,
currency, amount and recipient.

## Cancellation, timeout and deposits

Cancelled positions receive their refundable stake when settlement runs. A
public event whose creator misses the result deadline returns creator stakes and
shares the creator deposit among other current position owners proportionally to
their eligible stakes. If all positions belong to the creator, that deposit
returns to the creator.

Other deposits have their own rules:

- the creator deposit can be returned or confiscated;
- publication deposits can be returned or sent to platform revenue according
  to which party caused the publication fault;
- private-bet timeout rules are separate from public-event timeout rules.

## Secondary market

1. The current position owner sends the listing fee and records an asking price.
2. The listing fee goes to platform revenue and any extra amount is returned.
3. A buyer sends the asking price in the event currency.
4. PM5 calculates the secondary sale percentage.
5. The fee goes to platform revenue and the remaining amount goes to the seller.
6. Any excess sent by the buyer is returned to the buyer.
7. Ownership changes to the buyer. The buyer receives later payout or refund
   rights for that position.

The seller cannot buy their own listing. A public event creator cannot buy a
position on their own event through the secondary market. A listing is closed
when it is cancelled, bought, expired or removed during settlement.

## Batched settlement and duplicate protection

Large events do not need to pay every position in one transaction. PM5 stores
`nextBetIndex`, `paidPositions`, `totalAutoPaid` and `completed` in
`autoSettlementStates`.

`continueAutoSettlement` processes the next bounded batch. `4all-keeper` can
call it again later. A position is marked `claimed` before its payment is sent.
The payout path checks the event, owner, amount and claimed flag. A claimed
position therefore cannot produce a second payment. `claimPosition` gives the
current owner an individual claim path after the event becomes payable.

The browser records message and operation identities. If delivery is uncertain,
the original message and transaction must be checked before retrying. A network
timeout is not proof that no payment happened.

## Evidence to collect for a payout review

Record the event ID, position ID, current owner, event currency, event snapshot,
result transaction, settlement progress, `MarketPaymentsV1` traces and the
recipient wallet transaction. A result announcement, a contract payment trace
and a recipient balance change are separate facts. This distinction is required
when reviewing a live payout or refund.

The contract implementation is in `contracts/PredictionMarketV5.sol`. The
authority and trust model is described in [AUTHORITY_AND_PAYOUTS.md](AUTHORITY_AND_PAYOUTS.md).
