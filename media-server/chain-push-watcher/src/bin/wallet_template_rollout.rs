//! Bounded template configuration and read-only inventory. Never upgrades PM5 code.
#![allow(dead_code)]
#[path = "../app/blockchain.rs"] mod blockchain;
#[path = "../app/market.rs"] mod market;
#[path = "../app/exchange.rs"] mod exchange;
#[path = "../app/atomic_file.rs"] mod atomic_file;
#[path = "../app/operation_scope.rs"] mod operation_scope;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json,Value};
use std::{fs,path::Path};
use tvm_block::{Account,Deserializable,Serializable,TransactionDescr,TrComputePhase};
use tvm_types::{read_single_root_boc,SliceData};
use tvm_abi::{Contract,Token,TokenValue,Uint};
pub(crate) fn require_media_server_url()->Result<&'static str,String>{Err("Direct official node".into())}
pub(crate) fn resolve_url(base:&str,raw:&str)->Result<String,String>{reqwest::Url::parse(base).and_then(|u|u.join(raw)).map(|u|u.to_string()).map_err(|e|e.to_string())}
const PM_HASH:&str="453156125e4032ed7542f8858136e9a68157ed11793dc4ebda11548f3b9f54d0";
const REGISTRAR:&str="9950d83b493a60c7e9dfe1d0898deb9b8ddcb616eb2dc0a6ec96d23ad453b605";
async fn account(address:&str)->Result<Account,Box<dyn std::error::Error>>{
 let q=format!("{{ blockchain {{ account(account_id:\"{}\",dapp_id:\"{}\") {{ info {{ boc }} }} }} }}",&address[2..],blockchain::DAPP_ID);
 for host in [blockchain::MAINNET_URL,blockchain::MAINNET_FALLBACK_URL]{
  if let Ok(v)=blockchain::graphql_query(host,&q).await{
   if let Some(b)=v["data"]["blockchain"]["account"]["info"]["boc"].as_str(){
    let a=Account::construct_from_cell(read_single_root_boc(&STANDARD.decode(b)?)?)?;
    if a.get_addr().map(|a|a.to_string()).as_deref()!=Some(address){return Err("Foreign account".into());}return Ok(a);
   }
  }
 }
 Err("Fresh account unavailable".into())
}
fn fields(a:&Account,abi:&str)->Result<Value,Box<dyn std::error::Error>>{
 let abi=Contract::load(abi.as_bytes())?;
 let tokens=abi.decode_storage_fields(SliceData::load_cell(a.get_data().ok_or("Missing data")?)?,false)?;
 Ok(serde_json::from_str(&tvm_abi::token::Detokenizer::detokenize(&tokens)?)?)
}
fn role(f:&Value)->Result<Value,Box<dyn std::error::Error>>{
 let cell=f["extSlots"]["536870913"].as_str().ok_or("Missing registrar slot")?;
 let params:Vec<tvm_abi::Param>=serde_json::from_value(json!([
  {"name":"registrarPubkey","type":"uint256"},{"name":"walletCode","type":"cell"},
  {"name":"dailyLimit","type":"uint32"},{"name":"initialBalance","type":"uint128"},
  {"name":"quotaDay","type":"uint32"},{"name":"usedToday","type":"uint64"}]))?;
 let abi=Contract::load(blockchain::PM_ABI_JSON.as_bytes())?;
 let tokens=TokenValue::decode_params(&params,SliceData::load_cell(read_single_root_boc(&STANDARD.decode(cell)?)?)?,abi.version(),false)?;
 let mut v:Value=serde_json::from_str(&tvm_abi::token::Detokenizer::detokenize(&tokens)?)?;
 let code=read_single_root_boc(&STANDARD.decode(v["walletCode"].as_str().ok_or("No wallet code")?)?)?;
 v["walletCodeHash"]=hex::encode(code.repr_hash().as_slice()).into();Ok(v)
}
fn code_hash(a:&Account)->Result<String,Box<dyn std::error::Error>>{Ok(hex::encode(a.get_code_hash().ok_or("No code")?.as_slice()))}
fn number(v:&Value)->Result<u128,Box<dyn std::error::Error>>{let s=v.as_str().ok_or("Expected integer")?;Ok(if let Some(h)=s.strip_prefix("0x"){u128::from_str_radix(h,16)?}else{s.parse()?})}
fn save(dir:&Path,name:&str,v:&Value)->Result<(),Box<dyn std::error::Error>>{fs::write(dir.join(name),serde_json::to_vec_pretty(v)?)?;Ok(())}
#[tokio::main(flavor="current_thread")]
async fn main()->Result<(),Box<dyn std::error::Error>>{
 let args:Vec<String>=std::env::args().skip(1).collect();
 if args.len()<2 || !matches!(args[0].as_str(),"inspect"|"inventory"|"configure"|"recheck"){return Err("inspect|inventory|recheck PRIVATE_DIR; configure PRIVATE_DIR KEYFILE --send".into());}
 let dir=Path::new(&args[1]);fs::create_dir_all(dir)?;
 #[cfg(unix)]{use std::os::unix::fs::PermissionsExt;fs::set_permissions(dir,fs::Permissions::from_mode(0o700))?;}
 let a=account(blockchain::PM_ADDRESS).await?;let f=fields(&a,blockchain::PM_ABI_JSON)?;let r=role(&f)?;
 if code_hash(&a)?!=PM_HASH{return Err("Unexpected PM5 runtime".into());}
 let target=blockchain::pn_creation_code_hash()?;
 if args[0]=="inspect" || args[0]=="inventory"{
  fs::write(dir.join("before-pm5.boc"),tvm_types::write_boc(&a.serialize()?)?)?;
  save(dir,"before-pm5.json",&f)?;save(dir,"before-role.json",&r)?;
  println!("{}",json!({"marketCodeHash":code_hash(&a)?,"role":r,"targetWalletCodeHash":target,"names":f["walletNamesByAddress"]}));
  if args[0]=="inventory"{
   let mut rows=Vec::new();
   for(address,name)in f["walletNamesByAddress"].as_object().ok_or("Missing name registry")?{
    let item=match account(address).await{Ok(w)=>match fields(&w,blockchain::PN_ABI_JSON){Ok(wf)=>json!({"address":address,"name":name,"owner":wf["_ownerPubkey"],"codeVersion":wf["codeVersion"],"codeHash":code_hash(&w)?,"native":w.balance().ok_or("No funds")?.grams.as_u128().to_string()}),Err(_)=>json!({"address":address,"name":name,"state":"unsupported"})},Err(_)=>json!({"address":address,"name":name,"state":"unavailable"})};
    println!("{item}");rows.push(item);
   }
   save(dir,"wallet-inventory.json",&json!(rows))?;
  }return Ok(());
 }
 let plan=dir.join("configure-message.json");
 let p:Value=if args[0]=="configure"{
  if args.len()!=4||args[3]!="--send"{return Err("Explicit --send required".into());}
  if plan.exists(){return Err("Saved message exists: recheck only".into());}
  if r["walletCodeHash"]!=blockchain::pn_bundled_code_hash()?{return Err("Unexpected previous template".into());}
  if r["registrarPubkey"].as_str().map(|s|s.trim_start_matches("0x"))!=Some(REGISTRAR)||r["dailyLimit"]!="0"{return Err("Unexpected registrar role".into());}
  let amount=number(&f["config"]["63"])?;
  if amount==0||amount>1_000_000_000_000{return Err("Invalid initial balance".into());}
  #[cfg(unix)]{use std::os::unix::fs::PermissionsExt;if fs::metadata(&args[2])?.permissions().mode()&0o077!=0{return Err("Key file must be private".into());}}
  let raw=zeroize::Zeroizing::new(fs::read(&args[2])?);let mut key:Value=serde_json::from_slice(&raw)?;if key.get("keys").is_some(){key=key["keys"].take();}
  let secret=zeroize::Zeroizing::new(key["secret"].take().as_str().ok_or("No signing key")?.to_string());
  let public=key["public"].as_str().ok_or("No public key")?;
  if f["_pubkey"].as_str().map(|s|s.trim_start_matches("0x"))!=Some(public){return Err("Not the PM5 owner key".into());}
  let input=vec![Token::new("registrarPubkey",TokenValue::Uint(Uint{number:num_bigint::BigUint::parse_bytes(REGISTRAR.as_bytes(),16).ok_or("Invalid public key")?,size:256})),Token::new("walletCode",TokenValue::Cell(blockchain::pn_upgrade_code_cell()?)),Token::new("dailyLimit",TokenValue::Uint(Uint{number:0u32.into(),size:32})),Token::new("initialBalance",TokenValue::Uint(Uint{number:amount.into(),size:128}))];
  let prepared=blockchain::prepare_external_message(blockchain::PM_ADDRESS,blockchain::PM_ABI_JSON,"configureWalletRegistrar",&input,&secret,public,blockchain::DAPP_ID)?;
  let p=json!({"messageId":prepared.message_id,"body":prepared.body,"expiresAt":prepared.expires_at,"target":target,"before":f,"beforeRole":r,"currenciesHash":hex::encode(a.balance().ok_or("No balance")?.other.serialize()?.repr_hash().as_slice())});
  let text=serde_json::to_vec_pretty(&p)?;
  use std::io::Write;let mut out=fs::OpenOptions::new().write(true).create_new(true).open(&plan)?;out.write_all(&text)?;out.sync_all()?;
  let d=fs::File::open(dir)?;d.sync_all()?;
  let result=blockchain::send_prepared_message(&prepared).await;
  println!("{}",json!({"messageId":prepared.message_id,"submitted":result.is_ok(),"note":"recheck only; never re-sign on timeout"}));p
 }else{serde_json::from_slice(&fs::read(&plan)?)?};
 let id=p["messageId"].as_str().ok_or("No saved message")?;
 for _ in 0..30{
  let values=blockchain::wallet_transfer_receipt::messages(vec![id.into()]).await?;
  if let Some(v)=values.first(){if let Some(root)=blockchain::wallet_transfer_receipt::cell(v){
   if hex::encode(root.repr_hash().as_slice())!=id{return Err("Foreign receipt".into());}
   if let Some(tx)=blockchain::wallet_transfer_receipt::tx(&v["dst_transaction"],&root,blockchain::PM_ADDRESS){
    let d=match tx.read_description()?{TransactionDescr::Ordinary(d)=>d,_=>return Err("Unexpected transaction".into())};
    if d.aborted||!matches!(d.compute_ph,TrComputePhase::Vm(ref c)if c.success)||!d.action.as_ref().is_none_or(|a|a.valid&&a.success&&a.result_code==0){return Err("Configuration rejected; saved evidence retained".into());}
    let after=account(blockchain::PM_ADDRESS).await?;let af=fields(&after,blockchain::PM_ABI_JSON)?;let ar=role(&af)?;
    if code_hash(&after)?!=PM_HASH||ar["walletCodeHash"]!=p["target"]||ar["registrarPubkey"]!=p["beforeRole"]["registrarPubkey"]||ar["dailyLimit"]!="0"||number(&ar["initialBalance"])?!=number(&p["before"]["config"]["63"])?{return Err("Installed template/role mismatch".into());}
    for(k,value)in p["before"].as_object().ok_or("Invalid before snapshot")?{if k!="_timestamp"&&k!="extSlots"&&af[k]!=*value{return Err(format!("Business field changed: {k}").into());}}
    let mut expected=p["before"]["extSlots"].clone();expected["536870913"]=af["extSlots"]["536870913"].clone();if expected!=af["extSlots"]{return Err("Another extension slot changed".into());}
    if hex::encode(after.balance().ok_or("No balance")?.other.serialize()?.repr_hash().as_slice())!=p["currenciesHash"]{return Err("Participant currency balance changed".into());}
    fs::write(dir.join("after-pm5.boc"),tvm_types::write_boc(&after.serialize()?)?)?;save(dir,"after-pm5.json",&af)?;save(dir,"after-role.json",&ar)?;
    let result=json!({"updated":true,"messageId":id,"transactionId":hex::encode(tx.serialize()?.repr_hash().as_slice()),"walletCodeHash":ar["walletCodeHash"],"marketCodeUnchanged":true,"businessFieldsPreserved":true,"participantCurrenciesPreserved":true});save(dir,"result.json",&result)?;println!("{result}");return Ok(());
   }
  }}
  tokio::time::sleep(std::time::Duration::from_secs(2)).await;
 }
 Err("Pending: use recheck, do not send another message".into())
}
