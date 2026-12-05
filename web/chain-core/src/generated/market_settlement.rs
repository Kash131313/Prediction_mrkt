//! Read-only settlement availability from one snapshot, without changing event state.
use super::*;
#[derive(Debug, Serialize)]
pub struct SettlementState {
    pub event_id: u64, pub status: u8, pub bet_token: u32,
    pub next_index: u64, pub total: u64, pub completed: bool,
    pub frozen: bool, pub can_continue: bool, pub batch_size: u64,
}
pub(super) fn from_snapshot(event_id: u64, mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<SettlementState,String> {
    if event_id == 0 { return Err("Invalid event".into()); }
    let event = claims::map_fields(&get("events", &[])?, "events", event_id)?;
    let status = tok_u8(&event,"status")?;
    let pay_winners = tok_bool(&event,"payWinnersEnabled")?;
    if !(1..=7).contains(&status) { return Err("Unsupported event status".into()); }
    let data = get("getAutoSettlementState", &[event_id_token(event_id)])?;
    let next_index = tok_u64(&data,"nextBetIndex")?;
    let total = tok_u64(&data,"totalBetCount")?;
    let completed = tok_bool(&data,"completed")?;
    let paid = tok_u64(&data,"paidPositions")?;
    if next_index > total || paid > next_index || (completed && next_index != total) { return Err("Invalid settlement progress".into()); }
    let token = tok_u32(&get("getEventToken", &[event_id_token(event_id)])?,"value0")?;
    token_id_str(token)?;
    let batch_size = tok_u64(&get("getConfig", &[Token::new("key",TokenValue::Uint(AbiUint::new(59,32)))])?,"value0")?;
    if batch_size == 0 || batch_size > 8 { return Err("Размер партии расчёта должен быть от 1 до 8. Обновите настройки маркета.".into()); }
    let frozen = status == 7 || (status == 5 && !pay_winners);
    let can_continue = !frozen && (status == 6 || status == 5 && pay_winners) && !completed && next_index < total;
    Ok(SettlementState {event_id,status,bet_token:token,next_index,total,completed:completed || next_index==total,
        frozen,can_continue,batch_size})
}

