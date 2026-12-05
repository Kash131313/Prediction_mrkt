'use strict';
const {spawn}=require('node:child_process');
const path=require('node:path');
const p=require('./protocol.cjs');
class ChainAdapter{
 constructor(binary,configFile){if(!path.isAbsolute(binary)||!path.isAbsolute(configFile))p.fail('INVALID_ADAPTER_CONFIG');this.binary=binary;this.configFile=configFile;}
 call(action,input){return new Promise((resolve,reject)=>{
  const child=spawn(this.binary,[],{env:{PATH:process.env.PATH,WALLET_REGISTRAR_CONFIG:this.configFile},stdio:['pipe','pipe','pipe']});
  let output='',size=0,settled=false;
  const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(value);};
  const timer=setTimeout(()=>{child.kill('SIGKILL');finish(Object.assign(Error('ADAPTER_TIMEOUT'),{code:'ADAPTER_TIMEOUT'}));},45000);
  child.stdout.on('data',b=>{size+=b.length;if(size>524288){child.kill('SIGKILL');finish(Error('ADAPTER_OUTPUT_LIMIT'));}else output+=b;});
  // Stderr may contain SDK internals; neither HTTP responses nor the request journal contain it.
  child.stderr.on('data',()=>{});child.on('error',()=>finish(Error('ADAPTER_UNAVAILABLE')));child.stdin.on('error',()=>{});
  child.on('close',code=>{if(code!==0)return finish(Error('ADAPTER_UNAVAILABLE'));try{const value=JSON.parse(output);if(value.error)p.fail(value.error);finish(null,value);}catch(e){finish(e);}});
  child.stdin.end(JSON.stringify({action,...input}));
 });}
 derive(who){return this.call('derive',who);}
 inspect(who,address){return this.call('inspect',{...who,address});}
 prepare(who,address){return this.call('prepare',{...who,address});}
 send(message){return this.call('send',{message});}
 receipt(message){return this.call('receipt',{message});}
}
module.exports={ChainAdapter};
