// Offline PM5 registration audit: synthetic keys/funds, saved accounts only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {activationMethods,withoutActivationMethods} from './pm5-activation-abi.mjs';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args=process.argv.slice(2);assert.equal(args.length,3,'Usage: node scripts/check_wallet_activation.mjs SNAPSHOT.boc CANDIDATE.tvc REPORT.json');
const [snapshot,candidate,reportPath]=args.map(p=>path.resolve(p));
const work=fs.mkdtempSync(path.join(os.tmpdir(),'astra-registration-'));
const probe=process.env.ASTRA_PM5_SNAPSHOT||path.join(process.env.CARGO_TARGET_DIR||path.join(root,'media-server/chain-push-watcher/target'),'debug/pm5_snapshot');
const cli=process.env.ASTRA_TVM_CLI||path.join(os.homedir(),'.local/bin/tvm-cli-3');
const abi=candidate.replace(/\.tvc$/,'.abi.json'),oldAbi=path.join(root,'contracts/PredictionMarketV5.abi.json');
const pnTvc=path.join(root,'media-server/chain-push-watcher/assets/PrivateNoteV3.tvc'),pnAbi=pnTvc.replace(/\.tvc$/,'.abi.json');
const run=(cmd,args)=>execFileSync(cmd,args,{cwd:work,encoding:'utf8',timeout:60000,maxBuffer:16*1024*1024});
const write=(label,value)=>{const out=path.join(work,label+'.json');fs.writeFileSync(out,JSON.stringify(value));return out;};
const inspect=(account,label)=>{const file=path.join(work,label+'.json');run(probe,['inspect',account,abi,file]);return JSON.parse(fs.readFileSync(file));};
const registrar=(account,label)=>{const file=path.join(work,label+'.json');run(probe,['registrar',account,abi,file]);return JSON.parse(fs.readFileSync(file));};
const funds=(account,label)=>{const file=path.join(work,label+'.json');run(probe,['funds',account,file]);return JSON.parse(fs.readFileSync(file));};
const publicKey=n=>crypto.createPublicKey(crypto.createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,n)]),format:'der',type:'pkcs8'})).export({format:'der',type:'spki'}).subarray(-32).toString('hex');
const pub=n=>'0x'+publicKey(n),rows=[];
const base=inspect(snapshot,'source-data');
// No live identity is used to sign. Preserve business maps to detect corruption.
base._pubkey=pub(1);delete base.extSlots['536870913'];base.config['57']='0';
const codeAccount=path.join(work,'candidate-code.boc');run(probe,['fixture-code',snapshot,candidate,codeAccount]);
const fixture=(label,overrides={})=>{const account=path.join(work,label+'.boc');run(probe,['fixture',codeAccount,abi,write(label+'-fields',{
 ...base,__fixture_native_balance:'1000000000000',__fixture_other_balances:{'1':'123456789','2':'234567890','3':'345678901','4':'456789012'},...overrides}),account]);return account;};
const codeFile=path.join(work,'pn-code.json');run(probe,['code',pnTvc,codeFile]);
const pnCode=JSON.parse(fs.readFileSync(codeFile)).newcode;
const config={registrarPubkey:pub(2),walletCode:pnCode,dailyLimit:'5',initialBalance:'50000000'};
const named={ownerPubkey:pub(3),walletName:'Audit_Alpha1'};
const lowerKey=n=>'0x'+crypto.createHash('sha256').update(n.toLowerCase()).digest('hex');
const allowedData=data=>Object.fromEntries(Object.entries(data).filter(([k])=>!['_timestamp','walletNameOwner','walletNamesByAddress','extSlots'].includes(k)));
const originalAbi=JSON.parse(fs.readFileSync(oldAbi)),candidateAbi=JSON.parse(fs.readFileSync(abi));
assert.deepEqual(candidateAbi.fields,originalAbi.fields);
for(const expected of activationMethods)assert.deepEqual(candidateAbi.functions.find(f=>f.name===expected.name),expected);
// The existing full upgrade audit verifies all other ABI sections as well.
withoutActivationMethods(candidateAbi);
let count=0;
function execute(account,method,input={},seed=1,clock=Date.now()) {
 const label=String(++count)+'-'+method, before=inspect(account,label+'-before'),tokens=funds(account,label+'-funds-before');
 const message=path.join(work,label+'.boc'),trace=path.join(work,label+'.log');
 run(probe,['message',account,abi,method,write(label+'-input',{...input,__fixture_key_seed:seed,__fixture_now_ms:clock}),message,'external']);
 let result;
 try {result=JSON.parse(run(cli,['--url','http://127.0.0.1:9','--json','debug','message',message,'--boc','--addr',account,'--update','--now',String(clock),'--decode_abi',abi,'-o',trace]));}
 catch(error){let envelope;try{envelope=JSON.parse(error.stdout);}catch{throw error;}
  if(error.status!==1||!Number.isInteger(envelope.Error?.exit_code)||!envelope.Error.message?.startsWith('Contract did not accept message'))throw error;
  result={description:{exit_code:envelope.Error.exit_code,accepted:false},messages:[]};}
 write(label+'-result',result);
 const after=inspect(account,label+'-after');
 const expectedData=allowedData(before);
 if (seed===1 && result.description.exit_code===0 && ((method==='configureWalletRegistrar' && BigInt(input.registrarPubkey)!==0n) || method==='setConfig')) {
  const key=method==='setConfig'?input.key:'63',value=method==='setConfig'?input.value:input.initialBalance;
  assert.equal(BigInt(after.config[key]),BigInt(value));expectedData.config={...expectedData.config,[key]:after.config[key]};
  const changed=method==='setConfig'||BigInt(before.config[key])!==BigInt(value);
  expectedData.configVersion=String(BigInt(before.configVersion)+(changed?1n:0n));
 }
 assert.deepEqual(allowedData(after),expectedData,'Registration cannot modify other market/business state');
 const nextTokens=funds(account,label+'-funds-after');for(const id of [1,2,3,4])assert.equal(nextTokens[id],tokens[id],'Registration cannot spend participant currencies');
 assert.ok(result.description.gas_usage===undefined||result.description.gas_usage<=150000);
 const outgoing=(result.messages||[]).filter(m=>m.Type==='internal message');
 for(const [i,m] of outgoing.entries()) {
  const file=path.join(work,label+'-out-'+i+'.b64'),out=path.join(work,label+'-deployment-'+i+'.json');fs.writeFileSync(file,m.Message_base64);
  run(probe,['deployment-message',file,pnAbi,out]);const decoded=JSON.parse(fs.readFileSync(out));
  assert.equal(decoded.noExtraCurrencies,true);assert.ok(BigInt(decoded.native)<=1000000000000n);
  assert.equal(decoded.method,'constructor');assert.equal(decoded.params.shellAmount,'0');
  assert.equal(decoded.params._predictionMarket,decoded.source);assert.equal(decoded.params.walletName,input.walletName);
  assert.equal(decoded.destination,'0:'+decoded.stateHash);assert.equal(decoded.bounce,true);
 }
 rows.push({method,signer:seed,exitCode:result.description.exit_code,accepted:result.description.accepted!==false,gas:result.description.gas_usage||0,outgoing:outgoing.length});
 return {result,before,after,outgoing,quota:registrar(account,label+'-quota'),trace:fs.readFileSync(trace,'utf8')};
}
const rejected=(trial,code)=>{assert.equal(trial.result.description.exit_code,code);assert.equal(trial.outgoing.length,0);assert.deepEqual(trial.after,trial.before);};
let a=fixture('disabled');rejected(execute(a,'activateNamedWallet',named,2),4064);assert.equal(registrar(a,'disabled-slot'),null);
for(const [overrides,code] of [[{registrarPubkey:pub(1)},4060],[{initialBalance:'1000000000001'},4062],[{initialBalance:'0'},4063]]) {
 a=fixture('bad-config-'+code);rejected(execute(a,'configureWalletRegistrar',{...config,...overrides}),code);
}
a=fixture('unauthorized');rejected(execute(a,'configureWalletRegistrar',config,2),100);
a=fixture('flow');assert.equal(execute(a,'configureWalletRegistrar',config).result.description.exit_code,0);
rejected(execute(a,'activateNamedWallet',named,1),4065);
let t=execute(a,'activateNamedWallet',named,2);assert.equal(t.result.description.exit_code,0);assert.equal(t.outgoing.length,1);assert.equal(t.quota.usedToday,'1');
const computed=path.join(work,'expected-pn.json');run(probe,['pn-address',publicKey(3),named.walletName,pnTvc,pnAbi,computed]);
const expected=JSON.parse(fs.readFileSync(computed)).address;
assert.equal(t.outgoing[0].Header.destination,expected,'PM5 factory must match the existing Rust/SDK PN3 address');
assert.equal(t.outgoing[0].Header.value,'50000000');assert.equal(t.after.walletNamesByAddress[expected],named.walletName);
assert.equal(t.after.walletNameOwner[lowerKey(named.walletName)],expected);
const registry={walletNameOwner:t.after.walletNameOwner,walletNamesByAddress:t.after.walletNamesByAddress};
t=execute(a,'activateNamedWallet',named,2);assert.equal(t.outgoing.length,0);assert.equal(t.quota.usedToday,'2');assert.deepEqual(t.after.walletNameOwner,registry.walletNameOwner);
// Failed accepted requests retain their consumed quota; no registration signal/funding.
for(const input of [{...named,ownerPubkey:pub(4)},{...named,walletName:'!bad'},{...named,ownerPubkey:'0'}]) {
 const before=registrar(a,'quota-before-'+count);t=execute(a,'activateNamedWallet',input,2);
 assert.equal(t.outgoing.length,0);assert.equal(BigInt(t.quota.usedToday),BigInt(before.usedToday)+1n);
 assert.deepEqual(t.after.walletNameOwner,registry.walletNameOwner);assert.deepEqual(t.after.walletNamesByAddress,registry.walletNamesByAddress);
 assert.ok(t.trace.includes('THROW')||t.trace.includes('exception'),'Invalid delegated request must fail after quota reservation');
}
rejected(execute(a,'activateNamedWallet',{...named,walletName:'Audit_Beta2'},2),4066);
// Key rotation and disable/re-enable must not reset today's consumed requests.
t=execute(a,'configureWalletRegistrar',{...config,registrarPubkey:pub(4)});assert.equal(t.result.description.exit_code,0);assert.equal(t.quota.registrarPubkey,pub(4));assert.equal(t.quota.usedToday,'5');
t=execute(a,'configureWalletRegistrar',{...config,registrarPubkey:'0',dailyLimit:'0',initialBalance:'0'});assert.equal(t.result.description.exit_code,0);assert.equal(BigInt(t.quota.registrarPubkey),0n);assert.equal(t.quota.usedToday,'5');rejected(execute(a,'activateNamedWallet',named,2),4065);
t=execute(a,'configureWalletRegistrar',config);assert.equal(t.result.description.exit_code,0);assert.equal(t.quota.registrarPubkey,pub(2));assert.equal(t.quota.usedToday,'5');rejected(execute(a,'retryNamedWalletActivation',named,2),4067);
const tomorrow=(Math.floor(Date.now()/86400000)+1)*86400000+10000;
t=execute(a,'activateNamedWallet',{...named,walletName:'Audit_Beta2'},2,tomorrow);assert.equal(t.outgoing.length,1);assert.equal(t.quota.usedToday,'1');assert.equal(t.quota.quotaDay,String(Math.floor(tomorrow/86400000)));
// Unlimited policy has no day-wide admission ceiling and counts beyond 20.
a=fixture('unlimited');execute(a,'configureWalletRegistrar',{...config,dailyLimit:'0'});
for(let i=0;i<26;i++){
 t=execute(a,'activateNamedWallet',{...named,walletName:'Audit_Many_'+i},2);
 assert.equal(t.outgoing.length,1);assert.equal(t.quota.usedToday,String(i+1));
}
// Existing admin field changes the very next funding action.
t=execute(a,'setConfig',{key:'63',value:'200000000'});
assert.equal(BigInt(t.after.config['63']),200000000n);
t=execute(a,'activateNamedWallet',{...named,walletName:'Audit_AdminBalance'},2);
assert.equal(t.outgoing[0].Header.value,'200000000');
execute(a,'setConfig',{key:'63',value:'50000000'});
// Ручной повтор и обходные пути создания отключены (версия 11): частичного состояния нет.
a=fixture('retry');execute(a,'configureWalletRegistrar',config);
rejected(execute(a,'retryNamedWalletActivation',named,2),4067);
t=execute(a,'activateNamedWallet',named,2);assert.equal(t.outgoing.length,1);assert.equal(t.outgoing[0].Header.destination,expected);assert.equal(t.quota.usedToday,'1');
rejected(execute(a,'retryNamedWalletActivation',named,2),4067);
rejected(execute(a,'deployNamedWallet',{stateInit:pnCode,initialBalance:'1',payload:pnCode,walletName:'Audit_Owner1'},1),4067);
rejected(execute(a,'deployNamedWalletWithDefaultBalance',{stateInit:pnCode,payload:pnCode,walletName:'Audit_Owner2'},1),4067);
// Execute the actual emitted constructor on a synthetic uninitialized recipient.
const deployment=path.join(work,'recipient.b64'),recipient=path.join(work,'recipient.boc'),incoming=path.join(work,'recipient-message.boc');
fs.writeFileSync(deployment,t.outgoing[0].Message_base64);
run(probe,['deployment-recipient',deployment,recipient,incoming]);
const child=JSON.parse(run(cli,['--url','http://127.0.0.1:9','--json','debug','message',incoming,'--boc','--addr',recipient,'--update','--decode_abi',pnAbi,'-o',path.join(work,'recipient.log')]));
assert.equal(child.description.exit_code,0);assert.ok(fs.readFileSync(path.join(work,'recipient.log'),'utf8').includes('success=true, err_code=0'));
const recipientData=path.join(work,'recipient-data.json');run(probe,['inspect',recipient,pnAbi,recipientData]);
const initialized=JSON.parse(fs.readFileSync(recipientData));
assert.equal(initialized._pubkey,pub(3));assert.equal(initialized._ownerPubkey,pub(3));assert.equal(initialized._constructorFlag,true);
assert.equal(initialized._walletNameHash,'0x'+crypto.createHash('sha256').update(named.walletName).digest('hex'));
assert.equal(initialized.predictionMarket,t.outgoing[0].Header.source);
// Lack of native resources consumes a request but schedules no action or name.
const configured=inspect(a,'configured-for-resource-test');
let low=fixture('low-resources',{...configured,__fixture_native_balance:'100000000'});
let resource=execute(low,'activateNamedWallet',{...named,walletName:'Audit_NoFunds'},2);
assert.equal(resource.outgoing.length,0);assert.equal(resource.quota.usedToday,'2');
assert.deepEqual(resource.after.walletNameOwner,configured.walletNameOwner);
assert.ok(resource.trace.includes('4069'),'Resource shortage must fail before outbound actions');
// Valid names at both boundaries retain the previous deterministic address.
for(const name of ['Ab3','ABCDEFGHIJKLMNOPQRST']) {
 const test=fixture('name-'+name);execute(test,'configureWalletRegistrar',config);
 const first=execute(test,'activateNamedWallet',{...named,walletName:name},2);
 assert.equal(first.outgoing.length,1);
 const file=path.join(work,'address-'+name+'.json');run(probe,['pn-address',publicKey(3),name,pnTvc,pnAbi,file]);
 assert.equal(first.outgoing[0].Header.destination,JSON.parse(fs.readFileSync(file)).address);
}
// ── Версия 11 (20.11.2026): имя без учёта регистра ─────────────────────────────
// Локальный запуск геттеров в tvm-cli-3 не принимает адрес копии; поиск сверяем по реестру:
// ключ — sha256 имени маленькими буквами (тот же _nameKey, что в getAddressByWalletName).
const resolve=(state,name)=>state.walletNameOwner[lowerKey(name)];
const sameExcept=(x,y,keys)=>{const strip=d=>Object.fromEntries(Object.entries(d).filter(([k])=>!keys.includes(k)));assert.deepEqual(strip(y),strip(x));};
let c=fixture('case');execute(c,'configureWalletRegistrar',config);
t=execute(c,'activateNamedWallet',named,2);assert.equal(t.outgoing.length,1);const alpha=t.outgoing[0].Header.destination;
assert.equal(t.after.walletNameOwner[lowerKey(named.walletName)],alpha);
for(const input of [{...named,ownerPubkey:pub(4),walletName:'audit_alpha1'},{...named,walletName:'AUDIT_ALPHA1'}]) {
 const before=inspect(c,'case-before-'+count);t=execute(c,'activateNamedWallet',input,2);
 assert.equal(t.outgoing.length,0,'Имя в другом регистре занято');assert.ok(t.trace.includes('114'));
 assert.deepEqual(t.after.walletNameOwner,before.walletNameOwner);assert.deepEqual(t.after.walletNamesByAddress,before.walletNamesByAddress);
}
{const state=inspect(c,'case-registry');assert.equal(resolve(state,'audit_ALPHA1'),alpha);assert.equal(resolve(state,'Audit_Free9'),undefined);}
// ── Версия 11: сорвавшееся создание кошелька возвращается и снимает имя ─────────
function bounce(account,deploy,mode,label) {
 const file=path.join(work,label+'.b64'),msg=path.join(work,label+'-bounce.boc');fs.writeFileSync(file,deploy);run(probe,['bounce',file,mode,msg]);
 const before=inspect(account,label+'-before'),q0=registrar(account,label+'-q0');
 const result=JSON.parse(run(cli,['--url','http://127.0.0.1:9','--json','debug','message',msg,'--boc','--addr',account,'--update','--decode_abi',abi,'-o',path.join(work,label+'.log')]));
 rows.push({method:'bounce-'+mode,signer:0,exitCode:result.description.exit_code,accepted:true,gas:result.description.gas_usage||0,outgoing:(result.messages||[]).length});
 return {result,before,after:inspect(account,label+'-after'),q0,q1:registrar(account,label+'-q1')};
}
for(const mode of ['short','full']) {
 const b=fixture('bounce-'+mode);execute(b,'configureWalletRegistrar',config);
 const act=execute(b,'activateNamedWallet',named,2),wallet=act.outgoing[0].Header.destination;
 const r=bounce(b,act.outgoing[0].Message_base64,mode,'bounce-'+mode);
 assert.equal(r.result.description.exit_code,0);
 assert.equal(r.before.walletNamesByAddress[wallet],named.walletName);
 assert.equal(r.after.walletNamesByAddress[wallet],undefined,'Имя снято (адрес → имя)');
 assert.equal(r.after.walletNameOwner[lowerKey(named.walletName)],undefined,'Имя снято (имя → адрес)');
 assert.equal(r.q1.usedToday,String(BigInt(r.q0.usedToday)-1n),'Неудачная попытка не съедает лимит');
 assert.equal((r.result.messages||[]).filter(m=>m.Type==='internal message').length,0,'Откат ничего не отправляет');
 sameExcept(r.before,r.after,['_timestamp','walletNameOwner','walletNamesByAddress','extSlots']);
 const again=execute(b,'activateNamedWallet',named,2);
 assert.equal(again.outgoing.length,1,'После отката ту же активацию можно повторить');assert.equal(again.outgoing[0].Header.destination,wallet);
}
for(const mode of ['other','empty']) {
 const b=fixture('bounce-'+mode);execute(b,'configureWalletRegistrar',config);
 const act=execute(b,'activateNamedWallet',named,2);
 const r=bounce(b,act.outgoing[0].Message_base64,mode,'bounce-'+mode);
 assert.equal(r.result.description.exit_code,0);
 sameExcept(r.before,r.after,['_timestamp']);assert.deepEqual(r.q1,r.q0,'Чужой возврат ничего не меняет');
}
// ── Версия 11: обновление 10 → 11 на настоящих данных (21 имя) ────────────────────
{
 const live=path.join(work,'upgrade-live.boc');
 run(probe,['fixture',snapshot,oldAbi,write('upgrade-fields',{...base,__fixture_native_balance:'1000000000000',__fixture_other_balances:{'1':'123456789','2':'234567890','3':'345678901','4':'456789012'}}),live]);
 const before=JSON.parse(fs.readFileSync((()=>{const f=path.join(work,'upgrade-before.json');run(probe,['inspect',live,oldAbi,f]);return f;})()));
 const codeOut=path.join(work,'candidate-newcode.json');run(probe,['code',candidate,codeOut]);
 const msg=path.join(work,'upgrade.boc');
 run(probe,['message',live,oldAbi,'upgradeCodeWithMigration',write('upgrade-input',{...JSON.parse(fs.readFileSync(codeOut)),__fixture_key_seed:1}),msg,'external']);
 const result=JSON.parse(run(cli,['--url','http://127.0.0.1:9','--json','debug','message',msg,'--boc','--addr',live,'--update','--decode_abi',oldAbi,'-o',path.join(work,'upgrade.log')]));
 rows.push({method:'upgradeCodeWithMigration',signer:1,exitCode:result.description.exit_code,accepted:true,gas:result.description.gas_usage||0,outgoing:(result.messages||[]).length});
 assert.equal(result.description.exit_code,0,'Обновление прошло');
 const after=inspect(live,'upgrade-after');
 assert.equal(Number(after.codeVersion),Number(before.codeVersion)+1);
 sameExcept(before,after,['_timestamp','walletNameOwner','codeVersion']);
 const names=Object.entries(before.walletNamesByAddress);
 assert.ok(names.length>=21,'В копии не меньше 21 настоящего имени');
 assert.deepEqual(after.walletNameOwner,Object.fromEntries(names.map(([addr,n])=>[lowerKey(n),addr])),'Реестр пересобран по маленьким буквам');
 for(const [addr,n] of names) for(const v of [n,n.toLowerCase(),n.toUpperCase()]) assert.equal(resolve(after,v),addr,'Находится в любом регистре: '+v);
 execute(live,'configureWalletRegistrar',config);
 for(const [,n] of names.slice(0,3)) {
  t=execute(live,'activateNamedWallet',{ownerPubkey:pub(3),walletName:n.toUpperCase()===n?n.toLowerCase():n.toUpperCase()},2);
  assert.equal(t.outgoing.length,0,'Двойник настоящего имени не создаётся: '+n);assert.ok(t.trace.includes('114'));
 }
}
// A registrar has no owner/admin/reserve-transfer authority.
for(const [method,input] of [['setConfig',{key:'59',value:'1'}],['upgradeCode',{newcode:pnCode}],['prefundNote',{dest:expected,shellAmount:'1'}]]) rejected(execute(a,method,input,2),100);
const report={date:new Date().toISOString(),work,checks:rows.length,rows,constructorSimulated:true,executions:rows.length+1,storageFieldsUnchanged:true,participantCurrenciesUnchanged:true,samePnAddress:true,networkUsed:false,
 limitations:'Offline default VM configuration and saved public Account, synthetic balances and public fixture keys. Real DappConfig credit, credit exhaustion and live recipient execution require final checks; the emitted PN3 constructor is simulated offline; resource shortages are rejected before outbound actions; no activation service/client submission or mainnet deployment.'};
fs.writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({checks:rows.length,work,reportPath}));
