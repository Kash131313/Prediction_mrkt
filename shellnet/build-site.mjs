import {cp, mkdir, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {SHELLNET, substitutions, rewriteTree, assertIsolated} from './network.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const shellnet=path.dirname(fileURLToPath(import.meta.url));
const source=path.join(root,'web');
const out=path.join(root,'shellnet','.site-build');
const publicWebOrigin=process.env.SHELLNET_PUBLIC_WEB_ORIGIN||'http://127.0.0.1:5182';
const publicApiOrigin=process.env.SHELLNET_PUBLIC_API_ORIGIN||'http://127.0.0.1:5183';
const values=substitutions({webOrigin:publicWebOrigin,apiOrigin:publicApiOrigin});
await rm(out,{recursive:true,force:true}); await mkdir(out,{recursive:true});
// The API runtime imports server-side event readers from this same isolated
// build. Keep it beside the copied web source so the Shellnet server never
// falls back to the Mainnet web directory.
for(const name of ['src','public','server','index.html','app.html','package.json','package-lock.json','vite.config.js']) await cp(path.join(source,name),path.join(out,name),{recursive:true});
await symlink(path.join(source,'node_modules'),path.join(out,'node_modules'),'dir');
await rewriteTree(out,values);
await cp(path.join(out,'server','market-keeper.mjs'),path.join(out,'server','market-keeper-shellnet.mjs'));
await assertIsolated(path.join(out,'src'));
await assertIsolated(path.join(out,'server'));
await new Promise((resolve,reject)=>{const p=spawn(process.execPath,[path.join(shellnet,'build-chain.mjs')],{cwd:root,env:{...process.env,SHELLNET_SITE_BUILD_DIR:out,SHELLNET_PUBLIC_API_ORIGIN:publicApiOrigin,SHELLNET_PM_ADDRESS:'0:'+SHELLNET.market,SHELLNET_DAPP_ID:SHELLNET.market},stdio:'inherit'});p.on('exit',c=>c===0?resolve():reject(new Error(`CHAIN_BUILD_${c}`)));p.on('error',reject);});
await new Promise((resolve,reject)=>{const p=spawn(path.join(out,'node_modules','.bin','vite'),['build'],{cwd:out,stdio:'inherit'});p.on('exit',c=>c===0?resolve():reject(new Error(`SITE_BUILD_${c}`)));});
console.log(`Shellnet site built at ${path.join(out,'dist')}`);
