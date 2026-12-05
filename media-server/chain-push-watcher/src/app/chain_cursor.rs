//! Complete, finalized pages for the notification watcher. Never skip malformed edges.
use super::*;
use std::collections::HashSet;
const READ: &str = "WATCHER_CURSOR_READ";
#[derive(Debug, Clone)]
pub struct GlobalTransaction {
    pub id: String,
    pub account_id: String,
    pub cursor: String,
    pub transaction: Value,
}
#[derive(Debug, Clone)]
pub struct GlobalTransactionPage {
    pub transactions: Vec<GlobalTransaction>,
    pub has_next_page: bool,
}
fn valid_cursor(value: &str) -> bool {
    !value.is_empty() && value.len() <= 512 && !value.chars().any(char::is_control)
}
fn connection(response: &Value) -> Result<&Value, String> {
    if response
        .get("errors")
        .is_some_and(|v| v.as_array().is_none_or(|a| !a.is_empty()))
    {
        return Err(READ.into());
    }
    response
        .pointer("/data/blockchain/transactions")
        .filter(|p| p.is_object())
        .ok_or_else(|| READ.into())
}
fn finalized_timestamp(response: &Value) -> Result<u32, String> {
    if response
        .get("errors")
        .is_some_and(|v| v.as_array().is_none_or(|a| !a.is_empty()))
    {
        return Err(READ.into());
    }
    response
        .pointer("/data/blockchain/finalizedTimestamp")
        .and_then(Value::as_u64)
        .and_then(|n| u32::try_from(n).ok())
        .ok_or_else(|| READ.into())
}
pub async fn get_finalized_timestamp() -> Result<u32, String> {
    get_finalized_timestamp_at(MAINNET_URL).await
}
pub(crate) async fn get_finalized_timestamp_at(endpoint:&str)->Result<u32,String>{
    finalized_timestamp(&graphql_query(endpoint, "{ blockchain { finalizedTimestamp } }").await?)
}
fn latest_cursor(response: &Value) -> Result<String, String> {
    let p = connection(response)?;
    let edges = p["edges"].as_array().ok_or(READ)?;
    match edges.as_slice() {
        [] => Ok(String::new()),
        [edge] => edge["cursor"]
            .as_str()
            .filter(|s| valid_cursor(s))
            .map(str::to_owned)
            .ok_or_else(|| READ.into()),
        _ => Err(READ.into()),
    }
}
// The live API bounds transactions by opaque chain_order cursors, not by
// master_seq_no_range (that argument is not accepted for transactions).
// A timestamp prefix sorts before every transaction at that second.
pub fn finalized_before(until: u32) -> String {
    let timestamp = format!("{until:x}");
    format!("{:x}{timestamp}", timestamp.len() - 1)
}
pub async fn get_latest_global_transaction_cursor(until: u32) -> Result<String, String> {
    let before = finalized_before(until);
    let q = format!("{{ blockchain {{ transactions(last:1, before:\"{before}\", allow_latest_inconsistent_data:false) {{ edges {{ cursor }} }} }} }}");
    latest_cursor(&graphql_query(MAINNET_URL, &q).await?)
}
fn query(after: &str, until: u32) -> Result<String, String> {
    if !after.is_empty() && !valid_cursor(after) {
        return Err(READ.into());
    }
    let after_arg = if after.is_empty() {
        String::new()
    } else {
        format!(
            ", after:{}",
            serde_json::to_string(after).map_err(|_| READ)?
        )
    };
    let before = finalized_before(until);
    Ok(format!(
        r#"{{ blockchain {{ transactions(first:500{after_arg}, before:"{before}", allow_latest_inconsistent_data:false) {{
      edges {{ cursor node {{ id account_addr boc status_name in_msg out_msgs
        in_message {{ id boc created_at src dst msg_type value value_other {{ currency value }} }}
      }} }} pageInfo {{ hasNextPage }}
    }} }} }}"#
    ))
}
fn parse_page(response: &Value, after: &str) -> Result<GlobalTransactionPage, String> {
    let p = connection(response)?;
    let edges = p["edges"].as_array().ok_or(READ)?;
    let more = p["pageInfo"]["hasNextPage"].as_bool().ok_or(READ)?;
    if edges.len() > 500 || (more && edges.is_empty()) {
        return Err(READ.into());
    }
    let mut cursors = HashSet::new();
    let mut ids = HashSet::new();
    let mut transactions = Vec::new();
    for edge in edges {
        let cursor = edge["cursor"]
            .as_str()
            .filter(|c| valid_cursor(c))
            .ok_or(READ)?;
        let node = &edge["node"];
        let id = node["id"].as_str().ok_or(READ)?;
        let hash = id.strip_prefix("transaction/").unwrap_or(id);
        if hash.len() != 64
            || !hash.bytes().all(|c| c.is_ascii_hexdigit())
            || !ids.insert(id)
            || !cursors.insert(cursor)
            || cursor == after
        {
            return Err(READ.into());
        }
        let raw = node["account_addr"].as_str().ok_or(READ)?;
        let account_id = extract_account_id(raw);
        if account_id.len() != 64 || !account_id.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err(READ.into());
        }
        transactions.push(GlobalTransaction {
            id: id.into(),
            account_id: account_id.to_ascii_lowercase(),
            cursor: cursor.into(),
            transaction: node.clone(),
        });
    }
    Ok(GlobalTransactionPage {
        transactions,
        has_next_page: more,
    })
}
pub async fn get_global_transactions_after(
    after: &str,
    until: u32,
) -> Result<GlobalTransactionPage, String> {
    parse_page(
        &graphql_query(MAINNET_URL, &query(after, until)?).await?,
        after,
    )
}
/// The account query itself binds the DApp; global account_addr is legacy
/// (0:hash) and cannot establish that scope. Preserve every page, no window.
pub async fn get_scoped_transactions_after(
    account: &str,
    after: &str,
    until: u32,
) -> Result<GlobalTransactionPage, String> {
    get_scoped_transactions_at(MAINNET_URL,account,after,until).await
}
pub(crate) async fn get_scoped_transactions_at(endpoint:&str,account:&str,after:&str,until:u32)->Result<GlobalTransactionPage,String>{
    let id = extract_account_id(account);
    if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(READ.into());
    }
    if account.contains("::")
        && !account
            .split_once("::")
            .is_some_and(|(d, _)| d.eq_ignore_ascii_case(DAPP_ID))
    {
        return Err(READ.into());
    }
    let global = query(after, until)?;
    let inner = global
        .strip_prefix("{ blockchain { ")
        .and_then(|s| s.strip_suffix(" } }"))
        .ok_or(READ)?;
    let q = format!(
        "{{ blockchain {{ account(account_id:\"{id}\", dapp_id:\"{DAPP_ID}\") {{ {inner} }} }} }}"
    );
    let response = graphql_query(endpoint, &q).await?;
    parse_scoped(&response, &id, after)
}
pub(crate) fn parse_scoped(response: &Value, id: &str, after: &str) -> Result<GlobalTransactionPage, String> {
    if response
        .get("errors")
        .is_some_and(|e| e.as_array().is_none_or(|a| !a.is_empty()))
    {
        return Err(READ.into());
    }
    let mut value = response
        .pointer("/data/blockchain/account/transactions")
        .ok_or(READ)?
        .clone();
    // The live account endpoint reports hasNextPage=true even for an empty
    // bounded range. Require the complete connection, but determine exhaustion
    // from an explicit empty page. Nonempty pages always get a continuation
    // probe, so a false hint cannot silently truncate the watched history.
    let empty = value["edges"].as_array().ok_or(READ)?.is_empty();
    value["pageInfo"]["hasNextPage"].as_bool().ok_or(READ)?;
    value["pageInfo"]["hasNextPage"] = Value::Bool(!empty);
    let mut page = parse_page(
        &serde_json::json!({"data":{"blockchain":{"transactions":value}}}),
        after,
    )?;
    for tx in &mut page.transactions {
        if !tx.account_id.eq_ignore_ascii_case(id) {
            return Err(READ.into());
        }
        let raw = tx.transaction["account_addr"].as_str().ok_or(READ)?;
        if raw.contains("::")
            && !raw
                .split_once("::")
                .is_some_and(|(d, _)| d.eq_ignore_ascii_case(DAPP_ID))
        {
            return Err(READ.into());
        }
        tx.transaction["account_addr"] = serde_json::json!(format!("{DAPP_ID}::{id}"));
    }
    Ok(page)
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    fn response() -> Value {
        serde_json::json!({"data":{"blockchain":{"transactions":{"edges":[{"cursor":"next","node":{"id":"a".repeat(64),"account_addr":format!("0:{}","b".repeat(64))}}],"pageInfo":{"hasNextPage":true}}}}})
    }
    #[test]
    fn scoped_pages_prove_dapp_via_account_query_and_reject_foreign_nodes() {
        let value = response()["data"]["blockchain"]["transactions"].clone();
        let r = serde_json::json!({"data":{"blockchain":{"account":{"transactions":value}}}});
        let page = parse_scoped(&r, &"b".repeat(64), "old").unwrap();
        assert_eq!(
            page.transactions[0].transaction["account_addr"],
            format!("{DAPP_ID}::{}", "b".repeat(64))
        );
        assert!(parse_scoped(&r, &"c".repeat(64), "old").is_err());
        assert!(parse_scoped(
            &serde_json::json!({"data":{"blockchain":{"account":null}}}),
            &"b".repeat(64),
            "old"
        )
        .is_err());
    }
    #[test]
    fn scoped_end_requires_an_explicit_complete_empty_page_not_the_live_api_hint() {
        let mut value = response()["data"]["blockchain"]["transactions"].clone();
        value["pageInfo"]["hasNextPage"] = Value::Bool(false);
        let wrap = |v| serde_json::json!({"data":{"blockchain":{"account":{"transactions":v}}}});
        assert!(
            parse_scoped(&wrap(value.clone()), &"b".repeat(64), "old")
                .unwrap()
                .has_next_page
        );
        value["edges"] = serde_json::json!([]);
        value["pageInfo"]["hasNextPage"] = Value::Bool(true);
        assert!(
            !parse_scoped(&wrap(value.clone()), &"b".repeat(64), "old")
                .unwrap()
                .has_next_page
        );
        value["pageInfo"] = Value::Null;
        assert!(parse_scoped(&wrap(value), &"b".repeat(64), "old").is_err());
    }
    #[test]
    fn cursor_query_is_bounded_by_finality_and_escapes_opaque_cursor() {
        let q = query("cursor\" ) { injected }", 123).unwrap();
        assert!(q.contains("before:\"17b\""));
        assert!(!q.contains("master_seq_no_range"));
        assert!(q.contains("allow_latest_inconsistent_data:false"));
        assert_eq!(finalized_before(1792612567), "76ad918d7");
        assert_eq!(finalized_before(0), "00");
        assert!(q.contains("after:\"cursor\\\""));
        assert!(query("bad\n", 123).is_err());
    }
    #[test]
    fn malformed_or_missing_edges_never_become_an_empty_successful_page() {
        for bad in [
            serde_json::json!({}),
            serde_json::json!({"errors":[{"message":"index unavailable"}]}),
            serde_json::json!({"data":{"blockchain":{"transactions":{"edges":[],"pageInfo":{"hasNextPage":true}}}}}),
        ] {
            assert!(parse_page(&bad, "old").is_err());
        }
        for field in ["id", "account_addr"] {
            let mut v = response();
            v["data"]["blockchain"]["transactions"]["edges"][0]["node"][field] = Value::Null;
            assert!(parse_page(&v, "old").is_err());
        }
    }
    #[test]
    fn duplicate_and_repeated_cursors_and_incomplete_page_info_are_rejected() {
        let mut v = response();
        let e = v["data"]["blockchain"]["transactions"]["edges"][0].clone();
        v["data"]["blockchain"]["transactions"]["edges"]
            .as_array_mut()
            .unwrap()
            .push(e);
        assert!(parse_page(&v, "old").is_err());
        assert!(parse_page(&response(), "next").is_err());
        let mut v = response();
        v["data"]["blockchain"]["transactions"]["pageInfo"] = Value::Null;
        assert!(parse_page(&v, "old").is_err());
        assert_eq!(
            parse_page(&response(), "old").unwrap().transactions.len(),
            1
        );
    }
    #[test]
    fn startup_requires_a_real_complete_finalized_boundary() {
        assert!(latest_cursor(&serde_json::json!({})).is_err());
        assert!(finalized_timestamp(
            &serde_json::json!({"data":{"blockchain":{"finalizedTimestamp":"123"}}})
        )
        .is_err());
        assert_eq!(
            finalized_timestamp(
                &serde_json::json!({"data":{"blockchain":{"finalizedTimestamp":123}}})
            )
            .unwrap(),
            123
        );
        assert_eq!(latest_cursor(&response()).unwrap(), "next");
    }
}
