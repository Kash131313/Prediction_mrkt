# Shellnet v2 verification — 8 December 2026

The independent website https://shellnet.4all.website/ is live with release
`20261208-shellnet-v2`. The owner confirmed that the site works. Addresses and
code identities are recorded in [deployment-manifest.json](deployment-manifest.json).
Mainnet contracts, services and data were not modified or restarted.

## Completed live checks

- Two wallets through signed registrar requests, plus a third through the public
  browser interface, with the recovery phrase saved before activation.
- Browser wallet recovery from its phrase, without JavaScript errors.
- NACKL, SHELL and USDC transfers with exact recipient balance changes.
- All six exchange directions with receipt of the output token.
- Event creation, two opposing stakes, position listing and secondary purchase,
  including confirmation of the new position owner.
- Cancellation of another event: exact creator-deposit refund, with only the
  creation fee retained.
- After the event deadline: proposed result, dispute, administrator decision,
  and automatic settlement of both positions. Bob received 3.88 NACKL; Alice
  received 5.04 NACKL (deposit plus creator fee), verified by exact balance deltas.
- Restart of all four Shellnet services without duplicate token payments.
  Mainnet service process IDs were unchanged during this check.
- A real assistant response through the public API.

Reports are dated evidence, not assertions about balances or event counts today.
[acceptance-v2-20261208.json](reports/acceptance-v2-20261208.json) indexes the
registration, browser, contract, settlement and restart evidence. It records
78 passing wallet/registrar and network-isolation checks from release acceptance.
The operator's signing and SSH automation is intentionally excluded from this
public tree; reviewers can inspect chain receipts and reproduce the flows with
their own test wallets.

## Configuration and funding

The complete settings comparison in
[parity-v2-20261208.json](reports/parity-v2-20261208.json) found no market-setting
or exchange-pair differences, including currency-specific market settings.
The later final retry stopped on an HTTP 502 response from the Mainnet node.
Its report remains a failure; it is not a successful post-test parity check.

New wallet activation reserves 1.2 VMSHELL. The fresh owner wallet `kash` was
funded to 10000 each of NACKL, SHELL and USDC; see
[kash funding](reports/kash-funding-20261208.json). PM5-S, multisig, exchange and
DappConfig were subsequently funded to at least 10000 VMSHELL each, and shared
DappConfig available credit to more than 10000 SHELL-credit units; see
[gas funding](reports/gas-funding-20261208.json).

For these already Active Shellnet accounts the verified GiverV3 native funding
method was `sendCurrencyWithFlag`, `value=0`, `ecc[2]=amountNano`, `flag=16`.
Plain `sendTransaction` did not increase the multisig native balance. Sender
success alone is insufficient: reconcile the recipient account and transaction.
Shared DappConfig credit was funded separately using SHELL.

## Boundaries

Server readiness reported `webPushConfigured=true`,
`agentStorageConfigured=true`, `runtimePresent=true`. Separate persistent
Shellnet Web Push and agent-access storage keys are configured. Delivery of an
OS/browser push notification to a physical user device has not been verified.

Shellnet checks do not establish that untested Mainnet real-money journeys have
been performed. The source publication does not add an independent security audit.
