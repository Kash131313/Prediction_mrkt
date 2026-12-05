//! Read-only wallet overview: all balances and status from one complete Account BOC.
use super::*;
use tvm_block::AccountStatus;
#[derive(Debug,Clone,serde::Serialize,PartialEq)]
pub struct OverviewBalances {pub vmshell:String,pub nackl:String,pub shell:String,pub usdc:String}
#[derive(Debug,Clone,serde::Serialize,PartialEq)]
pub struct WalletOverview {pub address:String,pub status:String,pub balances:Option<OverviewBalances>,pub snapshot_hash:Option<String>,pub preview:bool}
pub(super) fn canonical(address:&str)->Result<String,String> {
    let lower=address.to_ascii_lowercase();
    let id=if let Some((dapp,id))=lower.split_once("::") {if dapp!=DAPP_ID{return Err("WALLET_OVERVIEW_ADDRESS".into());}id}
        else {lower.strip_prefix("0:").ok_or("WALLET_OVERVIEW_ADDRESS")?};
    if id.len()!=64||!id.bytes().all(|c|c.is_ascii_hexdigit())||id=="0".repeat(64) {return Err("WALLET_OVERVIEW_ADDRESS".into());}
    Ok(format!("0:{id}"))
}
fn from_response(address:&str,response:&Value)->Result<Option<WalletOverview>,String> {
    if response.get("errors").is_some_and(|v|v.as_array().is_none_or(|a|!a.is_empty())) {return Err("WALLET_OVERVIEW_READ".into());}
    let info=response.pointer("/data/blockchain/account/info").ok_or("WALLET_OVERVIEW_READ")?;
    if info.is_null(){return Ok(None);}
    let boc=info.get("boc").and_then(Value::as_str).ok_or("WALLET_OVERVIEW_READ")?;
    let bytes=b64_decode(boc).map_err(|_|"WALLET_OVERVIEW_READ")?;
    let cell=read_single_root_boc(&bytes).map_err(|_|"WALLET_OVERVIEW_READ")?;
    let snapshot_hash=hex::encode(cell.repr_hash().as_slice());
    let account=Account::construct_from_cell(cell).map_err(|_|"WALLET_OVERVIEW_READ")?;
    if account.get_addr().map(ToString::to_string).as_deref()!=Some(address) {return Err("WALLET_OVERVIEW_READ".into());}
    let status=match account.status(){AccountStatus::AccStateActive=>"active",AccountStatus::AccStateUninit=>"uninitialized",AccountStatus::AccStateFrozen=>"frozen",_=>return Err("WALLET_OVERVIEW_READ".into())};
    let balance=account.balance().ok_or("WALLET_OVERVIEW_READ")?;
    let tokens=ecc_balances_nano(balance).map_err(|_|"WALLET_OVERVIEW_READ")?;
    Ok(Some(WalletOverview{address:address.into(),status:status.into(),balances:Some(OverviewBalances{vmshell:balance.grams.as_u128().to_string(),nackl:tokens[&1].to_string(),shell:tokens[&2].to_string(),usdc:tokens[&3].to_string()}),snapshot_hash:Some(snapshot_hash),preview:false}))
}
async fn read_with<F,Fut>(address:&str,query:F)->Result<WalletOverview,String>
where F:FnMut(String,String)->Fut,Fut:std::future::Future<Output=Result<Value,String>> {
    read_checked_with(address, query, |_, _| Ok(())).await
}
pub(super) async fn read_checked_with<F,Fut,V>(address:&str,mut query:F,mut validate:V)->Result<WalletOverview,String>
where F:FnMut(String,String)->Fut,Fut:std::future::Future<Output=Result<Value,String>>,V:FnMut(&str,&Account)->Result<(),String> {
    let address=canonical(address)?;let id=&address[2..];
    let request=format!(r#"{{ blockchain {{ account(account_id:"{id}", dapp_id:"{DAPP_ID}") {{ info {{ boc }} }} }} }}"#);
    let mut absent=0;
    for endpoint in [MAINNET_URL,MAINNET_FALLBACK_URL] {
        if let Ok(response)=query(endpoint.to_string(),request.clone()).await {
            match from_response(&address,&response) {Ok(Some(overview))=>{
                if overview.status == "active" {
                    let boc=response.pointer("/data/blockchain/account/info/boc").and_then(Value::as_str).ok_or("WALLET_OVERVIEW_READ")?;
                    let bytes=b64_decode(boc).map_err(|_| "WALLET_OVERVIEW_READ")?;
                    let cell=read_single_root_boc(&bytes).map_err(|_| "WALLET_OVERVIEW_READ")?;
                    let account=Account::construct_from_cell(cell).map_err(|_| "WALLET_OVERVIEW_READ")?;
                    validate(&address, &account)?;
                }
                return Ok(overview);
            },Ok(None)=>absent+=1,Err(_)=>{}}
        }
    }
    // A missing field, malformed account or failed endpoint never proves absence.
    if absent==2 {Ok(WalletOverview{address,status:"absent".into(),balances:None,snapshot_hash:None,preview:false})}else{Err("WALLET_OVERVIEW_READ".into())}
}
pub async fn get(address:&str)->Result<WalletOverview,String> {
    read_with(address,|endpoint,query|async move {graphql_query(&endpoint,&query).await}).await
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const A:&str="0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    fn account(address:&str)->Value {
        let mut balance=tvm_block::CurrencyCollection::with_grams(9_007_199_254_740_993);
        balance.set_other(1,1).unwrap();balance.set_other(3,u128::MAX).unwrap();
        let account=Account::with_address_and_ballance(&address.parse().unwrap(),&balance);
        packed(&account)
    }
    fn packed(account:&Account)->Value {
        let boc=b64_encode(&write_boc(&account.serialize().unwrap()).unwrap());
        json!({"data":{"blockchain":{"account":{"info":{"boc":boc}}}}})
    }
    fn absent()->Value{json!({"data":{"blockchain":{"account":{"info":null}}}})}
    #[test]
    fn one_complete_snapshot_keeps_exact_values_and_inactive_balances() {
        let overview=from_response(A,&account(A)).unwrap().unwrap();let b=overview.balances.unwrap();
        assert_eq!(b.vmshell,"9007199254740993");assert_eq!(b.nackl,"1");assert_eq!(b.shell,"0");assert_eq!(b.usdc,u128::MAX.to_string());
        assert_eq!(overview.status,"uninitialized");assert_eq!(overview.snapshot_hash.unwrap().len(),64);
    }
    #[test]
    fn missing_malformed_foreign_and_overflowed_snapshots_fail_closed() {
        for value in [json!({}),json!({"data":{"blockchain":{"account":{}}}}),json!({"data":{"blockchain":{"account":{"info":{}}}}}),json!({"data":{"blockchain":{"account":{"info":{"boc":"bad"}}}}}),account(&format!("0:{}","b".repeat(64)))] {assert!(from_response(A,&value).is_err());}
        let mut response=account(A);response["errors"]=json!([{"message":"partial"}]);assert!(from_response(A,&response).is_err());
        let mut balance=tvm_block::CurrencyCollection::with_grams(1);balance.set_other_ex(1,&tvm_block::VarUInteger32::from_two_u128(1,0).unwrap()).unwrap();
        assert!(from_response(A,&packed(&Account::with_address_and_ballance(&A.parse().unwrap(),&balance))).is_err());
    }
    #[tokio::test]
    async fn only_two_explicit_nulls_prove_absence_and_no_foreign_dapp_is_queried() {
        let view=read_with(A,|_,q|{assert!(q.contains(DAPP_ID));assert!(!q.contains("balance acc_type"));std::future::ready(Ok(absent()))}).await.unwrap();
        assert_eq!(view.status,"absent");assert!(view.balances.is_none());
        let mut calls=0;assert!(read_with(A,|_,_|{calls+=1;std::future::ready(if calls==1{Ok(absent())}else{Err("offline".into())})}).await.is_err());
        for bad in ["wrong".into(),"0:".to_string()+&"0".repeat(64),format!("{}::{}","f".repeat(64),"a".repeat(64))] {assert!(read_with(&bad,|_,_|async {panic!("must not query")}).await.is_err());}
    }
    #[tokio::test]
    async fn fallback_accepts_a_complete_snapshot_but_missing_fields_do_not_become_absent() {
        let mut calls=0;let view=read_with(&A.to_ascii_uppercase(),|_,_|{calls+=1;std::future::ready(Ok(if calls==1{json!({})}else{account(A)}))}).await.unwrap();assert_eq!(view.address,A);assert_eq!(calls,2);
        assert!(read_with(A,|_,_|async {Ok(json!({}))}).await.is_err());
    }
    #[test]
    fn active_and_frozen_statuses_come_from_the_same_serialized_account() {
        let balance=tvm_block::CurrencyCollection::with_grams(1);
        let mut account=Account::active_by_init_code_hash(A.parse().unwrap(),balance,0,StateInit::default(),false).unwrap();
        assert_eq!(from_response(A,&packed(&account)).unwrap().unwrap().status,"active");
        account.freeze_account();assert_eq!(from_response(A,&packed(&account)).unwrap().unwrap().status,"frozen");
    }

}
