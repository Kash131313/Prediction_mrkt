fn challenge_expiry_valid(expires:Option<u64>,timestamp:u64)->bool{
 expires.is_some_and(|n|n>timestamp&&n<=timestamp.saturating_add(180000))
}

fn proof_timestamp(response:&Value,local:u64)->Result<u64,String>{
 // The same authenticated HTTPS response carries the server's clock. Phone
 // clock drift must not invalidate a fresh proof; old servers keep the fallback.
 match response.get("serverTime"){
  None=>Ok(local),
  Some(value)=>value.as_u64().filter(|n|*n>0).ok_or_else(||"ARCHIVE_PROOF".into()),
 }
}
