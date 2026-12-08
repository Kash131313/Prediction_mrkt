import {readdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';

// One substitution table for the website, WASM engine and server services.
// Mainnet sources are read-only inputs; only isolated build copies are rewritten.
export const SHELLNET = Object.freeze({
  endpoint: 'https://shellnet.ackinacki.org',
  origin: 'https://shellnet.4all.website',
  market: 'ae3329f1900e938e36b6f02d87de66d706c1c7cac32b2b017766e12a49e4b58f',
  marketCodeHash: 'cb8e18cf95c749c0745099074d6b36a18c654645fff6d34ffef320b3a7dc2249',
  exchange: 'dba0ec98b9d28a5714b47fb3934a3a07ed7cf507f06badf0dd21024f904e879f',
  multisig: '2e79ba2232b0fda0b39b2b2e18e60214656cbba3a6ac67b3eff9d02de67a77b9',
  dappConfig: '31835614b3d35b6197d6373a03e7f7625cde0ec7aa1430cdbc2fabd4da3ac15a',
  // Verified using Mainnet getWalletRegistrar on 2026-12-08.
  walletInitialBalance: '1200000000',
});

export function substitutions({webOrigin=SHELLNET.origin, apiOrigin=SHELLNET.origin}={}) {
  for (const origin of [webOrigin, apiOrigin]) {
    const url = new URL(origin);
    if (url.origin !== origin || !['https:', 'http:'].includes(url.protocol)) throw Error('SHELLNET_ORIGIN');
    if (url.hostname !== 'shellnet.4all.website' && !['127.0.0.1', 'localhost'].includes(url.hostname)) throw Error('SHELLNET_ORIGIN');
  }
  return {
    '31571dd991c0487bf613fa2155b32fee2e2faa03cb3ce55dd846271b486d80d8': SHELLNET.market,
    'b8fee52735a958f8a741b424a461976daecb5e18b2690d060153ea91e8e5aa97': SHELLNET.exchange,
    'a70cf63c439bb2dd42966662b3a16727fa2d0e835a31283ebc95275a6da9754e': SHELLNET.multisig,
    '933e3c2264a228cc7ebe37f63a5e0e9cadae979e6f1726d28dfe577ff7cd993b': SHELLNET.dappConfig,
    'https://app.4all.website': webOrigin,
    'https://4all.website:8443': apiOrigin,
    'https://mainnet.ackinacki.org': SHELLNET.endpoint,
    '2d6ba363fafaf8863e5b83a56a649fbc5513cdd01f78c24e0a98b2052decc144': SHELLNET.marketCodeHash,
    '815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8': SHELLNET.market,
    '8f9085e19acfa005925237dc8daa93fd786e7efb9e3588ded7869d76a8dacc94': SHELLNET.exchange,
    'f244cc5952a19d4788ff03c74f2903bdbda4d02e15d66cdddedcb3971baf5782': SHELLNET.multisig,
    'fccfdb16671d207c2232e874c7e08d62d3feb78534ef5a019140d163d41b7b8e': SHELLNET.dappConfig,
  };
}

export function rewriteText(source, values=substitutions()) {
  let result = source;
  for (const [from,to] of Object.entries(values)) result=result.split(from).join(to);
  return result;
}

export function sourceFile(file) {
  return !file.split(path.sep).some(part => ['node_modules','target','.git','data'].includes(part))
    && !/(?:^|\/)(?:config\.json|\.env|[^/]*\.env|[^/]*\.keys\.json|[^/]*\.(?:hex|key|pem|p12)|[^/]*service-account[^/]*|[^/]*firebase-adminsdk[^/]*|[^/]*\.sqlite(?:-.*)?)$/.test(file);
}

export async function rewriteTree(directory, values=substitutions(), extension=/\.(rs|js|mjs|cjs|json|html|css|txt)$/) {
  for (const entry of await readdir(directory,{withFileTypes:true})) {
    if (['node_modules','target','.git'].includes(entry.name)) continue;
    const file=path.join(directory,entry.name);
    if (entry.isDirectory()) await rewriteTree(file,values,extension);
    else if (entry.isFile() && extension.test(entry.name)) {
      const source=await readFile(file,'utf8'), result=rewriteText(source,values);
      if (result!==source) await writeFile(file,result);
    }
  }
}

// Run on generated source trees before compiling. Test fixtures can contain
// historical snapshots; executable files must not retain Mainnet identifiers.
export async function assertIsolated(directory, extension=/\.(rs|js|mjs|cjs)$/) {
  for (const entry of await readdir(directory,{withFileTypes:true})) {
    if (['node_modules','target','.git','test','tests'].includes(entry.name)) continue;
    const file=path.join(directory,entry.name);
    if (entry.isDirectory()) await assertIsolated(file,extension);
    else if (entry.isFile() && extension.test(entry.name)) {
      const source=await readFile(file,'utf8');
      for (const from of Object.keys(substitutions())) {
        if (source.includes(from)) throw Error(`SHELLNET_MAINNET_REFERENCE: ${file}: ${from}`);
      }
      if (/[0-9a-f]{65}/.test(source) && source.includes(SHELLNET.dappConfig+'8')) throw Error(`SHELLNET_INVALID_ADDRESS: ${file}`);
    }
  }
}
