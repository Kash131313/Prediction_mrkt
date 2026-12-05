pub(crate) fn parse_address(s: &str) -> Result<MsgAddress, String> {
    let legacy = crate::blockchain::to_legacy_address(s);
    match legacy
        .parse::<MsgAddressInt>()
        .map_err(|e| format!("Неверный адрес '{}': {}", s, e))?
    {
        MsgAddressInt::AddrStd(a) => Ok(MsgAddress::AddrStd(a)),
        MsgAddressInt::AddrVar(a) => Ok(MsgAddress::AddrVar(a)),
    }
}

fn tok_u128(tokens: &[Token], name: &str) -> Result<u128, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("Поле '{}' не найдено", name))
        .and_then(|t| match &t.value {
            TokenValue::Uint(n) => n
                .number
                .to_u128()
                .ok_or_else(|| format!("'{}': переполнение u128", name)),
            other => Err(format!("'{}': ожидался Uint, получен {:?}", name, other)),
        })
}

fn tok_bool(tokens: &[Token], name: &str) -> Result<bool, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("Поле '{}' не найдено", name))
        .and_then(|t| match &t.value {
            TokenValue::Bool(b) => Ok(*b),
            other => Err(format!("'{}': ожидался Bool, получен {:?}", name, other)),
        })
}

pub(crate) fn token_id(symbol: &str) -> Result<u32, String> {
    match symbol.trim().to_uppercase().as_str() {
        "NACKL" => Ok(TOKEN_NACKL),
        "SHELL" => Ok(TOKEN_SHELL),
        "USDC" => Ok(TOKEN_USDC),
        other => Err(format!("Неподдерживаемый токен обменника: {}", other)),
    }
}

pub(crate) fn build_exchange_payload(
    from_id: u32,
    to_id: u32,
    amount_in_nano: u128,
    min_amount_out_nano: u128,
    recipient_addr: MsgAddress,
) -> Result<tvm_types::Cell, String> {
    let vault_contract = Contract::load(EXCHANGE_ABI_JSON.as_bytes())
        .map_err(|e| format!("load ExchangeVault ABI: {}", e))?;
    let exchange_func: &Function = vault_contract
        .function("exchange")
        .map_err(|e| format!("exchange func: {}", e))?;

    let payload_builder = exchange_func
        .encode_input(
            &Default::default(),
            &[
                Token::new(
                    "fromToken",
                    TokenValue::Uint(AbiUint::new(from_id as u128, 32)),
                ),
                Token::new("toToken", TokenValue::Uint(AbiUint::new(to_id as u128, 32))),
                Token::new(
                    "amountIn",
                    TokenValue::Uint(AbiUint::new(amount_in_nano, 128)),
                ),
                Token::new(
                    "minAmountOut",
                    TokenValue::Uint(AbiUint::new(min_amount_out_nano, 128)),
                ),
                Token::new("recipient", TokenValue::Address(recipient_addr)),
            ],
            true,
            None,
            None,
        )
        .map_err(|e| format!("encode exchange: {}", e))?;
    payload_builder
        .into_cell()
        .map_err(|e| format!("exchange payload cell: {}", e))
}
