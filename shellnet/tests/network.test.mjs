import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {SHELLNET, substitutions, rewriteText, rewriteTree, assertIsolated, sourceFile} from '../network.mjs';

test('all deployed account IDs have exactly 64 hex digits',()=>{
  for (const key of ['market','exchange','multisig','dappConfig']) assert.match(SHELLNET[key],/^[0-9a-f]{64}$/);
  assert.equal(SHELLNET.walletInitialBalance,'1200000000');
});

test('SDK3 and legacy addresses preserve their format without trailing digits',()=>{
  const old='fccfdb16671d207c2232e874c7e08d62d3feb78534ef5a019140d163d41b7b8e';
  assert.equal(rewriteText(`0:${old} ${old}::${old}`),`0:${SHELLNET.dappConfig} ${SHELLNET.dappConfig}::${SHELLNET.dappConfig}`);
  assert.throws(()=>substitutions({apiOrigin:'https://4all.website:8443'}),/SHELLNET_ORIGIN/);
});

test('rewrite covers all Rust modules, including exchange and admin modules',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'shellnet-network-test-'));
  try {
    const files=['native_exchange.rs','generated/admin-addresses.rs','generated/admin-notification-read.rs'];
    const sources=['0:8f9085e19acfa005925237dc8daa93fd786e7efb9e3588ded7869d76a8dacc94','0:f244cc5952a19d4788ff03c74f2903bdbda4d02e15d66cdddedcb3971baf5782','0:fccfdb16671d207c2232e874c7e08d62d3feb78534ef5a019140d163d41b7b8e'];
    for (let i=0;i<files.length;i++) {await mkdir(path.dirname(path.join(dir,files[i])),{recursive:true});await writeFile(path.join(dir,files[i]),sources[i]);}
    await assert.rejects(assertIsolated(dir),/SHELLNET_MAINNET_REFERENCE/);
    await rewriteTree(dir);
    await assertIsolated(dir);
    for (let i=0;i<files.length;i++) assert.equal(await readFile(path.join(dir,files[i]),'utf8'),'0:'+SHELLNET[['exchange','multisig','dappConfig'][i]]);
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('isolated builds never copy keys, live databases or registrar config',()=>{
  for (const file of ['/src/wallet-registrar/config.json','/src/owner.keys.json','/src/registrar.hex','/src/.env','/src/production.env','/src/openai.key','/src/tls.pem','/src/data/requests.sqlite','/src/target/debug/foo']) assert.equal(sourceFile(file),false,file);
  for (const file of ['/src/server.js','/src/registrar-config.example.json']) assert.equal(sourceFile(file),true,file);
});
