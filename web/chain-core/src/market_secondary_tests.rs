//! Synthetic signed secondary calls and finalized raw credits; never network.
use super::*;
use super::resolution_tests::completion_fixture;
#[test]
fn secondary_receipts_reuse_native_rules_and_export_synthetic_transactions(){
 let cases=["success","drop","refund","bounced-refund","missing-credit","no-credit","aborted-credit","preliminary","wrong-token","wrong-bet","wrong-price","wrong-buyer","wrong-fee","duplicate","silent","rejected","pm-failed","pm-failed-gas","wallet-failed","call-token"];
 for route in 10..=13{for token in [1,2,3]{for variant in cases{
  let v=completion_fixture(variant,token,route);let result=receipt(&v);
  if variant=="bounced-refund"&&(route==11||route==12)||variant=="wrong-token"&&(route==10||route==13)||variant=="preliminary"&&(route==10||route==13)||variant=="call-token"{assert!(result.is_err(),"{route}/{token}/{variant}");continue;}
  let result=result.unwrap_or_else(|e|panic!("{route}/{token}/{variant}: {e}"));let expected=if variant=="wallet-failed"{"rejected"}else if variant=="pm-failed"||variant=="pm-failed-gas"{if route==11||route==12{"rejected"}else{"pending"}}else if variant=="silent"{if route==11{"changed"}else{"pending"}}else if variant=="rejected"{if route==11||route==12{"pending"}else{"pending"}}else if ["missing-credit","no-credit"].contains(&variant)&&(route==10||route==13){"pending"}else if variant=="refund"||variant=="bounced-refund"{if route==10||route==13{"refunded"}else{"pending"}}else if route==10&&["wrong-bet","wrong-price","duplicate"].contains(&variant)||route==12&&["wrong-bet","duplicate"].contains(&variant)||route==13&&["wrong-bet","wrong-buyer","wrong-fee","duplicate"].contains(&variant){"pending"}else if route==13{"bought"}else{"changed"};
  assert_eq!(result["entry"]["outcome"],expected,"{route}/{token}/{variant}");
 }}}
 if let Ok(path)=std::env::var("ASTRA_WEB_SECONDARY_FIXTURES"){
  let mut fixtures=serde_json::Map::new();for route in 10..=13{for variant in cases{let mut v=completion_fixture(variant,3,route);v.as_object_mut().unwrap().remove("abi");v.as_object_mut().unwrap().remove("pmAbi");fixtures.insert(format!("{route}-{variant}"),v);}}std::fs::write(path,serde_json::to_vec(&fixtures).unwrap()).unwrap();
 }
}
#[test]
fn secondary_metadata_is_exclusive_canonical_and_terminal(){
 let v=completion_fixture("success",3,13);
 for patch in [json!({"action":"unknown"}),json!({"bet_id":"01"}),json!({"price_nano":"0"}),json!({"fee_nano":"1"}),json!({"sale_percent":101}),json!({"seller":v["entry"]["wallet"]}),json!({"unknown":true})]{let mut bad=v.clone();for(k,value)in patch.as_object().unwrap(){bad["entry"]["secondary"][k]=value.clone();}assert!(entry(&bad).is_err());}
 let mut bad=v.clone();bad["entry"]["secondary"]=Value::Null;assert!(entry(&bad).is_err());
 let mut bad=v.clone();bad["entry"]["claim"]=json!({"token_id":3,"bet_id":"101","amount_nano":"5"});assert!(entry(&bad).is_err());
}
