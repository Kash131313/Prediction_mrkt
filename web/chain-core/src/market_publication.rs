//! Original requestPublication protocol: positive exact deposit; the first
//! approval is silent, the second emits PrivateBetPublished. Raw finalized
//! transactions and all refund credits are verified, never an indexed label.
use super::*;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Publication {
    pub token_id: u32,
    pub amount_nano: String,
    pub refund_id: Option<String>,
    pub published: Option<bool>,
}
pub(super) fn valid(p: &Publication, e: &Entry) -> Result<()> {
    let amount = p.amount_nano.parse::<u128>().map_err(fail)?;
    if ![1, 2, 3].contains(&p.token_id)
        || amount == 0
        || amount.to_string() != p.amount_nano
        || (e.outcome == "approved") != p.published.is_some()
        || p.refund_id.as_ref().is_some_and(|id| {
            !hash(id)
                || id == &e.message_id
                || e.call_id.as_ref() == Some(id)
                || e.execution != Some(true)
                || !["pending", "refunded"].contains(&e.outcome.as_str())
        })
        || e.outcome == "refunded" && p.refund_id.is_none()
        || e.outcome == "approved" && p.refund_id.is_some()
        || e.outcome == "rejected" && e.execution != Some(false)
    {
        return Err("INVALID_MARKET_RECORD".into());
    }
    Ok(())
}
fn decoded(pm: &Contract, m: &Message, name: &str) -> Result<Option<Value>> {
    let body =
        SliceData::load_cell(m.body().ok_or("MARKET_PROOF_INVALID")?.into_cell()).map_err(fail)?;
    pm.event(name)
        .map_err(fail)?
        .decode_input(body, false)
        .ok()
        .map(|tokens| Detokenizer::detokenize_to_json_value(&tokens).map_err(fail))
        .transpose()
}
fn number(v: &Value, key: &str) -> Result<u128> {
    field(v, key)?.parse().map_err(fail)
}
pub(super) fn receipt(v: &Value, mut e: Entry, target: &Transaction) -> Result<Value> {
    let p = e
        .publication
        .as_ref()
        .ok_or("INVALID_MARKET_RECORD")?
        .clone();
    let pm = contract(v, "pmAbi")?;
    let mut published = false;
    let mut rejected = false;
    let mut terminal = false;
    let mut progress = false;
    let mut payments = Vec::new();
    let mut traces = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for cell in outputs(target)? {
        let id = hex::encode(cell.repr_hash().as_slice());
        let m = Message::construct_from_cell(cell.clone()).map_err(fail)?;
        if !seen.insert(id)
            || m.src_ref().map(ToString::to_string).as_deref() != Some(PM)
            || m.have_state_init()
        {
            return Err("MARKET_PROOF_INVALID".into());
        }
        if m.is_internal() {
            let funds = m.value().ok_or("MARKET_PROOF_INVALID")?;
            if funds.other.is_empty() {
                continue;
            }
            let amount = funds
                .get_other(p.token_id)
                .map_err(fail)?
                .ok_or("MARKET_PROOF_INVALID")?
                .to_string()
                .parse::<u128>()
                .map_err(fail)?;
            let mut exact = tvm_block::CurrencyCollection::default();
            exact.set_other(p.token_id, amount).map_err(fail)?;
            let destination = m
                .dst_ref()
                .map(ToString::to_string)
                .ok_or("MARKET_PROOF_INVALID")?;
            if amount == 0
                || exact.other != funds.other
                || !destination.starts_with("0:")
                || !hash(&destination[2..])
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            payments.push((cell, destination, amount, exact));
            continue;
        }
        if !m.is_outbound_external() {
            return Err("MARKET_PROOF_INVALID".into());
        }
        if let Some(t) = decoded(&pm, &m, "PrivateBetPublished")? {
            if published || t["id"] != e.event_id {
                return Err("MARKET_PROOF_INVALID".into());
            }
            published = true;
        } else if let Some(t) = decoded(&pm, &m, "OperationRejected")? {
            if rejected || t["user"] != e.wallet {
                return Err("MARKET_PROOF_INVALID".into());
            }
            rejected = true;
        } else if let Some(t) = decoded(&pm, &m, "EventCancelled")? {
            if terminal
                || t["eventId"] != e.event_id
                || ![1, 2, 4].contains(&number(&t, "refundMode")?)
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            terminal = true;
        } else if let Some(t) = decoded(&pm, &m, "EventResolved")? {
            if terminal
                || t["eventId"] != e.event_id
                || ![1, 2].contains(&number(&t, "winner")?)
                || t["payWinners"] != true
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            terminal = true;
        } else if let Some(t) = decoded(&pm, &m, "AutoSettlementProgress")? {
            let next = number(&t, "nextBetIndex")?;
            let total = number(&t, "totalBetCount")?;
            let paid = number(&t, "paidPositions")?;
            let amount = number(&t, "totalAutoPaid")?;
            if progress
                || t["eventId"] != e.event_id
                || next > total
                || paid > next
                || t["completed"] != (next == total)
                || (paid == 0) != (amount == 0)
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            progress = true;
        } else if let Some(t) = decoded(&pm, &m, "MarketPaymentsV1")? {
            if t["eventId"] != e.event_id || t["tokenId"] != p.token_id.to_string() {
                return Err("MARKET_PROOF_INVALID".into());
            }
            let items = t["payments"].as_array().ok_or("MARKET_PROOF_INVALID")?;
            if items.is_empty() || items.len() > 512 {
                return Err("MARKET_PROOF_INVALID".into());
            }
            for item in items {
                let kind = number(item, "kind")?;
                let mode = number(item, "refundMode")?;
                let bet = number(item, "betId")?;
                let amount = number(item, "amount")?;
                if !(1..=13).contains(&kind)
                    || (kind == 2 && !(1..=6).contains(&mode))
                    || (kind != 2 && mode != 0)
                    || ((1..=3).contains(&kind) != (bet > 0))
                    || amount == 0
                {
                    return Err("MARKET_PROOF_INVALID".into());
                }
                traces.push((field(item, "recipient")?.to_owned(), amount));
            }
        } else {
            return Err("MARKET_PROOF_INVALID".into());
        }
    }
    let mut actual = payments
        .iter()
        .map(|(_, a, n, _)| (a.clone(), *n))
        .collect::<Vec<_>>();
    for trace in traces {
        let index = actual
            .iter()
            .position(|t| *t == trace)
            .ok_or("MARKET_PROOF_INVALID")?;
        actual.remove(index);
    }
    if published && (rejected || terminal || progress || !payments.is_empty())
        || rejected && (terminal || progress || payments.len() > 1)
    {
        return Err("MARKET_PROOF_INVALID".into());
    }
    let matches = payments
        .iter()
        .filter(|(_, address, amount, _)| {
            address == &e.wallet && amount.to_string() == p.amount_nano
        })
        .collect::<Vec<_>>();
    if (!payments.is_empty() && matches.is_empty() && !terminal && !progress) || matches.len() > 1 {
        return Err("MARKET_PROOF_INVALID".into());
    }
    if let Some((cell, _, _, _)) = matches.first() {
        if published
            || payments.len() > 1 && !terminal && !progress
            || !executed(target)? && payments.len() > 1
        {
            return Err("MARKET_PROOF_INVALID".into());
        }
        let refund_id = hex::encode(cell.repr_hash().as_slice());
        if p.refund_id.as_ref().is_some_and(|old| old != &refund_id) {
            return Err("MARKET_PROOF_CONFLICT".into());
        }
        e.publication.as_mut().unwrap().refund_id = Some(refund_id);
        let replies = v["refunds"].as_array().ok_or("MARKET_PROOF_INVALID")?;
        if replies.len() > payments.len() {
            return Err("MARKET_PROOF_INVALID".into());
        }
        let mut ids = std::collections::HashSet::new();
        for reply in replies.iter().filter(|r| !r.is_null()) {
            let id = digest_id(reply)?;
            if !ids.insert(id)
                || !payments
                    .iter()
                    .any(|(c, _, _, _)| hex::encode(c.repr_hash().as_slice()) == id)
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
        }
        let mut follow = Vec::new();
        for (cell, destination, _, expected) in payments {
            let id = hex::encode(cell.repr_hash().as_slice());
            let Some(reply) = replies.iter().find(|r| !r.is_null() && r["id"] == id) else {
                follow.push(id);
                continue;
            };
            if checked_cell(reply)?.repr_hash() != cell.repr_hash() {
                return Err("MARKET_PROOF_INVALID".into());
            }
            let credit = tx(&reply["dst_transaction"], &cell, &destination)?;
            let TransactionDescr::Ordinary(d) = credit.read_description().map_err(fail)? else {
                return Err("MARKET_PROOF_INVALID".into());
            };
            if d.bounce.is_some()
                || !d
                    .credit_ph
                    .as_ref()
                    .is_some_and(|c| c.credit.other == expected.other)
            {
                follow.push(id);
            }
        }
        if follow.is_empty() {
            e.outcome = "refunded".into();
        }
        super::valid(&e)?;
        return Ok(json!({"entry":e,"follow":follow}));
    }
    if !payments.is_empty() || terminal || progress || rejected || !executed(target)? {
        super::valid(&e)?;
        return Ok(json!({"entry":e,"follow":[]}));
    }
    // Positive exact funds retained in the successful requestPublication call
    // prove the silent first approval; no current mutable getter is used.
    if e.refund_id().is_some() {
        return Err("MARKET_PROOF_CONFLICT".into());
    }
    if p.published.is_some_and(|old| old != published) {
        return Err("MARKET_PROOF_CONFLICT".into());
    }
    e.publication.as_mut().unwrap().published = Some(published);
    e.outcome = "approved".into();
    super::valid(&e)?;
    Ok(json!({"entry":e,"follow":[]}))
}
