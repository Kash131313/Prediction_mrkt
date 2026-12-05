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
