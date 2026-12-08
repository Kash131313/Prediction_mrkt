# Shellnet contract artifacts

This directory contains only test-network contract sources and artifacts.

- `PredictionMarketV5Shellnet.sol` is the Shellnet PM5 variant.
- `PredictionMarketV5Shellnet.abi.json` is the matching ABI; it includes the
  Shellnet-only `createDappConfig` method used during deployment.
- `PrivateNoteV3-resource.tvc` is the current creation/upgrade template for new
  Shellnet wallets.
- `PrivateNoteV3.tvc` is the legacy bundled template kept for identity checks.
- `ExchangeVault5` and DappConfig artifacts are copied from the verified project
  artifacts. Current public addresses, DApp IDs and executable hashes are in
  [deployment-manifest.json](../deployment-manifest.json). Signing material is
  held separately and is never published.
- `DappRoot.abi.json` and `GiverV3.abi.json` describe Shellnet system calls.

To compile PM5-S locally (no network operations), run from the repository root:

```sh
mkdir -p /tmp/4all-shellnet-contract-build
./tools/sold --tvm-version gosh shellnet/contracts/PredictionMarketV5Shellnet.sol -o /tmp/4all-shellnet-contract-build
```

Use the compiler prerequisites in the project build documentation. An Active
account alone does not prove that its constructor completed or that payouts
arrived; see the acceptance reports.
