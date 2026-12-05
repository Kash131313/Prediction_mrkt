use super::*;
use serde_json::json;
use tvm_block::{
    AccountStatus, CurrencyCollection, ExtOutMessageHeader, InternalMessageHeader, MsgAddressExt,
    TrComputePhaseVm, TrCreditPhase, TransactionDescrOrdinary,
};
use tvm_types::{BuilderData, IBitstring};
const A: &str = "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B: &str = "0:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
fn uint(name: &str, value: u128, bits: usize) -> Token {
    Token::new(name, TokenValue::Uint(AbiUint::new(value, bits)))
}
fn addr(name: &str, address: &str) -> Token {
    Token::new(name, TokenValue::Address(address.parse().unwrap()))
}
fn boolean(name: &str, b: bool) -> Token {
    Token::new(name, TokenValue::Bool(b))
}
fn signal(name: &str, tokens: Vec<Token>) -> Message {
    let abi = Contract::load(PM_ABI_JSON.as_bytes()).unwrap();
    let event = abi.event(name).unwrap();
    let mut prefix = BuilderData::new();
    prefix.append_u32(event.get_id()).unwrap();
    let body = TokenValue::pack_values_into_chain(&tokens, vec![prefix.into()], &event.abi_version)
        .unwrap()
        .into_cell()
        .unwrap();
    let mut message = Message::with_ext_out_header(ExtOutMessageHeader::with_addresses(
        PM_ADDRESS.parse().unwrap(),
        MsgAddressExt::AddrNone,
    ));
    message.set_body(SliceData::load_cell(body).unwrap());
    message
}
fn incoming(name: &str, tokens: Vec<Token>, amount: u128) -> Message {
    let abi = Contract::load(PM_ABI_JSON.as_bytes()).unwrap();
    let body = abi
        .function(name)
        .unwrap()
        .encode_input(&Default::default(), &tokens, true, None, None)
        .unwrap()
        .into_cell()
        .unwrap();
    let mut value = CurrencyCollection::with_grams(1);
    value.set_other(2, amount).unwrap();
    let mut message = Message::with_int_header(InternalMessageHeader::with_addresses(
        A.parse().unwrap(),
        PM_ADDRESS.parse().unwrap(),
        value,
    ));
    message.set_body(SliceData::load_cell(body).unwrap());
    message
}
fn refund(amount: u128) -> Message {
    let mut value = CurrencyCollection::with_grams(1);
    value.set_other(2, amount).unwrap();
    Message::with_int_header(InternalMessageHeader::with_addresses(
        PM_ADDRESS.parse().unwrap(),
        A.parse().unwrap(),
        value,
    ))
}
fn transaction(call: Option<&Message>, outputs: &[Message], aborted: bool) -> Value {
    let mut tx = Transaction::with_address_and_status(
        SliceData::from_string(&blockchain::extract_account_id(PM_ADDRESS)).unwrap(),
        AccountStatus::AccStateActive,
    );
    tx.write_in_msg(call).unwrap();
    let mut vm = TrComputePhaseVm::default();
    vm.success = true;
    tx.write_description(&TransactionDescr::Ordinary(TransactionDescrOrdinary {
        aborted,
        action: Some(tvm_block::TrActionPhase {
            valid: true,
            success: true,
            ..Default::default()
        }),
        compute_ph: TrComputePhase::Vm(vm),
        credit_ph: call
            .and_then(|c| c.value())
            .cloned()
            .map(|credit| TrCreditPhase::with_params(None, credit)),
        ..Default::default()
    }))
    .unwrap();
    for out in outputs {
        tx.add_out_message(out).unwrap();
    }
    let cell = tx.serialize().unwrap();
    json!({"id":hex::encode(cell.repr_hash().as_slice()),"boc":blockchain::b64_encode(&tvm_types::write_boc(&cell).unwrap()),"status_name":"Finalized","account_addr":format!("{}::{}",blockchain::DAPP_ID,blockchain::extract_account_id(PM_ADDRESS))})
}
#[test]
fn dispute_announcement_resolution_and_cancellation_keep_all_ordered_facts_in_one_transaction() {
    let outputs = [
        signal(
            "DisputeOpened",
            vec![uint("eventId", 7, 64), addr("openedBy", A)],
        ),
        signal(
            "ResultAnnounced",
            vec![
                uint("eventId", 7, 64),
                uint("winner", 1, 8),
                uint("coolingEnd", 123, 32),
            ],
        ),
        signal(
            "EventResolved",
            vec![
                uint("eventId", 7, 64),
                uint("winner", 1, 8),
                boolean("payWinners", true),
            ],
        ),
        signal(
            "EventCancelled",
            vec![uint("eventId", 7, 64), uint("refundMode", 2, 8)],
        ),
    ];
    let facts = decode(&transaction(None, &outputs, false)).unwrap();
    assert_eq!(
        facts.iter().map(|f| f.kind.as_str()).collect::<Vec<_>>(),
        vec![
            "DisputeOpened",
            "ResultAnnounced",
            "EventResolved",
            "EventCancelled"
        ]
    );
    assert!(facts.iter().all(|f| f.event_id == 7));
    assert_eq!(
        facts
            .iter()
            .map(|f| &f.message_id)
            .collect::<std::collections::HashSet<_>>()
            .len(),
        4
    );
}
#[test]
fn consecutive_sales_preserve_the_historical_seller_and_buyer_not_todays_owner() {
    let first = signal(
        "ListingBought",
        vec![
            uint("betId", 19, 64),
            uint("eventId", 7, 64),
            addr("seller", A),
            addr("buyer", B),
            uint("price", 9_007_199_254_740_993, 128),
        ],
    );
    let second = signal(
        "ListingBought",
        vec![
            uint("betId", 19, 64),
            uint("eventId", 7, 64),
            addr("seller", B),
            addr("buyer", A),
            uint("price", 1, 128),
        ],
    );
    let facts = decode(&transaction(None, &[first, second], false)).unwrap();
    assert_eq!(
        address(&facts[0].data, "seller").unwrap(),
        blockchain::to_sdk3_address(A)
    );
    assert_eq!(
        address(&facts[1].data, "seller").unwrap(),
        blockchain::to_sdk3_address(B)
    );
    assert_eq!(facts[0].data["price"].as_str().unwrap(), "9007199254740993");
}
#[test]
fn unfinalized_wrong_hash_wrong_dapp_and_broken_boc_cannot_prove_a_market_fact() {
    let out = signal(
        "EventCancelled",
        vec![uint("eventId", 7, 64), uint("refundMode", 2, 8)],
    );
    let node = transaction(None, &[out.clone()], false);
    for kind in 0..4 {
        let mut bad = node.clone();
        match kind {
            0 => bad["status_name"] = json!("Preliminary"),
            1 => bad["id"] = json!("c".repeat(64)),
            2 => {
                bad["account_addr"] = json!(format!("{}::{}", "d".repeat(64), blockchain::DAPP_ID))
            }
            _ => bad["boc"] = json!("broken"),
        };
        assert!(decode(&bad).is_err());
    }
    assert!(decode(&transaction(None, &[out], true)).unwrap().is_empty());
}
#[test]
fn a_known_event_with_a_truncated_body_fails_instead_of_silently_skipping() {
    let abi = Contract::load(PM_ABI_JSON.as_bytes()).unwrap();
    let mut prefix = BuilderData::new();
    prefix
        .append_u32(abi.event("ListingBought").unwrap().get_id())
        .unwrap();
    let mut out = Message::with_ext_out_header(ExtOutMessageHeader::with_addresses(
        PM_ADDRESS.parse().unwrap(),
        MsgAddressExt::AddrNone,
    ));
    out.set_body(SliceData::load_cell(prefix.into_cell().unwrap()).unwrap());
    assert!(decode(&transaction(None, &[out], false)).is_err());
}
#[test]
fn internal_message_body_is_not_an_external_business_event() {
    let event = signal(
        "EventCancelled",
        vec![uint("eventId", 7, 64), uint("refundMode", 2, 8)],
    );
    let mut internal = refund(10);
    internal.set_body(event.body().unwrap());
    assert!(decode(&transaction(None, &[internal], false))
        .unwrap()
        .is_empty());
}
#[test]
fn publication_request_requires_a_retained_nonzero_deposit_and_rejects_refund_rejection_or_terminal_sync(
) {
    let call = incoming("requestPublication", vec![uint("eventId", 7, 64)], 100);
    let facts = decode(&transaction(Some(&call), &[refund(40)], false)).unwrap();
    assert_eq!(facts.len(), 1);
    assert_eq!(facts[0].kind, "PublicationRequested");
    assert_eq!(
        address(&facts[0].data, "actor").unwrap(),
        blockchain::to_sdk3_address(A)
    );
    assert!(decode(&transaction(Some(&call), &[refund(100)], false))
        .unwrap()
        .is_empty());
    let rejected = signal(
        "OperationRejected",
        vec![addr("user", A), uint("reason", 187, 16)],
    );
    assert!(decode(&transaction(Some(&call), &[rejected], false))
        .unwrap()
        .is_empty());
    let cancelled = signal(
        "EventCancelled",
        vec![uint("eventId", 7, 64), uint("refundMode", 2, 8)],
    );
    let facts = decode(&transaction(Some(&call), &[cancelled], false)).unwrap();
    assert_eq!(facts.len(), 1);
    assert_eq!(facts[0].kind, "EventCancelled");
    let zero = incoming("requestPublication", vec![uint("eventId", 7, 64)], 0);
    assert!(decode(&transaction(Some(&zero), &[], false))
        .unwrap()
        .is_empty());
}
#[test]
fn publication_completion_is_not_mislabeled_as_another_request() {
    let call = incoming("requestPublication", vec![uint("eventId", 7, 64)], 100);
    let published = signal("PrivateBetPublished", vec![uint("id", 7, 64)]);
    let facts = decode(&transaction(Some(&call), &[published], false)).unwrap();
    assert_eq!(facts.len(), 1);
    assert_eq!(facts[0].kind, "PrivateBetPublished");
}
fn creation_call() -> Message {
    let abi = Contract::load(PM_ABI_JSON.as_bytes()).unwrap();
    let function = abi.function("createEvent").unwrap();
    let tokens = function
        .inputs
        .iter()
        .map(|p| {
            Token::new(
                &p.name,
                match &p.kind {
                    tvm_abi::ParamType::Uint(bits) => TokenValue::Uint(AbiUint::new(1, *bits)),
                    tvm_abi::ParamType::String => TokenValue::String("Synthetic".into()),
                    tvm_abi::ParamType::Bool => TokenValue::Bool(p.name == "isPrivate"),
                    tvm_abi::ParamType::Address => TokenValue::Address(B.parse().unwrap()),
                    other => panic!("unexpected type: {:?}", other),
                },
            )
        })
        .collect::<Vec<_>>();
    incoming("createEvent", tokens, 100)
}
#[test]
fn private_invitation_gets_its_opponent_from_the_same_verified_creation_call() {
    let out = signal(
        "EventCreated",
        vec![
            uint("id", 7, 64),
            addr("creator", A),
            boolean("isPrivate", true),
            uint("deadline", 123, 32),
        ],
    );
    assert!(decode(&transaction(None, &[out.clone()], false)).is_err());
    let call = creation_call();
    let facts = decode(&transaction(Some(&call), &[out], false)).unwrap();
    assert_eq!(
        address(&facts[0].data, "opponent").unwrap(),
        blockchain::to_sdk3_address(B)
    );
}

pub(super) fn flow_fixture() -> Vec<Value> {
    vec![
        transaction(
            None,
            &[signal(
                "ListingBought",
                vec![
                    uint("betId", 19, 64),
                    uint("eventId", 7, 64),
                    addr("seller", A),
                    addr("buyer", B),
                    uint("price", 100, 128),
                ],
            )],
            false,
        ),
        transaction(
            None,
            &[signal(
                "DisputeOpened",
                vec![uint("eventId", 7, 64), addr("openedBy", B)],
            )],
            false,
        ),
        transaction(
            None,
            &[signal(
                "EventResolved",
                vec![
                    uint("eventId", 7, 64),
                    uint("winner", 1, 8),
                    boolean("payWinners", true),
                ],
            )],
            false,
        ),
    ]
}

#[test]
fn incomplete_or_skipped_action_phase_cannot_turn_a_failed_refund_into_publication_acceptance() {
    let call = incoming("requestPublication", vec![uint("eventId", 7, 64)], 100);
    let node = transaction(Some(&call), &[], false);
    for skipped in [false, true] {
        let cell =
            read_single_root_boc(&blockchain::b64_decode(node["boc"].as_str().unwrap()).unwrap())
                .unwrap();
        let mut tx = Transaction::construct_from_cell(cell).unwrap();
        let TransactionDescr::Ordinary(mut description) = tx.read_description().unwrap() else {
            unreachable!()
        };
        let action = description.action.as_mut().unwrap();
        if skipped {
            action.skipped_actions = 1;
        } else {
            action.success = false;
            action.no_funds = true;
        }
        tx.write_description(&TransactionDescr::Ordinary(description))
            .unwrap();
        let cell = tx.serialize().unwrap();
        let mut bad = node.clone();
        bad["id"] = json!(hex::encode(cell.repr_hash().as_slice()));
        bad["boc"] = json!(blockchain::b64_encode(
            &tvm_types::write_boc(&cell).unwrap()
        ));
        assert!(decode(&bad).unwrap().is_empty());
    }
}

