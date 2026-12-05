//! Reuse immutable PM5 definitions, never getter inputs, account data or results.
use std::{ops::Deref, sync::OnceLock};
use tvm_abi::Contract;

struct EmbeddedAbi {
    json: &'static str,
    parsed: OnceLock<Result<Contract, String>>,
    #[cfg(test)]
    parses: std::sync::atomic::AtomicUsize,
}

impl EmbeddedAbi {
    const fn new(json: &'static str) -> Self {
        Self {
            json,
            parsed: OnceLock::new(),
            #[cfg(test)]
            parses: std::sync::atomic::AtomicUsize::new(0),
        }
    }

    fn load(&self, json: &str) -> Result<AbiDefinition<'_>, String> {
        // The normal embedded call avoids scanning the JSON. Equal owned copies
        // are safe too; other ABIs are parsed separately and never enter this slot.
        if !std::ptr::eq(json.as_bytes(), self.json.as_bytes()) && json != self.json {
            return Contract::load(json.as_bytes())
                .map(|contract| AbiDefinition::Owned(Box::new(contract)))
                .map_err(|error| error.to_string());
        }
        self.parsed
            .get_or_init(|| {
                #[cfg(test)]
                self.parses
                    .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                Contract::load(self.json.as_bytes()).map_err(|error| error.to_string())
            })
            .as_ref()
            .map(AbiDefinition::Borrowed)
            .map_err(Clone::clone)
    }
}

pub(super) enum AbiDefinition<'a> {
    Borrowed(&'a Contract),
    Owned(Box<Contract>),
}

impl Deref for AbiDefinition<'_> {
    type Target = Contract;
    fn deref(&self) -> &Contract {
        match self {
            Self::Borrowed(contract) => contract,
            Self::Owned(contract) => contract,
        }
    }
}

// Exactly two immutable definitions for this binary. Input/output remain
// separate even when their JSON happens to match in the current release.
static INPUT: EmbeddedAbi = EmbeddedAbi::new(super::PM_ABI_JSON);
static OUTPUT: EmbeddedAbi = EmbeddedAbi::new(super::PM_ABI_DECODE_JSON);

pub(super) fn input(json: &str) -> Result<AbiDefinition<'static>, String> {
    INPUT
        .load(json)
        .map_err(|error| format!("ABI load: {error}"))
}

pub(super) fn output(json: &str) -> Result<AbiDefinition<'static>, String> {
    OUTPUT
        .load(json)
        .map_err(|error| format!("ABI decode load: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::market::{make_addr_token, PM_ABI_DECODE_JSON, PM_ABI_JSON};
    use std::sync::{atomic::Ordering, Barrier};
    use tvm_abi::{Token, TokenValue, Uint};
    use tvm_types::SliceData;

    const SMALL: &str = r#"{"version":"2.4","header":[],"functions":[{"name":"read","inputs":[],"outputs":[{"name":"value","type":"uint128"}]}]}"#;
    const OTHER: &str = r#"{"version":"2.1","header":[],"functions":[{"name":"other","inputs":[],"outputs":[{"name":"value","type":"uint64"}]}]}"#;
    fn uint(name: &str, value: u128, bits: usize) -> Token {
        Token::new(name, TokenValue::Uint(Uint::new(value, bits)))
    }

    #[test]
    fn registrar_and_ban_policy_outputs_decode_with_the_embedded_definitions() {
        let input=Contract::load(PM_ABI_JSON.as_bytes()).unwrap();
        let output=Contract::load(PM_ABI_DECODE_JSON.as_bytes()).unwrap();
        for name in ["configureWalletRegistrar","getWalletRegistrar","activateNamedWallet","retryNamedWalletActivation","getMarketBanPolicyVersion"] {
            assert_eq!(input.function(name).unwrap().get_output_id(),output.function(name).unwrap().get_output_id());
        }
        for (name, values) in [
            ("getMarketBanPolicyVersion",vec![uint("policyVersion",1,8)]),
            ("getWalletRegistrar",vec![uint("registrarPubkey",u128::MAX,256),uint("walletCodeHash",123,256),uint("dailyLimit",0,32),uint("initialBalance",50_000_000,128),uint("quotaDay",20743,32),uint("usedToday",u32::MAX as u128+1,64)]),
        ] {
            let source=input.function(name).unwrap();let target=output.function(name).unwrap();
            let body=source.encode_internal_output(source.get_output_id(),&values).unwrap().into_cell().unwrap();
            assert_eq!(target.decode_output(SliceData::load_cell(body).unwrap(),true,true).unwrap(),values);
        }
    }
    #[test]
    fn ten_thousand_history_calls_parse_each_definition_once_and_keep_fresh_values() {
        let input = EmbeddedAbi::new(PM_ABI_JSON);
        let output = EmbeddedAbi::new(PM_ABI_DECODE_JSON);
        let uncached_input = Contract::load(PM_ABI_JSON.as_bytes()).unwrap();
        let uncached_output = Contract::load(PM_ABI_DECODE_JSON.as_bytes()).unwrap();
        // Default ABI headers contain the current time; fix only this fixture's
        // headers so consecutive encodings can be compared byte for byte.
        let header = std::collections::HashMap::from([
            ("time".into(), TokenValue::Time(1_791_417_600_000)),
            ("expire".into(), TokenValue::Expire(1_791_417_660)),
        ]);
        for index in 0..10_000 {
            // Both calls made by the personal index: ID lookup and position read.
            for (name, args) in [
                (
                    "getUserBetIdAt",
                    vec![
                        make_addr_token("user", &format!("0:{:064x}", index % 2 + 1)).unwrap(),
                        uint("index", index, 32),
                    ],
                ),
                ("getPosition", vec![uint("betId", index + 1, 64)]),
            ] {
                let abi = input.load(PM_ABI_JSON).unwrap();
                let encoded = abi
                    .function(name)
                    .unwrap()
                    .encode_input(&header, &args, false, None, None)
                    .unwrap()
                    .into_cell()
                    .unwrap();
                let expected = uncached_input
                    .function(name)
                    .unwrap()
                    .encode_input(&header, &args, false, None, None)
                    .unwrap()
                    .into_cell()
                    .unwrap();
                assert_eq!(encoded.repr_hash(), expected.repr_hash());
            }
            let values = vec![
                uint("eventId", index % 45 + 1, 64),
                make_addr_token("owner", &format!("0:{:064x}", index % 2 + 1)).unwrap(),
                uint("outcome", index % 2 + 1, 8),
                uint("poolKind", 1, 8),
                Token::new("claimed", TokenValue::Bool(index % 2 == 0)),
                Token::new("listed", TokenValue::Bool(index % 3 == 0)),
                uint(
                    "amount",
                    if index % 2 == 0 {
                        u128::MAX
                    } else {
                        9_007_199_254_740_993
                    },
                    128,
                ),
                uint("askPrice", index + 1, 128),
            ];
            let abi = output.load(PM_ABI_DECODE_JSON).unwrap();
            let function = abi.function("getPosition").unwrap();
            let body = uncached_output
                .function("getPosition")
                .unwrap()
                .encode_internal_output(function.get_output_id(), &values)
                .unwrap()
                .into_cell()
                .unwrap();
            let decoded = function
                .decode_output(SliceData::load_cell(body).unwrap(), true, true)
                .unwrap();
            assert_eq!(decoded, values);
        }
        assert_eq!(input.parses.load(Ordering::SeqCst), 1);
        assert_eq!(output.parses.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn concurrent_first_read_initializes_one_shared_definition() {
        let cache = EmbeddedAbi::new(PM_ABI_JSON);
        let barrier = Barrier::new(8);
        std::thread::scope(|scope| {
            let threads = (0..8)
                .map(|_| {
                    scope.spawn(|| {
                        barrier.wait();
                        let abi = cache.load(PM_ABI_JSON).unwrap();
                        assert!(abi.function("getPosition").is_ok());
                        (&*abi as *const Contract) as usize
                    })
                })
                .collect::<Vec<_>>();
            let pointers = threads
                .into_iter()
                .map(|thread| thread.join().unwrap())
                .collect::<Vec<_>>();
            assert!(pointers.iter().all(|pointer| *pointer == pointers[0]));
        });
        assert_eq!(cache.parses.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn changed_and_other_contract_definitions_cannot_reuse_pm5_functions() {
        let cache = EmbeddedAbi::new(SMALL);
        let pm = cache.load(SMALL).unwrap();
        let copied = SMALL.to_owned();
        assert!(std::ptr::eq(&*pm, &*cache.load(&copied).unwrap()));
        let other = cache.load(OTHER).unwrap();
        assert!(other.function("read").is_err());
        assert!(other.function("other").is_ok());
        assert_eq!(other.version().to_string(), "2.1");
        let changed = SMALL.replace("uint128", "uint64");
        assert_ne!(
            cache
                .load(&changed)
                .unwrap()
                .function("read")
                .unwrap()
                .get_output_id(),
            pm.function("read").unwrap().get_output_id()
        );
        assert!(cache.load("broken JSON").is_err());
        assert!(std::ptr::eq(&*pm, &*cache.load(SMALL).unwrap()));
        assert_eq!(cache.parses.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn encoding_and_decoding_keep_separate_versions_and_function_schemas() {
        let input = EmbeddedAbi::new(SMALL);
        let output = EmbeddedAbi::new(OTHER);
        assert_eq!(input.load(SMALL).unwrap().version().to_string(), "2.4");
        assert_eq!(output.load(OTHER).unwrap().version().to_string(), "2.1");
        assert!(input.load(SMALL).unwrap().function("other").is_err());
        assert!(output.load(OTHER).unwrap().function("read").is_err());
        assert_eq!(input.parses.load(Ordering::SeqCst), 1);
        assert_eq!(output.parses.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn production_pm5_getters_match_uncached_signatures_and_layouts() {
        for (json, abi) in [
            (PM_ABI_JSON, input(PM_ABI_JSON).unwrap()),
            (PM_ABI_DECODE_JSON, output(PM_ABI_DECODE_JSON).unwrap()),
        ] {
            let uncached = Contract::load(json.as_bytes()).unwrap();
            assert_eq!(abi.version(), uncached.version());
            assert_eq!(abi.functions().len(), uncached.functions().len());
            for (name, function) in uncached.functions() {
                let shared = abi.function(name).unwrap();
                assert_eq!(shared.get_input_id(), function.get_input_id(), "{name}");
                assert_eq!(shared.get_output_id(), function.get_output_id(), "{name}");
                assert_eq!(shared.input_params(), function.input_params(), "{name}");
                assert_eq!(shared.output_params(), function.output_params(), "{name}");
            }
        }
        assert!(input(PM_ABI_JSON)
            .unwrap()
            .function("missingGetter")
            .is_err());
    }

    #[test]
    fn other_contracts_and_invalid_json_keep_existing_error_context() {
        assert_eq!(input(OTHER).unwrap().version().to_string(), "2.1");
        assert_eq!(output(SMALL).unwrap().version().to_string(), "2.4");
        assert!(input("broken").err().unwrap().starts_with("ABI load: "));
        assert!(output("broken")
            .err()
            .unwrap()
            .starts_with("ABI decode load: "));
        let broken = EmbeddedAbi::new("broken");
        assert!(broken.load("broken").is_err());
        assert!(broken.load("broken").is_err());
        assert_eq!(broken.parses.load(Ordering::SeqCst), 1);
        assert!(broken.load(SMALL).unwrap().function("read").is_ok());
    }

    #[test]
    fn cached_definition_does_not_mask_an_incomplete_new_response() {
        let abi = output(PM_ABI_DECODE_JSON).unwrap();
        let position = abi.function("getPosition").unwrap();
        // An unrelated one-field response cannot be substituted for the new
        // position, even after successful reads initialized the shared ABI.
        let small = Contract::load(SMALL.as_bytes()).unwrap();
        let wrong = small
            .function("read")
            .unwrap()
            .encode_internal_output(position.get_output_id(), &[uint("value", 1, 128)])
            .unwrap()
            .into_cell()
            .unwrap();
        assert!(position
            .decode_output(SliceData::load_cell(wrong).unwrap(), true, true)
            .is_err());
        assert!(std::ptr::eq(&*abi, &*output(PM_ABI_DECODE_JSON).unwrap()));
    }
}
