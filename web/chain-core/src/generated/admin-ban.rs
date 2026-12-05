use super::*;
use sha2::{Digest,Sha256};
use serde::{Serialize,Deserialize};

#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BanRequest {pub user:String,pub days:u32,pub permanent:bool,pub clear:bool,pub reason:String}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BanBefore {pub permanent:bool,pub temp_ban_until:u32,pub reason_hash:String}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BanQuote {pub request:BanRequest,pub previous:BanBefore,pub owner_pubkey:String,pub intent:BanIntent}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BanIntent {pub user:String,pub days:u32,pub permanent:bool,pub clear:bool,pub reason_hash:String}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(tag="state",rename_all="snake_case",deny_unknown_fields)]
pub enum BanOutcome {Pending,Rejected,BanApplied {temp_ban_until:u32,permanent:bool}}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BanOperation {pub message_id:String,pub body_hash:String,pub signer:String,pub intent:BanIntent,pub previous:BanBefore,pub expires_at:u32,pub created_at:u64,pub outcome:BanOutcome}
#[derive(Clone,Debug,Serialize)]
pub struct BanState {pub entries:Vec<BanOperation>,pub blocked:bool,pub unidentified:bool}
#[derive(Clone,Debug,Serialize)]
pub struct BanExecution {pub message_id:String,pub outcome:BanOutcome}
pub(super) fn digest(value:&str)->String {hex::encode(Sha256::digest(value.as_bytes()))}
fn hash(value:&str)->bool {value.len()==64&&value.bytes().all(|b|b.is_ascii_hexdigit())}
fn canonical(user:&str)->Result<String,String> {
    let wallet=catalog::canonical_wallet(user).map_err(|_|"ADMIN_BAN_INVALID")?.to_lowercase();
    make_addr_token("user",&wallet).map_err(|_|"ADMIN_BAN_INVALID")?;
    if is_zero_address(&wallet) {return Err("ADMIN_BAN_INVALID".into());}Ok(wallet)
}
fn parameters(days:u32,permanent:bool,clear:bool)->bool {
    if clear {days==0&&!permanent} else {days<=3650 && (permanent&&days==0 || !permanent&&days>0)}
}
pub(super) fn request(request:&BanRequest)->Result<BanRequest,String> {
    if !parameters(request.days,request.permanent,request.clear) || request.clear&&!request.reason.is_empty()
        || !request.clear&&(request.reason.trim().is_empty()||request.reason.chars().count()>200) {return Err("ADMIN_BAN_INVALID".into());}
    Ok(BanRequest{user:canonical(&request.user)?,..request.clone()})
}
pub(super) fn intent(r:&BanRequest)->BanIntent {BanIntent{user:r.user.clone(),days:r.days,permanent:r.permanent,clear:r.clear,reason_hash:digest(&r.reason)}}
pub(super) fn valid_entry(e:&BanOperation)->bool {
    if !hash(&e.message_id)||!hash(&e.body_hash)||!hash(&e.signer)||e.signer=="0".repeat(64)||e.expires_at==0
        || e.created_at==0 || !hash(&e.previous.reason_hash) || !hash(&e.intent.reason_hash)
        || canonical(&e.intent.user).ok().as_ref()!=Some(&e.intent.user)
        || !parameters(e.intent.days,e.intent.permanent,e.intent.clear)
        || e.intent.clear&&e.intent.reason_hash!=digest("") {return false;}
    match e.outcome {
        BanOutcome::Pending|BanOutcome::Rejected=>true,
        BanOutcome::BanApplied{temp_ban_until,permanent}=>permanent==e.intent.permanent &&
            if e.intent.days==0 {temp_ban_until==0}else{temp_ban_until>e.intent.days*86400},
    }
}
fn reason_from_snapshot(user:&str,get:&mut impl FnMut(&str,&[Token])->Result<Vec<Token>,String>)->Result<String,String> {
    let tokens=get("marketBanReasons",&[])?;
    let token=tokens.iter().find(|t|t.name=="marketBanReasons").ok_or("ADMIN_BAN_READ")?;
    let TokenValue::Map(_,_,map)=&token.value else{return Err("ADMIN_BAN_READ".into());};
    match map.get(user) {None=>Ok(String::new()),Some(TokenValue::String(reason))=>Ok(reason.clone()),_=>Err("ADMIN_BAN_READ".into())}
}
pub(super) fn before(user:&str,get:&mut impl FnMut(&str,&[Token])->Result<Vec<Token>,String>)->Result<(BanBefore,String),String> {
    let stats=get("getCreatorStats",&[make_addr_token("creator",user)?])?;
    let reason=reason_from_snapshot(user,get)?;
    let previous=BanBefore{permanent:tok_bool(&stats,"permanentBan")?,temp_ban_until:tok_u32(&stats,"tempBanUntil")?,reason_hash:digest(&reason)};
    Ok((previous,reason))
}
pub(super) fn quote_from_snapshot(r:&BanRequest,owner:String,mut get:impl FnMut(&str,&[Token])->Result<Vec<Token>,String>)->Result<BanQuote,String> {
    let request=request(r)?;
    if !hash(&owner)||owner=="0".repeat(64) {return Err("ADMIN_BAN_READ".into());}
    let (previous,_)=before(&request.user,&mut get)?;
    // Expired bans may still have stored flags/reasons, so clearing is valid.
    if request.clear && previous.temp_ban_until==0&&!previous.permanent&&previous.reason_hash==digest("") {return Err("ADMIN_BAN_UNCHANGED".into());}
    Ok(BanQuote{intent:intent(&request),request,previous,owner_pubkey:owner})
}
pub(super) fn input(r:&BanRequest)->Result<(&'static str,Vec<Token>),String> {
    let mut tokens=vec![make_addr_token("user",&r.user)?];
    if r.clear {return Ok(("clearMarketBan",tokens));}
    tokens.extend([Token::new("tempBanDays",TokenValue::Uint(AbiUint::new(r.days as u128,32))),
        Token::new("permanentBan",TokenValue::Bool(r.permanent)),Token::new("reason",TokenValue::String(r.reason.clone()))]);
    Ok(("setMarketBan",tokens))
}
pub(super) fn validate_review(current:&BanQuote,reviewed:&BanQuote,signer:&str)->Result<(),String> {
    if current.owner_pubkey!=signer {return Err("ADMIN_BAN_OWNER".into());}
    if current!=reviewed {return Err("ADMIN_BAN_CHANGED".into());}Ok(())
}
