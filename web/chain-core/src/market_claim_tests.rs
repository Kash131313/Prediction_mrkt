//! Artificial original signed claim calls, no network.
use super::*;
use super::resolution_tests::completion_fixture;
const CASES:&[&str]=&["claim-pay","claim-pay-trace","claim-pay-trace-bet","claim-pay-trace-missing","claim-empty","claim-pay-no-credit","claim-pay-partial","claim-pay-aborted","claim-pay-token","claim-pay-preliminary","claim-pay-wrong-event","claim-pay-wrong-owner","claim-pay-wrong-amount","claim-pay-duplicate","unchanged","rejected","pm-failed","wallet-failed","call-token","announced","resolved-chosen","progress-only"];
#[test]
fn claim_proves_one_exact_personal_payment_and_all_auxiliary_credits(){for token in [1,2,3]{for variant in CASES{
 let v=completion_fixture(variant,token,9);let result=receipt(&v);
 if ["claim-pay-trace-bet","claim-pay-trace-missing","claim-pay-token","claim-pay-preliminary","claim-pay-wrong-event","claim-pay-wrong-owner","claim-pay-wrong-amount","claim-pay-duplicate","call-token","announced","resolved-chosen"].contains(variant){assert!(result.is_err(),"{variant}/{token}");continue;}
 let expected=match *variant{"claim-pay"|"claim-pay-trace"|"claim-pay-aborted"=>"credited","claim-empty"=>"empty","rejected"|"pm-failed"|"wallet-failed"=>"rejected",_=>"pending"};assert_eq!(result.unwrap()["entry"]["outcome"],expected,"{variant}/{token}");
}}}
#[test]
fn claim_metadata_is_exclusive_and_exports_synthetic_proofs(){
 let v=completion_fixture("claim-pay",3,9);
 for patch in [json!({"token_id":0}),json!({"bet_id":"0"}),json!({"amount_nano":"0"}),json!({"amount_nano":"05"}),json!({"extra":1})]{let mut bad=v.clone();for(k,x)in patch.as_object().unwrap(){bad["entry"]["claim"][k]=x.clone();}assert!(entry(&bad).is_err());}
 let mut bad=v.clone();bad["entry"]["claim"]=Value::Null;assert!(entry(&bad).is_err());
 let mut bad=v.clone();bad["entry"]["settlement"]=json!({"token_id":3,"start_index":"0","total":"2","next_index":null});assert!(entry(&bad).is_err());
 if let Ok(path)=std::env::var("ASTRA_WEB_CLAIM_FIXTURES"){let mut fixtures=serde_json::Map::new();for variant in CASES{let mut v=completion_fixture(variant,3,9);v.as_object_mut().unwrap().remove("abi");v.as_object_mut().unwrap().remove("pmAbi");fixtures.insert(variant.to_string(),v);}std::fs::write(path,serde_json::to_vec(&fixtures).unwrap()).unwrap();}
}
