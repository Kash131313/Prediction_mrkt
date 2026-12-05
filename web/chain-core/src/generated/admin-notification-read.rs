const NOTIFICATION_RESERVE_ADDRESS:&str="0:fccfdb16671d207c2232e874c7e08d62d3feb78534ef5a019140d163d41b7b8e";
pub(super) fn dispute_scan_range(next_id: u64, page: u32) -> Option<(std::ops::Range<u64>, bool)> {
    let skip = u64::from(page) * 20;
    if skip >= next_id.saturating_sub(1) { return None; }
    let end = next_id - skip;
    let start = end.saturating_sub(20).max(1);
    Some((start..end, start > 1))
}
fn notification_reserve_from_tokens(tokens:Vec<Token>)->Result<u128,String>{
    let data_tok = tokens
        .iter()
        .find(|t| t.name == "data")
        .ok_or("getDetails: нет поля 'data' в ответе")?;
    let TokenValue::Tuple(ref fields) = data_tok.value else {
        return Err(format!(
            "getDetails: 'data' не tuple, а {:?}",
            data_tok.value
        ));
    };
    let balance_tok = fields
        .iter()
        .find(|t| t.name == "available_balance")
        .ok_or("getDetails: нет поля 'available_balance' внутри data")?;
    match &balance_tok.value {
        TokenValue::Int(i) => i
            .number
            .to_i128()
            .map(|v| v.max(0) as u128)
            .ok_or_else(|| "available_balance: переполнение i128".to_string()),
        other => Err(format!("available_balance: неожиданный тип {:?}", other)),
    }
}
