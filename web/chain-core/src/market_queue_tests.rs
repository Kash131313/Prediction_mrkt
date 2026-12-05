//! Synthetic queue advancement proofs; no network.
use super::resolution_tests::completion_fixture;
use super::*;
const CASES: &[&str] = &[
    "progress-only",
    "progress-zero",
    "progress-invalid",
    "cancel-pay",
    "cancel-pay-aborted",
    "cancel-pay-no-credit",
    "cancel-pay-partial",
    "cancel-pay-token",
    "cancel-pay-preliminary",
    "cancel-pay-low-count",
    "cancel-pay-low-amount",
    "cancel-pay-no-progress",
    "announced",
    "resolved-chosen",
    "cancel",
    "proposed",
    "opened",
    "unchanged",
    "rejected",
    "pm-failed",
    "wallet-failed",
    "call-token",
];
#[test]
fn queue_requires_progress_total_and_every_exact_credit() {
    for token in [1, 2, 3] {
        for variant in CASES {
            let v = completion_fixture(variant, token, 8);
            let result = receipt(&v);
            if [
                "progress-zero",
                "progress-invalid",
                "cancel-pay-token",
                "cancel-pay-preliminary",
                "cancel-pay-low-count",
                "cancel-pay-low-amount",
                "announced",
                "resolved-chosen",
                "cancel",
                "proposed",
                "opened",
                "call-token",
            ]
            .contains(variant)
            {
                assert!(result.is_err(), "{variant}/{token}");
                continue;
            }
            let expected = match *variant {
                "progress-only" | "cancel-pay" | "cancel-pay-aborted" => "advanced",
                "cancel-pay-no-credit" | "cancel-pay-partial" | "cancel-pay-no-progress" => {
                    "pending"
                }
                "rejected" | "pm-failed" | "wallet-failed" => "rejected",
                _ => "unchanged",
            };
            let result = result.unwrap();
            assert_eq!(result["entry"]["outcome"], expected, "{variant}/{token}");
            if expected == "advanced" {
                assert_eq!(
                    result["entry"]["settlement"]["next_index"],
                    if *variant == "progress-only" {
                        "1"
                    } else {
                        "2"
                    }
                );
            }
        }
    }
}
#[test]
fn queue_metadata_and_saved_progress_cannot_be_substituted_and_exports() {
    let v = completion_fixture("progress-only", 3, 8);
    for patch in [
        json!({"start_index":"00"}),
        json!({"total":"0"}),
        json!({"token_id":4}),
        json!({"next_index":"1"}),
        json!({"extra":1}),
    ] {
        let mut bad = v.clone();
        for (k, x) in patch.as_object().unwrap() {
            bad["entry"]["settlement"][k] = x.clone();
        }
        assert!(entry(&bad).is_err());
    }
    for patch in [json!({"start_index":"1"}), json!({"total":"3"})] {
        let mut bad = v.clone();
        for (k, x) in patch.as_object().unwrap() {
            bad["entry"]["settlement"][k] = x.clone();
        }
        assert!(receipt(&bad).is_err());
    }
    let mut bad = v.clone();
    bad["entry"]["settlement"] = Value::Null;
    assert!(entry(&bad).is_err());
    let mut bad = v.clone();
    bad["entry"]["timeout"] = json!({"token_id":3,"expected_mode":2,"refund_mode":null});
    assert!(entry(&bad).is_err());
    if let Ok(path) = std::env::var("ASTRA_WEB_QUEUE_FIXTURES") {
        let mut fixtures = serde_json::Map::new();
        for variant in CASES {
            let mut v = completion_fixture(variant, 3, 8);
            v.as_object_mut().unwrap().remove("abi");
            v.as_object_mut().unwrap().remove("pmAbi");
            fixtures.insert(variant.to_string(), v);
        }
        std::fs::write(path, serde_json::to_vec(&fixtures).unwrap()).unwrap();
    }
}
