# Security and review

This is an experimental Mainnet application handling real funds. It has not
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

Historical fixture files contain public blockchain snapshots, addresses and
public keys. They do not contain wallet signing keys. Some fixtures intentionally
use public deterministic test signing material in code. Anyone can reproduce
that material. Never fund or reuse a fixture identity.

## Important trust boundaries

- Wallet passwords and phrases stay in the user's browser.
- Contract owner keys allow privileged upgrades and administration.
- An unlocked browser may execute actions requested by an authorized external agent.
- The operator controls the website served to users and API infrastructure.
- A result announcement, transaction submission and recipient payout are distinct
  events. A network timeout requires reconciliation before another payment.

See [contract authority](docs/CONTRACTS.md) and [known limitations](docs/STATUS.md).
