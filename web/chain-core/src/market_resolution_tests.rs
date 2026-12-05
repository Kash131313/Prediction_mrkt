//! Synthetic raw finalized transactions, no network or real wallet.
use super::tests::{json_cell, transaction, ABI, PM_ABI, WALLET};
use super::*;
use ed25519_dalek::{Signer, SigningKey};
use tvm_block::{
    AccountStatus, CurrencyCollection, ExtOutMessageHeader, InternalMessageHeader, MsgAddressExt,
    TrComputePhaseVm, TrCreditPhase, TransactionDescrOrdinary,
};
use tvm_types::{BuilderData, IBitstring};
fn n(name: &str, value: u128, bits: usize) -> Token {
    Token::new(name, TokenValue::Uint(Uint::new(value, bits)))
}
fn event(name: &str, values: Vec<Token>) -> Message {
    let abi = Contract::load(PM_ABI.as_bytes()).unwrap();
    let f = abi.event(name).unwrap();
    let mut prefix = BuilderData::new();
    prefix.append_u32(f.get_id()).unwrap();
    let body = TokenValue::pack_values_into_chain(&values, vec![prefix.into()], &f.abi_version)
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
fn fixture(variant: &str, token: u32) -> Value {
    fixture_route(variant, token, None, None, None, None)
}
pub(super) fn cancellation_fixture(variant: &str, token: u32, expected_mode: u8) -> Value {
    fixture_route(variant, token, Some(expected_mode), None, None, None)
}
pub(super) fn private_result_fixture(variant: &str, token: u32, confirm: bool) -> Value {
    fixture_route(variant, token, None, Some(confirm), None, None)
}
pub(super) fn dispute_fixture(variant: &str, token: u32, private_result: bool) -> Value {
    fixture_route(variant, token, None, None, Some(private_result), None)
}
pub(super) fn completion_fixture(variant: &str, token: u32, route: u8) -> Value {
    fixture_route(variant, token, None, None, None, Some(route))
}
fn fixture_route(
    variant: &str,
    token: u32,
    expected_mode: Option<u8>,
    private_confirm: Option<bool>,
    dispute_private: Option<bool>,
    completion: Option<u8>,
) -> Value {
    let seed = hex::decode("5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc1")
        .unwrap()
        .try_into()
        .unwrap();
    let key = SigningKey::from_bytes(&seed);
    let mut v = json!({"abi":ABI,"pmAbi":PM_ABI,"nowMs":1800000000123u64,"eventId":"73","address":WALLET,"publicKey":hex::encode(key.verifying_key().to_bytes()),"resolution":{"token_id":token,"winner":2,"cooling_end":null,"refund_mode":null}});
    if let Some(mode) = expected_mode {
        v.as_object_mut().unwrap().remove("resolution");
        v["cancellation"] = json!({"token_id":token,"expected_mode":mode,"refund_mode":null});
    }
    if let Some(confirm) = private_confirm {
        v.as_object_mut().unwrap().remove("resolution");
        v["private_result"] = json!({"token_id":token,"winner":2,"confirm":confirm,"cooling_end":null,"refund_mode":null});
    }
    if let Some(private_result) = dispute_private {
        v.as_object_mut().unwrap().remove("resolution");
        v["dispute"] = json!({"token_id":token,"private_result":private_result,"refund_mode":null});
    }
    if let Some(route) = completion {
        v.as_object_mut().unwrap().remove("resolution");
        if (10..=13).contains(&route) {let action=match route{10=>"create",11=>"edit",12=>"cancel",_=>"purchase"};v["secondary"]=json!({"token_id":token,"action":action,"bet_id":"101","price_nano":if route==12{"0"}else{"100"},"fee_nano":if route==10{"2"}else{"0"},"seller":if route==13{format!("0:{}","b".repeat(64))}else{WALLET.into()},"sale_percent":2,"fee_recipient":if route==10||route==13{PM}else{""}});}else if route == 9 {v["claim"]=json!({"token_id":token,"bet_id":"101","amount_nano":"5"});} else if route == 8 {
            v["settlement"] =
                json!({"token_id":token,"start_index":"0","total":"2","next_index":null});
        } else if route == 0 {
            v["finalization"] = json!({"token_id":token,"winner":2,"refund_mode":null});
        } else {
            v["timeout"] = json!({"token_id":token,"expected_mode":route,"refund_mode":null});
        }
    }
    let hash = hex::decode(prepare(&v).unwrap()["hashToSign"].as_str().unwrap()).unwrap();
    v["signature"] = json!(hex::encode(key.sign(&hash).to_bytes()));
    let prepared = attach(&v).unwrap();
    let e: Entry = serde_json::from_value(prepared["entry"].clone()).unwrap();
    let external =
        Message::construct_from_cell(cell(prepared["body"].as_str().unwrap()).unwrap()).unwrap();
    let mut h = InternalMessageHeader::with_addresses(
        WALLET.parse().unwrap(),
        PM.parse().unwrap(),
        CurrencyCollection::with_grams(1_000_000),
    );
    h.bounce = true;
    if let Some(s)=&e.secondary {let amount=if s.action=="purchase"{s.price_nano.parse().unwrap()}else{s.fee_nano.parse().unwrap()};if amount>0{h.value.set_other(token,amount).unwrap();}}
    if variant == "call-token" {
        h.value.set_other(token, 1).unwrap();
    }
    let mut call = Message::with_int_header(h);
    call.set_body(SliceData::load_cell(payload(&v, &e).unwrap()).unwrap());
    let announced = event(
        "ResultAnnounced",
        vec![
            n(
                "eventId",
                if variant == "wrong-event" { 74 } else { 73 },
                64,
            ),
            n("winner", if variant == "wrong-winner" { 1 } else { 2 }, 8),
            n(
                "coolingEnd",
                if variant == "zero-end" { 0 } else { 1800000600 },
                32,
            ),
        ],
    );
    let mut out = vec![announced.clone()];
    let mut refunds = vec![];
    if variant.starts_with("opened") {
        let opened = event(
            "DisputeOpened",
            vec![
                n(
                    "eventId",
                    if variant == "opened-wrong-event" {
                        74
                    } else {
                        73
                    },
                    64,
                ),
                Token::new(
                    "openedBy",
                    TokenValue::Address(
                        if variant == "opened-wrong-actor" {
                            PM
                        } else {
                            WALLET
                        }
                        .parse()
                        .unwrap(),
                    ),
                ),
            ],
        );
        out = vec![opened.clone()];
        if variant == "opened-duplicate" {
            out.push(opened);
        }
        if variant == "opened-rejected" {
            out.push(event(
                "OperationRejected",
                vec![
                    Token::new("user", TokenValue::Address(WALLET.parse().unwrap())),
                    n("reason", 1, 16),
                ],
            ));
        }
    }
    if variant == "duplicate" {
        out.push(announced);
    }
    if ["unchanged", "pm-failed", "wallet-failed"].contains(&variant) {
        out.clear();
    }
    if variant == "rejected" || variant == "contradiction" {
        if variant == "rejected" {
            out.clear();
        }
        out.push(event(
            "OperationRejected",
            vec![
                Token::new("user", TokenValue::Address(WALLET.parse().unwrap())),
                n("reason", 1, 16),
            ],
        ));
    }
    if variant.starts_with("cancel") || variant.starts_with("resolved") {
        out = if variant.starts_with("resolved") {
            vec![event(
                "EventResolved",
                vec![
                    n(
                        "eventId",
                        if variant == "resolved-wrong-event" {
                            74
                        } else {
                            73
                        },
                        64,
                    ),
                    n("winner", if variant == "resolved" { 1 } else { 2 }, 8),
                    Token::new("payWinners", TokenValue::Bool(variant != "resolved-no-pay")),
                ],
            )]
        } else {
            vec![event(
                "EventCancelled",
                vec![
                    n(
                        "eventId",
                        if variant == "cancel-wrong-event" {
                            74
                        } else {
                            73
                        },
                        64,
                    ),
                    n(
                        "refundMode",
                        if completion.is_some()
                            && variant != "cancel-mode"
                            && variant != "cancel-no-market"
                            && variant != "cancel-admin-timeout"
                        {
                            u128::from(completion.filter(|r| *r != 0).unwrap_or(1))
                        } else if variant == "cancel-own" || variant == "cancel-pay-own" {
                            u128::from(expected_mode.unwrap_or(1))
                        } else if variant == "cancel-mode" {
                            if expected_mode == Some(3) {
                                4
                            } else {
                                3
                            }
                        } else if variant == "cancel-admin-timeout" {
                            2
                        } else if variant == "cancel-no-market" {
                            6
                        } else {
                            1
                        },
                        8,
                    ),
                ],
            )]
        };
    }
    if variant.starts_with("proposed") {
        out = vec![event(
            "ResultProposed",
            vec![
                n(
                    "eventId",
                    if variant == "proposed-wrong-event" {
                        74
                    } else {
                        73
                    },
                    64,
                ),
                Token::new(
                    "actor",
                    TokenValue::Address(
                        if variant == "proposed-wrong-actor" {
                            PM
                        } else {
                            WALLET
                        }
                        .parse()
                        .unwrap(),
                    ),
                ),
                n(
                    "winner",
                    if variant == "proposed-wrong-winner" {
                        1
                    } else {
                        2
                    },
                    8,
                ),
            ],
        )];
        if variant == "proposed-duplicate" {
            out.push(out[0].clone());
        }
        if variant == "proposed-announced" {
            out.push(event(
                "ResultAnnounced",
                vec![
                    n("eventId", 73, 64),
                    n("winner", 2, 8),
                    n("coolingEnd", 1800000600, 32),
                ],
            ));
        }
        if variant == "proposed-service" {
            out.push(Message::with_int_header(
                InternalMessageHeader::with_addresses(
                    PM.parse().unwrap(),
                    WALLET.parse().unwrap(),
                    CurrencyCollection::with_grams(1),
                ),
            ));
        }
    }
    if variant.starts_with("cancel-pay")
        || variant == "announced-pay"
        || variant == "proposed-pay"
        || variant.starts_with("resolved-pay")
        || variant.starts_with("claim-pay")
    {
        for index in 0..2 {
            let dst = if index == 0 { WALLET } else { PM };
            let mut funds = CurrencyCollection::with_grams(1);
            funds
                .set_other(
                    if ["cancel-pay-token", "resolved-pay-token", "claim-pay-token"].contains(&variant) {
                        if token == 3 {
                            2
                        } else {
                            3
                        }
                    } else {
                        token
                    },
                    5 + index,
                )
                .unwrap();
            let money = Message::with_int_header(InternalMessageHeader::with_addresses(
                PM.parse().unwrap(),
                dst.parse().unwrap(),
                funds.clone(),
            ));
            let mut credit = Transaction::with_address_and_status(
                SliceData::from_string(&dst[2..]).unwrap(),
                AccountStatus::AccStateActive,
            );
            credit.write_in_msg(Some(&money)).unwrap();
            if ["cancel-pay-partial", "resolved-pay-partial", "claim-pay-partial"].contains(&variant) && index == 1 {
                funds.set_other(token, 5).unwrap();
            }
            credit
                .write_description(&TransactionDescr::Ordinary(TransactionDescrOrdinary {
                    aborted: ["cancel-pay-aborted", "resolved-pay-aborted", "claim-pay-aborted"].contains(&variant),
                    compute_ph: TrComputePhase::Vm(TrComputePhaseVm {
                        success: !["cancel-pay-aborted", "resolved-pay-aborted", "claim-pay-aborted"].contains(&variant),
                        ..Default::default()
                    }),
                    credit_ph: if ["cancel-pay-no-credit", "resolved-pay-no-credit", "claim-pay-no-credit"]
                        .contains(&variant)
                        && index == 1
                    {
                        None
                    } else {
                        Some(TrCreditPhase::with_params(None, funds))
                    },
                    ..Default::default()
                }))
                .unwrap();
            let mut reply = json_cell(&money.serialize().unwrap());
            reply["dst_transaction"] = json_cell(&credit.serialize().unwrap());
            reply["dst_transaction"]["status_name"] =
                json!(
                    if ["cancel-pay-preliminary", "resolved-pay-preliminary", "claim-pay-preliminary"].contains(&variant)
                        && index == 1
                    {
                        "Preliminary"
                    } else {
                        "Finalized"
                    }
                );
            refunds.push(reply);
            out.push(money);
        }
    }
    if variant == "resolved-duplicate" {
        out.push(out[0].clone());
    }
    if variant.contains("progress") || completion == Some(2) && variant.starts_with("cancel-pay") {
        if variant.starts_with("progress") {
            out.clear();
        }
        out.push(event(
            "AutoSettlementProgress",
            vec![
                n("eventId", 73, 64),
                n(
                    "nextBetIndex",
                    if variant.contains("zero") { 0 } else { 1 },
                    64,
                ),
                n(
                    "totalBetCount",
                    if variant == "progress-invalid" { 0 } else { 2 },
                    64,
                ),
                n("paidPositions", 0, 64),
                Token::new("completed", TokenValue::Bool(false)),
                n("totalAutoPaid", 0, 128),
            ],
        ));
    }
    if completion == Some(8) && variant.starts_with("cancel-pay") {
        out.retain(|m| m.is_internal());
        if variant != "cancel-pay-no-progress" {
            out.push(event(
                "AutoSettlementProgress",
                vec![
                    n("eventId", 73, 64),
                    n("nextBetIndex", 2, 64),
                    n("totalBetCount", 2, 64),
                    n(
                        "paidPositions",
                        if variant == "cancel-pay-low-count" {
                            1
                        } else {
                            2
                        },
                        64,
                    ),
                    Token::new("completed", TokenValue::Bool(true)),
                    n(
                        "totalAutoPaid",
                        if variant == "cancel-pay-low-amount" {
                            10
                        } else {
                            11
                        },
                        128,
                    ),
                ],
            ));
        }
    }
    if completion==Some(9) {
        if variant.starts_with("claim-pay") {
            // Retain the two known finalized payment fixtures; only one is the
            // selected position, the other is an auxiliary settlement payment.
            out.retain(|m|m.is_internal());
            out.push(event("WinningsClaimed",vec![n("eventId",if variant=="claim-pay-wrong-event"{74}else{73},64),Token::new("claimant",TokenValue::Address(if variant=="claim-pay-wrong-owner"{PM}else{WALLET}.parse().unwrap())),n("amount",if variant=="claim-pay-wrong-amount"{6}else{5},128)]));
            if variant=="claim-pay-duplicate" {out.push(out.last().unwrap().clone());}
            if variant.contains("trace") {
                let tuple=|kind:u128,bet:u128,dst:&str,amount:u128|TokenValue::Tuple(vec![n("kind",kind,8),n("refundMode",0,8),n("betId",bet,64),Token::new("recipient",TokenValue::Address(dst.parse().unwrap())),n("amount",amount,128)]);
                let mut items=vec![tuple(11,0,PM,6)];
                if variant!="claim-pay-trace-missing" {items.push(tuple(1,if variant=="claim-pay-trace-bet"{102}else{101},WALLET,5));}
                out.push(event("MarketPaymentsV1",vec![n("eventId",73,64),n("tokenId",token as u128,32),Token::new("payments",TokenValue::Array(ParamType::Tuple(vec![]),items))]));
            }
        } else if variant=="claim-empty" {out=vec![event("WinningsClaimed",vec![n("eventId",73,64),Token::new("claimant",TokenValue::Address(WALLET.parse().unwrap())),n("amount",0,128)])];}
    }
    if let Some(secondary)=&e.secondary {
        out.clear();refunds.clear();let action=secondary.action.as_str();let seller=format!("0:{}","b".repeat(64));let mut transfers=Vec::<(String,u128)>::new();
        if variant=="refund"||variant=="bounced-refund" {transfers.push((WALLET.into(),if action=="purchase"{100}else{2}));}
        else if variant!="pm-failed"&&variant!="pm-failed-gas"&&variant!="wallet-failed"&&variant!="silent" {
            if variant=="rejected" {out.push(event("OperationRejected",vec![Token::new("user",TokenValue::Address(WALLET.parse().unwrap())),n("reason",1,16)]));}
            else if action=="purchase" {
                let price=if variant=="drop"{50}else{100};
                out.push(event("ListingBought",vec![n("betId",if variant=="wrong-bet"{102}else{101},64),n("eventId",73,64),Token::new("seller",TokenValue::Address(seller.parse().unwrap())),Token::new("buyer",TokenValue::Address(if variant=="wrong-buyer"{PM}else{WALLET}.parse().unwrap())),n("price",price,128)]));
                transfers.push((PM.into(),if variant=="wrong-fee"{3}else{price*2/100}));transfers.push((seller.clone(),price-price*2/100));if price<100{transfers.push((WALLET.into(),100-price));}
            }else if action=="create" {
                out.push(event("ListingCreated",vec![n("betId",if variant=="wrong-bet"{102}else{101},64),n("eventId",73,64),Token::new("seller",TokenValue::Address(WALLET.parse().unwrap())),n("price",if variant=="wrong-price"{101}else{100},128)]));transfers.push((PM.into(),2));
            }else if action=="cancel" {out.push(event("ListingCancelled",vec![n("betId",if variant=="wrong-bet"{102}else{101},64),n("eventId",73,64),Token::new("seller",TokenValue::Address(WALLET.parse().unwrap()))]));}
            if variant=="duplicate"&&!out.is_empty(){out.push(out[0].clone());}
        }
        if variant=="pm-failed-gas"{out.push(Message::with_int_header(InternalMessageHeader::with_addresses(PM.parse().unwrap(),WALLET.parse().unwrap(),CurrencyCollection::with_grams(1))));}
        for (index,(dst,nano)) in transfers.into_iter().enumerate(){
            let mut funds=CurrencyCollection::with_grams(1);funds.set_other(if variant=="wrong-token"{if token==3{1}else{3}}else{token},nano).unwrap();
            let mut money=Message::with_int_header(InternalMessageHeader::with_addresses(PM.parse().unwrap(),dst.parse().unwrap(),funds.clone()));money.set_body(SliceData::new_empty());if variant=="bounced-refund"{money.int_header_mut().unwrap().bounced=true;}out.push(money.clone());
            if variant=="missing-credit"&&index==0{continue;}
            let mut credit=Transaction::with_address_and_status(SliceData::from_string(&dst[2..]).unwrap(),AccountStatus::AccStateActive);credit.write_in_msg(Some(&money)).unwrap();
            credit.write_description(&TransactionDescr::Ordinary(TransactionDescrOrdinary{aborted:variant=="aborted-credit",compute_ph:TrComputePhase::Vm(TrComputePhaseVm{success:variant!="aborted-credit",..Default::default()}),credit_ph:if variant=="no-credit"&&index==0{None}else{Some(TrCreditPhase::with_params(None,funds))},..Default::default()})).unwrap();
            let mut reply=json_cell(&money.serialize().unwrap());reply["dst_transaction"]=json_cell(&credit.serialize().unwrap());reply["dst_transaction"]["status_name"]=json!(if variant=="preliminary"&&index==0{"Preliminary"}else{"Finalized"});refunds.push(reply);
        }
    }
    let mut message = json_cell(&external.serialize().unwrap());
    message["dst_transaction"] = transaction(
        &external,
        WALLET,
        variant != "wallet-failed",
        if variant == "wallet-failed" {
            &[]
        } else {
            std::slice::from_ref(&call)
        },
    );
    let mut reply = json_cell(&call.serialize().unwrap());
    reply["dst_transaction"] = transaction(&call, PM, variant != "pm-failed"&&variant!="pm-failed-gas"&&variant!="bounced-refund", &out);
    v["entry"] = prepared["entry"].clone();
    v["message"] = message;
    v["calls"] = json!([reply]);
    v["refunds"] = json!(refunds);
    v
}
const CASES: &[&str] = &[
    "announced",
    "unchanged",
    "resolved",
    "rejected",
    "pm-failed",
    "wallet-failed",
    "wrong-event",
    "wrong-winner",
    "zero-end",
    "duplicate",
    "contradiction",
    "call-token",
    "cancel",
    "cancel-no-market",
    "cancel-mode",
    "cancel-pay",
    "cancel-pay-aborted",
    "cancel-pay-no-credit",
    "cancel-pay-partial",
    "cancel-pay-token",
    "cancel-pay-preliminary",
    "announced-pay",
];
#[test]
fn resolution_proves_own_transition_and_every_auxiliary_credit() {
    for token in [1, 2, 3] {
        for variant in CASES {
            let v = fixture(variant, token);
            let result = receipt(&v);
            if [
                "wrong-event",
                "wrong-winner",
                "zero-end",
                "duplicate",
                "contradiction",
                "call-token",
                "cancel-mode",
                "cancel-pay-token",
                "cancel-pay-preliminary",
                "announced-pay",
            ]
            .contains(variant)
            {
                assert!(result.is_err(), "{variant}");
                continue;
            }
            let result = result.unwrap();
            let expected = match *variant {
                "announced" => "announced",
                "unchanged" | "resolved" => "unchanged",
                "rejected" | "pm-failed" | "wallet-failed" => "rejected",
                "cancel-pay-no-credit" | "cancel-pay-partial" => "pending",
                _ => "cancelled",
            };
            assert_eq!(result["entry"]["outcome"], expected, "{variant}");
            if expected == "announced" {
                assert_eq!(result["entry"]["resolution"]["cooling_end"], 1800000600u32);
            }
            if expected == "cancelled" {
                assert_eq!(
                    result["entry"]["resolution"]["refund_mode"],
                    if *variant == "cancel-no-market" { 6 } else { 1 }
                );
            }
        }
    }
    let mut v = fixture("cancel-pay", 3);
    v["refunds"] = json!([]);
    let pending = receipt(&v).unwrap();
    assert_eq!(pending["entry"]["outcome"], "pending");
    assert_eq!(pending["follow"].as_array().unwrap().len(), 2);
}
#[test]
fn resolution_records_are_exclusive_and_export_artificial_fixtures() {
    let v = fixture("announced", 3);
    for patch in [
        json!({"winner":0}),
        json!({"token_id":0}),
        json!({"cooling_end":0}),
        json!({"refund_mode":1}),
        json!({"unknown":true}),
    ] {
        let mut bad = v.clone();
        for (k, x) in patch.as_object().unwrap() {
            bad["entry"]["resolution"][k] = x.clone();
        }
        assert!(entry(&bad).is_err());
    }
    let mut bad = v.clone();
    bad["entry"]["resolution"] = Value::Null;
    assert!(entry(&bad).is_err());
    let mut bad = v.clone();
    bad["entry"]["publication"] =
        json!({"token_id":3,"amount_nano":"1","refund_id":null,"published":null});
    assert!(entry(&bad).is_err());
    if let Ok(path) = std::env::var("ASTRA_WEB_RESOLUTION_FIXTURES") {
        let fixtures: serde_json::Map<String, Value> = CASES
            .iter()
            .map(|name| {
                let mut v = fixture(name, 3);
                v.as_object_mut().unwrap().remove("abi");
                v.as_object_mut().unwrap().remove("pmAbi");
                (name.to_string(), v)
            })
            .collect();
        std::fs::write(path, serde_json::to_vec(&fixtures).unwrap()).unwrap();
    }
}
