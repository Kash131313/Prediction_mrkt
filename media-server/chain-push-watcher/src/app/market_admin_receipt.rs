//! Direct PM external calls have no PrivateNote hop. Proof belongs to this exact
//! signed body and finalized transaction; recipient payouts are separate proofs.
use super::*;
use crate::market::{AdminRequest, MarketOutcome};
use sha2::{Digest, Sha256};

fn body(message: &Value) -> Option<SliceData> {
    let bytes = blockchain::b64_decode(message["body"].as_str()?).ok()?;
    SliceData::load_cell(read_single_root_boc(&bytes).ok()?).ok()
}

fn selected_call(root: &Value, request: &AdminRequest, abi: &Contract) -> bool {
    let Some(body) = body(root) else {
        return false;
    };
    if hex::encode(body.cell().repr_hash().as_slice()) != request.body_hash {
        return false;
    }
    let Ok(call) = abi.decode_input(body, false, false) else {
        return false;
    };
    call.function_name == "adminResolve"
        && crate::market::tok_u64(&call.tokens, "eventId").ok() == Some(request.event_id)
        && crate::market::tok_bool(&call.tokens, "refundAll").ok() == Some(request.refund_all)
        && crate::market::tok_bool(&call.tokens, "payWinners").ok() == Some(request.pay_winners)
        && crate::market::tok_bool(&call.tokens, "freezePayouts").ok()
            == Some(request.freeze_payouts)
        && crate::market::tok_u64(&call.tokens, "winner").ok() == Some(request.winner as u64)
        && crate::market::tok_string(&call.tokens, "comment")
            .ok()
            .is_some_and(|comment| {
                hex::encode(Sha256::digest(comment.as_bytes())) == request.comment_hash
            })
}

pub(super) async fn receipt_with<F, Fut>(
    message_id: &str,
    request: &AdminRequest,
    mut fetch: F,
) -> Result<Receipt, String>
where
    F: FnMut(Vec<String>) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<Value>, String>>,
{
    let roots = fetch(vec![message_id.into()]).await?;
    if roots.len() != 1 {
        return Ok(Receipt::Pending);
    }
    let root = &roots[0];
    let abi = Contract::load(PM_ABI_JSON.as_bytes()).map_err(|_| "Cannot decode admin receipt")?;
    if root["id"].as_str().and_then(hash) != hash(message_id)
        || root["msg_type"].as_u64() != Some(1)
        || !same_address(root["dst"].as_str().unwrap_or(""), PM_ADDRESS)
        || !selected_call(root, request, &abi)
    {
        return Ok(Receipt::Pending);
    }
    match executed(root, PM_ADDRESS) {
        Some(false) => {
            return Ok(Receipt::Rejected(
                "Административное решение отклонено контрактом. Сетевая комиссия могла списаться."
                    .into(),
            ))
        }
        Some(true) => {}
        None => return Ok(Receipt::Pending),
    }
    let Some(ids) = outgoing(root) else {
        return Ok(Receipt::Pending);
    };
    let events = if ids.is_empty() {
        vec![]
    } else {
        fetch(ids.clone()).await?
    };
    if events.len() != ids.len()
        || events
            .iter()
            .zip(&ids)
            .any(|(m, id)| m["id"].as_str().and_then(hash) != hash(id))
    {
        return Ok(Receipt::Pending);
    }
    let mut recorded = false;
    let mut resolved = false;
    let mut automatic = None;
    for message in &events {
        if !matches!(message["msg_type"].as_u64(), Some(0) | Some(2))
            || !same_address(message["src"].as_str().unwrap_or(""), PM_ADDRESS)
        {
            return Ok(Receipt::Pending);
        }
        if message["msg_type"].as_u64() == Some(0) {
            continue;
        }
        let Some(body) = body(message) else {
            return Ok(Receipt::Pending);
        };
        let Ok(decoded) = abi.decode_output(body, false, false) else {
            return Ok(Receipt::Pending);
        };
        let t = &decoded.tokens;
        match decoded.function_name.as_str() {
            "AdminDecisionRecorded" => {
                if recorded
                    || crate::market::tok_u64(t, "eventId").ok() != Some(request.event_id)
                    || !crate::market::tok_string(t, "comment")
                        .ok()
                        .is_some_and(|c| {
                            hex::encode(Sha256::digest(c.as_bytes())) == request.comment_hash
                        })
                {
                    return Ok(Receipt::Pending);
                }
                recorded = true;
            }
            "AdminResolved" => {
                if resolved
                    || request.freeze_payouts
                    || crate::market::tok_u64(t, "eventId").ok() != Some(request.event_id)
                    || crate::market::tok_u64(t, "winner").ok() != Some(request.winner as u64)
                    || crate::market::tok_bool(t, "refundAll").ok() != Some(request.refund_all)
                    || crate::market::tok_bool(t, "payWinners").ok() != Some(request.pay_winners)
                {
                    return Ok(Receipt::Pending);
                }
                resolved = true;
            }
            "EventCancelled" | "EventResolved" => {
                let cancelled = decoded.function_name == "EventCancelled";
                let winner = if cancelled {
                    Some(0)
                } else {
                    crate::market::tok_u64(t, "winner")
                        .ok()
                        .filter(|w| (1..=2).contains(w))
                        .map(|w| w as u8)
                };
                if automatic.is_some()
                    || winner.is_none()
                    || crate::market::tok_u64(t, "eventId").ok() != Some(request.event_id)
                    || if cancelled {
                        request.reviewed_status != 4
                            || crate::market::tok_u64(t, "refundMode").ok() != Some(2)
                    } else {
                        request.reviewed_status != 3
                            || crate::market::tok_bool(t, "payWinners").ok() != Some(true)
                    }
                {
                    return Ok(Receipt::Pending);
                }
                automatic = Some(MarketOutcome::AdminDecisionSuperseded {
                    event_id: request.event_id,
                    cancelled,
                    winner: winner.unwrap(),
                });
            }
            _ => {} // Known fee, settlement and sanction signals do not prove recipient delivery.
        }
    }
    let result = if recorded && automatic.is_none() && (resolved != request.freeze_payouts) {
        MarketOutcome::AdminDecisionApplied {
            event_id: request.event_id,
            refund_all: request.refund_all,
            pay_winners: request.pay_winners,
            freeze_payouts: request.freeze_payouts,
            winner: request.winner,
        }
    } else if !recorded && !resolved {
        automatic.unwrap_or(MarketOutcome::AdminDecisionUnchanged {
            event_id: request.event_id,
        })
    } else {
        return Ok(Receipt::Pending);
    };
    Ok(Receipt::Admin(result))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tvm_abi::{TokenValue, Uint};
    use tvm_types::{BuilderData, IBitstring};

    fn signal(name: &str, tokens: &[Token], id: u8) -> Value {
        let abi = Contract::load(PM_ABI_JSON.as_bytes()).unwrap();
        let ev = abi.event(name).unwrap();
        let mut prefix = BuilderData::new();
        prefix.append_u32(ev.get_id()).unwrap();
        let cell = TokenValue::pack_values_into_chain(tokens, vec![prefix.into()], &ev.abi_version)
            .unwrap()
            .into_cell()
            .unwrap();
        json!({"id":format!("{id:064x}"),"msg_type":2,"src":PM_ADDRESS,"body":blockchain::b64_encode(&tvm_types::write_boc(&cell).unwrap())})
    }
    fn u(name: &str, n: u64, size: usize) -> Token {
        Token::new(name, TokenValue::Uint(Uint::new(n as u128, size)))
    }
    fn fixture(freeze: bool, refund: bool, status: u8) -> (Value, AdminRequest, Vec<Value>) {
        // Synthetic key only. The production encoder creates a real signed ABI body offline.
        let key = ed25519_dalek::SigningKey::from_bytes(&[17; 32]);
        let comment = "Проверка 🧪";
        let input = vec![
            u("eventId", 73, 64),
            Token::new("refundAll", TokenValue::Bool(refund)),
            Token::new("returnDeposit", TokenValue::Bool(!freeze)),
            Token::new("confiscateDeposit", TokenValue::Bool(false)),
            u("publicationFault", 0, 8),
            Token::new("skipRatingPenalty", TokenValue::Bool(true)),
            u("ratingPenalty", 0, 32),
            Token::new("payWinners", TokenValue::Bool(!freeze && !refund)),
            u("winner", 1, 8),
            u("tempBanDays", 0, 32),
            Token::new("emitWarning", TokenValue::Bool(false)),
            Token::new("permanentBan", TokenValue::Bool(false)),
            Token::new("freezePayouts", TokenValue::Bool(freeze)),
            Token::new("comment", TokenValue::String(comment.into())),
        ];
        let prepared = blockchain::prepare_external_message(
            PM_ADDRESS,
            PM_ABI_JSON,
            "adminResolve",
            &input,
            &hex::encode(key.to_bytes()),
            &hex::encode(key.verifying_key().to_bytes()),
            DAPP_ID,
        )
        .unwrap();
        // Native body is extracted from the exact prepared message, never reconstructed by tests.
        use tvm_block::Deserializable;
        let msg = tvm_block::Message::construct_from_bytes(
            &blockchain::b64_decode(prepared.body_boc()).unwrap(),
        )
        .unwrap();
        let body = msg.body().unwrap().cell();
        let mut events = vec![signal(
            "AdminDecisionRecorded",
            &[
                u("eventId", 73, 64),
                Token::new("comment", TokenValue::String(comment.into())),
            ],
            2,
        )];
        if !freeze {
            events.push(signal(
                "AdminResolved",
                &[
                    u("eventId", 73, 64),
                    u("winner", 1, 8),
                    Token::new("refundAll", TokenValue::Bool(refund)),
                    Token::new("payWinners", TokenValue::Bool(!refund)),
                ],
                3,
            ));
        }
        let id = prepared.message_id;
        let root = json!({"id":id,"msg_type":1,"dst":PM_ADDRESS,"body":blockchain::b64_encode(&tvm_types::write_boc(&body).unwrap()),
            "dst_transaction":{"in_msg":id,"account_addr":PM_ADDRESS,"status_name":"Finalized","aborted":false,
                "compute":{"success":true},"out_msgs":events.iter().map(|e|e["id"].clone()).collect::<Vec<_>>()}});
        (
            root,
            AdminRequest {
                event_id: 73,
                refund_all: refund,
                pay_winners: !freeze && !refund,
                freeze_payouts: freeze,
                winner: 1,
                reviewed_status: status,
                body_hash: prepared.body_hash,
                comment_hash: hex::encode(Sha256::digest(comment.as_bytes())),
            },
            events,
        )
    }
    async fn check(root: Value, request: &AdminRequest, events: Vec<Value>) -> Receipt {
        let id = root["id"].as_str().unwrap().to_owned();
        receipt_with(&id, request, |ids| {
            let found = ids
                .iter()
                .map(|id| {
                    if root["id"].as_str() == Some(id) {
                        root.clone()
                    } else {
                        events
                            .iter()
                            .find(|e| e["id"].as_str() == Some(id))
                            .cloned()
                            .unwrap_or(Value::Null)
                    }
                })
                .collect();
            async move { Ok(found) }
        })
        .await
        .unwrap()
    }
    #[tokio::test]
    async fn signed_direct_admin_message_confirms_freeze_refund_and_payout_selection() {
        for (freeze, refund) in [(true, false), (false, true), (false, false)] {
            let (root, r, events) = fixture(freeze, refund, 7);
            assert_eq!(
                check(root, &r, events).await,
                Receipt::Admin(MarketOutcome::AdminDecisionApplied {
                    event_id: 73,
                    refund_all: refund,
                    pay_winners: !freeze && !refund,
                    freeze_payouts: freeze,
                    winner: 1
                })
            );
        }
    }
    #[tokio::test]
    async fn only_our_finalized_pm_call_and_every_indexed_output_can_unlock_admin() {
        for case in [
            "wallet",
            "type",
            "tx_in",
            "tx_account",
            "unfinished",
            "compute_unknown",
            "outputs_unknown",
            "missing_event",
            "bad_event_body",
            "wrong_event_source",
            "unknown_type",
            "different_body",
            "different_comment_hash",
            "different_choice",
            "duplicate_outputs",
        ] {
            let (mut root, mut r, mut events) = fixture(false, false, 4);
            match case {
                "wallet" => {
                    root["dst"] =
                        json!("0:1111111111111111111111111111111111111111111111111111111111111111")
                }
                "type" => root["msg_type"] = json!(0),
                "tx_in" => root["dst_transaction"]["in_msg"] = json!("f".repeat(64)),
                "tx_account" => {
                    root["dst_transaction"]["account_addr"] =
                        json!("0:1111111111111111111111111111111111111111111111111111111111111111")
                }
                "unfinished" => root["dst_transaction"]["status_name"] = json!("Preliminary"),
                "compute_unknown" => root["dst_transaction"]["compute"] = Value::Null,
                "outputs_unknown" => root["dst_transaction"]["out_msgs"] = Value::Null,
                "missing_event" => {
                    events.pop();
                }
                "bad_event_body" => events[0]["body"] = json!("broken"),
                "wrong_event_source" => {
                    events[0]["src"] =
                        json!("0:1111111111111111111111111111111111111111111111111111111111111111")
                }
                "unknown_type" => events[0]["msg_type"] = Value::Null,
                "different_body" => r.body_hash = "f".repeat(64),
                "different_comment_hash" => r.comment_hash = "f".repeat(64),
                "different_choice" => r.winner = 2,
                _ => {
                    root["dst_transaction"]["out_msgs"] = json!([events[0]["id"], events[0]["id"]])
                }
            }
            assert_eq!(check(root, &r, events).await, Receipt::Pending, "{case}");
        }
    }
    #[tokio::test]
    async fn administrative_signals_must_match_comment_event_winner_flags_and_be_unambiguous() {
        for case in [
            "id",
            "comment",
            "winner",
            "flags",
            "recorded_twice",
            "resolved_twice",
            "missing_recorded",
            "missing_resolved",
            "freeze_with_resolved",
        ] {
            let (mut root, r, mut events) = fixture(case == "freeze_with_resolved", false, 7);
            match case {
                "id" => {
                    events[0] = signal(
                        "AdminDecisionRecorded",
                        &[
                            u("eventId", 74, 64),
                            Token::new("comment", TokenValue::String("Проверка 🧪".into())),
                        ],
                        2,
                    )
                }
                "comment" => {
                    events[0] = signal(
                        "AdminDecisionRecorded",
                        &[
                            u("eventId", 73, 64),
                            Token::new("comment", TokenValue::String("Другой".into())),
                        ],
                        2,
                    )
                }
                "winner" | "flags" => {
                    events[1] = signal(
                        "AdminResolved",
                        &[
                            u("eventId", 73, 64),
                            u("winner", if case == "winner" { 2 } else { 1 }, 8),
                            Token::new("refundAll", TokenValue::Bool(case == "flags")),
                            Token::new("payWinners", TokenValue::Bool(true)),
                        ],
                        3,
                    )
                }
                "recorded_twice" => {
                    let mut dup = events[0].clone();
                    dup["id"] = json!(format!("{:064x}", 4));
                    events.push(dup);
                }
                "resolved_twice" => {
                    let mut dup = events[1].clone();
                    dup["id"] = json!(format!("{:064x}", 4));
                    events.push(dup);
                }
                "missing_recorded" => {
                    events.remove(0);
                }
                "missing_resolved" => {
                    events.pop();
                }
                _ => events.push(signal(
                    "AdminResolved",
                    &[
                        u("eventId", 73, 64),
                        u("winner", 1, 8),
                        Token::new("refundAll", TokenValue::Bool(false)),
                        Token::new("payWinners", TokenValue::Bool(true)),
                    ],
                    3,
                )),
            }
            root["dst_transaction"]["out_msgs"] =
                json!(events.iter().map(|e| e["id"].clone()).collect::<Vec<_>>());
            assert_eq!(check(root, &r, events).await, Receipt::Pending, "{case}");
        }
    }
    #[tokio::test]
    async fn expiry_sync_and_already_completed_noop_are_distinct_from_applied_admin_decision() {
        for status in [3, 4, 7] {
            let (mut root, r, _) = fixture(false, false, status);
            let events = match status {
                3 => vec![signal(
                    "EventResolved",
                    &[
                        u("eventId", 73, 64),
                        u("winner", 2, 8),
                        Token::new("payWinners", TokenValue::Bool(true)),
                    ],
                    2,
                )],
                4 => vec![signal(
                    "EventCancelled",
                    &[u("eventId", 73, 64), u("refundMode", 2, 8)],
                    2,
                )],
                _ => vec![],
            };
            root["dst_transaction"]["out_msgs"] =
                json!(events.iter().map(|e| e["id"].clone()).collect::<Vec<_>>());
            let expected = if status == 7 {
                MarketOutcome::AdminDecisionUnchanged { event_id: 73 }
            } else {
                MarketOutcome::AdminDecisionSuperseded {
                    event_id: 73,
                    cancelled: status == 4,
                    winner: if status == 4 { 0 } else { 2 },
                }
            };
            assert_eq!(
                check(root.clone(), &r, events.clone()).await,
                Receipt::Admin(expected)
            );
            if status != 7 {
                let mut wrong = r.clone();
                wrong.reviewed_status = 7;
                assert_eq!(check(root, &wrong, events).await, Receipt::Pending);
            }
        }
    }
    #[tokio::test]
    async fn unrelated_global_event_is_not_fetched_and_failed_admin_execution_is_rejected() {
        let (mut root, r, _) = fixture(false, false, 4);
        root["dst_transaction"]["aborted"] = json!(true);
        assert!(matches!(
            check(root, &r, vec![]).await,
            Receipt::Rejected(_)
        ));
        let (root, r, _) = fixture(false, false, 4);
        let mut wrong = root.clone();
        wrong["id"] = json!("f".repeat(64));
        assert_eq!(
            receipt_with(root["id"].as_str().unwrap(), &r, |_| {
                let wrong = wrong.clone();
                async move { Ok(vec![wrong]) }
            })
            .await
            .unwrap(),
            Receipt::Pending
        );
    }
}
