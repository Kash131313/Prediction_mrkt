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

fn executed(message: &Value, account: &str) -> Option<bool> {
    let tx = &message["dst_transaction"];
    let message_id = hash(message["id"].as_str()?)?;
    if tx["status_name"].as_str() != Some("Finalized")
        || !same_address(tx["account_addr"].as_str()?, account)
        || hash(tx["in_msg"].as_str()?) != Some(message_id) {
        return None;
    }
    match (tx["aborted"].as_bool(), tx["compute"]["success"].as_bool()) {
        (Some(true), _) | (_, Some(false)) => Some(false),
        (Some(false), Some(true)) => Some(true),
        _ => None,
    }
}

fn outgoing(message: &Value) -> Option<Vec<String>> {
    let values = message["dst_transaction"]["out_msgs"].as_array()?;
    if values.len() > MAX_OUT_MESSAGES { return None; }
    let ids: Vec<String> = values.iter().map(|id| hash(id.as_str()?).map(str::to_owned)).collect::<Option<_>>()?;
    let unique = ids.iter().map(|id| id.to_ascii_lowercase()).collect::<std::collections::HashSet<_>>();
    (unique.len() == ids.len()).then_some(ids)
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
