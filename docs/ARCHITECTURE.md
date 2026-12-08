# Architecture

The diagrams below describe the shared application with Mainnet identifiers.
Shellnet uses separate contracts, WASM, services and storage through the
[isolated build](../shellnet/README.md); Mainnet source is read without modification.

```mermaid
flowchart LR
    User[User] --> Web[Browser application]
    Web --> Vault[Encrypted local wallet]
    Web --> API[4all-media API]
    Web --> Chain[Acki Nacki Mainnet]
    API --> Chain
    Watcher[Chain notification watcher] --> Chain
    Watcher --> API
    Registrar[Wallet registrar] --> PM5[PredictionMarketV5]
    Keeper[Settlement keeper] --> PM5
    Chain --- PM5
    PM5 --- Wallet[PrivateNoteV3 wallets]
    Wallet --- Exchange[ExchangeVault5]
```

The complete process catalog, helper/daemon distinction, storage map, request
flows and failure behavior are in [SERVER.md](SERVER.md).

## Browser and wallet

The browser creates or restores a PrivateNoteV3 wallet from a name and a 12-word
phrase, derives the address, and encrypts local wallet material with a password.
The phrase and password are not sent to the API. A user-approved action is signed
in the browser. The browser Rust/WASM module decodes chain state, prepares
messages and validates receipts. UI code supports Russian and English.

`web/src/generated/app/` contains the embedded application's screens.
`web/src/native-wallet-ui.js` provides the top-level wallet and home screens.
The iframe bridge and command lists connect these parts. See [APP_MAP.md](APP_MAP.md).

## API and server workers

| Service | Responsibility |
| --- | --- |
| `4all-media` | Shared market snapshots, archive, notification feed, push delivery, community state, assistant and agent gateway |
| `acki-chain-push-watcher` | Chain observation and notification facts |
| `4all-wallet-registrar` | User-authorized named-wallet activation through PM5 |
| `4all-keeper` | Finalization, timeout synchronization and continuation of batched settlement |

The API uses workers and the browser chain core under a server-side `runtime/web`
copy to decode market state. Server configuration and databases are operator
inputs and are excluded from this repository. OpenAI assistant access and browser
push delivery need separately generated service credentials.

The browser primarily refreshes from market and wallet SSE signals. A periodic
foreground poll provides recovery. Market catalog reads share a server account
snapshot. Actions that prepare a signature re-read chain state.

The financial archive indexes wallet operations. The feed and push delivery
settings are separate. A missing browser push is not evidence that an operation
failed. Public result notifications target current position owners except the
public event's creator. New secondary listings notify registered recipients
except the seller.

## Blockchain and fees

PM5, user wallets and the exchange operate in the market DApp. The DApp identifier
is the PM5 address without `0:`. A DappConfig pays network costs for this group.
NACKL, SHELL and USDC are supported event currencies. Amounts use integer raw
units. NACKL/SHELL have nine decimal places and USDC has six.

A user's wallet forwards approved market/exchange calls. Transfers use wallet
withdrawal methods. PM5 tracks position ownership and performs settlement.
Ordinary network token transfers can fund a #4ALL wallet from another DApp.

## Agent gateway

External assistants use the MCP gateway with explicit scopes. The user's open,
unlocked browser executes authorized requests. Automatic mode can approve money
operations within the selected scopes. Gateway tokens and browser authorization
therefore need separate review. The built-in explanatory assistant has no access
to the wallet signing keys.
