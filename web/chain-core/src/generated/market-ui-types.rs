#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventData {
    pub id: u64,
    pub creator: String,
    pub opponent: String,
    pub title: String,
    pub category: String,
    pub sources: String,
    // Неизменяемое правило определения результата. Поле уже есть в PM5,
    // раньше приложение ошибочно всегда отправляло в него пустую строку.
    pub conditions: String,
    pub created_at: u32,
    pub outcome_count: u8,
    pub betting_deadline: u32, // после этого новые первичные ставки закрыты
    pub deadline: u32,         // дедлайн события; до него вторичка продолжает работать
    pub status_code: u8,
    pub fee_percent: u8,
    pub platform_percent: u8,
    pub total_pool: String, // в нано NACKL
    pub private_pool: String,
    pub public_pool: String,
    pub creator_deposit: String,
    pub required_public_deposit: String,
    pub participant_count: u32,
    pub winner: u8, // 255 = не объявлен
    pub resolved: bool,
    pub cancelled: bool,
    pub disputed: bool,
    pub is_private: bool,
    pub invite_accepted: bool,
    pub is_published: bool,
    pub creator_outcome: u8,
    pub opponent_outcome: u8,
    pub pending_winner: u8,
    pub result_proposer: String,
    pub creator_publication_approved: bool,
    pub opponent_publication_approved: bool,
    pub cooling_end: u32, // Unix timestamp: конец фазы охлаждения (0 если не начата)
    // Ещё две вехи из getEventTiming — нужны экрану события, чтобы показывать
    // таймер не только до дедлайна, но и в каждой последующей фазе:
    pub resolve_by: u32, // до какого времени создатель обязан объявить результат
    pub dispute_expires_at: u32, // до какого времени админ должен решить открытый спор (0 если спора нет)
    pub outcomes: Vec<String>,   // названия исходов
    pub pools: Vec<String>,      // пулы исходов в нано
    // 18.07.2026: снимок лимитов ставки НА МОМЕНТ СОЗДАНИЯ события (eventConfigs[eventId],
    // как и fee_percent/creator_deposit выше) — не текущий живой конфиг. Раньше экран
    // ставки вообще их не читал, минимум был жёстко зашит "1 NACKL" (см. market-event.js).
    pub min_bet: String, // нано в валюте события (bet_token)
    pub max_bet: String, // нано в валюте события, 0 = без лимита
    // 31.07.2026, Шаг 3 мультитокена: токен события (1=NACKL/2=SHELL/3=USDC).
    // У событий, созданных до этого апгрейда, контракт сам возвращает 1
    // (см. _eventTokenOf в PredictionMarketV5.sol) — отдельно на фронте
    // ничего дополнительно подставлять не нужно.
    pub bet_token: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InvitationPage {
    pub ids: Vec<u64>,
    pub total: u64,
}
pub(crate) fn token_decimals(token_id: u32) -> u32 {
    match token_id {
        TOKEN_USDC => 6,
        _ => 9, // TOKEN_NACKL, TOKEN_SHELL и любой нераспознанный по умолчанию
    }
}
fn fmt_nano_token(nano: u128, token_id: u32) -> String {
    let decimals = token_decimals(token_id) as usize;
    let scale = 10u128.pow(decimals as u32);
    let fraction = format!("{:0width$}", nano % scale, width = decimals);
    let fraction = fraction.trim_end_matches('0');
    if fraction.is_empty() { (nano / scale).to_string() }
    else { format!("{}.{fraction}", nano / scale) }
}
fn token_config_key(base_key: u32, token_id: u32) -> u32 {
    match token_id {
        TOKEN_SHELL => base_key + 1000,
        TOKEN_USDC => base_key + 2000,
        _ => base_key,
    }
}
