//! Synthetic public-pool proof cases; no network or real wallet.
use super::acceptance_tests::fixture_for;
use super::*;
const VARIANTS: &[&str] = &[
    "ok",
    "only-bet",
    "pm-failed",
    "wallet-failed",
    "call-amount",
    "owner",
    "event",
    "outcome",
    "amount",
    "pool",
    "duplicate",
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
];
#[test]
fn public_bet_requires_exact_public_position_and_proves_refund_credit() {
    for token in [1, 2, 3] {
        for variant in VARIANTS {
            let v = fixture_for(variant, token, true);
            let result = receipt(&v);
            if [
                "call-amount",
                "owner",
                "event",
                "outcome",
                "amount",
                "pool",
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
            let result = result.unwrap();
            let expected = if ["ok", "only-bet"].contains(variant) {
                "accepted"
            } else if ["refund", "refund-aborted", "refund-pm-failed", "bounced"].contains(variant)
            {
                "refunded"
            } else if *variant == "wallet-failed" {
                "rejected"
            } else {
                "pending"
            };
            assert_eq!(result["entry"]["outcome"], expected, "{variant}");
            assert_eq!(result["entry"]["bet"]["amount_nano"], "9007199254740993");
            assert!(result["entry"].get("acceptance").is_none());
            if expected == "accepted" {
                assert_eq!(result["entry"]["bet"]["bet_id"], "91");
            }
        }
        let mut v = fixture_for("refund", token, true);
        v["refunds"] = json!([]);
        let pending = receipt(&v).unwrap();
        assert_eq!(pending["entry"]["outcome"], "pending");
        assert_eq!(pending["follow"][0], pending["entry"]["bet"]["refund_id"]);
    }
}
#[test]
fn public_bet_route_is_unambiguous_and_can_export_artificial_fixtures() {
    let v = fixture_for("ok", 3, true);
    let mut bad = v.clone();
    bad["entry"]["acceptance"] = bad["entry"]["bet"].clone();
    assert!(entry(&bad).is_err());
    let mut bad = v.clone();
    bad["entry"]["bet"] = Value::Null;
    assert!(entry(&bad).is_err());
    if let Ok(path) = std::env::var("ASTRA_WEB_BET_FIXTURES") {
        let mut rows = serde_json::Map::new();
        for variant in VARIANTS {
            let mut value = fixture_for(variant, 3, true);
            value.as_object_mut().unwrap().remove("abi");
            value.as_object_mut().unwrap().remove("pmAbi");
            rows.insert((*variant).into(), value);
        }
        std::fs::write(path, serde_json::to_vec(&rows).unwrap()).unwrap();
    }
}
