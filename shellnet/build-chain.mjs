import {cp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {SHELLNET, substitutions, rewriteTree, assertIsolated} from './network.mjs';

const shellnet=path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const root=path.dirname(shellnet);
const site=path.resolve(process.env.SHELLNET_SITE_BUILD_DIR||path.join(shellnet,'.site-build'));
const source=path.join(root,'web','chain-core');
const work=path.join(tmpdir(),'4all-shellnet-chain-source');
const target=path.join(tmpdir(),'4all-shellnet-chain-target');
const pm=process.env.SHELLNET_PM_ADDRESS||'0:'+SHELLNET.market;
const dapp=process.env.SHELLNET_DAPP_ID||pm.slice(2);
const api=process.env.SHELLNET_PUBLIC_API_ORIGIN||'http://127.0.0.1:5183';
if (pm !== '0:'+SHELLNET.market || dapp !== SHELLNET.market) throw Error('SHELLNET_CONTRACT_CONTEXT');

await rm(work,{recursive:true,force:true});
await cp(source,work,{recursive:true});
await rewriteTree(path.join(work,'src'),substitutions({apiOrigin:api}));
await assertIsolated(path.join(work,'src'));

function run(command,args){const result=spawnSync(command,args,{cwd:work,stdio:'inherit'});if(result.error)throw result.error;if(result.status!==0)process.exit(result.status||1);}
run('cargo',['build','--locked','--manifest-path',path.join(work,'Cargo.toml'),'--target','wasm32-unknown-unknown','--release','--target-dir',target]);
const bindgen=path.join(root,'web','.tools','bin','wasm-bindgen');
await mkdir(path.join(site,'public','sdk'),{recursive:true});
run(bindgen,[path.join(target,'wasm32-unknown-unknown','release','fourall_web_chain.wasm'),'--target','web','--out-dir',path.join(site,'public','sdk'),'--out-name','fourall_web_chain']);
const js=await readFile(path.join(site,'public','sdk','fourall_web_chain.js'));
const wasm=await readFile(path.join(site,'public','sdk','fourall_web_chain_bg.wasm'));
const id=createHash('sha256').update(js).update(wasm).digest('hex').slice(0,20);
const engine=path.join(site,'public','engine',id);
await mkdir(engine,{recursive:true});
await writeFile(path.join(engine,'fourall_web_chain.js'),js);
await writeFile(path.join(engine,'fourall_web_chain_bg.wasm'),wasm);
await writeFile(path.join(site,'src/generated/engine.json'),JSON.stringify({module:`/engine/${id}/fourall_web_chain.js`,wasm:`/engine/${id}/fourall_web_chain_bg.wasm`})+'\n');
console.log(`Shellnet chain engine ${id}; PM ${pm}; Dapp ${dapp}`);
