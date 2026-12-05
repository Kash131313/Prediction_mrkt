//! Offline fixture preparation. This binary has no networking or message sending.
use base64::{engine::general_purpose::STANDARD, Engine};
use ed25519_dalek::{Signer, SigningKey};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::{env, fs};
use tvm_abi::token::{Detokenizer, Tokenizer};
use tvm_abi::{Contract, TokenValue};
use tvm_block::{
    Account, Deserializable, ExternalInboundMessageHeader, InternalMessageHeader, Message,
    MsgAddressExt, MsgAddressInt, Serializable, StateInit,
};
use tvm_types::{read_single_root_boc, write_boc, SliceData};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args = env::args().skip(1).collect::<Vec<_>>();
    match args.first().map(String::as_str) {
        Some("deployment-recipient") if args.len() == 4 => {
            let bytes = STANDARD.decode(fs::read_to_string(&args[1])?.trim())?;
            let message = Message::construct_from_cell(read_single_root_boc(&bytes)?)?;
            let header = message.int_header().ok_or("Expected deployment")?;
            let account = Account::with_address_and_ballance(&header.dst,&tvm_block::CurrencyCollection::with_grams(1));
            fs::write(&args[2],write_boc(&account.serialize()?)?)?;
            fs::write(&args[3],bytes)?;
        }
        // Возврат (bounce) исходящего сообщения — как его строит сеть: префикс 0xFFFFFFFF,
        // затем первые 256 бит исходного тела; «full» — плюс полное тело в первой ссылке;
        // «other» — возврат чужого вызова (не конструктора); «empty» — только префикс.
        Some("bounce") if args.len() == 4 => {
            let bytes = STANDARD.decode(fs::read_to_string(&args[1])?.trim())?;
            let original = Message::construct_from_cell(read_single_root_boc(&bytes)?)?;
            let header = original.int_header().ok_or("Expected internal message")?;
            let mut body = original.body().ok_or("No body")?;
            let mut out = tvm_types::BuilderData::new();
            out.append_raw(&[0xff; 4], 32)?;
            match args[2].as_str() {
                "short" | "full" => {
                    let full = body.clone().into_cell();
                    let bits = body.remaining_bits().min(256);
                    let data = body.get_next_bits(bits)?;
                    out.append_raw(&data, bits)?;
                    if args[2] == "full" { out.checked_append_reference(full)?; }
                }
                "other" => { out.append_raw(&[0x12, 0x34, 0x56, 0x78], 32)?; }
                "empty" => {}
                _ => return Err("Mode must be short, full, other or empty".into()),
            }
            let src = match &header.src { tvm_block::MsgAddressIntOrNone::Some(a) => a.clone(), _ => return Err("No source".into()) };
            let mut h = InternalMessageHeader::with_addresses(header.dst.clone(), src, header.value.clone());
            h.bounce = false;
            h.bounced = true;
            let mut message = Message::with_int_header(h);
            message.set_body(SliceData::load_builder(out)?);
            fs::write(&args[3], write_boc(&message.serialize()?)?)?;
        }
        Some("deployment-message") if args.len() == 4 => {
            let bytes = STANDARD.decode(fs::read_to_string(&args[1])?.trim())?;
            let message = Message::construct_from_cell(read_single_root_boc(&bytes)?)?;
            let header = message.int_header().ok_or("Expected internal deployment")?;
            let state = message.state_init().ok_or("Expected StateInit")?;
            let abi = Contract::load(fs::read(&args[2])?.as_slice())?;
            let decoded = abi.decode_input(message.body().ok_or("No deployment body")?,true,false)?;
            let params: serde_json::Value = serde_json::from_str(&Detokenizer::detokenize(&decoded.tokens)?)?;
            fs::write(&args[3],serde_json::to_vec(&serde_json::json!({
                "destination":header.dst.to_string(),"source":header.src.to_string(),
                "native":header.value.grams.as_u128().to_string(),"noExtraCurrencies":header.value.other.is_empty(),
                "bounce":header.bounce,"stateHash":hex::encode(state.serialize()?.repr_hash().as_slice()),
                "method":decoded.function_name,"params":params,
            }))?)?;
        }
        Some("registrar") if args.len() == 4 => {
            let account = Account::construct_from_cell(read_single_root_boc(&fs::read(&args[1])?)?)?;
            let abi = Contract::load(fs::read(&args[2])?.as_slice())?;
            let fields = abi.decode_storage_fields(SliceData::load_cell(account.get_data().ok_or("No data")?)?,false)?;
            let slot = fields.iter().find(|t| t.name == "extSlots").ok_or("No extension map")?;
            let cell = match &slot.value {
                TokenValue::Map(_,_,map) => match map.get("536870913") {
                    Some(TokenValue::Cell(cell)) => Some(cell.clone()), None => None,
                    _ => return Err("Invalid registrar slot".into()),
                }, _ => return Err("Invalid extension map".into()),
            };
            if let Some(cell) = cell {
                let params: Vec<tvm_abi::Param> = serde_json::from_value(serde_json::json!([
                    {"name":"registrarPubkey","type":"uint256"},{"name":"walletCode","type":"cell"},
                    {"name":"dailyLimit","type":"uint32"},{"name":"initialBalance","type":"uint128"},
                    {"name":"quotaDay","type":"uint32"},{"name":"usedToday","type":"uint64"}
                ]))?;
                let values = TokenValue::decode_params(&params, SliceData::load_cell(cell)?,abi.version(),false)?;
                fs::write(&args[3],Detokenizer::detokenize(&values)?)?;
            } else { fs::write(&args[3],"null")?; }
        }
        Some("pn-address") if args.len() == 6 => {
            let public = hex::decode(&args[1])?;
            if public.len() != 32 { return Err("Expected fixture public key".into()); }
            let abi = Contract::load(fs::read(&args[4])?.as_slice())?;
            let number = num_bigint::BigUint::from_bytes_be(&public);
            let fields = HashMap::from([
                ("_pubkey".into(),TokenValue::Uint(tvm_abi::Uint {number:number.clone(),size:256})),
                ("_ownerPubkey".into(),TokenValue::Uint(tvm_abi::Uint {number,size:256})),
                ("_walletNameHash".into(),TokenValue::Uint(tvm_abi::Uint {number:num_bigint::BigUint::from_bytes_be(&Sha256::digest(args[2].as_bytes())),size:256})),
            ]);
            let source = StateInit::construct_from_cell(read_single_root_boc(&fs::read(&args[3])?)?)?;
            let mut state = StateInit::default();
            state.set_code(source.code.ok_or("No PN3 code")?);
            state.set_data(abi.encode_storage_fields(fields)?.into_cell()?);
            let cell = state.serialize()?;
            fs::write(&args[5],serde_json::to_vec(&serde_json::json!({"address":format!("0:{}",hex::encode(cell.repr_hash().as_slice())),"stateInit":STANDARD.encode(write_boc(&cell)?)}))?)?;
        }
        Some("inspect") if args.len() == 4 => {
            let account = Account::construct_from_cell(read_single_root_boc(&fs::read(&args[1])?)?)?;
            let abi = Contract::load(fs::read(&args[2])?.as_slice())?;
            let tokens = abi.decode_storage_fields(SliceData::load_cell(account.get_data().ok_or("No account data")?)?, false)?;
            fs::write(&args[3], Detokenizer::detokenize(&tokens)?)?;
            println!("code_hash={}", hex::encode(account.get_code_hash().ok_or("No code")?.as_slice()));
        }
        Some("new-fixture") if args.len()==6 => {
            // Public synthetic Account, no chain reads or deployment.
            let mut init=StateInit::construct_from_cell(read_single_root_boc(&fs::read(&args[1])?)?)?;
            let abi=Contract::load(fs::read(&args[2])?.as_slice())?;
            let mut values:serde_json::Value=serde_json::from_slice(&fs::read(&args[3])?)?;
            let map=values.as_object_mut().ok_or("Expected fixture object")?;
            let mut funds=tvm_block::CurrencyCollection::with_grams(10_000_000_000);
            if let Some(other)=map.remove("__fixture_other_balances") {
                for(token,amount) in other.as_object().ok_or("Expected fixture funds")? {funds.set_other(token.parse()?,amount.as_str().ok_or("Expected decimal amount")?.parse()?)?;}
            }
            let tokens=Tokenizer::tokenize_all_params(abi.fields(),&values)?;
            init.set_data(TokenValue::pack_values_into_chain(&tokens,vec![],abi.version())?.into_cell()?);
            let account=Account::active_by_init_code_hash(args[4].parse()?,funds,0,init,false)?;
            fs::write(&args[5],write_boc(&account.serialize()?)?)?;
        }
        Some("fixture") if args.len() == 5 => {
            let mut account = Account::construct_from_cell(read_single_root_boc(&fs::read(&args[1])?)?)?;
            let abi = Contract::load(fs::read(&args[2])?.as_slice())?;
            let mut values: serde_json::Value = serde_json::from_slice(&fs::read(&args[3])?)?;
            if let Some(funds) = values.as_object_mut().ok_or("Expected fixture object")?.remove("__fixture_other_balances") {
                let mut balance = account.balance().ok_or("No balance")?.clone();
                for (token, amount) in funds.as_object().ok_or("Expected balance object")? {
                    balance.set_other(token.parse()?, amount.as_str().ok_or("Expected decimal amount")?.parse()?)?;
                }
                account.set_balance(balance);
            }
            if let Some(funds) = values.as_object_mut().ok_or("Expected fixture object")?.remove("__fixture_native_balance") {
                let mut balance = account.balance().ok_or("No balance")?.clone();
                balance.set_grams(funds.as_str().ok_or("Expected decimal native balance")?.parse()?)?;
                account.set_balance(balance);
            }
            let tokens = Tokenizer::tokenize_all_params(abi.fields(), &values)?;
            let cell = TokenValue::pack_values_into_chain(&tokens, vec![], abi.version())?.into_cell()?;
            if !account.set_data(cell) { return Err("Cannot set fixture data".into()); }
            fs::write(&args[4], write_boc(&account.serialize()?)?)?;
        }
        Some("funds") if args.len() == 3 => {
            let account = Account::construct_from_cell(read_single_root_boc(&fs::read(&args[1])?)?)?;
            let balance = account.balance().ok_or("No balance")?;
            let mut funds = serde_json::Map::new();
            funds.insert("native".into(), balance.grams.as_u128().to_string().into());
            for id in 1..=4 {
                let value = balance.get_other(id)?.map(|n| n.value().to_string()).unwrap_or_else(|| "0".into());
                funds.insert(id.to_string(), value.into());
            }
            fs::write(&args[2], serde_json::to_vec(&funds)?)?;
        }
        Some("fixture-code") if args.len() == 4 => {
            // Change code on an isolated fixture, preserving its business data.
            // Used to select a known archived baseline; this is not an upgrade.
            let mut account = Account::construct_from_cell(read_single_root_boc(&fs::read(&args[1])?)?)?;
            let state = StateInit::construct_from_cell(read_single_root_boc(&fs::read(&args[2])?)?)?;
            let code = state.code.ok_or("No code in fixture TVC")?;
            if !account.set_code(code) { return Err("Cannot set fixture code".into()); }
            fs::write(&args[3], write_boc(&account.serialize()?)?)?;
        }
        Some("code") if args.len() == 3 => {
            let state = StateInit::construct_from_cell(read_single_root_boc(&fs::read(&args[1])?)?)?;
            let code = state.code.ok_or("No code in TVC")?;
            let params = serde_json::json!({"newcode": STANDARD.encode(write_boc(&code)?)});
            fs::write(&args[2], serde_json::to_vec(&params)?)?;
            println!("candidate_code_hash={}", hex::encode(code.repr_hash().as_slice()));
        }
        Some("key") if args.len() == 2 => {
            // A public, deterministic fixture key. Never use it on a network.
            let key = SigningKey::from_bytes(&[1; 32]);
            fs::write(&args[1], serde_json::to_vec(&serde_json::json!({
                "public": hex::encode(key.verifying_key().to_bytes()), "secret": hex::encode([1u8;32])
            }))?)?;
        }
        Some("message") if args.len() == 7 => {
            if !["external", "internal"].contains(&args[6].as_str()) {
                return Err("Message type must be external or internal".into());
            }
            let account = Account::construct_from_cell(read_single_root_boc(&fs::read(&args[1])?)?)?;
            let abi = Contract::load(fs::read(&args[2])?.as_slice())?;
            let function = abi.function(&args[3])?;
            let mut values: serde_json::Value = serde_json::from_slice(&fs::read(&args[4])?)?;
            let values_object = values.as_object_mut().ok_or("Expected input object")?;
            // Fixture-only metadata never enters the ABI payload. No network is used.
            let fixture_sender = values_object.remove("__fixture_sender");
            let fixture_funds = values_object.remove("__fixture_other_balances");
            let fixture_key = values_object.remove("__fixture_key_seed");
            let fixture_now = values_object.remove("__fixture_now_ms");
            let fixture_bounce=values_object.remove("__fixture_bounce");
            let fixture_native=values_object.remove("__fixture_native_value");
            if args[6] == "internal" && fixture_key.is_some() {
                return Err("Internal fixture cannot have an external signing key".into());
            }
            if args[6] == "external" && (fixture_sender.is_some() || fixture_funds.is_some()||fixture_bounce.is_some()||fixture_native.is_some()) {
                return Err("External fixture cannot attach internal funds or sender".into());
            }
            let input = Tokenizer::tokenize_all_params(&function.inputs, &values)?;
            let dst = account.get_addr().ok_or("No address")?.clone();
            let (mut message, cell) = if args[6] == "external" {
                // Public deterministic test identities, never production keys.
                let seed = fixture_key.as_ref().map(|v| v.as_u64().filter(|n| (1..=255).contains(n)).ok_or("Expected public fixture seed 1..255")).transpose()?.unwrap_or(1) as u8;
                let key = SigningKey::from_bytes(&[seed;32]);
                let now_ms = fixture_now.as_ref().map(|v| v.as_u64().ok_or("Expected fixture timestamp")).transpose()?
                    .unwrap_or(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis() as u64);
                let header = HashMap::from([
                    ("pubkey".into(), TokenValue::PublicKey(Some(key.verifying_key().to_bytes()))),
                    ("time".into(), TokenValue::Time(now_ms)),
                    ("expire".into(), TokenValue::Expire((now_ms/1000+3600) as u32)),
                ]);
                let (body, hash) = function.create_unsigned_call(&header, &input, false, true, Some(dst.clone()))?;
                let signature = key.sign(&hash).to_bytes();
                let body = tvm_abi::Function::fill_sign(&function.abi_version, Some(&signature), Some(&key.verifying_key().to_bytes()), body)?.into_cell()?;
                (Message::with_ext_in_header(ExternalInboundMessageHeader {src:MsgAddressExt::AddrNone,dst,import_fee:Default::default()}), body)
            } else {
                let src: MsgAddressInt = fixture_sender.as_ref().map(|v| v.as_str().ok_or("Expected sender address")).transpose()?
                    .map(str::to_owned).unwrap_or_else(|| format!("0:{}", "4".repeat(64))).parse()?;
                let mut funds = tvm_block::CurrencyCollection::with_grams(fixture_native.as_ref().map(|v|v.as_str().ok_or("Expected decimal native value")).transpose()?.map(str::parse).transpose()?.unwrap_or(100_000_000));
                if let Some(fixture_funds) = fixture_funds {
                    for (token, amount) in fixture_funds.as_object().ok_or("Expected fixture balance object")? {
                        funds.set_other(token.parse()?, amount.as_str().ok_or("Expected decimal amount")?.parse()?)?;
                    }
                }
                let mut header = InternalMessageHeader::with_addresses(src, dst, funds);
                header.bounce=fixture_bounce.as_ref().map(|v|v.as_bool().ok_or("Expected bounce flag")).transpose()?.unwrap_or(header.bounce);
                let body = function.encode_input(&Default::default(), &input, true, None, None)?.into_cell()?;
                (Message::with_int_header(header), body)
            };
            message.set_body(SliceData::load_cell(cell)?);
            fs::write(&args[5], write_boc(&message.serialize()?)?)?;
        }
        _ => return Err("Usage: pm5_snapshot new-fixture TVC ABI JSON ADDRESS OUTPUT | inspect ACCOUNT ABI JSON | registrar ACCOUNT ABI JSON | pn-address KEY NAME TVC ABI JSON | funds ACCOUNT JSON | fixture-code ACCOUNT TVC OUTPUT | fixture ACCOUNT ABI JSON OUTPUT | code TVC PARAMS | key JSON | message ACCOUNT ABI METHOD INPUT OUTPUT external|internal".into()),
    }
    Ok(())
}
