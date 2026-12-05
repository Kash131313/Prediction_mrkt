//! Proves the entire signed PN -> vault -> credited payment (or bounced refund).
use super::*;
use crate::market::exchange_user::{self as swap, Operation, Outcome};
use tvm_block::{TrComputePhase, Transaction, TransactionDescr};
use wallet_transfer_receipt::{cell, digest_id, messages, signed_input, tx};

fn success(t: &Transaction) -> Option<bool> {
    let TransactionDescr::Ordinary(d) = t.read_description().ok()? else {
        return None;
    };
    Some(
        !d.aborted
            && matches!(d.compute_ph,TrComputePhase::Vm(v) if v.success)
            && d.action
                .as_ref()
                .is_none_or(|a| a.success && a.valid && a.result_code == 0),
    )
}
fn outputs(t: &Transaction, address: &str) -> Option<Vec<(tvm_types::Cell, Message)>> {
    let mut result = vec![];
    let mut valid = true;
    t.out_msgs
        .iterate_slices(|mut s| {
            if result.len() >= 512 {
                valid = false;
                return Ok(false);
            }
            let c = s.checked_drain_reference()?;
            let m = Message::construct_from_cell(c.clone())?;
            if m.src_ref().map(ToString::to_string).as_deref() != Some(address) {
                valid = false;
                return Ok(false);
            }
            result.push((c, m));
            Ok(true)
        })
        .ok()?;
    valid.then_some(result)
}
fn currency_only(m: &Message, token: u32, amount: u128) -> Option<()> {
    let value = m.value()?;
    let mut expected = tvm_block::CurrencyCollection::default();
    expected.set_other(token, amount).ok()?;
    // Native VMSHELL may accompany a bounced refund; exact ECC must match.
    (value.other == expected.other).then_some(())
}
fn body_equal(m: &Message, payload: &tvm_types::Cell) -> bool {
    m.body()
        .is_some_and(|body| body.clone().into_cell().repr_hash() == payload.repr_hash())
}
async fn fetched<F, Fut>(
    id: &str,
    address: &str,
    fetch: &mut F,
) -> Result<Option<(tvm_types::Cell, Transaction)>, String>
where
    F: FnMut(Vec<String>) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<Value>, String>>,
{
    let v = fetch(vec![id.into()]).await?;
    if v.len() != 1 {
        return Ok(None);
    }
    let Some(c) = cell(&v[0]) else {
        return Ok(None);
    };
    if digest_id(&v[0]) != Some(id) {
        return Ok(None);
    }
    Ok(tx(&v[0]["dst_transaction"], &c, address).map(|t| (c, t)))
}
fn credited(t: &Transaction, m: &Message) -> bool {
    let Ok(TransactionDescr::Ordinary(d)) = t.read_description() else {
        return false;
    };
    d.bounce.is_none()
        && d.credit_ph
            .is_some_and(|c| m.value().is_some_and(|v| &c.credit == v))
}
pub(crate) async fn receipt_with<F, Fut>(
    e: &Operation,
    mut fetch: F,
) -> Result<Option<Operation>, String>
where
    F: FnMut(Vec<String>) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<Value>, String>>,
{
    if !swap::valid_entry(e) {
        return Ok(None);
    }
    let wallet = &e.quote.wallet;
    let vault = crate::exchange::exchange_vault_address();
    let Some((root, source)) = fetched(&e.message_id, wallet, &mut fetch).await? else {
        return Ok(None);
    };
    let input = swap::input(&e.quote)?;
    if signed_input(
        &root,
        wallet,
        &e.body_hash,
        &e.signer,
        e.expires_at,
        "execute",
        &input,
    )
    .is_none()
    {
        return Ok(None);
    }
    let Some(outs) = outputs(&source, wallet) else {
        return Ok(None);
    };
    let mut update = e.clone();
    let ecc = outs
        .iter()
        .filter(|(_, m)| m.value().is_some_and(|v| !v.other.is_empty()))
        .collect::<Vec<_>>();
    if ecc.is_empty() && success(&source) == Some(false) {
        update.outcome = Outcome::Rejected;
        return Ok(Some(update));
    }
    if success(&source) != Some(true) || ecc.len() != 1 {
        return Ok(None);
    }
    let (swap_cell, swap_message) = ecc[0];
    let Some(h) = swap_message.int_header() else {
        return Ok(None);
    };
    let from = crate::exchange::token_id(&e.quote.from_token)?;
    let to = crate::exchange::token_id(&e.quote.to_token)?;
    let amount = wallet_transfer::units(&e.quote.amount_in_nano)?;
    let TokenValue::Cell(payload) = &input[2].value else {
        return Ok(None);
    };
    if swap_message.dst_ref().map(ToString::to_string).as_deref() != Some(vault)
        || h.bounced
        || !h.bounce
        || h.value.grams.as_u128() != wallet_transfer::units(&e.quote.vault_value_nano)?
        || currency_only(swap_message, from, amount).is_none()
        || !body_equal(swap_message, payload)
    {
        return Ok(None);
    }
    let id = hex::encode(swap_cell.repr_hash().as_slice());
    let Some((_, execution)) = fetched(&id, vault, &mut fetch).await? else {
        return Ok(None);
    };
    let Some(result) = success(&execution) else {
        return Ok(None);
    };
    let Some(outs) = outputs(&execution, vault) else {
        return Ok(None);
    };
    let payments = outs
        .iter()
        .filter(|(_, m)| m.value().is_some_and(|v| !v.other.is_empty()))
        .collect::<Vec<_>>();
    if payments.len() != 1 {
        return Ok(None);
    }
    let (payment_cell, payment) = payments[0];
    let Some(h) = payment.int_header() else {
        return Ok(None);
    };
    if payment.dst_ref().map(ToString::to_string).as_deref() != Some(wallet) {
        return Ok(None);
    }
    let received = if result {
        if h.bounced
            || h.bounce
            || h.value.grams.as_u128() != 0
            || payment
                .body()
                .is_some_and(|b| b.remaining_bits() != 0 || b.remaining_references() != 0)
        {
            return Ok(None);
        }
        let balances = ecc_balances_nano(payment.value().unwrap())?;
        let n = balances[&to];
        if n < wallet_transfer::units(&e.quote.amount_out_nano)?
            || currency_only(payment, to, n).is_none()
        {
            return Ok(None);
        }
        n
    } else {
        // The exact failed input transaction, its bounced output and recipient
        // credit prove refund. An exit code alone never releases the lock.
        if !h.bounced || h.bounce || currency_only(payment, from, amount).is_none() {
            return Ok(None);
        }
        amount
    };
    let receipt = hex::encode(payment_cell.repr_hash().as_slice());
    let Some((_, recipient)) = fetched(&receipt, wallet, &mut fetch).await? else {
        return Ok(None);
    };
    if !credited(&recipient, payment) {
        return Ok(None);
    }
    update.outcome = if result {
        Outcome::Delivered
    } else {
        Outcome::Refunded
    };
    update.received_nano = Some(received.to_string());
    update.receipt_id = Some(receipt);
    Ok(swap::valid_entry(&update).then_some(update))
}
pub(crate) async fn check(e: &Operation) -> Option<Operation> {
    tokio::time::timeout(Duration::from_secs(30),async {
        if let Ok(Ok(Some(result)))=tokio::time::timeout(Duration::from_secs(8),receipt_with(e,messages)).await{return Some(result);}
        match operation_history::input(&e.quote.wallet,&e.message_id,e.created_at,e.expires_at).await {
            Ok(Some(root))=>receipt_with(e,|ids|operation_history::messages(ids,root.clone())).await.ok().flatten(),
            Ok(None)=>{let mut update=e.clone();update.outcome=Outcome::Rejected;swap::valid_entry(&update).then_some(update)},
            Err(_)=>None,
        }
    }).await.ok().flatten()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use swap::tests::{operation, WALLET};
    use tvm_block::{
        AccountStatus, CurrencyCollection, InternalMessageHeader, TrComputePhaseVm, TrCreditPhase,
        TransactionDescrOrdinary,
    };
    fn packed(c: &tvm_types::Cell) -> Value {
        json!({"id":hex::encode(c.repr_hash().as_slice()),"boc":b64_encode(&write_boc(c).unwrap())})
    }
    fn transaction(m: &Message, address: &str, outs: &[Message], credit: bool, ok: bool) -> Value {
        let mut t = Transaction::with_address_and_status(
            SliceData::from_string(&address[2..]).unwrap(),
            AccountStatus::AccStateActive,
        );
        t.write_in_msg(Some(m)).unwrap();
        let mut vm = TrComputePhaseVm::default();
        vm.success = ok;
        let d = TransactionDescrOrdinary {
            credit_ph: credit.then(|| TrCreditPhase::with_params(None, m.value().unwrap().clone())),
            aborted: !ok,
            compute_ph: TrComputePhase::Vm(vm),
            ..Default::default()
        };
        t.write_description(&TransactionDescr::Ordinary(d)).unwrap();
        for o in outs {
            t.add_out_message(o).unwrap();
        }
        let mut v = packed(&t.serialize().unwrap());
        v["status_name"] = json!("Finalized");
        v
    }
    fn fixture(from: &str, to: &str, refund: bool) -> (Operation, Vec<Value>, Vec<Message>) {
        let (e, p) = operation(from, to);
        let root = Message::construct_from_cell(
            read_single_root_boc(&b64_decode(p.body_boc()).unwrap()).unwrap(),
        )
        .unwrap();
        let vault = crate::exchange::exchange_vault_address();
        let input = swap::input(&e.quote).unwrap();
        let TokenValue::Cell(payload) = &input[2].value else {
            unreachable!()
        };
        let mut cc = CurrencyCollection::with_grams(e.quote.vault_value_nano.parse().unwrap());
        cc.set_other(
            crate::exchange::token_id(from).unwrap(),
            e.quote.amount_in_nano.parse().unwrap(),
        )
        .unwrap();
        let mut h = InternalMessageHeader::with_addresses(
            WALLET.parse().unwrap(),
            vault.parse().unwrap(),
            cc,
        );
        h.bounce = true;
        let mut request = Message::with_int_header(h);
        request.set_body(SliceData::load_cell(payload.clone()).unwrap());
        let mut cc = CurrencyCollection::default();
        cc.set_other(
            crate::exchange::token_id(if refund { from } else { to }).unwrap(),
            if refund {
                e.quote.amount_in_nano.parse().unwrap()
            } else {
                e.quote.amount_out_nano.parse().unwrap()
            },
        )
        .unwrap();
        let mut h = InternalMessageHeader::with_addresses(
            vault.parse().unwrap(),
            WALLET.parse().unwrap(),
            cc,
        );
        h.bounced = refund;
        h.bounce = false;
        let payment = Message::with_int_header(h);
        let all = vec![root, request, payment];
        let mut values = vec![];
        for i in 0..3 {
            let mut v = packed(&all[i].serialize().unwrap());
            v["dst_transaction"] = match i {
                0 => transaction(&all[i], WALLET, &[all[1].clone()], false, true),
                1 => transaction(&all[i], vault, &[all[2].clone()], true, !refund),
                _ => transaction(&all[i], WALLET, &[], true, true),
            };
            values.push(v);
        }
        (e, values, all)
    }
    async fn read(e: &Operation, values: &[Value]) -> Option<Operation> {
        receipt_with(e, |ids| {
            std::future::ready(Ok(ids
                .iter()
                .map(|id| {
                    values
                        .iter()
                        .find(|v| digest_id(v) == Some(id))
                        .cloned()
                        .unwrap_or(Value::Null)
                })
                .collect()))
        })
        .await
        .unwrap()
    }
    #[tokio::test]
    async fn all_six_pairs_prove_delivery_or_exact_refund_and_never_use_balance_deltas() {
        for from in ["NACKL", "SHELL", "USDC"] {
            for to in ["NACKL", "SHELL", "USDC"] {
                if from == to {
                    continue;
                }
                for refund in [false, true] {
                    let (e, values, _) = fixture(from, to, refund);
                    let result = read(&e, &values).await.unwrap();
                    assert_eq!(
                        result.outcome,
                        if refund {
                            Outcome::Refunded
                        } else {
                            Outcome::Delivered
                        }
                    );
                    assert_eq!(
                        result.received_nano,
                        Some(if refund {
                            e.quote.amount_in_nano.clone()
                        } else {
                            e.quote.amount_out_nano.clone()
                        })
                    );
                }
            }
        }
    }
    #[tokio::test]
    async fn missing_unfinalized_or_corrupted_hop_never_confirms_or_unlocks() {
        for refund in [false, true] {
            let (e, values, _) = fixture("USDC", "NACKL", refund);
            for hop in 0..3 {
                for kind in 0..5 {
                    let mut bad = values.clone();
                    match kind {
                        0 => bad.remove(hop),
                        1 => {
                            bad[hop]["boc"] = json!("bad");
                            Value::Null
                        }
                        2 => {
                            bad[hop]["dst_transaction"]["status_name"] = json!("Preliminary");
                            Value::Null
                        }
                        3 => {
                            bad[hop]["dst_transaction"]["id"] = json!("d".repeat(64));
                            Value::Null
                        }
                        _ => {
                            bad[hop]["id"] = json!("d".repeat(64));
                            Value::Null
                        }
                    };
                    assert!(read(&e, &bad).await.is_none(), "{refund}/{hop}/{kind}");
                }
            }
        }
    }
    #[tokio::test]
    async fn wrong_signer_input_fee_recipient_currency_and_amount_are_not_receipts() {
        let (e, values, messages) = fixture("USDC", "NACKL", false);
        let mut wrong = e.clone();
        wrong.signer = "f".repeat(64);
        assert!(read(&wrong, &values).await.is_none());
        wrong = e.clone();
        wrong.body_hash = "f".repeat(64);
        assert!(read(&wrong, &values).await.is_none());
        wrong = e.clone();
        wrong.expires_at += 1;
        assert!(read(&wrong, &values).await.is_none());
        for variant in 0..7 {
            let mut all = messages.clone();
            let mut h = all[1].int_header().unwrap().clone();
            match variant {
                0 => {
                    h.value.grams = tvm_block::Grams::from(11);
                    all[1] = Message::with_int_header(h);
                }
                1 => {
                    h.bounce = false;
                    all[1] = Message::with_int_header(h);
                }
                2 => {
                    h.value.set_other(2, 1).unwrap();
                    all[1] = Message::with_int_header(h);
                }
                3 => {
                    h.dst = format!("0:{}", "b".repeat(64)).parse().unwrap();
                    all[1] = Message::with_int_header(h);
                }
                _ => {
                    let mut h = all[2].int_header().unwrap().clone();
                    if variant == 4 {
                        h.value.set_other(1, 1).unwrap();
                    }
                    if variant == 5 {
                        h.value.set_other(2, 1).unwrap();
                    }
                    if variant == 6 {
                        h.dst = format!("0:{}", "b".repeat(64)).parse().unwrap();
                    }
                    all[2] = Message::with_int_header(h);
                }
            }
            let mut bad = vec![];
            for i in 0..3 {
                let mut v = packed(&all[i].serialize().unwrap());
                v["dst_transaction"] = match i {
                    0 => transaction(&all[i], WALLET, &[all[1].clone()], false, true),
                    1 => transaction(
                        &all[i],
                        crate::exchange::exchange_vault_address(),
                        &[all[2].clone()],
                        true,
                        true,
                    ),
                    _ => transaction(&all[i], WALLET, &[], true, true),
                };
                bad.push(v);
            }
            assert!(read(&e, &bad).await.is_none(), "{variant}");
        }
    }
    #[tokio::test]
    async fn vault_execution_without_credit_and_failure_without_return_do_not_claim_success() {
        let (e, mut values, all) = fixture("SHELL", "USDC", false);
        values[2]["dst_transaction"] = transaction(&all[2], WALLET, &[], false, true);
        assert!(read(&e, &values).await.is_none());
        let (e, mut values, all) = fixture("SHELL", "USDC", true);
        values[1]["dst_transaction"] = transaction(
            &all[1],
            crate::exchange::exchange_vault_address(),
            &[],
            true,
            false,
        );
        assert!(read(&e, &values).await.is_none());
    }
    #[tokio::test]
    async fn failed_wallet_action_proves_no_currency_left_but_expiry_alone_does_not() {
        let (e, mut values, all) = fixture("NACKL", "USDC", false);
        values[0]["dst_transaction"] = transaction(&all[0], WALLET, &[], false, false);
        assert_eq!(read(&e, &values).await.unwrap().outcome, Outcome::Rejected);
        assert!(read(&e, &[]).await.is_none());
    }
}
