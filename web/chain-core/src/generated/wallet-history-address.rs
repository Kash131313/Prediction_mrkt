pub fn recipient_address(value: &str) -> Result<String,String> {
    let value=value.trim().to_ascii_lowercase();
    let id=if let Some((dapp,id))=value.split_once("::") {
        if dapp.len()!=64 || !dapp.bytes().all(|c|c.is_ascii_hexdigit()) || dapp=="0".repeat(64) {return Err("WALLET_TRANSFER_ADDRESS".into());}id
    } else {value.strip_prefix("0:").ok_or("WALLET_TRANSFER_ADDRESS")?};
    if id.len()!=64 || !id.bytes().all(|c|c.is_ascii_hexdigit()) || id=="0".repeat(64) {return Err("WALLET_TRANSFER_ADDRESS".into());}
    Ok(format!("0:{id}"))
}
