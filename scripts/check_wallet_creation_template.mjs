// Execute the actual deployed PM5 factory and the current PN3 constructor offline.
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {execFileSync} from 'node:child_process';
const root=process.cwd(),target=process.env.CARGO_TARGET_DIR||'/private/tmp/astra-notifications-n02-target';
const probe=path.join(target,'debug/pm5_snapshot'),runner=path.join(target,'debug/wallet-resource-probe');
const snapshot=path.resolve(process.argv[2]),report=path.resolve(process.argv[3]);
const work=fs.mkdtempSync(path.join(os.tmpdir(),'astra-creation-template-'));
const abi=path.join(root,'contracts/PredictionMarketV5.abi.json'),pnAbi=path.join(root,'media-server/chain-push-watcher/assets/PrivateNoteV3.abi.json');
const old=path.join(root,'media-server/chain-push-watcher/assets/PrivateNoteV3.tvc'),current=path.join(root,'media-server/chain-push-watcher/assets/PrivateNoteV3-resource.tvc');
const run=(bin,args)=>execFileSync(bin,args,{encoding:'utf8',timeout:60000,maxBuffer:8*1024*1024});
let n=0;const write=(label,v)=>{const file=path.join(work,label+'.json');fs.writeFileSync(file,JSON.stringify(v));return file;};
const read=(account,abi)=>{const f=path.join(work,'data-'+n+++'.json');run(probe,['inspect',account,abi,f]);return JSON.parse(fs.readFileSync(f));};
const pub=seed=>crypto.createPublicKey(crypto.createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,seed)]),format:'der',type:'pkcs8'})).export({format:'der',type:'spki'}).subarray(-32).toString('hex');
const seed=read(snapshot,abi);seed._pubkey='0x'+pub(1);seed.config['57']='0';
const account=path.join(work,'pm5.boc');run(probe,['fixture',snapshot,abi,write('synthetic-pm5',{...seed,__fixture_native_balance:'1000000000000'}),account]);
const codes={};for(const [name,file]of [['old',old],['current',current]]){const out=path.join(work,name+'-code.json');run(probe,['code',file,out]);codes[name]=JSON.parse(fs.readFileSync(out)).newcode;}
const rows=[];const execute=(account,abi,method,input,owner=1,credit='10000000000')=>{
 const f=path.join(work,'msg-'+n+++'.boc'),now=Date.now();run(probe,['message',account,abi,method,write('input-'+n,{...input,__fixture_key_seed:owner,__fixture_now_ms:now}),f,'external']);
 const r=JSON.parse(run(runner,[account,f,credit,String(Math.floor(now/1000))]));rows.push({method,owner,compute:r.compute,action:r.action,aborted:r.aborted,minted:r.minted});return r;
};
const success=r=>{assert.equal(r.compute,0,JSON.stringify(r));assert.equal(r.action,0,JSON.stringify(r));assert.equal(r.aborted,false);};
const config=code=>({registrarPubkey:'0x'+pub(2),walletCode:code,dailyLimit:'0',initialBalance:BigInt(seed.config['63']).toString()});
const before=read(account,abi);success(execute(account,abi,'configureWalletRegistrar',config(codes.current)));
const after=read(account,abi);for(const k of Object.keys(before))if(!['_timestamp','extSlots'].includes(k))assert.deepEqual(after[k],before[k],k);
const slots={...before.extSlots,'536870913':after.extSlots['536870913']};assert.deepEqual(after.extSlots,slots);
const wallet={ownerPubkey:'0x'+pub(3),walletName:'NewTemplateFixture'};
const r=execute(account,abi,'activateNamedWallet',wallet,2);success(r);assert.equal(r.outgoing.length,1);
const expected=path.join(work,'address.json');run(probe,['pn-address',pub(3),wallet.walletName,current,pnAbi,expected]);const address=JSON.parse(fs.readFileSync(expected)).address;
assert.equal(r.outgoing[0].to,address);assert.equal(BigInt(r.outgoing[0].native),BigInt(seed.config['63']));
const legacy=path.join(work,'old-address.json');run(probe,['pn-address',pub(3),wallet.walletName,old,pnAbi,legacy]);assert.notEqual(JSON.parse(fs.readFileSync(legacy)).address,address);
const encoded=path.join(work,'deployment.b64');fs.writeFileSync(encoded,Buffer.from(r.outgoing[0].messageHex,'hex').toString('base64'));
const child=path.join(work,'child.boc'),message=path.join(work,'deployment.boc');run(probe,['deployment-recipient',encoded,child,message]);
const noCredit=path.join(work,'child-no-credit.boc');fs.copyFileSync(child,noCredit);
const cr=JSON.parse(run(runner,[child,message,'1000000000',String(Math.floor(Date.now()/1000))]));rows.push({method:'constructor',...cr});success(cr);assert.equal(cr.minted,'1000000000');assert.ok(BigInt(cr.after)>1000000000n);
const fields=read(child,pnAbi);assert.equal(fields._ownerPubkey,'0x'+pub(3));assert.equal(fields._pubkey,fields._ownerPubkey);assert.equal(fields._constructorFlag,true);assert.equal(fields.codeVersion,'1');
assert.equal(fields.predictionMarket,'0:815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8');
const failed=JSON.parse(run(runner,[noCredit,message,'0',String(Math.floor(Date.now()/1000))]));rows.push({method:'constructor-no-credit',...failed});assert.equal(failed.aborted,true);assert.equal(failed.minted,'0');
// First signed user operation works without a preliminary upgrade.
const to='0:'+'d'.repeat(64);success(execute(child,pnAbi,'execute',{dest:to,value:'1000000',payload:'te6ccgEBAQEAAgAAAA==',bounce:true,cc:{}},3));
// Existing names remain unchanged when switching the creation template back.
const named=read(account,abi);success(execute(account,abi,'configureWalletRegistrar',config(codes.old)));
const rollback=read(account,abi);assert.deepEqual(rollback.walletNameOwner,named.walletNameOwner);assert.deepEqual(rollback.walletNamesByAddress,named.walletNamesByAddress);
// An existing name cannot be reassigned to another derived address after switch.
const duplicate=execute(account,abi,'activateNamedWallet',wallet,2);assert.equal(duplicate.outgoing.length,0);assert.notEqual(duplicate.compute,0);
const result={passed:true,cases:rows.length,network:false,syntheticKeysOnly:true,work,newAddress:address,constructorResource:cr.after,rows};fs.writeFileSync(report,JSON.stringify(result,null,2));console.log(JSON.stringify({passed:true,cases:rows.length,work}));
