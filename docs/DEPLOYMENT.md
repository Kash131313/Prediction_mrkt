# Deployment identity

## Mainnet

| Item | Identifier |
| --- | --- |
| Website | https://app.4all.website/ |
| Website version | 1.0.41 |
| Network GraphQL | https://mainnet.ackinacki.org/graphql |
| PM5 address | `0:815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8` |
| Market DApp ID | `815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8` |
| Market code version | 13 |
| PM5 code-cell hash | `2d6ba363fafaf8863e5b83a56a649fbc5513cdd01f78c24e0a98b2052decc144` |
| Upgrade transaction, 30 November 2026 | `91a31af57b2acd29141fbafc4442377e8a2a152d28d3a123d71d69a82edc0d1d` |
| ExchangeVault5 | `0:8f9085e19acfa005925237dc8daa93fd786e7efb9e3588ded7869d76a8dacc94` |
| DappConfig | `0:fccfdb16671d207c2232e874c7e08d62d3feb78534ef5a019140d163d41b7b8e` |
| Platform multisig | `0:f244cc5952a19d4788ff03c74f2903bdbda4d02e15d66cdddedcb3971baf5782` |

The multisig uses its own DApp ID. PrivateNoteV3 wallets have user-specific
addresses within the market DApp. Use the actual DApp when reading an account.

The initial public source commit contains the exact PM5 Solidity source and
compiled artifacts for this version. Its parentless history replaces the
unpublished legacy repository. Old internal commit IDs are not needed to build
this source. A Git commit hash identifies source bytes, while the code-cell hash
identifies the executable on chain. Both identities must be checked separately.

## Reproduction

Follow [BUILD.md](BUILD.md). Read the current PM5 account through the network API
and compare its `code_hash` to the code cell extracted from the rebuilt TVC.
The repository also includes the ABI and a helper to print that candidate hash.

Compiler and artifact file digests are recorded in `deployment-manifest.json`.
They identify local files; a TVC's file SHA-256 differs from its code-cell hash.
A successful local compile does not prove recipient payout delivery.

## Service publication

A production installation needs a website build, Node API, Rust helper binaries,
registrar configuration, notification observation, settlement keeper, TLS and
persistent service data. The working API also needs the built `runtime/web`
module. The source includes their implementation, not the owner's production
secrets or machine-specific deployment scripts.

Secrets such as wallet signing keys, registrar credentials, push keys, assistant
API keys and gateway encryption keys must be generated and provisioned separately.
Configuration uses environment variables in `media-server/server.js` and
`WALLET_REGISTRAR_CONFIG` for the registrar. Template/service paths must be adapted
to a separate deployment. Starting a keeper or registrar can submit transactions.

## Shellnet

Independent deployment https://shellnet.4all.website/ uses release
`20261208-shellnet-v2` from 8 December 2026. It has separate contracts, DApp
configuration, wallets, persistent service state and website/API endpoints.
See the [Shellnet deployment manifest](../shellnet/deployment-manifest.json)
for addresses, DApp IDs, code-cell hashes and artifact digests, and the
[build instructions](../shellnet/README.md). The existing root manifest remains
the Mainnet identity; do not substitute its addresses into a testnet installation.

The testnet uses `4all-shellnet-media`, `4all-shellnet-registrar`,
`4all-shellnet-watcher` and `4all-shellnet-keeper`. The operator keeps separate
configuration and storage. Private deployment records, live secrets, databases
and machine-specific automation are excluded from this public source.
