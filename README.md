# #4ALL PreMarket

A community prediction market on Acki Nacki, with a browser wallet, public events,
private bets, a secondary position market, token exchange and notifications.

**The Mainnet website uses real funds:** https://app.4all.website/.
**The independent Shellnet website uses test tokens:** https://shellnet.4all.website/.
The current interface does not yet make the Mainnet distinction clear enough.
A default build from `web/` retains Mainnet configuration. Use the separate
[Shellnet build](shellnet/README.md) for testnet; review code and offline tests
before interacting.

## Review snapshot

This repository starts with a clean public history of the current web project.
The deployed website is version **1.0.41**. PM5 was upgraded to **codeVersion 13**
on 30 November 2026. The public documentation and application map were prepared
for source review on 5 December 2026. Updated on 8 December with the independent
Shellnet v2 deployment, build tooling and verification reports. Mainnet was not
changed by the Shellnet work. Publishing source is separate from deploying sites,
servers or contracts.

The contract sources, ABI files and compiled contract artifacts are included.
UI translations and existing source comments retain their original languages.
The public contributor documentation is in English.

## Suggested reading order for a new reviewer or agent

1. Read [Architecture](docs/ARCHITECTURE.md) for browser, server and chain boundaries.
2. Read [Server services and data](docs/SERVER.md) for processes, storage,
   authority, operation flows and restart behavior.
3. Follow [Money flows](docs/MONEY_FLOWS.md), [Contracts](docs/CONTRACTS.md) and
   [Authority and payouts](docs/AUTHORITY_AND_PAYOUTS.md) for financial rules.
4. Use [Application map](docs/APP_MAP.md) to trace a screen command into source.
5. Check [Deployment identity](docs/DEPLOYMENT.md) and the [Shellnet manifest](shellnet/deployment-manifest.json)
   before comparing code with an account. Source defaults are not live settings.
6. Reproduce [Build and test](docs/BUILD.md); inspect the [fictional fixture](examples/synthetic-market/README.md)
   and [known limitations](docs/STATUS.md). Offline tests and live chain evidence
   answer different questions.

No server login, wallet phrase or private production DB is needed for source
review. The [standalone deployment examples](examples/server/README.md) describe
provisioning your own installation; they do not grant production authority.

## Start here

- [Build and test](docs/BUILD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Server services, data and operation flows](docs/SERVER.md)
- [Contract behavior and administrator powers](docs/CONTRACTS.md)
- [Money flows and payouts](docs/MONEY_FLOWS.md)
- [Authority and payouts](docs/AUTHORITY_AND_PAYOUTS.md)
- [Deployment identity and code hashes](docs/DEPLOYMENT.md)
- [Application map](docs/APP_MAP.md)
- [Shellnet test deployment](shellnet/README.md)
- [Status and known limitations](docs/STATUS.md)
- [Security and publication boundaries](SECURITY.md)
- [Contributing](CONTRIBUTING.md)

## Project layout

| Directory | Contents |
| --- | --- |
| `web/` | Vite application, browser Rust/WASM chain core, shared Node workers and tests |
| `contracts/` | TVM Solidity sources, ABI files and compiled artifacts |
| `media-server/` | API server, notification delivery, archive, registrar and Rust services |
| `scripts/` | Offline contract checks and fixture preparation |
| `tools/sold` | Exact macOS Apple Silicon compiler used for PM5, see build notes |
| `docs/` | English review documentation |
| `shellnet/` | Independent testnet build, contract artifacts, example settings and verification |

`web/src/generated/` is maintained application source despite its directory name.
There is no checked-in production configuration, wallet secret, server database
or operator access credential. Historical chain fixtures contain public addresses,
public keys and transaction/state data. Synthetic test credentials are public
fixtures and must never be funded or reused.

## Licensing

A repository-wide license has not yet been selected. Existing source notices,
module license declarations and third-party dependency licenses still apply.
Public source availability alone does not grant a blanket reuse license.
