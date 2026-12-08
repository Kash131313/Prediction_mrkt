# Fictional PM5 fixture for offline review

[`synthetic-market.json`](../../web/tests/fixtures/synthetic-market.json) is
created from scratch by [generate-review-fixture.py](../../scripts/generate-review-fixture.py).
The generator reads only checked-in ABI, Solidity defaults and compiled TVC
files. It does not read the owner's historical account snapshot, server DBs,
private registry or signing keys, and it makes no network requests.

## What the example contains

- 31 fictional events so administrative paging covers 20 + 11 records.
- Fifteen patterned example wallet addresses and eight creator profiles.
- An unpublished private event (#1) to test participant-only reads.
- Public event #13 with six position owners: two on Yes and four on No.
  Their stakes sum to 2,080,000 raw USDC units, displayed as 2.08 USDC.
- English example names/titles and `example.invalid` source links.
- Illustrative constructor-default settings, not a copy of live market policy.

The fixture stores explicit readable `storage` and the binary-encoded `account`
used by the actual WASM getter/reader tests. Its account header uses the public
Mainnet market identifier expected by the offline reader. This binding tests
reader validation; the fixture is not that account's real state or a deployment.
It is a constructed reader-test fixture, not proof of a reachable deployment
history or a replacement for settlement-replay tests. No signing private key is
supplied. Never treat its balances, event IDs, owner
public key or wallet labels as network facts.

## Reproduce without blockchain access

Build the documented `pm5_snapshot` Rust helper first:

```sh
cargo build --locked --manifest-path media-server/chain-push-watcher/Cargo.toml --bin pm5_snapshot
python3 scripts/generate-review-fixture.py
python3 scripts/generate-review-fixture.py --check
```

Use `--helper /absolute/path/to/pm5_snapshot` for another build location.
`--check` regenerates into temporary local files and compares the expected JSON
without changing the committed fixture. Compilation may download pinned build
dependencies; fixture generation itself is fully offline.

Then build the browser engine and run `cd web && npm test` as described in
[BUILD.md](../../docs/BUILD.md). The nine test files formerly dependent on the
closed Mainnet snapshot now use this fixture. This retains real WASM decoding
and authorization/filtering checks rather than substituting successful mock
responses. These are offline checks, separate from the dated live Shellnet
acceptance reports.
