#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WalletNameEntry {
    pub address: String,
    pub name: String,
}

fn wallet_names_from_tokens(tokens:Vec<Token>) -> Result<Vec<WalletNameEntry>, String> {

    let map_token = tokens
        .iter()
        .find(|t| t.name == "walletNamesByAddress")
        .ok_or_else(|| "Поле walletNamesByAddress не найдено".to_string())?;
    if let TokenValue::Map(_, _, ref map) = map_token.value {
        let mut out = Vec::with_capacity(map.len());
        for (addr, value) in map.iter() {
            if let TokenValue::String(name) = value {
                out.push(WalletNameEntry {
                    address: addr.clone(),
                    name: name.clone(),
                });
            }
        }
        Ok(out)
    } else {
        Err("Неверный тип ответа (ожидался map для walletNamesByAddress)".to_string())
    }
}
