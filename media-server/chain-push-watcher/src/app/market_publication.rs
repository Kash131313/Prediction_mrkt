//! Exact publication deposit and permissions from one fresh account snapshot.
use super::*;

#[derive(Debug,Serialize)]
pub struct PublicationQuote { pub event_id:u64, pub amount:String, pub bet_token:u32, pub other_approved:bool }

pub(super) fn from_snapshot(event_id:u64,wallet:&str,now:u64,
    mut get:impl FnMut(&str,&[Token])->Result<Vec<Token>,String>,
)->Result<PublicationQuote,String> {
    if event_id==0 { return Err("Недопустимое пари.".into()); }
    let event=claims::map_fields(&get("events",&[])?,"events",event_id)?;
    let creator=creation_receipt::same_address(wallet,&tok_address(&event,"creator")?);
    let opponent=creation_receipt::same_address(wallet,&tok_address(&event,"opponent")?);
    if creator==opponent || !tok_bool(&event,"isPrivate")? || !tok_bool(&event,"inviteAccepted")?
        || tok_bool(&event,"isPublished")? || tok_u8(&event,"status")?!=1 {
        return Err("Публикация доступна только сторонам принятого открытого частного пари.".into());
    }
    let mine=if creator {"creatorPublicationApproved"}else{"opponentPublicationApproved"};
    let other=if creator {"opponentPublicationApproved"}else{"creatorPublicationApproved"};
    if tok_bool(&event,mine)? { return Err("Вы уже согласились на публикацию. Обновите пари.".into()); }
    let other_approved=tok_bool(&event,other)?;
    let timing=get("getEventTimingV2",&[event_id_token(event_id)])?;
    let deadline=tok_u32(&timing,"bettingDeadline")?;
    if deadline==0 || now>=u64::from(deadline) { return Err("Срок публикации истёк или неизвестен.".into()); }
    let amount=tok_u128(&event,"requiredPublicDeposit")? / 2;
    // The deployed contract emits only the SECOND approval. A zero payment cannot
    // distinguish the first approval from a terminal no-op using its message chain.
    if amount==0 { return Err("Публикация с нулевым залогом пока недоступна: контракт не даёт проверить первое согласие.".into()); }
    let bet_token=tok_u32(&get("getEventToken",&[event_id_token(event_id)])?,"value0")?;
    token_id_str(bet_token)?;
    Ok(PublicationQuote{event_id,amount:amount.to_string(),bet_token,other_approved})
}

#[cfg(test)]
mod tests {
    use super::*;
    const CREATOR:&str="0:1111111111111111111111111111111111111111111111111111111111111111";
    const OPPONENT:&str="0:2222222222222222222222222222222222222222222222222222222222222222";
    fn uint(name:&str,n:u128,bits:usize)->Token {Token::new(name,TokenValue::Uint(AbiUint::new(n,bits)))}
    fn boolean(name:&str,b:bool)->Token {Token::new(name,TokenValue::Bool(b))}
    fn fields(deposit:u128)->Vec<Token> {vec![make_addr_token("creator",CREATOR).unwrap(),make_addr_token("opponent",OPPONENT).unwrap(),
        boolean("isPrivate",true),boolean("inviteAccepted",true),boolean("isPublished",false),uint("status",1,8),
        boolean("creatorPublicationApproved",false),boolean("opponentPublicationApproved",false),uint("requiredPublicDeposit",deposit,128)]}
    fn run(wallet:&str,data:Vec<Token>,deadline:u128,now:u64,token:u128)->Result<PublicationQuote,String> {
        from_snapshot(73,wallet,now,|name,_|Ok(match name {
            "events"=>vec![Token::new("events",TokenValue::Map(tvm_abi::ParamType::Uint(64),tvm_abi::ParamType::Tuple(vec![]),
                [("73".into(),TokenValue::Tuple(data.clone()))].into_iter().collect()))],
            "getEventTimingV2"=>vec![uint("bettingDeadline",deadline,32)],
            "getEventToken"=>vec![uint("value0",token,32)],_=>panic!("unexpected getter"),
        }))
    }
    #[test]
    fn publication_divides_exactly_in_all_currencies_including_odd_and_maximal_deposits() {
        for wallet in [CREATOR,OPPONENT] {for token in [1,2,3] {for deposit in [2,3,9_007_199_254_740_993,u128::MAX] {
            let quote=run(wallet,fields(deposit),200,100,token).unwrap();
            assert_eq!(quote.amount,(deposit/2).to_string());assert_eq!(quote.bet_token,token as u32);assert!(!quote.other_approved);
        }}}
        for deposit in [0,1] {assert!(run(CREATOR,fields(deposit),200,100,3).is_err());}
        for token in [0,4] {assert!(run(CREATOR,fields(2),200,100,token).is_err());}
    }
    #[test]
    fn publication_requires_known_open_accepted_state_and_unexpired_betting_deadline() {
        for replacement in [boolean("isPrivate",false),boolean("inviteAccepted",false),boolean("isPublished",true),
            boolean("creatorPublicationApproved",true),uint("status",2,8),uint("status",3,8),uint("status",4,8),uint("status",5,8),uint("status",6,8),uint("status",7,8)] {
            let mut data=fields(100);data.retain(|t|t.name!=replacement.name);data.push(replacement);
            assert!(run(CREATOR,data,200,100,3).is_err());
        }
        for missing in fields(100).iter().map(|t|t.name.clone()) {
            let mut data=fields(100);data.retain(|t|t.name!=missing);assert!(run(CREATOR,data,200,100,3).is_err());
        }
        for deadline in [0,99,100] {assert!(run(CREATOR,fields(100),deadline,100,3).is_err());}
        assert!(run(CREATOR,fields(100),101,100,3).is_ok());
        assert!(from_snapshot(0,CREATOR,100,|_,_|panic!("invalid ID")).is_err());
        assert!(from_snapshot(73,CREATOR,100,|_,_|Err("offline".into())).is_err());
    }
    #[test]
    fn publication_permission_is_participant_specific_but_other_side_may_approve_concurrently() {
        let mut data=fields(100);data.retain(|t|t.name!="opponentPublicationApproved");data.push(boolean("opponentPublicationApproved",true));
        assert!(run(CREATOR,data.clone(),200,100,3).unwrap().other_approved);
        assert!(run(OPPONENT,data.clone(),200,100,3).is_err());
        assert!(run(PM_ADDRESS,data.clone(),200,100,3).is_err());
        assert!(run(&format!("{}::{}",DAPP_ID,&CREATOR[2..]),data.clone(),200,100,3).is_ok());
        assert!(run(&format!("{}::{}","f".repeat(64),&CREATOR[2..]),data.clone(),200,100,3).is_err());
        data.retain(|t|t.name!="opponent");data.push(make_addr_token("opponent",CREATOR).unwrap());
        assert!(run(CREATOR,data,200,100,3).is_err());
    }
}
