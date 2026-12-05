//! Private-result preflight against one immutable, freshly fetched account snapshot.
use super::*;

pub(super) fn from_snapshot(event_id:u64,wallet:&str,winner:u8,confirm:bool,now:u64,
    mut get:impl FnMut(&str,&[Token])->Result<Vec<Token>,String>,
)->Result<(PrivateResultRequest,u32),String> {
    if event_id==0 || ![1,2].contains(&winner) { return Err("Выберите действующий исход частного пари.".into()); }
    let event=claims::map_fields(&get("events",&[])?,"events",event_id)?;
    let creator=tok_address(&event,"creator")?;
    let opponent=tok_address(&event,"opponent")?;
    let is_creator=creation_receipt::same_address(wallet,&creator);
    let is_opponent=creation_receipt::same_address(wallet,&opponent);
    if !tok_bool(&event,"isPrivate")? || !tok_bool(&event,"inviteAccepted")?
        || tok_u8(&event,"status")?!=1 || is_creator==is_opponent {
        return Err("Результат доступен только двум участникам принятого открытого частного пари.".into());
    }
    let deadline=tok_u32(&event,"deadline")?;
    let end=tok_u32(&event,"resolveBy")?;
    if deadline==0 || end<deadline || now<u64::from(deadline) || now>u64::from(end) {
        return Err("Срок результата ещё не наступил, истёк или неизвестен. Обновите пари.".into());
    }
    let pending=tok_u8(&event,"pendingWinner")?;
    if confirm {
        let proposer=tok_address(&event,"privateResultProposer")?;
        let other=if is_creator {&opponent}else{&creator};
        let other_approved=tok_bool(&event,if is_creator {"opponentPrivateResultApproved"}else{"creatorPrivateResultApproved"})?;
        let self_approved=tok_bool(&event,if is_creator {"creatorPrivateResultApproved"}else{"opponentPrivateResultApproved"})?;
        if pending!=winner || !creation_receipt::same_address(&proposer,other) || !other_approved || self_approved {
            return Err("Подтвердить можно только текущий исход, предложенный другой стороной. Обновите пари.".into());
        }
    } else if pending!=255 {
        return Err("Исход уже предложен или его состояние неизвестно. Обновите пари.".into());
    }
    let token=tok_u32(&get("getEventToken",&[event_id_token(event_id)])?,"value0")?;
    token_id_str(token)?;
    Ok((PrivateResultRequest{event_id,winner,confirm},token))
}

#[cfg(test)]
mod tests {
    use super::*;
    const CREATOR:&str="0:1111111111111111111111111111111111111111111111111111111111111111";
    const OPPONENT:&str="0:2222222222222222222222222222222222222222222222222222222222222222";
    fn uint(name:&str,n:u128,bits:usize)->Token {Token::new(name,TokenValue::Uint(AbiUint::new(n,bits)))}
    fn boolean(name:&str,v:bool)->Token {Token::new(name,TokenValue::Bool(v))}
    fn fields(pending:u8,proposer:&str)->Vec<Token> {
        vec![make_addr_token("creator",CREATOR).unwrap(),make_addr_token("opponent",OPPONENT).unwrap(),
            boolean("isPrivate",true),boolean("inviteAccepted",true),uint("status",1,8),uint("deadline",100,32),uint("resolveBy",200,32),
            uint("pendingWinner",pending as u128,8),make_addr_token("privateResultProposer",proposer).unwrap(),
            boolean("creatorPrivateResultApproved",pending!=255 && proposer==CREATOR),
            boolean("opponentPrivateResultApproved",pending!=255 && proposer==OPPONENT)]
    }
    fn run(wallet:&str,winner:u8,confirm:bool,now:u64,fields:Vec<Token>,token:u128)->Result<(PrivateResultRequest,u32),String> {
        from_snapshot(73,wallet,winner,confirm,now,|name,_| Ok(match name {
            "events"=>vec![Token::new("events",TokenValue::Map(tvm_abi::ParamType::Uint(64),tvm_abi::ParamType::Tuple(vec![]),
                [("73".into(),TokenValue::Tuple(fields.clone()))].into_iter().collect()))],
            "getEventToken"=>vec![uint("value0",token,32)],_=>panic!("unexpected getter"),
        }))
    }
    #[test]
    fn either_participant_can_propose_both_outcomes_inside_the_inclusive_window() {
        for wallet in [CREATOR,OPPONENT] {for winner in [1,2] {for now in [100,150,200] {
            let (r,t)=run(wallet,winner,false,now,fields(255,CREATOR),3).unwrap();assert!(!r.confirm);assert_eq!(r.winner,winner);assert_eq!(t,3);
        }}}
        for now in [99,201] {assert!(run(CREATOR,1,false,now,fields(255,CREATOR),3).is_err());}
        for pending in [0,1,2] {assert!(run(CREATOR,1,false,100,fields(pending,CREATOR),3).is_err());}
        for winner in [0,3,255] {assert!(run(CREATOR,winner,false,100,fields(255,CREATOR),3).is_err());}
        assert!(run(PM_ADDRESS,1,false,100,fields(255,CREATOR),3).is_err());
        let sdk3=format!("{}::{}",DAPP_ID,&CREATOR[2..]);assert!(run(&sdk3,1,false,100,fields(255,CREATOR),3).is_ok());
        let foreign=format!("{}::{}","f".repeat(64),&CREATOR[2..]);assert!(run(&foreign,1,false,100,fields(255,CREATOR),3).is_err());
    }
    #[test]
    fn confirmation_requires_the_other_proposer_exact_choice_and_one_remaining_approval() {
        for (wallet,proposer) in [(CREATOR,OPPONENT),(OPPONENT,CREATOR)] {for winner in [1,2] {
            for now in [100,200] {assert!(run(wallet,winner,true,now,fields(winner,proposer),1).is_ok());}
            assert!(run(wallet,winner,true,99,fields(winner,proposer),1).is_err());
            assert!(run(wallet,winner,true,201,fields(winner,proposer),1).is_err());
            assert!(run(wallet,3-winner,true,100,fields(winner,proposer),1).is_err());
            assert!(run(proposer,winner,true,100,fields(winner,proposer),1).is_err());
            assert!(run(wallet,winner,true,100,fields(winner,PM_ADDRESS),1).is_err());
            for name in ["creatorPrivateResultApproved","opponentPrivateResultApproved"] {
                let mut data=fields(winner,proposer);let field=data.iter_mut().find(|t|t.name==name).unwrap();
                let TokenValue::Bool(value)=&mut field.value else {panic!()};*value=!*value;
                assert!(run(wallet,winner,true,100,data,1).is_err());
            }
        }}
    }
    #[test]
    fn private_result_rejects_missing_fields_invalid_stage_and_unknown_currency() {
        for name in ["creator","opponent","isPrivate","inviteAccepted","status","deadline","resolveBy","pendingWinner",
            "privateResultProposer","creatorPrivateResultApproved","opponentPrivateResultApproved"] {
            let mut data=fields(1,CREATOR);data.retain(|t|t.name!=name);
            assert!(run(OPPONENT,1,true,100,data,3).is_err(),"{name}");
        }
        for replacement in [boolean("isPrivate",false),boolean("inviteAccepted",false),uint("status",2,8),uint("status",3,8),
            uint("status",4,8),uint("status",5,8),uint("status",6,8),uint("status",7,8),uint("deadline",0,32),uint("resolveBy",99,32)] {
            let mut data=fields(1,CREATOR);data.retain(|t|t.name!=replacement.name);data.push(replacement);
            assert!(run(OPPONENT,1,true,100,data,3).is_err());
        }
        for token in [0,4] {assert!(run(CREATOR,1,false,100,fields(255,CREATOR),token).is_err());}
        assert!(from_snapshot(73,CREATOR,1,false,100,|_,_|Err("offline".into())).is_err());
    }
}
