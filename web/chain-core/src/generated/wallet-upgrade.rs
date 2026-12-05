// Original app types, journal validation and finalized receipt.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all="snake_case")]
pub enum Outcome { Pending, Updated, Rejected }
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Operation {
    pub wallet:String, pub signer:String, pub message_id:String, pub body_hash:String,
    pub previous_code_hash:String, pub target_code_hash:String, pub target_code:String,
    pub expires_at:u32, pub created_at:u64, pub outcome:Outcome,
}
#[derive(serde::Serialize)]
pub struct State { pub entries:Vec<Operation>, pub blocked:bool, pub other_pending:bool }
fn code(e:&Operation)->Option<tvm_types::Cell> {
    if e.target_code.len()>1_000_000{return None;}
    let c=read_single_root_boc(&b64_decode(&e.target_code).ok()?).ok()?;
    (hex::encode(c.repr_hash().as_slice())==e.target_code_hash).then_some(c)
}
pub fn valid(e:&Operation)->bool {
    wallet_transfer::wallet_address(&e.wallet).is_ok_and(|a|a==e.wallet)
        && [&e.signer,&e.message_id,&e.body_hash,&e.previous_code_hash,&e.target_code_hash].iter().all(|s|wallet_transfer::hash(s)&&s.to_ascii_lowercase()==**s)
        && e.previous_code_hash!=e.target_code_hash && e.expires_at>0 && e.created_at>0
        && e.created_at<=u64::from(e.expires_at) && code(e).is_some()
}
pub(crate) fn receipt(e:&Operation,value:&Value,current_code:&str)->Option<Outcome> {
    if !valid(e){return None;}
    let root=cell(value)?;
    if hex::encode(root.repr_hash().as_slice())!=e.message_id{return None;}
    signed_input(&root,&e.wallet,&e.body_hash,&e.signer,e.expires_at,"upgradeCode",&[Token::new("newcode",TokenValue::Cell(code(e)?))])?;
    let transaction=tx(&value["dst_transaction"],&root,&e.wallet)?;
    let TransactionDescr::Ordinary(d)=transaction.read_description().ok()? else{return None;};
    let executed=!d.aborted && matches!(d.compute_ph,TrComputePhase::Vm(ref v) if v.success)
        && d.action.as_ref().is_none_or(|a|a.valid&&a.success&&a.result_code==0);
    if executed && current_code==e.target_code_hash {Some(Outcome::Updated)}
    else if !executed && current_code==e.previous_code_hash {Some(Outcome::Rejected)}
    else {None}
}
