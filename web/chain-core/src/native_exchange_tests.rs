
    use super::*;
    use tvm_block::{Message,Transaction,TransactionDescr,TrComputePhase,Serializable,Deserializable};
    use tvm_types::{SliceData,read_single_root_boc,write_boc};
    use crate::blockchain::{b64_decode,b64_encode};
    use crate::native_exchange as swap;
    use serde_json::json;
    
    use tvm_block::{
        AccountStatus, CurrencyCollection, InternalMessageHeader, TrComputePhaseVm, TrCreditPhase,
        TransactionDescrOrdinary,
    };
    fn packed(c: &tvm_types::Cell) -> Value {
        json!({"id":hex::encode(c.repr_hash().as_slice()),"boc":b64_encode(&write_boc(c).unwrap())})
    }
    fn transaction(m: &Message, address: &str, outs: &[Message], credit: bool, ok: bool) -> Value {
        let mut t = Transaction::with_address_and_status(
            SliceData::from_string(&address[2..]).unwrap(),
            AccountStatus::AccStateActive,
        );
        t.write_in_msg(Some(m)).unwrap();
        let mut vm = TrComputePhaseVm::default();
        vm.success = ok;
        let d = TransactionDescrOrdinary {
            credit_ph: credit.then(|| TrCreditPhase::with_params(None, m.value().unwrap().clone())),
            aborted: !ok,
            compute_ph: TrComputePhase::Vm(vm),
            ..Default::default()
        };
        t.write_description(&TransactionDescr::Ordinary(d)).unwrap();
        for o in outs {
            t.add_out_message(o).unwrap();
        }
        let mut v = packed(&t.serialize().unwrap());
        v["status_name"] = json!("Finalized");
        v
    }
    fn fixture(from: &str, to: &str, refund: bool) -> (Operation, Vec<Value>, Vec<Message>) {
        let (e, p) = operation(from, to);
        let root = Message::construct_from_cell(
            read_single_root_boc(&b64_decode(p.body_boc()).unwrap()).unwrap(),
        )
        .unwrap();
        let vault = crate::exchange::exchange_vault_address();
        let input = swap::input(&e.quote).unwrap();
        let TokenValue::Cell(payload) = &input[2].value else {
            unreachable!()
        };
        let mut cc = CurrencyCollection::with_grams(e.quote.vault_value_nano.parse().unwrap());
        cc.set_other(
            crate::exchange::token_id(from).unwrap(),
            e.quote.amount_in_nano.parse().unwrap(),
        )
        .unwrap();
        let mut h = InternalMessageHeader::with_addresses(
            WALLET.parse().unwrap(),
            vault.parse().unwrap(),
            cc,
        );
        h.bounce = true;
        let mut request = Message::with_int_header(h);
        request.set_body(SliceData::load_cell(payload.clone()).unwrap());
        let mut cc = CurrencyCollection::default();
        cc.set_other(
            crate::exchange::token_id(if refund { from } else { to }).unwrap(),
            if refund {
                e.quote.amount_in_nano.parse().unwrap()
            } else {
                e.quote.amount_out_nano.parse().unwrap()
            },
        )
        .unwrap();
        let mut h = InternalMessageHeader::with_addresses(
            vault.parse().unwrap(),
            WALLET.parse().unwrap(),
            cc,
        );
        h.bounced = refund;
        h.bounce = false;
        let payment = Message::with_int_header(h);
        let all = vec![root, request, payment];
        let mut values = vec![];
        for i in 0..3 {
            let mut v = packed(&all[i].serialize().unwrap());
            v["dst_transaction"] = match i {
                0 => transaction(&all[i], WALLET, &[all[1].clone()], false, true),
                1 => transaction(&all[i], vault, &[all[2].clone()], true, !refund),
                _ => transaction(&all[i], WALLET, &[], true, true),
            };
            values.push(v);
        }
        (e, values, all)
    }
    fn read(e:&Operation,values:&[Value])->Option<Operation>{
        ready(receipt_native::receipt_with(e,|ids|std::future::ready(Ok(ids.iter().map(|id|values.iter().find(|v|proof::digest_id(v)==Some(id)).cloned().unwrap_or(Value::Null)).collect())))).unwrap().unwrap()
    }
    #[test]
    fn all_six_pairs_prove_delivery_or_exact_refund_and_never_use_balance_deltas() {
        for from in ["NACKL", "SHELL", "USDC"] {
            for to in ["NACKL", "SHELL", "USDC"] {
                if from == to {
                    continue;
                }
                for refund in [false, true] {
                    let (e, values, _) = fixture(from, to, refund);
                    let result = read(&e, &values).unwrap();
                    assert_eq!(
                        result.outcome,
                        if refund {
                            Outcome::Refunded
                        } else {
                            Outcome::Delivered
                        }
                    );
                    assert_eq!(
                        result.received_nano,
                        Some(if refund {
                            e.quote.amount_in_nano.clone()
                        } else {
                            e.quote.amount_out_nano.clone()
                        })
                    );
                }
            }
        }
    }
    #[test]
    fn missing_unfinalized_or_corrupted_hop_never_confirms_or_unlocks() {
        for refund in [false, true] {
            let (e, values, _) = fixture("USDC", "NACKL", refund);
            for hop in 0..3 {
                for kind in 0..5 {
                    let mut bad = values.clone();
                    match kind {
                        0 => bad.remove(hop),
                        1 => {
                            bad[hop]["boc"] = json!("bad");
                            Value::Null
                        }
                        2 => {
                            bad[hop]["dst_transaction"]["status_name"] = json!("Preliminary");
                            Value::Null
                        }
                        3 => {
                            bad[hop]["dst_transaction"]["id"] = json!("d".repeat(64));
                            Value::Null
                        }
                        _ => {
                            bad[hop]["id"] = json!("d".repeat(64));
                            Value::Null
                        }
                    };
                    assert!(read(&e, &bad).is_none(), "{refund}/{hop}/{kind}");
                }
            }
        }
    }
    #[test]
    fn wrong_signer_input_fee_recipient_currency_and_amount_are_not_receipts() {
        let (e, values, messages) = fixture("USDC", "NACKL", false);
        let mut wrong = e.clone();
        wrong.signer = "f".repeat(64);
        assert!(read(&wrong, &values).is_none());
        wrong = e.clone();
        wrong.body_hash = "f".repeat(64);
        assert!(read(&wrong, &values).is_none());
        wrong = e.clone();
        wrong.expires_at += 1;
        assert!(read(&wrong, &values).is_none());
        for variant in 0..7 {
            let mut all = messages.clone();
            let mut h = all[1].int_header().unwrap().clone();
            match variant {
                0 => {
                    h.value.grams = tvm_block::Grams::from(11);
                    all[1] = Message::with_int_header(h);
                }
                1 => {
                    h.bounce = false;
                    all[1] = Message::with_int_header(h);
                }
                2 => {
                    h.value.set_other(2, 1).unwrap();
                    all[1] = Message::with_int_header(h);
                }
                3 => {
                    h.dst = format!("0:{}", "b".repeat(64)).parse().unwrap();
                    all[1] = Message::with_int_header(h);
                }
                _ => {
                    let mut h = all[2].int_header().unwrap().clone();
                    if variant == 4 {
                        h.value.set_other(1, 1).unwrap();
                    }
                    if variant == 5 {
                        h.value.set_other(2, 1).unwrap();
                    }
                    if variant == 6 {
                        h.dst = format!("0:{}", "b".repeat(64)).parse().unwrap();
                    }
                    all[2] = Message::with_int_header(h);
                }
            }
            let mut bad = vec![];
            for i in 0..3 {
                let mut v = packed(&all[i].serialize().unwrap());
                v["dst_transaction"] = match i {
                    0 => transaction(&all[i], WALLET, &[all[1].clone()], false, true),
                    1 => transaction(
                        &all[i],
                        crate::exchange::exchange_vault_address(),
                        &[all[2].clone()],
                        true,
                        true,
                    ),
                    _ => transaction(&all[i], WALLET, &[], true, true),
                };
                bad.push(v);
            }
            assert!(read(&e, &bad).is_none(), "{variant}");
        }
    }
    #[test]
    fn vault_execution_without_credit_and_failure_without_return_do_not_claim_success() {
        let (e, mut values, all) = fixture("SHELL", "USDC", false);
        values[2]["dst_transaction"] = transaction(&all[2], WALLET, &[], false, true);
        assert!(read(&e, &values).is_none());
        let (e, mut values, all) = fixture("SHELL", "USDC", true);
        values[1]["dst_transaction"] = transaction(
            &all[1],
            crate::exchange::exchange_vault_address(),
            &[],
            true,
            false,
        );
        assert!(read(&e, &values).is_none());
    }
    #[test]
    fn failed_wallet_action_proves_no_currency_left_but_expiry_alone_does_not() {
        let (e, mut values, all) = fixture("NACKL", "USDC", false);
        values[0]["dst_transaction"] = transaction(&all[0], WALLET, &[], false, false);
        assert_eq!(read(&e, &values).unwrap().outcome, Outcome::Rejected);
        assert!(read(&e, &[]).is_none());
    }

    pub(crate) fn quote_fixture(from: &str, to: &str) -> Quote {
        let n = 10u128.pow(if from == "USDC" { 6 } else { 9 });
        let out = 10u128.pow(if to == "USDC" { 6 } else { 9 });
        Quote {
            wallet: WALLET.into(),
            from_token: from.into(),
            to_token: to.into(),
            amount_in_nano: n.to_string(),
            amount_out_nano: out.to_string(),
            rate_num: out.to_string(),
            rate_den: n.to_string(),
            min_amount_nano: "1".into(),
            max_amount_nano: "0".into(),
            max_amount_in_nano: u128::MAX.to_string(),
            available_amount_out_nano: u128::MAX.to_string(),
            wallet_amount_nano: u128::MAX.to_string(),
            vmshell_nano: "1000".into(),
            vault_value_nano: "10".into(),
            reserve_vmshell_nano: "100".into(),
            expires_at: 1800000000 + 120,
        }
    }

const WALLET:&str="0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
struct Prepared(String);impl Prepared{fn body_boc(&self)->&str{&self.0}}
fn operation(from:&str,to:&str)->(Operation,Prepared){
 use ed25519_dalek::Signer;
 let key=ed25519_dalek::SigningKey::from_bytes(&[1u8;32]);
 let mut v=json!({"quote":quote_fixture(from,to),"nowMs":1800000000000u64,"publicKey":hex::encode(key.verifying_key().as_bytes())});
 let p=prepare(&v).unwrap();let hash=hex::decode(p["hashToSign"].as_str().unwrap()).unwrap();
 v["signature"]=json!(hex::encode(key.sign(&hash).to_bytes()));let a=attach(&v).unwrap();
 (browser_entry(&a["entry"]).unwrap(),Prepared(a["body"].as_str().unwrap().into()))
}

    #[test]
    fn six_pairs_exact_decimals_and_tampered_review_boundaries() {
        for from in ["NACKL", "SHELL", "USDC"] {
            for to in ["NACKL", "SHELL", "USDC"] {
                if from == to {
                    continue;
                }
                let q = quote_fixture(from, to);
                assert!(valid_quote(&q));
                assert!(compare(&q, &q, 1800000000).is_ok());
                for variant in 0..13 {
                    let mut bad = q.clone();
                    match variant {
                        0 => bad.amount_in_nano = "01".into(),
                        1 => bad.amount_out_nano = "0".into(),
                        2 => bad.rate_den = "0".into(),
                        3 => bad.min_amount_nano = u128::MAX.to_string(),
                        4 => bad.max_amount_nano = "1".into(),
                        5 => bad.max_amount_in_nano = "0".into(),
                        6 => bad.available_amount_out_nano = "0".into(),
                        7 => bad.wallet_amount_nano = "0".into(),
                        8 => bad.vmshell_nano = bad.reserve_vmshell_nano.clone(),
                        9 => bad.vault_value_nano = "0".into(),
                        10 => bad.reserve_vmshell_nano = "10".into(),
                        11 => bad.to_token = from.into(),
                        _ => bad.rate_num = u128::MAX.to_string(),
                    }
                    assert!(!valid_quote(&bad), "{from}/{to}/{variant}");
                }
            }
        }
        for amount in [
            "0",
            "01",
            "+1",
            "-1",
            "1e9",
            "1.0",
            "340282366920938463463374607431768211456",
        ] {
            assert!(intent(WALLET, "USDC", "SHELL", amount).is_err());
        }
        assert!(intent(WALLET, "VMSHELL", "SHELL", "1").is_err());
        let mut q = quote_fixture("SHELL", "NACKL");
        q.amount_in_nano = u128::MAX.to_string();
        q.amount_out_nano = u128::MAX.to_string();
        q.rate_num = u128::MAX.to_string();
        q.rate_den = u128::MAX.to_string();
        assert!(valid_quote(&q));
    }
    #[test]
    fn changed_economics_expiry_and_wallet_cannot_be_silently_accepted() {
        let q = quote_fixture("USDC", "NACKL");
        assert!(compare(&q, &q, q.expires_at).is_err());
        assert!(compare(&q, &q, q.expires_at - 121).is_err());
        for variant in 0..5 {
            let mut current = q.clone();
            match variant {
                0 => {
                    current.rate_num = "2000000000".into();
                    current.amount_out_nano = "2000000000".into();
                }
                1 => current.min_amount_nano = "2".into(),
                2 => current.max_amount_nano = u128::MAX.to_string(),
                3 => current.vault_value_nano = "11".into(),
                _ => current.reserve_vmshell_nano = "101".into(),
            };
            assert!(valid_quote(&current));
            assert!(compare(&q, &current, q.expires_at - 1).is_err());
        }
        let mut current = q.clone();
        current.wallet = format!("0:{}", "b".repeat(64));
        assert!(compare(&q, &current, q.expires_at - 1).is_err());
        current = q.clone();
        current.wallet_amount_nano = q.amount_in_nano.clone();
        current.available_amount_out_nano = q.amount_out_nano.clone();
        assert!(compare(&q, &current, q.expires_at - 1).is_ok());
    }
fn preview_request(from:&str,to:&str)->Value{
 let q=quote_fixture(from,to);let args=pair(from,to).unwrap();let mut av=args.clone();av.push(Token::new("amountIn",TokenValue::Uint(AbiUint::new(q.amount_in_nano.parse().unwrap(),128))));
 let input=input(&q).unwrap();
 let row=|name:&str,input:&[Token],output:Value,wallet:bool|json!({"name":name,"input":Detokenizer::detokenize_to_json_value(input).unwrap(),"output":output,"wallet":wallet});
 json!({"wallet":WALLET,"from":from,"to":to,"amount":q.amount_in_nano,"now":1800000000,"walletAbi":PN_ABI_JSON,"testCodeHash":SELF_FUNDED_VAULT_CODE,
 "balances":{"nackl":u128::MAX.to_string(),"shell":u128::MAX.to_string(),"usdc":u128::MAX.to_string(),"vmshell":"1000000000"},"getters":[
 row("getPairConfig",&args,json!({"enabled":true,"rateNum":q.rate_num,"rateDen":q.rate_den,"minAmount":"1","maxAmount":"0"}),false),
 row("getExchangeAvailability",&av,json!({"amountOut":q.amount_out_nano,"maxAmountIn":u128::MAX.to_string(),"availableAmountOut":u128::MAX.to_string(),"canExchange":true}),false),
 row("paused",&[],json!({"paused":false}),false),
 row("estimateExecuteGas",&[Token::new("payload",input[2].value.clone())],json!({"value0":"2000000"}),true)
 ]})
}
#[test]
fn native_preview_all_pairs_checks_exact_quote_and_reserve(){
 for from in ["NACKL","SHELL","USDC"]{for to in ["NACKL","SHELL","USDC"]{if from==to{continue;}
 let v=preview_request(from,to);let p=preview(&v).unwrap();assert_eq!(p["amount_out_nano"],quote_fixture(from,to).amount_out_nano);assert_eq!(p["quote"]["reserve_vmshell_nano"],"38400001");assert_eq!(p["quote"]["vault_value_nano"],"30000000");
 let mut low=v.clone();low["balances"]["vmshell"]=json!("38400001");assert_eq!(preview(&low).unwrap()["reason"],"EXCHANGE_GAS");
 let mut changed=v.clone();changed["testCodeHash"]=json!("f".repeat(64));assert!(preview(&changed).is_err());
 let mut bad=v.clone();bad["getters"][1]["output"]["amountOut"]=json!("1");assert!(preview(&bad).is_err());
 } }
}
#[test]
fn paused_disabled_liquidity_balance_minimum_never_produce_executable_quote(){
 for(reason,path,value)in [
 ("EXCHANGE_PAUSED","/getters/2/output/paused",json!(true)),
 ("EXCHANGE_DISABLED","/getters/0/output/enabled",json!(false)),
 ("EXCHANGE_MINIMUM","/getters/0/output/minAmount",json!(u128::MAX.to_string())),
 ("EXCHANGE_LIMIT","/getters/0/output/maxAmount",json!("1")),
 ("EXCHANGE_LIQUIDITY","/getters/1/output/maxAmountIn",json!("0")),
 ("EXCHANGE_BALANCE","/balances/usdc",json!("0"))]{
 let mut v=preview_request("USDC","NACKL");*v.pointer_mut(path).unwrap()=value;let p=preview(&v).unwrap();assert_eq!(p["reason"],reason);assert!(p["quote"].is_null());
 }
 let mut v=preview_request("USDC","NACKL");v["amount"]=json!("01");assert!(preview(&v).is_err());
}
#[test]
fn bridge_receipt_requests_exact_missing_hops_and_exports_synthetic_fixtures(){
 let(e,values,_)=fixture("USDC","NACKL",false);
 let mut v=json!({"entry":journal(&e).unwrap(),"messages":[]});
 for i in 0..3{let r=receipt(&v).unwrap();assert_eq!(r["entry"]["outcome"],"pending");assert_eq!(r["need"],json!([values[i]["id"].clone()]));v["messages"].as_array_mut().unwrap().push(values[i].clone());}
 assert_eq!(receipt(&v).unwrap()["entry"]["outcome"],"delivered");
 if let Ok(path)=std::env::var("ASTRA_WEB_EXCHANGE_FIXTURES"){
 let mut fixtures=serde_json::Map::new();for from in ["NACKL","SHELL","USDC"]{for to in ["NACKL","SHELL","USDC"]{if from==to{continue;}for refund in [false,true]{let(e,messages,_)=fixture(from,to,refund);fixtures.insert(format!("{from}-{to}-{refund}"),json!({"entry":journal(&e).unwrap(),"messages":messages}));}}}
 std::fs::write(path,serde_json::to_vec(&fixtures).unwrap()).unwrap();}
}
