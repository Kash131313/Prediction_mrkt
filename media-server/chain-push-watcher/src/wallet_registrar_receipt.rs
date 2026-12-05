//! Read-only receipt of one archived activation; raw BOCs bind every hop.
//! A successful compute code is not evidence of a deployment (PM5 commits quota).
use super::*;
use tvm_block::{AccountStatus, Serializable, TrComputePhase, Transaction, TransactionDescr};
use tvm_types::Cell;

fn hash(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn id(value: &Value) -> Option<&str> {
    let s = value["id"].as_str()?;
    let s = s
        .strip_prefix("message/")
        .or_else(|| s.strip_prefix("transaction/"))
        .unwrap_or(s);
    hash(s).then_some(s)
}
fn cell(value: &Value) -> Option<Cell> {
    let boc = value["boc"].as_str()?;
    if boc.len() > 131072 {
        return None;
    }
    let c = read_single_root_boc(&STANDARD.decode(boc).ok()?).ok()?;
    (hex::encode(c.repr_hash().as_slice()) == id(value)?).then_some(c)
}
fn transaction(value: &Value, input: &Cell, address: &str) -> Option<Transaction> {
    if value["status_name"].as_str() != Some("Finalized") {
        return None;
    }
    let t = Transaction::construct_from_cell(cell(value)?).ok()?;
    (t.account_id().to_hex_string() == address.strip_prefix("0:")?
        && t.in_msg_cell()?.repr_hash() == input.repr_hash())
    .then_some(t)
}
fn executed(t: &Transaction) -> Option<bool> {
    let TransactionDescr::Ordinary(d) = t.read_description().ok()? else {
        return None;
    };
    Some(
        !d.aborted
            && !d.destroyed
            && matches!(&d.compute_ph, TrComputePhase::Vm(v) if v.success && v.exit_code == 0)
            && d.action
                .as_ref()
                .is_none_or(|a| a.success && a.valid && a.result_code == 0),
    )
}
fn constructor(m: &SignedMessage) -> Option<Vec<Token>> {
    Some(vec![
        Token::new(
            "_predictionMarket",
            TokenValue::Address(m.market.parse().ok()?),
        ),
        Token::new(
            "shellAmount",
            TokenValue::Uint(tvm_abi::Uint {
                number: 0u32.into(),
                size: 64,
            }),
        ),
        Token::new("walletName", TokenValue::String(m.wallet_name.clone())),
    ])
}
// There may be event messages, but exactly one internal action is allowed.
// StateInit equality proves the bundled code, both static keys and name hash.
fn deployment(t: &Transaction, m: &SignedMessage) -> Option<Option<Cell>> {
    let expected =
        blockchain::compute_note_address_with_name(&m.public_key, &m.wallet_name).ok()?;
    let si = read_single_root_boc(&STANDARD.decode(expected.1).ok()?).ok()?;
    let abi = Contract::load(blockchain::PN_ABI_JSON.as_bytes()).ok()?;
    let f = abi.function("constructor").ok()?;
    let mut found = None;
    let mut invalid = false;
    let mut count = 0;
    t.out_msgs
        .iterate_slices(|mut v| {
            count += 1;
            if count > 512 {
                invalid = true;
                return Ok(false);
            }
            let c = v.checked_drain_reference()?;
            let msg = Message::construct_from_cell(c.clone())?;
            if msg.src_ref().map(ToString::to_string).as_deref() != Some(&m.market) {
                invalid = true;
                return Ok(false);
            }
            if msg.is_outbound_external() {
                return Ok(true);
            }
            let valid = (|| {
                let h = msg.int_header()?;
                let value = msg.value()?;
                let amount = value.grams.as_u128();
                let init = msg.state_init()?.serialize().ok()?;
                let input = f.decode_input(msg.body()?, true, false).ok()?;
                Some(
                    msg.dst_ref()?.to_string() == m.address
                        && h.bounce
                        && !h.bounced
                        && h.src_dapp_id
                            .as_ref()
                            .is_none_or(|d| d.to_hex_string() == m.dapp)
                        && h.dest_dapp_id
                            .as_ref()
                            .is_none_or(|d| d.to_hex_string() == m.dapp)
                        && value.other.is_empty()
                        && (1..=1_000_000_000_000).contains(&amount)
                        && init.repr_hash() == si.repr_hash()
                        && input == constructor(m)?
                        && found.is_none(),
                )
            })();
            if valid != Some(true) {
                invalid = true;
                return Ok(false);
            }
            found = Some(c);
            Ok(true)
        })
        .ok()?;
    if count > 0 {
        let TransactionDescr::Ordinary(d) = t.read_description().ok()? else {
            return None;
        };
        let a = d.action?;
        if !a.success || !a.valid || a.result_code != 0 || a.msgs_created as usize != count {
            return None;
        }
    }
    (!invalid).then_some(found)
}
fn credit(t: &Transaction, message: &Message) -> Option<bool> {
    let TransactionDescr::Ordinary(d) = t.read_description().ok()? else {
        return None;
    };
    let c = d.credit_ph?;
    let incoming = message.value()?;
    Some(
        c.credit.other.is_empty()
            && incoming.other.is_empty()
            && c.credit
                .grams
                .as_u128()
                .checked_add(c.due_fees_collected.map(|g| g.as_u128()).unwrap_or(0))
                == Some(incoming.grams.as_u128())
            && d.bounce.is_none(),
    )
}
fn evidence(
    root: &Value,
    outgoing: Option<&Cell>,
    child: Option<&Value>,
    kind: &str,
    m: &SignedMessage,
) -> Option<Value> {
    let source = &root["dst_transaction"];
    let deployed = outgoing.map(|c| hex::encode(c.repr_hash().as_slice()));
    let deployment_boc = outgoing
        .map(|c| tvm_types::write_boc(c).ok().map(|b| STANDARD.encode(b)))
        .transpose_option()?;
    let amount = outgoing
        .map(|c| {
            Message::construct_from_cell(c.clone())
                .ok()?
                .value()
                .map(|v| v.grams.as_u128().to_string())
        })
        .transpose_option()?;
    let v = json!({"version":1,"kind":kind,"messageId":m.message_id,"sourceTransactionId":id(source)?,
        "deploymentMessageId":deployed,"walletTransactionId":child.and_then(id),"initialBalanceNano":amount,
        "evidence":{"sourceTransactionBoc":source["boc"],"deploymentMessageBoc":deployment_boc,"walletTransactionBoc":child.map(|v|v["boc"].clone())}});
    (v.to_string().len() <= 262144).then_some(v)
}
trait TransposeOption<T> {
    fn transpose_option(self) -> Option<Option<T>>;
}
impl<T> TransposeOption<T> for Option<Option<T>> {
    fn transpose_option(self) -> Option<Option<T>> {
        match self {
            None => Some(None),
            Some(v) => v.map(Some),
        }
    }
}
pub(super) async fn receipt_with<F, Fut>(
    c: &PublicConfig,
    m: &SignedMessage,
    mut fetch: F,
) -> Result<Option<Value>, String>
where
    F: FnMut(Vec<String>) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<Value>, String>>,
{
    verify_message_at(c, m, None)?;
    let roots = fetch(vec![m.message_id.clone()]).await?;
    if roots.len() != 1 {
        return Ok(None);
    }
    let r = &roots[0];
    let Some(root) = cell(r) else {
        return Ok(None);
    };
    let saved = read_single_root_boc(
        &STANDARD
            .decode(&m.body)
            .map_err(|_| "INVALID_PREPARED_MESSAGE")?,
    )
    .map_err(|_| "INVALID_PREPARED_MESSAGE")?;
    if root.repr_hash() != saved.repr_hash() {
        return Ok(None);
    }
    let Some(source) = transaction(&r["dst_transaction"], &root, &m.market) else {
        return Ok(None);
    };
    let Some(success) = executed(&source) else {
        return Ok(None);
    };
    let Some(output) = deployment(&source, m) else {
        return Ok(None);
    };
    let Some(output) = output else {
        return Ok(evidence(
            r,
            None,
            None,
            if success { "not_deployed" } else { "rejected" },
            m,
        ));
    };
    if !success {
        return Ok(None);
    }
    let child_id = hex::encode(output.repr_hash().as_slice());
    let children = fetch(vec![child_id]).await?;
    if children.len() != 1 {
        return Ok(None);
    }
    let child = &children[0];
    let Some(delivered) = cell(child) else {
        return Ok(None);
    };
    if delivered.repr_hash() != output.repr_hash() {
        return Ok(None);
    }
    let Some(wallet) = transaction(&child["dst_transaction"], &output, &m.address) else {
        return Ok(None);
    };
    let message = Message::construct_from_cell(output.clone()).map_err(|_| "INVALID_RECEIPT")?;
    // Merely crediting the deposit is insufficient: constructor must execute.
    if executed(&wallet) != Some(true)
        || credit(&wallet, &message) != Some(true)
        || !matches!(
            wallet.orig_status,
            AccountStatus::AccStateUninit | AccountStatus::AccStateNonexist
        )
        || wallet.end_status != AccountStatus::AccStateActive
    {
        return Ok(None);
    }
    Ok(evidence(
        r,
        Some(&output),
        Some(&child["dst_transaction"]),
        "created",
        m,
    ))
}
fn query(ids: &[String]) -> Result<String, String> {
    if ids.len() != 1 || !hash(&ids[0]) {
        return Err("INVALID_RECEIPT".into());
    }
    Ok(format!(
        r#"{{ blockchain {{ m0:message(hash:"{}") {{ id boc dst_transaction {{ id boc status_name }} }} }} }}"#,
        ids[0]
    ))
}
async fn messages(ids: Vec<String>) -> Result<Vec<Value>, String> {
    let q = query(&ids)?;
    for endpoint in [blockchain::MAINNET_URL, blockchain::MAINNET_FALLBACK_URL] {
        if let Ok(v) = blockchain::graphql_query(endpoint, &q).await {
            if v.get("errors")
                .is_some_and(|e| e.as_array().is_none_or(|a| !a.is_empty()))
            {
                continue;
            }
            if let Some(m) = v.pointer("/data/blockchain/m0") {
                return Ok(vec![m.clone()]);
            }
        }
    }
    Err("CHAIN_UNAVAILABLE".into())
}
pub(super) async fn check(c: &PublicConfig, m: &SignedMessage) -> Result<Value, String> {
    tokio::time::timeout(
        std::time::Duration::from_secs(30),
        receipt_with(c, m, messages),
    )
    .await
    .map_err(|_| "CHAIN_UNAVAILABLE")?
    .map(|r| r.unwrap_or(Value::Null))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tvm_block::{
        CurrencyCollection, InternalMessageHeader, StateInit, TrActionPhase, TrComputePhaseVm,
        TrCreditPhase, TransactionDescrOrdinary,
    };
    use tvm_types::{write_boc, SliceData};
    fn packed(c: &Cell) -> Value {
        json!({"id":hex::encode(c.repr_hash().as_slice()),"boc":STANDARD.encode(write_boc(c).unwrap())})
    }
    fn tx(
        input: &Message,
        address: &str,
        outputs: &[Message],
        credit: Option<CurrencyCollection>,
        success: bool,
    ) -> Value {
        let mut t = Transaction::with_address_and_status(
            SliceData::from_string(&address[2..]).unwrap(),
            if credit.is_some() {
                AccountStatus::AccStateUninit
            } else {
                AccountStatus::AccStateActive
            },
        );
        t.write_in_msg(Some(input)).unwrap();
        let mut vm = TrComputePhaseVm::default();
        vm.success = success;
        let d = TransactionDescrOrdinary {
            aborted: !success,
            compute_ph: TrComputePhase::Vm(vm),
            credit_ph: credit.map(|c| TrCreditPhase::with_params(None, c)),
            action: (!outputs.is_empty()).then(|| TrActionPhase {
                success: true,
                valid: true,
                msgs_created: outputs.len() as i16,
                ..Default::default()
            }),
            ..Default::default()
        };
        t.write_description(&TransactionDescr::Ordinary(d)).unwrap();
        for m in outputs {
            t.add_out_message(m).unwrap();
        }
        let mut v = packed(&t.serialize().unwrap());
        v["status_name"] = json!("Finalized");
        v
    }
    fn fixture() -> (PublicConfig, SignedMessage, Vec<Value>, Message, Message) {
        let c = crate::tests::public();
        let m = crate::tests::prepared(&c, "activateNamedWallet");
        let root = Message::construct_from_cell(
            read_single_root_boc(&STANDARD.decode(&m.body).unwrap()).unwrap(),
        )
        .unwrap();
        let mut h = InternalMessageHeader::with_addresses(
            m.market.parse().unwrap(),
            m.address.parse().unwrap(),
            CurrencyCollection::with_grams(10_000_000),
        );
        h.bounce = true;
        let mut deploy = Message::with_int_header(h);
        let (_, init) =
            blockchain::compute_note_address_with_name(&m.public_key, &m.wallet_name).unwrap();
        deploy.set_state_init(
            StateInit::construct_from_cell(
                read_single_root_boc(&STANDARD.decode(init).unwrap()).unwrap(),
            )
            .unwrap(),
        );
        let abi = Contract::load(blockchain::PN_ABI_JSON.as_bytes()).unwrap();
        let body = abi
            .function("constructor")
            .unwrap()
            .encode_input(
                &Default::default(),
                &constructor(&m).unwrap(),
                true,
                None,
                None,
            )
            .unwrap();
        deploy.set_body(SliceData::load_cell(body.into_cell().unwrap()).unwrap());
        let mut values = vec![
            packed(&root.serialize().unwrap()),
            packed(&deploy.serialize().unwrap()),
        ];
        values[0]["dst_transaction"] = tx(&root, &m.market, &[deploy.clone()], None, true);
        values[1]["dst_transaction"] = tx(&deploy, &m.address, &[], deploy.value().cloned(), true);
        (c, m, values, root, deploy)
    }
    async fn read(c: &PublicConfig, m: &SignedMessage, values: &[Value]) -> Option<Value> {
        receipt_with(c, m, |ids| {
            std::future::ready(Ok(ids
                .iter()
                .map(|s| {
                    values
                        .iter()
                        .find(|v| id(v) == Some(s))
                        .cloned()
                        .unwrap_or(Value::Null)
                })
                .collect()))
        })
        .await
        .unwrap()
    }
    #[tokio::test]
    async fn registrar_receipt_proves_both_raw_transactions_and_retains_evidence() {
        let (c, m, values, _, _) = fixture();
        let proof = read(&c, &m, &values).await.unwrap();
        assert_eq!(proof["kind"], "created");
        assert_eq!(proof["messageId"], m.message_id);
        assert_eq!(
            proof["sourceTransactionId"],
            values[0]["dst_transaction"]["id"]
        );
        assert_eq!(proof["deploymentMessageId"], values[1]["id"]);
        assert_eq!(
            proof["walletTransactionId"],
            values[1]["dst_transaction"]["id"]
        );
        assert_eq!(proof["initialBalanceNano"], "10000000");
        assert_eq!(
            proof["evidence"]["walletTransactionBoc"],
            values[1]["dst_transaction"]["boc"]
        );
    }
    #[tokio::test]
    async fn registrar_receipt_rejects_substituted_bocs_ids_or_unfinalized_hops() {
        let (c, m, values, _, _) = fixture();
        for hop in 0..2 {
            for change in 0..7 {
                let mut v = values.clone();
                match change {
                    0 => v[hop]["boc"] = json!("bad"),
                    1 => v[hop]["id"] = json!("f".repeat(64)),
                    2 => v[hop]["dst_transaction"]["boc"] = json!("bad"),
                    3 => v[hop]["dst_transaction"]["id"] = json!("f".repeat(64)),
                    4 => v[hop]["dst_transaction"]["status_name"] = json!("Proposed"),
                    5 => v[hop]["dst_transaction"] = values[1 - hop]["dst_transaction"].clone(),
                    _ => v[hop] = Value::Null,
                }
                assert!(read(&c, &m, &v).await.is_none(), "hop {hop} case {change}");
            }
        }
    }
    #[tokio::test]
    async fn registrar_receipt_compute_success_without_deployment_is_never_created() {
        let (c, m, mut v, root, _) = fixture();
        for success in [true, false] {
            v[0]["dst_transaction"] = tx(&root, &m.market, &[], None, success);
            let proof = read(&c, &m, &v).await.unwrap();
            assert_eq!(
                proof["kind"],
                if success { "not_deployed" } else { "rejected" }
            );
            assert!(proof["deploymentMessageId"].is_null());
            assert!(proof["walletTransactionId"].is_null());
        }
    }
    #[tokio::test]
    async fn registrar_receipt_requires_constructor_execution_and_credit() {
        let (c, m, values, _, deploy) = fixture();
        for change in 0..7 {
            let mut v = values.clone();
            let mut raw =
                Transaction::construct_from_cell(cell(&v[1]["dst_transaction"]).unwrap()).unwrap();
            let TransactionDescr::Ordinary(mut d) = raw.read_description().unwrap() else {
                panic!();
            };
            match change {
                0 => d.compute_ph = TrComputePhase::skipped(tvm_block::ComputeSkipReason::NoGas),
                1 => d.credit_ph = None,
                2 => {
                    d.credit_ph = Some(TrCreditPhase::with_params(
                        None,
                        CurrencyCollection::with_grams(1),
                    ))
                }
                3 => raw.end_status = AccountStatus::AccStateFrozen,
                4 => raw.orig_status = AccountStatus::AccStateActive,
                5 => d.aborted = true,
                _ => {
                    let mut a = TrActionPhase::default();
                    a.success = false;
                    d.action = Some(a);
                }
            }
            raw.write_description(&TransactionDescr::Ordinary(d))
                .unwrap();
            v[1]["dst_transaction"] = packed(&raw.serialize().unwrap());
            v[1]["dst_transaction"]["status_name"] = json!("Finalized");
            assert!(read(&c, &m, &v).await.is_none(), "case {change}");
        }
        let mut v = values;
        v[1]["dst_transaction"] = tx(&deploy, &m.address, &[], deploy.value().cloned(), false);
        assert!(read(&c, &m, &v).await.is_none());
    }
    #[tokio::test]
    async fn registrar_receipt_rejects_wrong_or_duplicate_internal_deployment() {
        let (c, m, values, root, deploy) = fixture();
        for change in 0..11 {
            let mut output = deploy.clone();
            match change {
                0 => output.int_header_mut().unwrap().value = CurrencyCollection::with_grams(0),
                1 => {
                    output.int_header_mut().unwrap().value =
                        CurrencyCollection::with_grams(100_000_001)
                }
                2 => output
                    .int_header_mut()
                    .unwrap()
                    .value
                    .set_other(2, 1)
                    .unwrap(),
                3 => output.int_header_mut().unwrap().bounce = false,
                4 => output.int_header_mut().unwrap().bounced = true,
                5 => output.set_state_init(StateInit::default()),
                6 => output.set_body(SliceData::default()),
                7 => {
                    output.int_header_mut().unwrap().dst =
                        format!("0:{}", "f".repeat(64)).parse().unwrap()
                }
                8 => {
                    output.int_header_mut().unwrap().src = tvm_block::MsgAddressIntOrNone::Some(
                        format!("0:{}", "f".repeat(64)).parse().unwrap(),
                    )
                }
                9 => {
                    output.int_header_mut().unwrap().src_dapp_id =
                        Some("f".repeat(64).parse().unwrap())
                }
                _ => {
                    output.int_header_mut().unwrap().dest_dapp_id =
                        Some("f".repeat(64).parse().unwrap())
                }
            }
            let mut v = values.clone();
            v[0]["dst_transaction"] = tx(&root, &m.market, &[output], None, true);
            assert!(read(&c, &m, &v).await.is_none(), "case {change}");
        }
        let mut v = values;
        v[0]["dst_transaction"] = tx(&root, &m.market, &[deploy.clone(), deploy], None, true);
        assert!(read(&c, &m, &v).await.is_none());
    }
    #[test]
    fn registrar_receipt_verifies_archived_signature_without_allowing_expired_send() {
        let (c, m, _, _, _) = fixture();
        verify_message_at(&c, &m, None).unwrap();
        assert!(verify_message_at(&c, &m, Some(m.expires_at as u64 + 1)).is_err());
        let mut changed = serde_json::to_value(&m).unwrap();
        changed["expiresAt"] = json!(1);
        assert!(verify_message_at(&c, &serde_json::from_value(changed).unwrap(), None).is_err());
        assert!(query(&["quote\"".into()]).is_err());
        assert!(query(&[]).is_err());
        assert!(query(&["a".repeat(64), "b".repeat(64)]).is_err());
    }
    #[tokio::test]
    async fn registrar_receipt_unavailable_indexer_is_pending_without_submission() {
        let (c, m, _, _, _) = fixture();
        assert!(read(&c, &m, &[]).await.is_none());
        assert!(receipt_with(&c, &m, |_| async { Err("offline".into()) })
            .await
            .is_err());
    }
}
