//! Uses the same artificial raw-call construction and transfer credits as
//! resolution tests, while signing only cancelEvent(eventId).
use super::resolution_tests::cancellation_fixture;
use super::*;
const CASES: &[&str] = &[
    "cancel-own",
    "cancel-pay-own",
    "cancel",
    "cancel-pay",
    "cancel-pay-aborted",
    "cancel-pay-no-credit",
    "cancel-pay-partial",
    "cancel-pay-token",
    "cancel-pay-preliminary",
    "cancel-mode",
    "cancel-no-market",
    "cancel-wrong-event",
    "announced",
    "unchanged",
    "resolved",
    "rejected",
    "pm-failed",
    "wallet-failed",
    "call-token",
    "contradiction",
];
#[test]
fn cancellation_proves_only_its_own_mode_and_all_emitted_credits() {
    for token in [1, 2, 3] {
        for expected in [3, 4] {
            for variant in CASES {
                let v = cancellation_fixture(variant, token, expected);
                let result = receipt(&v);
                if [
                    "cancel-pay-token",
                    "cancel-pay-preliminary",
                    "cancel-mode",
                    "cancel-no-market",
                    "cancel-wrong-event",
                    "announced",
                    "call-token",
                    "contradiction",
                ]
                .contains(variant)
                {
                    assert!(result.is_err(), "{variant}/{expected}");
                    continue;
                }
                let result = result.unwrap();
                let outcome = match *variant {
                    "unchanged" | "resolved" => "unchanged",
                    "rejected" | "pm-failed" | "wallet-failed" => "rejected",
                    "cancel-pay-no-credit" | "cancel-pay-partial" => "pending",
                    _ => "cancelled",
                };
                assert_eq!(result["entry"]["outcome"], outcome, "{variant}/{expected}");
                if outcome == "cancelled" {
                    assert_eq!(
                        result["entry"]["cancellation"]["refund_mode"],
                        if ["cancel-own", "cancel-pay-own"].contains(variant) {
                            expected
                        } else {
                            1
                        }
                    );
                }
            }
        }
    }
    let mut v = cancellation_fixture("cancel-pay-own", 3, 4);
    v["refunds"] = json!([]);
    let r = receipt(&v).unwrap();
    assert_eq!(r["entry"]["outcome"], "pending");
    assert_eq!(r["follow"].as_array().unwrap().len(), 2);
}
#[test]
fn cancellation_metadata_and_final_results_are_strict_and_exportable() {
    let v = cancellation_fixture("cancel-own", 3, 3);
    for patch in [
        json!({"token_id":0}),
        json!({"expected_mode":6}),
        json!({"refund_mode":3}),
        json!({"unknown":1}),
    ] {
        let mut bad = v.clone();
        for (k, x) in patch.as_object().unwrap() {
            bad["entry"]["cancellation"][k] = x.clone();
        }
        assert!(entry(&bad).is_err());
    }
    let mut bad = v.clone();
    bad["entry"]["cancellation"] = Value::Null;
    assert!(entry(&bad).is_err());
    let mut bad = v.clone();
    bad["entry"]["resolution"] =
        json!({"token_id":3,"winner":2,"cooling_end":null,"refund_mode":null});
    assert!(entry(&bad).is_err());
    let result = receipt(&v).unwrap();
    let mut changed = v.clone();
    changed["entry"] = result["entry"].clone();
    changed["entry"]["cancellation"]["refund_mode"] = json!(1);
    assert!(receipt(&changed).is_err());
    if let Ok(path) = std::env::var("ASTRA_WEB_CANCELLATION_FIXTURES") {
        let fixtures: serde_json::Map<String, Value> = [3u8, 4]
            .into_iter()
            .flat_map(|mode| {
                CASES.iter().map(move |name| {
                    let mut v = cancellation_fixture(name, 3, mode);
                    v.as_object_mut().unwrap().remove("abi");
                    v.as_object_mut().unwrap().remove("pmAbi");
                    (format!("{mode}/{name}"), v)
                })
            })
            .collect();
        std::fs::write(path, serde_json::to_vec(&fixtures).unwrap()).unwrap();
    }
}
