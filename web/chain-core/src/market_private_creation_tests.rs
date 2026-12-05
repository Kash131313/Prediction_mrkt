//! Artificial proof cases; no production wallet, network or submission.
use super::acceptance_tests::private_fixture;
use super::*;
const VARIANTS: &[&str] = &[
    "ok",
    "reverse",
    "changed-stake",
    "fee-zero",
    "no-event",
    "no-position",
    "no-fee",
    "bad-fee",
    "fee-event",
    "fee-token",
    "duplicate-fee",
    "duplicate-position",
    "position-owner",
    "position-outcome",
    "position-event",
    "pool",
    "owner",
    "private",
    "deadline",
    "duplicate",
    "pm-failed",
    "wallet-failed",
    "call-amount",
    "refund",
    "refund-aborted",
    "refund-pm-failed",
    "bounced",
    "refund-no-credit",
    "refund-credit",
    "refund-partial",
    "refund-token",
    "refund-preliminary",
];
#[test]
fn private_creation_proves_event_position_stake_fee_and_refunds_for_every_token() {
    for token in [1, 2, 3] {
        for variant in VARIANTS {
            let v = private_fixture(variant, token);
            let result = receipt(&v);
            if [
                "no-fee",
                "bad-fee",
                "fee-event",
                "fee-token",
                "duplicate-fee",
                "duplicate-position",
                "position-owner",
                "position-outcome",
                "position-event",
                "pool",
                "owner",
                "private",
                "deadline",
                "duplicate",
                "call-amount",
                "refund-partial",
                "refund-token",
                "refund-preliminary",
            ]
            .contains(variant)
            {
                assert!(result.is_err(), "{variant}");
                continue;
            }
            let r = result.unwrap();
            let expected = if ["ok", "reverse", "changed-stake", "fee-zero"].contains(variant) {
                "created"
            } else if ["refund", "refund-aborted", "refund-pm-failed", "bounced"].contains(variant)
            {
                "refunded"
            } else if *variant == "wallet-failed" {
                "rejected"
            } else {
                "pending"
            };
            assert_eq!(r["entry"]["outcome"], expected, "{variant}");
            if expected == "created" {
                assert_eq!(r["entry"]["creation"]["created_event_id"], "91");
                assert_eq!(r["entry"]["creation"]["private_bet"]["bet_id"], "115");
                assert_eq!(
                    r["entry"]["creation"]["private_bet"]["actual_stake_nano"],
                    (if *variant == "changed-stake" {
                        9_007_199_254_740_984u128
                    } else if *variant == "fee-zero" {
                        9_007_199_254_740_993
                    } else {
                        9_007_199_254_740_985
                    })
                    .to_string()
                );
            }
        }
    }
}
#[test]
fn private_metadata_does_not_store_private_text_and_can_export_public_artificial_proofs() {
    let v = private_fixture("ok", 3);
    assert!(!v["entry"].to_string().contains("Synthetic"));
    for key in ["opponent", "creator_outcome", "stake_nano"] {
        let mut bad = v.clone();
        bad["entry"]["creation"]["private_bet"][key] = json!("invalid");
        assert!(entry(&bad).is_err());
    }
    let mut bad = v.clone();
    bad["entry"]["creation"]["private_bet"] = Value::Null;
    assert!(entry(&bad).is_err());
    if let Ok(path) = std::env::var("ASTRA_WEB_PRIVATE_CREATION_FIXTURES") {
        let mut rows = serde_json::Map::new();
        for variant in VARIANTS {
            let mut v = private_fixture(variant, 3);
            v.as_object_mut().unwrap().remove("abi");
            v.as_object_mut().unwrap().remove("pmAbi");
            rows.insert((*variant).into(), v);
        }
        std::fs::write(path, serde_json::to_vec(&rows).unwrap()).unwrap();
    }
}
