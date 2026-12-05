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

/// The contract performs the authoritative time check again when the message executes.
pub(super) fn finalization_from_snapshot(event_id: u64, now: u64,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<(FinalizationRequest,u32),String> {
    if event_id == 0 { return Err("Invalid event".into()); }
    let event = claims::map_fields(&get("events", &[])?, "events", event_id)?;
    let status = tok_u8(&event,"status")?;
    let end = tok_u32(&event,"coolingEnd")?;
    let winner = tok_u8(&event,"winner")?;
    if status != 3 || end == 0 || now < u64::from(end) || !(1..=2).contains(&winner) {
        return Err("Событие ещё не готово к завершению или его состояние изменилось. Обновите карточку.".into());
    }
    let token = tok_u32(&get("getEventToken", &[event_id_token(event_id)])?,"value0")?;
    token_id_str(token)?;
    Ok((FinalizationRequest{event_id,winner},token))
}

/// Deadline rules mirror triggerTimeout, including its strict greater-than boundary.
pub(super) fn timeout_from_snapshot(event_id: u64, now: u64,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<(TimeoutRequest,u32),String> {
    if event_id == 0 { return Err("Invalid event".into()); }
    let event = claims::map_fields(&get("events", &[])?, "events", event_id)?;
    let (refund_mode, deadline) = match tok_u8(&event,"status")? {
        1 => (1,tok_u32(&event,"resolveBy")?),
        2 => (4,tok_u32(&get("getEventTimingV2", &[event_id_token(event_id)])?,"bettingDeadline")?),
        _ => return Err("Событие уже изменилось: возврат по этому сроку недоступен. Обновите карточку.".into()),
    };
    if deadline == 0 || now <= u64::from(deadline) {
        return Err("Срок ещё не истёк или не удалось его определить. Обновите событие.".into());
    }
    let token = tok_u32(&get("getEventToken", &[event_id_token(event_id)])?,"value0")?;
    token_id_str(token)?;
    Ok((TimeoutRequest{event_id,refund_mode},token))
}

/// continueAutoSettlement applies _syncEvent only while the queue is unfinished.
/// This is a distinct path: triggerTimeout itself rejects DISPUTED events.
pub(super) fn dispute_timeout_from_snapshot(event_id:u64, reviewed_deadline:u32, now:u64,
    mut get:impl FnMut(&str,&[Token])->Result<Vec<Token>,String>,
)->Result<(TimeoutRequest,u32),String> {
    if event_id==0 || reviewed_deadline==0 {return Err("Обновите срок рассмотрения спора.".into());}
    let event=claims::map_fields(&get("events",&[])?,"events",event_id)?;
    let deadline=tok_u32(&event,"disputeExpiresAt")?;
    if tok_u8(&event,"status")?!=4 || deadline!=reviewed_deadline || now<=u64::from(deadline) {
        return Err("Срок или состояние спора изменились. Откройте подтверждение заново.".into());
    }
    let state=from_snapshot(event_id,|name,input|get(name,input))?;
    if state.status!=4 || state.completed || state.next_index>=state.total {
        return Err("Очередь расчёта уже обработана или недоступна. Обновите событие.".into());
    }
    Ok((TimeoutRequest{event_id,refund_mode:2},state.bet_token))
}

pub(super) fn resolution_from_snapshot(event_id: u64, wallet: &str, winner: u8, now: u64,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<(ResolutionRequest,u32),String> {
    if event_id == 0 || !(1..=2).contains(&winner) { return Err("Недопустимый исход или событие.".into()); }
    let event = claims::map_fields(&get("events", &[])?, "events", event_id)?;
    if !creation_receipt::same_address(wallet,&tok_address(&event,"creator")?)
        || tok_bool(&event,"isPrivate")? || tok_u8(&event,"status")? != 1 {
        return Err("Объявить результат может только создатель открытого публичного события.".into());
    }
    let deadline = tok_u32(&event,"deadline")?;
    let resolve_by = tok_u32(&event,"resolveBy")?;
    if deadline == 0 || resolve_by < deadline || now < u64::from(deadline) || now > u64::from(resolve_by)
        || tok_u8(&event,"outcomeCount")? != 2 {
        return Err("Срок объявления результата ещё не наступил, истёк или условия события неизвестны. Обновите карточку.".into());
    }
    let token = tok_u32(&get("getEventToken", &[event_id_token(event_id)])?,"value0")?;
    token_id_str(token)?;
    Ok((ResolutionRequest{event_id,winner},token))
}

/// Mirrors cancelEvent. Time expiry can also be applied by _syncEvent during delivery.
pub(super) fn cancellation_from_snapshot(event_id: u64, wallet: &str, expected_mode: u8, now: u64,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<(CancellationRequest,u32),String> {
    if event_id == 0 || ![3,4].contains(&expected_mode) { return Err("Обновите условия отмены события.".into()); }
    let event = claims::map_fields(&get("events", &[])?, "events", event_id)?;
    if !creation_receipt::same_address(wallet,&tok_address(&event,"creator")?)
        || ![1,2].contains(&tok_u8(&event,"status")?) {
        return Err("Отмена доступна только создателю открытого события или непринятого приглашения.".into());
    }
    let mode = if tok_bool(&event,"isPrivate")? && !tok_bool(&event,"inviteAccepted")? {
        let deadline = tok_u32(&event,"deadline")?;
        if deadline == 0 || now >= u64::from(deadline) {
            return Err("Срок отмены приглашения истёк. Обновите событие и проверьте возврат по сроку.".into());
        }
        4
    } else {
        let end = tok_u32(&event,"resolveBy")?;
        if end == 0 || now > u64::from(end) {
            return Err("Срок результата истёк. Обновите карточку и проверьте возврат по сроку.".into());
        }
        if tok_u128(&event,"totalPool")? != 0 { return Err("Отмена недоступна: в событии уже есть ставки.".into()); }
        3
    };
    if mode != expected_mode { return Err("Условия отмены изменились. Откройте подтверждение заново.".into()); }
    let token = tok_u32(&get("getEventToken", &[event_id_token(event_id)])?,"value0")?;
    token_id_str(token)?;
    Ok((CancellationRequest{event_id,refund_mode:mode},token))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn uint(name:&str,v:u128,bits:usize)->Token {Token::new(name,TokenValue::Uint(AbiUint::new(v,bits)))}
    fn fixture(name:&str,status:u8,pay:bool,next:u64,total:u64,completed:bool)->Vec<Token> {
        match name {
            "events" => vec![Token::new("events",TokenValue::Map(tvm_abi::ParamType::Uint(64),tvm_abi::ParamType::Tuple(vec![]),
                [("73".into(),TokenValue::Tuple(vec![uint("status",status as u128,8),Token::new("payWinnersEnabled",TokenValue::Bool(pay))]))].into_iter().collect()))],
            "getEventToken"=>vec![uint("value0",3,32)],
            "getConfig"=>vec![uint("value0",8,256)],
            "getAutoSettlementState"=>vec![uint("nextBetIndex",next as u128,64),uint("totalBetCount",total as u128,64),
                uint("paidPositions",0,64),Token::new("completed",TokenValue::Bool(completed))],
            _=>panic!("unexpected getter {name}"),
        }
    }
    #[test]
    fn settlement_availability_tracks_freeze_unfreeze_and_terminal_states() {
        for (status,pay,expected) in [(1,true,false),(2,true,false),(3,true,false),(4,true,false),(5,false,false),(7,true,false),(5,true,true),(6,false,true)] {
            let state=from_snapshot(73,|n,_|Ok(fixture(n,status,pay,10,20,false))).unwrap();
            assert_eq!(state.can_continue,expected,"status {status}");assert_eq!(state.batch_size,8);
        }
        for complete in [false,true] {
            let state=from_snapshot(73,|n,_|Ok(fixture(n,5,true,20,20,complete))).unwrap();
            assert!(!state.can_continue);assert!(state.completed);
        }
    }
    #[test]
    fn settlement_rejects_inconsistent_or_missing_snapshot_data() {
        for (next,total,completed) in [(21,20,false),(10,20,true)] {
            assert!(from_snapshot(73,|n,_|Ok(fixture(n,5,true,next,total,completed))).is_err());
        }
        for getter in ["events","getEventToken","getConfig","getAutoSettlementState"] {
            assert!(from_snapshot(73,|n,_|if n==getter {Err("missing".into())}else{Ok(fixture(n,5,true,0,20,false))}).is_err());
        }
        for batch in [0,9,10,11,240,241] {
            assert!(from_snapshot(73,|n,_|Ok(if n=="getConfig"{vec![uint("value0",batch,256)]}else{fixture(n,5,true,0,20,false)})).is_err());
        }
    }
    #[test]
    fn finalization_requires_cooling_boundary_valid_winner_and_known_currency() {
        for (status,end,winner,now,token,ok) in [(3,100,1,100,3,true),(3,100,2,101,1,true),
            (3,100,1,99,3,false),(3,0,1,100,3,false),(3,100,0,100,3,false),
            (3,100,3,100,3,false),(7,100,1,101,3,false),(4,100,1,101,3,false),
            (5,100,1,101,3,false),(6,100,1,101,3,false),(3,100,1,101,4,false)] {
            let result=finalization_from_snapshot(73,now,|name,_|{
                let mut data=fixture(name,status,true,0,20,false);
                if name=="events" {
                    let TokenValue::Map(_,_,values)=&mut data[0].value else {panic!()};
                    let TokenValue::Tuple(fields)=values.get_mut("73").unwrap() else {panic!()};
                    fields.push(uint("coolingEnd",end,32));fields.push(uint("winner",winner,8));
                } else if name=="getEventToken" { data=vec![uint("value0",token,32)]; }
                Ok(data)
            });
            assert_eq!(result.is_ok(),ok,"status {status} time {now} winner {winner} currency {token}");
        }
        assert!(finalization_from_snapshot(73,100,|_,_|Err("missing".into())).is_err());
    }

    #[test]
    fn timeout_uses_the_right_deadline_and_strict_boundary_for_both_paths() {
        for (status,resolve,betting,now,expected) in [(1,200,100,201,Some(1)),(1,200,100,200,None),
            (1,200,100,199,None),(1,0,100,201,None),(2,200,100,101,Some(4)),
            (2,200,100,100,None),(2,200,100,99,None),(2,200,0,201,None),
            (3,200,100,201,None),(4,200,100,201,None),(5,200,100,201,None),(6,200,100,201,None),(7,200,100,201,None)] {
            let result=timeout_from_snapshot(73,now,|name,_| {
                if name=="getEventTimingV2" {assert_eq!(status,2);return Ok(vec![uint("bettingDeadline",betting,32)]);}
                let mut data=fixture(name,status,true,0,20,false);
                if name=="events" {
                    let TokenValue::Map(_,_,values)=&mut data[0].value else {panic!()};
                    let TokenValue::Tuple(fields)=values.get_mut("73").unwrap() else {panic!()};
                    fields.push(uint("resolveBy",resolve,32));
                }
                Ok(data)
            });
            assert_eq!(result.ok().map(|(r,_)|r.refund_mode),expected,"status {status}, time {now}");
        }
    }
    #[test]
    fn timeout_never_guesses_missing_timing_or_currency() {
        for missing in ["events","getEventTimingV2","getEventToken"] {
            assert!(timeout_from_snapshot(73,101,|n,_| {
                if n==missing {return Err("missing".into());}
                Ok(if n=="getEventTimingV2" {vec![uint("bettingDeadline",100,32)]}else{fixture(n,2,true,0,20,false)})
            }).is_err());
        }
        assert!(timeout_from_snapshot(73,101,|n,_|Ok(match n {
            "getEventToken"=>vec![uint("value0",4,32)],"getEventTimingV2"=>vec![uint("bettingDeadline",100,32)],
            _=>fixture(n,2,true,0,20,false),
        })).is_err());
    }

    fn resolution_fixture(name:&str,status:u8,private:bool,deadline:u128,end:u128,token:u128)->Vec<Token> {
        if name=="getEventToken" {return vec![uint("value0",token,32)];}
        let mut data=fixture(name,status,true,0,20,false);
        let TokenValue::Map(_,_,values)=&mut data[0].value else {panic!()};
        let TokenValue::Tuple(fields)=values.get_mut("73").unwrap() else {panic!()};
        fields.extend([make_addr_token("creator",PM_ADDRESS).unwrap(),Token::new("isPrivate",TokenValue::Bool(private)),
            uint("deadline",deadline,32),uint("resolveBy",end,32),uint("outcomeCount",2,8)]);
        data
    }
    #[test]
    fn announcement_requires_creator_public_open_event_and_both_inclusive_time_boundaries() {
        for winner in [1,2] {
            for now in [100,200] {
                assert!(resolution_from_snapshot(73,PM_ADDRESS,winner,now,|n,_|Ok(resolution_fixture(n,1,false,100,200,3))).is_ok());
            }
        }
        for (status,private,deadline,end,now,winner,token) in [(1,false,100,200,99,1,3),(1,false,100,200,201,1,3),
            (1,false,0,200,100,1,3),(1,false,100,99,100,1,3),(1,true,100,200,100,1,3),
            (2,false,100,200,100,1,3),(3,false,100,200,100,1,3),(4,false,100,200,100,1,3),
            (5,false,100,200,100,1,3),(6,false,100,200,100,1,3),(7,false,100,200,100,1,3),
            (1,false,100,200,100,0,3),(1,false,100,200,100,3,3),(1,false,100,200,100,1,4)] {
            assert!(resolution_from_snapshot(73,PM_ADDRESS,winner,now,|n,_|Ok(resolution_fixture(n,status,private,deadline,end,token))).is_err());
        }
        let foreign=format!("0:{}","1".repeat(64));
        assert!(resolution_from_snapshot(73,&foreign,1,100,|n,_|Ok(resolution_fixture(n,1,false,100,200,1))).is_err());
        let wrong_dapp=format!("{}::{}","f".repeat(64),&PM_ADDRESS[2..]);
        assert!(resolution_from_snapshot(73,&wrong_dapp,1,100,|n,_|Ok(resolution_fixture(n,1,false,100,200,1))).is_err());
        let correct_dapp=format!("{}::{}",DAPP_ID,&PM_ADDRESS[2..]);
        assert!(resolution_from_snapshot(73,&correct_dapp,1,100,|n,_|Ok(resolution_fixture(n,1,false,100,200,1))).is_ok());
    }
    #[test]
    fn announcement_missing_creator_timing_or_currency_never_uses_defaults() {
        for missing in ["creator","status","isPrivate","deadline","resolveBy","outcomeCount"] {
            assert!(resolution_from_snapshot(73,PM_ADDRESS,1,100,|n,_| {
                let mut data=resolution_fixture(n,1,false,100,200,3);
                if n=="events" {
                    let TokenValue::Map(_,_,values)=&mut data[0].value else {panic!()};
                    let TokenValue::Tuple(fields)=values.get_mut("73").unwrap() else {panic!()};
                    fields.retain(|t|t.name!=missing);
                } Ok(data)
            }).is_err(),"{missing}");
        }
        assert!(resolution_from_snapshot(73,PM_ADDRESS,1,100,|_,_|Err("offline".into())).is_err());
    }

    fn cancellation_fixture(name:&str,private:bool,accepted:bool,pool:u128,status:u8)->Vec<Token> {
        let mut data=resolution_fixture(name,status,private,100,200,3);
        if name=="events" {
            let TokenValue::Map(_,_,values)=&mut data[0].value else {panic!()};
            let TokenValue::Tuple(fields)=values.get_mut("73").unwrap() else {panic!()};
            fields.extend([Token::new("inviteAccepted",TokenValue::Bool(accepted)),uint("totalPool",pool,128)]);
        }
        data
    }
    #[test]
    fn cancellation_distinguishes_empty_public_events_and_unaccepted_invitations() {
        for now in [99,100,101,200] {
            assert!(cancellation_from_snapshot(73,PM_ADDRESS,3,now,|n,_|Ok(cancellation_fixture(n,false,false,0,1))).is_ok());
        }
        assert!(cancellation_from_snapshot(73,PM_ADDRESS,3,201,|n,_|Ok(cancellation_fixture(n,false,false,0,1))).is_err());
        for (private,accepted,pool,status,mode,now,ok) in [
            (false,false,1,1,3,99,false),(false,false,u128::MAX,1,3,99,false),
            (true,false,100,2,4,99,true),(true,false,100,2,4,100,false),(true,false,100,2,4,101,false),
            (true,true,100,1,3,99,false),(true,true,0,1,3,99,true),
            (true,false,100,2,3,99,false),(false,false,0,1,4,99,false),
            (false,false,0,3,3,99,false),(false,false,0,4,3,99,false),
            (false,false,0,5,3,99,false),(false,false,0,6,3,99,false),(false,false,0,7,3,99,false)] {
            assert_eq!(cancellation_from_snapshot(73,PM_ADDRESS,mode,now,|n,_|Ok(cancellation_fixture(n,private,accepted,pool,status))).is_ok(),ok);
        }
        for wallet in [format!("0:{}","1".repeat(64)),format!("{}::{}","f".repeat(64),&PM_ADDRESS[2..])] {
            assert!(cancellation_from_snapshot(73,&wallet,3,99,|n,_|Ok(cancellation_fixture(n,false,false,0,1))).is_err());
        }
        let sdk3=format!("{}::{}",DAPP_ID,&PM_ADDRESS[2..]);
        assert!(cancellation_from_snapshot(73,&sdk3,3,99,|n,_|Ok(cancellation_fixture(n,false,false,0,1))).is_ok());
    }
    #[test]
    fn cancellation_missing_rights_pool_or_invitation_deadline_never_defaults_to_permission() {
        for (private,missing) in [(false,"creator"),(false,"status"),(false,"isPrivate"),(false,"totalPool"),(false,"resolveBy"),
            (true,"inviteAccepted"),(true,"deadline")] {
            assert!(cancellation_from_snapshot(73,PM_ADDRESS,if private{4}else{3},99,|n,_| {
                let mut data=cancellation_fixture(n,private,false,0,if private{2}else{1});
                if n=="events" {
                    let TokenValue::Map(_,_,values)=&mut data[0].value else {panic!()};
                    let TokenValue::Tuple(fields)=values.get_mut("73").unwrap() else {panic!()};
                    fields.retain(|t|t.name!=missing);
                } Ok(data)
            }).is_err(),"{missing}");
        }
        for token in [0,4] {
            assert!(cancellation_from_snapshot(73,PM_ADDRESS,3,99,|n,_|Ok(if n=="getEventToken" {
                vec![uint("value0",token,32)]
            }else{cancellation_fixture(n,false,false,0,1)})).is_err());
        }
        assert!(cancellation_from_snapshot(73,PM_ADDRESS,3,99,|_,_|Err("offline".into())).is_err());
    }

    fn dispute_fixture(name:&str,status:u8,deadline:u32,token:u32,next:u64,total:u64,completed:bool)->Vec<Token> {
        let mut data=fixture(name,status,false,next,total,completed);
        if name=="events" {
            let TokenValue::Map(_,_,values)=&mut data[0].value else {panic!()};
            let TokenValue::Tuple(fields)=values.get_mut("73").unwrap() else {panic!()};
            fields.push(uint("disputeExpiresAt",deadline.into(),32));
        } else if name=="getEventToken" {data=vec![uint("value0",token.into(),32)];}
        data
    }
    #[test]
    fn dispute_deadline_refund_requires_exact_reviewed_time_unfinished_queue_and_currency() {
        for token in 1..=3 {
            for (status,deadline,reviewed,now,next,total,complete,ok) in [
                (4,100,100,99,0,3,false,false),(4,100,100,100,0,3,false,false),
                (4,100,100,101,0,3,false,true),(4,100,100,101,1,3,false,true),
                (4,100,101,102,0,3,false,false),(4,0,0,101,0,3,false,false),
                (4,100,100,101,0,0,false,false),(4,100,100,101,3,3,true,false),
                (4,100,100,101,3,3,false,false),(4,100,100,101,4,3,false,false),
                (1,100,100,101,0,3,false,false),(2,100,100,101,0,3,false,false),
                (3,100,100,101,0,3,false,false),(5,100,100,101,0,3,false,false),
                (6,100,100,101,0,3,false,false),(7,100,100,101,0,3,false,false)] {
                let result=dispute_timeout_from_snapshot(73,reviewed,now,|n,_|Ok(dispute_fixture(n,status,deadline,token,next,total,complete)));
                assert_eq!(result.is_ok(),ok,"status {status} now {now} currency {token}");
                if let Ok((r,actual_token))=result {assert_eq!(r.refund_mode,2);assert_eq!(actual_token,token);}
            }
        }
        for token in [0,4] {assert!(dispute_timeout_from_snapshot(73,100,101,|n,_|Ok(dispute_fixture(n,4,100,token,0,3,false))).is_err());}
    }
    #[test]
    fn dispute_timeout_unknown_time_queue_or_currency_does_not_enable_a_request() {
        for missing in ["events","getAutoSettlementState","getEventToken","getConfig"] {
            assert!(dispute_timeout_from_snapshot(73,100,101,|n,_|if n==missing{Err("offline".into())}
                else{Ok(dispute_fixture(n,4,100,3,0,3,false))}).is_err(),"{missing}");
        }
        assert!(dispute_timeout_from_snapshot(73,100,101,|n,_|{
            let mut data=dispute_fixture(n,4,100,3,0,3,false);
            if n=="events" {
                let TokenValue::Map(_,_,values)=&mut data[0].value else {panic!()};
                let TokenValue::Tuple(fields)=values.get_mut("73").unwrap() else {panic!()};
                fields.retain(|t|t.name!="disputeExpiresAt");
            }Ok(data)
        }).is_err());
    }

}
