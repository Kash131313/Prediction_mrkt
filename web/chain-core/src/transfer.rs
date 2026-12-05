//! PN3 transfers only. Private keys never enter this module. Adapted from the
//! native wallet_transfer and wallet_transfer_receipt at release 0.1.124.
use super::*;
use serde::{Deserialize, Serialize};
use tvm_abi::{Function, ParamType, Token, Uint};
use tvm_block::{MsgAddress, TrComputePhase, Transaction, TransactionDescr};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Delivery {
    Pending,
    Credited,
    NotSent,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Pending,
    Delivered,
    Rejected,
    Partial,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Progress {
    address: String,
    message_id: Option<String>,
    status: Delivery,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    message_id: String,
    body_hash: String,
    signer: String,
    wallet: String,
    recipients: Vec<String>,
    token: String,
    amount_each_nano: String,
    batch_mode: bool,
    expires_at: u32,
    created_at: u64,
    execution: Option<bool>,
    progress: Vec<Progress>,
    outcome: Outcome,
}
fn hash(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn address(s: &str) -> bool {
    s.len() == 66 && s.starts_with("0:") && hash(&s[2..]) && s[2..] != "0".repeat(64)
}
fn units(s: &str) -> Result<u128> {
    if s.is_empty()
        || s.len() > 39
        || !s.bytes().all(|c| c.is_ascii_digit())
        || (s.len() > 1 && s.starts_with('0'))
    {
        return Err("INVALID_AMOUNT".into());
    }
    s.parse().map_err(|_| "INVALID_AMOUNT".into())
}
fn outcome(p: &[Progress]) -> Outcome {
    if p.iter().all(|p| p.status == Delivery::Credited) {
        Outcome::Delivered
    } else if p.iter().all(|p| p.status == Delivery::NotSent) {
        Outcome::Rejected
    } else if p.iter().any(|p| p.status == Delivery::Pending) {
        Outcome::Pending
    } else {
        Outcome::Partial
    }
}
fn intent(e: &Entry) -> Result<(u32, u128)> {
    if !address(&e.wallet)
        || e.recipients.is_empty()
        || e.recipients.len() > 100
        || (!e.batch_mode && e.recipients.len() != 1)
    {
        return Err("INVALID_TRANSFER".into());
    }
    let token = match e.token.as_str() {
        "NACKL" => 1,
        "SHELL" => 2,
        "USDC" => 3,
        _ => return Err("INVALID_TOKEN".into()),
    };
    let amount = units(&e.amount_each_nano)?;
    if amount == 0 || amount.checked_mul(e.recipients.len() as u128).is_none() {
        return Err("INVALID_AMOUNT".into());
    }
    let mut seen = std::collections::HashSet::new();
    for a in &e.recipients {
        if !address(a) || a == &e.wallet || !seen.insert(a) {
            return Err("INVALID_RECIPIENT".into());
        }
    }
    Ok((token, amount))
}
fn valid(e: &Entry) -> Result<()> {
    intent(e)?;
    if !hash(&e.message_id)
        || !hash(&e.body_hash)
        || !hash(&e.signer)
        || e.signer == "0".repeat(64)
        || e.created_at == 0
        || e.expires_at == 0
        || e.progress.len() != e.recipients.len()
        || outcome(&e.progress) != e.outcome
    {
        return Err("INVALID_TRANSFER_RECORD".into());
    }
    let mut seen = std::collections::HashSet::new();
    for (p, a) in e.progress.iter().zip(&e.recipients) {
        if &p.address != a
            || p.message_id
                .as_ref()
                .is_some_and(|id| !hash(id) || id == &e.message_id || !seen.insert(id))
            || p.status == Delivery::Credited && p.message_id.is_none()
            || p.status == Delivery::NotSent && p.message_id.is_some()
            || e.execution.is_none() && (p.status != Delivery::Pending || p.message_id.is_some())
        {
            return Err("INVALID_TRANSFER_RECORD".into());
        }
    }
    Ok(())
}
fn entry(v: &Value) -> Result<Entry> {
    let e: Entry =
        serde_json::from_value(v["entry"].clone()).map_err(|_| "INVALID_TRANSFER_RECORD")?;
    valid(&e)?;
    Ok(e)
}
fn input(e: &Entry) -> Result<(&'static str, Vec<Token>)> {
    let (id, amount) = intent(e)?;
    let addr = |s: &str| -> Result<TokenValue> {
        Ok(TokenValue::Address(
            match s.parse::<MsgAddressInt>().map_err(fail)? {
                MsgAddressInt::AddrStd(a) => MsgAddress::AddrStd(a),
                MsgAddressInt::AddrVar(a) => MsgAddress::AddrVar(a),
            },
        ))
    };
    Ok((
        if e.batch_mode {
            "batchWithdraw"
        } else {
            "withdraw"
        },
        vec![
            if e.batch_mode {
                Token::new(
                    "recipients",
                    TokenValue::Array(
                        ParamType::Address,
                        e.recipients
                            .iter()
                            .map(|a| addr(a))
                            .collect::<Result<_>>()?,
                    ),
                )
            } else {
                Token::new("dest", addr(&e.recipients[0])?)
            },
            Token::new("tokenId", TokenValue::Uint(Uint::new(id as u128, 32))),
            Token::new(
                if e.batch_mode { "amountEach" } else { "amount" },
                TokenValue::Uint(Uint::new(amount, 128)),
            ),
        ],
    ))
}
fn draft(v: &Value) -> Result<Entry> {
    let now = v["nowMs"]
        .as_u64()
        .filter(|n| *n > 0 && *n <= 9_007_199_254_740_991)
        .ok_or("INVALID_TIME")?;
    let expires_at = u32::try_from(now / 1000 + 30).map_err(|_| "INVALID_TIME")?;
    let recipients: Vec<String> =
        serde_json::from_value(v["recipients"].clone()).map_err(|_| "INVALID_RECIPIENT")?;
    let e = Entry {
        message_id: String::new(),
        body_hash: String::new(),
        signer: field(v, "publicKey")?.into(),
        wallet: field(v, "address")?.into(),
        progress: recipients
            .iter()
            .map(|a| Progress {
                address: a.clone(),
                message_id: None,
                status: Delivery::Pending,
            })
            .collect(),
        recipients,
        token: field(v, "token")?.into(),
        amount_each_nano: field(v, "amountEachNano")?.into(),
        batch_mode: v["batchMode"].as_bool().ok_or("INVALID_TRANSFER")?,
        created_at: now / 1000,
        expires_at,
        execution: None,
        outcome: Outcome::Pending,
    };
    intent(&e)?;
    if !hash(&e.signer) || e.signer == "0".repeat(64) {
        return Err("INVALID_PUBLIC_KEY".into());
    }
    Ok(e)
}
fn unsigned(v: &Value, e: &Entry) -> Result<(tvm_types::BuilderData, Vec<u8>)> {
    let abi = contract(v, "abi")?;
    let (method, input) = input(e)?;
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
    let e = draft(v)?;
    let (_, hash) = unsigned(v, &e)?;
    Ok(json!({"hashToSign":hex::encode(hash),"expiresAt":e.expires_at}))
}
pub fn attach(v: &Value) -> Result<Value> {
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
    signed(&root, &e, &abi)?;
    Ok(json!({"entry":e,"body":STANDARD.encode(write_boc(&root).map_err(fail)?)}))
}
fn signed(root: &tvm_types::Cell, e: &Entry, abi: &Contract) -> Result<()> {
    let msg = Message::construct_from_cell(root.clone()).map_err(fail)?;
    if !msg.is_inbound_external()
        || msg.dst_ref().map(ToString::to_string).as_deref() != Some(&e.wallet)
    {
        return Err("TRANSFER_PROOF_INVALID".into());
    }
    let body = SliceData::load_cell(msg.body().ok_or("TRANSFER_PROOF_INVALID")?.into_cell())
        .map_err(fail)?;
    if hex::encode(body.cell().repr_hash().as_slice()) != e.body_hash {
        return Err("TRANSFER_PROOF_INVALID".into());
    }
    let decoded = abi.decode_input(body.clone(), false, false).map_err(fail)?;
    let (method, input) = input(e)?;
    if decoded.function_name != method || decoded.tokens != input {
        return Err("TRANSFER_PROOF_INVALID".into());
    }
    let (headers, _, _) =
        Function::decode_header(abi.version(), body.clone(), abi.header(), false).map_err(fail)?;
    let key = headers
        .iter()
        .find_map(|t| match &t.value {
            TokenValue::PublicKey(Some(k)) if t.name == "pubkey" => Some(*k),
            _ => None,
        })
        .ok_or("TRANSFER_PROOF_INVALID")?;
    let expire = headers
        .iter()
        .find_map(|t| match t.value {
            TokenValue::Expire(n) if t.name == "expire" => Some(n),
            _ => None,
        })
        .ok_or("TRANSFER_PROOF_INVALID")?;
    let time = headers
        .iter()
        .find_map(|t| match t.value {
            TokenValue::Time(n) if t.name == "time" => Some(n / 1000),
            _ => None,
        })
        .ok_or("TRANSFER_PROOF_INVALID")?;
    if hex::encode(key) != e.signer || expire != e.expires_at || time != e.created_at {
        return Err("TRANSFER_PROOF_INVALID".into());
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
        .map_err(|_| "TRANSFER_PROOF_INVALID")?;
    Ok(())
}
pub(super) fn digest_id(v: &Value) -> Result<&str> {
    let id = field(v, "id")?;
    let id = id
        .strip_prefix("message/")
        .or_else(|| id.strip_prefix("transaction/"))
        .unwrap_or(id);
    if !hash(id) {
        return Err("TRANSFER_PROOF_INVALID".into());
    }
    Ok(id)
}
pub(super) fn checked_cell(v: &Value) -> Result<tvm_types::Cell> {
    let c = cell(field(v, "boc")?)?;
    if hex::encode(c.repr_hash().as_slice()) != digest_id(v)? {
        return Err("TRANSFER_PROOF_INVALID".into());
    }
    Ok(c)
}
pub(super) fn tx(v: &Value, message: &tvm_types::Cell, address: &str) -> Result<Transaction> {
    if v["status_name"] != "Finalized" {
        return Err("TRANSFER_NOT_FINALIZED".into());
    }
    let t = Transaction::construct_from_cell(checked_cell(v)?).map_err(fail)?;
    if t.account_id().to_hex_string() != address[2..]
        || t.in_msg_cell().ok_or("TRANSFER_PROOF_INVALID")?.repr_hash() != message.repr_hash()
    {
        return Err("TRANSFER_PROOF_INVALID".into());
    }
    Ok(t)
}
pub fn decode(v: &Value) -> Result<Value> {
    let root = checked_cell(&v["message"])?;
    let msg = Message::construct_from_cell(root.clone()).map_err(fail)?;
    if !msg.is_inbound_external() {
        return Err("INVALID_TRANSFER".into());
    }
    let abi = contract(v, "abi")?;
    let body =
        SliceData::load_cell(msg.body().ok_or("INVALID_TRANSFER")?.into_cell()).map_err(fail)?;
    let decoded = abi.decode_input(body.clone(), false, false).map_err(fail)?;
    let values = Detokenizer::detokenize_to_json_value(&decoded.tokens).map_err(fail)?;
    let batch = match decoded.function_name.as_str() {
        "withdraw" => false,
        "batchWithdraw" => true,
        _ => return Err("INVALID_TRANSFER".into()),
    };
    let recipients: Vec<String> = if batch {
        serde_json::from_value(values["recipients"].clone()).map_err(|_| "INVALID_TRANSFER")?
    } else {
        vec![field(&values, "dest")?.into()]
    };
    let (headers, _, _) =
        Function::decode_header(abi.version(), body.clone(), abi.header(), false).map_err(fail)?;
    let signer = headers
        .iter()
        .find_map(|t| match &t.value {
            TokenValue::PublicKey(Some(k)) if t.name == "pubkey" => Some(hex::encode(k)),
            _ => None,
        })
        .ok_or("INVALID_TRANSFER")?;
    let expires_at = headers
        .iter()
        .find_map(|t| match t.value {
            TokenValue::Expire(n) if t.name == "expire" => Some(n),
            _ => None,
        })
        .ok_or("INVALID_TRANSFER")?;
    let created_at = headers
        .iter()
        .find_map(|t| match t.value {
            TokenValue::Time(n) if t.name == "time" => Some(n / 1000),
            _ => None,
        })
        .ok_or("INVALID_TRANSFER")?;
    let token = match field(&values, "tokenId")?.parse::<u32>().map_err(fail)? {
        1 => "NACKL",
        2 => "SHELL",
        3 => "USDC",
        _ => return Err("INVALID_TOKEN".into()),
    };
    let e = Entry {
        message_id: hex::encode(root.repr_hash().as_slice()),
        body_hash: hex::encode(body.cell().repr_hash().as_slice()),
        signer,
        wallet: msg.dst_ref().ok_or("INVALID_TRANSFER")?.to_string(),
        progress: recipients
            .iter()
            .map(|a| Progress {
                address: a.clone(),
                message_id: None,
                status: Delivery::Pending,
            })
            .collect(),
        recipients,
        token: token.into(),
        amount_each_nano: field(&values, if batch { "amountEach" } else { "amount" })?.into(),
        batch_mode: batch,
        expires_at,
        created_at,
        execution: None,
        outcome: Outcome::Pending,
    };
    valid(&e)?;
    signed(&root, &e, &abi)?;
    serde_json::to_value(e).map_err(fail)
}
fn outputs(source: &Transaction, e: &Entry) -> Result<Vec<Progress>> {
    let (token, amount) = intent(e)?;
    let mut progress = e
        .recipients
        .iter()
        .map(|a| Progress {
            address: a.clone(),
            message_id: None,
            status: Delivery::NotSent,
        })
        .collect::<Vec<_>>();
    let mut count = 0;
    let mut invalid = false;
    source
        .out_msgs
        .iterate_slices(|mut value| {
            count += 1;
            if count > 512 {
                invalid = true;
                return Ok(false);
            }
            let c = value.checked_drain_reference()?;
            let msg = Message::construct_from_cell(c.clone())?;
            if msg.src_ref().map(ToString::to_string).as_deref() != Some(&e.wallet) {
                invalid = true;
                return Ok(false);
            }
            if msg.is_outbound_external() {
                return Ok(true);
            }
            if !msg.is_internal() {
                invalid = true;
                return Ok(false);
            }
            let Some(balance) = msg.value() else {
                invalid = true;
                return Ok(false);
            };
            if balance.other.is_empty() {
                return Ok(true);
            }
            let Some(dest) = msg.dst_ref().map(ToString::to_string) else {
                invalid = true;
                return Ok(false);
            };
            let Some(index) = e.recipients.iter().position(|a| a == &dest) else {
                invalid = true;
                return Ok(false);
            };
            let Some(header) = msg.int_header() else {
                invalid = true;
                return Ok(false);
            };
            let mut expected = tvm_block::CurrencyCollection::default();
            expected.set_other(token, amount)?;
            if balance != &expected
                || header.bounced
                || header.bounce
                || msg
                    .body()
                    .is_some_and(|b| b.remaining_bits() != 0 || b.remaining_references() != 0)
                || progress[index].message_id.is_some()
            {
                invalid = true;
                return Ok(false);
            }
            progress[index].message_id = Some(hex::encode(c.repr_hash().as_slice()));
            progress[index].status = Delivery::Pending;
            Ok(true)
        })
        .map_err(fail)?;
    if invalid {
        return Err("TRANSFER_PROOF_INVALID".into());
    }
    Ok(progress)
}
pub fn receipt(v: &Value) -> Result<Value> {
    let mut e = entry(v)?;
    let root = checked_cell(&v["message"])?;
    if hex::encode(root.repr_hash().as_slice()) != e.message_id {
        return Err("TRANSFER_PROOF_INVALID".into());
    }
    signed(&root, &e, &contract(v, "abi")?)?;
    let source = tx(&v["message"]["dst_transaction"], &root, &e.wallet)?;
    let TransactionDescr::Ordinary(descr) = source.read_description().map_err(fail)? else {
        return Err("TRANSFER_PROOF_INVALID".into());
    };
    let executed = !descr.aborted
        && matches!(&descr.compute_ph,TrComputePhase::Vm(vm)if vm.success)
        && descr
            .action
            .as_ref()
            .is_none_or(|a| a.success && a.valid && a.result_code == 0);
    let mut progress = outputs(&source, &e)?;
    let replies = v["recipients"].as_array().ok_or("TRANSFER_PROOF_INVALID")?;
    if replies.len() > 100 {
        return Err("TRANSFER_PROOF_INVALID".into());
    }
    let (token, amount) = intent(&e)?;
    for p in &mut progress {
        let Some(id) = p.message_id.as_deref() else {
            continue;
        };
        let values = replies
            .iter()
            .filter(|r| !r.is_null() && digest_id(r).ok() == Some(id))
            .collect::<Vec<_>>();
        if values.len() > 1 {
            return Err("TRANSFER_PROOF_INVALID".into());
        }
        if let Some(value) = values.first() {
            let message = checked_cell(value)?;
            if hex::encode(message.repr_hash().as_slice()) != id {
                return Err("TRANSFER_PROOF_INVALID".into());
            }
            if let Ok(target) = tx(&value["dst_transaction"], &message, &p.address) {
                if let Ok(TransactionDescr::Ordinary(desc)) = target.read_description() {
                    if let Some(credit) = desc.credit_ph {
                        let mut expected = tvm_block::CurrencyCollection::default();
                        expected.set_other(token, amount).map_err(fail)?;
                        if credit.credit == expected && desc.bounce.is_none() {
                            p.status = Delivery::Credited;
                        }
                    }
                }
            }
        }
        if let Some(old) = e.progress.iter().find(|old| old.address == p.address) {
            if old.status == Delivery::Credited && old.message_id == p.message_id {
                p.status = Delivery::Credited;
            }
        }
    }
    e.execution = Some(executed);
    e.outcome = outcome(&progress);
    e.progress = progress;
    valid(&e)?;
    serde_json::to_value(e).map_err(fail)
}
pub fn expired(v: &Value) -> Result<Value> {
    let mut e = entry(v)?;
    let lifetime = u64::from(e.expires_at)
        .checked_sub(e.created_at)
        .ok_or("TRANSFER_PROOF_INVALID")?;
    let finalized = v["finalized"].as_u64().ok_or("TRANSFER_PROOF_INVALID")?;
    if e.execution.is_some()
        || e.outcome != Outcome::Pending
        || e.progress.iter().any(|p| p.message_id.is_some())
        || !((30..=31).contains(&lifetime) || (180..=181).contains(&lifetime))
        || finalized < u64::from(e.expires_at) + 30
    {
        return Err("TRANSFER_PROOF_INVALID".into());
    }
    let a = account(&json!({"address":e.wallet,"account":v["account"]}))?;
    let allowed = v["codeHashes"].as_array().ok_or("TRANSFER_PROOF_INVALID")?;
    let code = a
        .get_code_hash()
        .map(|h| hex::encode(h.as_slice()))
        .ok_or("TRANSFER_PROOF_INVALID")?;
    if a.status() != tvm_block::AccountStatus::AccStateActive
        || !allowed.iter().any(|v| v.as_str() == Some(&code))
        || a.last_paid() <= e.expires_at
        || u64::from(a.last_paid()) > finalized
    {
        return Err("TRANSFER_PROOF_INVALID".into());
    }
    let abi = contract(v, "abi")?;
    let fields = abi
        .decode_storage_fields(
            SliceData::load_cell(a.get_data().ok_or("TRANSFER_PROOF_INVALID")?).map_err(fail)?,
            false,
        )
        .map_err(fail)?;
    let number = |name: &str| {
        fields.iter().find_map(|t| match &t.value {
            TokenValue::Uint(n) if t.name == name => Some(&n.number),
            _ => None,
        })
    };
    if format!(
        "{:064x}",
        number("_pubkey").ok_or("TRANSFER_PROOF_INVALID")?
    ) != e.signer
        || format!(
            "{:064x}",
            number("_ownerPubkey").ok_or("TRANSFER_PROOF_INVALID")?
        ) != e.signer
        || number("_timestamp")
            .and_then(ToPrimitive::to_u64)
            .ok_or("TRANSFER_PROOF_INVALID")?
            >= e.created_at
                .checked_mul(1000)
                .ok_or("TRANSFER_PROOF_INVALID")?
        || !fields
            .iter()
            .any(|t| t.name == "_constructorFlag" && t.value == TokenValue::Bool(true))
    {
        return Err("TRANSFER_PROOF_INVALID".into());
    }
    e.execution = Some(false);
    for p in &mut e.progress {
        p.status = Delivery::NotSent;
    }
    e.outcome = Outcome::Rejected;
    valid(&e)?;
    serde_json::to_value(e).map_err(fail)
}

// Complete finalized account history can prove non-execution even when the
// wallet has had no later transaction and last_paid has not advanced.
pub fn history(v: &Value) -> Result<Value> {
    let mut e = entry(v)?;
    let proof = history_probe(v, &e.wallet, &e.message_id, e.created_at, e.expires_at)?;
    if proof["state"] == "absent" {
        if e.execution.is_some() || e.progress.iter().any(|p| p.message_id.is_some()) {
            return Err("HISTORY_PROOF_CONFLICT".into());
        }
        e.execution = Some(false);
        for p in &mut e.progress {
            p.status = Delivery::NotSent;
        }
        e.outcome = Outcome::Rejected;
        valid(&e)?;
        return Ok(json!({"state":"absent","entry":e}));
    }
    Ok(proof)
}
pub(super) fn history_probe(
    v: &Value,
    wallet: &str,
    message_id: &str,
    created_at: u64,
    expires_at: u32,
) -> Result<Value> {
    let finalized = v["finalized"].as_u64().ok_or("HISTORY_NOT_FINAL")?;
    let lifetime = u64::from(expires_at)
        .checked_sub(created_at)
        .ok_or("HISTORY_NOT_FINAL")?;
    if lifetime > 181 || finalized <= u64::from(expires_at) + 1 {
        return Err("HISTORY_NOT_FINAL".into());
    }
    let start = created_at.saturating_sub(1801).min(u64::from(u32::MAX)) as u32;
    let until = expires_at.checked_add(1).ok_or("HISTORY_RANGE")?;
    let timestamp = format!("{start:x}");
    let mut after = format!("{:x}{timestamp}", timestamp.len() - 1);
    let pages = v["pages"].as_array().ok_or("HISTORY_INCOMPLETE")?;
    if pages.is_empty() || pages.len() > 8 {
        return Err("HISTORY_INCOMPLETE".into());
    }
    let dapp = field(v, "dapp")?;
    if !hash(dapp) {
        return Err("HISTORY_SCOPE".into());
    }
    let mut ids = std::collections::HashSet::new();
    let mut cursors = std::collections::HashSet::new();
    for (page_index, page) in pages.iter().enumerate() {
        if page
            .get("errors")
            .is_some_and(|x| x.as_array().is_none_or(|a| !a.is_empty()))
        {
            return Err("HISTORY_INCOMPLETE".into());
        }
        let connection = &page["data"]["blockchain"]["account"]["transactions"];
        let edges = connection["edges"]
            .as_array()
            .filter(|a| a.len() <= 500)
            .ok_or("HISTORY_INCOMPLETE")?;
        connection["pageInfo"]["hasNextPage"]
            .as_bool()
            .ok_or("HISTORY_INCOMPLETE")?;
        if edges.is_empty() {
            if page_index + 1 != pages.len() {
                return Err("HISTORY_INCOMPLETE".into());
            }
            if v["retention"].is_null() {
                return Ok(json!({"state":"needRetention"}));
            }
            let retention = &v["retention"];
            if retention
                .get("errors")
                .is_some_and(|x| x.as_array().is_none_or(|a| !a.is_empty()))
            {
                return Err("HISTORY_RETENTION_GAP".into());
            }
            let floor_edges = retention["data"]["blockchain"]["transactions"]["edges"]
                .as_array()
                .filter(|a| a.len() == 1)
                .ok_or("HISTORY_RETENTION_GAP")?;
            let floor = &floor_edges[0]["node"];
            if floor["status_name"] != "Finalized" {
                return Err("HISTORY_RETENTION_GAP".into());
            }
            let floor = Transaction::construct_from_cell(checked_cell(floor)?)
                .map_err(|_| "HISTORY_RETENTION_GAP")?;
            if floor.now() > start {
                return Err("HISTORY_RETENTION_GAP".into());
            }
            return Ok(json!({"state":"absent"}));
        }
        for edge in edges {
            let cursor = field(edge, "cursor")?;
            if cursor.is_empty()
                || cursor.len() > 512
                || cursor.chars().any(char::is_control)
                || cursor == after
                || !cursors.insert(cursor.to_owned())
            {
                return Err("HISTORY_INCOMPLETE".into());
            }
            let node = &edge["node"];
            let id = digest_id(node)?;
            if node["status_name"] != "Finalized" || !ids.insert(id.to_owned()) {
                return Err("HISTORY_INCOMPLETE".into());
            }
            let raw = field(node, "account_addr")?.to_ascii_lowercase();
            let account = if let Some((app, id)) = raw.split_once("::") {
                if app != dapp {
                    return Err("HISTORY_SCOPE".into());
                }
                format!("0:{id}")
            } else {
                raw
            };
            if account != wallet {
                return Err("HISTORY_SCOPE".into());
            }
            let tx = Transaction::construct_from_cell(checked_cell(node)?)
                .map_err(|_| "HISTORY_TRANSACTION")?;
            if tx.account_id().to_hex_string() != wallet[2..]
                || tx.now() < start
                || tx.now() >= until
            {
                return Err("HISTORY_SCOPE".into());
            }
            if let Some(root) = tx.in_msg_cell() {
                if hex::encode(root.repr_hash().as_slice()) == message_id {
                    return Ok(
                        json!({"state":"found","message":{"id":message_id,"boc":STANDARD.encode(write_boc(&root).map_err(fail)?),"dst_transaction":node}}),
                    );
                }
            }
            after = cursor.to_owned();
        }
    }
    if pages.len() == 8 {
        return Err("HISTORY_LIMIT".into());
    }
    Ok(json!({"state":"continue","after":after}))
}
