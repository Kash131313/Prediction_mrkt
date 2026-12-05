//! Fixed invitation, bet, creation, publication and resolve routes. No arbitrary destinations/methods,
//! unreviewed payments, private keys, network access or submission.
use super::*;
#[path = "market_creation.rs"]
mod creation;
#[path = "market_publication.rs"]
mod publication;
#[path = "market_resolution.rs"]
mod resolution;
#[path="market_secondary.rs"]
mod secondary;
use crate::transfer::{checked_cell, digest_id, history_probe, tx};
use serde::{Deserialize, Serialize};
use tvm_abi::{Function, ParamType, Token, Uint};
use tvm_block::{TrComputePhase, Transaction, TransactionDescr};
const PM: &str = "0:815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8";
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Payment {
    token_id: u32,
    amount_nano: String,
    outcome_index: u8,
    bet_id: Option<String>,
    refund_id: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Entry {
    message_id: String,
    body_hash: String,
    signer: String,
    wallet: String,
    event_id: String,
    expires_at: u32,
    created_at: u64,
    execution: Option<bool>,
    call_id: Option<String>,
    outcome: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    acceptance: Option<Payment>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    bet: Option<Payment>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    creation: Option<creation::Creation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    publication: Option<publication::Publication>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    resolution: Option<resolution::Resolution>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    cancellation: Option<resolution::Cancellation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    private_result: Option<resolution::PrivateResult>,
    #[serde(skip_serializing_if = "Option::is_none")]
    dispute: Option<resolution::Dispute>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    finalization: Option<resolution::Finalization>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    settlement: Option<resolution::Settlement>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    claim: Option<resolution::Claim>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    timeout: Option<resolution::Timeout>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    secondary:Option<secondary::Secondary>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    messenger:Option<String>,
}
impl Entry {
    fn currency(&self) -> Option<(u32, &str)> {
        self.secondary.as_ref().map(|s|(s.token_id,if s.action=="purchase"{s.price_nano.as_str()}else{s.fee_nano.as_str()})).or_else(||self.creation
            .as_ref()
            .map(|c| (c.token_id, c.amount_nano.as_str()))
            .or_else(|| {
                self.publication
                    .as_ref()
                    .map(|p| (p.token_id, p.amount_nano.as_str()))
            })
            .or_else(|| self.payment().map(|p| (p.token_id, p.amount_nano.as_str()))))
    }
    fn refund_id(&self) -> Option<&String> {
        if let Some(c) = &self.creation {
            c.refund_id.as_ref()
        } else if let Some(p) = &self.publication {
            p.refund_id.as_ref()
        } else {
            self.payment().and_then(|p| p.refund_id.as_ref())
        }
    }
    fn set_refund(&mut self, id: String) {
        if let Some(c) = &mut self.creation {
            c.refund_id = Some(id)
        } else if let Some(p) = &mut self.publication {
            p.refund_id = Some(id)
        } else {
            self.payment_mut().unwrap().refund_id = Some(id)
        }
    }
    fn payment(&self) -> Option<&Payment> {
        self.bet.as_ref().or(self.acceptance.as_ref())
    }
    fn payment_mut(&mut self) -> Option<&mut Payment> {
        if self.bet.is_some() {
            self.bet.as_mut()
        } else {
            self.acceptance.as_mut()
        }
    }
}
fn hash(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn valid(e: &Entry) -> Result<()> {
    let event = e.event_id.parse::<u64>().map_err(fail)?;
    if [
        e.messenger.is_some(),
        e.secondary.is_some(),
        e.bet.is_some(),
        e.acceptance.is_some(),
        e.creation.is_some(),
        e.publication.is_some(),
        e.resolution.is_some(),
        e.cancellation.is_some(),
        e.private_result.is_some(),
        e.dispute.is_some(),
        e.finalization.is_some(),
        e.settlement.is_some(),
        e.claim.is_some(),
        e.timeout.is_some(),
    ]
    .iter()
    .filter(|b| **b)
    .count()
        > 1
        || (event == 0) != (e.creation.is_some()||e.messenger.is_some())
        || event > 9_007_199_254_740_991
        || event.to_string() != e.event_id
        || !e.wallet.starts_with("0:")
        || !hash(&e.wallet[2..])
        || e.wallet == format!("0:{}", "0".repeat(64))
        || !hash(&e.signer)
        || e.signer == "0".repeat(64)
        || e.created_at == 0
        || e.created_at > u64::from(u32::MAX)
        || u64::from(e.expires_at) != e.created_at + 180
        || !(if e.messenger.is_some(){&["pending","registered","rejected"][..]}else if e.secondary.is_some(){&["pending","changed","bought","refunded","unchanged","rejected"][..]}else if e.claim.is_some() {&["pending","credited","empty","rejected"][..]}else if e.settlement.is_some() {
            &["pending", "advanced", "unchanged", "rejected"][..]
        } else if e.finalization.is_some() {
            &["pending", "finalized", "cancelled", "unchanged", "rejected"][..]
        } else if e.timeout.is_some() {
            &["pending", "cancelled", "unchanged", "rejected"][..]
        } else if e.dispute.is_some() {
            &["pending", "opened", "cancelled", "unchanged", "rejected"][..]
        } else if e.private_result.is_some() {
            &[
                "pending",
                "proposed",
                "cooling",
                "resolved",
                "cancelled",
                "unchanged",
                "rejected",
            ][..]
        } else if e.cancellation.is_some() {
            &["pending", "cancelled", "unchanged", "rejected"][..]
        } else if e.resolution.is_some() {
            &["pending", "announced", "cancelled", "unchanged", "rejected"][..]
        } else if e.publication.is_some() {
            &["pending", "approved", "refunded", "rejected"][..]
        } else if e.creation.is_some() {
            &["pending", "created", "refunded", "rejected"][..]
        } else if e.payment().is_some() {
            &["pending", "accepted", "refunded", "rejected"][..]
        } else {
            &["pending", "declined", "rejected"][..]
        })
        .contains(&e.outcome.as_str())
        || e.call_id
            .as_ref()
            .is_some_and(|id| !hash(id) || id == &e.message_id)
        || (e.execution == Some(true)) != e.call_id.is_some()
        || e.execution.is_none() && e.outcome != "pending"
        || e.execution == Some(false) && e.outcome != "rejected"
        || [
            "registered",
            "credited",
            "empty",
            "advanced",
            "finalized",
            "opened",
            "declined",
            "accepted",
            "created",
            "refunded",
            "approved",
            "announced",
            "proposed",
            "cooling",
            "resolved",
            "cancelled",
            "unchanged",
        ]
        .contains(&e.outcome.as_str())
            && e.execution != Some(true)
    {
        return Err("INVALID_MARKET_RECORD".into());
    }
    if let Some(key)=&e.messenger{if !hash(key)||key==&"0".repeat(64){return Err("INVALID_MARKET_RECORD".into());}}
    if let Some(c)=&e.claim {resolution::valid_claim(c)?;}
    if let Some(b) = &e.settlement {
        resolution::valid_settlement(b, e)?;
    }
    if let Some(f) = &e.finalization {
        resolution::valid_finalization(f, e)?;
    }
    if let Some(t) = &e.timeout {
        resolution::valid_timeout(t, e)?;
    }
    if let Some(s)=&e.secondary{secondary::valid(s,e)?;}
    if let Some(d) = &e.dispute {
        resolution::valid_dispute(d, e)?;
    }
    if let Some(p) = &e.private_result {
        resolution::valid_private(p, e)?;
    }
    if let Some(c) = &e.cancellation {
        resolution::valid_cancellation(c, e)?;
    }
    if let Some(r) = &e.resolution {
        resolution::valid(r, e)?;
    }
    if let Some(c) = &e.creation {
        creation::valid(c, e)?;
    }
    if let Some(p) = &e.publication {
        publication::valid(p, e)?;
    }
    if let Some(a) = e.payment() {
        let amount = a.amount_nano.parse::<u128>().map_err(fail)?;
        let bet_valid = a.bet_id.as_ref().is_none_or(|id| {
            id.parse::<u64>()
                .is_ok_and(|n| n > 0 && n.to_string() == *id)
        });
        if ![1, 2, 3].contains(&a.token_id)
            || amount == 0
            || amount.to_string() != a.amount_nano
            || ![1, 2].contains(&a.outcome_index)
            || !bet_valid
            || a.bet_id.is_some() && (e.outcome != "accepted" || a.refund_id.is_some())
            || a.refund_id.as_ref().is_some_and(|id| {
                !hash(id) || id == &e.message_id || e.call_id.as_ref() == Some(id)
            })
            || a.refund_id.is_some()
                && (e.execution != Some(true)
                    || !["pending", "refunded"].contains(&e.outcome.as_str()))
            || e.outcome == "accepted" && a.bet_id.is_none()
            || e.outcome == "refunded" && a.refund_id.is_none()
            || e.outcome == "rejected" && e.execution != Some(false)
        {
            return Err("INVALID_MARKET_RECORD".into());
        }
    }
    Ok(())
}
fn entry(v: &Value) -> Result<Entry> {
    if v["entry"]["creation"]
        .get("private_bet")
        .is_some_and(Value::is_null)
    {
        return Err("INVALID_MARKET_RECORD".into());
    }
    if [
        "messenger",
        "secondary",
        "acceptance",
        "bet",
        "publication",
        "resolution",
        "cancellation",
        "private_result",
        "dispute",
        "finalization",
        "settlement",
        "claim",
        "timeout",
    ]
    .iter()
    .any(|k| v["entry"].get(k).is_some_and(Value::is_null))
    {
        return Err("INVALID_MARKET_RECORD".into());
    }
    let e: Entry = serde_json::from_value(v["entry"].clone()).map_err(fail)?;
    valid(&e)?;
    if !hash(&e.message_id) || !hash(&e.body_hash) {
        return Err("INVALID_MARKET_RECORD".into());
    }
    Ok(e)
}
fn draft(v: &Value) -> Result<Entry> {
    let now = v["nowMs"]
        .as_u64()
        .filter(|n| *n > 0 && *n <= 9_007_199_254_740_991)
        .ok_or("INVALID_TIME")?;
    let e = Entry {
        message_id: String::new(),
        body_hash: String::new(),
        signer: field(v, "publicKey")?.into(),
        wallet: field(v, "address")?.into(),
        event_id: field(v, "eventId")?.into(),
        expires_at: u32::try_from(now / 1000 + 180).map_err(fail)?,
        created_at: now / 1000,
        execution: None,
        call_id: None,
        outcome: "pending".into(),
        messenger:v.get("messenger").map(|s|s.as_str().map(str::to_string).ok_or("INVALID_MARKET_RECORD")).transpose()?,
        secondary:v.get("secondary").map(|s|serde_json::from_value(s.clone()).map_err(fail)).transpose()?,
        claim: v.get("claim").map(|c|serde_json::from_value(c.clone()).map_err(fail)).transpose()?,
        settlement: v
            .get("settlement")
            .map(|b| serde_json::from_value(b.clone()).map_err(fail))
            .transpose()?,
        finalization: v
            .get("finalization")
            .map(|f| serde_json::from_value(f.clone()).map_err(fail))
            .transpose()?,
        timeout: v
            .get("timeout")
            .map(|t| serde_json::from_value(t.clone()).map_err(fail))
            .transpose()?,
        dispute: v
            .get("dispute")
            .map(|d| serde_json::from_value(d.clone()).map_err(fail))
            .transpose()?,
        private_result: v
            .get("private_result")
            .map(|p| serde_json::from_value(p.clone()).map_err(fail))
            .transpose()?,
        cancellation: v
            .get("cancellation")
            .map(|c| serde_json::from_value(c.clone()).map_err(fail))
            .transpose()?,
        resolution: v
            .get("resolution")
            .map(|r| serde_json::from_value(r.clone()).map_err(fail))
            .transpose()?,
        publication: v
            .get("publication")
            .map(|p| serde_json::from_value(p.clone()).map_err(fail))
            .transpose()?,
        acceptance: v
            .get("acceptance")
            .map(|a| serde_json::from_value(a.clone()).map_err(fail))
            .transpose()?,
        creation: if v.get("creation").is_some() {
            Some(creation::draft(v)?)
        } else {
            None
        },
        bet: v
            .get("bet")
            .map(|a| serde_json::from_value(a.clone()).map_err(fail))
            .transpose()?,
    };
    valid(&e)?;
    Ok(e)
}
fn payload(v: &Value, e: &Entry) -> Result<tvm_types::Cell> {
    if let Some(key)=&e.messenger{return contract(v,"pmAbi")?.function("setMessengerKey").map_err(fail)?.encode_input(&Default::default(),&[Token::new("pubKey",TokenValue::Uint(Uint{number:num_bigint::BigUint::from_bytes_be(&hex::decode(key).map_err(fail)?),size:256}))],true,None,None).map_err(fail)?.into_cell().map_err(fail);}
    if e.secondary.is_some(){return secondary::payload(v,e);}
    if e.creation.is_some() { return creation::payload(v); }
    if let Some(c)=&e.claim {
        return contract(v,"pmAbi")?.function("claimPosition").map_err(fail)?.encode_input(&Default::default(),&[Token::new("betId",TokenValue::Uint(Uint::new(c.bet_id.parse::<u128>().map_err(fail)?,64)))],true,None,None).map_err(fail)?.into_cell().map_err(fail);
    }
    let mut input = vec![Token::new(
        "eventId",
        TokenValue::Uint(Uint::new(e.event_id.parse::<u128>().map_err(fail)?, 64)),
    )];
    let method = if e.settlement.is_some() {
        "continueAutoSettlement"
    } else if e.finalization.is_some() {
        "finalizeEvent"
    } else if let Some(t) = &e.timeout {
        if t.expected_mode == 2 {
            "continueAutoSettlement"
        } else {
            "triggerTimeout"
        }
    } else if let Some(d) = &e.dispute {
        if d.private_result {
            "disputePrivateResult"
        } else {
            input.push(Token::new("comment", TokenValue::String(String::new())));
            "openDispute"
        }
    } else if let Some(p) = &e.private_result {
        input.push(Token::new(
            "winner",
            TokenValue::Uint(Uint::new(p.winner as u128, 8)),
        ));
        if p.confirm {
            "confirmPrivateResult"
        } else {
            "proposePrivateResult"
        }
    } else if e.cancellation.is_some() {
        "cancelEvent"
    } else if let Some(r) = &e.resolution {
        input.push(Token::new(
            "winner",
            TokenValue::Uint(Uint::new(r.winner as u128, 8)),
        ));
        "resolveEvent"
    } else if let Some(bet) = &e.bet {
        input.push(Token::new(
            "outcomeIndex",
            TokenValue::Uint(Uint::new(u128::from(bet.outcome_index), 8)),
        ));
        "placeBet"
    } else if e.publication.is_some() {
        "requestPublication"
    } else if e.acceptance.is_some() {
        "acceptInvitation"
    } else {
        "rejectInvitation"
    };
    contract(v, "pmAbi")?
        .function(method)
        .map_err(fail)?
        .encode_input(&HashMap::new(), &input, true, None, None)
        .map_err(fail)?
        .into_cell()
        .map_err(fail)
}
fn input(v: &Value, e: &Entry) -> Result<(&'static str, Vec<Token>)> {
    Ok(("execute", execute_input(e, payload(v, e)?)?))
}
fn execute_input(e: &Entry, payload: tvm_types::Cell) -> Result<Vec<Token>> {
    let mut currencies = std::collections::BTreeMap::new();
    if let Some((token, amount)) = e.currency() {
        let n = amount.parse::<u128>().map_err(fail)?;
        if n > 0 {
            currencies.insert(
                token.to_string(),
                TokenValue::VarUint(32, num_bigint::BigUint::from(n)),
            );
        }
    }
    Ok(vec![
        Token::new("dest", TokenValue::Address(PM.parse().map_err(fail)?)),
        Token::new("value", TokenValue::Uint(Uint::new(1_000_000, 128))),
        Token::new("payload", TokenValue::Cell(payload)),
        Token::new("bounce", TokenValue::Bool(true)),
        Token::new(
            "cc",
            TokenValue::Map(ParamType::Uint(32), ParamType::VarUint(32), currencies),
        ),
    ])
}
fn unsigned(v: &Value, e: &Entry) -> Result<(tvm_types::BuilderData, Vec<u8>)> {
    let abi = contract(v, "abi")?;
    let (method, input) = input(v, e)?;
    let function = abi.function(method).map_err(fail)?;
    let key: [u8; 32] = hex::decode(&e.signer)
        .map_err(fail)?
        .try_into()
        .map_err(|_| "INVALID_PUBLIC_KEY")?;
    let mut header = HashMap::new();
    header.insert("pubkey".into(), TokenValue::PublicKey(Some(key)));
    header.insert(
        "time".into(),
        TokenValue::Time(v["nowMs"].as_u64().ok_or("INVALID_TIME")?),
    );
    header.insert("expire".into(), TokenValue::Expire(e.expires_at));
    let (body, hash) = function
        .create_unsigned_call(
            &header,
            &input,
            false,
            true,
            Some(e.wallet.parse().map_err(fail)?),
        )
        .map_err(fail)?;
    Ok((body, hash.to_vec()))
}
pub fn prepare(v: &Value) -> Result<Value> {
    if v.get("messenger").is_some() { return Err("UNSUPPORTED_OPERATION".into()); }
    let e = draft(v)?;
    let (_, hash) = unsigned(v, &e)?;
    let mut result = json!({"hashToSign":hex::encode(hash),"expiresAt":e.expires_at});
    if let Some(c) = e.creation {
        result["payloadHash"] = json!(c.payload_hash)
    }
    Ok(result)
}
pub fn attach(v: &Value) -> Result<Value> {
    if v.get("messenger").is_some() { return Err("UNSUPPORTED_OPERATION".into()); }
    let mut e = draft(v)?;
    let (body, hash) = unsigned(v, &e)?;
    let key: [u8; 32] = hex::decode(&e.signer)
        .map_err(fail)?
        .try_into()
        .map_err(|_| "INVALID_PUBLIC_KEY")?;
    let signature: [u8; 64] = hex::decode(field(v, "signature")?)
        .map_err(fail)?
        .try_into()
        .map_err(|_| "INVALID_SIGNATURE")?;
    ed25519_dalek::VerifyingKey::from_bytes(&key)
        .map_err(fail)?
        .verify_strict(&hash, &ed25519_dalek::Signature::from_bytes(&signature))
        .map_err(|_| "INVALID_SIGNATURE")?;
    let abi = contract(v, "abi")?;
    let body = Function::fill_sign(abi.version(), Some(&signature), Some(&key), body)
        .map_err(fail)?
        .into_cell()
        .map_err(fail)?;
    e.body_hash = hex::encode(body.repr_hash().as_slice());
    let mut msg = Message::with_ext_in_header(ExternalInboundMessageHeader {
        dst: e.wallet.parse().map_err(fail)?,
        ..Default::default()
    });
    msg.set_body(SliceData::load_cell(body).map_err(fail)?);
    let root = msg.serialize().map_err(fail)?;
    e.message_id = hex::encode(root.repr_hash().as_slice());
    valid(&e)?;
    signed(v, &root, &e, &abi)?;
    Ok(json!({"entry":e,"body":STANDARD.encode(write_boc(&root).map_err(fail)?)}))
}
fn signed(v: &Value, root: &tvm_types::Cell, e: &Entry, abi: &Contract) -> Result<()> {
    let msg = Message::construct_from_cell(root.clone()).map_err(fail)?;
    if !msg.is_inbound_external()
        || msg.dst_ref().map(ToString::to_string).as_deref() != Some(&e.wallet)
    {
        return Err("MARKET_PROOF_INVALID".into());
    }
    let body = SliceData::load_cell(msg.body().ok_or("MARKET_PROOF_INVALID")?.into_cell())
        .map_err(fail)?;
    if hex::encode(body.cell().repr_hash().as_slice()) != e.body_hash {
        return Err("MARKET_PROOF_INVALID".into());
    }
    let decoded = abi.decode_input(body.clone(), false, false).map_err(fail)?;
    let (method, input) = if e.creation.is_some() {
        let p = decoded
            .tokens
            .iter()
            .find_map(|t| {
                if t.name == "payload" {
                    if let TokenValue::Cell(c) = &t.value {
                        Some(c.clone())
                    } else {
                        None
                    }
                } else {
                    None
                }
            })
            .ok_or("MARKET_PROOF_INVALID")?;
        creation::checked_payload(v, e, &p)?;
        ("execute", execute_input(e, p)?)
    } else {
        input(v, e)?
    };
    if decoded.function_name != method || decoded.tokens != input {
        return Err("MARKET_PROOF_INVALID".into());
    }
    let (headers, _, _) =
        Function::decode_header(abi.version(), body.clone(), abi.header(), false).map_err(fail)?;
    let key = headers
        .iter()
        .find_map(|t| match &t.value {
            TokenValue::PublicKey(Some(k)) if t.name == "pubkey" => Some(*k),
            _ => None,
        })
        .ok_or("MARKET_PROOF_INVALID")?;
    let expire = headers
        .iter()
        .find_map(|t| match t.value {
            TokenValue::Expire(n) if t.name == "expire" => Some(n),
            _ => None,
        })
        .ok_or("MARKET_PROOF_INVALID")?;
    let time = headers
        .iter()
        .find_map(|t| match t.value {
            TokenValue::Time(n) if t.name == "time" => Some(n / 1000),
            _ => None,
        })
        .ok_or("MARKET_PROOF_INVALID")?;
    if hex::encode(key) != e.signer || expire != e.expires_at || time != e.created_at {
        return Err("MARKET_PROOF_INVALID".into());
    }
    let (signature, data) =
        Function::get_signature_data(abi.version(), body, Some(e.wallet.parse().map_err(fail)?))
            .map_err(fail)?;
    ed25519_dalek::VerifyingKey::from_bytes(&key)
        .map_err(fail)?
        .verify_strict(
            &data,
            &ed25519_dalek::Signature::from_slice(&signature).map_err(fail)?,
        )
        .map_err(|_| "MARKET_PROOF_INVALID")?;
    Ok(())
}

fn outputs(source: &Transaction) -> Result<Vec<tvm_types::Cell>> {
    let mut cells = Vec::new();
    source
        .out_msgs
        .iterate_slices(|mut value| {
            cells.push(value.checked_drain_reference()?);
            Ok(cells.len() <= 512)
        })
        .map_err(fail)?;
    if cells.len() > 512 {
        return Err("MARKET_PROOF_INVALID".into());
    }
    Ok(cells)
}
fn executed(source: &Transaction) -> Result<bool> {
    let TransactionDescr::Ordinary(d) = source.read_description().map_err(fail)? else {
        return Err("MARKET_PROOF_INVALID".into());
    };
    Ok(!d.aborted
        && matches!(&d.compute_ph, TrComputePhase::Vm(vm) if vm.success)
        && d.action
            .as_ref()
            .is_none_or(|a| a.success && a.valid && a.result_code == 0))
}
pub fn receipt(v: &Value) -> Result<Value> {
    let mut e = entry(v)?;
    let root = checked_cell(&v["message"])?;
    if digest_id(&v["message"])? != e.message_id {
        return Err("MARKET_PROOF_INVALID".into());
    }
    signed(v, &root, &e, &contract(v, "abi")?)?;
    let source = tx(&v["message"]["dst_transaction"], &root, &e.wallet)?;
    let out = outputs(&source)?;
    if !executed(&source)? {
        if !out.is_empty() || e.execution.is_some() {
            return Err("MARKET_PROOF_INVALID".into());
        }
        e.execution = Some(false);
        e.outcome = "rejected".into();
        return Ok(json!({"entry":e,"follow":[]}));
    }
    let expected_payload = if let Some(c) = &e.creation {
        c.payload_hash.clone()
    } else {
        hex::encode(payload(v, &e)?.repr_hash().as_slice())
    };
    let mut call = None;
    for c in out {
        let m = Message::construct_from_cell(c.clone()).map_err(fail)?;
        if m.src_ref().map(ToString::to_string).as_deref() != Some(&e.wallet) || m.have_state_init()
        {
            return Err("MARKET_PROOF_INVALID".into());
        }
        if m.is_outbound_external() {
            continue;
        }
        let h = m.int_header().ok_or("MARKET_PROOF_INVALID")?;
        if h.bounced {
            return Err("MARKET_PROOF_INVALID".into());
        }
        if m.dst_ref().map(ToString::to_string).as_deref() == Some(PM) {
            let mut expected = tvm_block::CurrencyCollection::default();
            if let Some((token, amount)) = e.currency() {
                expected.set_other(token,amount.parse::<u128>().map_err(fail)?).map_err(fail)?;
            }
            let empty_zero=e.currency().is_some_and(|(_,amount)|amount=="0")&&h.value.other.is_empty();
            if (h.value.other != expected.other&&!empty_zero)
                || call.is_some()
                || !h.bounce
                || m.body().is_none_or(|b| {
                    hex::encode(b.into_cell().repr_hash().as_slice()) != expected_payload
                })
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            call = Some(c);
        } else if !h.value.other.is_empty() {
            return Err("MARKET_PROOF_INVALID".into());
        }
    }
    let call = call.ok_or("MARKET_PROOF_INVALID")?;
    let call_id = hex::encode(call.repr_hash().as_slice());
    if e.execution == Some(false) || e.call_id.as_ref().is_some_and(|id| id != &call_id) {
        return Err("MARKET_PROOF_CONFLICT".into());
    }
    e.execution = Some(true);
    e.call_id = Some(call_id.clone());
    let replies = v["calls"].as_array().ok_or("MARKET_PROOF_INVALID")?;
    if replies.len() > 1 {
        return Err("MARKET_PROOF_INVALID".into());
    }
    let Some(reply) = replies.first().filter(|r| !r.is_null()) else {
        return Ok(json!({"entry":e,"follow":[call_id]}));
    };
    if digest_id(reply)? != call_id || checked_cell(reply)?.repr_hash() != call.repr_hash() {
        return Err("MARKET_PROOF_INVALID".into());
    }
    let target = tx(&reply["dst_transaction"], &call, PM)?;
    if let Some(key)=e.messenger.clone(){
        if !executed(&target)?{e.outcome="rejected".into();return Ok(json!({"entry":e,"follow":[]}));}
        let pm=contract(v,"pmAbi")?;let mut found=false;
        for c in outputs(&target)?{let m=Message::construct_from_cell(c).map_err(fail)?;if m.src_ref().map(ToString::to_string).as_deref()!=Some(PM)||m.have_state_init(){return Err("MARKET_PROOF_INVALID".into());}if m.is_internal(){if !m.value().is_some_and(|v|v.other.is_empty()){return Err("MARKET_PROOF_INVALID".into());}continue;}if !m.is_outbound_external(){return Err("MARKET_PROOF_INVALID".into());}let body=SliceData::load_cell(m.body().ok_or("MARKET_PROOF_INVALID")?.into_cell()).map_err(fail)?;if let Ok(tokens)=pm.event("MessengerKeyUpdated").map_err(fail)?.decode_input(body,false){let values=Detokenizer::detokenize_to_json_value(&tokens).map_err(fail)?;let n=values["pubKey"].as_str().ok_or("MARKET_PROOF_INVALID")?;let n=if let Some(v)=n.strip_prefix("0x"){num_bigint::BigUint::parse_bytes(v.as_bytes(),16)}else{num_bigint::BigUint::parse_bytes(n.as_bytes(),10)}.ok_or("MARKET_PROOF_INVALID")?;let updated=values["updatedAt"].as_str().and_then(|s|s.parse::<u64>().ok()).ok_or("MARKET_PROOF_INVALID")?;if found||values["user"]!=e.wallet||format!("{:064x}",n)!=key||updated<e.created_at||updated>u32::MAX as u64{return Err("MARKET_PROOF_INVALID".into());}found=true;}}
        if found{e.outcome="registered".into();}valid(&e)?;return Ok(json!({"entry":e,"follow":[]}));
    }
    if e.secondary.is_some(){return secondary::receipt(v,e,&target);}
    if e.claim.is_some() || e.settlement.is_some()
        || e.finalization.is_some()
        || e.timeout.is_some()
        || e.dispute.is_some()
        || e.resolution.is_some()
        || e.cancellation.is_some()
        || e.private_result.is_some()
    {
        return resolution::receipt(v, e, &target);
    }
    if e.creation.is_some() {
        return creation::receipt(v, e, &target);
    }
    if e.publication.is_some() {
        return publication::receipt(v, e, &target);
    }
    if e.payment().is_some() {
        return payment_receipt(v, e, &target);
    }
    if !executed(&target)? {
        e.outcome = "rejected".into();
        return Ok(json!({"entry":e,"follow":[]}));
    }
    let pm = contract(v, "pmAbi")?;
    let mut declined = false;
    let mut cancelled = false;
    for c in outputs(&target)? {
        let m = Message::construct_from_cell(c).map_err(fail)?;
        if m.src_ref().map(ToString::to_string).as_deref() != Some(PM) || m.have_state_init() {
            return Err("MARKET_PROOF_INVALID".into());
        }
        if m.is_internal() {
            if !m.value().is_some_and(|b| b.other.is_empty()) {
                return Err("MARKET_PROOF_INVALID".into());
            }
            continue;
        }
        if !m.is_outbound_external() {
            return Err("MARKET_PROOF_INVALID".into());
        }
        let body = SliceData::load_cell(m.body().ok_or("MARKET_PROOF_INVALID")?.into_cell())
            .map_err(fail)?;
        if let Ok(tokens) = pm
            .event("InvitationRejected")
            .map_err(fail)?
            .decode_input(body.clone(), false)
        {
            let values = Detokenizer::detokenize_to_json_value(&tokens).map_err(fail)?;
            if declined || values["id"] != e.event_id || values["opponent"] != e.wallet {
                return Err("MARKET_PROOF_INVALID".into());
            }
            declined = true;
        } else if let Ok(tokens) = pm
            .event("EventCancelled")
            .map_err(fail)?
            .decode_input(body, false)
        {
            let values = Detokenizer::detokenize_to_json_value(&tokens).map_err(fail)?;
            if cancelled || values["eventId"] != e.event_id || values["refundMode"] != "4" {
                return Err("MARKET_PROOF_INVALID".into());
            }
            cancelled = true;
        } else {
            return Err("MARKET_PROOF_INVALID".into());
        }
    }
    if declined && cancelled {
        e.outcome = "declined".into();
    }
    valid(&e)?;
    Ok(json!({"entry":e,"follow":[]}))
}
fn payment_receipt(v: &Value, mut e: Entry, target: &Transaction) -> Result<Value> {
    let public = e.bet.is_some();
    let a = e.payment().ok_or("INVALID_MARKET_RECORD")?.clone();
    let mut expected = tvm_block::CurrencyCollection::default();
    expected
        .set_other(a.token_id, a.amount_nano.parse::<u128>().map_err(fail)?)
        .map_err(fail)?;
    let pm = contract(v, "pmAbi")?;
    let mut placed: Option<String> = None;
    let mut accepted = false;
    let mut rejected = false;
    let mut cancelled = false;
    let mut refund: Option<tvm_types::Cell> = None;
    for cell in outputs(target)? {
        let m = Message::construct_from_cell(cell.clone()).map_err(fail)?;
        if m.src_ref().map(ToString::to_string).as_deref() != Some(PM) || m.have_state_init() {
            return Err("MARKET_PROOF_INVALID".into());
        }
        if m.is_internal() {
            if m.dst_ref().map(ToString::to_string).as_deref() == Some(&e.wallet)
                && m.value().is_some_and(|b| !b.other.is_empty())
            {
                if refund.is_some() || m.value().is_none_or(|b| b.other != expected.other) {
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
            Ok(pm
                .event(name)
                .map_err(fail)?
                .decode_input(body.clone(), false)
                .ok()
                .map(|tokens| Detokenizer::detokenize_to_json_value(&tokens).map_err(fail))
                .transpose()?)
        };
        if let Some(values) = decode("BetPlaced")? {
            let id = field(&values, "betId")?.parse::<u64>().map_err(fail)?;
            if placed.is_some()
                || id == 0
                || values["eventId"] != e.event_id
                || values["owner"] != e.wallet
                || values["outcome"] != a.outcome_index.to_string()
                || values["amount"] != a.amount_nano
                || values["poolKind"] != if public { "2" } else { "1" }
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            placed = Some(id.to_string());
        } else if let Some(values) = decode("InvitationAccepted")? {
            if public
                || accepted
                || values["id"] != e.event_id
                || values["opponent"] != e.wallet
                || values["stake"] != a.amount_nano
            {
                return Err("MARKET_PROOF_INVALID".into());
            }
            accepted = true;
        } else if let Some(values) = decode("OperationRejected")? {
            if rejected || values["user"] != e.wallet {
                return Err("MARKET_PROOF_INVALID".into());
            }
            rejected = true;
        } else if let Some(values) = decode("EventCancelled")? {
            if values["eventId"] == e.event_id {
                cancelled = true;
            }
        }
        // PM5 may settle creator deposits/old positions on an expired invitation.
        // Those ancillary events are not evidence of this user's paid action.
    }
    if let Some(id) = placed {
        if (public || accepted)
            && !rejected
            && !cancelled
            && refund.is_none()
            && a.refund_id.is_none()
            && executed(target)?
        {
            e.payment_mut().unwrap().bet_id = Some(id);
            e.outcome = "accepted".into();
        }
    } else if !accepted {
        if let Some(cell) = refund {
            return finish_refund(v, e, cell, &expected);
        }
    }
    valid(&e)?;
    Ok(json!({"entry":e,"follow":[]}))
}
fn finish_refund(
    v: &Value,
    mut e: Entry,
    cell: tvm_types::Cell,
    expected: &tvm_block::CurrencyCollection,
) -> Result<Value> {
    let payment = Message::construct_from_cell(cell.clone()).map_err(fail)?;
    if payment
        .value()
        .is_none_or(|value| value.other != expected.other)
    {
        return Err("MARKET_PROOF_INVALID".into());
    }
    let refund_id = hex::encode(cell.repr_hash().as_slice());
    if e.refund_id().is_some_and(|id| id != &refund_id) {
        return Err("MARKET_PROOF_CONFLICT".into());
    }
    e.set_refund(refund_id.clone());
    let replies = v["refunds"].as_array().ok_or("MARKET_PROOF_INVALID")?;
    if replies.len() > 1 {
        return Err("MARKET_PROOF_INVALID".into());
    }
    let Some(reply) = replies.first().filter(|r| !r.is_null()) else {
        valid(&e)?;
        return Ok(json!({"entry":e,"follow":[refund_id]}));
    };
    if digest_id(reply)? != refund_id || checked_cell(reply)?.repr_hash() != cell.repr_hash() {
        return Err("MARKET_PROOF_INVALID".into());
    }
    let credited = tx(&reply["dst_transaction"], &cell, &e.wallet)?;
    let TransactionDescr::Ordinary(d) = credited.read_description().map_err(fail)? else {
        return Err("MARKET_PROOF_INVALID".into());
    };
    if d.bounce.is_none()
        && d.credit_ph
            .as_ref()
            .is_some_and(|credit| credit.credit.other == expected.other)
    {
        e.outcome = "refunded".into();
    }
    valid(&e)?;
    Ok(json!({"entry":e,"follow":[]}))
}
pub fn history(v: &Value) -> Result<Value> {
    let mut e = entry(v)?;
    let proof = history_probe(v, &e.wallet, &e.message_id, e.created_at, e.expires_at)?;
    if proof["state"] == "absent" {
        if e.execution.is_some() || e.outcome != "pending" {
            return Err("MARKET_PROOF_CONFLICT".into());
        }
        e.execution = Some(false);
        e.outcome = "rejected".into();
        return Ok(json!({"state":"absent","entry":e}));
    }
    Ok(proof)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use tvm_block::{
        AccountStatus, CurrencyCollection, ExtOutMessageHeader, InternalMessageHeader,
        MsgAddressExt, TrComputePhaseVm, TransactionDescrOrdinary,
    };
    use tvm_types::{BuilderData, IBitstring};
    pub(super) const WALLET: &str =
        "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    pub(super) const ABI: &str =
        include_str!("../../../contracts/PrivateNoteV3.abi.json");
    pub(super) const PM_ABI: &str =
        include_str!("../../../contracts/PredictionMarketV5.abi.json");
    pub(super) fn json_cell(c: &tvm_types::Cell) -> Value {
        json!({"id":hex::encode(c.repr_hash().as_slice()),"boc":STANDARD.encode(write_boc(c).unwrap())})
    }
    pub(super) fn transaction(
        message: &Message,
        account: &str,
        success: bool,
        outputs: &[Message],
    ) -> Value {
        let mut t = Transaction::with_address_and_status(
            SliceData::from_string(&account[2..]).unwrap(),
            AccountStatus::AccStateActive,
        );
        t.write_in_msg(Some(message)).unwrap();
        t.write_description(&TransactionDescr::Ordinary(TransactionDescrOrdinary {
            aborted: !success,
            compute_ph: TrComputePhase::Vm(TrComputePhaseVm {
                success,
                ..Default::default()
            }),
            ..Default::default()
        }))
        .unwrap();
        for m in outputs {
            t.add_out_message(m).unwrap();
        }
        let mut value = json_cell(&t.serialize().unwrap());
        value["status_name"] = json!("Finalized");
        value
    }
    fn signal(name: &str, event_id: u64, wallet: &str, refund: u128) -> Message {
        let abi = Contract::load(PM_ABI.as_bytes()).unwrap();
        let event = abi.event(name).unwrap();
        let values = if name == "InvitationRejected" {
            vec![
                Token::new("id", TokenValue::Uint(Uint::new(event_id as u128, 64))),
                Token::new("opponent", TokenValue::Address(wallet.parse().unwrap())),
            ]
        } else {
            vec![
                Token::new("eventId", TokenValue::Uint(Uint::new(event_id as u128, 64))),
                Token::new("refundMode", TokenValue::Uint(Uint::new(refund, 8))),
            ]
        };
        let mut prefix = BuilderData::new();
        prefix.append_u32(event.get_id()).unwrap();
        let body =
            TokenValue::pack_values_into_chain(&values, vec![prefix.into()], &event.abi_version)
                .unwrap()
                .into_cell()
                .unwrap();
        let mut msg = Message::with_ext_out_header(ExtOutMessageHeader::with_addresses(
            PM.parse().unwrap(),
            MsgAddressExt::AddrNone,
        ));
        msg.set_body(SliceData::load_cell(body).unwrap());
        msg
    }
    fn fixture(variant: &str) -> Value {
        // Public BIP39 "abandon ... about" test vector, never a real wallet.
        let seed: [u8; 32] =
            hex::decode("5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc1")
                .unwrap()
                .try_into()
                .unwrap();
        let key = SigningKey::from_bytes(&seed);
        let mut request = json!({"abi":ABI,"pmAbi":PM_ABI,"nowMs":1800000000123u64,"eventId":"73","address":WALLET,"publicKey":hex::encode(key.verifying_key().to_bytes())});
        let unsigned = prepare(&request).unwrap();
        request["signature"] = json!(hex::encode(
            key.sign(&hex::decode(unsigned["hashToSign"].as_str().unwrap()).unwrap())
                .to_bytes()
        ));
        let prepared = attach(&request).unwrap();
        let e: Entry = serde_json::from_value(prepared["entry"].clone()).unwrap();
        let root = cell(prepared["body"].as_str().unwrap()).unwrap();
        let external = Message::construct_from_cell(root.clone()).unwrap();
        let mut header = InternalMessageHeader::with_addresses(
            WALLET.parse().unwrap(),
            PM.parse().unwrap(),
            CurrencyCollection::with_grams(1_000_000),
        );
        header.bounce = true;
        if variant == "cc" {
            header.value.set_other(1, 1).unwrap();
        }
        let mut call = Message::with_int_header(header);
        call.set_body(SliceData::load_cell(payload(&request, &e).unwrap()).unwrap());
        let mut signals = vec![
            signal(
                "InvitationRejected",
                if variant == "event" { 74 } else { 73 },
                if variant == "owner" { PM } else { WALLET },
                4,
            ),
            signal(
                "EventCancelled",
                73,
                WALLET,
                if variant == "refund" { 1 } else { 4 },
            ),
        ];
        if variant == "missing" {
            signals.pop();
        }
        if variant == "duplicate" {
            signals.push(signals[0].clone());
        }
        if variant == "reverse" {
            signals.reverse();
        }
        let mut source = json_cell(&root);
        source["dst_transaction"] = transaction(
            &external,
            WALLET,
            variant != "wallet-failed",
            if variant == "wallet-failed" {
                &[]
            } else {
                std::slice::from_ref(&call)
            },
        );
        let mut target = json_cell(&call.serialize().unwrap());
        target["dst_transaction"] = transaction(&call, PM, variant != "pm-failed", &signals);
        if variant == "preliminary" {
            target["dst_transaction"]["status_name"] = json!("Preliminary");
        }
        json!({"abi":ABI,"pmAbi":PM_ABI,"entry":e,"message":source,"calls":[target]})
    }
    #[test]
    fn real_abi_signed_route_and_two_raw_transactions_prove_invitation_rejection() {
        for variant in ["ok", "reverse", "missing", "wallet-failed", "pm-failed"] {
            let fixture = fixture(variant);
            let result = receipt(&fixture).unwrap_or_else(|error| panic!("{variant}: {error}"));
            assert_eq!(
                result["entry"]["outcome"],
                if variant == "missing" {
                    "pending"
                } else if variant.ends_with("failed") {
                    "rejected"
                } else {
                    "declined"
                },
                "{variant}"
            );
        }
        let mut source = fixture("ok");
        source["calls"] = json!([]);
        let result = receipt(&source).unwrap();
        assert_eq!(result["entry"]["execution"], true);
        assert_eq!(result["entry"]["outcome"], "pending");
        assert_eq!(result["follow"].as_array().unwrap().len(), 1);
    }
    #[test]
    fn changed_payload_owner_events_currency_or_finality_cannot_prove_success() {
        for variant in ["cc", "event", "owner", "refund", "duplicate", "preliminary"] {
            assert!(receipt(&fixture(variant)).is_err(), "{variant}");
        }
        for key in ["event_id", "body_hash", "signer", "wallet"] {
            let mut v = fixture("ok");
            v["entry"][key] = json!(if key == "event_id" {
                "74".into()
            } else if key == "wallet" {
                PM.into()
            } else {
                "f".repeat(64)
            });
            assert!(receipt(&v).is_err(), "{key}");
        }
    }
    #[test]
    fn strict_entry_validation_and_optional_public_fixture_export() {
        for change in 0..7 {
            let mut v = fixture("ok");
            match change {
                0 => v["entry"]["created_at"] = json!(u64::MAX),
                1 => v["entry"]["event_id"] = json!("01"),
                2 => v["entry"]["expires_at"] = json!(1),
                3 => v["entry"]["call_id"] = json!("c".repeat(64)),
                4 => v["entry"]["execution"] = json!(true),
                5 => v["entry"]["outcome"] = json!("declined"),
                _ => v["entry"]["unexpected"] = json!(true),
            }
            assert!(entry(&v).is_err(), "invalid entry {change}");
        }
        if let Ok(path) = std::env::var("ASTRA_WEB_FIXTURE_OUTPUT") {
            let fixtures: serde_json::Map<String, Value> = [
                "ok",
                "missing",
                "wallet-failed",
                "pm-failed",
                "cc",
                "event",
                "owner",
                "refund",
                "duplicate",
                "preliminary",
            ]
            .into_iter()
            .map(|key| {
                (key.into(), {
                    let mut value = fixture(key);
                    value.as_object_mut().unwrap().remove("abi");
                    value.as_object_mut().unwrap().remove("pmAbi");
                    value
                })
            })
            .collect();
            std::fs::write(path, serde_json::to_vec(&fixtures).unwrap()).unwrap();
        }
    }
}

#[cfg(test)]
#[path = "market_acceptance_tests.rs"]
mod acceptance_tests;

#[cfg(test)]
#[path = "market_public_bet_tests.rs"]
mod public_bet_tests;

#[cfg(test)]
#[path = "market_creation_tests.rs"]
mod creation_tests;

#[cfg(test)]
#[path = "market_private_creation_tests.rs"]
mod private_creation_tests;

#[cfg(test)]
#[path = "market_publication_tests.rs"]
mod publication_tests;

#[cfg(test)]
#[path = "market_resolution_tests.rs"]
mod resolution_tests;

#[cfg(test)]
#[path = "market_cancellation_tests.rs"]
mod cancellation_tests;

#[cfg(test)]
#[path = "market_private_result_tests.rs"]
mod private_result_tests;

#[cfg(test)]
#[path = "market_dispute_tests.rs"]
mod dispute_tests;

#[cfg(test)]
#[path = "market_completion_tests.rs"]
mod completion_tests;

#[cfg(test)]
#[path = "market_queue_tests.rs"]
mod queue_tests;

#[cfg(test)]
#[path="market_claim_tests.rs"]
mod claim_tests;

#[cfg(test)]
#[path="market_secondary_tests.rs"]
mod secondary_tests;


