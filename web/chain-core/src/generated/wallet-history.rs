#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct TxRecord {
    pub id: String,        // message id
    pub timestamp: u64,    // unix секунды (created_at)
    pub is_incoming: bool, // true = перевод пришёл НА наш адрес (dst == address)
    pub vmshell: String,   // "+0.0989" или "" если ноль
    pub nackl: String,     // "+21.8999" или "" (ECC currency 1, 9 знаков)
    pub shell: String,     // "" или сумма   (ECC currency 2, 9 знаков)
    pub usdc: String,      // "" или сумма   (ECC currency 3, 6 знаков)
    /// Точная величина токена без округления интерфейса.
    #[serde(default)]
    pub nackl_nano: String,
    #[serde(default)]
    pub shell_nano: String,
    #[serde(default)]
    pub usdc_nano: String,
    /// Фактическая комиссия транзакции в VMSHELL из `total_fees`.
    pub network_fee_vmshell: String,
    #[serde(default)]
    pub vmshell_nano: String,
    #[serde(default)]
    pub history_verified: bool,
    #[serde(default)]
    pub delivery_status: String,
    pub comment: String,      // "Входящий перевод" / "Исходящий перевод"
    pub counterparty: String, // адрес второй стороны (0:hex) — для экрана деталей
    #[serde(default)]
    pub market_context: Option<serde_json::Value>,
}


fn is_valid_account_id(account_id: &str) -> bool {
    account_id.len() == 64 && account_id.bytes().all(|byte| byte.is_ascii_hexdigit())
}
fn message_legacy_address(address: &str) -> Option<String> {
    let account_id = extract_account_id(address);
    is_valid_account_id(&account_id).then(|| format!("0:{}", account_id))
}
fn is_system_message_account(address: &str) -> bool {
    let account_id = extract_account_id(address);
    is_valid_account_id(&account_id) && account_id.bytes().all(|byte| byte == b'a')
}
fn message_display_address(address: &str) -> Option<String> {
    let raw = address.trim();
    if raw.is_empty() || is_system_message_account(raw) {
        return None;
    }
    if let Some((dapp_id, account_id)) = raw.split_once("::") {
        if is_valid_account_id(dapp_id) && is_valid_account_id(account_id) {
            return Some(format!("{}::{}", dapp_id, account_id));
        }
        return None;
    }
    message_legacy_address(raw).map(|legacy| to_sdk3_address(&legacy))
}
pub fn to_sdk3_address(address_0x: &str) -> String {
    let account_id = address_0x.trim_start_matches("0:");
    format!("{}::{}", DAPP_ID, account_id)
}
fn cell(value: &Value) -> Result<tvm_types::Cell, String> {
    let id = value["id"].as_str().ok_or(READ)?;
    let id = id
        .strip_prefix("message/")
        .or_else(|| id.strip_prefix("transaction/"))
        .unwrap_or(id);
    if !wallet_transfer::hash(id) {
        return Err(READ.into());
    }
    let bytes = b64_decode(value["boc"].as_str().ok_or(READ)?).map_err(|_| READ)?;
    let c = read_single_root_boc(&bytes).map_err(|_| READ)?;
    if hex::encode(c.repr_hash().as_slice()) != id {
        return Err(READ.into());
    }
    Ok(c)
}
fn finalized(value: &Value, address: &str) -> Result<Option<Transaction>, String> {
    if value.is_null() {
        return Ok(None);
    }
    let status = value["status_name"].as_str().ok_or(READ)?;
    if status != "Finalized" {
        return Ok(None);
    }
    let tx = Transaction::construct_from_cell(cell(value)?).map_err(|_| READ)?;
    if tx.account_id().to_hex_string() != address.strip_prefix("0:").ok_or(READ)? {
        return Err(READ.into());
    }
    Ok(Some(tx))
}
fn credited(
    tx: &Transaction,
    message: &tvm_types::Cell,
) -> Result<Option<CurrencyCollection>, String> {
    if tx
        .in_msg_cell()
        .is_none_or(|c| c.repr_hash() != message.repr_hash())
    {
        return Err(READ.into());
    }
    let TransactionDescr::Ordinary(d) = tx.read_description().map_err(|_| READ)? else {
        return Ok(None);
    };
    // Execution can run out of gas after credit. A bounce must not be called retained credit.
    if d.bounce.is_some() {
        return Ok(None);
    }
    Ok(d.credit_ph.map(|c| c.credit))
}
fn display(amount: u128, incoming: bool, decimals: u32) -> String {
    if amount == 0 {
        return String::new();
    }
    let base = 10u128.pow(decimals);
    let tail = format!("{:0width$}", amount % base, width = decimals as usize);
    let tail = tail.trim_end_matches('0');
    format!(
        "{}{}{}",
        if incoming { "+" } else { "-" },
        amount / base,
        if tail.is_empty() {
            String::new()
        } else {
            format!(".{tail}")
        }
    )
}
fn record(address: &str, node: &Value) -> Result<Option<TxRecord>, String> {
    let root = cell(node)?;
    let message = Message::construct_from_cell(root.clone()).map_err(|_| READ)?;
    if !message.is_internal() {
        return Ok(None); // service calls are not transfers
    }
    let header = message.int_header().ok_or(READ)?;
    let Some(src) = message.src_ref().map(ToString::to_string) else {
        return Ok(None);
    };
    let dst = message.dst_ref().map(ToString::to_string).ok_or(READ)?;
    if src != address && dst != address {
        return Err(READ.into());
    }
    // A transfer to self has only one incoming message, never a duplicate expense.
    let incoming = dst == address;
    let (value, delivery) = if incoming {
        let Some(tx) = finalized(&node["dst_transaction"], address)? else {
            return Ok(None);
        };
        let Some(credit) = credited(&tx, &root)? else {
            return Ok(None);
        };
        (credit, "credited")
    } else {
        let Some(tx) = finalized(&node["src_transaction"], address)? else {
            return Ok(None);
        };
        let mut found = 0;
        tx.out_msgs
            .iterate_slices(|mut slice| {
                let c = slice.checked_drain_reference()?;
                if c.repr_hash() == root.repr_hash() {
                    found += 1;
                }
                Ok(true)
            })
            .map_err(|_| READ)?;
        if found != 1 {
            return Err(READ.into());
        }
        // An outgoing message proves emission; recipient delivery is a separate fact.
        let value = message.value().ok_or(READ)?.clone();
        let received = match finalized(&node["dst_transaction"], &dst)? {
            Some(tx) => credited(&tx, &root)?.is_some_and(|c| c == value),
            None => false,
        };
        (value, if received { "credited" } else { "sent" })
    };
    let tokens = ecc_balances_nano(&value).map_err(|_| READ)?;
    let grams = value.grams.as_u128();
    if grams == 0 && tokens.values().all(|v| *v == 0) {
        return Ok(None);
    }
    let counterparty = if incoming { &src } else { &dst };
    if is_system_message_account(counterparty) {
        return Ok(None);
    }
    let raw = node[if incoming { "src" } else { "dst" }]
        .as_str()
        .unwrap_or(counterparty);
    if message_legacy_address(raw).as_deref() != Some(counterparty) {
        return Err(READ.into());
    }
    // Preserve a known foreign DAPP; don't invent one if the index only supplies legacy.
    let counterparty_display = if raw.contains("::") {
        message_display_address(raw).ok_or(READ)?
    } else {
        counterparty.to_string()
    };
    let platform_party = !raw.contains("::")
        || raw
            .split_once("::")
            .is_some_and(|(dapp, _)| dapp == DAPP_ID);
    let comment = if header.bounced {
        "Возврат перевода"
    } else if src == dst {
        "Перевод себе"
    } else if incoming && src == PM_ADDRESS && platform_party {
        "Перевод от контракта #4ALL"
    } else if !incoming && dst == PM_ADDRESS && platform_party {
        "Операция в маркете #4ALL"
    } else if incoming {
        "Перевод от другого кошелька"
    } else {
        "Перевод другому кошельку"
    };
    let nano = |id| {
        if tokens[&id] == 0 {
            String::new()
        } else {
            tokens[&id].to_string()
        }
    };
    Ok(Some(TxRecord {
        id: hex::encode(root.repr_hash().as_slice()),
        timestamp: header.created_at.as_u32() as u64,
        is_incoming: incoming,
        vmshell: display(grams, incoming, 9),
        nackl: display(tokens[&1], incoming, 9),
        shell: display(tokens[&2], incoming, 9),
        usdc: display(tokens[&3], incoming, 6),
        nackl_nano: nano(1),
        shell_nano: nano(2),
        usdc_nano: nano(3),
        vmshell_nano: grams.to_string(),
        history_verified: true,
        delivery_status: delivery.into(),
        network_fee_vmshell: String::new(),
        counterparty: counterparty_display,
        comment: comment.into(),
        market_context: None,
    }))
}
pub(crate) fn archived_records(account:&str,proofs:&[Value])->Result<Vec<TxRecord>,String>{
 let account=wallet_transfer::recipient_address(account)?;let address=to_legacy_address(&account);
 let mut rows=std::collections::BTreeMap::<String,TxRecord>::new();
 for proof in proofs{
  let tx_node=serde_json::json!({"id":proof["id"],"boc":proof["boc"],"status_name":"Finalized"});
  let tx=finalized(&tx_node,&address)?.ok_or(READ)?;
  let mut messages=Vec::new();if let Some(cell)=tx.in_msg_cell(){messages.push((cell,true));}
  tx.out_msgs.iterate_slices(|mut s|{messages.push((s.checked_drain_reference()?,false));Ok(true)}).map_err(|_|READ)?;
  for (root,incoming) in messages{
   let message=Message::construct_from_cell(root.clone()).map_err(|_|READ)?;if !message.is_internal(){continue;}
   let dst=message.dst_ref().map(ToString::to_string).ok_or(READ)?;
   if !incoming&&dst==address{continue;}
   let node=serde_json::json!({"id":hex::encode(root.repr_hash().as_slice()),"boc":b64_encode(&tvm_types::write_boc(&root).map_err(|_|READ)?),"dst_transaction":if incoming{tx_node.clone()}else{Value::Null},"src_transaction":if incoming{Value::Null}else{tx_node.clone()}});
   if let Some(row)=record(&address,&node)?{rows.insert(row.id.clone(),row);}
   if rows.len()>10000{return Err(READ.into());}
  }
 }
 let mut rows:Vec<_>=rows.into_values().collect();rows.sort_by(|a,b|b.timestamp.cmp(&a.timestamp).then_with(||b.id.cmp(&a.id)));Ok(rows)
}
