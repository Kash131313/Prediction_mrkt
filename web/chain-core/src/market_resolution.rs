//! Fixed public/private result and cancellation routes. A receipt proves this call's transition and every
//! accompanying token credit, not the current mutable event getter.
use super::*;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Resolution {
    pub token_id: u32,
    pub winner: u8,
    pub cooling_end: Option<u32>,
    pub refund_mode: Option<u8>,
}
pub(super) fn valid(r: &Resolution, e: &Entry) -> Result<()> {
    if ![1, 2, 3].contains(&r.token_id)
        || ![1, 2].contains(&r.winner)
        || (e.outcome == "announced") != r.cooling_end.is_some()
        || r.cooling_end == Some(0)
        || (e.outcome == "cancelled") != r.refund_mode.is_some()
        || r.refund_mode.is_some_and(|n| ![1, 2, 6].contains(&n))
    {
        return Err("INVALID_MARKET_RECORD".into());
    }
    Ok(())
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Cancellation {
    pub token_id: u32,
    pub expected_mode: u8,
    pub refund_mode: Option<u8>,
}
pub(super) fn valid_cancellation(c: &Cancellation, e: &Entry) -> Result<()> {
    if ![1, 2, 3].contains(&c.token_id)
        || ![3, 4].contains(&c.expected_mode)
        || (e.outcome == "cancelled") != c.refund_mode.is_some()
        || c.refund_mode
            .is_some_and(|mode| ![1, 2, c.expected_mode].contains(&mode))
    {
        return Err("INVALID_MARKET_RECORD".into());
    }
    Ok(())
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct PrivateResult {
    pub token_id: u32,
    pub winner: u8,
    pub confirm: bool,
    pub cooling_end: Option<u32>,
    pub refund_mode: Option<u8>,
}
pub(super) fn valid_private(p: &PrivateResult, e: &Entry) -> Result<()> {
    if ![1, 2, 3].contains(&p.token_id)
        || ![1, 2].contains(&p.winner)
        || (e.outcome == "proposed" && p.confirm)
        || (["cooling", "resolved"].contains(&e.outcome.as_str()) && !p.confirm)
        || (e.outcome == "cooling") != p.cooling_end.is_some()
        || p.cooling_end == Some(0)
        || (e.outcome == "cancelled") != p.refund_mode.is_some()
        || p.refund_mode.is_some_and(|m| ![1, 2].contains(&m))
    {
        return Err("INVALID_MARKET_RECORD".into());
    }
    Ok(())
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Dispute {
    pub token_id: u32,
    pub private_result: bool,
    pub refund_mode: Option<u8>,
}
pub(super) fn valid_dispute(d: &Dispute, e: &Entry) -> Result<()> {
    if ![1, 2, 3].contains(&d.token_id)
        || (e.outcome == "cancelled") != d.refund_mode.is_some()
        || d.refund_mode.is_some_and(|m| ![1, 2].contains(&m))
    {
        return Err("INVALID_MARKET_RECORD".into());
    }
    Ok(())
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Finalization {
    pub token_id: u32,
    pub winner: u8,
    pub refund_mode: Option<u8>,
}
pub(super) fn valid_finalization(f: &Finalization, e: &Entry) -> Result<()> {
    if ![1, 2, 3].contains(&f.token_id)
        || ![1, 2].contains(&f.winner)
        || (e.outcome == "cancelled") != f.refund_mode.is_some()
        || f.refund_mode.is_some_and(|m| !(1..=6).contains(&m))
    {
        return Err("INVALID_MARKET_RECORD".into());
    }
    Ok(())
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Timeout {
    pub token_id: u32,
    pub expected_mode: u8,
    pub refund_mode: Option<u8>,
}
pub(super) fn valid_timeout(t: &Timeout, e: &Entry) -> Result<()> {
    if ![1, 2, 3].contains(&t.token_id)
        || ![1, 2, 4].contains(&t.expected_mode)
        || (e.outcome == "cancelled") != t.refund_mode.is_some()
        || t.refund_mode.is_some_and(|m| m != t.expected_mode)
    {
        return Err("INVALID_MARKET_RECORD".into());
    }
    Ok(())
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Settlement {
    pub token_id: u32,
    pub start_index: String,
    pub total: String,
    pub next_index: Option<String>,
}
fn index(s: &str) -> Result<u64> {
    let n = s.parse::<u64>().map_err(fail)?;
    if n.to_string() != s {
        return Err("INVALID_MARKET_RECORD".into());
    }
    Ok(n)
}
pub(super) fn valid_settlement(b: &Settlement, e: &Entry) -> Result<()> {
    let start = index(&b.start_index)?;
    let total = index(&b.total)?;
    if ![1, 2, 3].contains(&b.token_id)
        || start >= total
        || (e.outcome == "advanced") != b.next_index.is_some()
    {
        return Err("INVALID_MARKET_RECORD".into());
    }
    if let Some(next) = &b.next_index {
        let n = index(next)?;
        if n <= start || n > total {
            return Err("INVALID_MARKET_RECORD".into());
        }
    }
    Ok(())
}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Claim {pub token_id:u32,pub bet_id:String,pub amount_nano:String}
pub(super) fn valid_claim(c:&Claim)->Result<()> {
 let amount=c.amount_nano.parse::<u128>().map_err(fail)?;
 if ![1,2,3].contains(&c.token_id)||index(&c.bet_id)?==0||amount==0||amount.to_string()!=c.amount_nano {return Err("INVALID_MARKET_RECORD".into());}Ok(())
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
fn number(v: &Value, key: &str, max: u128) -> Result<u128> {
    let n = field(v, key)?.parse::<u128>().map_err(fail)?;
    if n > max {
        return Err("MARKET_PROOF_INVALID".into());
    }
    Ok(n)
}
pub(super) fn receipt(v: &Value, mut e: Entry, target: &Transaction) -> Result<Value> {
    let resolution = e.resolution.clone();
    let cancellation = e.cancellation.clone();
    let private_result = e.private_result.clone();
    let dispute = e.dispute.clone();
    let finalization = e.finalization.clone();
    let timeout = e.timeout.clone();
    let settlement = e.settlement.clone();
    let claim=e.claim.clone();
    let mut claimed=None;
    let mut position_traces=Vec::new();
    let mut has_payment_trace=false;
    let token_id = resolution
        .as_ref()
        .map(|r| r.token_id)
        .or_else(|| cancellation.as_ref().map(|c| c.token_id))
        .or_else(|| private_result.as_ref().map(|p| p.token_id))
        .or_else(|| dispute.as_ref().map(|d| d.token_id))
        .or_else(|| finalization.as_ref().map(|f| f.token_id))
        .or_else(|| timeout.as_ref().map(|t| t.token_id))
        .or_else(|| settlement.as_ref().map(|b| b.token_id))
        .or_else(|| claim.as_ref().map(|c|c.token_id))
        .ok_or("INVALID_MARKET_RECORD")?;
    let allowed_modes = if let Some(t) = &timeout {
        vec![t.expected_mode]
    } else if finalization.is_some() {
        vec![1, 2, 3, 4, 5, 6]
    } else if let Some(c) = &cancellation {
        vec![1, 2, c.expected_mode]
    } else if private_result.is_some() || dispute.is_some() {
        vec![1, 2]
    } else {
        vec![1, 2, 6]
    };
    let previous = e.clone();
    let pm = contract(v, "pmAbi")?;
    let mut transition = None;
    let mut cooling = None;
    let mut mode = None;
    let mut progress = false;
    let mut progress_next = 0;
    let mut progress_values = None;
    let mut rejected = false;
    let mut payments = Vec::new();
    let mut traces = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let out = outputs(target)?;
    if !executed(target)? {
        if out.is_empty() {
            e.outcome = "rejected".into();
            if previous.outcome != "pending" && previous != e {
                return Err("MARKET_PROOF_CONFLICT".into());
            }
            super::valid(&e)?;
            return Ok(json!({"entry":e,"follow":[]}));
        }
        return Ok(json!({"entry":e,"follow":[]}));
    }
    for cell in out {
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
                .get_other(token_id)
                .map_err(fail)?
                .ok_or("MARKET_PROOF_INVALID")?
                .to_string()
                .parse::<u128>()
                .map_err(fail)?;
            let mut exact = tvm_block::CurrencyCollection::default();
            exact.set_other(token_id, amount).map_err(fail)?;
            let dst = m
                .dst_ref()
                .map(ToString::to_string)
                .ok_or("MARKET_PROOF_INVALID")?;
            if amount == 0
                || funds.other != exact.other
                || !dst.starts_with("0:")
                || !hash(&dst[2..])
                || m.int_header().is_none_or(|h| h.bounced)
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            payments.push((cell, dst, amount, exact));
            continue;
        }
        if !m.is_outbound_external() {
            return Err("MARKET_PROOF_INVALID".into());
        }
        if let Some(t)=decoded(&pm,&m,"WinningsClaimed")? {
            if claim.is_none()||claimed.is_some()||t["eventId"]!=e.event_id||t["claimant"]!=e.wallet{return Err("MARKET_PROOF_INVALID".into());}
            claimed=Some(number(&t,"amount",u128::MAX)?);
        } else if let Some(t) = decoded(&pm, &m, "DisputeOpened")? {
            if dispute.is_none()
                || transition.is_some()
                || t["eventId"] != e.event_id
                || t["openedBy"] != e.wallet
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            transition = Some("opened");
        } else if let Some(t) = decoded(&pm, &m, "ResultProposed")? {
            if transition.is_some()
                || private_result
                    .as_ref()
                    .is_none_or(|p| p.confirm || t["winner"] != p.winner.to_string())
                || t["eventId"] != e.event_id
                || t["actor"] != e.wallet
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            transition = Some("proposed");
        } else if let Some(t) = decoded(&pm, &m, "ResultAnnounced")? {
            let end = number(&t, "coolingEnd", u32::MAX as u128)? as u32;
            if transition.is_some()
                || t["eventId"] != e.event_id
                || resolution
                    .as_ref()
                    .map(|r| r.winner)
                    .or_else(|| {
                        private_result
                            .as_ref()
                            .filter(|p| p.confirm)
                            .map(|p| p.winner)
                    })
                    .is_none_or(|winner| t["winner"] != winner.to_string())
                || end == 0
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            transition = Some(if private_result.is_some() {
                "cooling"
            } else {
                "announced"
            });
            cooling = Some(end);
        } else if let Some(t) = decoded(&pm, &m, "EventCancelled")? {
            let refund = number(&t, "refundMode", 255)? as u8;
            if transition.is_some()
                || t["eventId"] != e.event_id
                || !allowed_modes.contains(&refund)
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            transition = Some("cancelled");
            mode = Some(refund);
        } else if let Some(t) = decoded(&pm, &m, "EventResolved")? {
            if transition.is_some()
                || t["eventId"] != e.event_id
                || ![1, 2].contains(&number(&t, "winner", 255)?)
                || t["payWinners"] != true
                || timeout.as_ref().is_some_and(|t| t.expected_mode != 2)
                || finalization
                    .as_ref()
                    .is_some_and(|f| t["winner"] != f.winner.to_string())
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            transition = Some(if finalization.is_some() {
                "finalized"
            } else if private_result
                .as_ref()
                .is_some_and(|p| p.confirm && t["winner"] == p.winner.to_string())
            {
                "resolved"
            } else {
                "unchanged"
            });
        } else if let Some(t) = decoded(&pm, &m, "OperationRejected")? {
            if rejected || t["user"] != e.wallet {
                return Err("MARKET_PROOF_INVALID".into());
            }
            rejected = true;
        } else if let Some(t) = decoded(&pm, &m, "AutoSettlementProgress")? {
            let next = number(&t, "nextBetIndex", u64::MAX as u128)?;
            let total = number(&t, "totalBetCount", u64::MAX as u128)?;
            let paid = number(&t, "paidPositions", u64::MAX as u128)?;
            let amount = number(&t, "totalAutoPaid", u128::MAX)?;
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
            progress_next = next;
            progress_values = Some((next, total, paid, amount));
        } else if let Some(t) = decoded(&pm, &m, "MarketPaymentsV1")? {
            has_payment_trace=true;
            if t["eventId"] != e.event_id || t["tokenId"] != token_id.to_string() {
                return Err("MARKET_PROOF_INVALID".into());
            }
            let items = t["payments"].as_array().ok_or("MARKET_PROOF_INVALID")?;
            if items.is_empty() || items.len() > 512 {
                return Err("MARKET_PROOF_INVALID".into());
            }
            for item in items {
                let kind = number(item, "kind", 255)?;
                let mode = number(item, "refundMode", 255)?;
                let bet = number(item, "betId", u64::MAX as u128)?;
                let amount = number(item, "amount", u128::MAX)?;
                if !(1..=13).contains(&kind)
                    || (kind == 2 && !(1..=6).contains(&mode))
                    || (kind != 2 && mode != 0)
                    || ((1..=3).contains(&kind) != (bet > 0))
                    || amount == 0
                {
                    return Err("MARKET_PROOF_INVALID".into());
                }
                if let Some(c)=&claim {if bet>0&&bet.to_string()==c.bet_id {position_traces.push((field(item,"recipient")?.to_owned(),amount));}}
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
            .position(|x| *x == trace)
            .ok_or("MARKET_PROOF_INVALID")?;
        actual.remove(index);
    }
    if transition.is_some_and(|t| ["announced", "cooling", "proposed", "opened"].contains(&t))
        && (progress || !payments.is_empty())
        || rejected && (transition.is_some() || claimed.is_some() || progress || !payments.is_empty())
    {
        return Err("MARKET_PROOF_INVALID".into());
    }
    if let Some(c)=&claim {
        if transition.is_some(){return Err("MARKET_PROOF_INVALID".into());}
        if !rejected {
            match claimed {
                Some(0)=>{transition=Some("empty");},
                Some(amount)=>{
                    if amount.to_string()!=c.amount_nano||!payments.iter().any(|(_,dst,n,_)|dst==&e.wallet&&*n==amount)
                        || has_payment_trace&&position_traces!=vec![(e.wallet.clone(),amount)] {return Err("MARKET_PROOF_INVALID".into());}
                    transition=Some("credited");
                },
                None=>return Ok(json!({"entry":e,"follow":[]})),
            }
        }
    }
    if let Some(b) = &settlement {
        if transition.is_some() {
            return Err("MARKET_PROOF_INVALID".into());
        }
        if let Some((next, total, paid, amount)) = progress_values {
            let delivered = payments
                .iter()
                .try_fold(0u128, |sum, (_, _, n, _)| sum.checked_add(*n))
                .ok_or("MARKET_PROOF_INVALID")?;
            if next <= u128::from(index(&b.start_index)?)
                || total != u128::from(index(&b.total)?)
                || payments.len() as u128 > paid
                || delivered > amount
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            transition = Some("advanced");
        }
    }
    if dispute.is_some() && transition.is_none() && !rejected {
        return Ok(json!({"entry":e,"follow":[]}));
    }
    // Finalization needs its own transition when progress/payments are present.
    // triggerTimeout never has a successful silent path. An expired dispute can
    // have been processed by someone else, but only a clean silent call is unchanged.
    if timeout.as_ref().is_some_and(|t| t.expected_mode == 2)
        && transition == Some("cancelled")
        && (!progress || progress_next == 0)
    {
        return Ok(json!({"entry":e,"follow":[]}));
    }
    if transition.is_none()
        && !rejected
        && (finalization.is_some() && (progress || !payments.is_empty())
            || timeout
                .as_ref()
                .is_some_and(|t| t.expected_mode != 2 || progress || !payments.is_empty()))
    {
        return Ok(json!({"entry":e,"follow":[]}));
    }
    // A bare payment without a transition or a processing signal is ambiguous.
    if transition.is_none() && !progress && !payments.is_empty() {
        return Ok(json!({"entry":e,"follow":[]}));
    }
    if settlement.as_ref().is_some_and(|b| {
        b.next_index
            .as_ref()
            .is_some_and(|n| n != &progress_next.to_string())
    }) || finalization
        .as_ref()
        .is_some_and(|f| f.refund_mode.is_some() && f.refund_mode != mode)
        || timeout
            .as_ref()
            .is_some_and(|t| t.refund_mode.is_some() && t.refund_mode != mode)
        || dispute
            .as_ref()
            .is_some_and(|d| d.refund_mode.is_some() && d.refund_mode != mode)
        || resolution.as_ref().is_some_and(|r| {
            r.cooling_end.is_some() && r.cooling_end != cooling
                || r.refund_mode.is_some() && r.refund_mode != mode
        })
        || cancellation
            .as_ref()
            .is_some_and(|c| c.refund_mode.is_some() && c.refund_mode != mode)
        || private_result.as_ref().is_some_and(|p| {
            p.cooling_end.is_some() && p.cooling_end != cooling
                || p.refund_mode.is_some() && p.refund_mode != mode
        })
    {
        return Err("MARKET_PROOF_CONFLICT".into());
    }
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
    for (cell, dst, _, expected) in payments {
        let id = hex::encode(cell.repr_hash().as_slice());
        let Some(reply) = replies.iter().find(|x| !x.is_null() && x["id"] == id) else {
            follow.push(id);
            continue;
        };
        if checked_cell(reply)?.repr_hash() != cell.repr_hash() {
            return Err("MARKET_PROOF_INVALID".into());
        }
        let credit = tx(&reply["dst_transaction"], &cell, &dst)?;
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
        e.outcome = if rejected {
            "rejected"
        } else {
            transition.unwrap_or("unchanged")
        }
        .into();
        if let Some(b) = &mut e.settlement {
            if transition == Some("advanced") {
                b.next_index = Some(progress_next.to_string());
            }
        }
        if let Some(f) = &mut e.finalization {
            f.refund_mode = mode;
        }
        if let Some(t) = &mut e.timeout {
            t.refund_mode = mode;
        }
        if let Some(d) = &mut e.dispute {
            d.refund_mode = mode;
        }
        if let Some(r) = &mut e.resolution {
            r.cooling_end = cooling;
            r.refund_mode = mode;
        }
        if let Some(c) = &mut e.cancellation {
            c.refund_mode = mode;
        }
        if let Some(p) = &mut e.private_result {
            p.cooling_end = cooling;
            p.refund_mode = mode;
        }
    }
    if previous.outcome != "pending" && previous != e {
        return Err("MARKET_PROOF_CONFLICT".into());
    }
    super::valid(&e)?;
    Ok(json!({"entry":e,"follow":follow}))
}
