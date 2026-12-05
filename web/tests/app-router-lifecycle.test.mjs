import test from 'node:test';
import assert from 'node:assert/strict';
import {bindAppSession} from '../src/platform/app-session.js';
import {initRouter,registerScreen,navigateTo,disposeAppRouter} from '../src/platform/app-router.js';
test('leaving an app screen disposes returned cleanup objects and native owner hooks once',async()=>{
 const previous={window:globalThis.window,document:globalThis.document},events=new EventTarget();globalThis.window=events;const owners=[];
 const root={id:'',replaceChildren(owner){for(const old of owners)old.isConnected=false;if(owner){owner.isConnected=true;owners.push(owner);}}};
 globalThis.document={createElement:()=>({isConnected:false,innerHTML:'',querySelectorAll:()=>[]})};let objectCleaned=0,ownerCleaned=0;
 try{bindAppSession({binding:{address:'0:'+'a'.repeat(64)}});initRouter(root,()=>{});registerScreen('test-settings-a',()=>'',owner=>{owner.__cleanupSettings=()=>ownerCleaned++;return {ready:Promise.resolve(),cleanup(){objectCleaned++;}};});registerScreen('test-settings-b',()=>'',()=>{});navigateTo('test-settings-a');await new Promise(r=>setTimeout(r,0));navigateTo('test-settings-b');await new Promise(r=>setTimeout(r,0));disposeAppRouter();disposeAppRouter();assert.equal(objectCleaned,1);assert.equal(ownerCleaned,1);}
 finally{disposeAppRouter();bindAppSession(null);globalThis.window=previous.window;globalThis.document=previous.document;}
});
