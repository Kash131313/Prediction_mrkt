use super::*;
use crate::native_admin::actions::{AdminRequest, MarketOutcome};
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
        && crate::native_admin::actions::tok_u64(&call.tokens, "eventId").ok() == Some(request.event_id)
        && crate::native_admin::actions::tok_bool(&call.tokens, "refundAll").ok() == Some(request.refund_all)
        && crate::native_admin::actions::tok_bool(&call.tokens, "payWinners").ok() == Some(request.pay_winners)
        && crate::native_admin::actions::tok_bool(&call.tokens, "freezePayouts").ok()
            == Some(request.freeze_payouts)
        && crate::native_admin::actions::tok_u64(&call.tokens, "winner").ok() == Some(request.winner as u64)
        && crate::native_admin::actions::tok_string(&call.tokens, "comment")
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
                    || crate::native_admin::actions::tok_u64(t, "eventId").ok() != Some(request.event_id)
                    || !crate::native_admin::actions::tok_string(t, "comment")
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
                    || crate::native_admin::actions::tok_u64(t, "eventId").ok() != Some(request.event_id)
                    || crate::native_admin::actions::tok_u64(t, "winner").ok() != Some(request.winner as u64)
                    || crate::native_admin::actions::tok_bool(t, "refundAll").ok() != Some(request.refund_all)
                    || crate::native_admin::actions::tok_bool(t, "payWinners").ok() != Some(request.pay_winners)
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
                    crate::native_admin::actions::tok_u64(t, "winner")
                        .ok()
                        .filter(|w| (1..=2).contains(w))
                        .map(|w| w as u8)
                };
                if automatic.is_some()
                    || winner.is_none()
                    || crate::native_admin::actions::tok_u64(t, "eventId").ok() != Some(request.event_id)
                    || if cancelled {
                        request.reviewed_status != 4
                            || crate::native_admin::actions::tok_u64(t, "refundMode").ok() != Some(2)
                    } else {
                        request.reviewed_status != 3
                            || crate::native_admin::actions::tok_bool(t, "payWinners").ok() != Some(true)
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

