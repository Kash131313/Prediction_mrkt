// Read-only parity report. No keys, signing or blockchain writes.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {SHELLNET} from './network.mjs';
const exec=promisify(execFile);
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const networks={
  mainnet:{endpoint:'https://mainnet.ackinacki.org',market:'815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8',exchange:'8f9085e19acfa005925237dc8daa93fd786e7efb9e3588ded7869d76a8dacc94'},
  shellnet:SHELLNET,
};
const cli=process.env.TVM_CLI||'tvm-cli';
async function getter(network,account,method,params,abi) {
  for (let attempt=0;attempt<3;attempt++) {
    try {
      const {stdout}=await exec(cli,['-j','--url',network.endpoint,'run',network.market+'::'+account,method,JSON.stringify(params),'--abi',path.join(root,abi)],{timeout:45000,maxBuffer:2**20});
      return JSON.parse(stdout);
    } catch (error) {if(attempt===2)throw error;await new Promise(resolve=>setTimeout(resolve,500));}
  }
}
const source=await readFile(path.join(root,'contracts/PredictionMarketV5.sol'),'utf8');
const names=new Map([...source.matchAll(/uint32 constant (CFG_\w+) = (\d+);/g)].map(m=>[Number(m[2]),m[1]]));
const baseKeys=[...names.keys()].filter(k=>k!==0 && k<=70);
// Monetary settings have separate SHELL and USDC slots (+1000 / +2000).
const keys=[...new Set([...baseKeys,...baseKeys.map(k=>k+1000),...baseKeys.map(k=>k+2000)])].sort((a,b)=>a-b);
const report={checkedAt:new Date().toISOString(),readOnly:true,configurationDifferences:[],exchangeDifferences:[],registrars:{},errors:[]};
try {
  const [main,shell]=await Promise.all(Object.values(networks).map(n=>getter(n,n.market,'getConfigs',{keys},'contracts/PredictionMarketV5.abi.json')));
  for (let i=0;i<keys.length;i++) if (BigInt(main.value0[i])!==BigInt(shell.value0[i])) {
    const key=keys[i],base=key%1000;
    report.configurationDifferences.push({key,name:names.get(base),token:key>=2000?'USDC':key>=1000?'SHELL':'NACKL/base',mainnet:BigInt(main.value0[i]).toString(),shellnet:BigInt(shell.value0[i]).toString()});
  }
  for (const [name,n] of Object.entries(networks)) {
    report.registrars[name]=await getter(n,n.market,'getWalletRegistrar',{},'contracts/PredictionMarketV5.abi.json');
  }
  for (const fromToken of [1,2,3]) for (const toToken of [1,2,3]) {
    if (fromToken===toToken) continue;
    const values=await Promise.all(Object.values(networks).map(n=>getter(n,n.exchange,'getPairConfig',{fromToken,toToken},'contracts/ExchangeVault5.abi.json')));
    for (const value of values) delete value.state_timestamp;
    if (JSON.stringify(values[0])!==JSON.stringify(values[1])) report.exchangeDifferences.push({fromToken,toToken,mainnet:values[0],shellnet:values[1]});
  }
} catch(e) {report.errors.push(e.message);}
console.log(JSON.stringify(report,null,2));
if (report.errors.length || report.configurationDifferences.length || report.exchangeDifferences.length) process.exitCode=1;
