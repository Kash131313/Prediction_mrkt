// Run every browser test using public, fictional fixtures. No private snapshot needed.
import {readdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const files=(await readdir(new URL('../tests/',import.meta.url))).filter(f=>f.endsWith('.test.mjs')).sort();
console.log(`Public source suite: all ${files.length} test files; synthetic PM5 fixture, no historical snapshot exclusions.`);
const result=spawnSync(process.execPath,['--test','--test-concurrency=2',...files.map(f=>'tests/'+f)],{cwd:root,stdio:'inherit'});
if(result.error)throw result.error;
process.exitCode=result.status??1;
