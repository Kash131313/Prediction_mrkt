//! Historical association comes from one finalized PM transaction, never from
//! today's owner, claimed flags, pool sizes or a coincidentally equal amount.
use super::creation_receipt::{self, same_address};
use crate::blockchain::{self, PM_ADDRESS};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PaymentContext {
    pub proof_version: u8,
    pub message_id: String,
    pub source_transaction_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_call_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_trace_id: Option<String>,
    pub event_id: u64,
    pub event_title: String,
    pub reason: String,
    pub payment_kind: String,
    pub bet_token: u32,
    pub amount_nano: String,
}

fn hash(raw: &str) -> Option<String> {
    let raw = raw
        .strip_prefix("message/")
        .or_else(|| raw.strip_prefix("transaction/"))
        .unwrap_or(raw);
    (raw.len() == 64 && raw.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| raw.to_ascii_lowercase())
}
fn finalized(tx: &Value, account: &str) -> bool {
    tx["status_name"] == "Finalized"
        && tx["aborted"] == false
        && tx["compute"]["success"] == true
        && tx["account_addr"]
            .as_str()
            .is_some_and(|a| same_address(a, account))
}
fn positive_token(values: &Value) -> Option<(u32, u128)> {
    let mut seen = HashSet::new();
    let mut result = None;
    for item in values.as_array()? {
        // GraphQL declares currency as Float, so the official response is 1.0.
        // Currency IDs are integral u32; fractional/non-finite values are invalid.
        let raw_currency = item["currency"].as_f64()?;
        if !raw_currency.is_finite() || raw_currency.fract() != 0.0
            || !(0.0..=u32::MAX as f64).contains(&raw_currency) { return None; }
        let currency = raw_currency as u32;
        if !seen.insert(currency) {
            return None;
        }
        let raw = item["value"].as_str()?;
        let amount = if let Some(hex) = raw.strip_prefix("0x").or_else(|| raw.strip_prefix("0X")) {
            u128::from_str_radix(hex, 16).ok()?
        } else {
            raw.parse::<u128>().ok()?
        };
        if amount == 0 {
            continue;
        }
        if !(1..=3).contains(&currency) || result.is_some() {
            return None;
        }
        result = Some((currency, amount));
    }
    result
}
fn outgoing(tx: &Value) -> Option<Vec<String>> {
    let list = tx["out_msgs"].as_array()?;
    if list.is_empty() || list.len() > 512 {
        return None;
    }
    let ids = list
        .iter()
        .map(|id| hash(id.as_str()?))
        .collect::<Option<Vec<_>>>()?;
    (ids.iter().collect::<HashSet<_>>().len() == ids.len()).then_some(ids)
}

fn event_id(message: &Value) -> Option<u64> {
    // Only ABI signals with an explicit event identifier can associate money.
    for (name, field) in [
        ("EventCreated", "id"),
        ("InvitationAccepted", "id"),
        ("InvitationRejected", "id"),
        ("PrivateBetPublished", "id"),
        ("BetPlaced", "eventId"),
        ("ListingCreated", "eventId"),
        ("ListingCancelled", "eventId"),
        ("ListingBought", "eventId"),
        ("ResultProposed", "eventId"),
        ("ResultAnnounced", "eventId"),
        ("EventResolved", "eventId"),
        ("EventCancelled", "eventId"),
        ("DisputeOpened", "eventId"),
        ("AdminResolved", "eventId"),
        ("AdminDecisionRecorded", "eventId"),
        ("PublicationDepositsResolved", "eventId"),
        ("WinningsClaimed", "eventId"),
        ("AutoSettlementProgress", "eventId"),
        ("MarketPaymentsV1", "eventId"),
    ] {
        if let Some(tokens) = creation_receipt::event_tokens(message, name) {
            return super::tok_u64(&tokens, field)
                .ok()
                .filter(|id| *id > 0 && *id <= 9_007_199_254_740_991);
        }
    }
    None
}

fn proof(payment: &Value, wallet: &str, messages: &[Value]) -> Option<PaymentContext> {
    let canonical = blockchain::to_legacy_address(wallet);
    if !same_address(wallet, &canonical)
        || payment["msg_type"].as_u64() != Some(0)
        || !same_address(payment["src"].as_str()?, PM_ADDRESS)
        || !same_address(payment["dst"].as_str()?, &canonical)
    {
        return None;
    }
    let id = hash(payment["id"].as_str()?)?;
    let source = &payment["src_transaction"];
    let destination = &payment["dst_transaction"];
    let source_id = hash(source["id"].as_str()?)?;
    if !finalized(source, PM_ADDRESS)
        || !finalized(destination, &canonical)
        || hash(destination["in_msg"].as_str()?)? != id
        || hash(source["in_msg"].as_str()?).is_none()
    {
        return None;
    }
    let (token, amount) = positive_token(&payment["value_other"])?;
    if positive_token(&destination["balance_delta_other"])? != (token, amount) {
        return None;
    }
    let ids = outgoing(source)?;
    if !ids.contains(&id) || messages.len() != ids.len() {
        return None;
    }
    let mut events = HashSet::new();
    for (expected, message) in ids.iter().zip(messages) {
        if hash(message["id"].as_str()?)? != *expected
            || !same_address(message["src"].as_str()?, PM_ADDRESS)
        {
            return None;
        }
        if expected == &id
            && (message["msg_type"].as_u64() != Some(0)
                || !same_address(message["dst"].as_str()?, &canonical)
                || positive_token(&message["value_other"])? != (token, amount))
        {
            return None;
        }
        if matches!(message["msg_type"].as_u64(), Some(2 | 4)) {
            // Unknown, malformed or non-event signals never become a guessed link.
            events.insert(event_id(message)?);
        }
    }
    if events.len() != 1 {
        return None;
    }
    let event_id = *events.iter().next()?;
    Some(PaymentContext {
        proof_version: 1,
        message_id: id,
        source_transaction_id: source_id,
        source_call_id: None,
        source_trace_id: None,
        event_id,
        event_title: format!("Событие #{event_id}"),
        // The same call may also pay fees, deposits and change. Association
        // with an event is proved; the individual economic reason is not.
        reason: "Поступление по событию.".into(),
        payment_kind: "contract_payment".into(),
        bet_token: token,
        amount_nano: amount.to_string(),
    })
}

#[derive(Clone)]
pub(crate) struct HistoryMessages {
    outgoing: Vec<Value>,
    call: Option<Value>,
}

fn canonical(raw: &str) -> Option<String> {
    let address = blockchain::to_legacy_address(raw);
    (address.len() == 66
        && address[2..].bytes().all(|b| b.is_ascii_hexdigit())
        && same_address(raw, &address))
    .then(|| address.to_ascii_lowercase())
}

fn call_tokens(payment: &Value, call: &Value) -> Option<(String, Vec<tvm_abi::Token>, String)> {
    let source = &payment["src_transaction"];
    let expected = hash(source["in_msg"].as_str()?)?;
    if hash(call["id"].as_str()?)? != expected
        || call["msg_type"].as_u64() != Some(0)
        || !same_address(call["dst"].as_str()?, PM_ADDRESS)
        || !finalized(&call["dst_transaction"], PM_ADDRESS)
        || hash(call["dst_transaction"]["id"].as_str()?)? != hash(source["id"].as_str()?)?
        || hash(call["dst_transaction"]["in_msg"].as_str()?)? != expected
        || outgoing(&call["dst_transaction"])? != outgoing(source)?
    {
        return None;
    }
    let actor = canonical(call["src"].as_str()?)?;
    let bytes = blockchain::b64_decode(call["body"].as_str()?).ok()?;
    let body =
        tvm_types::SliceData::load_cell(tvm_types::read_single_root_boc(&bytes).ok()?).ok()?;
    let abi = tvm_abi::Contract::load(blockchain::PM_ABI_JSON.as_bytes()).ok()?;
    let decoded = abi.decode_input(body, true, false).ok()?;
    Some((decoded.function_name, decoded.tokens, actor))
}

fn transfers(messages: &[Value], token: u32) -> Option<Vec<(String, u128)>> {
    let mut values = Vec::new();
    for message in messages {
        match message["msg_type"].as_u64()? {
            2 | 4 => continue,
            0 => {}
            _ => return None,
        }
        if message["value_other"].as_array()?.is_empty() {
            continue;
        }
        let (currency, amount) = positive_token(&message["value_other"])?;
        if currency != token {
            return None;
        }
        values.push((canonical(message["dst"].as_str()?)?, amount));
    }
    Some(values)
}

fn reason(kind: &str) -> &'static str {
    match kind {
        "secondary_sale" => "Выручка от продажи ставки.",
        "purchase_change" => "Возврат лишней оплаты покупки ставки.",
        "sale_platform_fee" => "Комиссия площадке от продажи ставки.",
        "position_payout" => "Выплата по ставке.",
        "position_refund" => "Возврат по ставке.",
        "position_win" => "Выигрыш по ставке.",
        "public_pool_refund" => "Возврат ставки из публичного пула.",
        "creator_fee" => "Комиссия создателю события.",
        "creator_deposit" => "Возврат залога создателя события.",
        "publication_deposit" => "Возврат залога публикации.",
        "platform_fee" => "Комиссия площадке по событию.",
        "confiscated_deposit" => "Конфискованный залог площадке.",
        "creation_fee" => "Комиссия площадке за создание события.",
        "listing_fee" => "Комиссия площадке за выставление ставки.",
        _ => "Поступление по событию.",
    }
}

fn economic_kind(
    context: &PaymentContext,
    payment: &Value,
    wallet: &str,
    messages: &[Value],
    call: &Value,
) -> Option<&'static str> {
    let (name, tokens, actor) = call_tokens(payment, call)?;
    let wallet = canonical(wallet)?;
    let payments = transfers(messages, context.bet_token)?;
    let own = payments
        .iter()
        .filter(|(to, _)| *to == wallet)
        .map(|(_, amount)| *amount)
        .collect::<Vec<_>>();
    let signals = messages
        .iter()
        .filter(|message| message["msg_type"].as_u64() == Some(2))
        .collect::<Vec<_>>();

    if name == "buyBet" {
        if signals.len() != 1 {
            return None;
        }
        let bought = creation_receipt::event_tokens(signals[0], "ListingBought")?;
        if super::tok_u64(&bought, "eventId").ok()? != context.event_id
            || super::tok_u64(&tokens, "eventId").ok()? != context.event_id
            || super::tok_u64(&bought, "betId").ok()? != super::tok_u64(&tokens, "betId").ok()?
        {
            return None;
        }
        let seller = canonical(&super::tok_address(&bought, "seller").ok()?)?;
        let buyer = canonical(&super::tok_address(&bought, "buyer").ok()?)?;
        let price = super::tok_u128(&bought, "price").ok()?;
        let (token, sent) = positive_token(&call["value_other"])?;
        if seller == buyer
            || buyer != actor
            || price == 0
            || token != context.bet_token
            || sent < price
        {
            return None;
        }
        let sum = payments
            .iter()
            .try_fold(0u128, |sum, (_, amount)| sum.checked_add(*amount))?;
        if sum != sent {
            return None;
        }
        let change = sent.checked_sub(price)?;
        let buyer_payments = payments
            .iter()
            .filter(|(to, _)| *to == buyer)
            .map(|(_, amount)| *amount)
            .collect::<Vec<_>>();
        if (change == 0 && !buyer_payments.is_empty())
            || (change > 0 && buyer_payments != vec![change])
        {
            return None;
        }
        if wallet == buyer && change > 0 && own == vec![change] {
            return Some("purchase_change");
        }
        let seller_payments = payments
            .iter()
            .filter(|(to, _)| *to == seller)
            .map(|(_, amount)| *amount)
            .collect::<Vec<_>>();
        let others = payments
            .iter()
            .filter(|(to, _)| *to != seller && *to != buyer)
            .collect::<Vec<_>>();
        // Without a distinct fee recipient a 0% sale and a 100% fee paid to
        // the seller are indistinguishable. Current config cannot resolve it.
        if seller_payments.len() != 1 || others.len() != 1 {
            return None;
        }
        let net = seller_payments[0];
        if net == 0 || net >= price || others[0].1 != price.checked_sub(net)? {
            return None;
        }
        if wallet == seller && own == vec![net] {
            return Some("secondary_sale");
        }
        if wallet == others[0].0 && own == vec![others[0].1] {
            return Some("sale_platform_fee");
        }
        return None;
    }

    if !call["value_other"].as_array()?.is_empty() {
        return None;
    }
    if name == "continueAutoSettlement" {
        // Only a bare continuation produces exclusively position payments.
        // A finalizing call can also return deposits or pay creator fees.
        if super::tok_u64(&tokens, "eventId").ok()? == context.event_id
            && signals.len() == 1
            && creation_receipt::event_tokens(signals[0], "AutoSettlementProgress").is_some()
            && !own.is_empty()
        {
            return Some("position_payout");
        }
        return None;
    }
    if actor != wallet || !["claimWinnings", "claimPosition"].contains(&name.as_str()) {
        return None;
    }
    if name == "claimWinnings" && super::tok_u64(&tokens, "eventId").ok()? != context.event_id {
        return None;
    }
    if name == "claimPosition" && super::tok_u64(&tokens, "betId").ok()? == 0 {
        return None;
    }
    let mut amounts = Vec::new();
    let mut cancelled = false;
    let mut resolved = false;
    for signal in signals {
        if let Some(values) = creation_receipt::event_tokens(signal, "WinningsClaimed") {
            if canonical(&super::tok_address(&values, "claimant").ok()?)? != wallet {
                return None;
            }
            let amount = super::tok_u128(&values, "amount").ok()?;
            if amount == 0 {
                return None;
            }
            amounts.push(amount);
        }
        if let Some(values) = creation_receipt::event_tokens(signal, "EventCancelled") {
            if cancelled || ![1, 2, 3, 4, 6].contains(&super::tok_u8(&values, "refundMode").ok()?) {
                return None;
            }
            cancelled = true;
        }
        if creation_receipt::event_tokens(signal, "EventResolved").is_some() {
            resolved = true;
        }
    }
    if amounts.is_empty()
        || (name == "claimPosition" && amounts.len() != 1)
        || (cancelled && resolved)
    {
        return None;
    }
    amounts.sort_unstable();
    let mut actual = own;
    actual.sort_unstable();
    if amounts != actual {
        return None;
    }
    Some(if cancelled {
        "position_refund"
    } else {
        "position_payout"
    })
}

// Check the complete multiset, including duplicate amounts. Neither outgoing
// order nor current owner/configuration is evidence of an individual reason.
fn checked_traces(
    event_id: u64,
    token: u32,
    messages: &[Value],
    complete: bool,
) -> Option<Vec<(String, u128, &'static str, String)>> {
    use tvm_abi::TokenValue;
    let mut traces = Vec::new();
    for message in messages {
        let Some(tokens) = creation_receipt::event_tokens(message, "MarketPaymentsV1") else {
            continue;
        };
        if super::tok_u64(&tokens, "eventId").ok()? != event_id
            || super::tok_u32(&tokens, "tokenId").ok()? != token
        {
            return None;
        }
        let TokenValue::Array(_, items) = &tokens.iter().find(|t| t.name == "payments")?.value
        else {
            return None;
        };
        if items.is_empty() || items.len() > 512 {
            return None;
        }
        for item in items {
            let TokenValue::Tuple(fields) = item else {
                return None;
            };
            let code = super::tok_u8(fields, "kind").ok()?;
            let mode = super::tok_u8(fields, "refundMode").ok()?;
            let bet = super::tok_u64(fields, "betId").ok()?;
            if (code == 2 && !(1..=6).contains(&mode))
                || (code != 2 && mode != 0)
                || ((1..=3).contains(&code) != (bet > 0))
            {
                return None;
            }
            let kind = match code {
                1 => "position_win",
                2 => "position_refund",
                3 => "public_pool_refund",
                4 => "creator_fee",
                5 => "creator_deposit",
                6 => "publication_deposit",
                7 => "secondary_sale",
                8 => "sale_platform_fee",
                9 => "purchase_change",
                10 => "platform_fee",
                11 => "confiscated_deposit",
                12 => "creation_fee",
                13 => "listing_fee",
                _ => return None,
            };
            let address = canonical(&super::tok_address(fields, "recipient").ok()?)?;
            let amount = super::tok_u128(fields, "amount").ok()?;
            if amount == 0 {
                return None;
            }
            traces.push((address, amount, kind, hash(message["id"].as_str()?)?));
            if traces.len() > 512 {
                return None;
            }
        }
    }
    let mut actual = transfers(messages, token)?;
    let mut declared = traces
        .iter()
        .map(|(address, amount, _, _)| (address.clone(), *amount))
        .collect::<Vec<_>>();
    actual.sort_unstable();
    declared.sort_unstable();
    if complete {
        if actual != declared {
            return None;
        }
    } else {
        // Auxiliary receipt metadata may omit a legitimate incoming-token
        // refund. Every declared transfer must still exist exactly once.
        for entry in declared {
            let index = actual.iter().position(|value| *value == entry)?;
            actual.remove(index);
        }
    }
    Some(traces)
}

pub(super) fn valid_payment_traces(event_id: u64, token: u32, messages: &[Value]) -> bool {
    checked_traces(event_id, token, messages, false).is_some()
}

fn traced_kind(
    context: &PaymentContext,
    wallet: &str,
    messages: &[Value],
) -> Option<(&'static str, String)> {
    let traces = checked_traces(context.event_id, context.bet_token, messages, true)?;
    let owner = canonical(wallet)?;
    let amount = context.amount_nano.parse::<u128>().ok()?;
    let matching = traces
        .iter()
        .filter(|(address, value, _, _)| *address == owner && *value == amount)
        .collect::<Vec<_>>();
    let first = matching.first()?;
    if matching.iter().any(|trace| trace.2 != first.2) {
        return None;
    }
    Some((first.2, first.3.clone()))
}

fn classified_proof(
    payment: &Value,
    wallet: &str,
    messages: &[Value],
    call: Option<&Value>,
) -> Option<PaymentContext> {
    let mut context = proof(payment, wallet, messages)?;
    if messages
        .iter()
        .any(|m| creation_receipt::event_tokens(m, "MarketPaymentsV1").is_some())
    {
        if let Some((kind, trace_id)) = traced_kind(&context, wallet, messages) {
            context.proof_version = 3;
            context.source_trace_id = Some(trace_id);
            context.payment_kind = kind.into();
            context.reason = reason(kind).into();
        }
        return Some(context);
    }
    if let Some(call) = call {
        if let Some(kind) = economic_kind(&context, payment, wallet, messages, call) {
            context.proof_version = 2;
            context.source_call_id = hash(call["id"].as_str()?);
            context.payment_kind = kind.into();
            context.reason = reason(kind).into();
        }
    }
    Some(context)
}

pub(crate) async fn context(
    payment: &Value,
    wallet: &str,
    cache: &mut HashMap<String, HistoryMessages>,
) -> Option<PaymentContext> {
    context_with(payment, wallet, cache, |ids| async move {
        creation_receipt::messages(&ids).await
    })
    .await
}

async fn context_with<F, Fut>(
    payment: &Value,
    wallet: &str,
    cache: &mut HashMap<String, HistoryMessages>,
    mut fetch: F,
) -> Option<PaymentContext>
where
    F: FnMut(Vec<String>) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<Value>, String>>,
{
    let source = &payment["src_transaction"];
    if !finalized(source, PM_ADDRESS) {
        return None;
    }
    let source_id = hash(source["id"].as_str()?)?;
    let ids = outgoing(source)?;
    if !cache.contains_key(&source_id) {
        let outgoing = fetch(ids).await.unwrap_or_default();
        // Keep the generic proof if enrichment times out or its data is absent.
        cache.insert(
            source_id.clone(),
            HistoryMessages {
                outgoing,
                call: None,
            },
        );
        let has_trace = cache
            .get(&source_id)?
            .outgoing
            .iter()
            .any(|m| creation_receipt::event_tokens(m, "MarketPaymentsV1").is_some());
        if let Some(id) = source["in_msg"]
            .as_str()
            .and_then(hash)
            .filter(|_| !has_trace)
        {
            if let Ok(Ok(mut values)) =
                tokio::time::timeout(std::time::Duration::from_secs(2), fetch(vec![id])).await
            {
                cache.get_mut(&source_id)?.call = values.pop();
            }
        }
    }
    let data = cache.get(&source_id)?;
    classified_proof(payment, wallet, &data.outgoing, data.call.as_ref())
}

#[cfg(test)]
mod tests {
    #[test]
    fn graphql_currency_float_is_integral_and_precise() {
        assert_eq!(super::positive_token(&serde_json::json!([{"currency":1.0,"value":"150000000"}])),Some((1,150000000)));
        for currency in [1.25,-1.0,4294967296.0] {
            assert!(super::positive_token(&serde_json::json!([{"currency":currency,"value":"1"}])).is_none());
        }
    }
    use super::*;
    use serde_json::json;
    use tvm_abi::{Contract, Token, TokenValue, Uint};
    use tvm_types::{BuilderData, IBitstring};
    const WALLET: &str = "0:1111111111111111111111111111111111111111111111111111111111111111";
    fn signal(id: u64) -> Value {
        let abi = Contract::load(blockchain::PM_ABI_JSON.as_bytes()).unwrap();
        let event = abi.event("EventCancelled").unwrap();
        let mut prefix = BuilderData::new();
        prefix.append_u32(event.get_id()).unwrap();
        let tokens = [
            Token::new("eventId", TokenValue::Uint(Uint::new(id as u128, 64))),
            Token::new("refundMode", TokenValue::Uint(Uint::new(2, 8))),
        ];
        let cell =
            TokenValue::pack_values_into_chain(&tokens, vec![prefix.into()], &event.abi_version)
                .unwrap()
                .into_cell()
                .unwrap();
        json!({"id":"b".repeat(64),"src":PM_ADDRESS,"msg_type":2,
            "body":blockchain::b64_encode(&tvm_types::write_boc(&cell).unwrap())})
    }
    fn fixture(token: u32, amount: u128, event: u64) -> (Value, Vec<Value>) {
        let id = "a".repeat(64);
        let tx = |account: &str| {
            json!({"id":"d".repeat(64),"in_msg":id,"account_addr":account,
            "status_name":"Finalized","aborted":false,"compute":{"success":true},
            "out_msgs":[id,"b".repeat(64)],"balance_delta_other":[{"currency":token,"value":amount.to_string()}]})
        };
        let payment = json!({"id":id,"src":PM_ADDRESS,"dst":WALLET,"msg_type":0,
            "value_other":[{"currency":token,"value":format!("0x{amount:x}")}],
            "src_transaction":tx(PM_ADDRESS),"dst_transaction":tx(WALLET)});
        (payment.clone(), vec![payment, signal(event)])
    }
    #[test]
    fn amounts_above_js_precision_and_u128_limit_use_actual_credit_in_all_tokens() {
        for token in 1..=3 {
            for amount in [1, 9_007_199_254_740_993, u128::MAX] {
                let (payment, messages) = fixture(token, amount, 73);
                let context = proof(&payment, WALLET, &messages).unwrap();
                assert_eq!(context.amount_nano, amount.to_string());
                assert_eq!(context.bet_token, token);
                assert_eq!(context.event_id, 73);
                assert_eq!(context.payment_kind, "contract_payment");
            }
        }
    }
    #[test]
    fn equal_amounts_follow_their_own_transaction_not_current_position_or_time() {
        for event in [73, 74] {
            let (payment, messages) = fixture(3, 10, event);
            assert_eq!(proof(&payment, WALLET, &messages).unwrap().event_id, event);
        }
    }
    #[test]
    fn missing_aborted_foreign_and_unfinalized_transactions_do_not_prove_income() {
        let (payment, messages) = fixture(3, 10, 73);
        for side in ["src_transaction", "dst_transaction"] {
            for field in [
                "missing", "status", "failed", "compute", "account", "in_msg",
            ] {
                let mut bad = payment.clone();
                match field {
                    "missing" => bad[side] = Value::Null,
                    "status" => bad[side]["status_name"] = json!("Proposed"),
                    "failed" => bad[side]["aborted"] = json!(true),
                    "compute" => bad[side]["compute"]["success"] = json!(false),
                    "account" => {
                        bad[side]["account_addr"] = json!("0:".to_string() + &"f".repeat(64))
                    }
                    _ => bad[side]["in_msg"] = json!("invalid"),
                }
                assert!(proof(&bad, WALLET, &messages).is_none(), "{side}/{field}");
            }
        }
    }
    #[test]
    fn invalid_currency_negative_delta_zero_overflow_and_mismatched_credit_are_rejected() {
        let (payment, messages) = fixture(3, 10, 73);
        for value in [
            "-10",
            "0x-0a",
            "0",
            "11",
            "340282366920938463463374607431768211456",
        ] {
            let mut bad = payment.clone();
            bad["dst_transaction"]["balance_delta_other"][0]["value"] = json!(value);
            assert!(proof(&bad, WALLET, &messages).is_none());
        }
        for currency in [0, 4] {
            let mut bad = payment.clone();
            bad["value_other"][0]["currency"] = json!(currency);
            assert!(proof(&bad, WALLET, &messages).is_none());
        }
        let mut bad = payment.clone();
        bad["value_other"]
            .as_array_mut()
            .unwrap()
            .push(json!({"currency":3,"value":"0"}));
        assert!(proof(&bad, WALLET, &messages).is_none());
    }
    #[test]
    fn foreign_wallet_dapp_and_payment_sources_are_rejected() {
        let (payment, messages) = fixture(3, 10, 73);
        let foreign = format!(
            "{}::{}",
            "f".repeat(64),
            blockchain::extract_account_id(WALLET)
        );
        assert!(proof(&payment, &foreign, &messages).is_none());
        for field in ["src", "dst"] {
            let mut bad = payment.clone();
            bad[field] = json!(foreign);
            assert!(proof(&bad, WALLET, &messages).is_none());
        }
        let sdk = format!(
            "{}::{}",
            blockchain::DAPP_ID,
            blockchain::extract_account_id(WALLET)
        );
        assert!(proof(&payment, &sdk, &messages).is_some());
    }
    #[test]
    fn all_outgoing_hashes_and_single_event_are_required() {
        let (payment, messages) = fixture(3, 10, 73);
        let mut missing = messages.clone();
        missing.pop();
        assert!(proof(&payment, WALLET, &missing).is_none());
        for field in ["id", "body", "src"] {
            let mut bad = messages.clone();
            bad[1][field] = json!("invalid");
            assert!(proof(&payment, WALLET, &bad).is_none());
        }
        let mut duplicate = payment.clone();
        duplicate["src_transaction"]["out_msgs"] = json!(["a".repeat(64), "a".repeat(64)]);
        assert!(proof(&duplicate, WALLET, &messages).is_none());
        let mut other = signal(74);
        other["id"] = json!("c".repeat(64));
        let mut mixed = payment.clone();
        mixed["src_transaction"]["out_msgs"]
            .as_array_mut()
            .unwrap()
            .push(other["id"].clone());
        let mut values = messages.clone();
        values.push(other);
        assert!(proof(&mixed, WALLET, &values).is_none());
    }
    #[test]
    fn batch_payments_keep_distinct_message_ids_and_actual_credits() {
        let (mut first, mut messages) = fixture(3, 10, 73);
        let mut second = first.clone();
        second["id"] = json!("c".repeat(64));
        second["dst_transaction"]["in_msg"] = second["id"].clone();
        second["value_other"][0]["value"] = json!("20");
        second["dst_transaction"]["balance_delta_other"][0]["value"] = json!("20");
        first["src_transaction"]["out_msgs"] =
            json!(["a".repeat(64), "b".repeat(64), "c".repeat(64)]);
        second["src_transaction"] = first["src_transaction"].clone();
        messages[0] = first.clone();
        messages.push(second.clone());
        let a = proof(&first, WALLET, &messages).unwrap();
        let b = proof(&second, WALLET, &messages).unwrap();
        assert_ne!(a.message_id, b.message_id);
        assert_eq!(a.source_transaction_id, b.source_transaction_id);
        assert_eq!(a.amount_nano, "10");
        assert_eq!(b.amount_nano, "20");
    }
    #[test]
    fn a_finalized_payment_without_event_signals_remains_an_unlabelled_transfer() {
        let (mut payment, messages) = fixture(3, 10, 73);
        payment["src_transaction"]["out_msgs"] = json!(["a".repeat(64)]);
        assert!(proof(&payment, WALLET, &messages[..1]).is_none());
        let mut invalid = messages;
        invalid[1]["msg_type"] = json!(0);
        payment["src_transaction"]["out_msgs"] = json!(["a".repeat(64), "b".repeat(64)]);
        assert!(proof(&payment, WALLET, &invalid).is_none());
    }
    const BUYER: &str = "0:2222222222222222222222222222222222222222222222222222222222222222";
    const REVENUE: &str = "0:3333333333333333333333333333333333333333333333333333333333333333";
    fn uint(name: &str, amount: u128, bits: usize) -> Token {
        Token::new(name, TokenValue::Uint(Uint::new(amount, bits)))
    }
    fn encoded_signal(name: &str, tokens: Vec<Token>) -> Value {
        let abi = Contract::load(blockchain::PM_ABI_JSON.as_bytes()).unwrap();
        let event = abi.event(name).unwrap();
        let mut prefix = BuilderData::new();
        prefix.append_u32(event.get_id()).unwrap();
        let cell =
            TokenValue::pack_values_into_chain(&tokens, vec![prefix.into()], &event.abi_version)
                .unwrap()
                .into_cell()
                .unwrap();
        json!({"src":PM_ADDRESS,"msg_type":2,"body":blockchain::b64_encode(&tvm_types::write_boc(&cell).unwrap())})
    }
    fn economic_fixture(
        name: &str,
        input: Vec<Token>,
        actor: &str,
        token: u32,
        sent: u128,
        payments: Vec<(&str, u128)>,
        signals: Vec<Value>,
    ) -> (Value, Vec<Value>) {
        let abi = Contract::load(blockchain::PM_ABI_JSON.as_bytes()).unwrap();
        let cell = abi
            .function(name)
            .unwrap()
            .encode_input(&Default::default(), &input, true, None, None)
            .unwrap()
            .into_cell()
            .unwrap();
        let ids = (1..=payments.len() + signals.len())
            .map(|i| format!("{i:064x}"))
            .collect::<Vec<_>>();
        let source = json!({"id":"d".repeat(64),"in_msg":"e".repeat(64),"account_addr":PM_ADDRESS,
            "status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":ids});
        let mut messages = Vec::new();
        for (i, (to, amount)) in payments.iter().enumerate() {
            messages.push(json!({"id":ids[i],"src":PM_ADDRESS,"dst":to,"msg_type":0,
                "value_other":[{"currency":token,"value":amount.to_string()}],"src_transaction":source,
                "dst_transaction":{"id":"f".repeat(64),"in_msg":ids[i],"account_addr":to,"status_name":"Finalized",
                    "aborted":false,"compute":{"success":true},"balance_delta_other":[{"currency":token,"value":amount.to_string()}]}}));
        }
        for (i, mut signal) in signals.into_iter().enumerate() {
            signal["id"] = json!(ids[payments.len() + i]);
            messages.push(signal);
        }
        let incoming = if sent == 0 {
            json!([])
        } else {
            json!([{"currency":token,"value":sent.to_string()}])
        };
        let call = json!({"id":"e".repeat(64),"src":actor,"dst":PM_ADDRESS,"msg_type":0,"value_other":incoming,
            "body":blockchain::b64_encode(&tvm_types::write_boc(&cell).unwrap()),"dst_transaction":source});
        (call, messages)
    }
    fn sale(token: u32, price: u128, fee: u128, change: u128) -> (Value, Vec<Value>) {
        let mut payments = vec![(WALLET, price - fee)];
        if fee > 0 {
            payments.push((REVENUE, fee));
        }
        if change > 0 {
            payments.push((BUYER, change));
        }
        economic_fixture(
            "buyBet",
            vec![uint("eventId", 73, 64), uint("betId", 321, 64)],
            BUYER,
            token,
            price + change,
            payments,
            vec![encoded_signal(
                "ListingBought",
                vec![
                    uint("betId", 321, 64),
                    uint("eventId", 73, 64),
                    Token::new("seller", TokenValue::Address(WALLET.parse().unwrap())),
                    Token::new("buyer", TokenValue::Address(BUYER.parse().unwrap())),
                    uint("price", price, 128),
                ],
            )],
        )
    }
    fn winnings(amount: u128) -> Value {
        encoded_signal(
            "WinningsClaimed",
            vec![
                uint("eventId", 73, 64),
                Token::new("claimant", TokenValue::Address(WALLET.parse().unwrap())),
                uint("amount", amount, 128),
            ],
        )
    }
    fn progress() -> Value {
        encoded_signal(
            "AutoSettlementProgress",
            vec![
                uint("eventId", 73, 64),
                uint("nextBetIndex", 25, 64),
                uint("totalBetCount", 50, 64),
                uint("paidPositions", 25, 64),
                uint("totalAutoPaid", 9999, 128),
                Token::new("completed", TokenValue::Bool(false)),
            ],
        )
    }
    #[test]
    fn historical_sale_net_fee_and_change_use_actual_outputs_in_all_currencies() {
        for token in 1..=3 {
            for price in [100, 9_007_199_254_740_993, u128::MAX - 10] {
                let (call, messages) = sale(token, price, 7, 5);
                for (index, wallet, kind) in [
                    (0, WALLET, "secondary_sale"),
                    (1, REVENUE, "sale_platform_fee"),
                    (2, BUYER, "purchase_change"),
                ] {
                    let c =
                        classified_proof(&messages[index], wallet, &messages, Some(&call)).unwrap();
                    assert_eq!(c.proof_version, 2);
                    assert_eq!(c.payment_kind, kind);
                    assert_eq!(c.source_call_id, Some("e".repeat(64)));
                    assert_eq!(
                        c.amount_nano,
                        if index == 0 {
                            (price - 7).to_string()
                        } else if index == 1 {
                            "7".into()
                        } else {
                            "5".into()
                        }
                    );
                }
            }
        }
    }
    #[test]
    fn zero_fee_or_all_fee_at_seller_cannot_be_guessed_from_one_transfer() {
        let (call, messages) = sale(3, 100, 0, 0);
        assert_eq!(
            classified_proof(&messages[0], WALLET, &messages, Some(&call))
                .unwrap()
                .payment_kind,
            "contract_payment"
        );
        // Identical public messages could instead be a 100% fee at the seller's revenue address.
        let (call, messages) = sale(3, 100, 0, 5);
        assert_eq!(
            classified_proof(&messages[1], BUYER, &messages, Some(&call))
                .unwrap()
                .payment_kind,
            "purchase_change"
        );
    }
    #[test]
    fn coinciding_revenue_recipient_and_duplicate_role_payments_remain_neutral() {
        for recipient in [WALLET, BUYER] {
            let (call, mut messages) = sale(3, 100, 7, 5);
            messages[1]["dst"] = json!(recipient);
            messages[1]["dst_transaction"]["account_addr"] = json!(recipient);
            assert_eq!(
                classified_proof(&messages[0], WALLET, &messages, Some(&call))
                    .unwrap()
                    .payment_kind,
                "contract_payment"
            );
            if recipient == BUYER {
                assert_eq!(
                    classified_proof(&messages[2], BUYER, &messages, Some(&call))
                        .unwrap()
                        .payment_kind,
                    "contract_payment"
                );
            }
        }
    }
    #[test]
    fn missing_wrong_or_failed_source_calls_cannot_upgrade_a_generic_link() {
        let (call, messages) = sale(3, 100, 7, 5);
        for field in [
            "id", "body", "src", "dst", "txid", "in_msg", "out_msgs", "failed", "status",
        ] {
            let mut bad = call.clone();
            match field {
                "txid" => bad["dst_transaction"]["id"] = json!("f".repeat(64)),
                "in_msg" => bad["dst_transaction"]["in_msg"] = json!("f".repeat(64)),
                "out_msgs" => bad["dst_transaction"]["out_msgs"] = json!([]),
                "failed" => bad["dst_transaction"]["aborted"] = json!(true),
                "status" => bad["dst_transaction"]["status_name"] = json!("Proposed"),
                _ => bad[field] = json!("invalid"),
            }
            assert_eq!(
                classified_proof(&messages[0], WALLET, &messages, Some(&bad))
                    .unwrap()
                    .proof_version,
                1,
                "{field}"
            );
        }
        assert_eq!(
            classified_proof(&messages[0], WALLET, &messages, None)
                .unwrap()
                .proof_version,
            1
        );
    }
    #[test]
    fn wrong_sent_currency_conservation_actor_or_sale_id_never_labels_net_proceeds() {
        let (call, messages) = sale(3, 100, 7, 5);
        for case in ["sent", "currency", "actor", "signal", "event_arg"] {
            let mut root = call.clone();
            let mut outgoing = messages.clone();
            match case {
                "sent" => root["value_other"][0]["value"] = json!("106"),
                "currency" => root["value_other"][0]["currency"] = json!(1),
                "actor" => root["src"] = json!(WALLET),
                "event_arg" => {
                    let abi = Contract::load(blockchain::PM_ABI_JSON.as_bytes()).unwrap();
                    let cell = abi
                        .function("buyBet")
                        .unwrap()
                        .encode_input(
                            &Default::default(),
                            &[uint("eventId", 74, 64), uint("betId", 321, 64)],
                            true,
                            None,
                            None,
                        )
                        .unwrap()
                        .into_cell()
                        .unwrap();
                    root["body"] = json!(blockchain::b64_encode(
                        &tvm_types::write_boc(&cell).unwrap()
                    ));
                }
                _ => {
                    let mut signal = encoded_signal(
                        "ListingBought",
                        vec![
                            uint("betId", 322, 64),
                            uint("eventId", 73, 64),
                            Token::new("seller", TokenValue::Address(WALLET.parse().unwrap())),
                            Token::new("buyer", TokenValue::Address(BUYER.parse().unwrap())),
                            uint("price", 100, 128),
                        ],
                    );
                    signal["id"] = outgoing[3]["id"].clone();
                    outgoing[3] = signal;
                }
            }
            assert_eq!(
                classified_proof(&outgoing[0], WALLET, &outgoing, Some(&root))
                    .unwrap()
                    .proof_version,
                1,
                "{case}"
            );
        }
    }
    #[test]
    fn manual_position_payments_match_the_complete_claim_multiset_without_guessing_winnings() {
        for token in 1..=3 {
            for name in ["claimPosition", "claimWinnings"] {
                let input = if name == "claimPosition" {
                    uint("betId", 321, 64)
                } else {
                    uint("eventId", 73, 64)
                };
                let (call, messages) = economic_fixture(
                    name,
                    vec![input],
                    WALLET,
                    token,
                    0,
                    vec![(WALLET, 9_007_199_254_740_993)],
                    vec![winnings(9_007_199_254_740_993)],
                );
                let c = classified_proof(&messages[0], WALLET, &messages, Some(&call)).unwrap();
                assert_eq!(c.payment_kind, "position_payout");
                assert_eq!(c.reason, "Выплата по ставке.");
            }
        }
        let (call, messages) = economic_fixture(
            "claimWinnings",
            vec![uint("eventId", 73, 64)],
            WALLET,
            3,
            0,
            vec![(WALLET, 10), (WALLET, 10)],
            vec![winnings(10), winnings(10)],
        );
        for index in 0..2 {
            assert_eq!(
                classified_proof(&messages[index], WALLET, &messages, Some(&call))
                    .unwrap()
                    .payment_kind,
                "position_payout"
            );
        }
    }
    #[test]
    fn cancellation_in_the_same_claim_operation_proves_refund_but_old_state_does_not() {
        for mode in [1, 2, 3, 4, 6] {
            let cancelled = encoded_signal(
                "EventCancelled",
                vec![uint("eventId", 73, 64), uint("refundMode", mode, 8)],
            );
            let (call, messages) = economic_fixture(
                "claimPosition",
                vec![uint("betId", 321, 64)],
                WALLET,
                3,
                0,
                vec![(WALLET, 10)],
                vec![winnings(10), cancelled],
            );
            assert_eq!(
                classified_proof(&messages[0], WALLET, &messages, Some(&call))
                    .unwrap()
                    .payment_kind,
                "position_refund"
            );
        }
    }
    #[test]
    fn extra_deposit_or_fee_at_claimant_and_attached_tokens_keep_claim_neutral() {
        for extra in [false, true] {
            let (call, messages) = economic_fixture(
                "claimPosition",
                vec![uint("betId", 321, 64)],
                WALLET,
                3,
                if extra { 10 } else { 0 },
                vec![(WALLET, 10), (WALLET, 10)],
                vec![winnings(10)],
            );
            assert_eq!(
                classified_proof(&messages[0], WALLET, &messages, Some(&call))
                    .unwrap()
                    .proof_version,
                1
            );
        }
        let (call, messages) = economic_fixture(
            "claimPosition",
            vec![uint("betId", 321, 64)],
            WALLET,
            3,
            0,
            vec![(WALLET, 10)],
            vec![winnings(0)],
        );
        assert_eq!(
            classified_proof(&messages[0], WALLET, &messages, Some(&call))
                .unwrap()
                .proof_version,
            1
        );
    }
    #[test]
    fn bare_batch_continuation_labels_only_positions_and_not_cumulative_amounts() {
        let (call, messages) = economic_fixture(
            "continueAutoSettlement",
            vec![uint("eventId", 73, 64)],
            BUYER,
            3,
            0,
            vec![(WALLET, 10), (BUYER, 20)],
            vec![progress()],
        );
        assert_eq!(
            classified_proof(&messages[0], WALLET, &messages, Some(&call))
                .unwrap()
                .payment_kind,
            "position_payout"
        );
        let deposit = encoded_signal(
            "PublicationDepositsResolved",
            vec![
                uint("eventId", 73, 64),
                uint("fault", 0, 8),
                uint("returnedAmount", 10, 128),
                uint("confiscatedAmount", 0, 128),
            ],
        );
        let (call, messages) = economic_fixture(
            "continueAutoSettlement",
            vec![uint("eventId", 73, 64)],
            BUYER,
            3,
            0,
            vec![(WALLET, 10)],
            vec![progress(), deposit],
        );
        assert_eq!(
            classified_proof(&messages[0], WALLET, &messages, Some(&call))
                .unwrap()
                .payment_kind,
            "contract_payment"
        );
    }
    #[test]
    fn reread_payment_content_must_match_the_original_credit_not_just_its_hash() {
        let (call, mut messages) = sale(3, 100, 7, 5);
        let payment = messages[0].clone();
        messages[0]["value_other"][0]["value"] = json!("92");
        assert!(classified_proof(&payment, WALLET, &messages, Some(&call)).is_none());
    }

    #[tokio::test]
    async fn a_batch_reads_its_source_call_once_for_all_distinct_payments() {
        let (call, messages) = sale(3, 100, 7, 5);
        let mut cache = HashMap::new();
        let mut requests = Vec::new();
        for (index, wallet, kind) in [
            (0, WALLET, "secondary_sale"),
            (1, REVENUE, "sale_platform_fee"),
            (2, BUYER, "purchase_change"),
        ] {
            let result = context_with(&messages[index], wallet, &mut cache, |ids| {
                requests.push(ids.clone());
                std::future::ready(Ok(if ids == vec!["e".repeat(64)] {
                    vec![call.clone()]
                } else {
                    messages.clone()
                }))
            })
            .await
            .unwrap();
            assert_eq!(result.payment_kind, kind);
        }
        assert_eq!(requests.len(), 2);
        assert_eq!(requests[1], vec!["e".repeat(64)]);
    }
    #[tokio::test]
    async fn source_call_read_failure_preserves_the_payment_and_generic_event_link() {
        let (_, messages) = sale(3, 100, 7, 5);
        let mut cache = HashMap::new();
        let mut reads = 0;
        for _ in 0..2 {
            let result = context_with(&messages[0], WALLET, &mut cache, |ids| {
                reads += 1;
                std::future::ready(if ids == vec!["e".repeat(64)] {
                    Err("Unavailable".into())
                } else {
                    Ok(messages.clone())
                })
            })
            .await
            .unwrap();
            assert_eq!(result.payment_kind, "contract_payment");
            assert_eq!(result.amount_nano, "93");
        }
        assert_eq!(reads, 2);
    }
    fn trace_signal(token: u32, entries: Vec<(u8, u8, u64, &str, u128)>) -> Value {
        let abi = Contract::load(blockchain::PM_ABI_JSON.as_bytes()).unwrap();
        let tvm_abi::ParamType::Array(item_type) =
            &abi.event("MarketPaymentsV1").unwrap().inputs[2].kind
        else {
            panic!()
        };
        let values = entries
            .into_iter()
            .map(|(kind, mode, bet, recipient, amount)| {
                TokenValue::Tuple(vec![
                    uint("kind", kind.into(), 8),
                    uint("refundMode", mode.into(), 8),
                    uint("betId", bet.into(), 64),
                    Token::new("recipient", TokenValue::Address(recipient.parse().unwrap())),
                    uint("amount", amount, 128),
                ])
            })
            .collect();
        encoded_signal(
            "MarketPaymentsV1",
            vec![
                uint("eventId", 73, 64),
                uint("tokenId", token.into(), 32),
                Token::new("payments", TokenValue::Array(*item_type.clone(), values)),
            ],
        )
    }
    #[test]
    fn explicit_traces_prove_all_reasons_even_without_source_command_in_all_tokens() {
        for token in 1..=3 {
            for kind in 1..=13 {
                let mode = if kind == 2 { 5 } else { 0 };
                let bet = if kind <= 3 { 321 } else { 0 };
                let amount = 9_007_199_254_740_993;
                let (_, messages) = economic_fixture(
                    "claimPosition",
                    vec![uint("betId", 321, 64)],
                    WALLET,
                    token,
                    0,
                    vec![(WALLET, amount)],
                    vec![trace_signal(token, vec![(kind, mode, bet, WALLET, amount)])],
                );
                let context = classified_proof(&messages[0], WALLET, &messages, None).unwrap();
                assert_eq!(context.proof_version, 3, "{kind}/{token}");
                assert!(context.source_trace_id.is_some());
                assert!(context.source_call_id.is_none());
                assert_ne!(context.payment_kind, "contract_payment");
            }
        }
    }
    #[test]
    fn trace_multiset_must_match_all_transfers_and_never_falls_back_to_guessed_reason() {
        for entries in [
            vec![],
            vec![(4, 0, 0, WALLET, 11)],
            vec![(4, 0, 0, WALLET, 10), (4, 0, 0, WALLET, 10)],
            vec![(99, 0, 0, WALLET, 10)],
            vec![(2, 0, 321, WALLET, 10)],
            vec![(1, 0, 0, WALLET, 10)],
            vec![(4, 1, 0, WALLET, 10)],
            vec![(4, 0, 0, BUYER, 10)],
        ] {
            let (call, messages) = economic_fixture(
                "claimPosition",
                vec![uint("betId", 321, 64)],
                WALLET,
                3,
                0,
                vec![(WALLET, 10)],
                vec![
                    trace_signal(3, entries),
                    encoded_signal(
                        "WinningsClaimed",
                        vec![
                            uint("eventId", 73, 64),
                            Token::new("user", TokenValue::Address(WALLET.parse().unwrap())),
                            uint("amount", 10, 128),
                        ],
                    ),
                ],
            );
            let context = classified_proof(&messages[0], WALLET, &messages, Some(&call)).unwrap();
            assert_eq!(context.proof_version, 1);
        }
        let (_, messages) = economic_fixture(
            "claimPosition",
            vec![uint("betId", 321, 64)],
            WALLET,
            3,
            0,
            vec![(WALLET, 10)],
            vec![trace_signal(2, vec![(4, 0, 0, WALLET, 10)])],
        );
        assert_eq!(
            classified_proof(&messages[0], WALLET, &messages, None)
                .unwrap()
                .proof_version,
            1
        );
    }
    #[test]
    fn equal_amounts_with_different_reasons_remain_neutral_but_duplicates_of_one_reason_are_proven()
    {
        for kinds in [(4, 5), (4, 4)] {
            let (_, messages) = economic_fixture(
                "claimPosition",
                vec![uint("betId", 321, 64)],
                WALLET,
                3,
                0,
                vec![(WALLET, 10), (WALLET, 10)],
                vec![trace_signal(
                    3,
                    vec![(kinds.0, 0, 0, WALLET, 10), (kinds.1, 0, 0, WALLET, 10)],
                )],
            );
            for message in &messages[..2] {
                assert_eq!(
                    classified_proof(message, WALLET, &messages, None)
                        .unwrap()
                        .proof_version,
                    if kinds.0 == kinds.1 { 3 } else { 1 }
                );
            }
        }
    }
    #[test]
    fn traces_separate_creator_fee_deposit_and_win_from_the_same_finalization() {
        let (_, messages) = economic_fixture(
            "claimPosition",
            vec![uint("betId", 321, 64)],
            WALLET,
            3,
            0,
            vec![(WALLET, 10), (WALLET, 20), (WALLET, 30)],
            vec![
                trace_signal(3, vec![(4, 0, 0, WALLET, 10)]),
                trace_signal(3, vec![(5, 0, 0, WALLET, 20)]),
                trace_signal(3, vec![(1, 0, 321, WALLET, 30)]),
            ],
        );
        for (message, kind) in
            messages[..3]
                .iter()
                .zip(["creator_fee", "creator_deposit", "position_win"])
        {
            assert_eq!(
                classified_proof(message, WALLET, &messages, None)
                    .unwrap()
                    .payment_kind,
                kind
            );
        }
    }
    #[tokio::test]
    async fn trace_proof_does_not_wait_for_an_unnecessary_source_command() {
        let (_, messages) = economic_fixture(
            "claimPosition",
            vec![uint("betId", 321, 64)],
            WALLET,
            3,
            0,
            vec![(WALLET, 10)],
            vec![trace_signal(3, vec![(4, 0, 0, WALLET, 10)])],
        );
        let mut cache = HashMap::new();
        let mut reads = 0;
        let result = context_with(&messages[0], WALLET, &mut cache, |ids| {
            reads += 1;
            assert_eq!(ids.len(), 2);
            std::future::ready(Ok(messages.clone()))
        })
        .await
        .unwrap();
        assert_eq!(reads, 1);
        assert_eq!(result.proof_version, 3);
    }
    #[test]
    fn a_240_entry_signal_decodes_without_per_position_external_events() {
        let entries = (1..=240).map(|bet| (1, 0, bet, WALLET, 1)).collect();
        let (_, messages) = economic_fixture(
            "continueAutoSettlement",
            vec![uint("eventId", 73, 64)],
            BUYER,
            1,
            0,
            vec![(WALLET, 1); 240],
            vec![trace_signal(1, entries)],
        );
        let context = classified_proof(&messages[0], WALLET, &messages, None).unwrap();
        assert_eq!(context.proof_version, 3);
        assert_eq!(context.payment_kind, "position_win");
    }
}
