import test from 'node:test';import assert from 'node:assert/strict';
import {connectHomeStatus} from '../src/core/home-connection.js';
const frame={seq_no:123,block_age_sec:1,tps:500,tps_window_sec:20};
test('valid server stream proves connectivity even when the independent health read fails later',async()=>{
 let stream,finish,tick,time=0,closed=0;const server=[],network=[];
 const connection=connectHomeStatus({api:'https://api.example',accept:{server:v=>server.push(v),network:v=>network.push(v)},source:()=>stream={close(){closed++;}},fetchImpl:()=>new Promise(resolve=>finish=resolve),now:()=>time,setTimer:fn=>{tick=fn;return 1;},clearTimer(){}});
 stream.onmessage({data:JSON.stringify(frame)});assert.deepEqual(server,[true]);assert.deepEqual(network,[frame]);
 finish(Response.json({ok:false},{status:503}));await connection.refresh();assert.deepEqual(server,[true]);
 time=46000;tick();assert.equal(server.at(-1),null);connection.close();assert.equal(closed,1);finish(Response.json({ok:true}));await Promise.resolve();
});
test('health retries are coalesced, do not reconnect the stream, and lock drops late replies',async()=>{
 let finish,tick,requests=0,streams=0;const states=[],access=new AbortController();
 const connection=connectHomeStatus({api:'https://api.example',signal:access.signal,accept:{server:v=>states.push(v),network(){}},source:()=>{streams++;return {close(){}};},fetchImpl:()=>{requests++;return new Promise(resolve=>finish=resolve);},setTimer:fn=>{tick=fn;return 1;},clearTimer(){}});
 tick();void connection.refresh();assert.equal(requests,1);assert.equal(streams,1);
 finish(Response.json({ok:false}));await connection.refresh();tick();assert.equal(requests,2);assert.equal(streams,1);
 access.abort();finish(Response.json({ok:true}));await Promise.resolve();await Promise.resolve();assert.ok(!states.includes(true));connection.close();
});
test('unvalidated stream data cannot mark the server connected',async()=>{
 let stream;const states=[];
 const c=connectHomeStatus({api:'https://api.example',accept:{server:v=>states.push(v),network(){}},source:()=>stream={close(){}},fetchImpl:async()=>Response.json({ok:false}),setTimer:()=>1,clearTimer(){}});
 stream.onmessage({data:'{}'});stream.onmessage({data:'not JSON'});await c.refresh();assert.ok(!states.includes(true));c.close();
});
