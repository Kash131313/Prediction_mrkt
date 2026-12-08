# Security and review

The Mainnet application handles real funds; the separate Shellnet deployment
uses test tokens and independent wallets, contracts and state. The project has not
received an independent security audit. For a suspected vulnerability, contact
the repository owner privately through an existing direct channel. Never publish
recovery phrases, private keys, live gateway tokens or personal user data in an
issue. General bug reports can use synthetic inputs and public chain identifiers.

## Publication scope

The public repository begins with fresh history. Legacy application archives,
private operator records, local agent instructions and machine-specific deployment
automation are excluded. The owner requested deletion of the legacy remote
repository contents and history. No legacy backup is included in the publication.

The source was reviewed with a secret scanner and an additional comparison
against locally held private material. Scanner matches in synthetic test data
are documented narrowly in `.gitleaks.toml`. Automated scanning cannot establish
a security audit of the application's authorization or financial logic.

The original historical Mainnet snapshot includes wallet identities and history
and remains private. Public tests now use a fictional account constructed offline
from ABI fields and example values; its generator does not read private files or
access the network. See [fixture provenance](examples/synthetic-market/README.md).

The included historical fixture files contain public blockchain snapshots, addresses and
public keys. They do not contain wallet signing keys. Some fixtures intentionally
use public deterministic test signing material in code. Anyone can reproduce
that material. Never fund or reuse a fixture identity.

Shellnet material follows the same publication boundary. Its private operator
registry `Datafiles_shellnet.md`, `.secrets/`, `.deployment/`, wallet recovery
phrases, live credentials and service databases are excluded. Published reports
contain test account addresses and transaction identifiers. Funding snapshots
are dated observations. Local file paths in the failed parity retry are redacted.
Machine-specific live test/deployment scripts remain outside this publication.

## Important trust boundaries

- Wallet passwords and phrases stay in the user's browser.
- Contract owner keys allow privileged upgrades and administration.
- An unlocked browser may execute actions requested by an authorized external agent.
- The operator controls the website served to users and API infrastructure.
- A result announcement, transaction submission and recipient payout are distinct
  events. A network timeout requires reconciliation before another payment.

See [contract authority](docs/CONTRACTS.md) and [known limitations](docs/STATUS.md).
