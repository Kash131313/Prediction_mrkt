#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Quote {
    pub wallet: String,
    pub from_token: String,
    pub to_token: String,
    pub amount_in_nano: String,
    pub amount_out_nano: String,
    pub rate_num: String,
    pub rate_den: String,
    pub min_amount_nano: String,
    pub max_amount_nano: String,
    pub max_amount_in_nano: String,
    pub available_amount_out_nano: String,
    pub wallet_amount_nano: String,
    pub vmshell_nano: String,
    pub vault_value_nano: String,
    pub reserve_vmshell_nano: String,
    pub expires_at: u64,
}
// Read-only calculation remains available when the entered amount cannot be sent.
// Only `quote: Some` is executable; durable operations keep the existing Quote format.
#[derive(Clone, Debug, Serialize)]
pub struct Preview {
    pub wallet: String,
    pub from_token: String,
    pub to_token: String,
    pub amount_in_nano: String,
    pub amount_out_nano: String,
    pub rate_num: String,
    pub rate_den: String,
    pub min_amount_nano: String,
    pub max_amount_nano: String,
    pub max_amount_in_nano: String,
    pub available_amount_out_nano: String,
    pub wallet_amount_nano: String,
    pub enabled: bool,
    pub paused: bool,
    pub reason: Option<String>,
    pub quote: Option<Quote>,
}
impl Preview {
    fn reason(&self) -> Result<Option<&'static str>, String> {
        let n = units(&self.amount_in_nano)?;
        Ok(if self.paused { Some("EXCHANGE_PAUSED") }
        else if !self.enabled || units(&self.rate_num)? == 0 || units(&self.rate_den)? == 0 { Some("EXCHANGE_DISABLED") }
        else if n == 0 { Some("EXCHANGE_EMPTY") }
        else if n < units(&self.min_amount_nano)? { Some("EXCHANGE_MINIMUM") }
        else if units(&self.max_amount_nano)? > 0 && n > units(&self.max_amount_nano)? { Some("EXCHANGE_LIMIT") }
        else if n > units(&self.max_amount_in_nano)? || units(&self.amount_out_nano)? > units(&self.available_amount_out_nano)? { Some("EXCHANGE_LIQUIDITY") }
        else if units(&self.amount_out_nano)? == 0 { Some("EXCHANGE_TOO_SMALL") }
        else if n > units(&self.wallet_amount_nano)? { Some("EXCHANGE_BALANCE") }
        else { None })
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Pending,
    Delivered,
    Refunded,
    Rejected,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Operation {
    pub message_id: String,
    pub body_hash: String,
    pub signer: String,
    pub quote: Quote,
    pub expires_at: u32,
    pub created_at: u64,
    pub outcome: Outcome,
    pub received_nano: Option<String>,
    pub receipt_id: Option<String>,
}
#[derive(Clone, Debug, Serialize)]
pub struct State {
    pub entries: Vec<Operation>,
    pub blocked: bool,
    pub other_pending: bool,
    pub unidentified: bool,
}
