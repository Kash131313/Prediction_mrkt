import {cp, mkdir, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {substitutions, rewriteTree, rewriteText, assertIsolated, sourceFile} from './network.mjs';

const shellnet=path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const root=path.dirname(shellnet);
const site=path.join(shellnet,'.site-build');
const chain=path.join(shellnet,'.chain-runtime');
const registrar=path.join(shellnet,'.registrar-runtime');
const replace=substitutions();
await rm(chain,{recursive:true,force:true}); await cp(path.join(root,'media-server','chain-push-watcher'),chain,{recursive:true,filter:sourceFile}); await rewriteTree(chain,replace); await assertIsolated(path.join(chain,'src')); await cp(path.join(shellnet,'contracts','PredictionMarketV5Shellnet.abi.json'),path.join(chain,'assets','PredictionMarketV5.abi.json'));
await mkdir(path.join(shellnet,'wallet-registrar'),{recursive:true});
await cp(path.join(root,'media-server','wallet-registrar','activation-abi.json'),path.join(shellnet,'wallet-registrar','activation-abi.json'));
await rm(registrar,{recursive:true,force:true}); await cp(path.join(root,'media-server','wallet-registrar'),registrar,{recursive:true,filter:sourceFile});
const keeper=path.join(site,'server','market-keeper-shellnet.mjs'); await mkdir(path.dirname(keeper),{recursive:true}); const k=rewriteText(await readFile(path.join(root,'web','server','market-keeper.mjs'),'utf8'),replace); await writeFile(keeper,k);
console.log(`Shellnet services prepared: ${chain}, ${registrar}, ${keeper}`);
