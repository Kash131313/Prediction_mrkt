//! Artificial finalized raw calls for the fixed private result methods.
use super::resolution_tests::private_result_fixture;
use super::*;
const CASES: &[&str] = &[
    "proposed",
    "proposed-service",
    "proposed-wrong-actor",
    "proposed-wrong-event",
    "proposed-wrong-winner",
    "proposed-duplicate",
    "proposed-announced",
    "proposed-pay",
    "announced",
    "wrong-event",
    "wrong-winner",
    "zero-end",
    "duplicate",
    "contradiction",
    "unchanged",
    "resolved",
    "resolved-chosen",
    "resolved-pay",
    "resolved-pay-aborted",
    "resolved-pay-no-credit",
    "resolved-pay-partial",
    "resolved-pay-token",
    "resolved-pay-preliminary",
    "cancel",
    "cancel-admin-timeout",
    "cancel-no-market",
    "cancel-mode",
    "rejected",
    "pm-failed",
    "wallet-failed",
    "call-token",
];
#[test]
fn private_result_requires_exact_actor_choice_and_all_finalized_credits() {
    for token in [1, 2, 3] {
        for confirm in [false, true] {
            for variant in CASES {
                let v = private_result_fixture(variant, token, confirm);
                let result = receipt(&v);
                let errors = [
                    "proposed-wrong-actor",
                    "proposed-wrong-event",
                    "proposed-wrong-winner",
                    "proposed-duplicate",
                    "proposed-announced",
                    "proposed-pay",
                    "wrong-event",
                    "wrong-winner",
                    "zero-end",
                    "duplicate",
                    "contradiction",
                    "resolved-pay-token",
                    "resolved-pay-preliminary",
                    "cancel-no-market",
                    "cancel-mode",
                    "call-token",
                ];
                if errors.contains(variant)
                    || (confirm && variant.starts_with("proposed"))
                    || (!confirm && *variant == "announced")
                {
                    assert!(result.is_err(), "{variant}/{confirm}");
                    continue;
                }
                let r = result.unwrap();
                let expected = match *variant {
                    "proposed" | "proposed-service" => "proposed",
                    "announced" => "cooling",
                    "cancel" | "cancel-admin-timeout" => "cancelled",
                    "rejected" | "pm-failed" | "wallet-failed" => "rejected",
                    "resolved-pay-no-credit" | "resolved-pay-partial" => "pending",
                    "resolved-chosen" | "resolved-pay" | "resolved-pay-aborted" if confirm => {
                        "resolved"
                    }
                    _ => "unchanged",
                };
                assert_eq!(r["entry"]["outcome"], expected, "{variant}/{confirm}");
            }
        }
    }
    let mut v = private_result_fixture("resolved-pay", 3, true);
    v["refunds"] = json!([]);
    let r = receipt(&v).unwrap();
    assert_eq!(r["entry"]["outcome"], "pending");
    assert_eq!(r["follow"].as_array().unwrap().len(), 2);
}
#[test]
fn private_result_metadata_cannot_cross_action_or_final_state_and_exports_fixtures() {
    let v = private_result_fixture("proposed", 3, false);
    for patch in [
        json!({"winner":0}),
        json!({"token_id":4}),
        json!({"confirm":"true"}),
        json!({"cooling_end":1}),
        json!({"refund_mode":1}),
        json!({"extra":true}),
    ] {
        let mut bad = v.clone();
        for (k, x) in patch.as_object().unwrap() {
            bad["entry"]["private_result"][k] = x.clone();
        }
        assert!(entry(&bad).is_err());
    }
    let mut bad = v.clone();
    bad["entry"]["private_result"] = Value::Null;
    assert!(entry(&bad).is_err());
    let mut bad = v.clone();
    bad["entry"]["resolution"] =
        json!({"token_id":3,"winner":2,"cooling_end":null,"refund_mode":null});
    assert!(entry(&bad).is_err());
    let proven = receipt(&v).unwrap();
    let mut bad = v.clone();
    bad["entry"] = proven["entry"].clone();
    bad["entry"]["private_result"]["confirm"] = json!(true);
    assert!(entry(&bad).is_err());
    if let Ok(path) = std::env::var("ASTRA_WEB_PRIVATE_RESULT_FIXTURES") {
        let fixtures: serde_json::Map<String, Value> = [false, true]
            .into_iter()
            .flat_map(|confirm| {
                CASES.iter().map(move |name| {
                    let mut v = private_result_fixture(name, 3, confirm);
                    v.as_object_mut().unwrap().remove("abi");
                    v.as_object_mut().unwrap().remove("pmAbi");
                    (
                        format!("{}/{name}", if confirm { "confirm" } else { "propose" }),
                        v,
                    )
                })
            })
            .collect();
        std::fs::write(path, serde_json::to_vec(&fixtures).unwrap()).unwrap();
    }
}
