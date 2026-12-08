// Public source verification. Full owner-side checks remain `npm test`.
// The historical Mainnet snapshot is private operator data, never downloaded here.
import {readdir, readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const files=(await readdir(new URL('../tests/',import.meta.url))).filter(f=>f.endsWith('.test.mjs')).sort();
const selected=[], historical=[];
for (const name of files) {
  const source=await readFile(new URL('../tests/'+name,import.meta.url),'utf8');
  (source.includes('public-market-snapshot.json')?historical:selected).push('tests/'+name);
}
console.log(`Public source suite: ${selected.length} test files.`);
console.log('Historical snapshot-dependent files are outside this public suite:');
for (const file of historical) console.log('  '+file);
console.log('For the complete suite, provision your authorized local historical fixture and run npm test.');
const result=spawnSync(process.execPath,['--test','--test-concurrency=2',...selected],{cwd:root,stdio:'inherit'});
if(result.error) throw result.error;
process.exitCode=result.status??1;
