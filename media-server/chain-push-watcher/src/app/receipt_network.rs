//! Read-only recovery across official indexes. Missing history stays unknown.
use super::{graphql_query, MAINNET_FALLBACK_URL, MAINNET_URL};
use serde_json::Value;
use std::{future::Future, time::Duration};

fn hash(value: &str) -> Option<&str> {
    let value = value.strip_prefix("message/").unwrap_or(value);
    (value.len() == 64 && value.bytes().all(|c| c.is_ascii_hexdigit())).then_some(value)
}
fn parse(response: Value, ids: &[String]) -> Result<Vec<Value>, String> {
    let data = response["data"]["blockchain"].as_object().ok_or("Missing receipt data")?;
    ids.iter().enumerate().map(|(i, expected)| {
        let message = data.get(&format!("m{i}")).ok_or("Missing receipt field")?;
        if !message.is_null() && !message["id"].as_str().and_then(hash)
            .is_some_and(|actual| actual.eq_ignore_ascii_case(expected)) {
            return Err("Mismatched receipt message".into());
        }
        Ok(message.clone())
    }).collect()
}
fn complete(message: &Value) -> bool {
    !message.is_null() && (message["dst_transaction"]["status_name"] == "Finalized"
        || matches!(message["msg_type"].as_u64(), Some(2 | 4)))
}
pub(crate) async fn read(query: &str, ids: &[String]) -> Result<Vec<Value>, String> {
    read_with(ids, |endpoint| async move {
        // Bound each endpoint so it cannot exhaust the caller's entire budget.
        // Allow the node's documented 5 s queue retry, but leave time for fallback.
        tokio::time::timeout(Duration::from_secs(6), graphql_query(endpoint, query))
            .await.map_err(|_| "Receipt endpoint timeout".to_string())?
    }).await
}
async fn read_with<F, Fut>(ids: &[String], mut fetch: F) -> Result<Vec<Value>, String>
where F: FnMut(&'static str) -> Fut, Fut: Future<Output = Result<Value, String>> {
    if ids.is_empty() || ids.len() > 32 || ids.iter().any(|id| hash(id) != Some(id.as_str())) {
        return Err("Invalid receipt size or identity".into());
    }
    let mut found: Option<Vec<Value>> = None;
    let mut error = "Missing receipt data".to_string();
    // A stalled primary must not consume the recipient-proof budget before the
    // healthy fallback even starts. Race read-only indexes; cancel the loser
    // once one complete proof is available. Never splice raw proof fields.
    let primary=fetch(MAINNET_URL);
    // Construct lazily: an immediately complete primary needs no fallback call.
    let fallback=async {fetch(MAINNET_FALLBACK_URL).await};
    tokio::pin!(primary);tokio::pin!(fallback);
    let(mut primary_done,mut fallback_done)=(false,false);
    while !primary_done||!fallback_done {
        let response=tokio::select!{biased;
            value=&mut primary,if !primary_done=>{primary_done=true;value},
            value=&mut fallback,if !fallback_done=>{fallback_done=true;value},
        };
        match response.and_then(|response| parse(response, ids)) {
            Ok(values) => {
                if let Some(previous) = &mut found {
                    for (old, new) in previous.iter_mut().zip(values) {
                        // Preserve whole records; never splice proof fields.
                        if old.is_null() || !complete(old) && complete(&new) { *old = new; }
                    }
                } else { found = Some(values); }
                if found.as_ref().is_some_and(|v| v.iter().all(complete)) { break; }
            }
            Err(e) => error = e,
        }
    }
    found.ok_or(error)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn id(n: u8) -> String { format!("{n:064x}") }
    fn response(values: Vec<Value>) -> Value {
        let fields = values.into_iter().enumerate().map(|(i,v)| (format!("m{i}"),v)).collect::<serde_json::Map<_,_>>();
        json!({"data":{"blockchain":fields}})
    }
    fn finalized(n: u8) -> Value { json!({"id":id(n),"dst_transaction":{"status_name":"Finalized"}}) }
    async fn run(primary: Result<Value,String>, fallback: Result<Value,String>, ids: &[String]) -> Result<Vec<Value>,String> {
        read_with(ids, |endpoint| {
            let value = if endpoint == MAINNET_URL { primary.clone() } else { fallback.clone() };
            async move { value }
        }).await
    }
    #[tokio::test]
    async fn missing_primary_uses_fallback_in_original_order() {
        let a = finalized(1); let b = finalized(2);
        assert_eq!(run(Ok(response(vec![Value::Null,b.clone()])),Ok(response(vec![a.clone(),Value::Null])),&[id(1),id(2)]).await.unwrap(),vec![a,b]);
    }
    #[tokio::test]
    async fn pending_primary_uses_whole_finalized_record() {
        let a = finalized(1);
        let old = json!({"id":id(1),"boc":"old","dst_transaction":null});
        assert_eq!(run(Ok(response(vec![old])),Ok(response(vec![a.clone()])),&[id(1)]).await.unwrap(),vec![a]);
    }
    #[tokio::test]
    async fn a_hung_primary_cannot_starve_the_healthy_fallback(){
        let id=id(1);
        let result=tokio::time::timeout(Duration::from_millis(50),read_with(&[id],|endpoint|async move{
            if endpoint==MAINNET_URL{std::future::pending::<Result<Value,String>>().await}
            else{Ok(response(vec![finalized(1)]))}
        })).await.expect("fallback must not await the primary").unwrap();
        assert_eq!(result,vec![finalized(1)]);
    }
    #[tokio::test]
    async fn missing_history_and_transport_failure_are_not_rejections() {
        assert_eq!(run(Ok(response(vec![Value::Null])),Err("offline".into()),&[id(1)]).await.unwrap(),vec![Value::Null]);
        assert!(run(Err("offline".into()),Err("offline".into()),&[id(1)]).await.is_err());
        assert_eq!(run(Err("offline".into()),Ok(response(vec![finalized(1)])),&[id(1)]).await.unwrap(),vec![finalized(1)]);
        assert_eq!(run(Ok(response(vec![Value::Null])),Ok(response(vec![Value::Null])),&[id(1)]).await.unwrap(),vec![Value::Null]);
    }
    #[tokio::test]
    async fn foreign_ids_and_missing_fields_cannot_complete_pending_receipts() {
        for bad in [response(vec![finalized(2)]),response(vec![])] {
            assert_eq!(run(Ok(response(vec![Value::Null])),Ok(bad),&[id(1)]).await.unwrap(),vec![Value::Null]);
        }
    }
    #[tokio::test]
    async fn finalized_primary_does_not_call_fallback() {
        let mut calls = 0;
        let result = read_with(&[id(1)], |_| { calls += 1; async { Ok(response(vec![finalized(1)])) } }).await.unwrap();
        assert_eq!(calls,1); assert_eq!(result,vec![finalized(1)]);
    }
}
