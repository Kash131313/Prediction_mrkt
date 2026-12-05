pub fn input(q: &Quote) -> Result<Vec<Token>, String> {
    let (_, from, to, n) = intent(&q.wallet, &q.from_token, &q.to_token, &q.amount_in_nano)?;
    let payload = crate::exchange::build_exchange_payload(
        from,
        to,
        n,
        units(&q.amount_out_nano)?,
        parse_address(&q.wallet)?,
    )?;
    let mut cc = std::collections::BTreeMap::new();
    cc.insert(from.to_string(), TokenValue::VarUint(32, BigUint::from(n)));
    Ok(vec![
        Token::new("dest", TokenValue::Address(parse_address(vault())?)),
        Token::new(
            "value",
            TokenValue::Uint(AbiUint::new(units(&q.vault_value_nano)?, 128)),
        ),
        Token::new("payload", TokenValue::Cell(payload)),
        Token::new("bounce", TokenValue::Bool(true)),
        Token::new(
            "cc",
            TokenValue::Map(
                tvm_abi::ParamType::Uint(32),
                tvm_abi::ParamType::VarUint(32),
                cc,
            ),
        ),
    ])
}
