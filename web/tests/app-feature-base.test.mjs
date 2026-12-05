import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {IDBFactory} from 'fake-indexeddb';
import {assistantSensitive,validateAssistant,askAssistant} from '../src/core/assistant.js';
import {BrowserFeatureStore} from '../src/core/browser-feature-store.js';
import {AppFeatureService,APP_SUPPORTED_COMMANDS} from '../src/core/app-feature-service.js';
import {defaultPreferences} from '../src/generated/browser-preference-defaults.js';
import {CONFIG} from '../src/config.js';
globalThis.indexedDB=new IDBFactory();
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),SDK=CONFIG.dapp+'::'+A.slice(2),response=(body,status=200)=>({ok:status>=200&&status<300,text:async()=>JSON.stringify(body)});
function fixture(fetcher=async()=>response({answer:'Искусственный ответ'})){const access=new AbortController(),session={identity:{name:'Synthetic_1',publicKey:'c'.repeat(64),binding:{address:A}},actionSignal:access.signal},store=new BrowserFeatureStore(),state={language:'ru'};return {access,session,store,state,service:new AppFeatureService({session,store,fetcher,language:()=>state.language,setLanguage:v=>state.language=v})};}
test('feature entry installs action authorization',async()=>{
 const entry=await readFile(new URL('../src/app-feature-entry.js',import.meta.url),'utf8');assert.match(entry,/import \{installActionAuthorization\} from '\.\/generated\/app\/utils\/action-authorization\.js'/);assert.match(entry,/disposeActionAuthorization=installActionAuthorization\(\)/);
});
test('assistant applies app secret and question/history limits before any transport',()=>{
 for(const text of ['PIN: 1234','пин 1234','пароль = FixturePass1','password: FixturePass1','-----BEGIN OPENSSH PRIVATE KEY-----','seed phrase: word list here','ab'.repeat(32),'abandon '.repeat(12),'Please check: ABANDON, '.repeat(12)])assert.equal(assistantSensitive(text),true,text);
 for(const text of ['Как восстановить кошелёк?','How do I reset my PIN?','How do I keep my seed phrase safe?','Как поменять пароль?','What happened in 2026?'])assert.equal(assistantSensitive(text),false,text);
 assert.throws(()=>validateAssistant('😀'.repeat(601)),/QUESTION_TOO_LONG/);assert.doesNotThrow(()=>validateAssistant('😀'.repeat(600)));
 const good=[{role:'user',content:'How to create?'},{role:'assistant',content:'Open market.'}];assert.doesNotThrow(()=>validateAssistant('Help',good));
 for(const history of [[good[0]],[{role:'system',content:'Hi'},good[1]],[good[0],{role:'assistant',content:'password: FixturePass1'}],[good[0],{role:'assistant',content:'界'.repeat(3500)}]])assert.throws(()=>validateAssistant('Help',history));
});
test('assistant uses only existing fixed endpoint, bounded context and explicit input; no wallet added',async()=>{
 let calls=0;const fetcher=async(url,options)=>{calls++;assert.equal(url,CONFIG.api+'/api/ai-assistant/ask');assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');assert.deepEqual(JSON.parse(options.body),{question:'Как создать событие?',history:[],style:'short'});return response({answer:' Ответ '});};
 assert.deepEqual(await askAssistant({question:' Как создать событие? ',history:[],style:'short'},{fetcher}),{answer:'Ответ'});await assert.rejects(askAssistant({question:'PIN: 1234',history:[]},{fetcher}),/SENSITIVE_DATA_BLOCKED/);assert.equal(calls,1);
 for(const body of [{answer:''},{answer:'a'.repeat(4001)},{error:'unknown-private-server-detail'}])await assert.rejects(askAssistant({question:'Help'},{fetcher:async()=>response(body)}),/AI_REQUEST_FAILED/);
 await assert.rejects(askAssistant({question:'Help'},{fetcher:async()=>response({error:'AI_PROVIDER_AUTH'},503)}),/AI_PROVIDER_AUTH/);
});
test('browser service exposes public identity only and refuses every signing/admin/messenger mock command',async()=>{
 const f=fixture();assert.deepEqual(await f.service.invoke('get_local_wallet_info'),{address:A,wallet_name:'Synthetic_1',public_key:'c'.repeat(64),name:'Synthetic_1'});assert.equal(await f.service.invoke('get_platform'),'web');assert.equal(await f.service.invoke('has_saved_admin_keys'),false);
 for(const command of ['setConfig','admin_set_market_config','messenger_unlock','messenger_action','verify_wallet_password','unlock_app_with_biometric','plugin:PushNotificationPlugin|get_token']){assert.equal(APP_SUPPORTED_COMMANDS.includes(command),false);await assert.rejects(f.service.invoke(command,{password:'fixture-password'}),/WEB_COMMAND_NOT_CONNECTED/);}
 await f.service.invoke('set_language',{lang:'en'});assert.equal(f.state.language,'en');await assert.rejects(f.service.invoke('set_language',{lang:'fake'}),/WEB_LANGUAGE/);f.store.close();
});
test('notification preferences preserve original defaults, persist and isolate wallets; never claim remote acknowledgement',async()=>{
 const f=fixture(),request=(action,preferences,wallet=SDK)=>f.service.invoke('push_device_action',{action,args:{wallet,preferences}});
 const first=await request('prefs-load');assert.deepEqual(first.preferences,defaultPreferences());assert.equal(first.generalPending,true);assert.equal(first.messengerPending,false);
 await request('prefs-patch',{newEvent:false});assert.equal((await request('prefs-load')).preferences.newEvent,false);
 await assert.rejects(request('prefs-save',{newEvent:false}),/NOTIFICATION_PREFS_RESPONSE/);assert.equal((await request('prefs-load')).preferences.newEvent,false);
 await assert.rejects(request('prefs-patch',{unknown:true}),/NOTIFICATION_PREFS_RESPONSE/);await assert.rejects(request('prefs-patch',{newEvent:true},CONFIG.dapp+'::'+B.slice(2)),/WEB_FEATURE_SCOPE/);await assert.rejects(request('prefs-ack'),/WEB_COMMAND_NOT_CONNECTED/);
 assert.equal((await f.store.update(B,'preferences',old=>old||defaultPreferences())).newEvent,true);const again=new BrowserFeatureStore();assert.equal((await again.update(A,'preferences',old=>old)).newEvent,false);again.close();await request('prefs-reset');assert.deepEqual((await request('prefs-load')).preferences,defaultPreferences());f.store.close();
});
test('invalid/cancelled storage edits preserve prior preferences and invalid state is never reset silently',async()=>{
 const store=new BrowserFeatureStore();await store.update(B,'notifications',()=>({value:1}));await assert.rejects(store.update(B,'notifications',()=>{throw Error('INVALID');}),/INVALID/);assert.deepEqual(await store.update(B,'notifications',old=>old),{value:1});const c=new AbortController();c.abort();await assert.rejects(store.update(B,'notifications',()=>({value:2}),{signal:c.signal}));assert.deepEqual(await store.update(B,'notifications',old=>old),{value:1});await assert.rejects(store.update('bad','notifications',()=>({})),/WEB_FEATURE_SCOPE/);store.close();
});
test('locking/replacing wallet or closing the feature cancels assistant requests and discards late answers',async()=>{
 for(const mode of ['lock','replace','close']){let release,signal;const f=fixture(async(_url,options)=>{signal=options.signal;await new Promise(r=>release=r);return response({answer:'Late synthetic answer'});}),c=new AbortController(),p=f.service.invoke('ai_manager_ask',{question:'Help'},{signal:c.signal});while(!release)await new Promise(r=>setTimeout(r,0));if(mode==='lock')f.access.abort();if(mode==='replace')f.session.identity={...f.session.identity,binding:{address:B}};if(mode==='close')c.abort();release();await assert.rejects(p);if(mode!=='replace')assert.equal(signal.aborted,true);f.store.close();}
});
