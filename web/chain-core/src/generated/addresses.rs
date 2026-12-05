pub fn extract_account_id(address: &str) -> String {
    if let Some(idx) = address.find("::") {
        address[idx + 2..].to_string()
    } else {
        address.trim_start_matches("0:").to_string()
    }
}

pub fn to_legacy_address(address: &str) -> String {
    let account_id = extract_account_id(address);
    format!("0:{}", account_id)
}
