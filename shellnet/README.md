# Shellnet test deployment

This directory is reserved for an isolated #4ALL test deployment on Acki Nacki
Shellnet. It must remain separate from the Mainnet configuration in `web/` and
`media-server/`.

## Current state

- Shellnet GraphQL responds at `https://shellnet.ackinacki.org/graphql`.
- The endpoint exposes both the legacy TVM account API and the newer AVM account
  API.
- The current #4ALL contracts are TVM Solidity contracts compiled with the Gosh
  TVM compiler. They are not AVM Rust/WASM contracts.
- No #4ALL Shellnet contract, DappConfig, wallet, registrar or test site has
  been deployed from this directory.

The Shellnet AVM launch uses the matching AVM SDK and profile. Shellnet support
for the legacy TVM contract path must be confirmed by a harmless compilation,
address calculation and a disposable test deployment before the full platform
is copied. A rebuilt contract gets a new code hash and new addresses.

## Read-only compatibility check

From the repository root:

```sh
node shellnet/compatibility-check.mjs
```

The check performs GraphQL schema reads only. It does not sign, deploy, fund or
call a contract. Set `SHELLNET_GRAPHQL_URL` to use another endpoint.

## Separate deployment requirements

The eventual test deployment needs independent values for:

1. PM5, ExchangeVault5, PrivateNoteV3 and DappConfig addresses;
2. fresh Shellnet owner and test-wallet keys;
3. Shellnet compiler/profile versions and code hashes;
4. a Shellnet-only API and website origin;
5. a test registrar, keeper, watcher and empty service databases;
6. a public giver or other approved source of test SHELL/NACKL/USDC.

Never reuse Mainnet keys, addresses, databases, registrar settings or message
identities in this directory. A Shellnet test can still change testnet state and
must be recorded with its transaction hashes.

## Sources

- [Shellnet network endpoint](https://shellnet.ackinacki.org/graphql)
- [AVM SDK](https://github.com/gosh-sh/avm-sdk)
- [Shellnet AVM update](https://ackinacki.com/news/2026-11-27)
- [Build and deploy notes](../docs/BUILD.md)
