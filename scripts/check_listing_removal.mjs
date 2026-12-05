// Offline TVM regression: compile the actual PM5 removal function in a small harness.
// Only debug deploy --init_balance: ephemeral simulation, no wallet files or sending.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sourcePath=process.argv[2] || path.join(root,'contracts/PredictionMarketV5.sol');
const source=fs.readFileSync(sourcePath,'utf8');
function functionSource(name) {
  const start=source.indexOf(`    function ${name}(`);
  assert.ok(start>=0,`Missing ${name}`);
  const brace=source.indexOf('{',start);let depth=1,end=brace+1;
  while(depth && end<source.length) {if(source[end]==='{')depth++;if(source[end]==='}')depth--;end++;}
  assert.equal(depth,0);return source.slice(start,end);
}
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'astra-listing-regression-'));
const cli=process.env.ASTRA_TVM_CLI || path.join(os.homedir(),'.local/bin/tvm-cli-3');
try {
  const harness=`pragma ever-solidity >= 0.64.0;
pragma AbiHeader expire;
pragma AbiHeader pubkey;
contract ListingRemovalRegression {
    uint64 public activeListingCount;
    mapping(uint64=>uint64) public activeListingByIndex;
    mapping(uint64=>uint64) public activeListingIndex;
    constructor(uint64[] ids,uint64[] removals,uint64[] expected) public {
        tvm.accept();
        for (uint64 id : ids) {
            activeListingByIndex[activeListingCount]=id;
            activeListingIndex[id]=activeListingCount;
            activeListingCount++;
        }
        for (uint64 id : removals) {_removeActiveListing(id);}
        require(activeListingCount==expected.length,901);
        for (uint64 id : expected) {
            require(activeListingIndex.exists(id),902);
            uint64 index=activeListingIndex[id];
            require(index<activeListingCount && activeListingByIndex[index]==id,903);
        }
        for (uint64 removed : removals) {require(!activeListingIndex.exists(removed),904);}

    }
${functionSource('_removeActiveListing')}
}
`;
  fs.writeFileSync(path.join(scratch,'ListingRemovalRegression.sol'),harness);
  execFileSync(path.join(root,'tools/sold'),['--tvm-version','gosh','ListingRemovalRegression.sol'],{cwd:scratch,stdio:'pipe'});
  const cases=[
    [[101,202,303],[202,202]], // _syncEvent removes it, cleanup attempts it again.
    [[101,202,303],[101,101]], // A real index zero must remain removable.
    [[101,202,303],[303,303]],
    [[101,202,303],[999]],
    [[101,202,303],[202,303,202]],
    [[101],[101,101]],
    [[],[999]],
    [[101,202,303],[303,101,202,101]],
  ];
  for(const [ids,removals] of cases) {
    const expected=ids.filter(id=>!removals.includes(id));
    const params={ids:ids.map(String),removals:removals.map(String),expected:expected.map(String)};
    const output=execFileSync(cli,['--url','http://127.0.0.1:9','--json','debug','deploy','--init_balance',
      path.join(scratch,'ListingRemovalRegression.tvc'),JSON.stringify(params),
      '--abi',path.join(scratch,'ListingRemovalRegression.abi.json')],{cwd:scratch,encoding:'utf8',timeout:30000});
    const execution=JSON.parse(output);
    assert.equal(execution.description?.exit_code,0,`TVM rejected removals ${removals}: ${output}`);
    console.log(`PASS: [${ids}] minus [${removals}] -> [${expected}]`);
  }
  console.log(`PASS: ${cases.length} offline TVM cases, source ${sourcePath}`);
} finally {fs.rmSync(scratch,{recursive:true,force:true});}
