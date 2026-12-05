//! Verify PN3 ownership before treating an account as the user's active wallet.
use super::*;
use sha2::{Digest, Sha256};

pub fn validate_request(public_key: &str, name: Option<&str>, saved_public_key: &str, saved_name: Option<&str>) -> Result<(), String> {
    let key = hex::decode(public_key).map_err(|_| "WALLET_ACTIVATION_IDENTITY")?;
    if key.len() != 32 || key.iter().all(|b| *b == 0)
        || !public_key.eq_ignore_ascii_case(saved_public_key)
        || name.is_some_and(|name| Some(name) != saved_name) {
        return Err("WALLET_ACTIVATION_IDENTITY".into());
    }
    Ok(())
}

pub(super) fn validate(account: &Account, address: &str, public_key: &str, wallet_name: Option<&str>) -> Result<(), String> {
    let address = wallet_overview::canonical(address)?;
    if account.get_addr().map(ToString::to_string).as_deref() != Some(address.as_str())
        || account.status() != tvm_block::AccountStatus::AccStateActive || account.get_code().is_none() {
        return Err("WALLET_ACTIVATION_IDENTITY".into());
    }
    let bytes = hex::decode(public_key).map_err(|_| "WALLET_ACTIVATION_IDENTITY")?;
    if bytes.len() != 32 || bytes.iter().all(|b| *b == 0) { return Err("WALLET_ACTIVATION_IDENTITY".into()); }
    let expected = num_bigint::BigUint::from_bytes_be(&bytes);
    let abi = Contract::load(PN_ABI_JSON.as_bytes()).map_err(|_| "WALLET_ACTIVATION_IDENTITY")?;
    let fields = abi.decode_storage_fields(SliceData::load_cell(account.get_data().ok_or("WALLET_ACTIVATION_IDENTITY")?)
        .map_err(|_| "WALLET_ACTIVATION_IDENTITY")?, false).map_err(|_| "WALLET_ACTIVATION_IDENTITY")?;
    for key in ["_pubkey", "_ownerPubkey"] {
        if !fields.iter().any(|t| t.name == key && matches!(&t.value, TokenValue::Uint(u) if u.number == expected)) {
            return Err("WALLET_ACTIVATION_IDENTITY".into());
        }
    }
    if !fields.iter().any(|t| t.name == "_constructorFlag" && matches!(&t.value, TokenValue::Bool(true))) {
        return Err("WALLET_ACTIVATION_IDENTITY".into());
    }
    if !fields.iter().any(|t| t.name == "predictionMarket" && matches!(&t.value, TokenValue::Address(a) if a.to_string() == PM_ADDRESS)) {
        return Err("WALLET_ACTIVATION_IDENTITY".into());
    }
    if let Some(name) = wallet_name {
        wallet_name_hash(name)?;
        let name_hash = num_bigint::BigUint::from_bytes_be(&Sha256::digest(name.as_bytes()));
        if !fields.iter().any(|t| t.name == "_walletNameHash" && matches!(&t.value, TokenValue::Uint(u) if u.number == name_hash)) {
            return Err("WALLET_ACTIVATION_IDENTITY".into());
        }
    }
    Ok(())
}

pub async fn read_owned(address: &str, public_key: &str, wallet_name: Option<&str>) -> Result<WalletOverview, String> {
    wallet_overview::read_checked_with(address, |endpoint, query| async move { graphql_query(&endpoint, &query).await },
        |address, account| validate(account, address, public_key, wallet_name)).await
}

/// Historical wallets can predate both bundled StateInit templates. Their
/// address stays unchanged after upgrade; prove the exact live account instead
/// of replacing it with a newly derived address. This never signs or deploys.
pub async fn notification_identity(public_key:&str,name:&str,address:&str)->Result<String,String> {
    if let Ok(code)=pn_identity_code_hash(public_key,name,address) {return Ok(code);}
    let mut code=None;
    let view=wallet_overview::read_checked_with(address,|endpoint,query|async move {
        tokio::time::timeout(Duration::from_secs(4),graphql_query(&endpoint,&query)).await
            .map_err(|_|"PUSH_IDENTITY_UNAVAILABLE".to_string())?
    },|address,account|{
        code=Some(notification_account_code(account,address,public_key,name)?);Ok(())
    }).await?;
    if view.status!="active" {return Err("PUSH_IDENTITY".into());}
    code.ok_or_else(||"PUSH_IDENTITY".into())
}
fn notification_account_code(account:&Account,address:&str,key:&str,name:&str)->Result<String,String> {
    validate(account,address,key,Some(name))?;
    let hash=account.get_code_hash().ok_or("PUSH_IDENTITY")?;
    if !supported_wallet_runtime(&hash) {return Err("PUSH_IDENTITY".into());}
    Ok(hex::encode(hash.as_slice()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const ADDRESS: &str = "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const KEY: &str = "1111111111111111111111111111111111111111111111111111111111111111";
    #[test]
    fn historical_wallets_bind_their_actual_account_without_changing_the_address() {
        let fixture:Value=serde_json::from_str(include_str!("../../../../tests/fixtures/wallet-notification-identity.json")).unwrap();
        for entry in fixture.as_array().unwrap() {
            let address=entry["address"].as_str().unwrap();let key=entry["publicKey"].as_str().unwrap();let name=entry["name"].as_str().unwrap();
            let bytes=b64_decode(entry["boc"].as_str().unwrap()).unwrap();
            let account=Account::construct_from_cell(read_single_root_boc(&bytes).unwrap()).unwrap();
            assert!(pn_identity_code_hash(key,name,address).is_err(),"fixture must reproduce historical address mismatch");
            assert_eq!(notification_account_code(&account,address,key,name).unwrap(),entry["codeHash"].as_str().unwrap());
            for (a,k,n) in [(ADDRESS,key,name),(address,KEY,name),(address,key,"WrongName")] {assert!(notification_account_code(&account,a,k,n).is_err());}
            let mut foreign=account.clone();foreign.set_code(tvm_types::Cell::default());
            assert!(notification_account_code(&foreign,address,key,name).is_err());
        }
    }
    fn values() -> Value {
        json!({"_pubkey": format!("0x{KEY}"), "_ownerPubkey": format!("0x{KEY}"),
            "_timestamp":"0", "_constructorFlag":true,
            "_walletNameHash": format!("0x{}",hex::encode(Sha256::digest(b"Alice_1"))),
            "predictionMarket":PM_ADDRESS, "codeVersion":"1"})
    }
    fn account(fields: Value) -> Account {
        let abi = Contract::load(PN_ABI_JSON.as_bytes()).unwrap();
        let tokens = tvm_abi::token::Tokenizer::tokenize_all_params(abi.fields(), &fields).unwrap();
        let data = TokenValue::pack_values_into_chain(&tokens, vec![], abi.version()).unwrap().into_cell().unwrap();
        let mut init = StateInit::default();
        init.set_code(pn_bundled_code_cell().unwrap()); init.set_data(data);
        let account = Account::active_by_init_code_hash(ADDRESS.parse().unwrap(), tvm_block::CurrencyCollection::with_grams(1),0,init,false).unwrap();
        // Exercise the same serialized Account shape that comes from GraphQL.
        Account::construct_from_cell(read_single_root_boc(&write_boc(&account.serialize().unwrap()).unwrap()).unwrap()).unwrap()
    }
    #[test]
    fn complete_owned_named_account_and_legacy_without_name_are_valid() {
        let a = account(values());
        validate(&a, ADDRESS, KEY, Some("Alice_1")).unwrap();
        validate(&a, &format!("{DAPP_ID}::{}",&ADDRESS[2..]), &KEY.to_uppercase(), None).unwrap();
    }
    #[test]
    fn both_header_key_and_immutable_owner_must_match() {
        for field in ["_pubkey", "_ownerPubkey"] {
            let mut v=values(); v[field]=json!(format!("0x{}","22".repeat(32)));
            assert_eq!(validate(&account(v),ADDRESS,KEY,Some("Alice_1")).unwrap_err(),"WALLET_ACTIVATION_IDENTITY");
        }
        for key in ["00".repeat(32),"11".repeat(31),"zz".repeat(32),"22".repeat(32)] {
            assert!(validate(&account(values()),ADDRESS,&key,Some("Alice_1")).is_err());
        }
    }
    #[test]
    fn exact_case_sensitive_name_market_and_finished_constructor_are_required() {
        let a=account(values());
        for name in ["alice_1", "Alice_2", " Alice_1", "", "a"] {assert!(validate(&a,ADDRESS,KEY,Some(name)).is_err());}
        let mut v=values(); v["_constructorFlag"]=json!(false); assert!(validate(&account(v),ADDRESS,KEY,None).is_err());
        let mut v=values(); v["predictionMarket"]=json!(format!("0:{}","b".repeat(64))); assert!(validate(&account(v),ADDRESS,KEY,None).is_err());
    }
    #[test]
    fn foreign_address_dapp_inactive_frozen_or_incomplete_data_are_rejected() {
        let mut a=account(values());
        for address in [format!("0:{}","b".repeat(64)),format!("{}::{}","f".repeat(64),&ADDRESS[2..])] {assert!(validate(&a,&address,KEY,None).is_err());}
        a.freeze_account(); assert!(validate(&a,ADDRESS,KEY,None).is_err());
        let a=Account::with_address_and_ballance(&ADDRESS.parse().unwrap(),&tvm_block::CurrencyCollection::with_grams(1));
        assert!(validate(&a,ADDRESS,KEY,None).is_err());
        let mut a=account(values()); assert!(a.set_data(tvm_types::Cell::default())); assert!(validate(&a,ADDRESS,KEY,None).is_err());
    }
    #[tokio::test]
    async fn wrong_identity_does_not_fall_back_to_another_node() {
        let a=account(values()); let mut calls=0;
        let response=json!({"data":{"blockchain":{"account":{"info":{"boc":b64_encode(&write_boc(&a.serialize().unwrap()).unwrap())}}}}});
        let result=wallet_overview::read_checked_with(ADDRESS, |_,_| {calls+=1; std::future::ready(Ok(response.clone()))},
            |address,account| validate(account,address,&"22".repeat(32),Some("Alice_1"))).await;
        assert_eq!(result.unwrap_err(),"WALLET_ACTIVATION_IDENTITY"); assert_eq!(calls,1);
    }
    #[test]
    fn activation_request_cannot_change_saved_identity() {
        validate_request(KEY,Some("Alice_1"),KEY,Some("Alice_1")).unwrap();
        validate_request(&KEY.to_uppercase(),None,KEY,Some("Alice_1")).unwrap();
        for name in ["alice_1","Alice_2"," Alice_1 "] {assert!(validate_request(KEY,Some(name),KEY,Some("Alice_1")).is_err());}
        assert!(validate_request(&"22".repeat(32),Some("Alice_1"),KEY,Some("Alice_1")).is_err());
        assert!(validate_request(KEY,Some("Alice_1"),KEY,None).is_err());
        assert!(validate_request(&"00".repeat(32),None,&"00".repeat(32),None).is_err());
    }
}
