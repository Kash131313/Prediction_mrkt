#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecondaryConfig {
    pub enabled: bool,
    pub listing_fee_nano: String,
    pub sale_percent: u8,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PositionData {
    pub bet_id: u64,
    pub event_id: u64,
    pub event_title: String,
    pub event_status_code: u8,
    pub event_deadline: u32,
    pub owner: String,
    pub outcome_index: u8,
    pub outcome_label: String,
    pub pool_kind: u8,
    pub claimed: bool,
    pub listed: bool,
    pub amount_nano: String,
    pub ask_price_nano: String,
    // Данные события — нужны фронту, чтобы понять, кто НЕ может купить эту
    // позицию на вторичке (контракт запрещает покупку создателю публичного
    // события и обоим участникам приватного — buyBet, code 353).
    pub event_creator: String,
    pub event_opponent: String,
    pub event_is_private: bool,
    // 31.07.2026, Шаг 3 мультитокена: токен события (см. EventData.bet_token).
    pub bet_token: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ListingData {
    pub bet_id: u64,
    pub event_id: u64,
    pub event_title: String,
    pub event_status_code: u8,
    pub event_deadline: u32,
    pub seller: String,
    pub price_nano: String,
    pub active: bool,
    pub created_at: u32,
    pub outcome_index: u8,
    pub outcome_label: String,
    pub amount_nano: String,
    pub listing_fee_nano: String,
    pub sale_percent: u8,
    // Данные события — фронт по ним скрывает кнопку «Купить» тем, кому
    // контракт всё равно откажет (создатель публичного события, оба
    // участника приватного — buyBet, code 353).
    pub event_creator: String,
    pub event_opponent: String,
    pub event_is_private: bool,
    // 31.07.2026, Шаг 3 мультитокена: токен события (см. EventData.bet_token).
    pub bet_token: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ListingPage {
    pub listings: Vec<ListingData>,
    pub total: u64,
    pub index_revision: String,
    pub next_offset: Option<u64>,
}
