pub(crate) fn digest_id(value:&Value)->Option<&str>{
    let id=value["id"].as_str()?;let id=id.strip_prefix("message/").or_else(||id.strip_prefix("transaction/")).unwrap_or(id);
    wallet_transfer::hash(id).then_some(id)
}

pub(crate) fn cell(value:&Value)->Option<tvm_types::Cell> {
    let bytes=b64_decode(value["boc"].as_str()?).ok()?;
    let c=read_single_root_boc(&bytes).ok()?;
    (hex::encode(c.repr_hash().as_slice())==digest_id(value)?).then_some(c)
}

pub(crate) fn tx(value:&Value,message:&tvm_types::Cell,address:&str)->Option<Transaction> {
    if value["status_name"].as_str()!=Some("Finalized"){return None;}
    let tx=Transaction::construct_from_cell(cell(value)?).ok()?;
    if tx.account_id().to_hex_string()!=address.strip_prefix("0:")?
        ||tx.in_msg_cell()?.repr_hash()!=message.repr_hash(){return None;}Some(tx)
}

pub(crate) fn signed_input(root:&tvm_types::Cell,wallet:&str,body_hash:&str,signer:&str,expires_at:u32,method:&str,input:&[Token])->Option<()> {
    let msg=Message::construct_from_cell(root.clone()).ok()?;
    if !msg.is_inbound_external()||msg.dst_ref()?.to_string()!=wallet{return None;}
    let body=SliceData::load_cell(msg.body()?.into_cell()).ok()?;
    if hex::encode(body.cell().repr_hash().as_slice())!=body_hash{return None;}
    let abi=Contract::load(PN_ABI_JSON.as_bytes()).ok()?;
    let decoded=abi.decode_input(body.clone(),false,false).ok()?;
    if decoded.function_name!=method||decoded.tokens!=input{return None;}
    let (headers,_,_)=Function::decode_header(abi.version(),body.clone(),abi.header(),false).ok()?;
    let key=headers.iter().find_map(|t|match &t.value{TokenValue::PublicKey(Some(k)) if t.name=="pubkey"=>Some(*k),_=>None})?;
    let expire=headers.iter().find_map(|t|match t.value{TokenValue::Expire(n) if t.name=="expire"=>Some(n),_=>None})?;
    if hex::encode(key)!=signer||expire!=expires_at{return None;}
    let (signature,data)=Function::get_signature_data(abi.version(),body,Some(wallet.parse().ok()?)).ok()?;
    ed25519_dalek::VerifyingKey::from_bytes(&key).ok()?.verify_strict(&data,&ed25519_dalek::Signature::from_slice(&signature).ok()?).ok()?;Some(())
}
