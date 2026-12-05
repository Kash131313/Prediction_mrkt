//! Synthetic original signed calls; no network.
use super::resolution_tests::dispute_fixture;
use super::*;
const CASES: &[&str] = &[
    "opened",
    "opened-wrong-event",
    "opened-wrong-actor",
    "opened-duplicate",
    "opened-rejected",
    "announced",
    "proposed",
    "unchanged",
    "resolved",
    "cancel",
    "cancel-admin-timeout",
    "cancel-no-market",
    "rejected",
    "pm-failed",
    "wallet-failed",
    "call-token",
    "resolved-pay",
    "resolved-pay-no-credit",
    "resolved-pay-partial",
    "resolved-pay-aborted",
    "resolved-pay-token",
    "resolved-pay-preliminary",
];
#[test]
fn disputes_prove_only_exact_opener_event_and_finalized_race_credits() {
    for token in [1, 2, 3] {
        for private in [false, true] {
            for variant in CASES {
                let v = dispute_fixture(variant, token, private);
                let result = receipt(&v);
                if [
                    "opened-wrong-event",
                    "opened-wrong-actor",
                    "opened-duplicate",
                    "opened-rejected",
                    "announced",
                    "proposed",
                    "cancel-no-market",
                    "call-token",
                    "resolved-pay-token",
                    "resolved-pay-preliminary",
                ]
                .contains(variant)
                {
                    assert!(result.is_err(), "{variant}/{private}");
                    continue;
                }
                let expected = match *variant {
                    "opened" => "opened",
                    "cancel" | "cancel-admin-timeout" => "cancelled",
                    "rejected" | "pm-failed" | "wallet-failed" => "rejected",
                    "unchanged" | "resolved-pay-no-credit" | "resolved-pay-partial" => "pending",
                    _ => "unchanged",
                };
                assert_eq!(
                    result.unwrap()["entry"]["outcome"],
                    expected,
                    "{variant}/{private}"
                );
            }
        }
    }
}
#[test]
fn dispute_metadata_is_strict_and_exports_synthetic_fixtures() {
    let v = dispute_fixture("opened", 3, false);
    for patch in [
        json!({"token_id":0}),
        json!({"private_result":"true"}),
        json!({"refund_mode":1}),
        json!({"extra":true}),
    ] {
        let mut bad = v.clone();
        for (k, x) in patch.as_object().unwrap() {
            bad["entry"]["dispute"][k] = x.clone();
        }
        assert!(entry(&bad).is_err());
    }
    let mut bad = v.clone();
    bad["entry"]["dispute"] = Value::Null;
    assert!(entry(&bad).is_err());
    let mut bad = v.clone();
    bad["entry"]["resolution"] =
        json!({"token_id":3,"winner":2,"cooling_end":null,"refund_mode":null});
    assert!(entry(&bad).is_err());
    if let Ok(path) = std::env::var("ASTRA_WEB_DISPUTE_FIXTURES") {
        let mut fixtures = serde_json::Map::new();
        for private in [false, true] {
            for variant in CASES {
                let mut v = dispute_fixture(variant, 3, private);
                v.as_object_mut().unwrap().remove("abi");
                v.as_object_mut().unwrap().remove("pmAbi");
                fixtures.insert(
                    format!("{}/{variant}", if private { "private" } else { "public" }),
                    v,
                );
            }
        }
        std::fs::write(path, serde_json::to_vec(&fixtures).unwrap()).unwrap();
    }
}
