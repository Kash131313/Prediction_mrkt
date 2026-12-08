import {cp, mkdir, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {SHELLNET, rewriteTree, assertIsolated, sourceFile} from './network.mjs';

const shellnet=path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const root=path.dirname(shellnet);
const source=path.join(root,'media-server');
const out=path.join(shellnet,'.server-runtime');
await rm(out,{recursive:true,force:true});
await mkdir(out,{recursive:true});
await cp(source,out,{recursive:true,filter:sourceFile});
await rm(path.join(out,'node_modules'),{recursive:true,force:true});
await symlink(path.join(source,'node_modules'),path.join(out,'node_modules'),'dir');
const file=path.join(out,'server.js');
let s=await readFile(file,'utf8');
s=s.replace("const MAINNET_URL    = 'https://mainnet.ackinacki.org';","const MAINNET_URL    = process.env.BLOCKCHAIN_URL || 'https://shellnet.ackinacki.org';")
 .replace("const PM_DAPP_ID     = '815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8';","const PM_DAPP_ID     = process.env.PM_DAPP_ID || '31571dd991c0487bf613fa2155b32fee2e2faa03cb3ce55dd846271b486d80d8';")
 .replace("const EXCHANGE_ACCOUNT_ID = '8f9085e19acfa005925237dc8daa93fd786e7efb9e3588ded7869d76a8dacc94';","const EXCHANGE_ACCOUNT_ID = process.env.EXCHANGE_ACCOUNT_ID || 'b8fee52735a958f8a741b424a461976daecb5e18b2690d060153ea91e8e5aa97';")
 .replace("const financialArchive = createFinancialArchive({\n  file: path.join('/srv/media/financial-archive', 'archive.sqlite'),","const financialArchive = createFinancialArchive({\n  file: process.env.FINANCIAL_ARCHIVE_FILE || path.join('/private/tmp/4all-shellnet-data/financial-archive', 'archive.sqlite'),")
 .replace("origin: process.env.PUSH_PUBLIC_ORIGIN,","origin: process.env.PUSH_PUBLIC_ORIGIN || 'https://shellnet.4all.website',")
 .replace("const WEB_RUNTIME_DIR=process.env.WEB_RUNTIME_DIR||path.resolve(__dirname,'../web');","const WEB_RUNTIME_DIR=process.env.WEB_RUNTIME_DIR||path.resolve(__dirname,'../.site-build');")
 .replace("  contracts: [PM_DAPP_ID+'::f244cc5952a19d4788ff03c74f2903bdbda4d02e15d66cdddedcb3971baf5782',PM_DAPP_ID+'::fccfdb16671d207c2232e874c7e08d62d3feb78534ef5a019140d163d41b7b8e',PM_DAPP_ID+'::'+PM_DAPP_ID, PM_DAPP_ID+'::8f9085e19acfa005925237dc8daa93fd786e7efb9e3588ded7869d76a8dacc94'],","  contracts: [PM_DAPP_ID+'::a70cf63c439bb2dd42966662b3a16727fa2d0e835a31283ebc95275a6da9754e',PM_DAPP_ID+'::933e3c2264a228cc7ebe37f63a5e0e9cadae979e6f1726d28dfe577ff7cd993b',PM_DAPP_ID+'::'+PM_DAPP_ID, PM_DAPP_ID+'::'+EXCHANGE_ACCOUNT_ID],");
// The Multisig belongs to its own Dapp ID, unlike PM5-S children.
s=s.replace("PM_DAPP_ID+'::a70cf63c439bb2dd42966662b3a16727fa2d0e835a31283ebc95275a6da9754e'",JSON.stringify(SHELLNET.multisig+'::'+SHELLNET.multisig));
await writeFile(file,s);
await rewriteTree(out);
const historyFile=path.join(out,'archive-history-api.js');
let history=await readFile(historyFile,'utf8');
history=history.replace("const platform=new Set([dapp+'::'+dapp,", "const platform=new Set(["+JSON.stringify(SHELLNET.multisig+'::'+SHELLNET.multisig)+",dapp+'::'+dapp,");
history=history.replace("'"+SHELLNET.multisig+"',",'');
await writeFile(historyFile,history);
await assertIsolated(out);
console.log(`Shellnet server runtime built at ${out}`);
