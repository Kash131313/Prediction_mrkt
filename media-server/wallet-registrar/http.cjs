'use strict';
const http=require('node:http'),{isIP}=require('node:net');
const p=require('./protocol.cjs');
function createServer(registrar){
 let pending=0;
 const server=http.createServer(async(req,res)=>{
  const reply=(status,body)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(body));};
  if(req.method==='GET'&&req.url==='/health')return reply(200,{service:'wallet-registrar',enabled:registrar.enabled});
  if(req.method!=='POST'||!['/v1/challenges','/v1/registrations'].includes(req.url))return reply(404,{error:'NOT_FOUND'});
  if(req.headers['content-type']?.split(';')[0]!=='application/json')return reply(415,{error:'JSON_REQUIRED'});
  if(pending>=8)return reply(503,{error:'SERVICE_BUSY'});
  pending++;let size=0;const parts=[];
  try{
   for await(const part of req){size+=part.length;if(size>4096){reply(413,{error:'REQUEST_TOO_LARGE'});req.destroy();return;}parts.push(part);}
   let body;try{body=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{p.fail('INVALID_REQUEST');}
   let ip=req.socket.remoteAddress;
   if(['127.0.0.1','::1','::ffff:127.0.0.1'].includes(ip)&&req.headers['x-real-ip']!==undefined){
    if(typeof req.headers['x-real-ip']!=='string'||!isIP(req.headers['x-real-ip']))p.fail('INVALID_REQUEST');
    ip=req.headers['x-real-ip'];
   }
   let result=req.url==='/v1/challenges'?await registrar.challenge(body,ip):registrar.register(body);
   if(req.url==='/v1/registrations'&&registrar.checkSaved)result=await registrar.checkSaved(result);
   reply(200,result);
  }catch(e){
   const safe=['INVALID_REQUEST','INVALID_IDENTITY','INVALID_PROOF','CHALLENGE_NOT_FOUND','PROOF_EXPIRED','PROOF_ALREADY_USED','REQUEST_NOT_FOUND','NAME_PENDING','DAILY_LIMIT','RATE_LIMIT','REGISTRATION_DISABLED','REGISTRATION_RECOVERY_REQUIRED','CODE_MISMATCH'];
   const code=safe.includes(e.code)?e.code:'SERVICE_UNAVAILABLE';
   reply(['RATE_LIMIT','DAILY_LIMIT'].includes(code)?429:code==='SERVICE_UNAVAILABLE'||code==='REGISTRATION_DISABLED'?503:400,{error:code});
  }finally{pending--;}
 });
 server.requestTimeout=10000;server.headersTimeout=10000;server.keepAliveTimeout=3000;server.maxHeadersCount=32;return server;
}
module.exports={createServer};
