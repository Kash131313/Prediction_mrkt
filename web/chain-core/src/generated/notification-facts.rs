//! Notification facts come from finalized PM transaction BOCs, not today's status.
use super::*;
use crate::blockchain;
use serde_json::{json, Value};
use tvm_abi::token::Detokenizer;
use tvm_block::{TrComputePhase, Transaction, TransactionDescr};
const READ: &str = "WATCHER_MARKET_PROOF";
const WANTED: &[&str] = &[
    "EventCreated",
    "InvitationAccepted",
    "InvitationRejected",
    "PrivateBetPublished",
    "BetPlaced",
    "ListingCreated",
    "ListingCancelled",
    "ListingBought",
    "ResultProposed",
    "ResultAnnounced",
    "EventResolved",
    "EventCancelled",
    "DisputeOpened",
    "AdminResolved",
];
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Fact {
    pub message_id: String,
    pub transaction_id: String,
    pub event_id: u64,
    pub kind: String,
    pub data: Value,
}
pub fn number(data: &Value, key: &str) -> Result<u64, String> {
    let n = if let Some(n) = data[key].as_u64() {
        Some(n)
    } else {
        data[key].as_str().and_then(|s| {
            if let Some(h) = s.strip_prefix("0x") {
                u64::from_str_radix(h, 16).ok()
            } else {
                s.parse().ok()
            }
        })
    };
    n.filter(|n| *n <= 9_007_199_254_740_991)
        .ok_or_else(|| READ.into())
}
pub fn address(data: &Value, key: &str) -> Result<String, String> {
    let raw = data[key].as_str().ok_or(READ)?;
    let account = raw.strip_prefix("0:").ok_or(READ)?;
    if account.len() != 64
        || account == "0".repeat(64)
        || !account.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err(READ.into());
    }
    Ok(format!(
        "{}::{}",
        blockchain::DAPP_ID,
        account.to_ascii_lowercase()
    ))
}
fn facts_from_tx(node: &Value) -> Result<Vec<Fact>, String> {
    if node["status_name"] != "Finalized"
        || !creation_receipt::same_address(node["account_addr"].as_str().ok_or(READ)?, PM_ADDRESS)
    {
        return Err(READ.into());
    }
    let bytes = blockchain::b64_decode(node["boc"].as_str().ok_or(READ)?)?;
    if bytes.len() > 16 * 1024 * 1024 {
        return Err(READ.into());
    }
    let cell = read_single_root_boc(&bytes).map_err(|_| READ)?;
    let id = hex::encode(cell.repr_hash().as_slice());
    if node["id"]
        .as_str()
        .ok_or(READ)?
        .strip_prefix("transaction/")
        .unwrap_or(node["id"].as_str().unwrap())
        != id
    {
        return Err(READ.into());
    }
    let tx = Transaction::construct_from_cell(cell).map_err(|_| READ)?;
    if tx.account_id().to_hex_string() != blockchain::extract_account_id(PM_ADDRESS) {
        return Err(READ.into());
    }
    let TransactionDescr::Ordinary(description) = tx.read_description().map_err(|_| READ)? else {
        return Ok(Vec::new());
    };
    if description.aborted
        || !matches!(description.compute_ph,TrComputePhase::Vm(ref vm) if vm.success)
    {
        return Ok(Vec::new());
    }
    let abi = Contract::load(PM_ABI_JSON.as_bytes()).map_err(|_| READ)?;
    let incoming = tx.read_in_msg().map_err(|_| READ)?;
    let call = incoming
        .as_ref()
        .filter(|m| {
            m.is_internal() && m.dst_ref().map(ToString::to_string).as_deref() == Some(PM_ADDRESS)
        })
        .and_then(|m| m.body())
        .and_then(|body| SliceData::load_cell(body.into_cell()).ok())
        .and_then(|body| abi.decode_input(body, true, false).ok());
    let mut outgoing = Vec::new();
    tx.out_msgs
        .iterate_slices(|mut slice| {
            outgoing.push(slice.checked_drain_reference()?);
            Ok(true)
        })
        .map_err(|_| READ)?;
    if outgoing.len() > 4096 {
        return Err(READ.into());
    }
    let mut messages = Vec::new();
    let mut facts = Vec::new();
    let mut rejected = false;
    for cell in outgoing {
        let message = Message::construct_from_cell(cell.clone()).map_err(|_| READ)?;
        let source = message.src_ref().map(ToString::to_string).ok_or(READ)?;
        if source != PM_ADDRESS {
            return Err(READ.into());
        }
        if message.is_outbound_external() {
            if let Some(body) = message.body() {
                // ABI layout is relative to the standalone payload, not the
                // bit offset of an inline body inside the message header.
                let body = SliceData::load_cell(body.into_cell()).map_err(|_| READ)?;
                let mut peek = body.clone();
                let event_id = peek.get_next_u32().map_err(|_| READ)?;
                if let Some(event) = abi
                    .events()
                    .values()
                    .find(|event| event.get_id() == event_id)
                {
                    if event.name == "OperationRejected" {
                        rejected = true;
                    }
                    if WANTED.contains(&event.name.as_str()) {
                        let tokens = event.decode_input(body, false).map_err(|_| READ)?;
                        let mut data =
                            Detokenizer::detokenize_to_json_value(&tokens).map_err(|_| READ)?;
                        let field = if [
                            "EventCreated",
                            "InvitationAccepted",
                            "InvitationRejected",
                            "PrivateBetPublished",
                        ]
                        .contains(&event.name.as_str())
                        {
                            "id"
                        } else {
                            "eventId"
                        };
                        let event_id = number(&data, field)?;
                        if event_id == 0 {
                            return Err(READ.into());
                        }
                        if event.name == "EventCreated" && data["isPrivate"] == true {
                            let call = call
                                .as_ref()
                                .filter(|c| {
                                    ["createEvent", "createEventWithBettingDeadline"]
                                        .contains(&c.function_name.as_str())
                                })
                                .ok_or(READ)?;
                            let args = Detokenizer::detokenize_to_json_value(&call.tokens)
                                .map_err(|_| READ)?;
                            if args["isPrivate"] != true {
                                return Err(READ.into());
                            }
                            let actor = incoming
                                .as_ref()
                                .and_then(|m| m.src_ref())
                                .map(ToString::to_string)
                                .ok_or(READ)?;
                            if data["creator"].as_str() != Some(actor.as_str()) {
                                return Err(READ.into());
                            }
                            data["opponent"] = args["opponent"].clone();
                            address(&data, "opponent")?;
                        }
                        facts.push(Fact {
                            message_id: hex::encode(cell.repr_hash().as_slice()),
                            transaction_id: id.clone(),
                            event_id,
                            kind: event.name.clone(),
                            data,
                        });
                    }
                }
            }
        }
        messages.push(message);
    }
    // Legacy PM5 has no event for the first publication approval. Its successful
    // call plus a retained nonzero token deposit proves acceptance. A full refund,
    // rejection, terminal transition or zero-value call never becomes approval.
    let actions_complete = description
        .action
        .as_ref()
        .map(|a| {
            a.valid && a.success && !a.no_funds && a.result_code == 0 && a.skipped_actions == 0
        })
        .unwrap_or(messages.is_empty());
    if actions_complete
        && !rejected
        && !facts.iter().any(|f| {
            matches!(
                f.kind.as_str(),
                "EventCancelled" | "EventResolved" | "PrivateBetPublished" | "AdminResolved"
            )
        })
    {
        if let (Some(call), Some(incoming)) = (
            call.as_ref()
                .filter(|c| c.function_name == "requestPublication"),
            incoming.as_ref(),
        ) {
            let actor = incoming.src_ref().map(ToString::to_string).ok_or(READ)?;
            let credits = description
                .credit_ph
                .as_ref()
                .map(|c| blockchain::ecc_balances_nano(&c.credit))
                .transpose()?
                .unwrap_or_default();
            let mut returned: std::collections::HashMap<u32, u128> =
                std::collections::HashMap::new();
            for m in &messages {
                if m.is_internal()
                    && m.dst_ref().map(ToString::to_string).as_deref() == Some(&actor)
                {
                    for (token, value) in blockchain::ecc_balances_nano(m.value().ok_or(READ)?)? {
                        let entry = returned.entry(token).or_default();
                        *entry = entry.checked_add(value).ok_or(READ)?;
                    }
                }
            }
            let retained = credits
                .iter()
                .any(|(token, value)| *value > returned.get(token).copied().unwrap_or(0));
            if retained {
                let mut data =
                    Detokenizer::detokenize_to_json_value(&call.tokens).map_err(|_| READ)?;
                let event_id = number(&data, "eventId")?;
                data["actor"] = json!(actor);
                address(&data, "actor")?;
                let message_id = hex::encode(tx.in_msg_cell().ok_or(READ)?.repr_hash().as_slice());
                facts.push(Fact {
                    message_id,
                    transaction_id: id,
                    event_id,
                    kind: "PublicationRequested".into(),
                    data,
                });
            }
        }
    }
    Ok(facts)
}
pub fn decode(node: &Value) -> Result<Vec<Fact>, String> {
    facts_from_tx(node).map_err(|_| READ.into())
}


#[cfg(test)]
#[path="notification-facts-tests.rs"]
mod tests;
#[cfg(test)]
pub(super) fn flow_fixture_browser()->Vec<Value>{tests::flow_fixture()}
