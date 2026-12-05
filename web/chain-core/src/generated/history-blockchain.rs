pub(crate) fn ecc_balances_nano(balance: &tvm_block::CurrencyCollection)
    -> Result<std::collections::HashMap<u32, u128>, String> {
    (1..=3).map(|token| {
        let amount = match balance.get_other(token).map_err(|e| format!("Token balance: {e}"))? {
            Some(value) => value.value().to_u128().ok_or("Token balance exceeds uint128")?,
            None => 0,
        };
        Ok((token, amount))
    }).collect()
}

pub(crate) fn b64_decode(s: &str) -> Result<Vec<u8>, String> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(s.trim())
        .map_err(|e| format!("base64 decode: {}", e))
}

pub(crate) fn b64_encode(data: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(data)
}

pub fn to_sdk3_address(address_0x: &str) -> String {
    let account_id = address_0x.trim_start_matches("0:");
    format!("{}::{}", DAPP_ID, account_id)
}
