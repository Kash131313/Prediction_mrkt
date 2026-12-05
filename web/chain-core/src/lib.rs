//! Browser-local TVM primitives, adapted from #4ALL 0.1.124 blockchain.rs/market.rs.
//! No filesystem, network, wallet secrets, deployment or transaction sending.
use base64::{engine::general_purpose::STANDARD, Engine as _};
use num_traits::ToPrimitive;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use tvm_abi::{
    token::{Detokenizer, Tokenizer},
    Contract, TokenValue,
};
use tvm_block::{
    Account, ConfigParamEnum, ConfigParams, Deserializable, ExternalInboundMessageHeader, Message,
    MsgAddressInt, MsgForwardPrices, OutAction, OutActions, Serializable, StateInit,
};
use tvm_types::{read_single_root_boc, write_boc, HashmapType, SliceData};
use tvm_vm::{
    executor::{gas::gas_state::Gas, Engine},
    smart_contract_info::SmartContractInfo,
    stack::{integer::IntegerData, savelist::SaveList, Stack, StackItem},
};
use wasm_bindgen::prelude::*;
mod market_action;
mod native_claims;
mod native_history;
mod native_admin;
mod native_notifications;
mod wallet_upgrade;
mod wallet_history;
mod native_exchange;
mod keeper;
mod exchange {pub(crate) use crate::native_exchange::exchange::*;}
#[allow(dead_code)]
mod blockchain {
 use num_traits::ToPrimitive;
 type Result<T,E=String>=std::result::Result<T,E>;
 include!("generated/addresses.rs");
 include!("generated/claim-constants.rs");
 pub const PM_ABI_JSON:&str=include_str!("generated/secondary-abi.json");
 include!("generated/history-blockchain.rs");
 pub mod wallet_transfer {
  pub const REVIEW_SECONDS:u64=120;
  pub fn units(s:&str)->Result<u128,String>{if s.is_empty()||s.len()>39||!s.bytes().all(|c|c.is_ascii_digit())||s.len()>1&&s.starts_with('0'){return Err("INVALID_AMOUNT".into());}s.parse().map_err(|_|"INVALID_AMOUNT".into())}
  pub fn hash(s:&str)->bool{s.len()==64&&s.bytes().all(|c|c.is_ascii_hexdigit())&&s==s.to_ascii_lowercase()}
  pub fn wallet_address(s:&str)->Result<String,String>{let a=super::to_legacy_address(s);if !a.starts_with("0:")||!hash(&a[2..])||a==format!("0:{}","0".repeat(64))||s.contains("::")&&!s.starts_with(&format!("{}::",super::DAPP_ID)){return Err("INVALID_WALLET".into());}Ok(a)}
 }
}
mod transfer;

type Result<T> = std::result::Result<T, String>;
fn fail(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn field<'a>(v: &'a Value, name: &str) -> Result<&'a str> {
    v[name].as_str().ok_or_else(|| format!("Missing {name}"))
}
fn cell(encoded: &str) -> Result<tvm_types::Cell> {
    if encoded.len() > 24 * 1024 * 1024 {
        return Err("BOC_TOO_LARGE".into());
    }
    read_single_root_boc(&STANDARD.decode(encoded).map_err(fail)?).map_err(fail)
}
fn account(v: &Value) -> Result<Account> {
    let account = Account::construct_from_cell(cell(field(v, "account")?)?).map_err(fail)?;
    let address: MsgAddressInt = field(v, "address")?.parse().map_err(fail)?;
    if account.get_addr() != Some(&address) {
        return Err("ACCOUNT_IDENTITY_MISMATCH".into());
    }
    Ok(account)
}
fn contract(v: &Value, key: &str) -> Result<Contract> {
    Contract::load(field(v, key)?.as_bytes()).map_err(fail)
}

fn derive(v: &Value) -> Result<Value> {
    let name = field(v, "name")?;
    if name.len() < 3
        || name.len() > 20
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
    {
        return Err("INVALID_WALLET_NAME".into());
    }
    let public = hex::decode(field(v, "publicKey")?).map_err(fail)?;
    if public.len() != 32 {
        return Err("INVALID_PUBLIC_KEY".into());
    }
    let initial = StateInit::construct_from_cell(cell(field(v, "tvc")?)?).map_err(fail)?;
    let code = initial.code.ok_or("MISSING_CODE")?;
    let uint = |bytes: &[u8]| {
        TokenValue::Uint(tvm_abi::Uint {
            number: num_bigint::BigUint::from_bytes_be(bytes),
            size: 256,
        })
    };
    let mut fields = HashMap::new();
    fields.insert("_pubkey".into(), uint(&public));
    fields.insert("_ownerPubkey".into(), uint(&public));
    fields.insert(
        "_walletNameHash".into(),
        uint(&Sha256::digest(name.as_bytes())),
    );
    let data = contract(v, "abi")?
        .encode_storage_fields(fields)
        .map_err(fail)?
        .into_cell()
        .map_err(fail)?;
    let mut state = StateInit::default();
    state.set_code(code.clone());
    state.set_data(data);
    let state = state.serialize().map_err(fail)?;
    Ok(
        json!({"address":format!("0:{}",hex::encode(state.repr_hash().as_slice())),
        "codeHash":hex::encode(code.repr_hash().as_slice()),"stateInit":STANDARD.encode(write_boc(&state).map_err(fail)?)}),
    )
}

fn info(v: &Value) -> Result<Value> {
    let a = account(v)?;
    let balance = a.balance().ok_or("MISSING_BALANCE")?;
    let other = |id| -> Result<String> {
        Ok(match balance.get_other(id).map_err(fail)? {
            Some(value) => value
                .value()
                .to_u128()
                .ok_or("BALANCE_OVERFLOW")?
                .to_string(),
            None => "0".into(),
        })
    };
    Ok(json!({"address":a.get_addr().map(|s|s.to_string()),
        "active":a.status()==tvm_block::AccountStatus::AccStateActive,
        "codeHash":a.get_code_hash().map(|h|hex::encode(h.as_slice())),
        "balance":a.balance().map(|b|b.grams.as_u128().to_string()),
        "balances":{"vmshell":balance.grams.as_u128().to_string(),"nackl":other(1)?,"shell":other(2)?,"usdc":other(3)?},
        "snapshotHash":hex::encode(cell(field(v,"account")?)?.repr_hash().as_slice()),"lastPaid":a.last_paid(),
        "fields":contract(v,"abi")?.decode_storage_fields(SliceData::load_cell(a.get_data().ok_or("MISSING_DATA")?).map_err(fail)?,true)
            .map_err(fail).and_then(|tokens|Detokenizer::detokenize_to_json_value(&tokens).map_err(fail))?}))
}

fn balances(v:&Value)->Result<Value>{let a=account(v)?;let b=a.balance().ok_or("MISSING_BALANCE")?;let other=|id|->Result<String>{Ok(match b.get_other(id).map_err(fail)?{Some(n)=>n.value().to_u128().ok_or("BALANCE_OVERFLOW")?.to_string(),None=>"0".into()})};Ok(json!({"address":a.get_addr().map(|a|a.to_string()),"vmshell":b.grams.as_u128().to_string(),"nackl":other(1)?,"shell":other(2)?,"usdc":other(3)?}))}

fn inspect(v: &Value) -> Result<Value> {
    let a = account(v)?;
    Ok(json!({"address":a.get_addr().map(|s|s.to_string()),
        "active":a.status()==tvm_block::AccountStatus::AccStateActive,
        "codeHash":a.get_code_hash().map(|h|hex::encode(h.as_slice()))}))
}

fn getter(v: &Value) -> Result<Value> {
    Detokenizer::detokenize_to_json_value(&getter_tokens(v)?).map_err(fail)
}
fn getter_tokens(v: &Value) -> Result<Vec<tvm_abi::Token>> {
    let a = account(v)?;
    let input_abi = contract(v, "abi")?;
    let output_abi = contract(v, "decodeAbi")?;
    let function = input_abi.function(field(v, "name")?).map_err(fail)?;
    let values = Tokenizer::tokenize_all_params(&function.inputs, &v["input"]).map_err(fail)?;
    let body = function
        .encode_input(&Default::default(), &values, false, None, None)
        .map_err(fail)?
        .into_cell()
        .map_err(fail)?;
    let address: MsgAddressInt = field(v, "address")?.parse().map_err(fail)?;
    let mut message = Message::with_ext_in_header(ExternalInboundMessageHeader {
        dst: address.clone(),
        ..Default::default()
    });
    message.set_body(SliceData::load_cell(body).map_err(fail)?);
    let mut sci = SmartContractInfo::with_myself(
        SliceData::load_cell(address.serialize().map_err(fail)?).map_err(fail)?,
    );
    sci.unix_time = u32::try_from(v["now"].as_u64().ok_or("MISSING_TIME")?).map_err(fail)?;
    let balance = a.balance().ok_or("MISSING_BALANCE")?;
    sci.balance = balance.clone();
    sci.capabilities = 0x572e;
    // Same p25 config as market.rs and SDK acki_config; fee getters must not guess.
    let mut config = ConfigParams::new();
    config
        .set_config(ConfigParamEnum::ConfigParam25(MsgForwardPrices {
            lump_price: 1_000_000,
            bit_price: 65_536_000,
            cell_price: 6_553_600_000,
            ihr_price_factor: 98_304,
            first_frac: 21_845,
            next_frac: 21_845,
        }))
        .map_err(fail)?;
    sci.config_params = config.config_params.data().cloned();
    let mut controls = SaveList::new();
    controls
        .put(4, &mut StackItem::Cell(a.get_data().ok_or("MISSING_DATA")?))
        .map_err(fail)?;
    controls
        .put(7, &mut sci.into_temp_data_item())
        .map_err(fail)?;
    let mut stack = Stack::new();
    stack
        .push(StackItem::integer(IntegerData::from_u128(
            balance.grams.as_u128(),
        )))
        .push(StackItem::integer(IntegerData::zero()))
        .push(StackItem::Cell(message.serialize().map_err(fail)?))
        .push(StackItem::Slice(message.body().ok_or("MISSING_BODY")?))
        .push(StackItem::integer(IntegerData::from_i64(-1)));
    let mut engine = Engine::with_capabilities(0x572e).setup(
        SliceData::load_cell(a.get_code().ok_or("MISSING_CODE")?).map_err(fail)?,
        Some(controls),
        Some(stack),
        Some(Gas::new(1_000_000_000, 0, 1_000_000_000, 10)),
    );
    let exit = engine.execute().map_err(|e| {
        format!(
            "TVM_EXIT: {}",
            tvm_vm::error::tvm_exception_or_custom_code(&e)
        )
    })?;
    if exit != 0 && exit != 1 {
        return Err(format!("TVM_EXIT: {exit}"));
    }
    let actions = engine.get_actions().as_cell().map_err(fail)?.clone();
    let mut list = OutActions::default();
    list.read_from(&mut SliceData::load_cell(actions).map_err(fail)?)
        .map_err(fail)?;
    let output = list
        .into_iter()
        .find_map(|a| {
            if let OutAction::SendMsg { out_msg, .. } = a {
                Some(out_msg)
            } else {
                None
            }
        })
        .ok_or("MISSING_OUTPUT")?;
    let output = output_abi
        .function(field(v, "name")?)
        .map_err(fail)?
        .decode_output(output.body().ok_or("MISSING_OUTPUT_BODY")?, true, true)
        .map_err(fail)?;
    Ok(output)
}

pub fn execute_json(request: &str) -> Result<String> {
    if request.len() > 32 * 1024 * 1024 {
        return Err("REQUEST_TOO_LARGE".into());
    }
    let v: Value = serde_json::from_str(request).map_err(|_| "INVALID_JSON")?;
    let result = match field(&v, "op")? {
        "derive" => derive(&v)?,
        "getter" => getter(&v)?,
        "notificationJournal"=>native_notifications::journal(&v)?,
        "notificationPushProof"=>native_notifications::proof(&v)?,
        "adminActionQuote"=>native_admin::actions::quote(&v)?,
        "keeperPrepare"=>keeper::prepare(&v)?,
        "keeperAttach"=>keeper::attach(&v)?,
        "adminActionPrepare"=>native_admin::actions::prepare(&v)?,
        "adminActionAttach"=>native_admin::actions::attach(&v)?,
        "adminActionValidate"=>native_admin::actions::validate(&v)?,
        "adminActionProofPlan"=>native_admin::actions::proof_plan(&v)?,
        "adminActionHistory"=>native_admin::actions::history(&v)?,
        "adminActionReceipt"=>native_admin::actions::receipt(&v)?,
        "walletHistoryArchive" => wallet_history::archive(&v)?,
        "walletUpgradePrepare" => wallet_upgrade::prepare(&v)?,
        "walletUpgradeAttach" => wallet_upgrade::attach(&v)?,
        "walletUpgradeValidate" => wallet_upgrade::check_entry(&v)?,
        "walletUpgradeReceipt" => wallet_upgrade::reconcile(&v)?,
        "adminWalletDirectory" => native_admin::wallets(&v)?,
        "adminEventPage" => native_admin::events(&v)?,
        "accountBalances" => balances(&v)?,
        "adminOwner" => native_admin::owner(&v)?,
        "adminNotificationPage" => native_admin::notification_page(&v)?,
        "adminNotificationReserve" => native_admin::notification_reserve(&v)?,
        "adminOverview" => native_admin::overview(&v)?,
        "adminConfigQuote" => native_admin::quote(&v)?,
        "adminConfigReview" => native_admin::review(&v)?,
        "archiveProof" => native_history::archive_proof(&v)?,
        "secondaryHistoryPosition" => native_claims::history_position(&v,field(&v,"betId")?.parse().map_err(fail)?)?,
        "secondaryHistory" => native_history::history(&v)?,
        "nativeSecondaryPage" => native_claims::secondary_page(&v)?,
        "nativeSecondaryQuote" => native_claims::secondary_quote(&v)?,
        "exchangePrepare" => native_exchange::prepare(&v)?,
        "exchangeAttach" => native_exchange::attach(&v)?,
        "exchangeHistory" => native_exchange::history(&v)?,
        "exchangeReceipt" => native_exchange::receipt(&v)?,
        "nativeExchangePreview" => native_exchange::preview(&v)?,
        "nativeExchangeReview" => native_exchange::review(&v)?,
        "nativeExchangeRates" => native_exchange::rates(&v)?,
        "nativeMarketRead" => native_claims::market_read(&v)?,
        "nativeClaimQuote" => native_claims::quote(&v)?,
        "account" => info(&v)?,
        "inspect" => inspect(&v)?,
        "transferPrepare" => transfer::prepare(&v)?,
        "transferAttach" => transfer::attach(&v)?,
        "transferDecode" => transfer::decode(&v)?,
        "transferReceipt" => transfer::receipt(&v)?,
        "transferExpired" => transfer::expired(&v)?,
        "transferHistory" => transfer::history(&v)?,
        "marketActionPrepare" => market_action::prepare(&v)?,
        "marketActionAttach" => market_action::attach(&v)?,
        "marketActionReceipt" => market_action::receipt(&v)?,
        "marketActionHistory" => market_action::history(&v)?,
        _ => return Err("UNSUPPORTED_OPERATION".into()),
    };
    serde_json::to_string(&result).map_err(fail)
}

#[wasm_bindgen]
pub fn execute(request: &str) -> std::result::Result<String, JsValue> {
    execute_json(request).map_err(|e| JsValue::from_str(&e))
}

