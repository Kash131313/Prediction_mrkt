fn tok_string(tokens: &[Token], name: &str) -> Result<String, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))
        .and_then(|t| match &t.value {
            TokenValue::String(s) => Ok(s.clone()),
            _ => Err(format!("ожидалась String для '{}'", name)),
        })
}

fn tok_array_u64(tokens: &[Token], name: &str) -> Result<Vec<u64>, String> {
    let token = tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))?;
    match &token.value {
        TokenValue::Array(_, items) => items
            .iter()
            .map(|item| match item {
                TokenValue::Uint(n) => n
                    .number
                    .to_u64()
                    .ok_or_else(|| "переполнение uint64 в массиве".to_string()),
                other => Err(format!("ожидался Uint в массиве, получен {:?}", other)),
            })
            .collect(),
        other => Err(format!(
            "ожидался Array для '{}', получен {:?}",
            name, other
        )),
    }
}

fn event_token_from_getter(tokens: &[Token]) -> Result<u32, String> {
    let token = tok_u32(tokens, "value0")?;
    token_id_str(token)?;
    Ok(token)
}
