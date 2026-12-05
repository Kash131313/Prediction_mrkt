import {readFile,readdir,lstat,mkdir,copyFile,writeFile} from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../../',import.meta.url)),web=path.join(root,'web'),hash=s=>createHash('sha256').update(s).digest('hex');
const sw=await readFile(path.join(web,'dist/sw.js'),'utf8'),version=sw.match(/const VERSION = "([a-f0-9]{20})";/)?.[1];if(!version)throw Error('BUILD_REQUIRED');
const releaseRoot=path.join(web,'release');await mkdir(releaseRoot,{recursive:true});const output=path.join(releaseRoot,'4all-web-'+version+'-'+Date.now());await mkdir(output,{recursive:false});const manifest=[];
async function copy(from,to){const stat=await lstat(from);if(stat.isSymbolicLink())throw Error('RELEASE_SYMLINK');if(stat.isDirectory()){await mkdir(to,{recursive:true});for(const name of(await readdir(from)).sort())await copy(path.join(from,name),path.join(to,name));}else{await mkdir(path.dirname(to),{recursive:true});await copyFile(from,to);const bytes=await readFile(to);manifest.push({path:path.relative(output,to).split(path.sep).join('/'),size:bytes.length,sha256:hash(bytes)});}}
await copy(path.join(web,'dist'),path.join(output,'static'));
for(const relative of ['package.json','package-lock.json','server','src/core','src/generated','src/config.js','public/sdk'])await copy(path.join(web,relative),path.join(output,'runtime/web',relative));
for(const name of ['server.js','financial-archive.js','push-registry.js','archive-history-api.js','admin-notifications.js','agent-broker.js','agent-operations.json','market-events-api.js','financial-archive-worker.js'])await copy(path.join(root,'media-server',name),path.join(output,'server-overlay',name));
for(const name of ['app.nginx.conf','wallet-registrar.nginx.conf'])await copy(path.join(web,'deploy',name),path.join(output,'deploy',name));
await writeFile(path.join(output,'manifest.json'),JSON.stringify({version,builtAt:new Date().toISOString(),files:manifest},null,2)+'\n');
process.stdout.write(path.relative(root,output)+'\n');
