# Independent Shellnet deployment

Test website: https://shellnet.4all.website/.
Release **20261208-shellnet-v2**, deployed and checked on **8 December 2026**.
Mainnet remains at https://app.4all.website/, website version 1.0.41.
Shellnet uses test tokens, separate wallets, contracts, service state and storage.

## Source and identity

The application and business rules come from the shared `web/`, `contracts/`
and `media-server/` sources. The Shellnet build copies them into ignored build
directories and substitutes network identifiers using `network.mjs`. It rewrites
all Rust modules, including exchange and administrator paths, before compiling
the browser WASM engine. Source isolation assertions reject Mainnet references.
The shared Mainnet source and deployed services were not changed for this release.

PM5-S adds a bootstrap `createDappConfig` method to PM5. PrivateNoteV3 and
ExchangeVault5 use the verified shared artifacts. Public addresses, DApp IDs,
code-cell hashes and artifact SHA-256 digests are in
[deployment-manifest.json](deployment-manifest.json). The multisig uses its own
DApp ID; PM5-S, its DappConfig, exchange and application wallets use the PM5-S ID.

## Build locally

Follow the Node.js 22, Rust and WASM prerequisites in [BUILD.md](../docs/BUILD.md).
Install the pinned npm dependencies in `web/` and `media-server/`. The Shellnet
chain build expects wasm-bindgen **0.2.121** at `web/.tools/bin/wasm-bindgen`.
From the repository root:

```sh
node --test shellnet/tests/*.test.mjs
SHELLNET_PUBLIC_WEB_ORIGIN=https://shellnet.4all.website SHELLNET_PUBLIC_API_ORIGIN=https://shellnet.4all.website node shellnet/build-site.mjs
node shellnet/build-services.mjs
node shellnet/build-server.mjs
```

Outputs are `.site-build/dist`, `.site-build/server`, `.chain-runtime`,
`.registrar-runtime` and `.server-runtime` under `shellnet/`. Build commands
neither deploy contracts nor submit transactions. Generated outputs and installed
dependencies are excluded from Git. Builds read the shared source without editing
it. Run one Shellnet chain build at a time: its temporary Cargo paths are shared.
For loopback preview use the default origins `http://127.0.0.1:5182` and
`http://127.0.0.1:5183`. These still target the deployed Shellnet contracts.

Server builds prepare source copies, not a ready-to-run production installation.
Native Rust services must be compiled separately from `.chain-runtime/Cargo.toml`
and placed on the server. Install server dependencies and provision credentials,
TLS, routing and persistent storage independently. Configuration examples are
placeholders; the registrar is disabled by default and keeper examples use dry
run. Replace temporary data paths with persistent directories before deployment.
Starting an enabled registrar or keeper may submit Shellnet transactions.
Never reuse Mainnet databases, configuration or signing material.

## Services and checks

The deployed instance uses its own API, registrar, watcher and settlement keeper:
`4all-shellnet-media`, `4all-shellnet-registrar`, `4all-shellnet-watcher`,
`4all-shellnet-keeper`. Keys for wallet registration, Web Push and agent-access
storage are separate. The owner explicitly authorized using the same AI provider
API credential in separate Mainnet and Shellnet configurations; it is not included.

Wallet creation reserves **1.2 VMSHELL**, matching the recorded Mainnet setting.
The owner created a fresh `kash` wallet and confirmed operation of the site.
A test Giver funded that wallet with 10000 each of NACKL, SHELL and USDC.
Four service contracts were funded to at least 10000 VMSHELL and the shared
DappConfig credit to more than 10000. These are dated funding snapshots, not
permanent balance guarantees. See [verification](IMPLEMENTATION_STATE.md).

`node shellnet/check-deployment.mjs` reads market settings and all six exchange
pairs from both networks using `tvm-cli`; it neither signs nor writes. It exits
nonzero for differences or unavailable endpoints. Registrar identities differ
intentionally. Public reports include test account addresses and transaction
identifiers, without signing material. A failed final parity retry had its local
repository path replaced with `<repository>`; the failure is retained explicitly.

The old Shellnet deployment is historical. Its wallets and state were not
migrated. New test wallets and recovery phrases belong to the v2 deployment.
The earlier schema compatibility check reports whether TVM APIs exist; its
`deployment: not-performed` describes that check itself, not current site status.

## Publication boundaries

No recovery phrases, private signing keys, live passwords, API credentials,
databases, private operator registry or machine-specific deployment automation
are supplied. `Datafiles_shellnet.md`, `.secrets/` and `.deployment/` are local
private operator paths and ignored by Git. Reproducing a deployment requires
your own identities and service configuration. See [SECURITY.md](../SECURITY.md).
