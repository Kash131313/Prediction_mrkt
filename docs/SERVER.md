# Server services, data and operation flows

Source and service inventory checked on **8 December 2026**. All eight listed
Mainnet/Shellnet services were running during a read-only server check. This is
an architectural description, not an export of production configuration.
Contract identities are maintained in [DEPLOYMENT.md](DEPLOYMENT.md) and the
[Shellnet manifest](../shellnet/deployment-manifest.json).

## Read the system as four cooperating processes

```mermaid
flowchart LR
    Browser[Browser: encrypted wallet and operation journal]
    Proxy[HTTPS reverse proxy]
    API[API: views, archive, feed, agent gateway]
    Registrar[Registrar: activation journal and signing role]
    Watcher[Watcher: chain cursors and durable dispatch]
    Keeper[Keeper: public settlement and timeout calls]
    Chain[Network node and contracts]
    DB[(Private service databases)]
    Browser --> Proxy
    Proxy --> API
    Proxy --> Registrar
    Browser -->|signed user messages| Chain
    API -->|reads| Chain
    Registrar -->|activation messages| Chain
    Watcher -->|reads| Chain
    Watcher -->|authenticated facts| API
    Keeper -->|public maintenance messages| Chain
    API --> DB
    API -->|SSE signals and notifications| Browser
```

SSE means a long-lived HTTP stream carrying change signals. A signal asks the
browser to refresh; it does not replace validation of the transaction receipt.
The proxy serves static browser files and routes API requests. It does not hold
wallet signing keys. The built browser engine is WebAssembly (WASM), compiled
from Rust, and is also loaded by server-side read workers.

| Role | Mainnet unit | Shellnet unit | Source entry point |
| --- | --- | --- | --- |
| API | `4all-media` | `4all-shellnet-media` | [`media-server/server.js`](../media-server/server.js) |
| Wallet activation | `4all-wallet-registrar` | `4all-shellnet-registrar` | [`wallet-registrar/main.cjs`](../media-server/wallet-registrar/main.cjs) |
| Chain observation | `acki-chain-push-watcher` | `4all-shellnet-watcher` | [`chain_push_watcher.rs`](../media-server/chain-push-watcher/src/app/bin/chain_push_watcher.rs) |
| Settlement and deadlines | `4all-keeper` | `4all-shellnet-keeper` | [`market-keeper.mjs`](../web/server/market-keeper.mjs) |

The deployed Shellnet keeper runs the generated `market-keeper-shellnet.mjs`
copy. Source, node endpoints and contract identifiers are rewritten in isolated
build directories. This is not a runtime network-selection switch.

### Network and public routing

| Scope | Mainnet | Shellnet |
| --- | --- | --- |
| Browser website | `https://app.4all.website` | `https://shellnet.4all.website` |
| Browser-facing API | `https://4all.website:8443` | `https://shellnet.4all.website` |
| Blockchain endpoint | `https://mainnet.ackinacki.org` | `https://shellnet.ackinacki.org` |
| Market / child DApp IDs | Root deployment manifest | Shellnet deployment manifest |
| Financial/community/registrar/push state | Own private storage and configuration | Separate private storage and configuration |

The public proxy address differs from the loopback listener. Native helpers and
WASM must be built for the same scope; the manifest identifies exact accounts.
An address without its correct DApp ID can read the wrong scope or fail lookup.
There is no automatic copying of wallets, events or funds between the networks.

### API process

The Node.js API provides shared market/exchange views, wallet history, financial
facts, notification feeds, community likes/favorites, the explanatory assistant
and the external-agent gateway. Its core components are:

- [`market-events-model.mjs`](../web/server/market-events-model.mjs) and
  [`market-events-worker.mjs`](../web/server/market-events-worker.mjs): share a
  prepared contract snapshot between readers; wallet-scoped views remain scoped.
- [`financial-archive.js`](../media-server/financial-archive.js) and
  [`archive-history-api.js`](../media-server/archive-history-api.js): store and
  expose verified operation facts with wallet authorization and pagination.
- [`push-registry.js`](../media-server/push-registry.js) and
  [`wallet-web-push.cjs`](../web/server/wallet-web-push.cjs): device enrollment,
  preferences, feed/outbox state and browser push delivery.
- [`community-api.js`](../media-server/community-api.js): likes and favorite creators.
- [`agent-broker.js`](../media-server/agent-broker.js) and
  [`mcp-http.mjs`](../web/server/mcp-http.mjs): scoped external-agent requests.

`WEB_RUNTIME_DIR` must point to the matching network-specific `runtime/web`
source, including its compiled SDK. A static `dist/` directory alone is not
sufficient for server workers. No valid on-chain account, stale cache, or failed
read should be replaced with an invented successful zero balance.

The API also owns periodic work: market/exchange change polling (source defaults
1 second), network marker polling (5 seconds), push outbox flushing (5 seconds),
administrative notification observation (30 seconds), and archive-wallet refresh
(60 seconds). Some intervals are environment-configurable. These are source
defaults, not a measurement of every production override. Shared market reads
also coalesce marker checks in `market-events-model.mjs`. They are not extra
systemd services. Starting API and duplicating these jobs as separate scripts
would change the intended processing model.

### Wallet registrar

The browser saves its phrase locally before activation, then signs a bounded
challenge. The registrar validates the request, name, deployment scope and code
identities. A durable journal records preparation, sending and reconciliation.
Its Rust [`wallet_registrar`](../media-server/chain-push-watcher/src/bin/wallet_registrar.rs)
adapter uses a dedicated registrar signing key. PM5 must explicitly recognize
that role. It is separate from a contract-owner key and a user's wallet key.

The loopback service accepts the two POST routes `/v1/challenges` and
`/v1/registrations`. The browser gateway prefixes these with `/wallet-registrar`.
The registrar tick runs every 5 seconds. Journal phases include `queued`, `checking`, `prepared`, `sending`, `uncertain`,
`active`, `failed` and `blocked`; the state machine is in
[`service.cjs`](../media-server/wallet-registrar/service.cjs).

A normal startup requires an existing valid journal. Initialization is a
separate fresh-install action. An unknown result remains journaled for read-only
reconciliation; changing the request ID or deleting the journal is not recovery.
After a crash, investigate the exclusive lock and pending requests before restart.

### Chain watcher

The Rust watcher reads registered accounts and market activity using persistent
cursors. It sends facts and notifications to the API through authenticated
`/api/internal/chain-watcher/*` endpoints using `x-acki-watcher-secret`.
It keeps a versioned state journal and pending dispatch information so progress
and retry can be reconciled after interruption. API archive facts and notification
receipts provide additional deduplication. Retain both sides of this state.

`CHAIN_WATCHER_MODE=cursor` selects the supported mode. The endpoint and DApp
identities of native readers come from the network-specific build; changing
`CHAIN_WATCHER_SERVER_URL` only changes the API destination, not the blockchain.
The watcher does not decide market winners or sign user transfers.

### Settlement keeper

Once per minute the keeper reads contract events and chooses public maintenance
calls: `finalizeEvent`, `syncEvent`, or `continueAutoSettlement`. The decision
function `keeperAction` is independently testable. It limits work per cycle,
spaces timeout calls, and suppresses rapid repetition within a process.

The keeper generates a temporary signing identity on each start. It has no
owner authority and holds no user funds. These contract methods are public;
the contract pays the execution costs. Winner decisions and administrative
resolutions are separate authorized actions. Keeper restart safety depends on
contract settlement progress and claimed-position accounting, not its in-memory
recent-action map. See [payout authority](AUTHORITY_AND_PAYOUTS.md).

`KEEPER_DRY_RUN=1` computes proposed actions without sending. `KEEPER_ONCE=1`
performs one cycle. A dry run still reads the network. Browser push notifications
are handled by the API/watcher, not the keeper.

### Programs invoked on demand

These binaries are not additional always-running services:

| Helper | Invoker and purpose | Authority |
| --- | --- | --- |
| `wallet_registrar` | Registrar: validate context, prepare/submit activation and read receipts | Dedicated registrar role when signing |
| `financial_archive` | API: decode and verify operation/history data | No user signing key |
| `push_identity` | API: derive/validate wallet identity using public inputs | No user signing key |
| `pm5_snapshot` | Offline developer tooling: inspect/construct test accounts and messages | Not part of production request handling |

Entry points are under [`src/bin/`](../media-server/chain-push-watcher/src/bin/).
Names such as `wallet_template_rollout` and `wallet_resource_upgrade` denote
operator utilities, not automatic services. Do not run them as part of a build.

## Where data lives

Logical paths below are relative to a separately provisioned data root for each
network; production paths are not required to understand or reproduce the design.

| Location | Data and authoritative source | Recovery / backup implications |
| --- | --- | --- |
| Blockchain | Balances, wallet registry, events, stakes, ownership, configuration, settlement progress | Re-read from the correct account and DApp. Node-history retention can limit historical replay. A DB backup does not roll back the chain. |
| Browser encrypted vault | Encrypted wallet material, identity bindings, password-protected access | User recovery phrase restores the wallet identity; server databases cannot recover a lost phrase. |
| Browser operation journals | Signed message identities, reviewed terms and unresolved operations | Preserve during reconciliation. A phrase alone does not restore every pending local journal or preference. |
| Browser local preferences | Language, UI state, locally hidden transfer-history entries | Device-specific; not all preferences are synchronized. |
| `db/financial-archive.sqlite` | `scope`, `wallets`, `proofs`, `facts`, `participants`, `streams`, `gaps`; also access, agent and notification-related tables | Permanent financial facts and indexing continuity. Back up coherently; do not recreate an empty archive after loss. |
| `registrar/requests.sqlite` plus lock | Activation challenges, requests, phase history and deployment-scope metadata | Preserve for uncertain activation/replay protection. Use the registrar backup/recovery utilities. |
| `push/devices-v2.sqlite` | Registered devices, preferences, feed events, delivery receipts, reminders, durable push outbox | Not reconstructible in full from blockchain data; notification cleanup must not delete financial history. |
| `messages/_index/web-push.sqlite` | Browser push subscription/delivery storage | Separate from wallet funds and the permanent financial archive. |
| `community/community.sqlite` | Likes and favorite creators | Off-chain user state; requires backup to preserve it. |
| Watcher state JSON | Cursors, observed wallet/market state and pending dispatch | Preserve with archive/outbox continuity; do not reset to an empty recent window. |
| Private configuration | Registrar key, watcher shared secret, push keys, agent encryption key, AI credential | Provision privately and back up securely; never include in a source checkout or report. |
| Release directory | Static website, source runtime, SDK and helper binaries | Rebuildable from source, lockfiles and documented tools; preserve release identity for rollback. |

“Private” event access describes application-level participant filtering; it is
not a guarantee of cryptographic confidentiality from blockchain observers.
PM5 stores event fields on chain, and an observer can inspect public chain state
independently of the application's filtered screens. Do not place confidential
personal information in event text on the assumption that a private UI hides it.

The browser vault implementation is [`vault.js`](../web/src/core/vault.js).
Recovery of pending operations uses existing proof readers in
[`wallet-operation-recovery.js`](../web/src/core/wallet-operation-recovery.js),
not automatic re-signing. Table definitions are in their owning modules; this
map is not a substitute for schema-version checks.

The API binds the permanent archive to an exact HTTPS origin and DApp ID. It
refuses a mismatched scope or a missing production archive on normal startup.
Agent request contents are encrypted using `AGENT_STORAGE_KEY`; preserve the
matching key and DB together. Hash-only access tokens cannot recover the user's
wallet key. The AI-provider credential enables explanatory responses, not wallet
signing. The owner authorized one shared provider credential across the two
otherwise separate configurations; this is not a shared wallet or shared DB.

## Trace a user operation end to end

```mermaid
sequenceDiagram
    participant U as User/browser
    participant R as Registrar
    participant P as PM5 and new wallet
    U->>U: Generate phrase, encrypt and save locally
    U->>R: Challenge request with public identity
    R-->>U: Bounded challenge
    U->>R: Signed activation request
    R->>R: Save request and signed-message identity
    R->>P: Submit activation once; reconcile the same identity
    P-->>R: Recipient deployment and constructor evidence
    R-->>U: Active, failed or still unresolved
    U->>P: Read and validate the activated wallet
```

The phrase and password stay in the browser. `Active` must include a completed
constructor and matching identity, not just a contract code cell or HTTP 200.

| Action | Browser / contract path | Server's part | Completion evidence |
| --- | --- | --- | --- |
| Create event / private bet | `event-creation.js` prepares current terms; the unlocked wallet signs and forwards to PM5 | Shared reads, access checks, later indexing/signals | Recipient event/state and correct fee/deposit accounting |
| Stake | `public-bet.js` validates current event, currency, outcome and bounds; wallet forwards to PM5 | Refresh and history after the chain changes | Actual position, ownership and accepted amount |
| List / buy position | `secondary-market.js` checks current seller, position, price and commission | Shared listing views and verified history | Listing state, new owner, seller receipt/fee/refund as applicable |
| Announce / dispute / resolve | Authorized browser action to PM5; administrator decision requires its own authority | Feed, dispute views and subsequent keeper activity | Contract result/dispute state; result declaration alone is not a payout |
| Settle / refund | Contract accounting; keeper or user continues public settlement/claim paths | Observe/index receipts and signal refresh | Recipient credits and claimed/progress state, with exact balance deltas |
| Transfer | `wallet-transfers.js` prepares fresh balance/terms, saves signed identity and sends from the user wallet | Archive and incoming/outgoing signals | Recipient transaction and credited token amount |
| Exchange | `wallet-exchange.js` prepares the current pair/quote; user wallet forwards to ExchangeVault5 | Pair views and archived operation facts | Output token receipt or a verified refund, not only input debit |
| External agent action | Scoped request enters the agent gateway; unlocked browser reviews/executes through the same operation services | Grant checking, encrypted request/result storage and audit summaries | The same operation-specific receipt as an interactive action |

Implementation links: [event creation](../web/src/core/event-creation.js),
[public stakes](../web/src/core/public-bet.js),
[secondary market](../web/src/core/secondary-market.js),
[exchange](../web/src/core/wallet-exchange.js),
[operation recovery](../web/src/core/wallet-operation-recovery.js).
Use [APP_MAP.md](APP_MAP.md) to follow a screen command to its service and API.
Exact fund/fee formulas remain in [MONEY_FLOWS.md](MONEY_FLOWS.md).

For signed operations the common order is: read fresh state, prepare/review,
authorize locally, persist message identity, submit, and reconcile receipts.
A lost HTTP response does not authorize a new payment. Retrying delivery of the
same signed message differs from creating a newly signed operation. Notification
arrival is not the criterion for financial success.

## Failures and restart behavior

| Failure | Expected boundary and response |
| --- | --- |
| API unavailable | Shared reads, history/feed, assistant and agent gateway are affected. Contracts and existing funds remain on chain; do not infer that every UI action remains usable. |
| Registrar unavailable | New activations stop; existing wallet identity/funds are separate. Preserve its journal and reconcile uncertain requests. |
| Watcher unavailable | Observations/indexing/notifications lag. Preserve cursors and outbox state; resume/reconcile rather than discard pending batches. |
| Keeper unavailable | Automatic timeout/settlement progression can pause. Public contract methods remain available to eligible callers; the keeper does not own payout decisions. |
| Node timeout / HTTP 502 | Keep the last valid view marked stale and unresolved operations pending. Reconcile recipient evidence before creating another operation. |
| Push blocked or expired | The in-site feed and chain receipts are separate. Server push readiness does not prove delivery to an actual device. |
| Archive missing or scope mismatch | Fail closed. Restore a verified coherent backup; fresh-install initialization is not a recovery command. |
| New contract code / registrar identity | Compare code-cell hashes and scope; do not bypass code checks or silently rebind the journal. |

`GET /health` only confirms that the API process responds. It does not test chain
connectivity, balances, registrar readiness or payout delivery.
`GET /api/web-readiness` reports push configuration, agent-storage configuration
and runtime presence; these flags do not constitute an end-to-end test.

For a separate installation, startup, observability and recovery examples see
[DEPLOYMENT.md](DEPLOYMENT.md). Examples use placeholders and perform no actions
on the existing Mainnet or Shellnet servers.
