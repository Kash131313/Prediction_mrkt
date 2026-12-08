# Build and test

## Prerequisites

Use Node.js 22.22.x and npm. The registrar declares Node 22.22 or newer within
major version 22. The browser build additionally needs Rust/Cargo, the
`wasm32-unknown-unknown` target and wasm-bindgen-cli **0.2.121**. Dependencies are
pinned by the npm and Cargo lockfiles. The TVM dependencies use `v3.0.2.an`.

## Browser application

From the repository root:

```sh
npm ci --ignore-scripts --prefix web
npm ci --ignore-scripts --prefix media-server
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.121 --locked --root web/.tools
cd web
npm run build:chain
node scripts/test-public.mjs
npm run build
```

The chain build generates `web/public/sdk`, a content-addressed copy under
`web/public/engine`, and `web/src/generated/engine.json`. These are build outputs.
Vite writes the website to `web/dist`. Installing/building runs code locally but
these commands contain no contract deployment or transaction submission step.

The public source suite includes local HTTP/WebSocket server tests and needs
permission to bind loopback ports. Install both browser and server dependencies
as shown above. `scripts/test-public.mjs` runs every browser test file with
concurrency limited to two; `npm test` runs the same files with Node's default
concurrency. No files are excluded for a missing historical Mainnet snapshot.

The nine former snapshot-dependent test files now use a wholly fictional PM5
account built from ABI fields and explicit example data. They still exercise
real WASM getters, scoped server readers and authorization. No live wallet names,
history or private operator snapshot is needed. Read the
[fixture provenance and regeneration procedure](../examples/synthetic-market/README.md).

The complete 584-test browser suite passed locally under Node.js 22 on
8 December 2026 with the fictional fixture, without historical-test exclusions.
Check the current CI result when reviewing a later revision. Offline fixture checks are
separate from real network operations and the dated Shellnet acceptance reports.

## Contract compiler

The checked-in `tools/sold` is a macOS arm64 executable. Its version is
`0.79.3+commit.bbe763d9.mod.Darwin.appleclang`. Its SHA-256 and the PM5 source hash
are recorded in [deployment identity](DEPLOYMENT.md). A Linux or Intel machine
needs a matching compatible compiler. A cross-platform compiler reproduction
has not yet been verified.

```sh
mkdir -p /tmp/4all-contract-build
./tools/sold --version
./tools/sold --tvm-version gosh contracts/PredictionMarketV5.sol -o /tmp/4all-contract-build
```

The `.code` output is text assembly. Compare the hash of the code cell extracted
from `.tvc`, rather than the SHA-256 of the entire TVC, to the network code hash.

## Rust services and offline helper

```sh
cargo build --locked --manifest-path media-server/chain-push-watcher/Cargo.toml --bin acki-chain-push-watcher --bin wallet_registrar --bin financial_archive --bin push_identity
cargo build --locked --manifest-path media-server/chain-push-watcher/Cargo.toml --bin pm5_snapshot
media-server/chain-push-watcher/target/debug/pm5_snapshot code /tmp/4all-contract-build/PredictionMarketV5.tvc /tmp/4all-code-params.json
```

The last command prints `candidate_code_hash`. It only extracts code into a local
file. It neither signs nor submits an upgrade. Compare it with the code hash in
[DEPLOYMENT.md](DEPLOYMENT.md) and a fresh network account read.

Some native Rust tests still reference absent legacy `tests/fixtures` files.
Consequently a full `cargo test` currently fails to compile. Browser tests use
included fixtures under `web/tests/fixtures` and are a separate test suite.

## Registrar tests

```sh
cd media-server/wallet-registrar
npm test
```

These tests use local test state and synthetic identities. Running `main.cjs`
requires a separate operator configuration and can activate wallets on the
configured chain. It is not part of this test command.

## Application map

```sh
node web/scripts/app-map.mjs
node web/scripts/app-map.mjs --check
```

The generated section of [APP_MAP.md](APP_MAP.md) lists screens, command handlers,
API routes and contract calls. Its test also checks manual screen coverage.

## Local UI preview

`cd web && npm run dev` starts Vite on loopback. Configuration in
`web/src/config.js`, contract metadata, CSP and the registrar proxy still point
to Mainnet. Creating/activating a wallet or confirming an operation can affect
Mainnet. For the independent testnet website and build commands use
[shellnet/README.md](../shellnet/README.md). `node --test shellnet/tests/*.test.mjs`
checks address rewriting and source isolation offline; the Shellnet builders
compile a separate WASM engine without changing Mainnet source.
