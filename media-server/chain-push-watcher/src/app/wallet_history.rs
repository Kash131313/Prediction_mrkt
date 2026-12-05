//! A bounded page of message-specific, finalized wallet payments. No sends.
use super::*;
use tvm_block::{CurrencyCollection, Transaction, TransactionDescr};
const PAGE_SIZE: usize = 20;
const READ: &str = "WALLET_HISTORY_READ";

#[derive(Debug, Clone, serde::Serialize)]
pub struct HistoryPage {
    pub address: String,
    pub transactions: Vec<TxRecord>,
    pub before: Option<String>,
    pub has_more: bool,
    pub unconfirmed: usize,
    pub preview: bool,
}
fn cursor(value: &str) -> bool {
    !value.is_empty() && value.len() <= 512 && !value.chars().any(char::is_control)
}
fn query(address: &str, before: Option<&str>) -> Result<String, String> {
    let address = wallet_overview::canonical(address)?;
    if before.is_some_and(|v| !cursor(v)) {
        return Err(READ.into());
    }
    // Serialize the opaque cursor as a string; never interpolate query syntax.
    let arg = before
        .map(|v| format!(", before:{}", serde_json::to_string(v).unwrap()))
        .unwrap_or_default();
    Ok(format!(
        r#"{{ blockchain {{ account(account_id:"{}", dapp_id:"{DAPP_ID}") {{
        messages(last:{PAGE_SIZE}, archive:true{arg}) {{
            edges {{ node {{ id boc created_at src dst msg_type value value_other {{ currency value }}
                src_transaction {{ id boc account_addr in_msg out_msgs status_name aborted compute {{ success }} }}
                dst_transaction {{ id boc account_addr in_msg out_msgs status_name aborted compute {{ success }} }}
            }} }} pageInfo {{ hasPreviousPage startCursor }}
        }}
    }} }} }}"#,
        &address[2..]
    ))
}
fn cell(value: &Value) -> Result<tvm_types::Cell, String> {
    let id = value["id"].as_str().ok_or(READ)?;
    let id = id
        .strip_prefix("message/")
        .or_else(|| id.strip_prefix("transaction/"))
        .unwrap_or(id);
    if !wallet_transfer::hash(id) {
        return Err(READ.into());
    }
    let bytes = b64_decode(value["boc"].as_str().ok_or(READ)?).map_err(|_| READ)?;
    let c = read_single_root_boc(&bytes).map_err(|_| READ)?;
    if hex::encode(c.repr_hash().as_slice()) != id {
        return Err(READ.into());
    }
    Ok(c)
}
fn finalized(value: &Value, address: &str) -> Result<Option<Transaction>, String> {
    if value.is_null() {
        return Ok(None);
    }
    let status = value["status_name"].as_str().ok_or(READ)?;
    if status != "Finalized" {
        return Ok(None);
    }
    let tx = Transaction::construct_from_cell(cell(value)?).map_err(|_| READ)?;
    if tx.account_id().to_hex_string() != address.strip_prefix("0:").ok_or(READ)? {
        return Err(READ.into());
    }
    Ok(Some(tx))
}
fn credited(
    tx: &Transaction,
    message: &tvm_types::Cell,
) -> Result<Option<CurrencyCollection>, String> {
    if tx
        .in_msg_cell()
        .is_none_or(|c| c.repr_hash() != message.repr_hash())
    {
        return Err(READ.into());
    }
    let TransactionDescr::Ordinary(d) = tx.read_description().map_err(|_| READ)? else {
        return Ok(None);
    };
    // Execution can run out of gas after credit. A bounce must not be called retained credit.
    if d.bounce.is_some() {
        return Ok(None);
    }
    Ok(d.credit_ph.map(|c| c.credit))
}
fn display(amount: u128, incoming: bool, decimals: u32) -> String {
    if amount == 0 {
        return String::new();
    }
    let base = 10u128.pow(decimals);
    let tail = format!("{:0width$}", amount % base, width = decimals as usize);
    let tail = tail.trim_end_matches('0');
    format!(
        "{}{}{}",
        if incoming { "+" } else { "-" },
        amount / base,
        if tail.is_empty() {
            String::new()
        } else {
            format!(".{tail}")
        }
    )
}
fn record(address: &str, node: &Value) -> Result<Option<TxRecord>, String> {
    let root = cell(node)?;
    let message = Message::construct_from_cell(root.clone()).map_err(|_| READ)?;
    if !message.is_internal() {
        return Ok(None); // service calls are not transfers
    }
    let header = message.int_header().ok_or(READ)?;
    let Some(src) = message.src_ref().map(ToString::to_string) else {
        return Ok(None);
    };
    let dst = message.dst_ref().map(ToString::to_string).ok_or(READ)?;
    if src != address && dst != address {
        return Err(READ.into());
    }
    // A transfer to self has only one incoming message, never a duplicate expense.
    let incoming = dst == address;
    let (value, delivery) = if incoming {
        let Some(tx) = finalized(&node["dst_transaction"], address)? else {
            return Ok(None);
        };
        let Some(credit) = credited(&tx, &root)? else {
            return Ok(None);
        };
        (credit, "credited")
    } else {
        let Some(tx) = finalized(&node["src_transaction"], address)? else {
            return Ok(None);
        };
        let mut found = 0;
        tx.out_msgs
            .iterate_slices(|mut slice| {
                let c = slice.checked_drain_reference()?;
                if c.repr_hash() == root.repr_hash() {
                    found += 1;
                }
                Ok(true)
            })
            .map_err(|_| READ)?;
        if found != 1 {
            return Err(READ.into());
        }
        // An outgoing message proves emission; recipient delivery is a separate fact.
        let value = message.value().ok_or(READ)?.clone();
        let received = match finalized(&node["dst_transaction"], &dst)? {
            Some(tx) => credited(&tx, &root)?.is_some_and(|c| c == value),
            None => false,
        };
        (value, if received { "credited" } else { "sent" })
    };
    let tokens = ecc_balances_nano(&value).map_err(|_| READ)?;
    let grams = value.grams.as_u128();
    if grams == 0 && tokens.values().all(|v| *v == 0) {
        return Ok(None);
    }
    let counterparty = if incoming { &src } else { &dst };
    if is_system_message_account(counterparty) {
        return Ok(None);
    }
    let raw = node[if incoming { "src" } else { "dst" }]
        .as_str()
        .unwrap_or(counterparty);
    if message_legacy_address(raw).as_deref() != Some(counterparty) {
        return Err(READ.into());
    }
    // Preserve a known foreign DAPP; don't invent one if the index only supplies legacy.
    let counterparty_display = if raw.contains("::") {
        message_display_address(raw).ok_or(READ)?
    } else {
        counterparty.to_string()
    };
    let platform_party = !raw.contains("::")
        || raw
            .split_once("::")
            .is_some_and(|(dapp, _)| dapp == DAPP_ID);
    let comment = if header.bounced {
        "Возврат перевода"
    } else if src == dst {
        "Перевод себе"
    } else if incoming && src == PM_ADDRESS && platform_party {
        "Перевод от контракта #4ALL"
    } else if !incoming && dst == PM_ADDRESS && platform_party {
        "Операция в маркете #4ALL"
    } else if incoming {
        "Перевод от другого кошелька"
    } else {
        "Перевод другому кошельку"
    };
    let nano = |id| {
        if tokens[&id] == 0 {
            String::new()
        } else {
            tokens[&id].to_string()
        }
    };
    Ok(Some(TxRecord {
        id: hex::encode(root.repr_hash().as_slice()),
        timestamp: header.created_at.as_u32() as u64,
        is_incoming: incoming,
        vmshell: display(grams, incoming, 9),
        nackl: display(tokens[&1], incoming, 9),
        shell: display(tokens[&2], incoming, 9),
        usdc: display(tokens[&3], incoming, 6),
        nackl_nano: nano(1),
        shell_nano: nano(2),
        usdc_nano: nano(3),
        vmshell_nano: grams.to_string(),
        history_verified: true,
        delivery_status: delivery.into(),
        network_fee_vmshell: String::new(),
        counterparty: counterparty_display,
        comment: comment.into(),
        market_context: None,
    }))
}
fn page(address: &str, before: Option<&str>, response: &Value) -> Result<HistoryPage, String> {
    if response
        .get("errors")
        .is_some_and(|v| v.as_array().is_none_or(|a| !a.is_empty()))
    {
        return Err(READ.into());
    }
    let messages = response
        .pointer("/data/blockchain/account/messages")
        .ok_or(READ)?;
    let edges = messages["edges"].as_array().ok_or(READ)?;
    if edges.len() > PAGE_SIZE {
        return Err(READ.into());
    }
    let more = messages["pageInfo"]["hasPreviousPage"]
        .as_bool()
        .ok_or(READ)?;
    let next = messages["pageInfo"]["startCursor"].as_str();
    if more && (edges.is_empty() || next.is_none_or(|c| !cursor(c) || Some(c) == before)) {
        return Err(READ.into());
    }
    let mut transactions = vec![];
    let mut seen = std::collections::HashSet::new();
    let mut unconfirmed = 0;
    for edge in edges {
        let node = &edge["node"];
        let root = cell(node)?;
        let id = root.repr_hash();
        if !seen.insert(id) {
            return Err(READ.into());
        }
        match record(address, node)? {
            Some(r) => transactions.push(r),
            None => unconfirmed += 1,
        }
    }
    transactions.sort_by(|a, b| b.timestamp.cmp(&a.timestamp).then_with(|| b.id.cmp(&a.id)));
    Ok(HistoryPage {
        address: address.into(),
        transactions,
        before: if more { next.map(str::to_owned) } else { None },
        has_more: more,
        unconfirmed,
        preview: false,
    })
}
async fn read_with<F, Fut>(
    address: &str,
    before: Option<&str>,
    mut fetch: F,
) -> Result<(HistoryPage, Value), String>
where
    F: FnMut(String, String) -> Fut,
    Fut: std::future::Future<Output = Result<Value, String>>,
{
    let address = wallet_overview::canonical(address)?;
    let request = query(&address, before)?;
    for endpoint in [MAINNET_URL, MAINNET_FALLBACK_URL] {
        if let Ok(response) = fetch(endpoint.into(), request.clone()).await {
            if let Ok(p) = page(&address, before, &response) {
                return Ok((p, response));
            }
        }
    }
    Err(READ.into())
}
async fn get_inner(
    address: &str,
    before: Option<&str>,
    resolve_market: bool,
) -> Result<HistoryPage, String> {
    let (mut result, response) = read_with(address, before, |endpoint, q| async move {
        graphql_query(&endpoint, &q).await
    })
    .await?;
    let mut proofs = HashMap::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(12);
    // Enrichment never changes the verified amounts or page continuation.
    for r in &mut result.transactions {
        if resolve_market && r.is_incoming && r.comment == "Перевод от контракта #4ALL"
        {
            if let Some(node) = response
                .pointer("/data/blockchain/account/messages/edges")
                .and_then(Value::as_array)
                .and_then(|e| {
                    e.iter().map(|e| &e["node"]).find(|n| {
                        n["id"]
                            .as_str()
                            .is_some_and(|id| id.trim_start_matches("message/") == r.id)
                    })
                })
            {
                r.market_context = tokio::time::timeout_at(
                    deadline,
                    crate::market::payment_history::context(node, address, &mut proofs),
                )
                .await
                .ok()
                .flatten();
            }
        }
    }
    Ok(result)
}

pub async fn get(address: &str, before: Option<&str>) -> Result<HistoryPage, String> {
    tokio::time::timeout(Duration::from_secs(25), get_inner(address, before, true))
        .await
        .map_err(|_| READ.to_string())?
}

/// Verify the exact incoming transaction from the finalized global stream.
/// The BOC binds recipient, incoming message and actual credit; index amounts are not proof.
pub fn verified_incoming_transaction(address: &str, node: &Value) -> Result<Option<TxRecord>, String> {
    let address = wallet_overview::canonical(address)?;
    let tx = finalized(node, &address)?.ok_or("WATCHER_TRANSACTION_NOT_FINAL")?;
    let Some(message_cell) = tx.in_msg_cell() else { return Ok(None); };
    let message = Message::construct_from_cell(message_cell.clone()).map_err(|_| READ)?;
    if !message.is_internal() { return Ok(None); }
    if message.dst_ref().map(ToString::to_string).as_deref() != Some(&address) { return Err(READ.into()); }
    let mut indexed=match node.get("in_message") {
        Some(value) if value.is_object()=>value.clone(),
        // Account pagination can omit the message relation. The authenticated
        // transaction BOC already embeds its exact incoming message, so rebuild
        // only missing metadata from that cell, never from indexed amounts.
        None|Some(Value::Null)=>serde_json::json!({
            "id":hex::encode(message_cell.repr_hash().as_slice()),
            "boc":b64_encode(&write_boc(&message_cell).map_err(|_|READ)?),
            "src":message.src_ref().map(ToString::to_string).unwrap_or_default(),
            "dst":message.dst_ref().map(ToString::to_string).ok_or(READ)?,
        }),
        _=>return Err(READ.into()),
    };
    indexed["dst_transaction"] = node.clone();
    record(&address, &indexed)
}

async fn recent_with<F, Fut>(
    address: &str,
    target: u32,
    mut fetch: F,
) -> Result<Vec<TxRecord>, String>
where
    F: FnMut(String, Option<String>) -> Fut,
    Fut: std::future::Future<Output = Result<HistoryPage, String>>,
{
    let address = wallet_overview::canonical(address)?;
    if !(1..=100).contains(&target) {
        return Err(READ.into());
    }
    let mut before = None;
    let mut seen = std::collections::HashSet::new();
    let mut records = std::collections::HashMap::new();
    // The legacy notification API is a recent window, not full history: 500 raw messages.
    for _ in 0..25 {
        let p = fetch(address.clone(), before.clone()).await?;
        for r in p.transactions {
            records.insert(r.id.clone(), r);
        }
        if records.len() >= target as usize || !p.has_more {
            break;
        }
        let next = p.before.ok_or(READ)?;
        if !seen.insert(next.clone()) {
            return Err(READ.into());
        }
        before = Some(next);
    }
    let mut records = records.into_values().collect::<Vec<_>>();
    records.sort_by(|a, b| b.timestamp.cmp(&a.timestamp).then_with(|| b.id.cmp(&a.id)));
    records.truncate(target as usize);
    Ok(records)
}
pub async fn recent(
    address: &str,
    target: u32,
    resolve_market: bool,
) -> Result<Vec<TxRecord>, String> {
    tokio::time::timeout(
        Duration::from_secs(25),
        recent_with(address, target, |a, b| async move {
            get_inner(&a, b.as_deref(), resolve_market).await
        }),
    )
    .await
    .map_err(|_| READ.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tvm_block::{
        AccountStatus, ComputeSkipReason, InternalMessageHeader, TrComputePhase, TrComputePhaseVm,
        TrCreditPhase, TransactionDescrOrdinary,
    };
    const A: &str = "0:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd";
    const B: &str = "0:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const C: &str = "0:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
    fn packed(c: &tvm_types::Cell) -> Value {
        json!({"id":hex::encode(c.repr_hash().as_slice()),"boc":b64_encode(&write_boc(c).unwrap())})
    }
    fn payment(src: &str, dst: &str, n: u128, token: u32) -> Message {
        let mut value = CurrencyCollection::with_grams(1);
        value.set_other(token, n).unwrap();
        let mut h = InternalMessageHeader::with_addresses(
            src.parse().unwrap(),
            dst.parse().unwrap(),
            value,
        );
        h.created_at = 123.into();
        Message::with_int_header(h)
    }
    fn tx(
        m: &Message,
        address: &str,
        outputs: &[Message],
        credit: Option<CurrencyCollection>,
        skip: bool,
    ) -> Value {
        let mut t = Transaction::with_address_and_status(
            SliceData::from_string(&address[2..]).unwrap(),
            AccountStatus::AccStateActive,
        );
        t.write_in_msg(Some(m)).unwrap();
        let mut vm = TrComputePhaseVm::default();
        vm.success = true;
        t.write_description(&TransactionDescr::Ordinary(TransactionDescrOrdinary {
            credit_ph: credit.map(|c| TrCreditPhase::with_params(None, c)),
            compute_ph: if skip {
                TrComputePhase::skipped(ComputeSkipReason::NoGas)
            } else {
                TrComputePhase::Vm(vm)
            },
            ..Default::default()
        }))
        .unwrap();
        for output in outputs {
            t.add_out_message(output).unwrap();
        }
        let mut v = packed(&t.serialize().unwrap());
        v["status_name"] = json!("Finalized");
        v
    }
    fn incoming(n: u128, token: u32) -> Value {
        let m = payment(B, A, n, token);
        let mut v = packed(&m.serialize().unwrap());
        v["dst_transaction"] = tx(&m, A, &[], m.value().cloned(), true);
        v
    }
    fn response(nodes: Vec<Value>, more: bool, next: Option<&str>) -> Value {
        json!({"data":{"blockchain":{"account":{"messages":{"edges":nodes.into_iter().map(|node|json!({"node":node})).collect::<Vec<_>>(),"pageInfo":{"hasPreviousPage":more,"startCursor":next}}}}}})
    }
    #[test]
    fn real_georgy_scoped_watcher_credit() {
        let node:Value=serde_json::from_str(include_str!("../../../../tests/fixtures/georgy-watcher-credit.json")).unwrap();
        let owner="0:0124de720c3e299f54698e2fbdc0d80465ab7958272dd36f3846e81499753b1c";
        let tx=finalized(&node,owner).expect("real finalized transaction BOC").unwrap();
        let msg_cell=tx.in_msg_cell().expect("incoming message");
        let message=Message::construct_from_cell(msg_cell.clone()).expect("embedded message");
        assert!(message.is_internal());
        assert_eq!(message.dst_ref().map(ToString::to_string).as_deref(),Some(owner));
        assert!(cell(&node["in_message"]).is_ok(),"indexed message BOC/hash mismatch");
        assert_eq!(cell(&node["in_message"]).unwrap().repr_hash(),msg_cell.repr_hash());
        assert!(credited(&tx,&msg_cell).is_ok(),"credit phase");
        let result=verified_incoming_transaction(owner,&node).expect("verified credit").unwrap();
        assert_eq!(result.nackl_nano,"1000000000");
        let mut paginated=node.clone();paginated["in_message"]=Value::Null;
        let restored=verified_incoming_transaction(owner,&paginated).expect("missing index relation must use embedded proof").unwrap();
        assert_eq!(restored.id,result.id);assert_eq!(restored.nackl_nano,result.nackl_nano);
        let mut bad=paginated;bad["boc"]=serde_json::json!("broken");assert!(verified_incoming_transaction(owner,&bad).is_err());
    }
    #[test]
    fn global_stream_credit_uses_the_exact_transaction_and_preserves_unknown_finality() {
        let incoming = incoming(12345, 2);
        let mut node = incoming["dst_transaction"].clone();
        node["in_message"] = incoming.clone();
        let credit = verified_incoming_transaction(A, &node).unwrap().unwrap();
        assert_eq!(credit.shell_nano, "12345"); assert_eq!(credit.id,incoming["id"].as_str().unwrap());
        assert!(verified_incoming_transaction(C,&node).is_err());
        let mut bad=node.clone();bad["status_name"]=json!("Preliminary");assert!(verified_incoming_transaction(A,&bad).is_err());
        let mut bad=node.clone();bad["in_message"]["id"]=json!("e".repeat(64));assert!(verified_incoming_transaction(A,&bad).is_err());
        let mut bad=node;bad["in_message"]["boc"]=json!("broken");assert!(verified_incoming_transaction(A,&bad).is_err());
    }
    #[test]
    fn exact_message_amounts_include_minimum_large_max_and_native_currency() {
        for token in [1, 2, 3] {
            for n in [1, 9_007_199_254_740_993, u128::MAX] {
                let mut v = incoming(n, token);
                v["value_other"] = json!([{"currency":token,"value":"0xFFFF"}]);
                v["dst_transaction"]["balance_delta_other"] =
                    json!([{"currency":token,"value":"0xFFFF"}]);
                let r = record(A, &v).unwrap().unwrap();
                assert_eq!(r.vmshell_nano, "1");
                assert_eq!(r.vmshell, "+0.000000001");
                assert_eq!(
                    [r.nackl_nano, r.shell_nano, r.usdc_nano][(token - 1) as usize],
                    n.to_string()
                );
                assert_eq!(r.timestamp, 123);
                assert_eq!(r.delivery_status, "credited");
            }
        }
        assert_eq!(display(1, true, 6), "+0.000001");
        assert_eq!(
            display(u128::MAX, false, 9),
            "-340282366920938463463374607431.768211455"
        );
    }
    #[test]
    fn batch_outputs_use_individual_values_and_do_not_repeat_whole_transaction_delta() {
        let one = payment(A, B, 1, 1);
        let two = payment(A, C, 7, 1);
        let input = payment(B, A, 8, 1);
        let source = tx(&input, A, &[one.clone(), two.clone()], None, false);
        for (m, n) in [(one, 1), (two, 7)] {
            let mut v = packed(&m.serialize().unwrap());
            v["src_transaction"] = source.clone();
            v["src_transaction"]["balance_delta_other"] = json!([{"currency":1,"value":"-0x8"}]);
            let r = record(A, &v).unwrap().unwrap();
            assert_eq!(r.nackl_nano, n.to_string());
            assert_eq!(r.delivery_status, "sent");
            assert!(!r.is_incoming);
            assert_eq!(r.network_fee_vmshell, "");
        }
    }
    #[test]
    fn hashes_membership_account_and_incoming_message_are_checked() {
        let v = incoming(1, 1);
        for changed in 0..5 {
            let mut bad = v.clone();
            match changed {
                0 => bad["id"] = json!("f".repeat(64)),
                1 => bad["boc"] = json!("bad"),
                2 => bad["dst_transaction"]["id"] = json!("f".repeat(64)),
                3 => {
                    let m = payment(B, C, 1, 1);
                    bad["dst_transaction"] = tx(&m, C, &[], m.value().cloned(), false);
                }
                _ => {
                    let m = payment(B, A, 2, 1);
                    bad["dst_transaction"] = tx(&m, A, &[], m.value().cloned(), false);
                }
            }
            assert!(record(A, &bad).is_err(), "case {changed}");
        }
        let m = payment(A, B, 1, 1);
        let mut bad = packed(&m.serialize().unwrap());
        bad["src_transaction"] = tx(&m, A, &[], None, false);
        assert!(record(A, &bad).is_err());
    }
    #[test]
    fn missing_or_unfinalized_credit_never_becomes_a_confirmed_incoming_payment() {
        let mut v = incoming(1, 1);
        v["dst_transaction"] = Value::Null;
        assert!(record(A, &v).unwrap().is_none());
        v = incoming(1, 1);
        v["dst_transaction"]["status_name"] = json!("Proposed");
        let p = page(A, None, &response(vec![v], false, None)).unwrap();
        assert!(p.transactions.is_empty());
        assert_eq!(p.unconfirmed, 1);
        let m = payment(B, A, 1, 1);
        let mut v = packed(&m.serialize().unwrap());
        v["dst_transaction"] = tx(&m, A, &[], None, false);
        assert!(record(A, &v).unwrap().is_none());
    }
    #[test]
    fn complete_page_is_required_and_cursor_cannot_repeat_or_inject_a_query() {
        for bad in [
            json!({}),
            json!({"data":{"blockchain":{"account":null}}}),
            response(vec![], true, Some("next")),
            response(vec![incoming(1, 1)], true, None),
            response(vec![incoming(1, 1)], true, Some("same")),
            response(vec![incoming(1, 1), incoming(1, 1)], false, None),
        ] {
            assert!(page(A, Some("same"), &bad).is_err());
        }
        let mut v = response(vec![incoming(1, 1)], false, None);
        v["errors"] = json!([{"message":"partial"}]);
        assert!(page(A, None, &v).is_err());
        let malicious = "a\"}){mutation}";
        let q = query(A, Some(malicious)).unwrap();
        assert!(q.contains(&format!(
            "before:{}",
            serde_json::to_string(malicious).unwrap()
        )));
        assert!(query(A, Some("\n")).is_err());
        assert!(query(&format!("{}::{}", "f".repeat(64), &A[2..]), None).is_err());
        assert!(
            !page(A, None, &response(vec![], false, None))
                .unwrap()
                .has_more
        );
    }
    #[tokio::test]
    async fn older_pages_continue_past_previous_total_limit_and_failures_preserve_cursor() {
        let mut before = None;
        for index in 0..30 {
            let next = format!("page-{index}");
            let p = page(
                A,
                before.as_deref(),
                &response(vec![incoming(index + 1, 1)], true, Some(&next)),
            )
            .unwrap();
            assert_eq!(p.transactions.len(), 1);
            assert!(p.has_more);
            before = p.before;
        }
        let mut calls = 0;
        let (p, _) = read_with(A, before.as_deref(), |_, _| {
            calls += 1;
            std::future::ready(Ok(if calls == 1 {
                json!({})
            } else {
                response(vec![incoming(31, 1)], false, None)
            }))
        })
        .await
        .unwrap();
        assert_eq!(calls, 2);
        assert!(!p.has_more);
        assert!(
            read_with(A, Some("page-29"), |_, _| async { Err("offline".into()) })
                .await
                .is_err()
        );
    }
    #[test]
    fn outgoing_credit_is_separate_and_self_payment_is_not_duplicated() {
        let m = payment(A, B, 1, 1);
        let mut v = packed(&m.serialize().unwrap());
        v["src_transaction"] = tx(&m, A, &[m.clone()], None, false);
        v["dst_transaction"] = tx(&m, B, &[], m.value().cloned(), true);
        assert_eq!(record(A, &v).unwrap().unwrap().delivery_status, "credited");
        let m = payment(A, A, 1, 1);
        let mut v = packed(&m.serialize().unwrap());
        v["dst_transaction"] = tx(&m, A, &[], m.value().cloned(), false);
        let r = record(A, &v).unwrap().unwrap();
        assert!(r.is_incoming);
        assert_eq!(r.comment, "Перевод себе");
    }
    #[test]
    fn external_service_calls_are_skipped_without_relying_on_index_type_filters() {
        let mut m = Message::with_ext_in_header(ExternalInboundMessageHeader::new(
            MsgAddressExt::AddrNone,
            A.parse().unwrap(),
        ));
        m.set_body(SliceData::default());
        let v = packed(&m.serialize().unwrap());
        let p = page(A, None, &response(vec![v], true, Some("older"))).unwrap();
        assert!(p.transactions.is_empty());
        assert!(p.has_more);
        assert_eq!(p.unconfirmed, 1);
        assert!(!query(A, None).unwrap().contains("msg_type:["));
    }
    #[tokio::test]
    async fn recent_notifications_use_exact_pages_and_fail_on_a_later_error_without_partial_success(
    ) {
        let mut calls = 0;
        let rows = recent_with(A, 2, |a, b| {
            calls += 1;
            assert_eq!(a, A);
            if calls > 1 {
                assert_eq!(b.as_deref(), Some("older"));
            }
            std::future::ready(page(
                A,
                b.as_deref(),
                &response(
                    vec![incoming(calls, 1)],
                    calls == 1,
                    if calls == 1 { Some("older") } else { None },
                ),
            ))
        })
        .await
        .unwrap();
        assert_eq!(rows.len(), 2);
        let mut calls = 0;
        assert!(recent_with(A, 2, |_, _| {
            calls += 1;
            std::future::ready(if calls == 1 {
                page(
                    A,
                    None,
                    &response(vec![incoming(1, 1)], true, Some("older")),
                )
            } else {
                Err("offline".into())
            })
        })
        .await
        .is_err());
    }
    #[test]
    fn counterparty_dapp_is_preserved_and_foreign_or_system_metadata_is_not_a_user_address() {
        let mut v = incoming(1, 1);
        v["src"] = json!(format!("{}::{}", "f".repeat(64), &B[2..]));
        assert_eq!(
            record(A, &v).unwrap().unwrap().counterparty,
            v["src"].as_str().unwrap()
        );
        let m = payment(PM_ADDRESS, A, 1, 1);
        let mut foreign = packed(&m.serialize().unwrap());
        foreign["src"] = json!(format!("{}::{}", "f".repeat(64), &PM_ADDRESS[2..]));
        foreign["dst_transaction"] = tx(&m, A, &[], m.value().cloned(), false);
        assert_eq!(
            record(A, &foreign).unwrap().unwrap().comment,
            "Перевод от другого кошелька"
        );
        v["src"] = json!(C);
        assert!(record(A, &v).is_err());
        let m = payment(
            "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            A,
            1,
            1,
        );
        let mut v = packed(&m.serialize().unwrap());
        v["dst_transaction"] = tx(&m, A, &[], m.value().cloned(), false);
        assert!(record(A, &v).unwrap().is_none());
    }

    #[test]
    fn archived_contract_history_verifies_raw_credit_and_preserves_exact_units(){
        let indexed=incoming(9_007_199_254_740_993,3);let proof=indexed["dst_transaction"].clone();
        let foreign=format!("{}::{}","f".repeat(64),&A[2..]);
        let rows=archived_records(&foreign,&[proof.clone()]).unwrap();assert_eq!(rows.len(),1);assert_eq!(rows[0].usdc_nano,"9007199254740993");assert!(rows[0].is_incoming);
        let mut changed=proof;changed["id"]=json!("e".repeat(64));assert!(archived_records(&foreign,&[changed]).is_err());
    }
}

/// Rebuild message-specific rows from permanent raw transaction proofs. The
/// ordinary verifier is reused; no JSON amount is trusted and no RPC is needed.
pub(crate) fn archived_records(account:&str,proofs:&[Value])->Result<Vec<TxRecord>,String>{
 let account=wallet_transfer::recipient_address(account)?;let address=to_legacy_address(&account);
 let mut rows=std::collections::BTreeMap::<String,TxRecord>::new();
 for proof in proofs{
  let tx_node=serde_json::json!({"id":proof["id"],"boc":proof["boc"],"status_name":"Finalized"});
  let tx=finalized(&tx_node,&address)?.ok_or(READ)?;
  let mut messages=Vec::new();if let Some(cell)=tx.in_msg_cell(){messages.push((cell,true));}
  tx.out_msgs.iterate_slices(|mut s|{messages.push((s.checked_drain_reference()?,false));Ok(true)}).map_err(|_|READ)?;
  for (root,incoming) in messages{
   let message=Message::construct_from_cell(root.clone()).map_err(|_|READ)?;if !message.is_internal(){continue;}
   let dst=message.dst_ref().map(ToString::to_string).ok_or(READ)?;
   if !incoming&&dst==address{continue;}
   let node=serde_json::json!({"id":hex::encode(root.repr_hash().as_slice()),"boc":b64_encode(&tvm_types::write_boc(&root).map_err(|_|READ)?),"dst_transaction":if incoming{tx_node.clone()}else{Value::Null},"src_transaction":if incoming{Value::Null}else{tx_node.clone()}});
   if let Some(row)=record(&address,&node)?{rows.insert(row.id.clone(),row);}
   if rows.len()>10000{return Err(READ.into());}
  }
 }
 let mut rows:Vec<_>=rows.into_values().collect();rows.sort_by(|a,b|b.timestamp.cmp(&a.timestamp).then_with(||b.id.cmp(&a.id)));Ok(rows)
}
