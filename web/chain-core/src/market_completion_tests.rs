//! All data are artificial original finalized cells, without network.
use super::resolution_tests::completion_fixture;
use super::*;
const CASES: &[&str] = &[
    "resolved",
    "resolved-chosen",
    "resolved-wrong-event",
    "resolved-no-pay",
    "resolved-duplicate",
    "resolved-pay",
    "resolved-pay-no-credit",
    "resolved-pay-partial",
    "resolved-pay-aborted",
    "resolved-pay-token",
    "resolved-pay-preliminary",
    "cancel",
    "cancel-progress",
    "cancel-progress-zero",
    "cancel-mode",
    "cancel-no-market",
    "cancel-wrong-event",
    "cancel-pay",
    "cancel-pay-no-credit",
    "cancel-pay-partial",
    "cancel-pay-aborted",
    "cancel-pay-token",
    "cancel-pay-preliminary",
    "unchanged",
    "progress-only",
    "progress-invalid",
    "announced",
    "proposed",
    "rejected",
    "pm-failed",
    "wallet-failed",
    "call-token",
];
#[test]
fn completion_proves_exact_transition_mode_winner_and_every_credit() {
    for token in [1, 2, 3] {
        for route in [0, 1, 2, 4] {
            for variant in CASES {
                let v = completion_fixture(variant, token, route);
                let result = receipt(&v);
                let error = [
                    "resolved-wrong-event",
                    "resolved-no-pay",
                    "resolved-duplicate",
                    "resolved-pay-token",
                    "resolved-pay-preliminary",
                    "cancel-wrong-event",
                    "cancel-pay-token",
                    "cancel-pay-preliminary",
                    "progress-invalid",
                    "announced",
                    "proposed",
                    "call-token",
                ]
                .contains(variant)
                    || route == 0 && *variant == "resolved"
                    || [1, 4].contains(&route) && variant.starts_with("resolved")
                    || route != 0 && ["cancel-mode", "cancel-no-market"].contains(variant);
                if error {
                    assert!(result.is_err(), "{variant}/{route}/{token}");
                    continue;
                }
                let expected = if ["rejected", "pm-failed", "wallet-failed"].contains(variant) {
                    "rejected"
                } else if [
                    "resolved-pay-no-credit",
                    "resolved-pay-partial",
                    "cancel-pay-no-credit",
                    "cancel-pay-partial",
                    "progress-only",
                ]
                .contains(variant)
                    || route == 2 && ["cancel", "cancel-progress-zero"].contains(variant)
                    || [1, 4].contains(&route) && *variant == "unchanged"
                {
                    "pending"
                } else if variant.starts_with("resolved") {
                    if route == 0 {
                        "finalized"
                    } else {
                        "unchanged"
                    }
                } else if variant.starts_with("cancel") {
                    "cancelled"
                } else {
                    "unchanged"
                };
                assert_eq!(
                    result.unwrap()["entry"]["outcome"],
                    expected,
                    "{variant}/{route}/{token}"
                );
            }
        }
    }
}
#[test]
fn completion_metadata_is_exclusive_and_exports_synthetic_proofs() {
    for route in [0, 1, 2, 4] {
        let v = completion_fixture("unchanged", 3, route);
        let field = if route == 0 {
            "finalization"
        } else {
            "timeout"
        };
        for patch in [
            json!({"token_id":0}),
            json!({"refund_mode":1}),
            json!({"extra":true}),
        ] {
            let mut bad = v.clone();
            for (k, x) in patch.as_object().unwrap() {
                bad["entry"][field][k] = x.clone();
            }
            assert!(entry(&bad).is_err());
        }
        let mut bad = v.clone();
        bad["entry"][field] = Value::Null;
        assert!(entry(&bad).is_err());
        let mut bad = v.clone();
        bad["entry"][field][if route == 0 {
            "winner"
        } else {
            "expected_mode"
        }] = json!(3);
        assert!(entry(&bad).is_err());
        let mut bad = v.clone();
        bad["entry"]["dispute"] = json!({"token_id":3,"private_result":false,"refund_mode":null});
        assert!(entry(&bad).is_err());
    }
    if let Ok(path) = std::env::var("ASTRA_WEB_COMPLETION_FIXTURES") {
        let mut fixtures = serde_json::Map::new();
        for route in [0, 1, 2, 4] {
            for variant in CASES {
                let mut v = completion_fixture(variant, 3, route);
                v.as_object_mut().unwrap().remove("abi");
                v.as_object_mut().unwrap().remove("pmAbi");
                fixtures.insert(format!("{route}/{variant}"), v);
            }
        }
        std::fs::write(path, serde_json::to_vec(&fixtures).unwrap()).unwrap();
    }
}
