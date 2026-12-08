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

## Standalone Shellnet installation

A source build is not a production installation. The following sequence applies
to a new, independently provisioned instance. It does not authorize access to
or changes on the published Mainnet/Shellnet installations. See the
[example configuration bundle](../examples/server/README.md).

### 1. Select and record one deployment scope

Choose a network, HTTPS web/API origins, contract addresses, DApp IDs and expected
code-cell hashes. The current manifests describe the published deployments,
not automatically the deployment you will own. For a new contract set, provision
separate recoverable owner/multisig/registrar identities privately, compute
addresses, fund and deploy, create/configure the DappConfig, and set the registrar
role and wallet template. Validate constructors, owners and links using getters
and recipient evidence. Do not infer successful deployment from Active alone.

Contract deployment/signing automation and live credentials are not published.
Use the source/ABIs and your own operator tooling; the repository does not offer
a one-command independent contract deployment. Original operator keys are neither
needed for understanding the design nor available for operating another instance.

For current Shellnet, configuration parity and wallet reserve were checked on
8 December: the wallet reserve is 1.2 VMSHELL. Constructor defaults in Solidity
are not guaranteed to equal live settings. Token liquidity, per-account gas and
shared DappConfig credit must be checked separately.

### 2. Build all components for that scope

Follow [BUILD.md](BUILD.md) and [Shellnet build instructions](../shellnet/README.md).
The browser, API runtime, native watcher/helpers, registrar metadata and keeper
must agree on the same identities. A new environment file does not rewrite
constants compiled into Rust/WASM or source-level Mainnet bindings. For your own
hostnames, review the explicit origin allowlist, CSP and API origin checks.

From the isolated `.chain-runtime` copy, build these native binaries for the
server's OS/architecture:

```sh
cargo build --release --locked --manifest-path shellnet/.chain-runtime/Cargo.toml --bin acki-chain-push-watcher --bin wallet_registrar --bin financial_archive --bin push_identity
```

Assemble a release using the example layout:

| Release destination | Source |
| --- | --- |
| `site/` | `shellnet/.site-build/dist/` |
| `runtime/web/` | Isolated `src/`, `server/`, required `public/sdk`/engine assets, `package.json` and `package-lock.json` |
| `server/` | Isolated `.server-runtime` code, registrar code, `app-guide.v1.md` and dependency manifests |
| `bin/` | Matching Linux/native binaries built above |

Install pinned Node dependencies for both `server/` and `runtime/web/`. Do not
copy a developer's dependency symlinks, private files or mutable DBs into a
release. Preserve `package-lock.json` if assembling a release manually; a copied
`package.json` alone is insufficient for `npm ci`. Record source/build identities.

### 3. Provision private configuration and persistent data

Create separate service users, private data directories and environment files
following [examples/server/README.md](../examples/server/README.md). Set the
registrar public key and keep it disabled; keep keeper dry-run enabled.

| Parameter / group | Meaning |
| --- | --- |
| `HOST`, `PORT` | Loopback API listener; not the public HTTPS port |
| `WEB_RUNTIME_DIR` | Network-matched read-worker source and compiled SDK |
| `MESSAGES_DIR`, `MESSAGE_INDEX_DIR`, `PUSH_DIR` | Index, device/feed/outbox and push-subscription storage roots |
| `FINANCIAL_ARCHIVE_FILE`, `COMMUNITY_DB` | Separate permanent archive and community DB paths; the archive override applies to generated Shellnet code |
| `PM_DAPP_ID`, `EXCHANGE_ACCOUNT_ID`, `BLOCKCHAIN_URL` | Generated Shellnet API scope; not a general override for compiled native helpers |
| `PUSH_PUBLIC_ORIGIN` | Exact archive/device authorization scope; HTTPS is required |
| `PUSH_IDENTITY_BINARY`, `FINANCIAL_ARCHIVE_BINARY` | Matching on-demand helper binaries |
| `CHAIN_WATCHER_SECRET_FILE` | Private shared credential for watcher-to-API messages |
| `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, `WEB_PUSH_SUBJECT` | Browser Web Push configuration |
| `AGENT_STORAGE_KEY` | 32-byte encryption key encoded as 64 hex characters; preserve with agent storage |
| `AI_API_KEY`, `AI_API_BASE`, `AI_MODELS`, `AI_GUIDE_FILE` | Explanatory assistant provider and guide; separate from wallet signing |
| `WALLET_REGISTRAR_CONFIG` | Strict registrar JSON path, including public scope, key path, adapter path and journal directory |
| `CHAIN_WATCHER_MODE`, `CHAIN_WATCHER_STATE_FILE`, `CHAIN_WATCHER_SERVER_URL` | Cursor mode, durable watcher state and loopback API destination |
| `KEEPER_DRY_RUN`, `KEEPER_ONCE` | Read-only proposal mode and single-cycle execution |

No secret values are supplied in the templates. Missing push/agent/AI settings
leave those features unavailable; do not mistake process liveness for readiness.

### 4. Initialize only a genuinely fresh instance

The permanent archive must be explicitly created once with the exact origin
and DApp. The example initializer uses the API's own schema factory, refuses an
existing DB and makes no network calls:

```sh
# Run with your privately provisioned environment, as the API service account.
node examples/server/initialize-archive.cjs --fresh-install
```

Separately, while the registrar configuration has `enabled: false`, initialize
its new journal with its existing operator tool:

```sh
# WALLET_REGISTRAR_CONFIG must point to the new instance's private JSON.
node /opt/4all-example/shellnet/current/server/wallet-registrar/operator.cjs initialize --fresh-install
```

Never use either command to recover a lost production database. API startup
refuses a missing permanent archive; the registrar requires a valid initialized
journal. Watcher startup accepts a missing state file as fresh, which is precisely
why an accidentally missing old state must be restored rather than silently reset.

### 5. Start and verify incrementally

Start the API and disabled registrar, then check the HTTPS proxy and API workers.
Start the watcher after its shared credential and data scope are verified. Run
a keeper cycle with `KEEPER_DRY_RUN=1 KEEPER_ONCE=1` before allowing any sending.
Finally enable registration and continuous keeper only after contract-role,
funding, constructor, template and code-hash checks. These last steps can submit
transactions and require your deployment's operator authority.

For the standalone example, useful read-only observations are:

```sh
systemctl status 4all-review-api@shellnet 4all-review-registrar@shellnet 4all-review-watcher@shellnet 4all-review-keeper@shellnet
journalctl -u 4all-review-api@shellnet -n 100 --no-pager
curl --fail https://shellnet.example.invalid/health
curl --fail https://shellnet.example.invalid/api/web-readiness
```

Inspect logs locally and redact before sharing. `/health` tests process liveness;
`/api/web-readiness` tests configured features/runtime presence. Neither proves
that registration, payments or device push work. Test activation through the
actual HTTPS gateway, read the recipient constructor/identity, and reconcile a
small test transfer, exchange and complete market flow. Verify private event
scope and refusals of unauthenticated internal routes. Use the scenario/evidence
checklist in [SERVER.md](SERVER.md).

The API and registrar listen on loopback. The HTTPS proxy must support long-lived
SSE streams without buffering, preserve normal API authorization, expose only
the intended registrar routes, and keep watcher internal routes non-public.
The example Nginx configuration documents this separation. Validate it with
`nginx -t` on the deployment host before any operator-approved reload.

### 6. Backup, restart and rollback

Keep immutable releases separate from mutable data. Preserve the permanent
financial archive, registrar journal, watcher state, push/feed/outbox DBs,
community state and matching private encryption/signing configuration. SQLite
uses WAL: use a coherent SQLite backup/snapshot or stop all writers; copying
only a live `.sqlite` file is not a complete backup method.

The registrar's existing `operator.cjs backup DESTINATION` creates a checked
journal backup; stop its service first to release the exclusive lock. Follow
`maintenance.cjs` restore/recheck rules and keep it disabled during recovery.
Do not delete a stale lock or pending request simply to make startup succeed.
Backups contain private user/operation data and must stay outside Git.

A server release rollback does not undo blockchain transactions or schema
migrations. Restore only compatible, validated DB/config snapshots. Reconcile
already sent messages, archive cursors and pending notification batches before
resuming. Browser operation journals and keeper settlement markers provide
additional boundaries; they do not justify dropping server history.

Scheduling, retention, off-host storage and restore drills are operator tasks.
The source does not claim that automatic production backup scheduling is already
implemented. Existing [STATUS.md](STATUS.md) limitations remain applicable.
