//! Artificial raw-cell fixtures only; this module is excluded from production.
use super::tests::{json_cell, transaction, ABI, PM_ABI, WALLET};
use super::*;
use ed25519_dalek::{Signer, SigningKey};
use tvm_block::{
    AccountStatus, CurrencyCollection, ExtOutMessageHeader, InternalMessageHeader, MsgAddressExt,
    TrComputePhaseVm, TrCreditPhase, TransactionDescrOrdinary,
};
use tvm_types::{BuilderData, IBitstring};
const AMOUNT: u128 = 9_007_199_254_740_993;
fn event(name: &str, values: Vec<Token>) -> Message {
    let abi = Contract::load(PM_ABI.as_bytes()).unwrap();
    let e = abi.event(name).unwrap();
    let mut prefix = BuilderData::new();
    prefix.append_u32(e.get_id()).unwrap();
    let body = TokenValue::pack_values_into_chain(&values, vec![prefix.into()], &e.abi_version)
        .unwrap()
        .into_cell()
        .unwrap();
    let mut m = Message::with_ext_out_header(ExtOutMessageHeader::with_addresses(
        PM.parse().unwrap(),
        MsgAddressExt::AddrNone,
    ));
    m.set_body(SliceData::load_cell(body).unwrap());
    m
}
fn number(name: &str, value: u128, bits: usize) -> Token {
    Token::new(name, TokenValue::Uint(Uint::new(value, bits)))
}
fn address(name: &str, value: &str) -> Token {
    Token::new(name, TokenValue::Address(value.parse().unwrap()))
}
fn fixture(variant: &str, token: u32) -> Value {
    fixture_for(variant, token, false)
}
pub(super) fn fixture_for(variant: &str, token: u32, public: bool) -> Value {
    fixture_route(variant, token, public, false)
}
pub(super) fn fixture_route(variant: &str, token: u32, public: bool, creation: bool) -> Value {
    fixture_kind(variant, token, public, creation, false, false)
}
pub(super) fn private_fixture(variant: &str, token: u32) -> Value {
    fixture_kind(variant, token, false, true, true, false)
}
pub(super) fn publication_fixture(variant: &str, token: u32) -> Value {
    fixture_kind(variant, token, false, false, false, true)
}
fn fixture_kind(
    variant: &str,
    token: u32,
    public: bool,
    creation: bool,
    private: bool,
    publication: bool,
) -> Value {
    let seed: [u8; 32] =
        hex::decode("5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc1")
            .unwrap()
            .try_into()
            .unwrap();
    let key = SigningKey::from_bytes(&seed);
    let mut v = json!({"abi":ABI,"pmAbi":PM_ABI,"address":WALLET,"publicKey":hex::encode(key.verifying_key().to_bytes()),
        "eventId":"73","nowMs":1800000000123u64,"acceptance":{"token_id":token,"amount_nano":AMOUNT.to_string(),"outcome_index":2,"bet_id":null,"refund_id":null}});
    if public {
        v["bet"] = v["acceptance"].clone();
        v.as_object_mut().unwrap().remove("acceptance");
    }
    if publication {
        v.as_object_mut().unwrap().remove("acceptance");
        v["publication"] = json!({"token_id":token,"amount_nano":AMOUNT.to_string(),"refund_id":null,"published":null});
    }
    if creation {
        v.as_object_mut().unwrap().remove("acceptance");
        v.as_object_mut().unwrap().remove("bet");
        v["eventId"] = json!("0");
        v["creation"] = json!({"token_id":token,"amount_nano":if ["zero-ok","zero-rejected","zero-pm-failed"].contains(&variant){ "0".into() }else{AMOUNT.to_string()},"draft":{"title":"Synthetic event", "outcomes":["Yes","No"],"category":"other","source":"https://example.org/result","conditions":"Synthetic conditions", "bettingDeadline":1800000300u32,"deadline":1800000600u32,"tokenId":token,"wantsFee":true}});
    }
    if private {
        v["creation"]["draft"]["category"] = json!("private");
        v["creation"]["draft"]["wantsFee"] = json!(false);
        v["creation"]["draft"]["privateBet"] = json!({"opponent":format!("0:{}","b".repeat(64)),"creatorOutcome":2,"stakeNano":(AMOUNT-8).to_string()});
    }
    let hash = hex::decode(prepare(&v).unwrap()["hashToSign"].as_str().unwrap()).unwrap();
    v["signature"] = json!(hex::encode(key.sign(&hash).to_bytes()));
    let prepared = attach(&v).unwrap();
    let e: Entry = serde_json::from_value(prepared["entry"].clone()).unwrap();
    let root = cell(prepared["body"].as_str().unwrap()).unwrap();
    let external = Message::construct_from_cell(root.clone()).unwrap();
    let mut funds = CurrencyCollection::with_grams(1_000_000);
    funds
        .set_other(
            token,
            if creation && ["zero-ok", "zero-rejected", "zero-pm-failed"].contains(&variant) {
                0
            } else if variant == "call-amount" {
                AMOUNT - 1
            } else {
                AMOUNT
            },
        )
        .unwrap();
    let mut header =
        InternalMessageHeader::with_addresses(WALLET.parse().unwrap(), PM.parse().unwrap(), funds);
    header.bounce = true;
    let mut call = Message::with_int_header(header);
    call.set_body(SliceData::load_cell(payload(&v, &e).unwrap()).unwrap());
    let placed = event(
        "BetPlaced",
        vec![
            number("betId", 91, 64),
            number("eventId", if variant == "event" { 74 } else { 73 }, 64),
            address("owner", if variant == "owner" { PM } else { WALLET }),
            number("outcome", if variant == "outcome" { 1 } else { 2 }, 8),
            number(
                "amount",
                if variant == "amount" {
                    AMOUNT - 1
                } else {
                    AMOUNT
                },
                128,
            ),
            number(
                "poolKind",
                if public ^ (variant == "pool") { 2 } else { 1 },
                8,
            ),
        ],
    );
    let accepted = event(
        "InvitationAccepted",
        vec![
            number("id", 73, 64),
            address("opponent", WALLET),
            number("stake", AMOUNT, 128),
        ],
    );
    let is_refund =
        variant.starts_with("refund") || variant == "bounced" || variant == "contradiction";
    let mut outputs = if is_refund || variant == "pm-failed" {
        vec![]
    } else {
        if public {
            vec![placed.clone()]
        } else {
            vec![placed.clone(), accepted.clone()]
        }
    };
    if creation && !is_refund && variant != "pm-failed" {
        outputs = vec![event(
            "EventCreated",
            vec![
                number("id", if variant == "zero-id" { 0 } else { 91 }, 64),
                address("creator", if variant == "owner" { PM } else { WALLET }),
                Token::new(
                    "isPrivate",
                    TokenValue::Bool(private ^ (variant == "private")),
                ),
                number(
                    "deadline",
                    if variant == "deadline" {
                        1800000601
                    } else {
                        1800000600
                    },
                    32,
                ),
            ],
        )];
        if variant == "missing" || variant == "zero-pm-failed" {
            outputs.clear();
        }
        if variant == "zero-rejected" {
            outputs = vec![event(
                "OperationRejected",
                vec![address("user", WALLET), number("reason", 130, 16)],
            )];
        }
        if variant == "duplicate" {
            outputs.push(outputs[0].clone());
        }
        if ["excess", "all-excess"].contains(&variant) {
            let mut money = CurrencyCollection::with_grams(10000);
            money
                .set_other(token, if variant == "excess" { 1 } else { AMOUNT })
                .unwrap();
            outputs.push(Message::with_int_header(
                InternalMessageHeader::with_addresses(
                    PM.parse().unwrap(),
                    WALLET.parse().unwrap(),
                    money,
                ),
            ));
        }
        if variant == "fee-trace" {
            outputs.push(event(
                "MarketPaymentsV1",
                vec![
                    number("eventId", 91, 64),
                    number("tokenId", token.into(), 32),
                    Token::new(
                        "payments",
                        TokenValue::Array(ParamType::Tuple(vec![]), vec![]),
                    ),
                ],
            ));
        }
    }
    if private && !is_refund && variant != "pm-failed" && variant != "wallet-failed" {
        let amount = if variant == "changed-stake" {
            AMOUNT - 9
        } else if variant == "fee-zero" {
            AMOUNT
        } else {
            AMOUNT - 8
        };
        let position = event(
            "BetPlaced",
            vec![
                number("betId", 115, 64),
                number(
                    "eventId",
                    if variant == "position-event" { 92 } else { 91 },
                    64,
                ),
                address(
                    "owner",
                    if variant == "position-owner" {
                        PM
                    } else {
                        WALLET
                    },
                ),
                number(
                    "outcome",
                    if variant == "position-outcome" { 1 } else { 2 },
                    8,
                ),
                number("amount", amount, 128),
                number("poolKind", if variant == "pool" { 2 } else { 1 }, 8),
            ],
        );
        let make_fee = |amount: u128| {
            event(
                "MarketPaymentsV1",
                vec![
                    number("eventId", if variant == "fee-event" { 92 } else { 91 }, 64),
                    number(
                        "tokenId",
                        if variant == "fee-token" {
                            if token == 3 {
                                1
                            } else {
                                3
                            }
                        } else {
                            token
                        }
                        .into(),
                        32,
                    ),
                    Token::new(
                        "payments",
                        TokenValue::Array(
                            ParamType::Tuple(vec![]),
                            vec![TokenValue::Tuple(vec![
                                number("kind", 12, 8),
                                number("refundMode", 0, 8),
                                number("betId", 0, 64),
                                address("recipient", PM),
                                number("amount", amount, 128),
                            ])],
                        ),
                    ),
                ],
            )
        };
        if variant != "no-position" {
            outputs.insert(0, position.clone());
        }
        if variant != "fee-zero" && variant != "no-fee" {
            outputs.push(make_fee(if variant == "bad-fee" {
                1
            } else {
                AMOUNT - amount
            }));
        }
        if variant == "duplicate-position" {
            outputs.push(position);
        }
        if variant == "duplicate-fee" {
            outputs.push(make_fee(AMOUNT - amount));
        }
        if variant == "no-event" {
            outputs.retain(|m| {
                Contract::load(PM_ABI.as_bytes())
                    .unwrap()
                    .event("EventCreated")
                    .unwrap()
                    .decode_input(
                        SliceData::load_cell(m.body().unwrap().into_cell()).unwrap(),
                        false,
                    )
                    .is_err()
            });
        }
        if variant == "reverse" {
            outputs.reverse();
        }
    }
    if variant == "unexpected-invitation" {
        outputs.push(accepted);
    }
    if variant == "only-bet" && !public {
        outputs.pop();
    }
    if variant == "only-accepted" {
        outputs.remove(0);
    }
    if variant == "duplicate" && !creation {
        outputs.push(placed.clone());
    }
    if variant == "reverse" {
        outputs.reverse();
    }
    let mut refunds = vec![];
    if is_refund {
        let mut money = CurrencyCollection::with_grams(10000);
        money
            .set_other(
                if variant == "refund-token" {
                    if token == 3 {
                        1
                    } else {
                        3
                    }
                } else {
                    token
                },
                if variant == "refund-partial" {
                    AMOUNT - 1
                } else {
                    AMOUNT
                },
            )
            .unwrap();
        let mut h = InternalMessageHeader::with_addresses(
            PM.parse().unwrap(),
            WALLET.parse().unwrap(),
            money.clone(),
        );
        h.bounced = variant == "bounced";
        let payment = Message::with_int_header(h);
        let mut credit = money;
        if variant == "refund-credit" {
            credit.set_other(token, AMOUNT - 1).unwrap();
        }
        let mut tx = Transaction::with_address_and_status(
            SliceData::from_string(&WALLET[2..]).unwrap(),
            AccountStatus::AccStateActive,
        );
        tx.write_in_msg(Some(&payment)).unwrap();
        let compute = variant != "refund-aborted";
        tx.write_description(&TransactionDescr::Ordinary(TransactionDescrOrdinary {
            aborted: !compute,
            compute_ph: TrComputePhase::Vm(TrComputePhaseVm {
                success: compute,
                ..Default::default()
            }),
            credit_ph: if variant == "refund-no-credit" {
                None
            } else {
                Some(TrCreditPhase::with_params(None, credit))
            },
            ..Default::default()
        }))
        .unwrap();
        let mut reply = json_cell(&payment.serialize().unwrap());
        let mut raw = json_cell(&tx.serialize().unwrap());
        raw["status_name"] = json!(if variant == "refund-preliminary" {
            "Preliminary"
        } else {
            "Finalized"
        });
        reply["dst_transaction"] = raw;
        refunds.push(reply);
        outputs.push(payment);
        if variant == "contradiction" {
            outputs.push(placed.clone());
            outputs.push(event(
                "InvitationAccepted",
                vec![
                    number("id", 73, 64),
                    address("opponent", WALLET),
                    number("stake", AMOUNT, 128),
                ],
            ));
        }
        if variant != "bounced" && !variant.starts_with("refund-sync") {
            outputs.push(event(
                "OperationRejected",
                vec![address("user", WALLET), number("reason", 165, 16)],
            ));
        }
    }
    if publication {
        if !is_refund {
            outputs = vec![];
            if [
                "second",
                "wrong-event",
                "duplicate-published",
                "published-failed",
            ]
            .contains(&variant)
            {
                outputs.push(event(
                    "PrivateBetPublished",
                    vec![number(
                        "id",
                        if variant == "wrong-event" { 74 } else { 73 },
                        64,
                    )],
                ));
                if variant == "duplicate-published" {
                    outputs.push(outputs[0].clone());
                }
            }
            if variant == "unknown-signal" {
                outputs.push(placed.clone());
            }
            if variant == "native-service" {
                outputs.push(Message::with_int_header(
                    InternalMessageHeader::with_addresses(
                        PM.parse().unwrap(),
                        WALLET.parse().unwrap(),
                        CurrencyCollection::with_grams(1),
                    ),
                ));
            }
        }
        if variant.starts_with("refund-sync") {
            outputs.push(event(
                "EventCancelled",
                vec![number("eventId", 73, 64), number("refundMode", 2, 8)],
            ));
            outputs.push(event(
                "AutoSettlementProgress",
                vec![
                    number("eventId", 73, 64),
                    number("nextBetIndex", 1, 64),
                    number("totalBetCount", 1, 64),
                    number("paidPositions", 1, 64),
                    number("totalAutoPaid", 5, 128),
                    Token::new("completed", TokenValue::Bool(true)),
                ],
            ));
            let mut funds = CurrencyCollection::with_grams(1);
            funds.set_other(token, 5).unwrap();
            let money = Message::with_int_header(InternalMessageHeader::with_addresses(
                PM.parse().unwrap(),
                PM.parse().unwrap(),
                funds.clone(),
            ));
            let mut credit = Transaction::with_address_and_status(
                SliceData::from_string(&PM[2..]).unwrap(),
                AccountStatus::AccStateActive,
            );
            credit.write_in_msg(Some(&money)).unwrap();
            if variant == "refund-sync-partial" {
                funds.set_other(token, 4).unwrap();
            }
            credit
                .write_description(&TransactionDescr::Ordinary(TransactionDescrOrdinary {
                    credit_ph: if variant == "refund-sync-credit" {
                        None
                    } else {
                        Some(TrCreditPhase::with_params(None, funds))
                    },
                    ..Default::default()
                }))
                .unwrap();
            let mut raw = json_cell(&credit.serialize().unwrap());
            raw["status_name"] = json!(if variant == "refund-sync-preliminary" {
                "Preliminary"
            } else {
                "Finalized"
            });
            let mut reply = json_cell(&money.serialize().unwrap());
            reply["dst_transaction"] = raw;
            refunds.push(reply);
            outputs.push(money);
            if variant == "refund-sync-trace" {
                outputs.push(event(
                    "MarketPaymentsV1",
                    vec![
                        number("eventId", 73, 64),
                        number("tokenId", token.into(), 32),
                        Token::new(
                            "payments",
                            TokenValue::Array(
                                ParamType::Tuple(vec![]),
                                vec![TokenValue::Tuple(vec![
                                    number("kind", 5, 8),
                                    number("refundMode", 0, 8),
                                    number("betId", 0, 64),
                                    address("recipient", PM),
                                    number("amount", 5, 128),
                                ])],
                            ),
                        ),
                    ],
                ));
            }
        }
        if variant == "refund-published" {
            outputs.push(event("PrivateBetPublished", vec![number("id", 73, 64)]));
        }
    }
    let mut source = json_cell(&root);
    source["dst_transaction"] = transaction(
        &external,
        WALLET,
        variant != "wallet-failed",
        if variant == "wallet-failed" {
            &[]
        } else {
            std::slice::from_ref(&call)
        },
    );
    let mut target = json_cell(&call.serialize().unwrap());
    target["dst_transaction"] = transaction(
        &call,
        PM,
        variant != "pm-failed"
            && variant != "bounced"
            && variant != "refund-pm-failed"
            && variant != "published-failed"
            && variant != "zero-pm-failed",
        &outputs,
    );
    json!({"abi":ABI,"pmAbi":PM_ABI,"entry":e,"message":source,"calls":[target],"refunds":refunds})
}
#[test]
fn acceptance_needs_both_exact_signals_and_keeps_all_three_tokens_exact() {
    for token in [1, 2, 3] {
        for variant in [
            "ok",
            "reverse",
            "only-bet",
            "only-accepted",
            "pm-failed",
            "wallet-failed",
        ] {
            let result = receipt(&fixture(variant, token)).unwrap();
            assert_eq!(
                result["entry"]["outcome"],
                if variant == "wallet-failed" {
                    "rejected"
                } else if ["ok", "reverse"].contains(&variant) {
                    "accepted"
                } else {
                    "pending"
                },
                "{variant}"
            );
            if result["entry"]["outcome"] == "accepted" {
                assert_eq!(result["entry"]["acceptance"]["bet_id"], "91");
            }
            assert_eq!(
                result["entry"]["acceptance"]["amount_nano"],
                AMOUNT.to_string()
            );
        }
        for variant in [
            "call-amount",
            "owner",
            "outcome",
            "amount",
            "pool",
            "duplicate",
        ] {
            assert!(receipt(&fixture(variant, token)).is_err(), "{variant}");
        }
    }
}
#[test]
fn refund_requires_finalized_exact_credit_even_if_recipient_compute_aborts() {
    for token in [1, 2, 3] {
        for variant in [
            "refund",
            "refund-aborted",
            "bounced",
            "refund-no-credit",
            "refund-credit",
            "contradiction",
        ] {
            let result = receipt(&fixture(variant, token)).unwrap();
            assert_eq!(
                result["entry"]["outcome"],
                if ["refund", "refund-aborted", "bounced"].contains(&variant) {
                    "refunded"
                } else {
                    "pending"
                },
                "{variant}"
            );
        }
        for variant in ["refund-token", "refund-partial", "refund-preliminary"] {
            assert!(receipt(&fixture(variant, token)).is_err(), "{variant}");
        }
        let mut pending = fixture("refund", token);
        pending["refunds"] = json!([]);
        let result = receipt(&pending).unwrap();
        assert_eq!(result["entry"]["outcome"], "pending");
        assert_eq!(result["follow"].as_array().unwrap().len(), 1);
        assert!(result["entry"]["acceptance"]["refund_id"].is_string());
    }
}
#[test]
fn acceptance_validation_and_optional_public_fixture_export() {
    for variant in ["ok", "refund"] {
        let v = fixture(variant, 3);
        for field in [
            "token_id",
            "amount_nano",
            "outcome_index",
            "refund_id",
            "bet_id",
        ] {
            let mut bad = v.clone();
            bad["entry"]["acceptance"][field] = json!(if field == "amount_nano" {
                "01"
            } else {
                "invalid"
            });
            assert!(entry(&bad).is_err());
        }
    }
    if let Ok(path) = std::env::var("ASTRA_WEB_ACCEPTANCE_FIXTURES") {
        let mut rows = serde_json::Map::new();
        for variant in [
            "ok",
            "reverse",
            "only-bet",
            "only-accepted",
            "pm-failed",
            "wallet-failed",
            "call-amount",
            "owner",
            "outcome",
            "amount",
            "pool",
            "duplicate",
            "refund",
            "refund-aborted",
            "bounced",
            "refund-no-credit",
            "refund-credit",
            "refund-preliminary",
            "refund-token",
            "refund-partial",
            "contradiction",
        ] {
            let mut value = fixture(variant, 3);
            value.as_object_mut().unwrap().remove("abi");
            value.as_object_mut().unwrap().remove("pmAbi");
            rows.insert(variant.into(), value);
        }
        std::fs::write(path, serde_json::to_vec(&rows).unwrap()).unwrap();
    }
}
