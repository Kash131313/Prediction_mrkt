import test from 'node:test';
import assert from 'node:assert/strict';
import {createAppNavigation} from '../src/core/app-navigation.js';
import {attachBrowserRefresh} from '../src/core/browser-pull-refresh.js';
const memory=()=>{const values=new Map();return {getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key),values};};
test('reload restores only an allowlisted screen bookmark, never credentials or a payment approval',()=>{
 const storage=memory(),first=createAppNavigation(storage);first.write('wallet-history');assert.equal(createAppNavigation(storage).read(),'wallet-history');first.write('wallet-authorize');assert.equal(first.read(),'wallet-history');first.write('seed secret password');assert.equal([...storage.values.values()].join(''),'wallet-history');first.clear();assert.equal(first.read(),'main');
});
test('unavailable browser storage does not prevent navigation',()=>{const nav=createAppNavigation({getItem(){throw Error();},setItem(){throw Error();},removeItem(){throw Error();}});nav.write('wallet-dashboard');assert.equal(nav.read(),'main');nav.clear();});
class Scroller extends EventTarget{scrollTop=0;}
function touch(node,type,y){const event=new Event(type,{cancelable:true});Object.defineProperty(event,'touches',{value:type==='touchend'?[]:[{clientY:y}]});node.dispatchEvent(event);return event;}
test('pull refresh prevents document reload, stays on current screen and runs once while busy',async()=>{
 const node=new Scroller();let count=0,finish;const release=new Promise(resolve=>finish=resolve);const off=attachBrowserRefresh(node,async()=>{count++;await release;});touch(node,'touchstart',0);assert.equal(touch(node,'touchmove',90).defaultPrevented,true);touch(node,'touchend',90);touch(node,'touchstart',0);touch(node,'touchmove',100);touch(node,'touchend',100);assert.equal(count,1);finish();await release;off();touch(node,'touchstart',0);touch(node,'touchmove',100);touch(node,'touchend',100);assert.equal(count,1);
});
test('scrolling a list or cancelling a gesture never refreshes data',()=>{const node=new Scroller();let count=0;const off=attachBrowserRefresh(node,()=>count++);node.scrollTop=10;touch(node,'touchstart',0);touch(node,'touchmove',100);touch(node,'touchend',100);node.scrollTop=0;touch(node,'touchstart',0);touch(node,'touchmove',100);node.dispatchEvent(new Event('touchcancel'));touch(node,'touchend',100);assert.equal(count,0);off();});
test('Web home has five destinations, brand and notification badge',async()=>{
 const {homeHtml}=await import('../src/home-view.js');const html=homeHtml({lang:'ru',name:'a',unread:3});
 assert.deepEqual([...html.matchAll(/data-tab="([^"]+)"/g)].map(m=>m[1]),['home','market','wallet','exchange','settings']);assert.match(html,/brand\/4all-premarket-logo.png/);assert.match(html,/id="notifBadge"/);
});
test('market resume keeps only the event ID or allowed tab, excluding secret and form fields',()=>{const storage=memory(),nav=createAppNavigation(storage);nav.writeTarget('market-event',{event:{id:13,title:'Private title'},password:'SyntheticOnly1',phrase:'discard'});assert.deepEqual(nav.readTarget(),{screen:'market-event',params:{eventId:13}});assert.doesNotMatch([...storage.values.values()].join(''),/Private title|password|SyntheticOnly1|phrase|discard/);nav.writeTarget('market-main',{tab:'my',myBetsSubtab:'history',secondarySubtab:'positions',password:'discard'});assert.deepEqual(nav.readTarget().params,{tab:'my',myBetsSubtab:'history',secondarySubtab:'positions'});nav.write('main');assert.deepEqual(nav.readTarget(),{screen:'main',params:{}});});
test('retired messenger routes and saved chat targets fall back to the home screen',()=>{const storage=memory(),nav=createAppNavigation(storage);storage.setItem('4all.web.screen.v1','messenger-chat');storage.setItem('4all.web.screen-target.v1',JSON.stringify({screen:'messenger-chat',params:{threadId:'a'.repeat(64)}}));assert.equal(nav.read(),'main');assert.deepEqual(nav.readTarget(),{screen:'main',params:{}});nav.writeTarget('messenger-main',{});assert.equal(nav.read(),'main');});

function pointer(node,type,y){const event=new Event(type,{cancelable:true});Object.assign(event,{pointerType:'mouse',button:0,pointerId:1,clientY:y});node.dispatchEvent(event);return event;}
test('desktop downward drag refreshes once and suppresses the following card click',async()=>{
 const node=new Scroller(),hints=[];let count=0;const off=attachBrowserRefresh(node,async()=>{count++;},{onHint:hint=>hints.push(hint)});
 pointer(node,'pointerdown',10);assert.equal(pointer(node,'pointermove',100).defaultPrevented,true);pointer(node,'pointerup',100);
 const click=new Event('click',{cancelable:true});node.dispatchEvent(click);assert.equal(click.defaultPrevented,true);
 await new Promise(resolve=>setTimeout(resolve,5));assert.equal(count,1);assert.ok(hints.includes('release'));off();
});

test('event opened from home returns home; unknown return screens are dropped',()=>{const storage=memory(),nav=createAppNavigation(storage);nav.writeTarget('market-event',{eventId:13,returnToScreen:'main'});assert.deepEqual(nav.readTarget(),{screen:'market-event',params:{eventId:13,returnToScreen:'main'}});nav.writeTarget('market-event',{eventId:13,returnToScreen:'javascript:alert(1)'});assert.deepEqual(nav.readTarget(),{screen:'market-event',params:{eventId:13}});});
