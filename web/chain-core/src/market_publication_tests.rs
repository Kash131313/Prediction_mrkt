//! No network, real wallet or spending. Exported cells use the same public
//! artificial signing key as the other market proof fixtures.
use super::acceptance_tests::publication_fixture;
use super::*;
const VARIANTS: &[&str] = &[
    "first",
    "second",
    "native-service",
    "pm-failed",
    "published-failed",
    "wallet-failed",
    "call-amount",
    "wrong-event",
    "duplicate-published",
    "unknown-signal",
    "refund",
    "refund-aborted",
    "refund-pm-failed",
    "bounced",
    "refund-no-credit",
    "refund-credit",
    "refund-token",
    "refund-partial",
    "refund-preliminary",
    "refund-published",
    "refund-sync",
    "refund-sync-credit",
    "refund-sync-preliminary",
    "refund-sync-partial",
    "refund-sync-trace",
];
#[test]
fn publication_proves_silent_first_approval_second_signal_and_all_refund_credits() {
    for token in [1, 2, 3] {
        for variant in VARIANTS {
            let v = publication_fixture(variant, token);
            let result = receipt(&v);
            if [
                "call-amount",
                "wrong-event",
                "duplicate-published",
                "unknown-signal",
                "refund-token",
                "refund-partial",
                "refund-preliminary",
                "refund-published",
                "refund-sync-preliminary",
            ]
            .contains(variant)
            {
                assert!(result.is_err(), "{variant}");
                continue;
            }
            let r = result.unwrap();
            let expected = if ["first", "second", "native-service"].contains(variant) {
                "approved"
            } else if *variant == "wallet-failed" {
                "rejected"
            } else if [
                "refund",
                "refund-aborted",
                "refund-pm-failed",
                "bounced",
                "refund-sync",
                "refund-sync-trace",
            ]
            .contains(variant)
            {
                "refunded"
            } else {
                "pending"
            };
            assert_eq!(r["entry"]["outcome"], expected, "{variant}");
            if expected == "approved" {
                assert_eq!(r["entry"]["publication"]["published"], *variant == "second");
            }
        }
    }
}
#[test]
fn publication_metadata_is_exclusive_strict_and_can_export_artificial_fixtures() {
    let v = publication_fixture("first", 3);
    for change in [
        json!({"amount_nano":"0"}),
        json!({"amount_nano":"01"}),
        json!({"token_id":4}),
        json!({"published":false}),
        json!({"refund_id":"bad"}),
        json!({"extra":true}),
    ] {
        let mut bad = v.clone();
        for (k, x) in change.as_object().unwrap() {
            bad["entry"]["publication"][k] = x.clone();
        }
        assert!(entry(&bad).is_err());
    }
    let mut bad = v.clone();
    bad["entry"]["publication"] = Value::Null;
    assert!(entry(&bad).is_err());
    let mut bad = v.clone();
    bad["entry"]["outcome"] = json!("rejected");
    bad["entry"]["execution"] = json!(true);
    bad["entry"]["call_id"] = json!("b".repeat(64));
    assert!(entry(&bad).is_err());
    let mut bad = v.clone();
    bad["entry"]["acceptance"] =
        json!({"token_id":3,"amount_nano":"1","outcome_index":1,"bet_id":null,"refund_id":null});
    assert!(entry(&bad).is_err());
    if let Ok(path) = std::env::var("ASTRA_WEB_PUBLICATION_FIXTURES") {
        let fixtures: serde_json::Map<String, Value> = VARIANTS
            .iter()
            .map(|variant| {
                let mut v = publication_fixture(variant, 3);
                v.as_object_mut().unwrap().remove("abi");
                v.as_object_mut().unwrap().remove("pmAbi");
                (variant.to_string(), v)
            })
            .collect();
        std::fs::write(path, serde_json::to_vec(&fixtures).unwrap()).unwrap();
    }
}
