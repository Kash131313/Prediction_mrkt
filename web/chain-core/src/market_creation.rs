//! Fixed public/private createEventWithBettingDeadline. No secrets or submission.
use super::*;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Creation {
    pub token_id: u32,
    pub amount_nano: String,
    pub deadline: u32,
    pub payload_hash: String,
    pub created_event_id: Option<String>,
    pub refund_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub private_bet: Option<PrivateBet>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct PrivateBet {
    pub opponent: String,
    pub creator_outcome: u8,
    pub stake_nano: String,
    pub bet_id: Option<String>,
    pub actual_stake_nano: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PrivateDraft {
    opponent: String,
    creator_outcome: u8,
    stake_nano: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Draft {
    title: String,
    outcomes: [String; 2],
    category: String,
    source: String,
    conditions: String,
    betting_deadline: u32,
    deadline: u32,
    token_id: u32,
    wants_fee: bool,
    #[serde(default)]
    private_bet: Option<PrivateDraft>,
}
// Главное правило текста событий: все буквы — латиница; цифры, знаки, символы,
// эмодзи и переносы строк разрешены. Длина — в знаках, как в контракте (_utf8Length).
// Те же диапазоны — в web/src/core/latin-text.js.
const LATIN: [(u32, u32); 19] = [(0x41, 0x5a), (0x61, 0x7a), (0xaa, 0xaa), (0xba, 0xba), (0xc0, 0xd6), (0xd8, 0xf6), (0xf8, 0x2b8), (0x1d00, 0x1dbf), (0x1e00, 0x1eff), (0x2071, 0x2071), (0x207f, 0x207f), (0x2090, 0x209c), (0x2160, 0x2188), (0x2c60, 0x2c7f), (0xa722, 0xa7ff), (0xab30, 0xab6f), (0xfb00, 0xfb06), (0xff21, 0xff3a), (0xff41, 0xff5a)];
pub(super) fn latin_text(s: &str) -> bool {
    s.chars().all(|c| !c.is_alphabetic() || LATIN.iter().any(|&(a, b)| (a..=b).contains(&(c as u32))))
}
pub(super) fn payload(v: &Value) -> Result<tvm_types::Cell> {
    let d: Draft = serde_json::from_value(v["creation"]["draft"].clone()).map_err(fail)?;
    for (s, min, max) in [
        (&d.title, 5, 300),
        (&d.outcomes[0], 1, 200),
        (&d.outcomes[1], 1, 200),
        (&d.category, 1, 64),
        (&d.source, 1, 512),
        (&d.conditions, 1, 400),
    ] {
        let chars = s.chars().count();
        if chars < min || chars > max || s.trim() != s || !latin_text(s) {
            return Err("INVALID_CREATION_DRAFT".into());
        }
    }
    if d.outcomes[0] == d.outcomes[1]
        || !d
            .source
            .get(..8)
            .is_some_and(|s| s.eq_ignore_ascii_case("https://"))
            && !d
                .source
                .get(..7)
                .is_some_and(|s| s.eq_ignore_ascii_case("http://"))
        || d.betting_deadline >= d.deadline
        || ![1, 2, 3].contains(&d.token_id)
        || !(if d.private_bet.is_some() {
            d.category == "private" && !d.wants_fee
        } else {
            [
                "sports",
                "crypto",
                "politics",
                "finance",
                "world",
                "entertainment",
                "esports",
                "tech",
                "science",
                "celebrities",
                "weather",
                "other",
            ]
            .contains(&d.category.as_str())
        })
    {
        return Err("INVALID_CREATION_DRAFT".into());
    }
    let n = |name: &str, value: u128, bits: usize| {
        Token::new(name, TokenValue::Uint(Uint::new(value, bits)))
    };
    let input = vec![
        Token::new("title", TokenValue::String(d.title)),
        Token::new("outcome1", TokenValue::String(d.outcomes[0].clone())),
        Token::new("outcome2", TokenValue::String(d.outcomes[1].clone())),
        Token::new("category", TokenValue::String(d.category)),
        Token::new("sources", TokenValue::String(d.source)),
        Token::new("conditions", TokenValue::String(d.conditions)),
        n("bettingDeadline", d.betting_deadline.into(), 32),
        n("deadline", d.deadline.into(), 32),
        Token::new("wantsFee", TokenValue::Bool(d.wants_fee)),
        Token::new("isPrivate", TokenValue::Bool(d.private_bet.is_some())),
        Token::new(
            "opponent",
            TokenValue::Address(
                d.private_bet
                    .as_ref()
                    .map(|b| b.opponent.clone())
                    .unwrap_or_else(|| format!("0:{}", "0".repeat(64)))
                    .parse()
                    .map_err(fail)?,
            ),
        ),
        n(
            "creatorOutcome",
            d.private_bet
                .as_ref()
                .map(|b| u128::from(b.creator_outcome))
                .unwrap_or(0),
            8,
        ),
        n("betToken", d.token_id.into(), 32),
    ];
    contract(v, "pmAbi")?
        .function("createEventWithBettingDeadline")
        .map_err(fail)?
        .encode_input(&HashMap::new(), &input, true, None, None)
        .map_err(fail)?
        .into_cell()
        .map_err(fail)
}
pub(super) fn draft(v: &Value) -> Result<Creation> {
    let input = &v["creation"];
    let d: Draft = serde_json::from_value(input["draft"].clone()).map_err(fail)?;
    if input.as_object().is_none_or(|o| {
        o.len() != 3
            || !o.contains_key("token_id")
            || !o.contains_key("amount_nano")
            || !o.contains_key("draft")
    }) || input["token_id"].as_u64() != Some(d.token_id.into())
    {
        return Err("INVALID_CREATION_DRAFT".into());
    }
    let now = v["nowMs"].as_u64().ok_or("INVALID_TIME")? / 1000;
    if u64::from(d.betting_deadline) <= now {
        return Err("INVALID_CREATION_DRAFT".into());
    }
    Ok(Creation {
        token_id: d.token_id,
        amount_nano: field(input, "amount_nano")?.into(),
        deadline: d.deadline,
        payload_hash: hex::encode(payload(v)?.repr_hash().as_slice()),
        created_event_id: None,
        refund_id: None,
        private_bet: d.private_bet.map(|b| PrivateBet {
            opponent: b.opponent,
            creator_outcome: b.creator_outcome,
            stake_nano: b.stake_nano,
            bet_id: None,
            actual_stake_nano: None,
        }),
    })
}
pub(super) fn valid(c: &Creation, e: &Entry) -> Result<()> {
    let amount = c.amount_nano.parse::<u128>().map_err(fail)?;
    if ![1, 2, 3].contains(&c.token_id)
        || amount.to_string() != c.amount_nano
        || u64::from(c.deadline) <= e.created_at
        || !hash(&c.payload_hash)
        || c.created_event_id.as_ref().is_some_and(|id| {
            !id.parse::<u64>()
                .is_ok_and(|n| n > 0 && n <= 9_007_199_254_740_991 && n.to_string() == *id)
        })
        || (e.outcome == "created") != c.created_event_id.is_some()
        || c.created_event_id.is_some() && c.refund_id.is_some()
        || c.refund_id.as_ref().is_some_and(|id| {
            !hash(id)
                || id == &e.message_id
                || e.call_id.as_ref() == Some(id)
                || amount == 0
                || e.execution != Some(true)
                || !["pending", "refunded"].contains(&e.outcome.as_str())
        })
        || e.outcome == "refunded" && c.refund_id.is_none()
        || e.outcome == "rejected"
            && e.execution != Some(false)
            && !(amount == 0 && e.execution == Some(true))
    {
        return Err("INVALID_MARKET_RECORD".into());
    }
    if let Some(b) = &c.private_bet {
        let stake = b.stake_nano.parse::<u128>().map_err(fail)?;
        if ![1, 2].contains(&b.creator_outcome)
            || stake == 0
            || stake > amount
            || stake.to_string() != b.stake_nano
            || !b.opponent.starts_with("0:")
            || !hash(&b.opponent[2..])
            || b.opponent == format!("0:{}", "0".repeat(64))
            || b.opponent == e.wallet
        {
            return Err("INVALID_MARKET_RECORD".into());
        }
        if e.outcome == "created" {
            if !b.bet_id.as_ref().is_some_and(|id| {
                id.parse::<u64>()
                    .is_ok_and(|n| n > 0 && n.to_string() == *id)
            }) || !b.actual_stake_nano.as_ref().is_some_and(|s| {
                s.parse::<u128>()
                    .is_ok_and(|n| n > 0 && n <= amount && n.to_string() == *s)
            }) {
                return Err("INVALID_MARKET_RECORD".into());
            }
        } else if b.bet_id.is_some() || b.actual_stake_nano.is_some() {
            return Err("INVALID_MARKET_RECORD".into());
        }
    }
    Ok(())
}
pub(super) fn checked_payload(v: &Value, e: &Entry, p: &tvm_types::Cell) -> Result<()> {
    let c = e.creation.as_ref().ok_or("INVALID_MARKET_RECORD")?;
    if hex::encode(p.repr_hash().as_slice()) != c.payload_hash {
        return Err("MARKET_PROOF_INVALID".into());
    }
    let decoded = contract(v, "pmAbi")?
        .decode_input(SliceData::load_cell(p.clone()).map_err(fail)?, true, false)
        .map_err(fail)?;
    let args = Detokenizer::detokenize_to_json_value(&decoded.tokens).map_err(fail)?;
    if decoded.function_name != "createEventWithBettingDeadline"
        || args["deadline"] != c.deadline.to_string()
        || args["betToken"] != c.token_id.to_string()
        || c.private_bet.is_some() && (args["wantsFee"] != false || args["category"] != "private")
        || !args["bettingDeadline"]
            .as_str()
            .and_then(|s| s.parse::<u32>().ok())
            .is_some_and(|n| u64::from(n) > e.created_at && n < c.deadline)
        || args["isPrivate"] != c.private_bet.is_some()
        || args["opponent"]
            != c.private_bet
                .as_ref()
                .map(|b| b.opponent.clone())
                .unwrap_or_else(|| format!("0:{}", "0".repeat(64)))
        || args["creatorOutcome"]
            != c.private_bet
                .as_ref()
                .map(|b| b.creator_outcome.to_string())
                .unwrap_or_else(|| "0".into())
    {
        return Err("MARKET_PROOF_INVALID".into());
    }
    Ok(())
}
pub(super) fn receipt(v: &Value, mut e: Entry, target: &Transaction) -> Result<Value> {
    let c = e.creation.as_ref().ok_or("INVALID_MARKET_RECORD")?.clone();
    let pm = contract(v, "pmAbi")?;
    let mut created = None;
    let mut rejected = false;
    let mut refund = None;
    let mut placed: Option<Value> = None;
    let mut fees = Vec::new();
    let mut expected = tvm_block::CurrencyCollection::default();
    expected
        .set_other(c.token_id, c.amount_nano.parse::<u128>().map_err(fail)?)
        .map_err(fail)?;
    for cell in outputs(target)? {
        let m = Message::construct_from_cell(cell.clone()).map_err(fail)?;
        if m.src_ref().map(ToString::to_string).as_deref() != Some(PM) || m.have_state_init() {
            return Err("MARKET_PROOF_INVALID".into());
        }
        if m.is_internal() {
            if m.dst_ref().map(ToString::to_string).as_deref() == Some(&e.wallet)
                && m.value().is_some_and(|x| !x.other.is_empty())
            {
                if refund.is_some()
                    || m.value().is_none_or(|x| {
                        let mut allowed = tvm_block::CurrencyCollection::default();
                        let amount = x
                            .other
                            .get(&c.token_id)
                            .ok()
                            .flatten()
                            .map(|n| n.to_string().parse::<u128>())
                            .transpose()
                            .ok()
                            .flatten();
                        amount.is_none_or(|n| {
                            n == 0
                                || n > c.amount_nano.parse::<u128>().unwrap_or(0)
                                || allowed.set_other(c.token_id, n).is_err()
                                || allowed.other != x.other
                        })
                    })
                {
                    return Err("MARKET_PROOF_INVALID".into());
                }
                refund = Some(cell);
            }
            continue;
        }
        if !m.is_outbound_external() {
            return Err("MARKET_PROOF_INVALID".into());
        }
        let body = SliceData::load_cell(m.body().ok_or("MARKET_PROOF_INVALID")?.into_cell())
            .map_err(fail)?;
        let decode = |name: &str| -> Result<Option<Value>> {
            pm.event(name)
                .map_err(fail)?
                .decode_input(body.clone(), false)
                .ok()
                .map(|t| Detokenizer::detokenize_to_json_value(&t).map_err(fail))
                .transpose()
        };
        if let Some(a) = decode("EventCreated")? {
            let id = field(&a, "id")?.parse::<u64>().map_err(fail)?;
            if created.is_some()
                || id == 0
                || id > 9_007_199_254_740_991
                || a["creator"] != e.wallet
                || a["isPrivate"] != c.private_bet.is_some()
                || a["deadline"] != c.deadline.to_string()
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            created = Some(id.to_string());
        } else if let Some(a) = decode("OperationRejected")? {
            if rejected || a["user"] != e.wallet {
                return Err("MARKET_PROOF_INVALID".into());
            }
            rejected = true;
        } else if let Some(a) = decode("BetPlaced")? {
            let b = c.private_bet.as_ref().ok_or("MARKET_PROOF_INVALID")?;
            let id = field(&a, "betId")?.parse::<u64>().map_err(fail)?;
            let amount = field(&a, "amount")?.parse::<u128>().map_err(fail)?;
            if placed.is_some()
                || id == 0
                || amount == 0
                || amount > c.amount_nano.parse::<u128>().map_err(fail)?
                || a["owner"] != e.wallet
                || a["outcome"] != b.creator_outcome.to_string()
                || a["poolKind"] != "1"
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            placed = Some(a);
        } else if let Some(a) = decode("MarketPaymentsV1")? {
            fees.push(a);
        } else {
            return Err("MARKET_PROOF_INVALID".into());
        }
    }
    if let Some(id) = created {
        if rejected || c.refund_id.is_some() || !executed(target)? {
            return Err("MARKET_PROOF_CONFLICT".into());
        }
        if c.private_bet.is_some() {
            let Some(p) = placed else {
                super::valid(&e)?;
                return Ok(json!({"entry":e,"follow":[]}));
            };
            if p["eventId"] != id || fees.len() > 1 || refund.is_some() {
                return Err("MARKET_PROOF_CONFLICT".into());
            }
            let amount = field(&p, "amount")?.parse::<u128>().map_err(fail)?;
            let mut fee = 0u128;
            for trace in fees {
                if trace["eventId"] != id || trace["tokenId"] != c.token_id.to_string() {
                    return Err("MARKET_PROOF_INVALID".into());
                }
                let rows = trace["payments"].as_array().ok_or("MARKET_PROOF_INVALID")?;
                if rows.len() != 1
                    || rows[0]["kind"] != "12"
                    || rows[0]["refundMode"] != "0"
                    || rows[0]["betId"] != "0"
                {
                    return Err("MARKET_PROOF_INVALID".into());
                }
                fee = field(&rows[0], "amount")?.parse::<u128>().map_err(fail)?;
                if fee == 0 {
                    return Err("MARKET_PROOF_INVALID".into());
                }
            }
            if amount.checked_add(fee) != Some(c.amount_nano.parse::<u128>().map_err(fail)?) {
                return Err("MARKET_PROOF_INVALID".into());
            }
            let b = e.creation.as_mut().unwrap().private_bet.as_mut().unwrap();
            b.bet_id = Some(field(&p, "betId")?.into());
            b.actual_stake_nano = Some(amount.to_string());
        } else if placed.is_some() {
            return Err("MARKET_PROOF_INVALID".into());
        }
        e.creation.as_mut().unwrap().created_event_id = Some(id);
        e.outcome = "created".into();
    } else if placed.is_some() {
        super::valid(&e)?;
        return Ok(json!({"entry":e,"follow":[]}));
    } else if let Some(cell) = refund {
        return finish_refund(v, e, cell, &expected);
    } else if c.amount_nano == "0" && (rejected || !executed(target)?) {
        e.outcome = "rejected".into()
    }
    super::valid(&e)?;
    Ok(json!({"entry":e,"follow":[]}))
}
