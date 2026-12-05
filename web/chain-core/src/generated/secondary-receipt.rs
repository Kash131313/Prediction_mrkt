fn hash(value: &str) -> Option<&str> {
    let value = value.strip_prefix("message/").unwrap_or(value);
    (value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())).then_some(value)
}

pub(super) fn same_address(actual: &str, expected: &str) -> bool {
    let account = expected.strip_prefix("0:").unwrap_or(expected);
    if let Some((dapp, id)) = actual.split_once("::") {
        return dapp.eq_ignore_ascii_case(DAPP_ID) && id.eq_ignore_ascii_case(account);
    }
    actual.strip_prefix("0:").is_some_and(|id| id.eq_ignore_ascii_case(account))
}

fn exact_currency(message: &Value, token: u32, amount: &str) -> bool {
    let Some(values) = message["value_other"].as_array() else { return false; };
    if values.len() != 1 || values[0]["currency"].as_f64() != Some(token as f64) { return false; }
    let Some(raw) = values[0]["value"].as_str() else { return false; };
    let parsed = raw.strip_prefix("0x").map(|n| u128::from_str_radix(n, 16)).unwrap_or_else(|| raw.parse::<u128>());
    matches!((parsed, amount.parse::<u128>()), (Ok(actual), Ok(expected)) if actual == expected && actual > 0)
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
