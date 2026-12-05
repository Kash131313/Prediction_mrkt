//! Proof of one setConfig call, never inferred from a current getter value.
use super::*;
use crate::market::admin_config::{ConfigOperation, ConfigOutcome, LegacyConfigInput};
use ed25519_dalek::{Signature, VerifyingKey};
use tvm_abi::{Function, TokenValue};
use tvm_block::{Deserializable, Message};

fn body(message: &Value) -> Option<SliceData> {
    if !message["body"].is_null() {
        return SliceData::load_cell(
            read_single_root_boc(&blockchain::b64_decode(message["body"].as_str()?).ok()?).ok()?,
        ).ok();
    }
    // Official indexes can omit the separate body of an executed external
    // input. Recover it from the entire message, bound to its exact saved ID.
    // A malformed supplied body is still rejected, never silently replaced.
    let bytes = blockchain::b64_decode(message["boc"].as_str()?).ok()?;
    let cell = read_single_root_boc(&bytes).ok()?;
    if hex::encode(cell.repr_hash().as_slice()) != hash(message["id"].as_str()?)? {
        return None;
    }
    let raw = Message::construct_from_cell(cell).ok()?;
    if !raw.is_inbound_external() || raw.dst_ref()?.to_string() != PM_ADDRESS {
        return None;
    }
    SliceData::load_cell(raw.body()?.into_cell()).ok()
}
fn number(tokens: &[Token], name: &str) -> Option<String> {
    tokens.iter().find_map(|t| match &t.value {
        TokenValue::Uint(n) if t.name == name => Some(n.number.to_string()),
        _ => None,
    })
}
fn selected(
    root: &Value,
    key: u32,
    value: &str,
    known: Option<&ConfigOperation>,
    abi: &Contract,
) -> Option<String> {
    let input = body(root)?;
    if let Some(request) = known {
        if hex::encode(input.cell().repr_hash().as_slice()) != request.body_hash {
            return None;
        }
    } else {
        // Old JavaScript markers did not save a body hash. Require the entire
        // message BOC to link this body to the persisted message identity.
        let bytes = blockchain::b64_decode(root["boc"].as_str()?).ok()?;
        let cell = read_single_root_boc(&bytes).ok()?;
        if hex::encode(cell.repr_hash().as_slice()) != hash(root["id"].as_str()?)? {
            return None;
        }
        let message = Message::construct_from_cell(cell).ok()?;
        if !message.is_inbound_external()
            || message.dst_ref()?.to_string() != PM_ADDRESS
            || message.body()?.cell().repr_hash() != input.cell().repr_hash()
        {
            return None;
        }
    }
    let call = abi.decode_input(input.clone(), false, false).ok()?;
    if call.function_name != "setConfig"
        || number(&call.tokens, "key")? != key.to_string()
        || number(&call.tokens, "value")? != value
    {
        return None;
    }
    let (headers, _, _) =
        Function::decode_header(abi.version(), input.clone(), abi.header(), false).ok()?;
    let pubkey = headers.iter().find_map(|t| match &t.value {
        TokenValue::PublicKey(Some(k)) if t.name == "pubkey" => Some(*k),
        _ => None,
    })?;
    let signer = hex::encode(pubkey);
    if known.is_some_and(|r| r.signer != signer) {
        return None;
    }
    let (signature, data) =
        Function::get_signature_data(abi.version(), input, Some(PM_ADDRESS.parse().ok()?)).ok()?;
    VerifyingKey::from_bytes(&pubkey)
        .ok()?
        .verify_strict(&data, &Signature::from_slice(&signature).ok()?)
        .ok()?;
    Some(signer)
}
pub(super) async fn receipt_with<F, Fut>(
    id: &str,
    key: u32,
    value: &str,
    known: Option<&ConfigOperation>,
    mut fetch: F,
) -> Result<Option<ConfigOutcome>, String>
where
    F: FnMut(Vec<String>) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<Value>, String>>,
{
    if hash(id).is_none() {
        return Ok(None);
    }
    let roots = fetch(vec![id.into()]).await?;
    if roots.len() != 1 {
        return Ok(None);
    }
    let root = &roots[0];
    if root["id"].as_str().and_then(hash) != hash(id)
        || root["msg_type"].as_u64() != Some(1)
        || !same_address(root["dst"].as_str().unwrap_or(""), PM_ADDRESS)
    {
        return Ok(None);
    }
    let abi = Contract::load(PM_ABI_JSON.as_bytes()).map_err(|_| "ADMIN_CONFIG_READ")?;
    let Some(signer) = selected(root, key, value, known, &abi) else {
        return Ok(None);
    };
    match executed(root, PM_ADDRESS) {
        Some(false) => return Ok(Some(ConfigOutcome::Rejected)),
        Some(true) => {}
        None => return Ok(None),
    }
    let Some(ids) = outgoing(root) else {
        return Ok(None);
    };
    let events = if ids.is_empty() {
        vec![]
    } else {
        fetch(ids.clone()).await?
    };
    if events.len() != ids.len()
        || events
            .iter()
            .zip(&ids)
            .any(|(m, id)| m["id"].as_str().and_then(hash) != hash(id))
    {
        return Ok(None);
    }
    let mut change = None;
    for m in events {
        if !same_address(m["src"].as_str().unwrap_or(""), PM_ADDRESS) {
            return Ok(None);
        }
        if m["msg_type"].as_u64() == Some(0) {
            continue;
        }
        let Some(tokens) = event_tokens(&m, "ConfigChanged") else {
            return Ok(None);
        };
        let (Some(k), Some(old), Some(new), Some(actor)) = (
            number(&tokens, "key"),
            number(&tokens, "oldValue"),
            number(&tokens, "newValue"),
            number(&tokens, "changedBy"),
        ) else {
            return Ok(None);
        };
        if change.is_some()
            || k != key.to_string()
            || new != value
            || num_bigint::BigUint::parse_bytes(actor.as_bytes(), 10)
                != num_bigint::BigUint::parse_bytes(signer.as_bytes(), 16)
            || crate::market::admin_config::uint(&old).is_err()
        {
            return Ok(None);
        }
        change = Some(if known.is_some_and(|r| r.old_value != old) {
            ConfigOutcome::ConfigAppliedAfterChange {
                key,
                old_value: old,
                new_value: new,
            }
        } else {
            ConfigOutcome::ConfigApplied {
                key,
                old_value: old,
                new_value: new,
            }
        });
    }
    Ok(change)
}
pub(in crate::market) async fn check(entry: &ConfigOperation) -> Option<ConfigOutcome> {
    tokio::time::timeout(
        std::time::Duration::from_secs(15),
        receipt_with(
            &entry.message_id,
            entry.key,
            &entry.new_value,
            Some(entry),
            |ids| async move { messages(&ids).await },
        ),
    )
    .await
    .ok()?
    .ok()?
}
async fn legacy_messages(ids: &[String]) -> Result<Vec<Value>, String> {
    let query = messages_query(ids)?;
    let ids = ids.iter().map(|id| hash(id).unwrap().to_owned()).collect::<Vec<_>>();
    blockchain::receipt_network::read(&query, &ids).await
}
pub(in crate::market) async fn legacy(input: &LegacyConfigInput) -> Option<ConfigOutcome> {
    let id = input.message_id.as_deref()?;
    tokio::time::timeout(
        std::time::Duration::from_secs(15),
        receipt_with(id, input.key, &input.value, None, |ids| async move {
            legacy_messages(&ids).await
        }),
    )
    .await
    .ok()?
    .ok()?
}
pub(in crate::market) async fn wait(
    entry: &ConfigOperation,
) -> Result<Option<ConfigOutcome>, String> {
    let task = async {
        for attempt in 0..12 {
            if let Some(outcome) = check(entry).await {
                return Ok(Some(outcome));
            }
            if attempt < 11 {
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            }
        }
        Ok(None)
    };
    tokio::time::timeout(std::time::Duration::from_secs(45), task)
        .await
        .unwrap_or(Ok(None))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tvm_abi::Uint;
    use tvm_types::{BuilderData, IBitstring};
    #[tokio::test]
    async fn actual_mainnet_screenshot_setting_receipt() {
        let sample: Value = serde_json::from_str(include_str!("../../../../tests/fixtures/admin-config64-receipt.json")).unwrap();
        let root = sample["root"].clone();
        let entry = ConfigOperation {
            message_id: root["id"].as_str().unwrap().into(),
            body_hash: hex::encode(body(&root).unwrap().cell().repr_hash().as_slice()),
            signer: "fbe80c990607e57359ba36d5f3225f852e6bba7afbb52e1bf35af0deef09e8a7".into(),
            key: 64, old_value: "0".into(), new_value: "1".into(),
            expires_at: 1792166223, created_at: 1792166043135, outcome: ConfigOutcome::Pending,
        };
        let abi = Contract::load(PM_ABI_JSON.as_bytes()).unwrap();
        assert_eq!(selected(&root,64,"1",Some(&entry),&abi),Some(entry.signer.clone()),"signed input");
        assert_eq!(evaluate(root,&entry,sample["events"].as_array().unwrap().clone(),true).await,
            Some(ConfigOutcome::ConfigApplied {key:64,old_value:"0".into(),new_value:"1".into()}));
    }
    #[tokio::test]
    async fn missing_indexed_body_requires_matching_complete_message() {
        let (mut root,entry,events)=fixture("2");
        root["body"]=Value::Null;
        for known in [true,false] {
            assert!(matches!(evaluate(root.clone(),&entry,events.clone(),known).await,
                Some(ConfigOutcome::ConfigApplied{..})));
        }
        for change in ["boc","id","signature","value"] {
            let mut bad=root.clone();let mut request=entry.clone();
            match change {
                "boc"=>bad["boc"]=json!("broken"),
                "id"=>{bad["id"]=json!("f".repeat(64));request.message_id="f".repeat(64);},
                "signature"=>request.signer="e".repeat(64),
                "value"=>request.new_value="3".into(),
                _=>unreachable!(),
            }
            assert_eq!(evaluate(bad,&request,events.clone(),true).await,None,"{change}");
        }
    }
    fn token(name: &str, n: &str, size: usize) -> Token {
        Token::new(
            name,
            TokenValue::Uint(Uint {
                number: num_bigint::BigUint::parse_bytes(n.as_bytes(), 10).unwrap(),
                size,
            }),
        )
    }
    fn signal(entry: &ConfigOperation, old: &str) -> Value {
        let abi = Contract::load(PM_ABI_JSON.as_bytes()).unwrap();
        let event = abi.event("ConfigChanged").unwrap();
        let mut prefix = BuilderData::new();
        prefix.append_u32(event.get_id()).unwrap();
        let actor = num_bigint::BigUint::parse_bytes(entry.signer.as_bytes(), 16)
            .unwrap()
            .to_string();
        let tokens = vec![
            token("key", &entry.key.to_string(), 32),
            token("oldValue", old, 256),
            token("newValue", &entry.new_value, 256),
            token("changedBy", &actor, 256),
            token("ts", "123", 32),
        ];
        let cell =
            TokenValue::pack_values_into_chain(&tokens, vec![prefix.into()], &event.abi_version)
                .unwrap()
                .into_cell()
                .unwrap();
        json!({"id":"d".repeat(64),"src":PM_ADDRESS,"msg_type":2,"body":blockchain::b64_encode(&tvm_types::write_boc(&cell).unwrap())})
    }
    fn fixture(value: &str) -> (Value, ConfigOperation, Vec<Value>) {
        let key = ed25519_dalek::SigningKey::from_bytes(&[17; 32]);
        let signer = hex::encode(key.verifying_key().to_bytes());
        let prepared = blockchain::prepare_external_message(
            PM_ADDRESS,
            PM_ABI_JSON,
            "setConfig",
            &[token("key", "2010", 32), token("value", value, 256)],
            &hex::encode(key.to_bytes()),
            &signer,
            DAPP_ID,
        )
        .unwrap();
        let msg =
            Message::construct_from_bytes(&blockchain::b64_decode(prepared.body_boc()).unwrap())
                .unwrap();
        let body =
            blockchain::b64_encode(&tvm_types::write_boc(&msg.body().unwrap().cell()).unwrap());
        let entry = ConfigOperation {
            message_id: prepared.message_id.clone(),
            body_hash: prepared.body_hash.clone(),
            signer,
            key: 2010,
            old_value: "1".into(),
            new_value: value.into(),
            expires_at: prepared.expires_at,
            created_at: 123,
            outcome: ConfigOutcome::Pending,
        };
        let event = signal(&entry, "1");
        let root = json!({"id":prepared.message_id,"dst":PM_ADDRESS,"msg_type":1,"body":body,"boc":prepared.body_boc(),"dst_transaction":{"id":"e".repeat(64),"in_msg":entry.message_id,"account_addr":PM_ADDRESS,"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[event["id"]]}});
        (root, entry, vec![event])
    }
    async fn evaluate(
        root: Value,
        entry: &ConfigOperation,
        events: Vec<Value>,
        known: bool,
    ) -> Option<ConfigOutcome> {
        let id = entry.message_id.clone();
        receipt_with(
            &id,
            entry.key,
            &entry.new_value,
            known.then_some(entry),
            |ids| {
                std::future::ready(Ok(if ids == vec![id.clone()] {
                    vec![root.clone()]
                } else {
                    events.clone()
                }))
            },
        )
        .await
        .unwrap()
    }
    #[tokio::test]
    async fn exact_signed_config_changes_confirm_large_values_and_legacy_identity() {
        for value in ["0", "9007199254740993", &u128::MAX.to_string()] {
            let (root, entry, events) = fixture(value);
            for known in [true, false] {
                assert_eq!(
                    evaluate(root.clone(), &entry, events.clone(), known).await,
                    Some(ConfigOutcome::ConfigApplied {
                        key: 2010,
                        old_value: "1".into(),
                        new_value: value.into()
                    })
                );
            }
        }
    }
    #[tokio::test]
    async fn external_v2_config_signal_keeps_signature_and_value_checks() {
        let (root, entry, mut events) = fixture("2");
        events[0]["msg_type"] = json!(4);
        assert!(matches!(evaluate(root.clone(), &entry, events.clone(), true).await,
            Some(ConfigOutcome::ConfigApplied { .. })));
        events[0]["src"] = json!("0:1111111111111111111111111111111111111111111111111111111111111111");
        assert_eq!(evaluate(root, &entry, events, true).await,None);
    }
    #[tokio::test]
    async fn incomplete_foreign_nonfinal_or_tampered_proofs_stay_unknown() {
        let (root, entry, events) = fixture("2");
        for name in [
            "id",
            "dst",
            "type",
            "body",
            "transaction",
            "pending",
            "missing",
            "signer",
            "key",
            "value",
            "hash",
            "event",
            "duplicate",
            "silent",
        ] {
            let mut r = root.clone();
            let mut e = entry.clone();
            let mut signals = events.clone();
            match name {
                "id" => r["id"] = json!("f".repeat(64)),
                "dst" => r["dst"] = json!("0:".to_string() + &"f".repeat(64)),
                "type" => r["msg_type"] = json!(0),
                "body" => r["body"] = json!("broken"),
                "transaction" => r["dst_transaction"]["in_msg"] = json!("f".repeat(64)),
                "pending" => r["dst_transaction"]["status_name"] = json!("Preliminary"),
                "missing" => r = Value::Null,
                "signer" => e.signer = "f".repeat(64),
                "key" => e.key = 10,
                "value" => e.new_value = "3".into(),
                "hash" => e.body_hash = "f".repeat(64),
                "event" => signals[0]["src"] = json!("0:".to_string() + &"f".repeat(64)),
                "duplicate" => {
                    signals.push(signals[0].clone());
                    r["dst_transaction"]["out_msgs"] = json!(["d".repeat(64), "d".repeat(64)]);
                }
                "silent" => {
                    signals.clear();
                    r["dst_transaction"]["out_msgs"] = json!([]);
                }
                _ => unreachable!(),
            }
            assert_eq!(evaluate(r, &e, signals, true).await, None, "{name}");
        }
    }
    #[tokio::test]
    async fn invalid_signature_or_changed_signal_actor_key_and_value_stay_unknown() {
        let (root, entry, _) = fixture("2");
        for n in 0..3 {
            let mut wrong = entry.clone();
            match n {
                0 => wrong.signer = "f".repeat(64),
                1 => wrong.key = 10,
                _ => wrong.new_value = "3".into(),
            };
            assert_eq!(
                evaluate(root.clone(), &entry, vec![signal(&wrong, "1")], true).await,
                None
            );
        }
        let mut cursor = body(&root).unwrap();
        assert!(cursor.get_next_bit().unwrap());
        let mut signature = cursor.get_next_bytes(64).unwrap();
        signature[0] ^= 1;
        let mut prefix = BuilderData::new();
        prefix.append_bit_one().unwrap();
        prefix.append_raw(&signature, 512).unwrap();
        prefix.append_builder(&cursor.as_builder()).unwrap();
        let cell = prefix.into_cell().unwrap();
        let mut changed = root;
        changed["body"] = json!(blockchain::b64_encode(
            &tvm_types::write_boc(&cell).unwrap()
        ));
        let mut request = entry.clone();
        request.body_hash = hex::encode(cell.repr_hash().as_slice());
        assert_eq!(
            evaluate(changed, &request, vec![signal(&entry, "1")], true).await,
            None
        );
    }
    #[tokio::test]
    async fn rejection_is_final_execution_of_our_verified_body_only() {
        let (mut root, entry, events) = fixture("2");
        root["dst_transaction"]["aborted"] = json!(true);
        assert_eq!(
            evaluate(root.clone(), &entry, events.clone(), true).await,
            Some(ConfigOutcome::Rejected)
        );
        root["body"] = json!("broken");
        assert_eq!(evaluate(root, &entry, events, true).await, None);
    }
    #[tokio::test]
    async fn changed_previous_value_has_a_separate_applied_result_not_a_silent_match() {
        let (root, entry, _) = fixture("2");
        let events = vec![signal(&entry, "3")];
        assert_eq!(
            evaluate(root.clone(), &entry, events.clone(), true).await,
            Some(ConfigOutcome::ConfigAppliedAfterChange {
                key: 2010,
                old_value: "3".into(),
                new_value: "2".into()
            })
        );
        assert_eq!(
            evaluate(root, &entry, events, false).await,
            Some(ConfigOutcome::ConfigApplied {
                key: 2010,
                old_value: "3".into(),
                new_value: "2".into()
            })
        );
    }
    #[tokio::test]
    async fn legacy_recovery_requires_full_message_boc_and_does_not_invent_identity() {
        let (root, entry, events) = fixture("2");
        for what in ["missing", "other"] {
            let mut changed = root.clone();
            changed["boc"] = if what == "missing" {
                Value::Null
            } else {
                fixture("3").0["boc"].clone()
            };
            assert_eq!(evaluate(changed, &entry, events.clone(), false).await, None);
        }
        let input = LegacyConfigInput {
            version: 1,
            key: 2010,
            value: "2".into(),
            state: "unconfirmed".into(),
            message_id: None,
        };
        assert_eq!(legacy(&input).await, None);
    }
}
