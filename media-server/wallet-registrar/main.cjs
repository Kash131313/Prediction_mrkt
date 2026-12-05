'use strict';
const fs=require('node:fs');
const {Journal}=require('./journal.cjs');const {Registrar}=require('./service.cjs');const {ChainAdapter}=require('./adapter.cjs');const {createServer}=require('./http.cjs');const p=require('./protocol.cjs');
process.umask(0o077);
const configFile=process.env.WALLET_REGISTRAR_CONFIG;if(!configFile)p.fail('CONFIG_REQUIRED');
const source=JSON.parse(fs.readFileSync(configFile,'utf8'));
p.exact(source,['public','dataDirectory','adapterBinary','keyFile','enabled','port']);
const config=p.config(source.public);
if(typeof source.enabled!=='boolean'||!Number.isInteger(source.port)||source.port<1024||source.port>65535)p.fail('INVALID_CONFIG');
const journal=new Journal(source.dataDirectory,config);
require('./maintenance.cjs').validateRows(journal);
const registrar=new Registrar({journal,config,adapter:new ChainAdapter(source.adapterBinary,configFile),enabled:source.enabled});
const server=createServer(registrar);server.listen(source.port,'127.0.0.1');
const timer=setInterval(()=>registrar.tick().catch(()=>{process.stderr.write('REGISTRAR_JOURNAL_FAILURE\n');server.close();process.exitCode=1;clearInterval(timer);}),5000);
// Work already sent remains in the journal; shutdown never issues another message.
let stopping=false;function stop(){if(stopping)return;stopping=true;registrar.enabled=false;clearInterval(timer);server.close(()=>{const wait=setInterval(()=>{if(!registrar.running){clearInterval(wait);journal.close();}},100);});}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
