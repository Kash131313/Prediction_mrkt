//! Public artificial raw transactions only.
use super::acceptance_tests::fixture_route;
use super::*;
const VARIANTS: &[&str] = &[
    "ok",
    "excess",
    "all-excess",
    "missing",
    "pm-failed",
    "wallet-failed",
    "call-amount",
    "owner",
    "deadline",
    "private",
    "zero-id",
    "duplicate",
    "fee-trace",
    "unexpected-invitation",
    "refund",
    "refund-aborted",
    "refund-pm-failed",
    "bounced",
    "refund-no-credit",
    "refund-credit",
    "refund-preliminary",
    "refund-token",
    "refund-partial",
    "contradiction",
    "zero-ok",
    "zero-rejected",
    "zero-pm-failed",
];
#[test]
fn public_creation_needs_its_own_event_signal_and_exact_refund_credit() {
    for token in [1, 2, 3] {
        for variant in VARIANTS {
            let v = fixture_route(variant, token, false, true);
            let result = receipt(&v);
            if [
                "call-amount",
                "owner",
                "deadline",
                "private",
                "zero-id",
                "duplicate",
                "unexpected-invitation",
                "refund-preliminary",
                "refund-token",
                "refund-partial",
                "contradiction",
            ]
            .contains(variant)
            {
                assert!(result.is_err(), "{variant}");
                continue;
            }
            let r = result.unwrap();
            assert_eq!(
                r["entry"]["outcome"],
                if ["ok", "fee-trace", "zero-ok", "excess", "all-excess"].contains(variant) {
                    "created"
                } else if ["refund", "refund-aborted", "refund-pm-failed", "bounced"]
                    .contains(variant)
                {
                    "refunded"
                } else if ["wallet-failed", "zero-rejected", "zero-pm-failed"].contains(variant) {
                    "rejected"
                } else {
                    "pending"
                },
                "{variant}"
            );
            if r["entry"]["outcome"] == "created" {
                assert_eq!(r["entry"]["creation"]["created_event_id"], "91");
            }
            assert_eq!(r["entry"]["event_id"], "0");
            assert_eq!(
                r["entry"]["creation"]["amount_nano"],
                if ["zero-ok", "zero-rejected", "zero-pm-failed"].contains(variant) {
                    "0"
                } else {
                    "9007199254740993"
                }
            );
        }
    }
}
#[test]
fn creation_records_keep_only_public_digest_and_can_export_artificial_proofs() {
    let v = fixture_route("ok", 3, false, true);
    assert!(!v["entry"].to_string().contains("Synthetic"));
    let mut wrong = v.clone();
    wrong["entry"]["creation"]["payload_hash"] = json!("f".repeat(64));
    assert!(receipt(&wrong).is_err());
    let mut wrong = v.clone();
    wrong["entry"]["event_id"] = json!("73");
    assert!(entry(&wrong).is_err());
    if let Ok(path) = std::env::var("ASTRA_WEB_CREATION_FIXTURES") {
        let mut rows = serde_json::Map::new();
        for variant in VARIANTS {
            let mut v = fixture_route(variant, 3, false, true);
            v.as_object_mut().unwrap().remove("abi");
            v.as_object_mut().unwrap().remove("pmAbi");
            rows.insert((*variant).into(), v);
        }
        std::fs::write(path, serde_json::to_vec(&rows).unwrap()).unwrap();
    }
    if let Ok(path) = std::env::var("ASTRA_WEB_BATCH_CREATION_FIXTURES") {
        let mut rows = serde_json::Map::new();
        for token in [1, 2, 3] {
            for variant in ["ok", "refund", "pm-failed", "wallet-failed"] {
                let mut v = fixture_route(variant, token, false, true);
                v.as_object_mut().unwrap().remove("abi");
                v.as_object_mut().unwrap().remove("pmAbi");
                rows.insert(format!("{token}-{variant}"), v);
            }
        }
        std::fs::write(path, serde_json::to_vec(&rows).unwrap()).unwrap();
    }
}
