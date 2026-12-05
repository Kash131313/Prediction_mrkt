#[derive(Debug, Serialize)]
pub struct PurchaseQuote {
    pub event_id: u64, pub bet_id: u64, pub seller: String, pub price: String, pub bet_token: u32,
    pub sale_percent: u8, pub fee_recipient: String,
}
fn purchase_quote_from_tokens(bet_id: u64, wallet: &str, listing: &[Token], position: &[Token], meta: &[Token], config: &[Token], revenue: &[Token], bet_token: u32, now: u64) -> Result<PurchaseQuote, String> {
    token_id_str(bet_token)?;
    let event_id = tok_u64(listing, "eventId")?;
    let seller = tok_address(listing, "seller")?;
    let price = tok_u128(listing, "price")?;
    let private = tok_bool(meta, "isPrivate")?;
    if bet_id == 0 || event_id == 0 || price == 0 || !tok_bool(listing, "active")?
        || tok_u64(position, "eventId")? != event_id || !tok_bool(position, "listed")?
        || tok_bool(position, "claimed")? || tok_u128(position, "askPrice")? != price
        || !creation_receipt::same_address(&tok_address(position, "owner")?, &seller)
        || creation_receipt::same_address(&seller, wallet)
        || tok_u8(meta, "status")? != 1 || now >= tok_u32(meta, "deadline")? as u64
        || creation_receipt::same_address(&tok_address(meta, "creator")?, wallet)
        || (private && creation_receipt::same_address(&tok_address(meta, "opponent")?, wallet)) {
        return Err("Listing is unavailable, changed, expired or cannot be bought by this wallet".into());
    }
    let sale_percent = tok_u8(config, "secondarySalePercent")?;
    if sale_percent > 100 { return Err("Unknown sale commission".into()); }
    let recipient = tok_address(revenue, "revenueAddress")?;
    let fee_recipient = crate::blockchain::to_legacy_address(&recipient);
    if !creation_receipt::same_address(&recipient, &fee_recipient)
        || fee_recipient == format!("0:{}", "0".repeat(64)) {
        return Err("Cannot verify sale commission recipient".into());
    }
    Ok(PurchaseQuote { event_id, bet_id, seller, price: price.to_string(), bet_token, sale_percent, fee_recipient })
}
