//! MarketOperation is confirmed by the event emitted by OUR message chain, never by
//! the global nextEventId. Read-only queries; this module never resends a call.
use serde_json::Value;
use num_bigint::BigUint;
use tvm_abi::{Contract, Token};
use tvm_types::{read_single_root_boc, SliceData};
use crate::blockchain::{self, DAPP_ID, PM_ADDRESS, PM_ABI_JSON};

pub(super) const PENDING_PREFIX: &str = "[CREATE_PENDING]";
pub(super) const REFUNDED_PREFIX: &str = "[BET_REFUNDED]";
#[path = "market_admin_receipt.rs"]
mod admin_receipt;
#[path = "market_config_receipt.rs"]
mod config_receipt;
pub(super) use config_receipt::{wait as wait_for_config,check as recheck_config,legacy as recheck_legacy_config};

#[path = "market_withdraw_receipt.rs"]
mod withdraw_receipt;
pub(super) use withdraw_receipt::{wait as wait_for_withdraw,check as recheck_withdraw};

#[path = "market_ban_receipt.rs"]
mod ban_receipt;
pub(super) use ban_receipt::{wait as wait_for_ban,check as recheck_ban};

const MAX_OUT_MESSAGES: usize = 512; // Up to 240 payouts plus signals/service messages.
const QUERY_BATCH: usize = 32;

#[derive(Debug, PartialEq)]
enum Receipt {
    Pending,
    Admin(super::MarketOutcome),
    Created(u64),
    BetPlaced(u64),
    InvitationAccepted(u64),
    Refunded,
    DisputeOpened(u64),
    PositionBought(u64),
    PayoutReceived(u64, String),
    PayoutEmpty(u64),
    Settlement(super::MarketOutcome),
    Finalization(super::MarketOutcome),
    Timeout(u64,u8),
    TimeoutUnchanged(u64),
    Resolution(super::MarketOutcome),
    Cancellation(super::MarketOutcome),
    PrivateResult(super::MarketOutcome),
    InvitationDeclined(u64),
    Publication(super::MarketOutcome),
    Listing(super::MarketOutcome),
    Rejected(String),
}

fn hash(value: &str) -> Option<&str> {
    let value = value.strip_prefix("message/").unwrap_or(value);
    (value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())).then_some(value)
}

fn accepted_hash(accepted: &str) -> Option<&str> {
    hash(accepted.strip_prefix("accepted:")?.split(':').next()?)
}

pub(super) fn same_address(actual: &str, expected: &str) -> bool {
    let account = expected.strip_prefix("0:").unwrap_or(expected);
    if let Some((dapp, id)) = actual.split_once("::") {
        return dapp.eq_ignore_ascii_case(DAPP_ID) && id.eq_ignore_ascii_case(account);
    }
    actual.strip_prefix("0:").is_some_and(|id| id.eq_ignore_ascii_case(account))
}

// out_messages can be null on the official node for indexed transactions.
// Resolve the explicit out_msgs hashes instead of depending on that relation.
fn messages_query(ids: &[String]) -> Result<String, String> {
    if ids.is_empty() || ids.len() > QUERY_BATCH || ids.iter().any(|id| hash(id).is_none()) {
        return Err("Invalid receipt message identifiers".into());
    }
    let fields = ids.iter().enumerate().map(|(i, id)| format!(
        r#"m{i}:message(hash:"{}") {{ id boc src dst msg_type body value_other {{ currency value }}
          dst_transaction {{ id boc in_msg account_addr status_name aborted compute {{ success }} out_msgs }}
        }}"#, hash(id).unwrap()
    )).collect::<Vec<_>>().join("\n");
    Ok(format!("{{ blockchain {{ {fields} }} }}"))
}

pub(super) async fn messages(ids: &[String]) -> Result<Vec<Value>, String> {
    if ids.is_empty() || ids.len() > MAX_OUT_MESSAGES { return Err("Invalid receipt size".into()); }
    let mut result = Vec::with_capacity(ids.len());
    for batch in ids.chunks(QUERY_BATCH) { result.extend(message_batch(batch).await?); }
    Ok(result)
}

async fn message_batch(ids: &[String]) -> Result<Vec<Value>, String> {
    let query = messages_query(ids)?;
    let ids = ids.iter().map(|id| hash(id).unwrap().to_owned()).collect::<Vec<_>>();
    blockchain::receipt_network::read(&query, &ids).await
}

// None means insufficient/freshly indexed data, not a rejection.
fn executed(message: &Value, account: &str) -> Option<bool> {
    let tx = &message["dst_transaction"];
    let message_id = hash(message["id"].as_str()?)?;
    if tx["status_name"].as_str() != Some("Finalized")
        || !same_address(tx["account_addr"].as_str()?, account)
        || hash(tx["in_msg"].as_str()?) != Some(message_id) {
        return None;
    }
    match (tx["aborted"].as_bool(), tx["compute"]["success"].as_bool()) {
        (Some(true), _) | (_, Some(false)) => Some(false),
        (Some(false), Some(true)) => Some(true),
        _ => None,
    }
}

// Receiving tokens and successfully executing a contract method are different
// phases. Non-bouncing payments can be credited even if the recipient's compute
// phase aborts. In that case require the actual finalized transaction BOC.
fn payment_delivered(message: &Value, account: &str) -> bool {
    if executed(message, account) == Some(true) { return true; }
    payment_credit(message, account).is_some()
}
fn payment_credit(message: &Value, account: &str) -> Option<()> {
    use tvm_block::{Deserializable, Message, TransactionDescr};
    use blockchain::wallet_transfer_receipt::{cell, tx};
    let canonical = blockchain::to_legacy_address(account);
    if !same_address(account, &canonical) { return None; }
    let root = cell(message)?;
    let payment = Message::construct_from_cell(root.clone()).ok()?;
    let header = payment.int_header()?;
    if header.dst.to_string() != canonical
        || !same_address(message["dst"].as_str()?, &canonical)
        || !same_address(message["src"].as_str()?, &header.src.to_string()) { return None; }
    let values = message["value_other"].as_array()?;
    if values.len() != 1 { return None; }
    let token = [1u32,2,3].into_iter().find(|id| values[0]["currency"].as_f64() == Some(*id as f64))?;
    let raw = values[0]["value"].as_str()?;
    let amount = raw.strip_prefix("0x").map(|s| u128::from_str_radix(s,16)).unwrap_or_else(|| raw.parse()).ok()?;
    if amount == 0 { return None; }
    let mut expected = tvm_block::CurrencyCollection::default();
    expected.set_other(token,amount).ok()?;
    if header.value.other != expected.other { return None; }
    let transaction = tx(&message["dst_transaction"], &root, &canonical)?;
    let TransactionDescr::Ordinary(descr) = transaction.read_description().ok()? else { return None; };
    (descr.bounce.is_none() && descr.credit_ph?.credit.other == expected.other).then_some(())
}

fn outgoing(message: &Value) -> Option<Vec<String>> {
    let values = message["dst_transaction"]["out_msgs"].as_array()?;
    if values.len() > MAX_OUT_MESSAGES { return None; }
    let ids: Vec<String> = values.iter().map(|id| hash(id.as_str()?).map(str::to_owned)).collect::<Option<_>>()?;
    let unique = ids.iter().map(|id| id.to_ascii_lowercase()).collect::<std::collections::HashSet<_>>();
    (unique.len() == ids.len()).then_some(ids)
}

pub(super) fn event_tokens(message: &Value, name: &str) -> Option<Vec<Token>> {
    // Acki Nacki emits both legacy ExtOut (2) and ExtOutMsgInfoV2 (4).
    if !matches!(message["msg_type"].as_u64(), Some(2 | 4))
        || !same_address(message["src"].as_str()?, PM_ADDRESS) { return None; }
    let bytes = blockchain::b64_decode(message["body"].as_str()?).ok()?;
    let body = SliceData::load_cell(read_single_root_boc(&bytes).ok()?).ok()?;
    let abi = Contract::load(PM_ABI_JSON.as_bytes()).ok()?;
    abi.event(name).ok()?.decode_input(body, false).ok()
}

fn creation_result(events: &[Value], creator: &str, private: bool, deadline: u32) -> Receipt {
    let mut result = Receipt::Pending;
    for message in events {
        let candidate = if let Some(tokens) = event_tokens(message, "EventCreated") {
            let owner = super::tok_address(&tokens, "creator").unwrap_or_default();
            let id = super::tok_u64(&tokens, "id").unwrap_or(0);
            if id == 0 || !same_address(&owner, creator)
                || super::tok_bool(&tokens, "isPrivate").ok() != Some(private)
                || super::tok_u64(&tokens, "deadline").ok() != Some(deadline as u64) {
                return Receipt::Pending;
            }
            Receipt::Created(id)
        } else if let Some(tokens) = event_tokens(message, "OperationRejected") {
            let user = super::tok_address(&tokens, "user").unwrap_or_default();
            if !same_address(&user, creator) { return Receipt::Pending; }
            let reason = super::tok_u64(&tokens, "reason").unwrap_or(0);
            Receipt::Rejected(format!("Market rejected creation (code {reason}). Check the event conditions and wallet history."))
        } else { continue; };
        // One call must have exactly one business outcome. Ambiguity is pending.
        if result != Receipt::Pending { return Receipt::Pending; }
        result = candidate;
    }
    result
}

#[derive(Clone, Copy)]
enum Expected<'a> {
    Creation { private: bool, deadline: u32 },
    Dispute { event_id: u64 },
    Bet { request: &'a super::BetRequest, token: u32 },
    Purchase { request: &'a super::PurchaseRequest, token: u32 },
    Claim { event_id: u64, token: u32 },
    PositionClaim { event_id: u64, token: u32, amount: &'a str },
    Resolution { request: &'a super::ResolutionRequest, token: u32 },
    Cancellation { request: &'a super::CancellationRequest, token: u32 },
    PrivateResult { request: &'a super::PrivateResultRequest, token: u32 },
    InvitationRejection { request: &'a super::InvitationRejectionRequest },
    Publication { request: &'a super::PublicationRequest, token: u32 },
    Listing { request: &'a super::ListingRequest, token: u32 },
    Timeout { request: &'a super::TimeoutRequest, token: u32 },
    Finalization { request: &'a super::FinalizationRequest, token: u32 },
    Settlement { request: &'a super::SettlementRequest, token: u32 },
}

fn exact_currency(message: &Value, token: u32, amount: &str) -> bool {
    let Some(values) = message["value_other"].as_array() else { return false; };
    if values.len() != 1 || values[0]["currency"].as_f64() != Some(token as f64) { return false; }
    let Some(raw) = values[0]["value"].as_str() else { return false; };
    let parsed = raw.strip_prefix("0x").map(|n| u128::from_str_radix(n, 16)).unwrap_or_else(|| raw.parse::<u128>());
    matches!((parsed, amount.parse::<u128>()), (Ok(actual), Ok(expected)) if actual == expected && actual > 0)
}

fn bet_result(events: &[Value], wallet: &str, request: &super::BetRequest, token: u32) -> Receipt {
    let mut placed = None;
    let mut accepted = false;
    let mut rejected = false;
    let mut refunds = Vec::new();
    for message in events {
        if let Some(tokens) = event_tokens(message, "BetPlaced") {
            let id = super::tok_u64(&tokens, "betId").unwrap_or(0);
            if placed.is_some() || id == 0
                || !same_address(&super::tok_address(&tokens, "owner").unwrap_or_default(), wallet)
                || super::tok_u64(&tokens, "eventId").ok() != Some(request.event_id)
                || super::tok_u64(&tokens, "outcome").ok() != Some(request.outcome_index as u64)
                || super::tok_u64(&tokens, "poolKind").ok() != Some(if request.invitation { 1 } else { 2 })
                || super::tok_u128(&tokens, "amount").ok().map(|n| n.to_string()) != Some(request.amount.clone()) {
                return Receipt::Pending;
            }
            placed = Some(id);
        } else if let Some(tokens) = event_tokens(message, "InvitationAccepted") {
            if !request.invitation || accepted
                || super::tok_u64(&tokens, "id").ok() != Some(request.event_id)
                || !same_address(&super::tok_address(&tokens, "opponent").unwrap_or_default(), wallet)
                || super::tok_u128(&tokens, "stake").ok().map(|n| n.to_string()) != Some(request.amount.clone()) {
                return Receipt::Pending;
            }
            accepted = true;
        } else if let Some(tokens) = event_tokens(message, "OperationRejected") {
            if rejected || !same_address(&super::tok_address(&tokens, "user").unwrap_or_default(), wallet) {
                return Receipt::Pending;
            }
            rejected = true;
        } else if message["msg_type"].as_u64() == Some(0)
            && same_address(message["src"].as_str().unwrap_or(""), PM_ADDRESS)
            && same_address(message["dst"].as_str().unwrap_or(""), wallet) {
            refunds.push(message);
        }
    }
    if let Some(id) = placed {
        return if rejected || !refunds.is_empty() || request.invitation != accepted { Receipt::Pending }
            else if request.invitation { Receipt::InvitationAccepted(id) } else { Receipt::BetPlaced(id) };
    }
    // Rejection or a successful no-op does not prove that the money came back.
    // Follow the exact outgoing refund to the wallet and verify its execution.
    if !accepted && refunds.len() == 1 && exact_currency(refunds[0], token, &request.amount)
        && payment_delivered(refunds[0], wallet) {
        Receipt::Refunded
    } else { Receipt::Pending }
}

fn purchase_result(events: &[Value], wallet: &str, request: &super::PurchaseRequest, token: u32) -> Receipt {
    let Ok(sent) = request.price.parse::<u128>() else { return Receipt::Pending; };
    let mut bought = None;
    let mut rejected = false;
    let mut payments = Vec::new();
    let mut ids = std::collections::HashSet::new();
    for message in events {
        let Some(id) = message["id"].as_str().and_then(hash) else { return Receipt::Pending; };
        if !ids.insert(id.to_ascii_lowercase())
            || !same_address(message["src"].as_str().unwrap_or(""), PM_ADDRESS) {
            return Receipt::Pending;
        }
        if let Some(tokens) = event_tokens(message, "ListingBought") {
            let price = super::tok_u128(&tokens, "price").unwrap_or(0);
            if bought.is_some() || price == 0 || price > sent
                || super::tok_u64(&tokens, "betId").ok() != Some(request.bet_id)
                || super::tok_u64(&tokens, "eventId").ok() != Some(request.event_id)
                || !same_address(&super::tok_address(&tokens, "seller").unwrap_or_default(), &request.seller)
                || !same_address(&super::tok_address(&tokens, "buyer").unwrap_or_default(), wallet) {
                return Receipt::Pending;
            }
            bought = Some(price);
        } else if let Some(tokens) = event_tokens(message, "OperationRejected") {
            if rejected || !same_address(&super::tok_address(&tokens, "user").unwrap_or_default(), wallet) {
                return Receipt::Pending;
            }
            rejected = true;
        } else if message["msg_type"].as_u64() == Some(0) {
            let Some(values) = message["value_other"].as_array() else { return Receipt::Pending; };
            if !values.is_empty() { payments.push(message); }
        }
    }
    let delivered = |message: &Value, to: &str, amount: u128| {
        same_address(message["dst"].as_str().unwrap_or(""), to)
            && exact_currency(message, token, &amount.to_string())
            && payment_delivered(message, to)
    };
    if let Some(price) = bought {
        // Legacy pending entries did not record the commission terms. A current
        // getter cannot safely reconstruct the terms used by that transaction.
        let (Some(percent), Some(recipient)) = (request.sale_percent, request.fee_recipient.as_deref())
            else { return Receipt::Pending; };
        if rejected || percent > 100 { return Receipt::Pending; }
        let fee = (price / 100) * u128::from(percent)
            + ((price % 100) * u128::from(percent)) / 100;
        let seller_amount = price - fee;
        let mut expected = Vec::new();
        if fee > 0 { expected.push((recipient, fee)); }
        if seller_amount > 0 { expected.push((request.seller.as_str(), seller_amount)); }
        if sent > price { expected.push((wallet, sent - price)); }
        if payments.len() != expected.len() { return Receipt::Pending; }
        for (address, amount) in expected {
            let Some(index) = payments.iter().position(|message| delivered(message, address, amount))
                else { return Receipt::Pending; };
            payments.remove(index);
        }
        Receipt::PositionBought(request.bet_id)
    } else if payments.len() == 1 && delivered(payments[0], wallet, sent) {
        Receipt::Refunded
    } else { Receipt::Pending }
}

fn claim_result(events: &[Value], wallet: &str, event_id: u64, token: u32) -> Receipt {
    let mut announced = Vec::new();
    let mut delivered = Vec::new();
    let mut ids = std::collections::HashSet::new();
    let mut rejected = false;
    for message in events {
        // No repeated indexed message may contribute twice to a payout.
        let Some(id) = message["id"].as_str().and_then(hash) else { return Receipt::Pending; };
        if !ids.insert(id) { return Receipt::Pending; }
        if let Some(tokens) = event_tokens(message, "WinningsClaimed") {
            if super::tok_u64(&tokens, "eventId").ok() != Some(event_id)
                || !same_address(&super::tok_address(&tokens, "claimant").unwrap_or_default(), wallet) {
                return Receipt::Pending;
            }
            let Ok(amount) = super::tok_u128(&tokens, "amount") else { return Receipt::Pending; };
            announced.push(amount);
        } else if let Some(tokens) = event_tokens(message, "OperationRejected") {
            if rejected || !same_address(&super::tok_address(&tokens, "user").unwrap_or_default(), wallet) { return Receipt::Pending; }
            rejected = true;
        } else if message["msg_type"].as_u64() == Some(0)
            && same_address(message["src"].as_str().unwrap_or(""), PM_ADDRESS)
            && same_address(message["dst"].as_str().unwrap_or(""), wallet) {
            let Some(values) = message["value_other"].as_array() else { return Receipt::Pending; };
            // Returning native gas is not a winnings/token payment.
            if values.is_empty() { continue; }
            let Some(raw) = values[0]["value"].as_str() else { return Receipt::Pending; };
            let amount = raw.strip_prefix("0x").map(|n| u128::from_str_radix(n,16)).unwrap_or_else(|| raw.parse());
            let Ok(amount) = amount else { return Receipt::Pending; };
            if !exact_currency(message, token, &amount.to_string()) || !payment_delivered(message, wallet) {
                return Receipt::Pending;
            }
            delivered.push(amount);
        }
    }
    if rejected {
        return if announced.is_empty() && delivered.is_empty() {
            Receipt::Rejected("Claim rejected. Network fees may still apply.".into())
        } else { Receipt::Pending };
    }
    if announced == [0] && delivered.is_empty() { return Receipt::PayoutEmpty(event_id); }
    if announced.is_empty() || announced.contains(&0) { return Receipt::Pending; }
    announced.sort_unstable(); delivered.sort_unstable();
    if announced != delivered { return Receipt::Pending; }
    match announced.iter().try_fold(0u128, |total, amount| total.checked_add(*amount)) {
        Some(total) => Receipt::PayoutReceived(event_id, total.to_string()),
        None => Receipt::Pending,
    }
}

fn position_claim_result(events: &[Value], wallet: &str, event_id: u64, token: u32, amount: &str) -> Receipt {
    let result = claim_result(events, wallet, event_id, token);
    // claimPosition emits one signal. A stale or inconsistent quote cannot confirm a different payout.
    if let Receipt::PayoutReceived(_, ref paid) = result {
        if paid != amount || events.iter().filter(|e| event_tokens(e,"WinningsClaimed").is_some()).count() != 1 {
            return Receipt::Pending;
        }
    }
    result
}

fn expected_claim(request: &super::ClaimRequest, token: u32) -> Expected<'_> {
    match &request.expected_amount {
        Some(amount) => Expected::PositionClaim { event_id: request.event_id, token, amount },
        None => Expected::Claim { event_id: request.event_id, token },
    }
}

// An auxiliary trace is never a business outcome or proof of delivery.
// Remove it only after matching each declared transfer to the actual multiset; retain all
// actual messages for the existing receipt/destination-execution checks.
fn without_payment_traces(events: &[Value], event_id: u64, token: u32) -> Option<std::borrow::Cow<'_, [Value]>> {
    if !events.iter().any(|m| event_tokens(m, "MarketPaymentsV1").is_some()) {
        return Some(std::borrow::Cow::Borrowed(events));
    }
    let mut ids = std::collections::HashSet::new();
    for message in events {
        if !ids.insert(hash(message["id"].as_str()?)?)
            || !same_address(message["src"].as_str()?, PM_ADDRESS) { return None; }
    }
    if !super::payment_history::valid_payment_traces(event_id, token, events) { return None; }
    Some(std::borrow::Cow::Owned(events.iter().filter(|m|
        event_tokens(m, "MarketPaymentsV1").is_none()).cloned().collect()))
}

fn settlement_result(events: &[Value], wallet: &str, request: &super::SettlementRequest, token: u32) -> Receipt {
    let Some(filtered) = without_payment_traces(events, request.event_id, token) else { return Receipt::Pending; };
    let events = filtered.as_ref();
    let mut progress = None;
    let mut rejected = false;
    let mut delivered = 0u128;
    let mut payments = 0u64;
    let mut ids = std::collections::HashSet::new();
    for message in events {
        let Some(id) = message["id"].as_str().and_then(hash) else { return Receipt::Pending; };
        if !ids.insert(id.to_ascii_lowercase()) || !same_address(message["src"].as_str().unwrap_or(""),PM_ADDRESS) { return Receipt::Pending; }
        if let Some(tokens) = event_tokens(message,"AutoSettlementProgress") {
            let (Ok(event_id),Ok(next),Ok(total),Ok(paid),Ok(amount),Ok(completed)) = (
                super::tok_u64(&tokens,"eventId"),super::tok_u64(&tokens,"nextBetIndex"),super::tok_u64(&tokens,"totalBetCount"),
                super::tok_u64(&tokens,"paidPositions"),super::tok_u128(&tokens,"totalAutoPaid"),super::tok_bool(&tokens,"completed")
            ) else { return Receipt::Pending; };
            if progress.is_some() || event_id != request.event_id || total != request.total
                || next <= request.start_index || next > total || paid > next || completed != (next == total)
                || (paid == 0) != (amount == 0) { return Receipt::Pending; }
            progress = Some((next,total,paid,amount));
        } else if let Some(tokens) = event_tokens(message,"OperationRejected") {
            if rejected || !same_address(&super::tok_address(&tokens,"user").unwrap_or_default(),wallet) { return Receipt::Pending; }
            rejected = true;
        } else if message["msg_type"].as_u64() == Some(0) {
            let Some(values) = message["value_other"].as_array() else { return Receipt::Pending; };
            if values.is_empty() { continue; } // Native service messages are not token payouts.
            let Some(raw) = values[0]["value"].as_str() else { return Receipt::Pending; };
            let Ok(amount) = raw.strip_prefix("0x").map(|v|u128::from_str_radix(v,16)).unwrap_or_else(||raw.parse()) else { return Receipt::Pending; };
            let Some(dst) = message["dst"].as_str() else { return Receipt::Pending; };
            let canonical = blockchain::to_legacy_address(dst);
            if !same_address(dst,&canonical) || !exact_currency(message,token,&amount.to_string())
                || !payment_delivered(message,&canonical) { return Receipt::Pending; }
            let Some(total) = delivered.checked_add(amount) else { return Receipt::Pending; };
            delivered = total; payments += 1;
        } else { return Receipt::Pending; } // Undecodable external signals cannot prove a no-op.
    }
    if rejected {
        return if progress.is_none() && payments == 0 { Receipt::Rejected("Settlement rejected. Network fees may apply.".into()) } else { Receipt::Pending };
    }
    match progress {
        Some((next,total,paid,amount)) if payments <= paid && delivered <= amount => Receipt::Settlement(super::MarketOutcome::SettlementAdvanced {
            event_id:request.event_id,next_index:next,total,
        }),
        None if payments == 0 => Receipt::Settlement(super::MarketOutcome::SettlementUnchanged {event_id:request.event_id}),
        _ => Receipt::Pending,
    }
}

// Finalization may return deposits/fees AND the first payout batch. These are all
// in the event currency, but must not be confused with the caller's personal winnings.
fn finalization_result(events: &[Value], wallet: &str, request: &super::FinalizationRequest, token: u32) -> Receipt {
    let Some(filtered) = without_payment_traces(events, request.event_id, token) else { return Receipt::Pending; };
    let events = filtered.as_ref();
    let mut cancelled = None;
    let mut progress = false;
    let mut rejected = false;
    let mut payments = 0;
    let mut ids = std::collections::HashSet::new();
    for message in events {
        let Some(id) = message["id"].as_str().and_then(hash) else { return Receipt::Pending; };
        if !ids.insert(id.to_ascii_lowercase()) || !same_address(message["src"].as_str().unwrap_or(""),PM_ADDRESS) { return Receipt::Pending; }
        if let Some(tokens) = event_tokens(message,"EventResolved") {
            if cancelled.is_some() || super::tok_u64(&tokens,"eventId").ok() != Some(request.event_id)
                || super::tok_u8(&tokens,"winner").ok() != Some(request.winner)
                || super::tok_bool(&tokens,"payWinners").ok() != Some(true) { return Receipt::Pending; }
            cancelled = Some(false);
        } else if let Some(tokens) = event_tokens(message,"EventCancelled") {
            if cancelled.is_some() || super::tok_u64(&tokens,"eventId").ok() != Some(request.event_id) { return Receipt::Pending; }
            cancelled = Some(true);
        } else if let Some(tokens) = event_tokens(message,"AutoSettlementProgress") {
            let (Ok(event_id),Ok(next),Ok(total),Ok(paid),Ok(amount),Ok(completed)) = (
                super::tok_u64(&tokens,"eventId"),super::tok_u64(&tokens,"nextBetIndex"),super::tok_u64(&tokens,"totalBetCount"),
                super::tok_u64(&tokens,"paidPositions"),super::tok_u128(&tokens,"totalAutoPaid"),super::tok_bool(&tokens,"completed")
            ) else { return Receipt::Pending; };
            if progress || event_id != request.event_id || next > total || paid > next
                || completed != (next == total) || (paid == 0) != (amount == 0) { return Receipt::Pending; }
            progress = true;
        } else if let Some(tokens) = event_tokens(message,"OperationRejected") {
            if rejected || !same_address(&super::tok_address(&tokens,"user").unwrap_or_default(),wallet) { return Receipt::Pending; }
            rejected = true;
        } else if message["msg_type"].as_u64() == Some(0) {
            let Some(values) = message["value_other"].as_array() else { return Receipt::Pending; };
            if values.is_empty() { continue; }
            let Some(raw) = values[0]["value"].as_str() else { return Receipt::Pending; };
            let Ok(amount) = raw.strip_prefix("0x").map(|v|u128::from_str_radix(v,16)).unwrap_or_else(||raw.parse()) else { return Receipt::Pending; };
            let Some(dst) = message["dst"].as_str() else { return Receipt::Pending; };
            let canonical = blockchain::to_legacy_address(dst);
            if !same_address(dst,&canonical) || !exact_currency(message,token,&amount.to_string())
                || !payment_delivered(message,&canonical) { return Receipt::Pending; }
            payments += 1;
        } else { return Receipt::Pending; }
    }
    if rejected {
        return if cancelled.is_none() && !progress && payments == 0 { Receipt::Rejected("Завершение отклонено. Сетевая комиссия могла списаться.".into()) } else { Receipt::Pending };
    }
    match cancelled {
        Some(cancelled) => Receipt::Finalization(super::MarketOutcome::EventFinalized {event_id:request.event_id,cancelled}),
        None if !progress && payments == 0 => Receipt::Finalization(super::MarketOutcome::FinalizationUnchanged {event_id:request.event_id}),
        _ => Receipt::Pending,
    }
}

fn timeout_result(events: &[Value], wallet: &str, request: &super::TimeoutRequest, token: u32) -> Receipt {
    if request.refund_mode==2 {
        // _syncEvent can be superseded by an administrator or another caller.
        // Only our cancellation signal proves that this call started the refund.
        let cancelled=events.iter().any(|m|event_tokens(m,"EventCancelled").is_some());
        if cancelled && !events.iter().any(|m|event_tokens(m,"AutoSettlementProgress")
            .is_some_and(|t|super::tok_u64(&t,"nextBetIndex").is_ok_and(|n|n>0))) {return Receipt::Pending;}
        return match result_transition(events,wallet,request.event_id,None,&[2],token) {
            Receipt::Resolution(super::MarketOutcome::ResolutionCancelled{event_id,refund_mode:2})=>Receipt::Timeout(event_id,2),
            Receipt::Resolution(super::MarketOutcome::ResolutionUnchanged{event_id})=>Receipt::TimeoutUnchanged(event_id),
            Receipt::Rejected(_)=>Receipt::Rejected("Запуск возврата после спора отклонён. Сетевая комиссия могла списаться.".into()),
            _=>Receipt::Pending,
        };
    }
    // Reuse the transition verifier for all outgoing transfers and progress signals.
    // Unlike finalizeEvent, triggerTimeout has no legitimate silent-success path.
    for message in events {
        if event_tokens(message,"EventResolved").is_some() { return Receipt::Pending; }
        if let Some(tokens) = event_tokens(message,"EventCancelled") {
            if super::tok_u64(&tokens,"eventId").ok() != Some(request.event_id)
                || super::tok_u8(&tokens,"refundMode").ok() != Some(request.refund_mode) { return Receipt::Pending; }
        }
    }
    let transition = super::FinalizationRequest {event_id:request.event_id,winner:1};
    match finalization_result(events,wallet,&transition,token) {
        Receipt::Finalization(super::MarketOutcome::EventFinalized {cancelled:true,..}) => Receipt::Timeout(request.event_id,request.refund_mode),
        Receipt::Rejected(_) => Receipt::Rejected("Возврат по истечении срока отклонён. Сетевая комиссия могла списаться.".into()),
        _ => Receipt::Pending,
    }
}

fn resolution_result(events: &[Value], wallet: &str, request: &super::ResolutionRequest, token: u32) -> Receipt {
    result_transition(events,wallet,request.event_id,Some(request.winner),&[1,2,6],token)
}

fn cancellation_result(events: &[Value], wallet: &str, request: &super::CancellationRequest, token: u32) -> Receipt {
    // _syncEvent can apply a deadline or finish a previously announced result.
    // A new ResultAnnounced is never a valid outcome of cancelEvent.
    match result_transition(events,wallet,request.event_id,None,&[1,2,request.refund_mode],token) {
        Receipt::Resolution(super::MarketOutcome::ResolutionCancelled {event_id,refund_mode}) =>
            Receipt::Cancellation(super::MarketOutcome::CancellationApplied {event_id,refund_mode}),
        Receipt::Resolution(super::MarketOutcome::ResolutionUnchanged {event_id}) =>
            Receipt::Cancellation(super::MarketOutcome::CancellationUnchanged {event_id}),
        Receipt::Rejected(_) => Receipt::Rejected("Отмена отклонена. Сетевая комиссия могла списаться.".into()),
        _ => Receipt::Pending,
    }
}

fn invitation_rejection_result(events:&[Value],wallet:&str,event_id:u64)->Receipt {
    let mut declined=false;
    let mut cancelled=false;
    let mut ids=std::collections::HashSet::new();
    for message in events {
        let Some(id)=message["id"].as_str().and_then(hash) else {return Receipt::Pending;};
        if !ids.insert(id.to_ascii_lowercase()) || !same_address(message["src"].as_str().unwrap_or(""),PM_ADDRESS) {return Receipt::Pending;}
        if let Some(tokens)=event_tokens(message,"InvitationRejected") {
            if declined || super::tok_u64(&tokens,"id").ok()!=Some(event_id)
                || !same_address(&super::tok_address(&tokens,"opponent").unwrap_or_default(),wallet) {return Receipt::Pending;}
            declined=true;
        } else if let Some(tokens)=event_tokens(message,"EventCancelled") {
            if cancelled || super::tok_u64(&tokens,"eventId").ok()!=Some(event_id)
                || super::tok_u8(&tokens,"refundMode").ok()!=Some(4) {return Receipt::Pending;}
            cancelled=true;
        } else if message["msg_type"].as_u64()!=Some(0)
            || !message["value_other"].as_array().is_some_and(|v|v.is_empty()) {return Receipt::Pending;}
    }
    // This method emits both signals and does not send refunds or run settlement.
    if declined && cancelled {Receipt::InvitationDeclined(event_id)}else{Receipt::Pending}
}

fn private_result_result(events:&[Value],wallet:&str,request:&super::PrivateResultRequest,token:u32)->Receipt {
    if events.iter().any(|m|event_tokens(m,"ResultProposed").is_some()) {
        if request.confirm { return Receipt::Pending; }
        let mut proposed=false;
        let mut ids=std::collections::HashSet::new();
        for message in events {
            let Some(id)=message["id"].as_str().and_then(hash) else {return Receipt::Pending;};
            if !ids.insert(id.to_ascii_lowercase()) || !same_address(message["src"].as_str().unwrap_or(""),PM_ADDRESS) {return Receipt::Pending;}
            if let Some(tokens)=event_tokens(message,"ResultProposed") {
                if proposed || super::tok_u64(&tokens,"eventId").ok()!=Some(request.event_id)
                    || super::tok_u8(&tokens,"winner").ok()!=Some(request.winner)
                    || !same_address(&super::tok_address(&tokens,"actor").unwrap_or_default(),wallet) {return Receipt::Pending;}
                proposed=true;
            } else if message["msg_type"].as_u64()!=Some(0)
                || !message["value_other"].as_array().is_some_and(|v|v.is_empty()) { return Receipt::Pending; }
        }
        return Receipt::PrivateResult(super::MarketOutcome::PrivateResultProposed{event_id:request.event_id,winner:request.winner});
    }
    let announced=if request.confirm {Some(request.winner)}else{None};
    match result_transition(events,wallet,request.event_id,announced,&[1,2],token) {
        Receipt::Resolution(super::MarketOutcome::ResultAnnounced{event_id,winner,cooling_end}) =>
            Receipt::PrivateResult(super::MarketOutcome::PrivateResultCooling{event_id,winner,cooling_end}),
        Receipt::Resolution(super::MarketOutcome::ResolutionCancelled{event_id,refund_mode}) =>
            Receipt::PrivateResult(super::MarketOutcome::PrivateResultCancelled{event_id,refund_mode}),
        Receipt::Resolution(super::MarketOutcome::ResolutionUnchanged{event_id}) => {
            // Only a confirmed EventResolved with the selected winner proves that outcome finished.
            // _syncEvent may instead process an earlier, different result; do not credit our choice.
            if request.confirm && events.iter().filter_map(|m|event_tokens(m,"EventResolved"))
                .any(|tokens|super::tok_u8(&tokens,"winner").ok()==Some(request.winner)) {
                Receipt::PrivateResult(super::MarketOutcome::PrivateResultResolved{event_id,winner:request.winner})
            } else {Receipt::PrivateResult(super::MarketOutcome::PrivateResultUnchanged{event_id})}
        },
        Receipt::Rejected(_) => Receipt::Rejected("Действие с результатом пари отклонено. Сетевая комиссия могла списаться.".into()),
        _ => Receipt::Pending,
    }
}

// Shared verifier for the transitions and all transfers emitted by _syncEvent.
fn result_transition(events: &[Value], wallet: &str, event_id: u64, announced_winner: Option<u8>, cancel_modes: &[u8], token: u32) -> Receipt {
    let Some(filtered) = without_payment_traces(events, event_id, token) else { return Receipt::Pending; };
    let events = filtered.as_ref();
    let mut transition = None;
    let mut progress = false;
    let mut rejected = false;
    let mut payments = 0;
    let mut ids = std::collections::HashSet::new();
    for message in events {
        let Some(id) = message["id"].as_str().and_then(hash) else { return Receipt::Pending; };
        if !ids.insert(id.to_ascii_lowercase()) || !same_address(message["src"].as_str().unwrap_or(""),PM_ADDRESS) { return Receipt::Pending; }
        if let Some(tokens) = event_tokens(message,"ResultAnnounced") {
            let Ok(end) = super::tok_u32(&tokens,"coolingEnd") else { return Receipt::Pending; };
            if announced_winner.is_none() || transition.is_some() || end == 0 || super::tok_u64(&tokens,"eventId").ok() != Some(event_id)
                || super::tok_u8(&tokens,"winner").ok() != announced_winner { return Receipt::Pending; }
            transition = Some(super::MarketOutcome::ResultAnnounced {event_id,winner:announced_winner.unwrap(),cooling_end:end});
        } else if let Some(tokens) = event_tokens(message,"EventCancelled") {
            let Ok(mode) = super::tok_u8(&tokens,"refundMode") else { return Receipt::Pending; };
            if transition.is_some() || !cancel_modes.contains(&mode) || super::tok_u64(&tokens,"eventId").ok() != Some(event_id) { return Receipt::Pending; }
            transition = Some(super::MarketOutcome::ResolutionCancelled {event_id,refund_mode:mode});
        } else if let Some(tokens) = event_tokens(message,"EventResolved") {
            // Another operation may have announced a result first. Our call can
            // then finish its cooling phase; this is NOT our new announcement.
            if transition.is_some() || super::tok_u64(&tokens,"eventId").ok() != Some(event_id)
                || !super::tok_u8(&tokens,"winner").is_ok_and(|w|(1..=2).contains(&w))
                || super::tok_bool(&tokens,"payWinners").ok() != Some(true) { return Receipt::Pending; }
            transition = Some(super::MarketOutcome::ResolutionUnchanged {event_id});
        } else if let Some(tokens) = event_tokens(message,"AutoSettlementProgress") {
            let (Ok(progress_event_id),Ok(next),Ok(total),Ok(paid),Ok(amount),Ok(completed)) = (
                super::tok_u64(&tokens,"eventId"),super::tok_u64(&tokens,"nextBetIndex"),super::tok_u64(&tokens,"totalBetCount"),
                super::tok_u64(&tokens,"paidPositions"),super::tok_u128(&tokens,"totalAutoPaid"),super::tok_bool(&tokens,"completed")
            ) else { return Receipt::Pending; };
            if progress || progress_event_id != event_id || next > total || paid > next
                || completed != (next == total) || (paid == 0) != (amount == 0) { return Receipt::Pending; }
            progress = true;
        } else if let Some(tokens) = event_tokens(message,"OperationRejected") {
            if rejected || !same_address(&super::tok_address(&tokens,"user").unwrap_or_default(),wallet) { return Receipt::Pending; }
            rejected = true;
        } else if message["msg_type"].as_u64() == Some(0) {
            let Some(values) = message["value_other"].as_array() else { return Receipt::Pending; };
            if values.is_empty() { continue; }
            let Some(raw) = values[0]["value"].as_str() else { return Receipt::Pending; };
            let Ok(amount) = raw.strip_prefix("0x").map(|v|u128::from_str_radix(v,16)).unwrap_or_else(||raw.parse()) else { return Receipt::Pending; };
            let Some(dst) = message["dst"].as_str() else { return Receipt::Pending; };
            let canonical = blockchain::to_legacy_address(dst);
            if !same_address(dst,&canonical) || !exact_currency(message,token,&amount.to_string())
                || !payment_delivered(message,&canonical) { return Receipt::Pending; }
            payments += 1;
        } else { return Receipt::Pending; }
    }
    if rejected {
        return if transition.is_none() && !progress && payments == 0 { Receipt::Rejected("Объявление результата отклонено. Сетевая комиссия могла списаться.".into()) } else { Receipt::Pending };
    }
    match transition {
        Some(super::MarketOutcome::ResultAnnounced { .. }) if progress || payments > 0 => Receipt::Pending,
        Some(result) => Receipt::Resolution(result),
        None if progress || payments == 0 => Receipt::Resolution(super::MarketOutcome::ResolutionUnchanged {event_id}),
        _ => Receipt::Pending,
    }
}

// requestPublication has no first-approval signal. With a strictly positive,
// exact incoming deposit, success without a return or conflicting signal is the
// only branch retaining that payment. Zero deposits are forbidden before signing.
fn publication_result(events:&[Value],wallet:&str,request:&super::PublicationRequest,token:u32,successful:bool)->Receipt {
    if !request.amount.parse::<u128>().is_ok_and(|n|n>0) { return Receipt::Pending; }
    let mut published=false;
    let mut rejected=false;
    let mut refunds=0;
    let mut auxiliary=Vec::new();
    let mut ids=std::collections::HashSet::new();
    for message in events {
        let Some(id)=message["id"].as_str().and_then(hash) else {return Receipt::Pending;};
        if !ids.insert(id.to_ascii_lowercase()) || !same_address(message["src"].as_str().unwrap_or(""),PM_ADDRESS) {return Receipt::Pending;}
        if let Some(tokens)=event_tokens(message,"PrivateBetPublished") {
            if published || super::tok_u64(&tokens,"id").ok()!=Some(request.event_id) {return Receipt::Pending;}
            published=true;
        } else if let Some(tokens)=event_tokens(message,"OperationRejected") {
            if rejected || !same_address(&super::tok_address(&tokens,"user").unwrap_or_default(),wallet) {return Receipt::Pending;}
            rejected=true;
        } else if message["msg_type"].as_u64()==Some(0) {
            let Some(values)=message["value_other"].as_array() else {return Receipt::Pending;};
            if values.is_empty() {continue;} // Native service calls cannot return the deposit currency.
            if same_address(message["dst"].as_str().unwrap_or(""),wallet)
                && exact_currency(message,token,&request.amount) && payment_delivered(message,wallet) {
                refunds+=1;
            } else {auxiliary.push(message.clone());}
        } else {auxiliary.push(message.clone());}
    }
    if refunds==1 && !published {
        // All additional _syncEvent transfers/signals must be consistent and delivered.
        // A rejection cannot coexist with settlement or additional token payments.
        let consistent=if rejected || !successful {auxiliary.is_empty()} else {
            matches!(result_transition(&auxiliary,wallet,request.event_id,None,&[1,2,4],token),Receipt::Resolution(_))
        };
        if consistent {return Receipt::Publication(super::MarketOutcome::PublicationRefunded{
            event_id:request.event_id,amount:request.amount.clone()});}
    }
    if successful && refunds==0 && !rejected && auxiliary.is_empty() {
        return Receipt::Publication(super::MarketOutcome::PublicationApproved{event_id:request.event_id,published});
    }
    Receipt::Pending
}

fn listing_result(events:&[Value],wallet:&str,r:&super::ListingRequest,token:u32,successful:bool)->Receipt {
    let Some(filtered) = without_payment_traces(events, r.event_id, token) else { return Receipt::Pending; };
    let events = filtered.as_ref();
    use super::{ListingAction as A,MarketOutcome as O};
    let Ok(fee)=r.fee.parse::<u128>() else {return Receipt::Pending;};
    let mut changed=false;
    let mut rejected=false;
    let mut payments=Vec::new();
    let mut auxiliary=Vec::new();
    let mut ids=std::collections::HashSet::new();
    for message in events {
        let Some(id)=message["id"].as_str().and_then(hash) else {return Receipt::Pending;};
        if !ids.insert(id.to_ascii_lowercase()) || !same_address(message["src"].as_str().unwrap_or(""),PM_ADDRESS) {return Receipt::Pending;}
        let created=event_tokens(message,"ListingCreated");
        let cancelled=event_tokens(message,"ListingCancelled");
        if created.is_some() || cancelled.is_some() {
            let right_kind=(created.is_some() && r.action==A::Create)||(cancelled.is_some() && r.action==A::Cancel);
            let tokens=created.as_ref().or(cancelled.as_ref()).unwrap();
            if changed || !right_kind || super::tok_u64(tokens,"eventId").ok()!=Some(r.event_id)
                || super::tok_u64(tokens,"betId").ok()!=Some(r.bet_id)
                || !same_address(&super::tok_address(tokens,"seller").unwrap_or_default(),wallet)
                || (created.is_some() && super::tok_u128(tokens,"price").ok().map(|n|n.to_string()).as_ref()!=Some(&r.price)) {return Receipt::Pending;}
            changed=true;
        } else if let Some(tokens)=event_tokens(message,"OperationRejected") {
            if rejected || !same_address(&super::tok_address(&tokens,"user").unwrap_or_default(),wallet) {return Receipt::Pending;}
            rejected=true;
        } else if message["msg_type"].as_u64()==Some(0) {
            let Some(values)=message["value_other"].as_array() else {return Receipt::Pending;};
            if values.is_empty() {continue;}
            payments.push(message.clone());
        } else {auxiliary.push(message.clone());}
    }
    let delivered=|m:&Value,to:&str| same_address(m["dst"].as_str().unwrap_or(""),to)
        && exact_currency(m,token,&r.fee) && payment_delivered(m,to);
    if successful && !rejected && auxiliary.is_empty() {
        let valid=match r.action {
            A::Create=>changed && if fee==0 {payments.is_empty()}else{payments.len()==1 && delivered(&payments[0],&r.fee_recipient)},
            // editListing has require guards, no early return and no business signal.
            A::Edit=>!changed && payments.is_empty(),
            A::Cancel=>changed && payments.is_empty(),
        };
        if valid {return Receipt::Listing(O::ListingChanged{event_id:r.event_id,bet_id:r.bet_id,action:r.action,price:r.price.clone()});}
    }
    if r.action==A::Create && !changed {
        if fee>0 {
            let returned=payments.iter().filter(|m|delivered(m,wallet)).count();
            if returned!=1 {return Receipt::Pending;}
            auxiliary.extend(payments.into_iter().filter(|m|!delivered(m,wallet)));
            let valid=if rejected || !successful {auxiliary.is_empty()}else{
                matches!(result_transition(&auxiliary,wallet,r.event_id,None,&[1,2,4],token),Receipt::Resolution(_))
            };
            if valid {return Receipt::Listing(O::ListingRefunded{event_id:r.event_id,bet_id:r.bet_id,amount:r.fee.clone()});}
        } else if successful {
            auxiliary.extend(payments);
            if rejected && auxiliary.is_empty() {return Receipt::Rejected("Создание предложения отклонено. Сетевая комиссия могла списаться.".into());}
            if !rejected && matches!(result_transition(&auxiliary,wallet,r.event_id,None,&[1,2,4],token),Receipt::Resolution(_)) {
                return Receipt::Listing(O::ListingUnchanged{event_id:r.event_id,bet_id:r.bet_id});
            }
        }
    }
    Receipt::Pending
}

fn dispute_result(events: &[Value], wallet: &str, event_id: u64) -> Receipt {
    let mut result = Receipt::Pending;
    for message in events {
        let next = if let Some(tokens) = event_tokens(message, "DisputeOpened") {
            if super::tok_u64(&tokens, "eventId").ok() != Some(event_id)
                || !same_address(&super::tok_address(&tokens, "openedBy").unwrap_or_default(), wallet) {
                return Receipt::Pending;
            }
            Receipt::DisputeOpened(event_id)
        } else if let Some(tokens) = event_tokens(message, "OperationRejected") {
            if !same_address(&super::tok_address(&tokens, "user").unwrap_or_default(), wallet) { return Receipt::Pending; }
            Receipt::Rejected("Dispute rejected. Network fees may still apply.".into())
        } else { continue; };
        if result != Receipt::Pending { return Receipt::Pending; }
        result = next;
    }
    result
}

async fn receipt_once(message_id: &str, creator: &str, private: bool, deadline: u32) -> Result<Receipt, String> {
    receipt_with(message_id, creator, private, deadline, |ids| async move { messages(&ids).await }).await
}

async fn receipt_with<F, Fut>(message_id: &str, creator: &str, private: bool, deadline: u32, fetch: F) -> Result<Receipt, String>
where F: FnMut(Vec<String>) -> Fut, Fut: std::future::Future<Output = Result<Vec<Value>, String>> {
    receipt_expected_with(message_id, creator, Expected::Creation { private, deadline }, fetch).await
}

async fn receipt_expected_with<F, Fut>(message_id: &str, creator: &str, expected: Expected<'_>, mut fetch: F) -> Result<Receipt, String>
where F: FnMut(Vec<String>) -> Fut, Fut: std::future::Future<Output = Result<Vec<Value>, String>> {
    let mut roots = fetch(vec![message_id.to_owned()]).await?;
    if roots.len() != 1 { return Ok(Receipt::Pending); }
    let root = roots.remove(0);
    if root["msg_type"].as_u64() != Some(1)
        || !same_address(root["dst"].as_str().unwrap_or(""), creator) {
        return Ok(Receipt::Pending);
    }
    match executed(&root, creator) {
        Some(false) => {
            if !matches!(expected, Expected::Creation { .. }) && outgoing(&root) != Some(vec![]) { return Ok(Receipt::Pending); }
            return Ok(Receipt::Rejected("Wallet rejected the request. No market call was executed.".into()));
        },
        Some(true) => {},
        None => return Ok(Receipt::Pending),
    }
    let Some(ids) = outgoing(&root).filter(|ids| !ids.is_empty()) else { return Ok(Receipt::Pending); };
    let wallet_messages = fetch(ids).await?;
    // Missing indexed messages might contain another call; do not choose early.
    if wallet_messages.iter().any(Value::is_null) { return Ok(Receipt::Pending); }
    let calls = wallet_messages.iter().filter(|message| {
        message["msg_type"].as_u64() == Some(0)
            && same_address(message["src"].as_str().unwrap_or(""), creator)
            && same_address(message["dst"].as_str().unwrap_or(""), PM_ADDRESS)
    }).collect::<Vec<_>>();
    if calls.len() != 1 { return Ok(Receipt::Pending); }
    let call = calls[0];
    if let Expected::Bet { request, token } = expected {
        if !exact_currency(call, token, &request.amount) { return Ok(Receipt::Pending); }
    }
    if let Expected::Listing {request,token}=expected {
        let matches=if request.fee=="0" {call["value_other"].as_array().is_some_and(|v|v.is_empty())}else{exact_currency(call,token,&request.fee)};
        if !matches {return Ok(Receipt::Pending);}
    }
    if let Expected::Publication { request, token } = expected {
        if !exact_currency(call, token, &request.amount) { return Ok(Receipt::Pending); }
    }
    if let Expected::Purchase { request, token } = expected {
        if !exact_currency(call, token, &request.price) { return Ok(Receipt::Pending); }
    }
    if matches!(expected, Expected::Dispute { .. } | Expected::Claim { .. } | Expected::PositionClaim { .. } | Expected::Settlement { .. } | Expected::Finalization { .. } | Expected::Timeout { .. } | Expected::Resolution { .. } | Expected::Cancellation { .. } | Expected::PrivateResult { .. } | Expected::InvitationRejection { .. })
        && !call["value_other"].as_array().is_some_and(|values| values.is_empty()) { return Ok(Receipt::Pending); }
    let market_executed = executed(call, PM_ADDRESS);
    match market_executed {
        Some(false) if matches!(expected,Expected::Listing{request,..} if request.fee=="0") => return Ok(Receipt::Rejected("Изменение предложения отклонено. Сетевая комиссия могла списаться.".into())),
        Some(false) if matches!(expected, Expected::Creation { .. }) => return Ok(Receipt::Rejected("Market rejected creation. Check the event conditions and wallet history.".into())),
        Some(false) if matches!(expected, Expected::InvitationRejection { .. }) => return Ok(Receipt::Rejected("Отказ от приглашения не выполнен. Сетевая комиссия могла списаться.".into())),
        Some(false) if matches!(expected, Expected::PrivateResult { .. }) => return Ok(Receipt::Rejected("Действие с результатом пари отклонено. Сетевая комиссия могла списаться.".into())),
        Some(false) if matches!(expected, Expected::Cancellation { .. }) => return Ok(Receipt::Rejected("Отмена отклонена. Сетевая комиссия могла списаться.".into())),
        Some(false) if matches!(expected, Expected::Resolution { .. }) => return Ok(Receipt::Rejected("Объявление результата отклонено. Сетевая комиссия могла списаться.".into())),
        Some(false) if matches!(expected, Expected::Timeout { .. }) => return Ok(Receipt::Rejected("Возврат по истечении срока отклонён. Сетевая комиссия могла списаться.".into())),
        Some(false) if matches!(expected, Expected::Finalization { .. }) => return Ok(Receipt::Rejected("Завершение отклонено. Сетевая комиссия могла списаться.".into())),
        Some(false) if matches!(expected, Expected::Settlement { .. }) => return Ok(Receipt::Rejected("Settlement rejected. Network fees may apply.".into())),
        Some(false) if matches!(expected, Expected::Claim { .. } | Expected::PositionClaim { .. }) => return Ok(Receipt::Rejected("Claim rejected. Network fees may still apply.".into())),
        Some(false) if matches!(expected, Expected::Dispute { .. }) => return Ok(Receipt::Rejected("Dispute rejected. Network fees may still apply.".into())),
        Some(false) => {},
        Some(true) => {},
        None => return Ok(Receipt::Pending),
    }
    let Some(ids) = outgoing(call) else { return Ok(Receipt::Pending); };
    if ids.is_empty() {
        return Ok(match expected { Expected::Timeout {request,token} => timeout_result(&[],creator,request,token), Expected::Listing {request,token} => listing_result(&[],creator,request,token,market_executed==Some(true)), Expected::Publication {request,token} => publication_result(&[],creator,request,token,market_executed==Some(true)), Expected::PrivateResult { request, token } => private_result_result(&[],creator,request,token), Expected::Cancellation { request, token } => cancellation_result(&[],creator,request,token), Expected::Resolution { request, token } => resolution_result(&[],creator,request,token), Expected::Finalization { request, token } => finalization_result(&[],creator,request,token), Expected::Settlement { request, token } => settlement_result(&[],creator,request,token), _ => Receipt::Pending });
    }
    let events = fetch(ids).await?;
    if events.iter().any(Value::is_null) { return Ok(Receipt::Pending); }
    let result = match expected {
        Expected::Listing {request,token} => listing_result(&events,creator,request,token,market_executed==Some(true)),
        Expected::Publication { request, token } => publication_result(&events,creator,request,token,market_executed==Some(true)),
        Expected::InvitationRejection { request } => invitation_rejection_result(&events,creator,request.event_id),
        Expected::PrivateResult { request, token } => private_result_result(&events,creator,request,token),
        Expected::Cancellation { request, token } => cancellation_result(&events,creator,request,token),
        Expected::Resolution { request, token } => resolution_result(&events,creator,request,token),
        Expected::Timeout { request, token } => timeout_result(&events,creator,request,token),
        Expected::Finalization { request, token } => finalization_result(&events,creator,request,token),
        Expected::Settlement { request, token } => settlement_result(&events,creator,request,token),
        Expected::Creation { private, deadline } => creation_result(&events, creator, private, deadline),
        Expected::Dispute { event_id } => dispute_result(&events, creator, event_id),
        Expected::Purchase { request, token } => purchase_result(&events, creator, request, token),
        Expected::Claim { event_id, token } => claim_result(&events, creator, event_id, token),
        Expected::PositionClaim { event_id, token, amount } => position_claim_result(&events, creator, event_id, token, amount),
        Expected::Bet { request, token } => bet_result(&events, creator, request, token),
    };
    // A failed PM transaction may only confirm a linked return, never a bet.
    Ok(if market_executed == Some(false) && result != Receipt::Refunded
        && !matches!(&result,Receipt::Publication(super::MarketOutcome::PublicationRefunded{..})|Receipt::Listing(super::MarketOutcome::ListingRefunded{..})) { Receipt::Pending } else { result })
}

pub(super) fn pending_error(message_id: &str) -> String {
    format!("{PENDING_PREFIX} Operation is not yet confirmed (message: {message_id}). The result is unknown. Return to Market and use Check result. New creation, bets, invitations, disputes, purchases, claims, settlement continuation, finalization, timeout, result announcements, cancellation, private results, invitation declines, publication and seller actions are blocked until this request is resolved.")
}

pub(super) async fn wait_for_created(accepted: &str, creator: &str, private: bool, deadline: u32) -> Result<u64, String> {
    let message_id = accepted_hash(accepted).ok_or_else(|| pending_error("unavailable"))?;
    let check = async {
        for attempt in 0..12 {
            match receipt_once(message_id, creator, private, deadline).await {
                Ok(Receipt::Created(id)) => return Ok(id),
                Ok(Receipt::Rejected(error)) => return Err(error),
                Ok(Receipt::Admin(_) | Receipt::Pending | Receipt::BetPlaced(_) | Receipt::InvitationAccepted(_) | Receipt::DisputeOpened(_) | Receipt::PositionBought(_) | Receipt::PayoutReceived(_, _) | Receipt::PayoutEmpty(_) | Receipt::Settlement(_) | Receipt::Finalization(_) | Receipt::Timeout(_,_) | Receipt::TimeoutUnchanged(_) | Receipt::Resolution(_) | Receipt::Cancellation(_) | Receipt::PrivateResult(_) | Receipt::InvitationDeclined(_) | Receipt::Publication(_) | Receipt::Listing(_) | Receipt::Refunded) | Err(_) => {},
            }
            if attempt < 11 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
        Err(pending_error(message_id))
    };
    // GraphQL retries also fit inside this deadline. Timing out never resends.
    tokio::time::timeout(std::time::Duration::from_secs(45), check).await
        .unwrap_or_else(|_| Err(pending_error(message_id)))
}

pub(super) async fn wait_for_bet(message_id: &str, wallet: &str, request: &super::BetRequest, token: u32) -> Result<u64, String> {
    let check = async {
        for attempt in 0..12 {
            match receipt_expected_with(message_id, wallet, Expected::Bet { request, token }, |ids| async move { messages(&ids).await }).await {
                Ok(Receipt::BetPlaced(id) | Receipt::InvitationAccepted(id)) => return Ok(id),
                Ok(Receipt::Refunded) => return Err(format!("{REFUNDED_PREFIX} Participation was not completed. Return of the stake tokens is confirmed; network fees are separate.")),
                Ok(Receipt::Rejected(error)) => return Err(error),
                _ => {},
            }
            if attempt < 11 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
        Err(pending_error(message_id))
    };
    tokio::time::timeout(std::time::Duration::from_secs(45), check).await
        .unwrap_or_else(|_| Err(pending_error(message_id)))
}

pub(super) async fn wait_for_dispute(message_id: &str, wallet: &str, event_id: u64) -> Result<u64, String> {
    let check = async {
        for attempt in 0..12 {
            match receipt_expected_with(message_id, wallet, Expected::Dispute { event_id }, |ids| async move { messages(&ids).await }).await {
                Ok(Receipt::DisputeOpened(id)) => return Ok(id),
                Ok(Receipt::Rejected(error)) => return Err(error),
                _ => {},
            }
            if attempt < 11 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
        Err(pending_error(message_id))
    };
    tokio::time::timeout(std::time::Duration::from_secs(45), check).await
        .unwrap_or_else(|_| Err(pending_error(message_id)))
}

pub(super) async fn wait_for_purchase(message_id: &str, wallet: &str, request: &super::PurchaseRequest, token: u32) -> Result<u64, String> {
    let check = async {
        for attempt in 0..12 {
            match receipt_expected_with(message_id, wallet, Expected::Purchase { request, token }, |ids| async move { messages(&ids).await }).await {
                Ok(Receipt::PositionBought(id)) => return Ok(id),
                Ok(Receipt::Refunded) => return Err(format!("{REFUNDED_PREFIX} Purchase was not completed. Return of the purchase tokens is confirmed; network fees are separate.")),
                Ok(Receipt::Rejected(error)) => return Err(error),
                _ => {},
            }
            if attempt < 11 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
        Err(pending_error(message_id))
    };
    tokio::time::timeout(std::time::Duration::from_secs(45), check).await
        .unwrap_or_else(|_| Err(pending_error(message_id)))
}

pub(super) async fn wait_for_claim(message_id: &str, wallet: &str, request: &super::ClaimRequest, token: u32) -> Result<Option<String>, String> {
    let check = async {
        for attempt in 0..12 {
            match receipt_expected_with(message_id, wallet, expected_claim(request, token), |ids| async move { messages(&ids).await }).await {
                Ok(Receipt::PayoutReceived(_, amount)) => return Ok(Some(amount)),
                Ok(Receipt::PayoutEmpty(_)) => return Ok(None),
                Ok(Receipt::Rejected(error)) => return Err(error),
                _ => {},
            }
            if attempt < 11 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
        Err(pending_error(message_id))
    };
    tokio::time::timeout(std::time::Duration::from_secs(45), check).await
        .unwrap_or_else(|_| Err(pending_error(message_id)))
}

pub(super) async fn wait_for_settlement(message_id: &str, wallet: &str, request: &super::SettlementRequest, token: u32) -> Result<super::MarketOutcome,String> {
    let check = async {
        for attempt in 0..12 {
            match receipt_expected_with(message_id,wallet,Expected::Settlement {request,token},|ids|async move{messages(&ids).await}).await {
                Ok(Receipt::Settlement(result)) => return Ok(result),
                Ok(Receipt::Rejected(error)) => return Err(error),
                _ => {},
            }
            if attempt < 11 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
        Err(pending_error(message_id))
    };
    tokio::time::timeout(std::time::Duration::from_secs(45),check).await.unwrap_or_else(|_|Err(pending_error(message_id)))
}

pub(super) async fn wait_for_finalization(message_id: &str, wallet: &str, request: &super::FinalizationRequest, token: u32) -> Result<super::MarketOutcome,String> {
    let check = async {
        for attempt in 0..12 {
            match receipt_expected_with(message_id,wallet,Expected::Finalization {request,token},|ids|async move{messages(&ids).await}).await {
                Ok(Receipt::Finalization(result)) => return Ok(result),
                Ok(Receipt::Rejected(error)) => return Err(error),
                _ => {},
            }
            if attempt < 11 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
        Err(pending_error(message_id))
    };
    tokio::time::timeout(std::time::Duration::from_secs(45),check).await.unwrap_or_else(|_|Err(pending_error(message_id)))
}

pub(super) async fn wait_for_timeout(message_id: &str, wallet: &str, request: &super::TimeoutRequest, token: u32) -> Result<super::MarketOutcome,String> {
    let check = async {
        for attempt in 0..12 {
            match receipt_expected_with(message_id,wallet,Expected::Timeout {request,token},|ids|async move{messages(&ids).await}).await {
                Ok(Receipt::Timeout(event_id,refund_mode)) => return Ok(super::MarketOutcome::TimeoutApplied {event_id,refund_mode}),
                Ok(Receipt::TimeoutUnchanged(event_id))=>return Ok(super::MarketOutcome::TimeoutUnchanged{event_id}),
                Ok(Receipt::Rejected(error)) => return Err(error),
                _ => {},
            }
            if attempt < 11 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
        Err(pending_error(message_id))
    };
    tokio::time::timeout(std::time::Duration::from_secs(45),check).await.unwrap_or_else(|_|Err(pending_error(message_id)))
}

pub(super) async fn wait_for_resolution(message_id: &str, wallet: &str, request: &super::ResolutionRequest, token: u32) -> Result<super::MarketOutcome,String> {
    let check = async {
        for attempt in 0..12 {
            match receipt_expected_with(message_id,wallet,Expected::Resolution {request,token},|ids|async move{messages(&ids).await}).await {
                Ok(Receipt::Resolution(result)) => return Ok(result),
                Ok(Receipt::Rejected(error)) => return Err(error),
                _ => {},
            }
            if attempt < 11 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
        Err(pending_error(message_id))
    };
    tokio::time::timeout(std::time::Duration::from_secs(45),check).await.unwrap_or_else(|_|Err(pending_error(message_id)))
}

pub(super) async fn wait_for_cancellation(message_id: &str, wallet: &str, request: &super::CancellationRequest, token: u32) -> Result<super::MarketOutcome,String> {
    let check = async {
        for attempt in 0..12 {
            match receipt_expected_with(message_id,wallet,Expected::Cancellation {request,token},|ids|async move{messages(&ids).await}).await {
                Ok(Receipt::Cancellation(result)) => return Ok(result),
                Ok(Receipt::Rejected(error)) => return Err(error),
                _ => {},
            }
            if attempt < 11 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
        Err(pending_error(message_id))
    };
    tokio::time::timeout(std::time::Duration::from_secs(45),check).await.unwrap_or_else(|_|Err(pending_error(message_id)))
}

pub(super) async fn wait_for_private_result(message_id: &str, wallet: &str, request: &super::PrivateResultRequest, token: u32) -> Result<super::MarketOutcome,String> {
    let check = async {
        for attempt in 0..12 {
            match receipt_expected_with(message_id,wallet,Expected::PrivateResult {request,token},|ids|async move{messages(&ids).await}).await {
                Ok(Receipt::PrivateResult(result)) => return Ok(result),
                Ok(Receipt::Rejected(error)) => return Err(error),
                _ => {},
            }
            if attempt < 11 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
        Err(pending_error(message_id))
    };
    tokio::time::timeout(std::time::Duration::from_secs(45),check).await.unwrap_or_else(|_|Err(pending_error(message_id)))
}

pub(super) async fn wait_for_invitation_rejection(message_id: &str, wallet: &str, request: &super::InvitationRejectionRequest) -> Result<super::MarketOutcome,String> {
    let check = async {
        for attempt in 0..12 {
            match receipt_expected_with(message_id,wallet,Expected::InvitationRejection {request},|ids|async move{messages(&ids).await}).await {
                Ok(Receipt::InvitationDeclined(event_id)) => return Ok(super::MarketOutcome::InvitationDeclined{event_id}),
                Ok(Receipt::Rejected(error)) => return Err(error),
                _ => {},
            }
            if attempt < 11 { tokio::time::sleep(std::time::Duration::from_secs(2)).await; }
        }
        Err(pending_error(message_id))
    };
    tokio::time::timeout(std::time::Duration::from_secs(45),check).await.unwrap_or_else(|_|Err(pending_error(message_id)))
}

pub(super) async fn wait_for_publication(message_id:&str,wallet:&str,request:&super::PublicationRequest,token:u32)->Result<super::MarketOutcome,String> {
    let check=async {
        for attempt in 0..12 {
            match receipt_expected_with(message_id,wallet,Expected::Publication{request,token},|ids|async move{messages(&ids).await}).await {
                Ok(Receipt::Publication(outcome)) => return Ok(outcome),
                Ok(Receipt::Rejected(error)) => return Err(error),
                _ => {},
            }
            if attempt<11 {tokio::time::sleep(std::time::Duration::from_secs(2)).await;}
        }
        Err(pending_error(message_id))
    };
    tokio::time::timeout(std::time::Duration::from_secs(45),check).await.unwrap_or_else(|_|Err(pending_error(message_id)))
}

pub(super) async fn wait_for_listing(message_id:&str,wallet:&str,request:&super::ListingRequest,token:u32)->Result<super::MarketOutcome,String> {
    let check=async {
        for attempt in 0..12 {
            match receipt_expected_with(message_id,wallet,Expected::Listing{request,token},|ids|async move{messages(&ids).await}).await {
                Ok(Receipt::Listing(outcome))=>return Ok(outcome),
                Ok(Receipt::Rejected(error))=>return Err(error),
                _=>{},
            }
            if attempt<11 {tokio::time::sleep(std::time::Duration::from_secs(2)).await;}
        }
        Err(pending_error(message_id))
    };
    tokio::time::timeout(std::time::Duration::from_secs(45),check).await.unwrap_or_else(|_|Err(pending_error(message_id)))
}

fn admin_pending_error(message_id:&str)->String {
    format!("{PENDING_PREFIX} Результат решения пока неизвестен (сообщение: {message_id}). Проверьте сохранённую операцию в журнале администратора. Новые административные решения заблокированы; проверка ничего не отправляет повторно.")
}

pub(super) async fn wait_for_admin(message_id:&str,request:&super::AdminRequest)->Result<super::MarketOutcome,String> {
    let check=async {
        for attempt in 0..12 {
            match admin_receipt::receipt_with(message_id,request,|ids|async move{messages(&ids).await}).await {
                Ok(Receipt::Admin(outcome))=>return Ok(outcome),
                Ok(Receipt::Rejected(reason))=>return Err(reason),
                _=>{},
            }
            if attempt<11 {tokio::time::sleep(std::time::Duration::from_secs(2)).await;}
        }
        Err(admin_pending_error(message_id))
    };
    tokio::time::timeout(std::time::Duration::from_secs(45),check).await.unwrap_or_else(|_|Err(admin_pending_error(message_id)))
}

pub(super) async fn recheck(entry: &super::MarketOperation) -> Option<super::MarketOutcome> {
    if let Some(request)=&entry.admin {
        return match tokio::time::timeout(std::time::Duration::from_secs(15),
            admin_receipt::receipt_with(&entry.message_id,request,|ids|async move{messages(&ids).await})).await {
            Ok(Ok(Receipt::Admin(outcome)))=>Some(outcome),
            Ok(Ok(Receipt::Rejected(_)))=>Some(super::MarketOutcome::Rejected),
            _=>None,
        };
    }
    let expected = if let Some(request) = &entry.listing { Expected::Listing{request,token:entry.bet_token} } else if let Some(request) = &entry.publication { Expected::Publication {request,token:entry.bet_token} } else if let Some(request) = &entry.invitation_rejection { Expected::InvitationRejection {request} } else if let Some(request) = &entry.private_result { Expected::PrivateResult {request,token:entry.bet_token} } else if let Some(request) = &entry.cancellation { Expected::Cancellation {request,token:entry.bet_token} } else if let Some(request) = &entry.resolution { Expected::Resolution {request,token:entry.bet_token} } else if let Some(request) = &entry.timeout { Expected::Timeout {request,token:entry.bet_token} } else if let Some(request) = &entry.finalization { Expected::Finalization {request,token:entry.bet_token} } else if let Some(request) = &entry.settlement { Expected::Settlement {request,token:entry.bet_token} } else if let Some(claim) = &entry.claim { expected_claim(claim, entry.bet_token) } else if let Some(request) = &entry.purchase { Expected::Purchase { request, token: entry.bet_token } } else if let Some(dispute) = &entry.dispute { Expected::Dispute { event_id: dispute.event_id } } else { match &entry.bet {
        Some(request) => Expected::Bet { request, token: entry.bet_token },
        None => Expected::Creation { private: entry.private, deadline: entry.deadline },
    } };
    let result = tokio::time::timeout(std::time::Duration::from_secs(15),
        receipt_expected_with(&entry.message_id, &entry.wallet, expected, |ids| async move { messages(&ids).await })).await;
    match result {
        Ok(Ok(Receipt::Listing(result))) => Some(result),
        Ok(Ok(Receipt::Publication(result))) => Some(result),
        Ok(Ok(Receipt::Resolution(result))) => Some(result),
        Ok(Ok(Receipt::Cancellation(result))) => Some(result),
        Ok(Ok(Receipt::PrivateResult(result))) => Some(result),
        Ok(Ok(Receipt::InvitationDeclined(event_id))) => Some(super::MarketOutcome::InvitationDeclined{event_id}),
        Ok(Ok(Receipt::TimeoutUnchanged(event_id)))=>Some(super::MarketOutcome::TimeoutUnchanged{event_id}),
        Ok(Ok(Receipt::Timeout(event_id,refund_mode))) => Some(super::MarketOutcome::TimeoutApplied {event_id,refund_mode}),
        Ok(Ok(Receipt::Finalization(outcome))) => Some(outcome),
        Ok(Ok(Receipt::Settlement(outcome))) => Some(outcome),
        Ok(Ok(Receipt::Created(event_id))) => Some(super::MarketOutcome::Created { event_id }),
        Ok(Ok(Receipt::BetPlaced(bet_id))) => Some(super::MarketOutcome::BetPlaced { bet_id }),
        Ok(Ok(Receipt::InvitationAccepted(bet_id))) => Some(super::MarketOutcome::InvitationAccepted { bet_id }),
        Ok(Ok(Receipt::PayoutReceived(event_id, amount))) => Some(super::MarketOutcome::PayoutReceived { event_id, amount }),
        Ok(Ok(Receipt::PayoutEmpty(event_id))) => Some(super::MarketOutcome::PayoutEmpty { event_id }),
        Ok(Ok(Receipt::PositionBought(bet_id))) => Some(super::MarketOutcome::PositionBought { bet_id }),
        Ok(Ok(Receipt::DisputeOpened(event_id))) => Some(super::MarketOutcome::DisputeOpened { event_id }),
        Ok(Ok(Receipt::Refunded)) => Some(super::MarketOutcome::Refunded),
        Ok(Ok(Receipt::Rejected(_))) => Some(super::MarketOutcome::Rejected),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tvm_abi::{TokenValue, Uint};
    use tvm_types::{BuilderData, IBitstring};
    const OWNER: &str = "0:1111111111111111111111111111111111111111111111111111111111111111";

    fn credited_without_compute(credit: bool) -> Value {
        use tvm_block::{Message, InternalMessageHeader, CurrencyCollection, Transaction,
            AccountStatus, TransactionDescr, TransactionDescrOrdinary, TrCreditPhase,
            TrComputePhase, ComputeSkipReason, Serializable};
        let mut funds = CurrencyCollection::default(); funds.set_other(1,150_000_000).unwrap();
        let message = Message::with_int_header(InternalMessageHeader::with_addresses(
            PM_ADDRESS.parse().unwrap(), OWNER.parse().unwrap(), funds.clone()));
        let root = message.serialize().unwrap();
        let id = hex::encode(root.repr_hash().as_slice());
        let mut tx = Transaction::with_address_and_status(SliceData::from_string(&OWNER[2..]).unwrap(), AccountStatus::AccStateActive);
        tx.write_in_msg(Some(&message)).unwrap();
        tx.write_description(&TransactionDescr::Ordinary(TransactionDescrOrdinary {
            aborted:true, compute_ph:TrComputePhase::skipped(ComputeSkipReason::NoGas),
            credit_ph:credit.then(|| TrCreditPhase::with_params(None,funds)), ..Default::default()
        })).unwrap();
        let transaction = tx.serialize().unwrap();
        json!({"id":id,"boc":blockchain::b64_encode(&tvm_types::write_boc(&root).unwrap()),
            "msg_type":0,"src":PM_ADDRESS,"dst":OWNER,"value_other":[{"currency":1.0,"value":"150000000"}],
            "dst_transaction":{"id":hex::encode(transaction.repr_hash().as_slice()),
                "boc":blockchain::b64_encode(&tvm_types::write_boc(&transaction).unwrap()),
                "in_msg":id,"account_addr":OWNER,"status_name":"Finalized","aborted":true,"compute":{"success":false}}})
    }
    #[test]
    fn token_credit_survives_recipient_compute_failure_without_confirming_a_method_call() {
        let paid = credited_without_compute(true);
        assert_eq!(executed(&paid,OWNER),Some(false));
        assert!(payment_delivered(&paid,OWNER));
        assert!(!payment_delivered(&credited_without_compute(false),OWNER));
        assert!(!payment_delivered(&paid,PM_ADDRESS));
    }
    #[test]
    fn aborted_payment_requires_exact_message_transaction_and_credit_proof() {
        let paid = credited_without_compute(true);
        for change in 0..8 {
            let mut bad = paid.clone();
            match change {
                0=>bad["boc"]=json!("damaged"),
                1=>bad["id"]=json!("f".repeat(64)),
                2=>bad["dst_transaction"]["id"]=json!("f".repeat(64)),
                3=>bad["dst_transaction"]["status_name"]=json!("Proposed"),
                4=>bad["value_other"][0]["value"]=json!("150000001"),
                5=>bad["value_other"][0]["currency"]=json!(3),
                6=>bad["src"]=json!(OWNER),
                _=>bad["dst_transaction"]["boc"]=json!("damaged"),
            }
            assert!(!payment_delivered(&bad,OWNER),"mutation {change}");
        }
    }

    fn event(name: &str, tokens: &[Token]) -> Value {
        let abi = Contract::load(PM_ABI_JSON.as_bytes()).unwrap();
        let event = abi.event(name).unwrap();
        let mut prefix = BuilderData::new();
        prefix.append_u32(event.get_id()).unwrap();
        let cell = TokenValue::pack_values_into_chain(tokens, vec![prefix.into()], &event.abi_version)
            .unwrap().into_cell().unwrap();
        json!({"msg_type":2,"src":PM_ADDRESS,"body":blockchain::b64_encode(&tvm_types::write_boc(&cell).unwrap())})
    }

    fn created(id: u64, owner: &str) -> Value {
        event("EventCreated", &[
            Token::new("id", TokenValue::Uint(Uint::new(id as u128, 64))),
            Token::new("creator", TokenValue::Address(owner.parse().unwrap())),
            Token::new("isPrivate", TokenValue::Bool(false)),
            Token::new("deadline", TokenValue::Uint(Uint::new(2000, 32))),
        ])
    }

    #[test]
    fn creation_uses_emitted_id_and_verifies_creator_kind_deadline() {
        assert_eq!(creation_result(&[created(987, OWNER)], OWNER, false, 2000), Receipt::Created(987));
        assert_eq!(creation_result(&[created(1, PM_ADDRESS)], OWNER, false, 2000), Receipt::Pending);
        assert_eq!(creation_result(&[created(1, OWNER)], OWNER, true, 2000), Receipt::Pending);
        assert_eq!(creation_result(&[created(1, OWNER)], OWNER, false, 2001), Receipt::Pending);
        assert_eq!(creation_result(&[created(0, OWNER)], OWNER, false, 2000), Receipt::Pending);
        assert_eq!(creation_result(&[created(1, OWNER), created(2, OWNER)], OWNER, false, 2000), Receipt::Pending);
    }

    #[test]
    fn only_market_external_event_can_confirm_creation() {
        let mut message = created(1, OWNER);
        message["src"] = json!(OWNER);
        assert_eq!(creation_result(&[message.clone()], OWNER, false, 2000), Receipt::Pending);
        message["src"] = json!(PM_ADDRESS);
        message["msg_type"] = json!(0);
        assert_eq!(creation_result(&[message.clone()], OWNER, false, 2000), Receipt::Pending);
        message["msg_type"] = json!(2);
        message["body"] = json!("damaged");
        assert_eq!(creation_result(&[message], OWNER, false, 2000), Receipt::Pending);
        assert!(!same_address(&format!("{}::{}", "0".repeat(64), &OWNER[2..]), OWNER));
    }

    #[test]
    fn market_external_v2_event_confirms_only_the_matching_request() {
        let mut message = created(987, OWNER);
        message["msg_type"] = json!(4);
        assert_eq!(creation_result(&[message.clone()], OWNER, false, 2000), Receipt::Created(987));
        assert_eq!(creation_result(&[message.clone()], OWNER, false, 2001), Receipt::Pending);
        message["src"] = json!(OWNER);
        assert_eq!(creation_result(&[message], OWNER, false, 2000), Receipt::Pending);
    }

    #[test]
    fn soft_rejection_is_not_successful_creation() {
        let message = event("OperationRejected", &[
            Token::new("user", TokenValue::Address(OWNER.parse().unwrap())),
            Token::new("reason", TokenValue::Uint(Uint::new(135, 16))),
        ]);
        assert!(matches!(creation_result(&[message], OWNER, false, 2000), Receipt::Rejected(_)));
    }

    #[test]
    fn accepted_response_is_only_a_message_reference() {
        let id = "a".repeat(64);
        assert_eq!(accepted_hash(&format!("accepted:{id}:node-response")), Some(id.as_str()));
        assert!(accepted_hash("accepted:bad").is_none());
        assert!(messages_query(&["injected\"{}".into()]).is_err());
        assert!(messages_query(&vec![id.clone(); 33]).is_err());
        assert!(messages_query(&[id]).unwrap().contains("out_msgs"));
    }

    #[test]
    fn transaction_must_be_finalized_and_linked_to_the_exact_message() {
        let id = "b".repeat(64);
        let mut message = json!({"id": id, "dst_transaction": {"in_msg":id,
            "account_addr":OWNER,"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[]}});
        assert_eq!(executed(&message, OWNER), Some(true));
        message["dst_transaction"]["in_msg"] = json!("c".repeat(64));
        assert_eq!(executed(&message, OWNER), None);
        message["dst_transaction"]["in_msg"] = json!(id);
        message["dst_transaction"]["status_name"] = json!("Proposed");
        assert_eq!(executed(&message, OWNER), None);
        message["dst_transaction"]["status_name"] = json!("Finalized");
        message["dst_transaction"]["aborted"] = json!(true);
        assert_eq!(executed(&message, OWNER), Some(false));
    }

    #[tokio::test]
    async fn follows_only_our_external_message_to_wallet_to_market_to_event() {
        let root_id = "a".repeat(64);
        let call_id = "b".repeat(64);
        let event_id = "c".repeat(64);
        let root = json!({"id":root_id,"dst":OWNER,"msg_type":1,
            "dst_transaction":{"in_msg":root_id,"account_addr":OWNER,"status_name":"Finalized",
                "aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call = json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,
            "dst_transaction":{"in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized",
                "aborted":false,"compute":{"success":true},"out_msgs":[event_id]}});
        let event = created(987, OWNER);
        let fixtures = [(root_id.clone(), root), (call_id.clone(), call), (event_id.clone(), event)]
            .into_iter().collect::<std::collections::HashMap<_, _>>();
        let mut requested = Vec::new();
        let result = receipt_with(&root_id, OWNER, false, 2000, |ids| {
            requested.extend(ids.clone());
            std::future::ready(Ok(ids.iter().map(|id| fixtures.get(id).unwrap().clone()).collect()))
        }).await.unwrap();
        assert_eq!(result, Receipt::Created(987));
        assert_eq!(requested, vec![root_id, call_id, event_id]);
    }

    #[tokio::test]
    async fn another_wallet_and_unindexed_messages_never_confirm_our_creation() {
        let id = "a".repeat(64);
        let foreign = json!({"id":id,"dst":PM_ADDRESS,"msg_type":1});
        let result = receipt_with(&id, OWNER, false, 2000, |_| std::future::ready(Ok(vec![foreign.clone()])))
            .await.unwrap();
        assert_eq!(result, Receipt::Pending);
        let result = receipt_with(&id, OWNER, false, 2000, |_| std::future::ready(Ok(vec![Value::Null])))
            .await.unwrap();
        assert_eq!(result, Receipt::Pending);
        assert!(receipt_with(&id, OWNER, false, 2000, |_| std::future::ready(Err("node unavailable".into())))
            .await.is_err());
    }
    fn bet_request() -> super::super::BetRequest {
        super::super::BetRequest { invitation: false, event_id: 73, outcome_index: 2, amount: "9007199254740993".into() }
    }
    fn placed(request: &super::super::BetRequest, owner: &str, pool: u8) -> Value {
        event("BetPlaced", &[
            Token::new("betId", TokenValue::Uint(Uint::new(321, 64))),
            Token::new("eventId", TokenValue::Uint(Uint::new(request.event_id as u128, 64))),
            Token::new("owner", TokenValue::Address(owner.parse().unwrap())),
            Token::new("outcome", TokenValue::Uint(Uint::new(request.outcome_index as u128, 8))),
            Token::new("amount", TokenValue::Uint(Uint::new(request.amount.parse().unwrap(), 128))),
            Token::new("poolKind", TokenValue::Uint(Uint::new(pool as u128, 8))),
        ])
    }
    fn refund(request: &super::super::BetRequest, token: u32) -> Value {
        let id = "d".repeat(64);
        json!({"id":id,"msg_type":0,"src":PM_ADDRESS,"dst":OWNER,
            "value_other":[{"currency":token,"value":request.amount}],
            "dst_transaction":{"in_msg":id,"account_addr":OWNER,"status_name":"Finalized",
            "aborted":false,"compute":{"success":true},"out_msgs":[]}})
    }
    #[test]
    fn bet_receipt_checks_owner_event_outcome_pool_and_exact_u128_amount() {
        let request = bet_request();
        assert_eq!(bet_result(&[placed(&request, OWNER, 2)], OWNER, &request, 1), Receipt::BetPlaced(321));
        assert_eq!(bet_result(&[placed(&request, PM_ADDRESS, 2)], OWNER, &request, 1), Receipt::Pending);
        assert_eq!(bet_result(&[placed(&request, OWNER, 1)], OWNER, &request, 1), Receipt::Pending);
        let mut wrong = request.clone(); wrong.amount = "9007199254740992".into();
        assert_eq!(bet_result(&[placed(&wrong, OWNER, 2)], OWNER, &request, 1), Receipt::Pending);
        wrong = request.clone(); wrong.event_id += 1;
        assert_eq!(bet_result(&[placed(&wrong, OWNER, 2)], OWNER, &request, 1), Receipt::Pending);
        wrong = request.clone(); wrong.outcome_index = 1;
        assert_eq!(bet_result(&[placed(&wrong, OWNER, 2)], OWNER, &request, 1), Receipt::Pending);
        assert_eq!(bet_result(&[created(73, OWNER)], OWNER, &request, 1), Receipt::Pending);
        assert_eq!(bet_result(&[placed(&request, OWNER, 2), placed(&request, OWNER, 2)], OWNER, &request, 1), Receipt::Pending);
    }
    #[test]
    fn rejection_waits_for_exact_linked_refund_executed_by_wallet() {
        let request = bet_request();
        let rejected = event("OperationRejected", &[
            Token::new("user", TokenValue::Address(OWNER.parse().unwrap())),
            Token::new("reason", TokenValue::Uint(Uint::new(192, 16))),
        ]);
        assert_eq!(bet_result(&[rejected.clone()], OWNER, &request, 1), Receipt::Pending);
        let returned = refund(&request, 1);
        assert_eq!(bet_result(&[rejected.clone(), returned.clone()], OWNER, &request, 1), Receipt::Refunded);
        // A closed event can silently return funds without OperationRejected.
        assert_eq!(bet_result(&[returned.clone()], OWNER, &request, 1), Receipt::Refunded);
        assert_eq!(bet_result(&[placed(&request, OWNER, 2), returned.clone()], OWNER, &request, 1), Receipt::Pending);
        for field in ["currency", "value", "status", "recipient", "in_msg", "aborted"] {
            let mut bad = returned.clone();
            match field {
                "currency" => bad["value_other"][0]["currency"] = json!(2),
                "value" => bad["value_other"][0]["value"] = json!("1"),
                "status" => bad["dst_transaction"]["status_name"] = json!("Proposed"),
                "recipient" => bad["dst"] = json!(PM_ADDRESS),
                "in_msg" => bad["dst_transaction"]["in_msg"] = json!("e".repeat(64)),
                _ => bad["dst_transaction"]["aborted"] = json!(true),
            }
            assert_eq!(bet_result(&[rejected.clone(), bad], OWNER, &request, 1), Receipt::Pending, "{field}");
        }
        assert_eq!(bet_result(&[returned.clone(), returned], OWNER, &request, 1), Receipt::Pending);
    }
    #[tokio::test]
    async fn bet_follows_only_original_chain_and_checks_sent_currency() {
        let request = bet_request();
        let root_id = "a".repeat(64); let call_id = "b".repeat(64); let event_id = "c".repeat(64);
        let root = json!({"id":root_id,"dst":OWNER,"msg_type":1,
            "dst_transaction":{"in_msg":root_id,"account_addr":OWNER,"status_name":"Finalized",
                "aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call = json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,
            "value_other":[{"currency":3,"value":"0x20000000000001"}],
            "dst_transaction":{"in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized",
                "aborted":false,"compute":{"success":true},"out_msgs":[event_id]}});
        let mut fixtures = [(root_id.clone(), root), (call_id.clone(), call), (event_id.clone(), placed(&request, OWNER, 2))]
            .into_iter().collect::<std::collections::HashMap<_, _>>();
        for (token, expected) in [(3, Receipt::BetPlaced(321)), (1, Receipt::Pending)] {
            let result = receipt_expected_with(&root_id, OWNER, Expected::Bet { request: &request, token }, |ids|
                std::future::ready(Ok(ids.iter().map(|id| fixtures.get(id).unwrap().clone()).collect()))).await.unwrap();
            assert_eq!(result, expected);
        }
        fixtures.get_mut(&event_id).unwrap().clone_from(&Value::Null);
        let result = receipt_expected_with(&root_id, OWNER, Expected::Bet { request: &request, token: 3 }, |ids|
            std::future::ready(Ok(ids.iter().map(|id| fixtures.get(id).unwrap().clone()).collect()))).await.unwrap();
        assert_eq!(result, Receipt::Pending);
        // Failed execution cannot confirm a bet even if a misleading event exists.
        fixtures.insert(event_id.clone(), placed(&request, OWNER, 2));
        fixtures.get_mut(&call_id).unwrap()["dst_transaction"]["aborted"] = json!(true);
        let result = receipt_expected_with(&root_id, OWNER, Expected::Bet { request: &request, token: 3 }, |ids|
            std::future::ready(Ok(ids.iter().map(|id| fixtures.get(id).unwrap().clone()).collect()))).await.unwrap();
        assert_eq!(result, Receipt::Pending);
        fixtures.insert(event_id, refund(&request, 3));
        let result = receipt_expected_with(&root_id, OWNER, Expected::Bet { request: &request, token: 3 }, |ids|
            std::future::ready(Ok(ids.iter().map(|id| fixtures.get(id).unwrap().clone()).collect()))).await.unwrap();
        assert_eq!(result, Receipt::Refunded);
    }

    fn invitation_accepted(request: &super::super::BetRequest, wallet: &str) -> Value {
        event("InvitationAccepted", &[
            Token::new("id", TokenValue::Uint(Uint::new(request.event_id as u128, 64))),
            Token::new("opponent", TokenValue::Address(wallet.parse().unwrap())),
            Token::new("stake", TokenValue::Uint(Uint::new(request.amount.parse().unwrap(), 128))),
        ])
    }
    #[test]
    fn invitation_needs_both_acceptance_and_its_private_position() {
        let mut request = bet_request(); request.invitation = true;
        let accepted = invitation_accepted(&request, OWNER);
        let position = placed(&request, OWNER, 1);
        assert_eq!(bet_result(&[accepted.clone(), position.clone()], OWNER, &request, 1), Receipt::InvitationAccepted(321));
        assert_eq!(bet_result(&[accepted.clone()], OWNER, &request, 1), Receipt::Pending);
        assert_eq!(bet_result(&[position.clone()], OWNER, &request, 1), Receipt::Pending);
        assert_eq!(bet_result(&[accepted.clone(), placed(&request, OWNER, 2)], OWNER, &request, 1), Receipt::Pending);
        assert_eq!(bet_result(&[accepted.clone(), accepted.clone(), position.clone()], OWNER, &request, 1), Receipt::Pending);
        for which in ["owner", "event", "amount"] {
            let mut wrong = request.clone();
            if which == "event" { wrong.event_id += 1; }
            if which == "amount" { wrong.amount = "1".into(); }
            let owner = if which == "owner" { PM_ADDRESS } else { OWNER };
            assert_eq!(bet_result(&[invitation_accepted(&wrong, owner), position.clone()], OWNER, &request, 1), Receipt::Pending);
        }
        assert_eq!(bet_result(&[refund(&request, 1)], OWNER, &request, 1), Receipt::Refunded);
        assert_eq!(bet_result(&[accepted, position, refund(&request, 1)], OWNER, &request, 1), Receipt::Pending);
    }
    #[tokio::test]
    async fn invitation_confirmation_follows_the_persisted_message_chain() {
        let mut request = bet_request(); request.invitation = true;
        let root_id = "a".repeat(64); let call_id = "b".repeat(64);
        let position_id = "c".repeat(64); let accepted_id = "d".repeat(64);
        let root = json!({"id":root_id,"dst":OWNER,"msg_type":1,
            "dst_transaction":{"in_msg":root_id,"account_addr":OWNER,"status_name":"Finalized",
                "aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call = json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,
            "value_other":[{"currency":3,"value":request.amount}],
            "dst_transaction":{"in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized",
                "aborted":false,"compute":{"success":true},"out_msgs":[position_id,accepted_id]}});
        let mut fixtures = [(root_id.clone(), root), (call_id.clone(), call),
            (position_id, placed(&request, OWNER, 1)), (accepted_id.clone(), invitation_accepted(&request, OWNER))]
            .into_iter().collect::<std::collections::HashMap<_, _>>();
        let result = receipt_expected_with(&root_id, OWNER, Expected::Bet { request: &request, token: 3 }, |ids|
            std::future::ready(Ok(ids.iter().map(|id| fixtures.get(id).unwrap().clone()).collect()))).await.unwrap();
        assert_eq!(result, Receipt::InvitationAccepted(321));
        fixtures.insert(accepted_id, Value::Null);
        let result = receipt_expected_with(&root_id, OWNER, Expected::Bet { request: &request, token: 3 }, |ids|
            std::future::ready(Ok(ids.iter().map(|id| fixtures.get(id).unwrap().clone()).collect()))).await.unwrap();
        assert_eq!(result, Receipt::Pending);
    }

    fn dispute_opened(id: u64, wallet: &str) -> Value {
        event("DisputeOpened", &[
            Token::new("eventId", TokenValue::Uint(Uint::new(id as u128, 64))),
            Token::new("openedBy", TokenValue::Address(wallet.parse().unwrap())),
        ])
    }
    #[test]
    fn dispute_requires_exact_event_opener_and_single_market_signal() {
        let good = dispute_opened(73, OWNER);
        assert_eq!(dispute_result(&[good.clone()], OWNER, 73), Receipt::DisputeOpened(73));
        assert_eq!(dispute_result(&[dispute_opened(74, OWNER)], OWNER, 73), Receipt::Pending);
        assert_eq!(dispute_result(&[dispute_opened(73, PM_ADDRESS)], OWNER, 73), Receipt::Pending);
        assert_eq!(dispute_result(&[good.clone(), good.clone()], OWNER, 73), Receipt::Pending);
        let mut foreign = good; foreign["src"] = json!(OWNER);
        assert_eq!(dispute_result(&[foreign], OWNER, 73), Receipt::Pending);
        assert_eq!(dispute_result(&[created(73, OWNER)], OWNER, 73), Receipt::Pending);
        let rejection = event("OperationRejected", &[
            Token::new("user", TokenValue::Address(OWNER.parse().unwrap())),
            Token::new("reason", TokenValue::Uint(Uint::new(262, 16))),
        ]);
        assert!(matches!(dispute_result(&[rejection.clone()], OWNER, 73), Receipt::Rejected(_)));
        assert_eq!(dispute_result(&[rejection, dispute_opened(73, OWNER)], OWNER, 73), Receipt::Pending);
    }
    #[tokio::test]
    async fn dispute_chain_rejects_failed_execution_but_never_calls_a_silent_noop_success() {
        let root_id = "a".repeat(64); let call_id = "b".repeat(64); let signal_id = "c".repeat(64);
        let root = json!({"id":root_id,"dst":OWNER,"msg_type":1,
            "dst_transaction":{"in_msg":root_id,"account_addr":OWNER,"status_name":"Finalized",
                "aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call = json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,"value_other":[],
            "dst_transaction":{"in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized",
                "aborted":false,"compute":{"success":true},"out_msgs":[signal_id]}});
        let fixtures = [(root_id.clone(), root), (call_id.clone(), call), (signal_id.clone(), dispute_opened(73, OWNER))]
            .into_iter().collect::<std::collections::HashMap<_, _>>();
        for case in ["valid", "missing", "failed", "not-final", "tokens", "silent"] {
            let mut data = fixtures.clone();
            match case {
                "missing" => { data.insert(signal_id.clone(), Value::Null); },
                "failed" => data.get_mut(&call_id).unwrap()["dst_transaction"]["aborted"] = json!(true),
                "not-final" => data.get_mut(&call_id).unwrap()["dst_transaction"]["status_name"] = json!("Proposed"),
                "tokens" => data.get_mut(&call_id).unwrap()["value_other"] = json!([{"currency":1,"value":"1"}]),
                "silent" => data.get_mut(&call_id).unwrap()["dst_transaction"]["out_msgs"] = json!([]),
                _ => {},
            }
            let result = receipt_expected_with(&root_id, OWNER, Expected::Dispute {event_id:73}, |ids|
                std::future::ready(Ok(ids.iter().map(|id| data.get(id).unwrap().clone()).collect()))).await.unwrap();
            if case == "valid" { assert_eq!(result, Receipt::DisputeOpened(73)); }
            else if case == "failed" { assert!(matches!(result, Receipt::Rejected(_))); }
            else { assert_eq!(result, Receipt::Pending, "{case}"); }
        }
    }

    fn purchase() -> super::super::PurchaseRequest {
        super::super::PurchaseRequest { event_id: 73, bet_id: 321,
            seller: format!("0:{}", "4".repeat(64)), price: "9007199254740993".into(),
            sale_percent: Some(2), fee_recipient: Some(REVENUE.into()) }
    }
    fn bought(r: &super::super::PurchaseRequest, buyer: &str, price: u128) -> Value {
        let mut signal = event("ListingBought", &[
            Token::new("betId", TokenValue::Uint(Uint::new(r.bet_id as u128, 64))),
            Token::new("eventId", TokenValue::Uint(Uint::new(r.event_id as u128, 64))),
            Token::new("seller", TokenValue::Address(r.seller.parse().unwrap())),
            Token::new("buyer", TokenValue::Address(buyer.parse().unwrap())),
            Token::new("price", TokenValue::Uint(Uint::new(price, 128))),
        ]);
        signal["id"] = json!("c".repeat(64));
        signal
    }
    fn purchase_payment(to: &str, amount: u128, token: u32, id: char) -> Value {
        let mut message = refund(&bet_request(), token);
        message["id"] = json!(id.to_string().repeat(64));
        message["dst"] = json!(to);
        message["value_other"][0]["value"] = json!(amount.to_string());
        message["dst_transaction"]["in_msg"] = message["id"].clone();
        message["dst_transaction"]["account_addr"] = json!(to);
        message
    }
    fn purchase_success(r: &super::super::PurchaseRequest, buyer: &str, price: u128, sent: u128) -> Vec<Value> {
        let pct = u128::from(r.sale_percent.unwrap());
        let fee = (price / 100) * pct + ((price % 100) * pct) / 100;
        let mut messages = vec![bought(r, buyer, price)];
        if fee > 0 { messages.push(purchase_payment(r.fee_recipient.as_deref().unwrap(), fee, 3, 'e')); }
        if price > fee { messages.push(purchase_payment(&r.seller, price - fee, 3, 'd')); }
        if sent > price { messages.push(purchase_payment(buyer, sent - price, 3, 'f')); }
        messages
    }
    #[test]
    fn purchase_requires_exact_identity_and_delivered_split() {
        let r = purchase(); let price = r.price.parse().unwrap(); let good = purchase_success(&r, OWNER, price, price);
        assert_eq!(purchase_result(&good, OWNER, &r, 3), Receipt::PositionBought(321));
        assert_eq!(purchase_result(&good[..2], OWNER, &r, 3), Receipt::Pending);
        for field in ["event", "bet", "seller", "buyer", "price", "source"] {
            let mut wrong = r.clone();
            match field { "event" => wrong.event_id += 1, "bet" => wrong.bet_id += 1,
                "seller" => wrong.seller = OWNER.into(), _ => {} }
            let mut signal = bought(&wrong, if field == "buyer" { PM_ADDRESS } else { OWNER }, if field == "price" { price + 1 } else { price });
            if field == "source" { signal["src"] = json!(OWNER); }
            let mut messages = good.clone(); messages[0] = signal;
            assert_eq!(purchase_result(&messages, OWNER, &r, 3), Receipt::Pending, "{field}");
        }
        for field in ["missing-seller", "amount", "recipient", "currency", "delivery", "duplicate", "extra"] {
            let mut messages = good.clone();
            match field {
                "missing-seller" => { messages.pop(); },
                "amount" => messages[2]["value_other"][0]["value"] = json!("1"),
                "recipient" => messages[2]["dst"] = json!(OWNER),
                "currency" => messages[1]["value_other"][0]["currency"] = json!(1),
                "delivery" => messages[1]["dst_transaction"]["aborted"] = json!(true),
                "duplicate" => messages[2]["id"] = messages[1]["id"].clone(),
                _ => messages.push(purchase_payment(OWNER, 1, 3, 'a')),
            }
            assert_eq!(purchase_result(&messages, OWNER, &r, 3), Receipt::Pending, "{field}");
        }
        let mut legacy = r.clone(); legacy.sale_percent = None; legacy.fee_recipient = None;
        assert_eq!(purchase_result(&good, OWNER, &legacy, 3), Receipt::Pending);
        let mut zero = r.clone(); zero.sale_percent = Some(0);
        assert_eq!(purchase_result(&purchase_success(&zero, OWNER, price, price), OWNER, &zero, 3), Receipt::PositionBought(321));
        let mut all_fee = r.clone(); all_fee.sale_percent = Some(100);
        assert_eq!(purchase_result(&purchase_success(&all_fee, OWNER, price, price), OWNER, &all_fee, 3), Receipt::PositionBought(321));
    }
    #[test]
    fn purchase_requires_delivered_full_refund_or_exact_change_after_price_drop() {
        let r = purchase(); let price: u128 = r.price.parse().unwrap();
        let full = refund(&bet_request(), 3);
        assert_eq!(purchase_result(&[full.clone()], OWNER, &r, 3), Receipt::Refunded);
        let mut rejection = event("OperationRejected", &[
            Token::new("user", TokenValue::Address(OWNER.parse().unwrap())),
            Token::new("reason", TokenValue::Uint(Uint::new(355, 16))),
        ]);
        rejection["id"] = json!("a".repeat(64));
        assert_eq!(purchase_result(&[rejection.clone()], OWNER, &r, 3), Receipt::Pending);
        assert_eq!(purchase_result(&[rejection.clone(), full.clone()], OWNER, &r, 3), Receipt::Refunded);
        let mut partial = full.clone(); partial["value_other"][0]["value"] = json!("1");
        assert_eq!(purchase_result(&[partial.clone()], OWNER, &r, 3), Receipt::Pending);
        let reduced = purchase_success(&r, OWNER, price - 1, price);
        assert_eq!(purchase_result(&reduced, OWNER, &r, 3), Receipt::PositionBought(321));
        assert_eq!(purchase_result(&reduced[..3], OWNER, &r, 3), Receipt::Pending);
        let mut bad = reduced.clone(); bad[3] = full;
        assert_eq!(purchase_result(&bad, OWNER, &r, 3), Receipt::Pending);
        bad = reduced.clone(); bad.push(rejection);
        assert_eq!(purchase_result(&bad, OWNER, &r, 3), Receipt::Pending);
        for field in ["token", "delivery", "amount", "recipient"] {
            let mut wrong = reduced.clone();
            match field { "token" => wrong[3]["value_other"][0]["currency"] = json!(1),
                "delivery" => wrong[3]["dst_transaction"]["status_name"] = json!("Proposed"),
                "amount" => wrong[3]["value_other"][0]["value"] = json!("2"),
                _ => wrong[3]["dst"] = json!(PM_ADDRESS) }
            assert_eq!(purchase_result(&wrong, OWNER, &r, 3), Receipt::Pending, "{field}");
        }
    }
    #[test]
    fn purchase_split_uses_contract_rounding_even_at_maximum_price() {
        let mut r = purchase();
        r.price = u128::MAX.to_string();
        for percent in [0, 1, 2, 99, 100] {
            r.sale_percent = Some(percent);
            let messages = purchase_success(&r, OWNER, u128::MAX, u128::MAX);
            assert_eq!(purchase_result(&messages, OWNER, &r, 3), Receipt::PositionBought(321), "{percent}");
        }
    }
    #[tokio::test]
    async fn purchase_follows_own_chain_and_cannot_confirm_failed_execution() {
        let r = purchase();
        let root_id = "a".repeat(64); let call_id = "b".repeat(64); let event_id = "c".repeat(64);
        let platform_id = "e".repeat(64); let seller_id = "d".repeat(64);
        let root = json!({"id":root_id,"dst":OWNER,"msg_type":1,
            "dst_transaction":{"in_msg":root_id,"account_addr":OWNER,"status_name":"Finalized",
                "aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call = json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,
            "value_other":[{"currency":3,"value":r.price}],
            "dst_transaction":{"in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized",
                "aborted":false,"compute":{"success":true},"out_msgs":[event_id,platform_id,seller_id]}});
        let mut fixtures = [(root_id.clone(), root), (call_id.clone(), call)]
            .into_iter().collect::<std::collections::HashMap<_, _>>();
        for message in purchase_success(&r, OWNER, r.price.parse().unwrap(), r.price.parse().unwrap()) {
            fixtures.insert(message["id"].as_str().unwrap().to_owned(), message);
        }
        for case in ["ok", "token", "amount", "missing", "failed", "wrong-link", "no-event", "unpaid-seller", "unpaid-platform"] {
            let mut data = fixtures.clone();
            match case {
                "token" => data.get_mut(&call_id).unwrap()["value_other"][0]["currency"] = json!(1),
                "amount" => data.get_mut(&call_id).unwrap()["value_other"][0]["value"] = json!("1"),
                "missing" => { data.insert(event_id.clone(), Value::Null); },
                "failed" => data.get_mut(&call_id).unwrap()["dst_transaction"]["aborted"] = json!(true),
                "wrong-link" => data.get_mut(&call_id).unwrap()["dst_transaction"]["in_msg"] = json!(root_id),
                "no-event" => data.get_mut(&call_id).unwrap()["dst_transaction"]["out_msgs"] = json!([]),
                "unpaid-seller" => data.get_mut(&seller_id).unwrap()["dst_transaction"]["aborted"] = json!(true),
                "unpaid-platform" => data.get_mut(&platform_id).unwrap()["dst_transaction"]["status_name"] = json!("Proposed"),
                _ => {},
            }
            let result = receipt_expected_with(&root_id, OWNER, Expected::Purchase { request: &r, token: 3 }, |ids|
                std::future::ready(Ok(ids.iter().map(|id| data.get(id).unwrap().clone()).collect()))).await.unwrap();
            assert_eq!(result, if case == "ok" {Receipt::PositionBought(321)} else {Receipt::Pending}, "{case}");
        }
    }

    fn claimed(event_id: u64, wallet: &str, amount: u128, id: u8) -> Value {
        let mut signal = event("WinningsClaimed", &[
            Token::new("eventId", TokenValue::Uint(Uint::new(event_id as u128,64))),
            Token::new("claimant", TokenValue::Address(wallet.parse().unwrap())),
            Token::new("amount", TokenValue::Uint(Uint::new(amount,128))),
        ]);
        signal["id"] = json!(format!("{id:064x}")); signal
    }
    fn payout(amount: u128, token: u32, id: u8) -> Value {
        let mut request = bet_request(); request.amount = amount.to_string();
        let mut message = refund(&request, token);
        message["id"] = json!(format!("{id:064x}"));
        message["dst_transaction"]["in_msg"] = message["id"].clone();
        message
    }
    #[test]
    fn claim_requires_every_announced_payment_delivered_in_exact_currency() {
        let amount = 9007199254740993;
        let signals = vec![claimed(73,OWNER,amount,1), claimed(73,OWNER,7,2), payout(amount,3,3), payout(7,3,4)];
        assert_eq!(claim_result(&signals,OWNER,73,3),Receipt::PayoutReceived(73,"9007199254741000".into()));
        for case in ["missing", "currency", "partial", "failed", "unfinalized", "recipient", "duplicate", "wrong-link", "same-sum"] {
            let mut bad = signals.clone();
            match case {
                "missing" => {bad.pop();},
                "currency" => bad[3]["value_other"][0]["currency"] = json!(1),
                "partial" => bad[3]["value_other"][0]["value"] = json!("6"),
                "failed" => bad[3]["dst_transaction"]["aborted"] = json!(true),
                "unfinalized" => bad[3]["dst_transaction"]["status_name"] = json!("Proposed"),
                "recipient" => bad[3]["dst"] = json!(PM_ADDRESS),
                "duplicate" => {bad.push(bad[0].clone());bad.push(bad[2].clone());},
                "same-sum" => {bad[2] = payout(amount-1,3,3);bad[3] = payout(8,3,4);},
                _ => bad[3]["dst_transaction"]["in_msg"] = json!("a".repeat(64)),
            }
            assert_eq!(claim_result(&bad,OWNER,73,3),Receipt::Pending,"{case}");
        }
    }
    #[test]
    fn claim_never_confuses_zero_foreign_or_ambiguous_signals_with_money_received() {
        assert_eq!(claim_result(&[claimed(73,OWNER,0,1)],OWNER,73,1),Receipt::PayoutEmpty(73));
        assert_eq!(claim_result(&[],OWNER,73,1),Receipt::Pending);
        for events in [
            vec![claimed(74,OWNER,5,1),payout(5,1,2)],
            vec![claimed(73,PM_ADDRESS,5,1),payout(5,1,2)],
            vec![claimed(73,OWNER,0,1),payout(5,1,2)],
            vec![claimed(73,OWNER,0,1),claimed(73,OWNER,5,2),payout(5,1,3)],
            vec![claimed(73,OWNER,0,1),claimed(73,OWNER,0,2)],
        ] {assert_eq!(claim_result(&events,OWNER,73,1),Receipt::Pending);}
        let mut wrong_source = claimed(73,OWNER,5,1); wrong_source["src"] = json!(OWNER);
        assert_eq!(claim_result(&[wrong_source,payout(5,1,2)],OWNER,73,1),Receipt::Pending);
        let mut rejection = event("OperationRejected", &[
            Token::new("user",TokenValue::Address(OWNER.parse().unwrap())),
            Token::new("reason",TokenValue::Uint(Uint::new(301,16)))]);
        rejection["id"] = json!(format!("{:064x}",1));
        assert!(matches!(claim_result(&[rejection.clone()],OWNER,73,1),Receipt::Rejected(_)));
        assert_eq!(claim_result(&[rejection,claimed(73,OWNER,5,2),payout(5,1,3)],OWNER,73,1),Receipt::Pending);
    }
    #[test]
    fn equal_position_amounts_are_distinct_payments_and_total_overflow_is_not_success() {
        assert_eq!(claim_result(&[claimed(73,OWNER,7,1),claimed(73,OWNER,7,2),payout(7,2,3),payout(7,2,4)],OWNER,73,2),
            Receipt::PayoutReceived(73,"14".into()));
        assert_eq!(claim_result(&[claimed(73,OWNER,u128::MAX,1),claimed(73,OWNER,1,2),payout(u128::MAX,2,3),payout(1,2,4)],OWNER,73,2),Receipt::Pending);
    }
    #[tokio::test]
    async fn claim_checks_empty_incoming_currency_and_own_finalized_chain() {
        let root_id = "a".repeat(64); let call_id = "b".repeat(64);
        let signal_id = format!("{:064x}",1); let payout_id = format!("{:064x}",2);
        let root = json!({"id":root_id,"dst":OWNER,"msg_type":1,
            "dst_transaction":{"in_msg":root_id,"account_addr":OWNER,"status_name":"Finalized",
                "aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call = json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,"value_other":[],
            "dst_transaction":{"in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized",
                "aborted":false,"compute":{"success":true},"out_msgs":[signal_id,payout_id]}});
        let fixtures = [(root_id.clone(),root),(call_id.clone(),call),(signal_id.clone(),claimed(73,OWNER,5,1)),(payout_id.clone(),payout(5,1,2))]
            .into_iter().collect::<std::collections::HashMap<_,_>>();
        for case in ["ok","missing","failed","incoming-tokens","unfinalized","wrong-event"] {
            let mut data = fixtures.clone();
            match case {
                "missing" => {data.insert(payout_id.clone(),Value::Null);},
                "failed" => data.get_mut(&call_id).unwrap()["dst_transaction"]["aborted"] = json!(true),
                "incoming-tokens" => data.get_mut(&call_id).unwrap()["value_other"] = json!([{"currency":1,"value":"1"}]),
                "unfinalized" => data.get_mut(&call_id).unwrap()["dst_transaction"]["status_name"] = json!("Proposed"),
                "wrong-event" => {data.insert(signal_id.clone(),claimed(74,OWNER,5,1));},
                _ => {},
            }
            let result = receipt_expected_with(&root_id,OWNER,Expected::Claim{event_id:73,token:1},|ids|
                std::future::ready(Ok(ids.iter().map(|id| data.get(id).unwrap().clone()).collect()))).await.unwrap();
            if case == "failed" {assert!(matches!(result,Receipt::Rejected(_)));}
            else {assert_eq!(result,if case=="ok" {Receipt::PayoutReceived(73,"5".into())} else {Receipt::Pending},"{case}");}
        }
    }

    #[test]
    fn individual_claim_requires_one_exact_payout_but_recognizes_prior_auto_settlement() {
        assert_eq!(position_claim_result(&[claimed(73,OWNER,7,1),payout(7,3,2)],OWNER,73,3,"7"),Receipt::PayoutReceived(73,"7".into()));
        assert_eq!(position_claim_result(&[claimed(73,OWNER,7,1),payout(7,3,2)],OWNER,73,3,"8"),Receipt::Pending);
        assert_eq!(position_claim_result(&[claimed(73,OWNER,3,1),claimed(73,OWNER,4,2),payout(3,3,3),payout(4,3,4)],OWNER,73,3,"7"),Receipt::Pending);
        assert_eq!(position_claim_result(&[claimed(73,OWNER,0,1)],OWNER,73,3,"7"),Receipt::PayoutEmpty(73));
        let legacy=super::super::ClaimRequest{event_id:73,bet_id:None,expected_amount:None};
        assert!(matches!(expected_claim(&legacy,3),Expected::Claim{..}));
        let single=super::super::ClaimRequest{event_id:73,bet_id:Some(321),expected_amount:Some("7".into())};
        assert!(matches!(expected_claim(&single,3),Expected::PositionClaim{..}));
    }

    fn progress(event_id:u64,next:u64,total:u64,paid:u64,amount:u128)->Value {
        let mut signal=event("AutoSettlementProgress",&[
            Token::new("eventId",TokenValue::Uint(Uint::new(event_id as u128,64))),
            Token::new("nextBetIndex",TokenValue::Uint(Uint::new(next as u128,64))),
            Token::new("totalBetCount",TokenValue::Uint(Uint::new(total as u128,64))),
            Token::new("paidPositions",TokenValue::Uint(Uint::new(paid as u128,64))),
            Token::new("totalAutoPaid",TokenValue::Uint(Uint::new(amount,128))),
            Token::new("completed",TokenValue::Bool(next==total)),
        ]); signal["id"]=json!(format!("{:064x}",255));signal
    }
    fn settlement_request()->super::super::SettlementRequest {super::super::SettlementRequest{event_id:73,start_index:10,total:250}}
    #[test]
    fn settlement_confirms_current_batch_only_after_all_token_messages_execute() {
        let r=settlement_request();
        let mut second=payout(8,3,2);second["dst"]=json!(PM_ADDRESS);second["dst_transaction"]["account_addr"]=json!(PM_ADDRESS);
        let good=vec![progress(73,40,250,20,100),payout(7,3,1),second];
        let expected=Receipt::Settlement(super::super::MarketOutcome::SettlementAdvanced{event_id:73,next_index:40,total:250});
        assert_eq!(settlement_result(&good,OWNER,&r,3),expected);
        for case in ["duplicate","currency","failed","unfinalized","link","destination","event","total","no-advance","unknown-signal","missing-value"] {
            let mut bad=good.clone();
            match case {
                "duplicate"=>bad.push(bad[1].clone()),
                "currency"=>bad[1]["value_other"][0]["currency"]=json!(1),
                "failed"=>bad[1]["dst_transaction"]["aborted"]=json!(true),
                "unfinalized"=>bad[1]["dst_transaction"]["status_name"]=json!("Proposed"),
                "link"=>bad[1]["dst_transaction"]["in_msg"]=json!("a".repeat(64)),
                "destination"=>bad[1]["dst"]=json!(PM_ADDRESS),
                "event"=>bad[0]=progress(74,40,250,20,100),
                "total"=>bad[0]=progress(73,40,251,20,100),
                "no-advance"=>bad[0]=progress(73,10,250,2,100),
                "unknown-signal"=>bad[0]["body"]=json!("bad"),
                _=>bad[1]["value_other"]=Value::Null,
            }
            assert_eq!(settlement_result(&bad,OWNER,&r,3),Receipt::Pending,"{case}");
        }
        // Already claimed and losing positions still advance the cursor with no new payments.
        assert_eq!(settlement_result(&[progress(73,40,250,0,0)],OWNER,&r,3),expected);
        assert_eq!(settlement_result(&[],OWNER,&r,3),Receipt::Settlement(super::super::MarketOutcome::SettlementUnchanged{event_id:73}));
        assert_eq!(settlement_result(&[payout(7,3,1)],OWNER,&r,3),Receipt::Pending);
    }
    #[tokio::test]
    async fn settlement_tracks_large_batches_missing_indexed_messages_and_concurrent_noop() {
        let root_id="a".repeat(64);let call_id="b".repeat(64);let r=settlement_request();
        let root=json!({"id":root_id,"dst":OWNER,"msg_type":1,"dst_transaction":{"in_msg":root_id,"account_addr":OWNER,
            "status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let signals=std::iter::once(progress(73,250,250,240,240)).chain((1..=240).map(|id|payout(1,3,id))).collect::<Vec<_>>();
        let ids=signals.iter().map(|s|s["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        let call=json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,"value_other":[],"dst_transaction":{
            "in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":ids}});
        assert_eq!(outgoing(&call).unwrap().len(),241);
        for chunk in ids.chunks(QUERY_BATCH){assert!(messages_query(chunk).is_ok());}
        let base=signals.into_iter().map(|s|(s["id"].as_str().unwrap().to_owned(),s)).chain([(root_id.clone(),root),(call_id.clone(),call)]).collect::<std::collections::HashMap<_,_>>();
        for case in ["ok","missing","failed","incoming-tokens","unfinalized","noop","duplicate"] {
            let mut data=base.clone();
            let c=data.get_mut(&call_id).unwrap();
            match case {
                "failed"=>c["dst_transaction"]["aborted"]=json!(true),
                "incoming-tokens"=>c["value_other"]=json!([{"currency":3,"value":"1"}]),
                "unfinalized"=>c["dst_transaction"]["status_name"]=json!("Proposed"),
                "noop"=>c["dst_transaction"]["out_msgs"]=json!([]),
                "duplicate"=>c["dst_transaction"]["out_msgs"].as_array_mut().unwrap().push(json!(ids[0])),
                _=>{},
            }
            if case=="missing"{data.insert(ids[1].clone(),Value::Null);}
            let result=receipt_expected_with(&root_id,OWNER,Expected::Settlement{request:&r,token:3},|ids|
                std::future::ready(Ok(ids.iter().map(|id|data.get(id).unwrap().clone()).collect()))).await.unwrap();
            match case {
                "ok"=>assert_eq!(result,Receipt::Settlement(super::super::MarketOutcome::SettlementAdvanced{event_id:73,next_index:250,total:250})),
                "noop"=>assert_eq!(result,Receipt::Settlement(super::super::MarketOutcome::SettlementUnchanged{event_id:73})),
                "failed"=>assert!(matches!(result,Receipt::Rejected(_))),
                _=>assert_eq!(result,Receipt::Pending,"{case}"),
            }
        }
    }

    fn resolved(event_id:u64,winner:u8,pay:bool)->Value {
        let mut signal=event("EventResolved",&[
            Token::new("eventId",TokenValue::Uint(Uint::new(event_id as u128,64))),
            Token::new("winner",TokenValue::Uint(Uint::new(winner as u128,8))),
            Token::new("payWinners",TokenValue::Bool(pay)),
        ]);signal["id"]=json!(format!("{:064x}",254));signal
    }
    fn cancelled(event_id:u64)->Value {
        let abi=Contract::load(PM_ABI_JSON.as_bytes()).unwrap();
        let ev=abi.event("EventCancelled").unwrap();
        let mut signal=event("EventCancelled",&[
            Token::new("eventId",TokenValue::Uint(Uint::new(event_id as u128,64))),
            Token::new(&ev.inputs[1].name,TokenValue::Uint(Uint::new(1,8))),
        ]);signal["id"]=json!(format!("{:064x}",254));signal
    }
    #[test]
    fn finalization_requires_own_resolution_and_delivered_deposits_fees_and_payouts() {
        let r=super::super::FinalizationRequest{event_id:73,winner:1};
        let mut fee=payout(2,3,2);fee["dst"]=json!(PM_ADDRESS);fee["dst_transaction"]["account_addr"]=json!(PM_ADDRESS);
        let good=vec![resolved(73,1,true),progress(73,10,25,1,7),payout(7,3,1),fee];
        assert_eq!(finalization_result(&good,OWNER,&r,3),Receipt::Finalization(super::super::MarketOutcome::EventFinalized{event_id:73,cancelled:false}));
        for case in ["wrong-event","winner","disabled","foreign-source","duplicate","failed","currency","unfinalized","link","recipient","progress-event","unknown","conflicting"] {
            let mut bad=good.clone();
            match case {
                "wrong-event"=>bad[0]=resolved(74,1,true),
                "winner"=>bad[0]=resolved(73,2,true),
                "disabled"=>bad[0]=resolved(73,1,false),
                "foreign-source"=>bad[0]["src"]=json!(OWNER),
                "duplicate"=>bad.push(bad[2].clone()),
                "failed"=>bad[3]["dst_transaction"]["aborted"]=json!(true),
                "currency"=>bad[3]["value_other"][0]["currency"]=json!(1),
                "unfinalized"=>bad[3]["dst_transaction"]["status_name"]=json!("Proposed"),
                "link"=>bad[3]["dst_transaction"]["in_msg"]=json!("f".repeat(64)),
                "recipient"=>bad[3]["dst"]=json!(OWNER),
                "progress-event"=>bad[1]=progress(74,10,25,1,7),
                "conflicting"=>{let mut other=cancelled(73);other["id"]=json!("c".repeat(64));bad.push(other);},
                _=>bad[0]["body"]=json!("malformed"),
            }
            assert_eq!(finalization_result(&bad,OWNER,&r,3),Receipt::Pending,"{case}");
        }
        assert_eq!(finalization_result(&[cancelled(73)],OWNER,&r,3),Receipt::Finalization(super::super::MarketOutcome::EventFinalized{event_id:73,cancelled:true}));
        assert_eq!(finalization_result(&[],OWNER,&r,3),Receipt::Finalization(super::super::MarketOutcome::FinalizationUnchanged{event_id:73}));
        for bad in [vec![payout(7,3,1)],vec![progress(73,10,25,1,7)],vec![cancelled(74)]] {
            assert_eq!(finalization_result(&bad,OWNER,&r,3),Receipt::Pending);
        }
    }
    #[tokio::test]
    async fn finalization_follows_the_full_chain_and_never_uses_current_global_status() {
        let r=super::super::FinalizationRequest{event_id:73,winner:1};
        let root_id="a".repeat(64);let call_id="b".repeat(64);let event_id=format!("{:064x}",254);let pay_id=format!("{:064x}",1);
        let root=json!({"id":root_id,"dst":OWNER,"msg_type":1,"dst_transaction":{"in_msg":root_id,"account_addr":OWNER,
            "status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call=json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,"value_other":[],"dst_transaction":{
            "in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[event_id,pay_id]}});
        let base=[(root_id.clone(),root),(call_id.clone(),call),(event_id.clone(),resolved(73,1,true)),(pay_id.clone(),payout(7,3,1))]
            .into_iter().collect::<std::collections::HashMap<_,_>>();
        for case in ["ok","missing","failed","incoming-tokens","unfinalized","noop","wrong-wallet"] {
            let mut data=base.clone();let c=data.get_mut(&call_id).unwrap();
            match case {
                "failed"=>c["dst_transaction"]["aborted"]=json!(true),
                "incoming-tokens"=>c["value_other"]=json!([{"currency":3,"value":"1"}]),
                "unfinalized"=>c["dst_transaction"]["status_name"]=json!("Proposed"),
                "noop"=>c["dst_transaction"]["out_msgs"]=json!([]),
                "wrong-wallet"=>c["src"]=json!(PM_ADDRESS),
                _=>{},
            }
            if case=="missing" {data.insert(pay_id.clone(),Value::Null);}
            let result=receipt_expected_with(&root_id,OWNER,Expected::Finalization{request:&r,token:3},|ids|
                std::future::ready(Ok(ids.iter().map(|id|data.get(id).unwrap().clone()).collect()))).await.unwrap();
            match case {
                "ok"=>assert_eq!(result,Receipt::Finalization(super::super::MarketOutcome::EventFinalized{event_id:73,cancelled:false})),
                "noop"=>assert_eq!(result,Receipt::Finalization(super::super::MarketOutcome::FinalizationUnchanged{event_id:73})),
                "failed"=>assert!(matches!(result,Receipt::Rejected(_))),
                _=>assert_eq!(result,Receipt::Pending,"{case}"),
            }
        }
    }

    fn timeout_cancelled(event_id:u64,mode:u8)->Value {
        let mut signal=event("EventCancelled",&[
            Token::new("eventId",TokenValue::Uint(Uint::new(event_id as u128,64))),
            Token::new("refundMode",TokenValue::Uint(Uint::new(mode as u128,8))),
        ]);signal["id"]=json!(format!("{:064x}",254));signal
    }
    #[test]
    fn timeout_requires_exact_reason_and_every_current_refund_delivered() {
        for mode in [1,4] {
            let r=super::super::TimeoutRequest{event_id:73,refund_mode:mode};
            let good=vec![timeout_cancelled(73,mode),progress(73,10,25,1,7),payout(7,3,1)];
            assert_eq!(timeout_result(&good,OWNER,&r,3),Receipt::Timeout(73,mode));
            // Empty events have no payments, but still require their own cancellation.
            assert_eq!(timeout_result(&[timeout_cancelled(73,mode)],OWNER,&r,3),Receipt::Timeout(73,mode));
            for case in ["wrong-reason","foreign-event","resolved","missing-cancel","currency","failed","unfinalized","duplicate","unknown"] {
                let mut bad=good.clone();
                match case {
                    "wrong-reason"=>bad[0]=timeout_cancelled(73,if mode==1{4}else{1}),
                    "foreign-event"=>bad[0]=timeout_cancelled(74,mode),
                    "resolved"=>bad[0]=resolved(73,1,true),
                    "missing-cancel"=>{bad.remove(0);},
                    "currency"=>bad[2]["value_other"][0]["currency"]=json!(1),
                    "failed"=>bad[2]["dst_transaction"]["aborted"]=json!(true),
                    "unfinalized"=>bad[2]["dst_transaction"]["status_name"]=json!("Proposed"),
                    "duplicate"=>bad.push(bad[2].clone()),
                    _=>bad[0]["body"]=json!("malformed"),
                }
                assert_eq!(timeout_result(&bad,OWNER,&r,3),Receipt::Pending,"{case}");
            }
            assert_eq!(timeout_result(&[],OWNER,&r,3),Receipt::Pending);
        }
    }
    #[tokio::test]
    async fn timeout_follows_its_chain_and_silent_success_cannot_unlock_it() {
        let r=super::super::TimeoutRequest{event_id:73,refund_mode:1};
        let root_id="a".repeat(64);let call_id="b".repeat(64);let event_id=format!("{:064x}",254);let pay_id=format!("{:064x}",1);
        let root=json!({"id":root_id,"dst":OWNER,"msg_type":1,"dst_transaction":{"in_msg":root_id,"account_addr":OWNER,
            "status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call=json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,"value_other":[],"dst_transaction":{
            "in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[event_id,pay_id]}});
        let base=[(root_id.clone(),root),(call_id.clone(),call),(event_id.clone(),timeout_cancelled(73,1)),(pay_id.clone(),payout(7,3,1))]
            .into_iter().collect::<std::collections::HashMap<_,_>>();
        for case in ["ok","missing","failed","incoming-tokens","unfinalized","silent","wrong-wallet"] {
            let mut data=base.clone();let c=data.get_mut(&call_id).unwrap();
            match case {
                "failed"=>c["dst_transaction"]["aborted"]=json!(true),
                "incoming-tokens"=>c["value_other"]=json!([{"currency":3,"value":"1"}]),
                "unfinalized"=>c["dst_transaction"]["status_name"]=json!("Proposed"),
                "silent"=>c["dst_transaction"]["out_msgs"]=json!([]),
                "wrong-wallet"=>c["src"]=json!(PM_ADDRESS),
                _=>{},
            }
            if case=="missing" {data.insert(pay_id.clone(),Value::Null);}
            let result=receipt_expected_with(&root_id,OWNER,Expected::Timeout{request:&r,token:3},|ids|
                std::future::ready(Ok(ids.iter().map(|id|data.get(id).unwrap().clone()).collect()))).await.unwrap();
            match case {
                "ok"=>assert_eq!(result,Receipt::Timeout(73,1)),
                "failed"=>assert!(matches!(result,Receipt::Rejected(_))),
                _=>assert_eq!(result,Receipt::Pending,"{case}"),
            }
        }
    }

    fn announced(event_id:u64,winner:u8,end:u32)->Value {
        let mut signal=event("ResultAnnounced",&[
            Token::new("eventId",TokenValue::Uint(Uint::new(event_id as u128,64))),
            Token::new("winner",TokenValue::Uint(Uint::new(winner as u128,8))),
            Token::new("coolingEnd",TokenValue::Uint(Uint::new(end as u128,32))),
        ]);signal["id"]=json!(format!("{:064x}",253));signal
    }
    #[test]
    fn announcement_requires_its_exact_winner_and_never_means_finished_or_paid() {
        for winner in [1,2] {
            let r=super::super::ResolutionRequest{event_id:73,winner};
            assert_eq!(resolution_result(&[announced(73,winner,900)],OWNER,&r,3),Receipt::Resolution(super::super::MarketOutcome::ResultAnnounced{event_id:73,winner,cooling_end:900}));
            for bad in [vec![announced(74,winner,900)],vec![announced(73,3-winner,900)],vec![announced(73,winner,0)],
                vec![announced(73,winner,900),announced(73,winner,900)],vec![announced(73,winner,900),payout(7,3,1)],
                vec![announced(73,winner,900),progress(73,10,25,1,7)],vec![announced(73,winner,900),timeout_cancelled(73,6)]] {
                assert_eq!(resolution_result(&bad,OWNER,&r,3),Receipt::Pending);
            }
        }
    }
    #[test]
    fn announcement_can_cancel_or_process_an_existing_result_without_claiming_a_new_outcome() {
        let r=super::super::ResolutionRequest{event_id:73,winner:1};
        for mode in [1,2,6] {
            let good=vec![timeout_cancelled(73,mode),progress(73,10,25,1,7),payout(7,3,1)];
            assert_eq!(resolution_result(&good,OWNER,&r,3),Receipt::Resolution(super::super::MarketOutcome::ResolutionCancelled{event_id:73,refund_mode:mode}));
            for field in ["currency","failed","unfinalized","foreign","duplicate"] {
                let mut bad=good.clone();
                match field {
                    "currency"=>bad[2]["value_other"][0]["currency"]=json!(1),
                    "failed"=>bad[2]["dst_transaction"]["aborted"]=json!(true),
                    "unfinalized"=>bad[2]["dst_transaction"]["status_name"]=json!("Proposed"),
                    "duplicate"=>bad.push(bad[2].clone()),
                    _=>bad[0]["src"]=json!(OWNER),
                }
                assert_eq!(resolution_result(&bad,OWNER,&r,3),Receipt::Pending,"{field}");
            }
        }
        let unchanged=Receipt::Resolution(super::super::MarketOutcome::ResolutionUnchanged{event_id:73});
        for good in [vec![],vec![resolved(73,2,true),progress(73,10,25,1,7),payout(7,3,1)],
            vec![progress(73,25,25,0,0)],vec![progress(73,0,0,0,0)]] {
            assert_eq!(resolution_result(&good,OWNER,&r,3),unchanged);
        }
        for bad in [vec![payout(7,3,1)],vec![timeout_cancelled(73,4)],vec![progress(74,10,25,1,7)]] {
            assert_eq!(resolution_result(&bad,OWNER,&r,3),Receipt::Pending);
        }
    }
    #[tokio::test]
    async fn announcement_chain_requires_all_outputs_and_rejects_incoming_stakes() {
        let r=super::super::ResolutionRequest{event_id:73,winner:1};
        let root_id="a".repeat(64);let call_id="b".repeat(64);let event_id=format!("{:064x}",253);
        let root=json!({"id":root_id,"dst":OWNER,"msg_type":1,"dst_transaction":{"in_msg":root_id,"account_addr":OWNER,
            "status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call=json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,"value_other":[],"dst_transaction":{
            "in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[event_id]}});
        let base=[(root_id.clone(),root),(call_id.clone(),call),(event_id.clone(),announced(73,1,900))]
            .into_iter().collect::<std::collections::HashMap<_,_>>();
        for case in ["ok","missing","failed","incoming-tokens","unfinalized","silent","wrong-wallet"] {
            let mut data=base.clone();let c=data.get_mut(&call_id).unwrap();
            match case {
                "failed"=>c["dst_transaction"]["aborted"]=json!(true),
                "incoming-tokens"=>c["value_other"]=json!([{"currency":3,"value":"1"}]),
                "unfinalized"=>c["dst_transaction"]["status_name"]=json!("Proposed"),
                "silent"=>c["dst_transaction"]["out_msgs"]=json!([]),
                "wrong-wallet"=>c["src"]=json!(PM_ADDRESS),
                _=>{},
            }
            if case=="missing" {data.insert(event_id.clone(),Value::Null);}
            let result=receipt_expected_with(&root_id,OWNER,Expected::Resolution{request:&r,token:3},|ids|
                std::future::ready(Ok(ids.iter().map(|id|data.get(id).unwrap().clone()).collect()))).await.unwrap();
            match case {
                "ok"=>assert_eq!(result,Receipt::Resolution(super::super::MarketOutcome::ResultAnnounced{event_id:73,winner:1,cooling_end:900})),
                "silent"=>assert_eq!(result,Receipt::Resolution(super::super::MarketOutcome::ResolutionUnchanged{event_id:73})),
                "failed"=>assert!(matches!(result,Receipt::Rejected(_))),
                _=>assert_eq!(result,Receipt::Pending,"{case}"),
            }
        }
    }

    #[test]
    fn cancellation_requires_the_correct_reason_and_delivered_refund_messages() {
        for mode in [3,4] {
            let r=super::super::CancellationRequest{event_id:73,refund_mode:mode};
            for actual in [mode,1,2] {
                let good=vec![timeout_cancelled(73,actual),progress(73,10,25,1,7),payout(7,3,1)];
                assert_eq!(cancellation_result(&good,OWNER,&r,3),Receipt::Cancellation(super::super::MarketOutcome::CancellationApplied{event_id:73,refund_mode:actual}));
                for fault in ["currency","failed","unfinalized","recipient","duplicate","event","progress"] {
                    let mut bad=good.clone();
                    match fault {
                        "currency"=>bad[2]["value_other"][0]["currency"]=json!(1),
                        "failed"=>bad[2]["dst_transaction"]["aborted"]=json!(true),
                        "unfinalized"=>bad[2]["dst_transaction"]["status_name"]=json!("Proposed"),
                        "recipient"=>bad[2]["dst_transaction"]["account_addr"]=json!(PM_ADDRESS),
                        "duplicate"=>bad.push(bad[2].clone()),
                        "event"=>bad[0]=timeout_cancelled(74,actual),
                        _=>bad[1]=progress(74,10,25,1,7),
                    }
                    assert_eq!(cancellation_result(&bad,OWNER,&r,3),Receipt::Pending,"{fault}");
                }
            }
            for signals in [vec![timeout_cancelled(73,7-mode)],vec![timeout_cancelled(73,6)],vec![announced(73,1,900)],
                vec![timeout_cancelled(73,mode),resolved(73,1,true)],vec![payout(7,3,1)]] {
                assert_eq!(cancellation_result(&signals,OWNER,&r,3),Receipt::Pending);
            }
        }
    }
    #[test]
    fn cancellation_noop_or_prior_resolution_never_claims_a_new_refund() {
        let r=super::super::CancellationRequest{event_id:73,refund_mode:3};
        for signals in [vec![],vec![progress(73,25,25,0,0)],vec![resolved(73,2,true),progress(73,10,25,1,7),payout(7,3,1)]] {
            assert_eq!(cancellation_result(&signals,OWNER,&r,3),Receipt::Cancellation(super::super::MarketOutcome::CancellationUnchanged{event_id:73}));
        }
        assert_eq!(cancellation_result(&[resolved(74,1,true)],OWNER,&r,3),Receipt::Pending);
    }
    #[tokio::test]
    async fn cancellation_chain_requires_all_outputs_and_rejects_incoming_stakes() {
        let r=super::super::CancellationRequest{event_id:73,refund_mode:3};
        let root_id="a".repeat(64);let call_id="b".repeat(64);let event_id=timeout_cancelled(73,3)["id"].as_str().unwrap().to_owned();
        let root=json!({"id":root_id,"dst":OWNER,"msg_type":1,"dst_transaction":{"in_msg":root_id,"account_addr":OWNER,
            "status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call=json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,"value_other":[],"dst_transaction":{
            "in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[event_id]}});
        let base=[(root_id.clone(),root),(call_id.clone(),call),(event_id.clone(),timeout_cancelled(73,3))]
            .into_iter().collect::<std::collections::HashMap<_,_>>();
        for case in ["ok","missing","failed","incoming-tokens","unfinalized","silent","wrong-wallet"] {
            let mut data=base.clone();let c=data.get_mut(&call_id).unwrap();
            match case {
                "failed"=>c["dst_transaction"]["aborted"]=json!(true),
                "incoming-tokens"=>c["value_other"]=json!([{"currency":3,"value":"1"}]),
                "unfinalized"=>c["dst_transaction"]["status_name"]=json!("Proposed"),
                "silent"=>c["dst_transaction"]["out_msgs"]=json!([]),
                "wrong-wallet"=>c["src"]=json!(PM_ADDRESS),
                _=>{},
            }
            if case=="missing" {data.insert(event_id.clone(),Value::Null);}
            let result=receipt_expected_with(&root_id,OWNER,Expected::Cancellation{request:&r,token:3},|ids|
                std::future::ready(Ok(ids.iter().map(|id|data.get(id).unwrap().clone()).collect()))).await.unwrap();
            match case {
                "ok"=>assert_eq!(result,Receipt::Cancellation(super::super::MarketOutcome::CancellationApplied{event_id:73,refund_mode:3})),
                "silent"=>assert_eq!(result,Receipt::Cancellation(super::super::MarketOutcome::CancellationUnchanged{event_id:73})),
                "failed"=>assert!(matches!(result,Receipt::Rejected(_))),
                _=>assert_eq!(result,Receipt::Pending,"{case}"),
            }
        }
    }

    fn proposed(event_id:u64,winner:u8,actor:&str)->Value {
        let mut signal=event("ResultProposed",&[
            Token::new("eventId",TokenValue::Uint(Uint::new(event_id as u128,64))),
            Token::new("actor",TokenValue::Address(actor.parse().unwrap())),
            Token::new("winner",TokenValue::Uint(Uint::new(winner as u128,8))),
        ]);signal["id"]=json!(format!("{:064x}",254));signal
    }
    #[test]
    fn private_proposal_requires_exact_actor_outcome_and_event_without_payouts_or_conflicting_signals() {
        for winner in [1,2] {
            let r=super::super::PrivateResultRequest{event_id:73,winner,confirm:false};
            assert_eq!(private_result_result(&[proposed(73,winner,OWNER)],OWNER,&r,3),Receipt::PrivateResult(super::super::MarketOutcome::PrivateResultProposed{event_id:73,winner}));
            for bad in [vec![proposed(74,winner,OWNER)],vec![proposed(73,3-winner,OWNER)],vec![proposed(73,winner,PM_ADDRESS)],
                vec![proposed(73,winner,OWNER),proposed(73,winner,OWNER)],vec![proposed(73,winner,OWNER),payout(7,3,1)],
                vec![proposed(73,winner,OWNER),announced(73,winner,900)],vec![proposed(73,winner,OWNER),progress(73,0,0,0,0)],
                vec![announced(73,winner,900)]] {
                assert_eq!(private_result_result(&bad,OWNER,&r,3),Receipt::Pending);
            }
        }
    }
    #[test]
    fn private_confirmation_distinguishes_cooling_and_completed_outcome_and_checks_every_transfer() {
        for winner in [1,2] {
            let r=super::super::PrivateResultRequest{event_id:73,winner,confirm:true};
            assert_eq!(private_result_result(&[announced(73,winner,900)],OWNER,&r,3),Receipt::PrivateResult(super::super::MarketOutcome::PrivateResultCooling{event_id:73,winner,cooling_end:900}));
            let good=vec![resolved(73,winner,true),progress(73,10,25,1,7),payout(7,3,1)];
            assert_eq!(private_result_result(&good,OWNER,&r,3),Receipt::PrivateResult(super::super::MarketOutcome::PrivateResultResolved{event_id:73,winner}));
            for fault in ["currency","failed","unfinalized","recipient","duplicate","event","progress"] {
                let mut bad=good.clone();match fault {
                    "currency"=>bad[2]["value_other"][0]["currency"]=json!(1),
                    "failed"=>bad[2]["dst_transaction"]["aborted"]=json!(true),
                    "unfinalized"=>bad[2]["dst_transaction"]["status_name"]=json!("Proposed"),
                    "recipient"=>bad[2]["dst_transaction"]["account_addr"]=json!(PM_ADDRESS),
                    "duplicate"=>bad.push(bad[2].clone()),
                    "event"=>bad[0]=resolved(74,winner,true),_=>bad[1]=progress(74,10,25,1,7),
                }
                assert_eq!(private_result_result(&bad,OWNER,&r,3),Receipt::Pending,"{fault}");
            }
            for bad in [vec![announced(73,3-winner,900)],vec![announced(73,winner,0)],vec![proposed(73,winner,OWNER)],
                vec![announced(73,winner,900),payout(7,3,1)],vec![resolved(73,winner,false)]] {
                assert_eq!(private_result_result(&bad,OWNER,&r,3),Receipt::Pending);
            }
        }
    }
    #[test]
    fn private_result_handles_deadlines_and_old_state_without_claiming_the_selected_result() {
        for confirm in [false,true] {
            let r=super::super::PrivateResultRequest{event_id:73,winner:1,confirm};
            for mode in [1,2] {
                assert_eq!(private_result_result(&[timeout_cancelled(73,mode),payout(7,3,1)],OWNER,&r,3),
                    Receipt::PrivateResult(super::super::MarketOutcome::PrivateResultCancelled{event_id:73,refund_mode:mode}));
            }
            for signals in [vec![],vec![progress(73,25,25,0,0)],vec![resolved(73,2,true),progress(73,10,25,1,7),payout(7,3,1)]] {
                assert_eq!(private_result_result(&signals,OWNER,&r,3),Receipt::PrivateResult(super::super::MarketOutcome::PrivateResultUnchanged{event_id:73}));
            }
            for mode in [3,4,6] {assert_eq!(private_result_result(&[timeout_cancelled(73,mode)],OWNER,&r,3),Receipt::Pending);}
        }
    }
    #[tokio::test]
    async fn private_result_chain_requires_all_outputs_and_rejects_incoming_stakes() {
        let r=super::super::PrivateResultRequest{event_id:73,winner:1,confirm:false};
        let root_id="a".repeat(64);let call_id="b".repeat(64);let event_id=proposed(73,1,OWNER)["id"].as_str().unwrap().to_owned();
        let root=json!({"id":root_id,"dst":OWNER,"msg_type":1,"dst_transaction":{"in_msg":root_id,"account_addr":OWNER,
            "status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call=json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,"value_other":[],"dst_transaction":{
            "in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[event_id]}});
        let base=[(root_id.clone(),root),(call_id.clone(),call),(event_id.clone(),proposed(73,1,OWNER))]
            .into_iter().collect::<std::collections::HashMap<_,_>>();
        for case in ["ok","missing","failed","incoming-tokens","unfinalized","silent","wrong-wallet"] {
            let mut data=base.clone();let c=data.get_mut(&call_id).unwrap();
            match case {
                "failed"=>c["dst_transaction"]["aborted"]=json!(true),
                "incoming-tokens"=>c["value_other"]=json!([{"currency":3,"value":"1"}]),
                "unfinalized"=>c["dst_transaction"]["status_name"]=json!("Proposed"),
                "silent"=>c["dst_transaction"]["out_msgs"]=json!([]),
                "wrong-wallet"=>c["src"]=json!(PM_ADDRESS),
                _=>{},
            }
            if case=="missing" {data.insert(event_id.clone(),Value::Null);}
            let result=receipt_expected_with(&root_id,OWNER,Expected::PrivateResult{request:&r,token:3},|ids|
                std::future::ready(Ok(ids.iter().map(|id|data.get(id).unwrap().clone()).collect()))).await.unwrap();
            match case {
                "ok"=>assert_eq!(result,Receipt::PrivateResult(super::super::MarketOutcome::PrivateResultProposed{event_id:73,winner:1})),
                "silent"=>assert_eq!(result,Receipt::PrivateResult(super::super::MarketOutcome::PrivateResultUnchanged{event_id:73})),
                "failed"=>assert!(matches!(result,Receipt::Rejected(_))),
                _=>assert_eq!(result,Receipt::Pending,"{case}"),
            }
        }
    }

    fn declined(event_id:u64,wallet:&str)->Value {
        let mut signal=event("InvitationRejected",&[
            Token::new("id",TokenValue::Uint(Uint::new(event_id as u128,64))),
            Token::new("opponent",TokenValue::Address(wallet.parse().unwrap())),
        ]);signal["id"]=json!(format!("{:064x}",255));signal
    }
    #[test]
    fn invitation_decline_requires_both_exact_signals_and_does_not_claim_a_refund() {
        let good=vec![declined(73,OWNER),timeout_cancelled(73,4)];
        assert_eq!(invitation_rejection_result(&good,OWNER,73),Receipt::InvitationDeclined(73));
        let mut reversed=good.clone();reversed.reverse();assert_eq!(invitation_rejection_result(&reversed,OWNER,73),Receipt::InvitationDeclined(73));
        for bad in [vec![],vec![declined(73,OWNER)],vec![timeout_cancelled(73,4)],
            vec![declined(74,OWNER),timeout_cancelled(73,4)],vec![declined(73,PM_ADDRESS),timeout_cancelled(73,4)],
            vec![declined(73,OWNER),timeout_cancelled(74,4)],vec![declined(73,OWNER),timeout_cancelled(73,1)],
            vec![declined(73,OWNER),timeout_cancelled(73,4),payout(7,3,1)],
            vec![declined(73,OWNER),timeout_cancelled(73,4),progress(73,0,0,0,0)],
            vec![declined(73,OWNER),timeout_cancelled(73,4),declined(73,OWNER)]] {
            assert_eq!(invitation_rejection_result(&bad,OWNER,73),Receipt::Pending);
        }
        let mut bad=good.clone();bad[0]["src"]=json!(OWNER);assert_eq!(invitation_rejection_result(&bad,OWNER,73),Receipt::Pending);
    }
    #[tokio::test]
    async fn invitation_decline_chain_requires_both_outputs_and_rejects_failed_or_stale_execution() {
        let r=super::super::InvitationRejectionRequest{event_id:73};
        let root_id="a".repeat(64);let call_id="b".repeat(64);let event_id=declined(73,OWNER)["id"].as_str().unwrap().to_owned();
        let root=json!({"id":root_id,"dst":OWNER,"msg_type":1,"dst_transaction":{"in_msg":root_id,"account_addr":OWNER,
            "status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call=json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,"value_other":[],"dst_transaction":{
            "in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[event_id,timeout_cancelled(73,4)["id"]]}});
        let base=[(root_id.clone(),root),(call_id.clone(),call),(event_id.clone(),declined(73,OWNER)),(timeout_cancelled(73,4)["id"].as_str().unwrap().to_owned(),timeout_cancelled(73,4))]
            .into_iter().collect::<std::collections::HashMap<_,_>>();
        for case in ["ok","missing","failed","incoming-tokens","unfinalized","silent","wrong-wallet"] {
            let mut data=base.clone();let c=data.get_mut(&call_id).unwrap();
            match case {
                "failed"=>c["dst_transaction"]["aborted"]=json!(true),
                "incoming-tokens"=>c["value_other"]=json!([{"currency":3,"value":"1"}]),
                "unfinalized"=>c["dst_transaction"]["status_name"]=json!("Proposed"),
                "silent"=>c["dst_transaction"]["out_msgs"]=json!([]),
                "wrong-wallet"=>c["src"]=json!(PM_ADDRESS),
                _=>{},
            }
            if case=="missing" {data.insert(event_id.clone(),Value::Null);}
            let result=receipt_expected_with(&root_id,OWNER,Expected::InvitationRejection{request:&r},|ids|
                std::future::ready(Ok(ids.iter().map(|id|data.get(id).unwrap().clone()).collect()))).await.unwrap();
            match case {
                "ok"=>assert_eq!(result,Receipt::InvitationDeclined(73)),
                "silent"=>assert_eq!(result,Receipt::Pending),
                "failed"=>assert!(matches!(result,Receipt::Rejected(_))),
                _=>assert_eq!(result,Receipt::Pending,"{case}"),
            }
        }
    }

    fn published(event_id:u64)->Value {
        let mut e=event("PrivateBetPublished",&[Token::new("id",TokenValue::Uint(Uint::new(event_id as u128,64)))]);
        e["id"]=json!("e".repeat(64));e
    }
    fn publication_request()->super::super::PublicationRequest {super::super::PublicationRequest{event_id:73,amount:"9007199254740993".into()}}
    #[test]
    fn publication_distinguishes_first_and_second_approval_and_requires_positive_payment() {
        let r=publication_request();
        for (events,done) in [(vec![],false),(vec![published(73)],true)] {
            assert_eq!(publication_result(&events,OWNER,&r,3,true),Receipt::Publication(super::super::MarketOutcome::PublicationApproved{event_id:73,published:done}));
            assert_eq!(publication_result(&events,OWNER,&r,3,false),Receipt::Pending);
        }
        let mut zero=r.clone();zero.amount="0".into();assert_eq!(publication_result(&[],OWNER,&zero,3,true),Receipt::Pending);
        for bad in [vec![published(74)],vec![published(73),published(73)],vec![created(73,OWNER)],vec![timeout_cancelled(73,1)]] {
            assert_eq!(publication_result(&bad,OWNER,&r,3,true),Receipt::Pending);
        }
        let mut bad=published(73);bad["body"]=json!("damaged");assert_eq!(publication_result(&[bad],OWNER,&r,3,true),Receipt::Pending);
    }
    #[test]
    fn publication_refund_requires_exact_delivered_currency_and_never_means_approval() {
        let r=publication_request();let amount=r.amount.parse().unwrap();
        let good=payout(amount,3,81);
        for success in [true,false] {assert_eq!(publication_result(&[good.clone()],OWNER,&r,3,success),
            Receipt::Publication(super::super::MarketOutcome::PublicationRefunded{event_id:73,amount:r.amount.clone()}));}
        for case in ["partial","wrong-token","not-delivered","failed","wrong-wallet","wrong-link","unknown-values"] {
            let mut bad=good.clone();match case {
                "partial"=>bad["value_other"][0]["value"]=json!("1"),
                "wrong-token"=>bad["value_other"][0]["currency"]=json!(1),
                "not-delivered"=>bad["dst_transaction"]=Value::Null,
                "failed"=>bad["dst_transaction"]["aborted"]=json!(true),
                "wrong-wallet"=>bad["dst"]=json!(PM_ADDRESS),
                "wrong-link"=>bad["dst_transaction"]["in_msg"]=json!("a".repeat(64)),
                _=>bad["value_other"]=Value::Null,
            }
            assert_eq!(publication_result(&[bad],OWNER,&r,3,true),Receipt::Pending,"{case}");
        }
        for bad in [vec![good.clone(),published(73)],vec![good.clone(),good.clone()],vec![payout(1,3,82),payout(amount-1,3,83)]] {
            assert_eq!(publication_result(&bad,OWNER,&r,3,true),Receipt::Pending);
        }
    }
    #[test]
    fn publication_refund_handles_rejection_and_deadline_settlement_without_claiming_publication() {
        let r=publication_request();let amount=r.amount.parse().unwrap();
        let mut rejection=event("OperationRejected",&[Token::new("user",TokenValue::Address(OWNER.parse().unwrap())),Token::new("reason",TokenValue::Uint(Uint::new(182,16)))]);
        rejection["id"]=json!("f".repeat(64));
        assert_eq!(publication_result(&[rejection.clone()],OWNER,&r,3,true),Receipt::Pending);
        for extra in [vec![rejection],vec![timeout_cancelled(73,1)],vec![timeout_cancelled(73,1),payout(42,3,83)]] {
            let mut events=vec![payout(amount,3,81)];events.extend(extra);
            assert_eq!(publication_result(&events,OWNER,&r,3,true),Receipt::Publication(super::super::MarketOutcome::PublicationRefunded{event_id:73,amount:r.amount.clone()}));
        }
        let events=vec![payout(amount,3,81),timeout_cancelled(74,1)];
        assert_eq!(publication_result(&events,OWNER,&r,3,true),Receipt::Pending);
        let mut events=vec![payout(amount,3,81),timeout_cancelled(73,1),payout(42,3,83)];events[2]["dst_transaction"]=Value::Null;
        assert_eq!(publication_result(&events,OWNER,&r,3,true),Receipt::Pending);
    }
    #[tokio::test]
    async fn publication_receipt_follows_own_call_and_waits_for_complete_outputs() {
        let r=publication_request();let root_id="a".repeat(64);let call_id="b".repeat(64);let signal_id="e".repeat(64);
        let root=json!({"id":root_id,"dst":OWNER,"msg_type":1,"dst_transaction":{"in_msg":root_id,"account_addr":OWNER,
            "status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call=json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,"value_other":[{"currency":3,"value":r.amount}],"dst_transaction":{
            "in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[signal_id]}});
        let base=[(root_id.clone(),root),(call_id.clone(),call),(signal_id.clone(),published(73))].into_iter().collect::<std::collections::HashMap<_,_>>();
        for case in ["published","first","missing","failed","failed-empty","wrong-amount","wrong-token","unfinalized","wrong-link","wrong-wallet","refund","failed-refund"] {
            let mut data=base.clone();let c=data.get_mut(&call_id).unwrap();
            match case {
                "first"=>c["dst_transaction"]["out_msgs"]=json!([]),
                "failed"=>c["dst_transaction"]["aborted"]=json!(true),
                "failed-empty"=>{c["dst_transaction"]["aborted"]=json!(true);c["dst_transaction"]["out_msgs"]=json!([]);},
                "wrong-amount"=>c["value_other"][0]["value"]=json!("1"),
                "wrong-token"=>c["value_other"][0]["currency"]=json!(1),
                "unfinalized"=>c["dst_transaction"]["status_name"]=json!("Proposed"),
                "wrong-link"=>c["dst_transaction"]["in_msg"]=json!(root_id),
                "wrong-wallet"=>c["src"]=json!(PM_ADDRESS),
                "refund"|"failed-refund"=>{
                    c["dst_transaction"]["aborted"]=json!(case=="failed-refund");
                    let refund=payout(r.amount.parse().unwrap(),3,81);let id=refund["id"].as_str().unwrap().to_owned();
                    c["dst_transaction"]["out_msgs"]=json!([id]);data.insert(id,refund);
                },_=>{},
            }
            if case=="missing" {data.insert(signal_id.clone(),Value::Null);}
            let result=receipt_expected_with(&root_id,OWNER,Expected::Publication{request:&r,token:3},|ids|
                std::future::ready(Ok(ids.iter().map(|id|data.get(id).unwrap().clone()).collect()))).await.unwrap();
            match case {
                "published"|"first"=>assert_eq!(result,Receipt::Publication(super::super::MarketOutcome::PublicationApproved{event_id:73,published:case=="published"})),
                "refund"|"failed-refund"=>assert_eq!(result,Receipt::Publication(super::super::MarketOutcome::PublicationRefunded{event_id:73,amount:r.amount.clone()})),
                _=>assert_eq!(result,Receipt::Pending,"{case}"),
            }
        }
    }

    const REVENUE:&str="0:2222222222222222222222222222222222222222222222222222222222222222";
    fn seller_request(action:super::super::ListingAction,fee:&str)->super::super::ListingRequest {
        super::super::ListingRequest{event_id:73,bet_id:321,action,price:if action==super::super::ListingAction::Cancel {"0"}else{"9007199254740993"}.into(),fee:fee.into(),fee_recipient:if fee=="0" {""}else{REVENUE}.into()}
    }
    fn seller_signal(r:&super::super::ListingRequest)->Value {
        let mut tokens=vec![Token::new("betId",TokenValue::Uint(Uint::new(r.bet_id as u128,64))),Token::new("eventId",TokenValue::Uint(Uint::new(r.event_id as u128,64))),Token::new("seller",TokenValue::Address(OWNER.parse().unwrap()))];
        let name=if r.action==super::super::ListingAction::Cancel {"ListingCancelled"} else {tokens.push(Token::new("price",TokenValue::Uint(Uint::new(r.price.parse().unwrap(),128))));"ListingCreated"};
        let mut e=event(name,&tokens);e["id"]=json!("e".repeat(64));e
    }
    fn seller_fee(amount:u128)->Value {let mut m=payout(amount,3,81);m["dst"]=json!(REVENUE);m["dst_transaction"]["account_addr"]=json!(REVENUE);m}
    #[test]
    fn seller_create_requires_exact_signal_and_delivered_listing_fee() {
        use super::super::{ListingAction as A,MarketOutcome as O};
        for fee in ["0","9007199254740993"] {
            let r=seller_request(A::Create,fee);let mut events=vec![seller_signal(&r)];if fee!="0" {events.push(seller_fee(fee.parse().unwrap()));}
            assert_eq!(listing_result(&events,OWNER,&r,3,true),Receipt::Listing(O::ListingChanged{event_id:73,bet_id:321,action:A::Create,price:r.price.clone()}));
            assert_eq!(listing_result(&events,OWNER,&r,3,false),Receipt::Pending);
        }
        let r=seller_request(A::Create,"42");
        for case in ["missing","partial","wrong-token","wrong-recipient","failed","not-delivered","wrong-link"] {
            let mut m=seller_fee(42);match case {
                "partial"=>m["value_other"][0]["value"]=json!("41"),"wrong-token"=>m["value_other"][0]["currency"]=json!(1),
                "wrong-recipient"=>m["dst"]=json!(OWNER),"failed"=>m["dst_transaction"]["aborted"]=json!(true),
                "not-delivered"=>m["dst_transaction"]=Value::Null,"wrong-link"=>m["dst_transaction"]["in_msg"]=json!("f".repeat(64)),_=>{},
            }
            let mut events=vec![seller_signal(&r)];if case!="missing" {events.push(m);}
            assert_eq!(listing_result(&events,OWNER,&r,3,true),Receipt::Pending,"{case}");
        }
    }
    #[test]
    fn seller_create_refund_zero_fee_noop_and_conflicting_signals_stay_distinct() {
        use super::super::{ListingAction as A,MarketOutcome as O};
        let r=seller_request(A::Create,"42");
        for success in [false,true] {assert_eq!(listing_result(&[payout(42,3,81)],OWNER,&r,3,success),Receipt::Listing(O::ListingRefunded{event_id:73,bet_id:321,amount:"42".into()}));}
        let events=vec![payout(42,3,81),timeout_cancelled(73,1),payout(99,3,82)];
        assert!(matches!(listing_result(&events,OWNER,&r,3,true),Receipt::Listing(O::ListingRefunded{..})));
        let zero=seller_request(A::Create,"0");assert_eq!(listing_result(&[],OWNER,&zero,3,true),Receipt::Listing(O::ListingUnchanged{event_id:73,bet_id:321}));
        for bad in [vec![payout(41,3,81)],vec![payout(42,3,81),payout(42,3,82)],vec![seller_signal(&r),payout(42,3,81)],vec![payout(42,3,81),timeout_cancelled(74,1)]] {
            assert_eq!(listing_result(&bad,OWNER,&r,3,true),Receipt::Pending);
        }
        for field in ["bet", "event", "price"] {
            let mut bad=zero.clone();match field {"bet"=>bad.bet_id+=1,"event"=>bad.event_id+=1,_=>bad.price="1".into()}
            assert_eq!(listing_result(&[seller_signal(&bad)],OWNER,&zero,3,true),Receipt::Pending);
        }
    }
    #[test]
    fn seller_edit_has_no_signal_cancel_requires_signal_neither_may_attach_tokens() {
        use super::super::{ListingAction as A,MarketOutcome as O};
        let edit=seller_request(A::Edit,"0");let cancel=seller_request(A::Cancel,"0");
        assert_eq!(listing_result(&[],OWNER,&edit,3,true),Receipt::Listing(O::ListingChanged{event_id:73,bet_id:321,action:A::Edit,price:edit.price.clone()}));
        assert_eq!(listing_result(&[],OWNER,&edit,3,false),Receipt::Pending);
        assert_eq!(listing_result(&[],OWNER,&cancel,3,true),Receipt::Pending);
        assert_eq!(listing_result(&[seller_signal(&cancel)],OWNER,&cancel,3,true),Receipt::Listing(O::ListingChanged{event_id:73,bet_id:321,action:A::Cancel,price:"0".into()}));
        for r in [&edit,&cancel] {assert_eq!(listing_result(&[payout(1,3,81)],OWNER,r,3,true),Receipt::Pending);}
        assert_eq!(listing_result(&[seller_signal(&cancel)],OWNER,&edit,3,true),Receipt::Pending);
        assert_eq!(listing_result(&[seller_signal(&cancel),seller_signal(&cancel)],OWNER,&cancel,3,true),Receipt::Pending);
    }
    #[tokio::test]
    async fn seller_edit_receipt_requires_own_finalized_no_token_call_and_zero_fee_failure_rejects() {
        use super::super::{ListingAction as A,MarketOutcome as O};
        let r=seller_request(A::Edit,"0");let root_id="a".repeat(64);let call_id="b".repeat(64);
        let root=json!({"id":root_id,"dst":OWNER,"msg_type":1,"dst_transaction":{"in_msg":root_id,"account_addr":OWNER,
            "status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call=json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,"value_other":[],"dst_transaction":{
            "in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[]}});
        let base=[(root_id.clone(),root),(call_id.clone(),call)].into_iter().collect::<std::collections::HashMap<_,_>>();
        for case in ["edit","failed","tokens","unfinalized","wrong-link","missing-outgoing","wrong-wallet"] {
            let mut data=base.clone();let c=data.get_mut(&call_id).unwrap();match case {
                "failed"=>c["dst_transaction"]["aborted"]=json!(true),"tokens"=>c["value_other"]=json!([{"currency":3,"value":"1"}]),
                "unfinalized"=>c["dst_transaction"]["status_name"]=json!("Proposed"),"wrong-link"=>c["dst_transaction"]["in_msg"]=json!(root_id),
                "missing-outgoing"=>c["dst_transaction"]["out_msgs"]=Value::Null,"wrong-wallet"=>c["src"]=json!(PM_ADDRESS),_=>{},
            }
            let result=receipt_expected_with(&root_id,OWNER,Expected::Listing{request:&r,token:3},|ids|
                std::future::ready(Ok(ids.iter().map(|id|data.get(id).unwrap().clone()).collect()))).await.unwrap();
            match case {"edit"=>assert_eq!(result,Receipt::Listing(O::ListingChanged{event_id:73,bet_id:321,action:A::Edit,price:r.price.clone()})),"failed"=>assert!(matches!(result,Receipt::Rejected(_))),_=>assert_eq!(result,Receipt::Pending,"{case}")}
        }
    }

    #[test]
    fn dispute_timeout_proves_mode_two_and_all_current_deposit_and_stake_transfers() {
        let r=super::super::TimeoutRequest{event_id:73,refund_mode:2};
        for token in 1..=3 {
            let good=vec![timeout_cancelled(73,2),progress(73,2,5,2,20),payout(7,token,1),payout(13,token,2),payout(99,token,3)];
            // Deposit returns are additional to the queue's paid sum and are checked individually.
            assert_eq!(timeout_result(&good,OWNER,&r,token),Receipt::Timeout(73,2));
            for case in ["wrong-mode","wrong-event","missing-progress","zero-progress","currency","aborted","unfinalized","duplicate","unknown"] {
                let mut bad=good.clone();match case {
                    "wrong-mode"=>bad[0]=timeout_cancelled(73,1),"wrong-event"=>bad[0]=timeout_cancelled(74,2),
                    "missing-progress"=>{bad.remove(1);},"zero-progress"=>bad[1]=progress(73,0,5,0,0),
                    "currency"=>bad[2]["value_other"][0]["currency"]=json!(if token==1{2}else{1}),
                    "aborted"=>bad[4]["dst_transaction"]["aborted"]=json!(true),
                    "unfinalized"=>bad[4]["dst_transaction"]["status_name"]=json!("Proposed"),
                    "duplicate"=>bad.push(bad[0].clone()),_=>bad[0]["body"]=json!("broken"),
                };assert_eq!(timeout_result(&bad,OWNER,&r,token),Receipt::Pending,"{case} token {token}");
            }
        }
    }
    #[test]
    fn another_call_can_supersede_dispute_refund_without_confirming_our_cancellation() {
        let r=super::super::TimeoutRequest{event_id:73,refund_mode:2};
        for signals in [vec![],vec![progress(73,2,5,1,7),payout(7,3,1)],vec![resolved(73,2,true),progress(73,2,5,1,7),payout(7,3,1)]] {
            assert_eq!(timeout_result(&signals,OWNER,&r,3),Receipt::TimeoutUnchanged(73));
        }
        assert_eq!(timeout_result(&[payout(7,3,1)],OWNER,&r,3),Receipt::Pending);
        assert_eq!(timeout_result(&[resolved(74,1,true)],OWNER,&r,3),Receipt::Pending);
        assert_eq!(timeout_result(&[timeout_cancelled(73,2)],OWNER,&r,3),Receipt::Pending);
    }
    #[tokio::test]
    async fn dispute_refund_recovery_requires_our_wallet_pm_execution_and_complete_message_chain() {
        let r=super::super::TimeoutRequest{event_id:73,refund_mode:2};
        let root_id="a".repeat(64);let call_id="b".repeat(64);let event_id=format!("{:064x}",254);let progress_id=format!("{:064x}",255);let pay_id=format!("{:064x}",1);
        let root=json!({"id":root_id,"dst":OWNER,"msg_type":1,"dst_transaction":{"in_msg":root_id,"account_addr":OWNER,
            "status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[call_id]}});
        let call=json!({"id":call_id,"src":OWNER,"dst":PM_ADDRESS,"msg_type":0,"value_other":[],"dst_transaction":{
            "in_msg":call_id,"account_addr":PM_ADDRESS,"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[event_id,progress_id,pay_id]}});
        let base=[(root_id.clone(),root),(call_id.clone(),call),(event_id.clone(),timeout_cancelled(73,2)),
            (progress_id.clone(),progress(73,1,2,1,7)),(pay_id.clone(),payout(7,3,1))]
            .into_iter().collect::<std::collections::HashMap<_,_>>();
        for case in ["ok","missing","aborted","wrong-wallet","incoming-tokens","silent","concurrent","unfinished"] {
            let mut data=base.clone();let c=data.get_mut(&call_id).unwrap();match case {
                "aborted"=>c["dst_transaction"]["aborted"]=json!(true),"wrong-wallet"=>c["src"]=json!(PM_ADDRESS),
                "incoming-tokens"=>c["value_other"]=json!([{"currency":3,"value":"1"}]),
                "silent"=>c["dst_transaction"]["out_msgs"]=json!([]),
                "concurrent"=>c["dst_transaction"]["out_msgs"]=json!([progress_id,pay_id]),
                "unfinished"=>c["dst_transaction"]["status_name"]=json!("Proposed"),_=>{},
            }
            if case=="missing" {data.insert(event_id.clone(),Value::Null);}
            let result=receipt_expected_with(&root_id,OWNER,Expected::Timeout{request:&r,token:3},|ids|
                std::future::ready(Ok(ids.iter().map(|id|data.get(id).unwrap().clone()).collect()))).await.unwrap();
            match case {
                "ok"=>assert_eq!(result,Receipt::Timeout(73,2)),"aborted"=>assert!(matches!(result,Receipt::Rejected(_))),
                "silent"|"concurrent"=>assert_eq!(result,Receipt::TimeoutUnchanged(73)),_=>assert_eq!(result,Receipt::Pending,"{case}"),
            }
        }
    }

    fn payment_trace(kind:u8, amount:u128, recipient:&str, event_id:u64, token:u32)->Value {
        let abi=Contract::load(PM_ABI_JSON.as_bytes()).unwrap();
        let tvm_abi::ParamType::Array(item)=&abi.event("MarketPaymentsV1").unwrap().inputs[2].kind else {panic!()};
        let fields=vec![Token::new("kind",TokenValue::Uint(Uint::new(kind.into(),8))),
            Token::new("refundMode",TokenValue::Uint(Uint::new(if kind==2 {1}else{0},8))),
            Token::new("betId",TokenValue::Uint(Uint::new(if kind<=3 {321}else{0},64))),
            Token::new("recipient",TokenValue::Address(recipient.parse().unwrap())),
            Token::new("amount",TokenValue::Uint(Uint::new(amount,128)))];
        let mut value=event("MarketPaymentsV1",&[
            Token::new("eventId",TokenValue::Uint(Uint::new(event_id.into(),64))),
            Token::new("tokenId",TokenValue::Uint(Uint::new(token.into(),32))),
            Token::new("payments",TokenValue::Array(*item.clone(),vec![TokenValue::Tuple(fields)]))]);
        value["id"]=json!(format!("{:064x}",201));value
    }
    #[test]
    fn new_traces_do_not_block_settlement_finalization_cancellation_or_listing_receipts() {
        use super::super::{ListingAction as A,MarketOutcome as O};
        let s=settlement_request();let f=super::super::FinalizationRequest{event_id:73,winner:1};
        let transfer=payout(7,3,1);let trace=payment_trace(1,7,OWNER,73,3);
        assert!(matches!(settlement_result(&[progress(73,40,250,1,7),transfer.clone(),trace.clone()],OWNER,&s,3),
            Receipt::Settlement(O::SettlementAdvanced{..})));
        assert!(matches!(finalization_result(&[resolved(73,1,true),transfer.clone(),trace],OWNER,&f,3),
            Receipt::Finalization(O::EventFinalized{..})));
        assert!(matches!(result_transition(&[cancelled(73),transfer,payment_trace(2,7,OWNER,73,3)],OWNER,73,None,&[1],3),
            Receipt::Resolution(O::ResolutionCancelled{..})));
        let l=seller_request(A::Create,"42");
        assert!(matches!(listing_result(&[seller_signal(&l),seller_fee(42),payment_trace(13,42,REVENUE,73,3)],OWNER,&l,3,true),
            Receipt::Listing(O::ListingChanged{..})));
    }
    #[test]
    fn traces_never_replace_delivery_or_hide_duplicate_and_contradictory_receipt_messages() {
        let r=super::super::FinalizationRequest{event_id:73,winner:1};
        let good=vec![resolved(73,1,true),payout(7,3,1),payment_trace(1,7,OWNER,73,3)];
        for case in ["amount","event","token","failed-delivery","missing-payment","duplicate-trace","foreign-source","malformed","trace-only"] {
            let mut bad=good.clone();
            match case {
                "amount"=>bad[2]=payment_trace(1,8,OWNER,73,3),
                "event"=>bad[2]=payment_trace(1,7,OWNER,74,3),
                "token"=>bad[2]=payment_trace(1,7,OWNER,73,2),
                "failed-delivery"=>bad[1]["dst_transaction"]["aborted"]=json!(true),
                "missing-payment"=>{bad.remove(1);},
                "duplicate-trace"=>bad.push(bad[2].clone()),
                "foreign-source"=>bad[2]["src"]=json!(OWNER),
                "malformed"=>bad[2]["body"]=json!("bad"),
                _=>{bad.remove(0);bad.remove(0);},
            }
            assert_eq!(finalization_result(&bad,OWNER,&r,3),Receipt::Pending,"{case}");
        }
    }
    #[test]
    fn auxiliary_traces_allow_an_unlabelled_input_refund_without_confirming_undelivered_money() {
        use super::super::{ListingAction as A,MarketOutcome as O};
        let r=seller_request(A::Create,"42");
        let events=vec![payout(42,3,81),timeout_cancelled(73,1),payout(99,3,82),payment_trace(5,99,OWNER,73,3)];
        assert!(matches!(listing_result(&events,OWNER,&r,3,true),Receipt::Listing(O::ListingRefunded{..})));
        for index in [0,2] {
            let mut bad=events.clone();bad[index]["dst_transaction"]["aborted"]=json!(true);
            assert_eq!(listing_result(&bad,OWNER,&r,3,true),Receipt::Pending);
        }
    }
}

#[path = "market_exchange_receipt.rs"]
mod exchange_receipt;
pub(super) use exchange_receipt::{wait as wait_for_exchange_admin,check as recheck_exchange_admin};
