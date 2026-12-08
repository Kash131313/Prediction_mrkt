# Shellnet implementation record

Completed on 8 December 2026 for release `20261208-shellnet-v2`.
This records the work already performed, not authorization to operate a clone.

- [x] Read the working Mainnet source and configuration without modifying it.
- [x] Diagnose the old failed activation, insufficient 0.05 VMSHELL reserve,
  lost temporary owner keys, settings differences and disabled exchange pairs.
- [x] Preserve the historical deployment privately; create new persistent,
  separate owner, multisig, registrar and test identities before transactions.
- [x] Deploy PM5-S, multisig, DappConfig and exchange; check constructors,
  ownership, DApp links and code-cell hashes, beyond account Active status.
- [x] Match market settings, all currency slots and all six exchange pairs.
- [x] Set the wallet activation reserve to 1.2 VMSHELL.
- [x] Build independent browser/WASM, API, registrar, watcher and keeper copies.
- [x] Provision separate persistent service state and publish the Shellnet site.
- [x] Verify wallet creation/recovery, transfers, all exchange directions,
  event/stakes, secondary sale, cancellation/refund, dispute and exact settlement.
- [x] Check restart without repeat payments and unchanged Mainnet process IDs.
- [x] Fund the fresh owner wallet and service contract gas reserves as requested.
- [x] Update local operator records privately and public deployment documentation.

Separate physical-device push delivery remains unverified. The complete settings
comparison succeeded; a later retry was interrupted by Mainnet HTTP 502.
See [current verification](IMPLEMENTATION_STATE.md) for evidence and limitations.
