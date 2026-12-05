fn hash(raw: &str) -> Option<String> {
    let raw = raw
        .strip_prefix("message/")
        .or_else(|| raw.strip_prefix("transaction/"))
        .unwrap_or(raw);
    (raw.len() == 64 && raw.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| raw.to_ascii_lowercase())
}

fn canonical(raw: &str) -> Option<String> {
    let address = blockchain::to_legacy_address(raw);
    (address.len() == 66
        && address[2..].bytes().all(|b| b.is_ascii_hexdigit())
        && same_address(raw, &address))
    .then(|| address.to_ascii_lowercase())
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
