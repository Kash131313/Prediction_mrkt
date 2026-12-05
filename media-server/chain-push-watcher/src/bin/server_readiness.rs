//! Fixed public-origin refusal checks using the same reqwest/rustls as the services.
//! No secret, device token, wallet proof or chain mutation.
use reqwest::{Client,Method};
use std::time::Duration;
#[tokio::main(flavor="current_thread")]
async fn main()->Result<(),Box<dyn std::error::Error>>{
 let client=Client::builder().redirect(reqwest::redirect::Policy::none()).connect_timeout(Duration::from_secs(8)).timeout(Duration::from_secs(15)).build()?;
 let registrar_enabled=std::env::args().skip(1).any(|a|a=="--registrar-enabled");
 let mut checks=Vec::new();
 for (path,post,expected) in [("/health",false,200),("/api/internal/chain-watcher/wallets",false,404),("/api/messages/mine",false,401),("/api/groups/mine",false,401),("/api/push/register",true,426),("/api/push/v2/challenges",true,400),("/v1/challenges",true,if registrar_enabled {400}else{503}),("/registrar-health",false,200),("/release.json",false,404)]{
  let mut request=client.request(if post {Method::POST}else{Method::GET},format!("https://4all.website:8443{path}"));
  if post {request=request.json(&serde_json::json!({}));}
  let response=request.send().await?;let status=response.status().as_u16();
  checks.push(serde_json::json!({"path":path,"status":status,"expected":expected}));
  if status!=expected{println!("{}",serde_json::json!({"ok":false,"checks":checks}));std::process::exit(1);}
  if path=="/health" || path=="/registrar-health" {let body:serde_json::Value=response.json().await?;if path=="/health" {if body["ok"]!=true || body["push"]!=true{return Err("MEDIA_HEALTH".into());}}else if body["enabled"]!=registrar_enabled{return Err("REGISTRAR_ENABLEMENT_MISMATCH".into());}}
 }
 println!("{}",serde_json::json!({"ok":true,"client":"reqwest/rustls","checks":checks,"tlsVerified":true,"financialTransactions":0,"fcmTestMessages":0}));Ok(())
}
