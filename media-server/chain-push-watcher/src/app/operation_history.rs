//! Complete finalized account history, not a missing message-index entry, proves
//! that an expired external input was not executed. Read-only; never resends.
use super::*;
use tvm_block::Transaction;
use std::collections::HashSet;

pub(crate) async fn input_with<F,Fut>(wallet:&str,id:&str,created:u64,expires:u32,finalized:u32,mut page:F)->Result<Option<Value>,String>
where F:FnMut(String,u32)->Fut,Fut:std::future::Future<Output=Result<chain_cursor::GlobalTransactionPage,String>> {
    let wallet=wallet_transfer::wallet_address(wallet)?;
    if !wallet_transfer::hash(id)||created==0||u64::from(expires)<created
        ||u64::from(expires)-created>u64::from(EXTERNAL_MESSAGE_TTL_SECS)+1
        ||finalized<=expires.saturating_add(1){return Err("HISTORY_NOT_FINAL".into());}
    // ABI time headers may be up to 30 minutes ahead of block time. Include
    // that whole interval, not just the phone's creation second.
    let start=created.saturating_sub(1801).min(u64::from(u32::MAX)) as u32;
    let until=expires.checked_add(1).ok_or("HISTORY_RANGE")?;
    let mut after=chain_cursor::finalized_before(start);
    let mut seen=HashSet::new();
    for _ in 0..8 {
        let p=page(after.clone(),until).await?;
        if p.transactions.is_empty(){return if p.has_next_page{Err("HISTORY_INCOMPLETE".into())}else{Ok(None)};}
        for item in p.transactions {
            if item.cursor.is_empty()||item.cursor==after||!seen.insert(item.id.clone())||item.transaction["status_name"]!="Finalized"
                ||wallet_transfer_receipt::digest_id(&item.transaction)!=Some(item.id.as_str())
                ||item.account_id!=wallet[2..] {return Err("HISTORY_INCOMPLETE".into());}
            let cell=wallet_transfer_receipt::cell(&item.transaction).ok_or("HISTORY_CELL")?;
            let tx=Transaction::construct_from_cell(cell).map_err(|_|"HISTORY_TRANSACTION")?;
            if tx.account_id().to_hex_string()!=wallet[2..]||tx.now()<start||tx.now()>=until {return Err("HISTORY_SCOPE".into());}
            if let Some(root)=tx.in_msg_cell() {
                if hex::encode(root.repr_hash().as_slice())==id {
                    // Reuse the existing signature + raw transaction + payment
                    // verifier. A missing index relation does not hide execution.
                    return Ok(Some(serde_json::json!({"id":id,"boc":b64_encode(&write_boc(&root).map_err(|_|"HISTORY_CELL")?),"dst_transaction":item.transaction})));
                }
            }
            after=item.cursor;
        }
        // Always request the explicit empty continuation, even if pageInfo
        // incorrectly claims this nonempty page was the end.
    }
    Err("HISTORY_LIMIT".into())
}

pub(crate) async fn input(wallet:&str,id:&str,created:u64,expires:u32)->Result<Option<Value>,String> {
    for endpoint in [MAINNET_URL,MAINNET_FALLBACK_URL] {
        let result=tokio::time::timeout(Duration::from_secs(8),async {
            let finalized=chain_cursor::get_finalized_timestamp_at(endpoint).await?;
            let result=input_with(wallet,id,created,expires,finalized,|after,until|async move{
                chain_cursor::get_scoped_transactions_at(endpoint,wallet,&after,until).await
            }).await?;
            if result.is_none(){
                // Query the retention boundary AFTER the complete scan. A node
                // deleting old history cannot turn a missing input into proof
                // of failure. A positive raw transaction remains usable.
                let response=graphql_query(endpoint,"{ blockchain { transactions(first:1,allow_latest_inconsistent_data:false) { edges { node { id boc status_name } } } } }").await?;
                let floor=retention_floor(&response)?;
                if u64::from(floor)>created.saturating_sub(1801){return Err("HISTORY_RETENTION_GAP".into());}
            }
            Ok::<_,String>(result)
        }).await;
        if let Ok(Ok(proof))=result{return Ok(proof);}
    }
    Err("HISTORY_UNAVAILABLE".into())
}

fn retention_floor(response:&Value)->Result<u32,String>{
    if response.get("errors").is_some_and(|v|v.as_array().is_none_or(|a|!a.is_empty())){return Err("HISTORY_RETENTION_GAP".into());}
    let edges=response.pointer("/data/blockchain/transactions/edges").and_then(Value::as_array).ok_or("HISTORY_RETENTION_GAP")?;
    if edges.len()!=1{return Err("HISTORY_RETENTION_GAP".into());}
    let node=&edges[0]["node"];
    if node["status_name"]!="Finalized"{return Err("HISTORY_RETENTION_GAP".into());}
    let cell=wallet_transfer_receipt::cell(node).ok_or("HISTORY_RETENTION_GAP")?;
    let tx=Transaction::construct_from_cell(cell).map_err(|_|"HISTORY_RETENTION_GAP")?;
    Ok(tx.now())
}

pub(crate) async fn messages(ids:Vec<String>,root:Value)->Result<Vec<Value>,String> {
    if ids.len()==1&&wallet_transfer_receipt::digest_id(&root)==Some(ids[0].as_str()){return Ok(vec![root]);}
    wallet_transfer_receipt::messages(ids).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use chain_cursor::{GlobalTransaction,GlobalTransactionPage};
    fn wallet()->String{format!("0:{}","a".repeat(64))}
    fn empty()->GlobalTransactionPage{GlobalTransactionPage{transactions:vec![],has_next_page:false}}
    fn item(input:bool)->(GlobalTransaction,String){
        let address=wallet();
        let mut tx=Transaction::with_address_and_status(SliceData::from_string(&address[2..]).unwrap(),tvm_block::AccountStatus::AccStateActive);
        tx.set_now(1000);
        tx.write_description(&tvm_block::TransactionDescr::Ordinary(tvm_block::TransactionDescrOrdinary::default())).unwrap();
        let root=Message::with_ext_in_header(ExternalInboundMessageHeader::new(MsgAddressExt::AddrNone,address.parse().unwrap()));
        if input{tx.write_in_msg(Some(&root)).unwrap();}
        let root_id=hex::encode(root.serialize().unwrap().repr_hash().as_slice());
        let c=tx.serialize().unwrap();let id=hex::encode(c.repr_hash().as_slice());
        (GlobalTransaction{id:id.clone(),account_id:address[2..].into(),cursor:"next".into(),transaction:serde_json::json!({"id":id,"boc":b64_encode(&write_boc(&c).unwrap()),"status_name":"Finalized"})},root_id)
    }
    #[test]
    fn retention_boundary_requires_a_finalized_raw_transaction_and_never_trusts_json_time(){
        let (item,_)=item(false);
        let mut response=serde_json::json!({"data":{"blockchain":{"transactions":{"edges":[{"node":item.transaction}]}}}});
        response["data"]["blockchain"]["transactions"]["edges"][0]["node"]["now"]=serde_json::json!(1);
        assert_eq!(retention_floor(&response).unwrap(),1000);
        response["data"]["blockchain"]["transactions"]["edges"][0]["node"]["id"]=serde_json::json!("f".repeat(64));
        assert!(retention_floor(&response).is_err());
        assert!(retention_floor(&serde_json::json!({"data":{"blockchain":{"transactions":{"edges":[]}}}})).is_err());
    }
    #[tokio::test]
    async fn only_complete_finalized_history_proves_absence_without_a_new_wallet_transaction(){
        let (tx,_)=item(false);let mut pages=vec![GlobalTransactionPage{transactions:vec![tx],has_next_page:false},empty()].into_iter();let mut calls=0;
        let result=input_with(&wallet(),&"f".repeat(64),1000,1030,1032,|_,until|{calls+=1;assert_eq!(until,1031);std::future::ready(Ok(pages.next().unwrap()))}).await.unwrap();
        assert!(result.is_none());assert_eq!(calls,2,"false pageInfo cannot skip the explicit empty continuation");
    }
    #[tokio::test]
    async fn embedded_input_recovers_a_missing_message_index_and_keeps_the_raw_proof(){
        let(tx,id)=item(true);let mut page=Some(tx);
        let result=input_with(&wallet(),&id,1000,1030,1032,|_,_|std::future::ready(Ok(GlobalTransactionPage{transactions:vec![page.take().unwrap()],has_next_page:true}))).await.unwrap().unwrap();
        let root=wallet_transfer_receipt::cell(&result).unwrap();assert!(wallet_transfer_receipt::tx(&result["dst_transaction"],&root,&wallet()).is_some());
    }
    #[tokio::test]
    async fn elapsed_local_time_partial_history_and_network_failure_never_prove_failure(){
        for boundary in [0,1030,1031]{assert!(input_with(&wallet(),&"f".repeat(64),1000,1030,boundary,|_,_|std::future::ready(Ok(empty()))).await.is_err());}
        assert!(input_with(&wallet(),&"f".repeat(64),1000,1030,1032,|_,_|std::future::ready(Err("offline".into()))).await.is_err());
        assert!(input_with(&wallet(),&"f".repeat(64),1000,1030,1032,|_,_|std::future::ready(Ok(GlobalTransactionPage{transactions:vec![],has_next_page:true}))).await.is_err());
        for change in 0..4{
            let(mut tx,_)=item(false);match change{0=>tx.transaction["boc"]=Value::String("bad".into()),1=>tx.account_id="b".repeat(64),2=>tx.transaction["status_name"]=Value::String("Proposed".into()),_=>tx.id="e".repeat(64)};
            assert!(input_with(&wallet(),&"f".repeat(64),1000,1030,1032,|_,_|std::future::ready(Ok(GlobalTransactionPage{transactions:vec![tx.clone()],has_next_page:false}))).await.is_err());
        }
    }
    #[tokio::test]
    async fn public_mainnet_history_of_jons_old_unexecuted_input_needs_no_last_paid_change(){
        let fixture:Value=serde_json::from_str(include_str!("../../../../tests/fixtures/jon-transfer-expired-history.json")).unwrap();
        let e:wallet_transfer::TransferOperation=serde_json::from_value(fixture["operation"].clone()).unwrap();
        let mut pages=fixture["pages"].as_array().unwrap().iter();
        let proof=input_with(&e.wallet,&e.message_id,e.created_at,e.expires_at,fixture["finalizedTimestamp"].as_u64().unwrap() as u32,|after,_|{
            std::future::ready(chain_cursor::parse_scoped(pages.next().expect("complete live history"),&e.wallet[2..],&after))
        }).await.unwrap();
        assert!(proof.is_none());assert!(pages.next().is_none());
    }
}
