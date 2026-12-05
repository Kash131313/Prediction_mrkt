# Status and review limitations

Prepared for public source review on 5 December 2026.

## Published application

The latest recorded website deployment is version 1.0.41, with PM5 codeVersion
13 installed on 30 November 2026. This source snapshot includes creator stakes,
event sharing, public result notifications and clipboard filling of the twelve
wallet restoration fields. Publication of this repository is a separate action
from releasing the website or updating a chain contract.

## Known review work

- Mainnet use and real-money operations need a clear interface label. The
  development configuration also uses Mainnet.
- Guest event pages need a clear distinction between a declared/finalized result
  and confirmed recipient payouts, fees and refunds, with chain evidence.
- Event rules need explicit treatment of unavailable or corrected external
  source data. Existing staked events need separate handling.
- The restoration label needs to identify a #4ALL wallet and explain which
  recovery phrase belongs in the form. External-wallet signing remains a
  separate integration question.
- An isolated Shellnet deployment and documented payout/refund examples have
  not been prepared for this public snapshot. Current Shellnet compatibility
  needs checking before promising an unchanged deployment of TVM contracts.
- Historical native Rust tests reference missing legacy fixture files. Full
  Cargo test suites are therefore not currently reproducible from this tree.
- Wallet history loads many pages and needs performance work. Legacy browser
  dialog modules coexist with current screens.
- Server backup scheduling and an independent review of MCP, authorization,
  rate limits, logging and dependencies remain open tasks.

## Verification boundaries

The 30 November browser release passed 584 tests. Offline contract checks covered
creator stakes, timeouts, ownership changes, disputes, and snapshot upgrades.
The update preserved 42 events and 85 positions when compared immediately before
and after the upgrade. Those counts describe that check, not today's chain.

Historical live checks covered transfers, an operator exchange, event creation,
and listing/removal. Complete live creator-stake, result and payout journeys
have not been established by the public review documentation. Reviewers should
reproduce the included tests and validate chain receipts independently.

The reviewer's proposals are work items, not already implemented guarantees.
The owner has removed repeated activation of an old wallet, a purchase test
against another participant, and phone push-delivery tests from the pending plan.

## License and contribution status

A repository-wide license is pending selection. Preserve existing source and
dependency notices. Contributions should include a reproducible case and exact
network/build identifiers. See [CONTRIBUTING.md](../CONTRIBUTING.md).
