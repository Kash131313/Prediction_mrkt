# Contributing to #4ALL

Start with [BUILD.md](docs/BUILD.md), [APP_MAP.md](docs/APP_MAP.md) and
[STATUS.md](docs/STATUS.md). Public review documentation is maintained in English.
The application supports both Russian and English UI text.

For a bug report, include the source commit, network, contract address and
code hash where applicable, reproduction steps, expected behavior, actual
behavior and sanitized logs. Use public transaction hashes when available.
Do not send signing keys or wallet recovery phrases.

Read [SERVER.md](docs/SERVER.md) for service/data boundaries and use the
[fictional fixture](examples/synthetic-market/README.md) for reproducible offline
review. Configuration templates are examples, not production access credentials.

Run relevant existing checks and explain their scope. Keep changes focused.
If screens, commands or API handlers change, update the manual map and regenerate
its automatic section with `node web/scripts/app-map.mjs`.

Deployment, Mainnet transactions and production administration need explicit
operator authorization. A source contribution does not authorize them. Prefer
local fixtures for tests. The owner will decide on repository-wide licensing
before making a general reuse/contribution license commitment.
