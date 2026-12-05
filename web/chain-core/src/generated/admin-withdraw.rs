pub const NATIVE_RESERVE: u128 = 10_000_000;
pub const ATTACHED_NATIVE: u128 = 25_000_000;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct WithdrawQuote {
    pub source: String,
    pub token: String,
    pub amount: String,
    pub dest: String,
    pub attached_native: String,
    pub available: String,
    pub owner_pubkey: String,
    pub source_code_hash: String,
    pub recipient_code_hash: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "state", rename_all = "snake_case", deny_unknown_fields)]
pub enum WithdrawOutcome {
    Pending,
    Rejected,
    Delivered { payment_id: String },
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct WithdrawOperation {
    pub message_id: String,
    pub body_hash: String,
    pub signer: String,
    pub quote: WithdrawQuote,
    pub expires_at: u32,
    pub created_at: u64,
    pub outcome: WithdrawOutcome,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WithdrawState {
    pub entries: Vec<WithdrawOperation>,
    pub blocked_sources: Vec<String>,
    pub unidentified: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WithdrawExecution {
    pub message_id: String,
    pub outcome: WithdrawOutcome,
}
pub(super) fn hash(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
pub(super) fn amount(s: &str) -> Result<u128, String> {
    if s.is_empty()
        || s.len() > 39
        || s.len() > 1 && s.starts_with('0')
        || !s.bytes().all(|b| b.is_ascii_digit())
    {
        return Err("WITHDRAW_AMOUNT".into());
    }
    s.parse().map_err(|_| "WITHDRAW_AMOUNT".into())
}
pub(super) fn token_id(s: &str) -> Result<u32, String> {
    match s {
        "NACKL" => Ok(1),
        "SHELL" => Ok(2),
        "USDC" => Ok(3),
        "VMSHELL" => Ok(0),
        _ => Err("WITHDRAW_UNSUPPORTED".into()),
    }
}
pub(super) fn address(s: &str) -> Result<String, String> {
    let raw = if let Some((dapp, id)) = s.split_once("::") {
        if !dapp.eq_ignore_ascii_case(blockchain::DAPP_ID) || !hash(id) {
            return Err("WITHDRAW_ADDRESS".into());
        }
        format!("0:{}", id.to_lowercase())
    } else {
        s.to_lowercase()
    };
    let a = raw
        .parse::<MsgAddressInt>()
        .map_err(|_| "WITHDRAW_ADDRESS")?;
    if !matches!(a, MsgAddressInt::AddrStd(_))
        || !raw.starts_with("0:")
        || raw == format!("0:{}", "0".repeat(64))
    {
        return Err("WITHDRAW_ADDRESS".into());
    }
    Ok(a.to_string())
}
pub(super) fn source(s: &str) -> Result<&'static str, String> {
    match s {
        "msig" => Ok(MULTISIG_ADDRESS),
        "exchange" => Ok(crate::exchange::exchange_vault_address()),
        "pm" => Err("WITHDRAW_PM_PROTECTED".into()),
        _ => Err("WITHDRAW_UNSUPPORTED".into()),
    }
}
pub(super) fn abi(s: &str) -> (&'static str, &'static str, &'static str) {
    if s == "exchange" {
        (EXCHANGE_ABI, EXCHANGE_DECODE_ABI, "withdraw")
    } else {
        (MSIG_ABI_JSON, MSIG_ABI_JSON, "sendTransaction")
    }
}
fn uint(tokens: &[Token], name: &str) -> Result<num_bigint::BigUint, String> {
    tokens
        .iter()
        .find_map(|t| match &t.value {
            TokenValue::Uint(n) if t.name == name => Some(n.number.clone()),
            _ => None,
        })
        .ok_or("WITHDRAW_READ".into())
}
fn single_custodian(parameters: &[Token], custodians: &[Token]) -> Result<String, String> {
    if uint(parameters, "requiredTxnConfirms")?.to_u8() != Some(1) {
        return Err("WITHDRAW_MULTISIG_POLICY".into());
    }
    let values = custodians
        .iter()
        .find_map(|t| match &t.value {
            TokenValue::Array(_, v) if t.name == "custodians" => Some(v),
            _ => None,
        })
        .ok_or("WITHDRAW_READ")?;
    if values.len() != 1 {
        return Err("WITHDRAW_MULTISIG_POLICY".into());
    }
    let TokenValue::Tuple(fields) = &values[0] else {
        return Err("WITHDRAW_READ".into());
    };
    let n = fields
        .iter()
        .find_map(|t| match &t.value {
            TokenValue::Optional(_, Some(v)) if t.name == "owner_pubkey" => match v.as_ref() {
                TokenValue::Uint(n) => Some(n.number.clone()),
                _ => None,
            },
            _ => None,
        })
        .ok_or("WITHDRAW_MULTISIG_POLICY")?;
    if n.bits() > 256 || n == num_bigint::BigUint::from(0u8) {
        return Err("WITHDRAW_OWNER".into());
    }
    Ok(format!("{n:064x}"))
}
pub(super) fn valid_quote(q: &WithdrawQuote) -> bool {
    let Ok(t) = token_id(&q.token) else {
        return false;
    };
    let Ok(n) = amount(&q.amount) else {
        return false;
    };
    source(&q.source).is_ok()
        && n > 0
        && amount(&q.available).is_ok_and(|a| a >= n)
        && address(&q.dest).is_ok_and(|a| a == q.dest)
        && source(&q.source).is_ok_and(|a| a != q.dest)
        && q.attached_native
            == if q.source == "msig" && t > 0 {
                ATTACHED_NATIVE.to_string()
            } else {
                "0".into()
            }
        && !(q.source == "exchange" && t == 0)
        && hash(&q.owner_pubkey)
        && q.owner_pubkey != "0".repeat(64)
        && hash(&q.source_code_hash)
        && hash(&q.recipient_code_hash)
}
pub(super) fn valid_entry(e: &WithdrawOperation) -> bool {
    valid_quote(&e.quote)
        && hash(&e.message_id)
        && hash(&e.body_hash)
        && e.signer == e.quote.owner_pubkey
        && e.expires_at > 0
        && match &e.outcome {
            WithdrawOutcome::Delivered { payment_id } => {
                hash(payment_id) && payment_id != &e.message_id
            }
            _ => true,
        }
}
pub(super) fn input(q: &WithdrawQuote) -> Result<Vec<Token>, String> {
    if !valid_quote(q) {
        return Err("WITHDRAW_READ".into());
    }
    let dest = q
        .dest
        .parse::<tvm_block::MsgAddress>()
        .map_err(|_| "WITHDRAW_ADDRESS")?;
    let n = amount(&q.amount)?;
    let token = token_id(&q.token)?;
    let mut args = vec![Token::new("dest", TokenValue::Address(dest))];
    if q.source == "exchange" {
        args.push(Token::new(
            "tokenId",
            TokenValue::Uint(AbiUint::new(token as u128, 32)),
        ));
        args.push(Token::new("amount", TokenValue::Uint(AbiUint::new(n, 128))));
    } else {
        let mut cc = std::collections::BTreeMap::new();
        if token > 0 {
            cc.insert(
                token.to_string(),
                TokenValue::VarUint(32, num_bigint::BigUint::from(n)),
            );
        }
        args.extend([
            Token::new(
                "value",
                TokenValue::Uint(AbiUint::new(
                    if token == 0 { n } else { ATTACHED_NATIVE },
                    128,
                )),
            ),
            Token::new(
                "cc",
                TokenValue::Map(
                    tvm_abi::ParamType::Uint(32),
                    tvm_abi::ParamType::VarUint(32),
                    cc,
                ),
            ),
            Token::new("bounce", TokenValue::Bool(false)),
            Token::new("flags", TokenValue::Uint(AbiUint::new(1, 8))),
            Token::new(
                "payload",
                TokenValue::Cell(
                    tvm_types::BuilderData::new()
                        .into_cell()
                        .map_err(|_| "WITHDRAW_READ")?,
                ),
            ),
        ]);
    }
    Ok(args)
}
