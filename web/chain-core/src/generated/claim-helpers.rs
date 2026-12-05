fn tok_u64(tokens: &[Token], name: &str) -> Result<u64, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))
        .and_then(|t| match &t.value {
            TokenValue::Uint(n) => n
                .number
                .to_u64()
                .ok_or_else(|| format!("переполнение u64 для '{}'", name)),
            _ => Err(format!("ожидался Uint для '{}'", name)),
        })
}

fn tok_u128(tokens: &[Token], name: &str) -> Result<u128, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))
        .and_then(|t| match &t.value {
            TokenValue::Uint(n) => n
                .number
                .to_u128()
                .ok_or_else(|| format!("переполнение u128 для '{}'", name)),
            _ => Err(format!("ожидался Uint для '{}'", name)),
        })
}

fn tok_u32(tokens: &[Token], name: &str) -> Result<u32, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))
        .and_then(|t| match &t.value {
            TokenValue::Uint(n) => n
                .number
                .to_u32()
                .ok_or_else(|| format!("переполнение u32 для '{}'", name)),
            _ => Err(format!("ожидался Uint для '{}'", name)),
        })
}

fn tok_u8(tokens: &[Token], name: &str) -> Result<u8, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))
        .and_then(|t| match &t.value {
            TokenValue::Uint(n) => n
                .number
                .to_u8()
                .ok_or_else(|| format!("переполнение u8 для '{}'", name)),
            _ => Err(format!("ожидался Uint для '{}'", name)),
        })
}

fn tok_bool(tokens: &[Token], name: &str) -> Result<bool, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))
        .and_then(|t| match &t.value {
            TokenValue::Bool(b) => Ok(*b),
            _ => Err(format!("ожидался Bool для '{}'", name)),
        })
}

fn tok_address(tokens: &[Token], name: &str) -> Result<String, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))
        .and_then(|t| match &t.value {
            TokenValue::Address(addr) => Ok(format!("{}", addr)),
            _ => Err(format!("ожидался Address для '{}'", name)),
        })
}

fn event_id_token(event_id: u64) -> Token {
    Token::new(
        "eventId",
        TokenValue::Uint(AbiUint::new(event_id as u128, 64)),
    )
}

fn make_addr_token(name: &str, addr_str: &str) -> Result<Token, String> {
    let legacy = crate::blockchain::to_legacy_address(addr_str);
    let addr_int: MsgAddressInt = legacy
        .parse()
        .map_err(|e| format!("parse addr '{}': {}", addr_str, e))?;
    let msg_addr = match addr_int {
        MsgAddressInt::AddrStd(s) => tvm_block::MsgAddress::AddrStd(s),
        MsgAddressInt::AddrVar(v) => tvm_block::MsgAddress::AddrVar(v),
    };
    Ok(Token::new(name, TokenValue::Address(msg_addr)))
}

fn token_id_str(token_id: u32) -> Result<&'static str, String> {
    match token_id {
        TOKEN_NACKL => Ok("1"),
        TOKEN_SHELL => Ok("2"),
        TOKEN_USDC => Ok("3"),
        other => Err(format!("Неизвестный токен ставки: {}", other)),
    }
}
