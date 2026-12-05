import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
const template = await readFile(new URL('../src/pwa/service-worker-template.js', import.meta.url), 'utf8');
function worker() {
  const listeners = {}, added = [], hits = [];
  const cache = { addAll: async requests => added.push(...requests), match: async name => { hits.push(name); return new Response('static shell'); } };
  const source = template.replace('__BUILD_VERSION__', JSON.stringify('test'))
    .replace('__STATIC_PATHS__', JSON.stringify(['/index.html', '/assets/app.js']));
  runInNewContext(source, { Set, URL, Request, self: { location: { origin: 'https://app.4all.website' },
    addEventListener: (type, callback) => { listeners[type] = callback; } },
    caches: { open: async () => cache }, fetch: async () => { throw new Error('offline'); } });
  return { listeners, added, hits };
}
test('PWA never intercepts API, private authorization, foreign origins or query-bearing URLs', () => {
  const { listeners } = worker();
  for (const [url, options] of [
    ['https://app.4all.website/api/archive/history', {}],
    ['https://app.4all.website/assets/app.js?token=private', {}],
    ['https://4all.website:8443/api/blockchain/graphql', {}],
    ['https://app.4all.website/assets/app.js', { headers: { Authorization: 'Bearer synthetic' } }],
    ['https://app.4all.website/index.html', { method: 'POST' }],
  ]) {
    let intercepted = false;
    listeners.fetch({ request: new Request(url, options), respondWith: () => { intercepted = true; } });
    assert.equal(intercepted, false, url);
  }
});
test('PWA precaches only the explicit static allowlist without cookies', async () => {
  const { listeners, added } = worker(); let done;
  listeners.install({ waitUntil: promise => { done = promise; } }); await done;
  assert.equal(added.length, 2); assert.ok(added.every(request => request.credentials === 'omit'));
});

test('PWA activation refuses only an unsafe state; other open tabs do not block the update',async()=>{
 const listeners={},messages=[];let skipped=0,windows=[{id:'one'}];const client={id:'one',url:'https://app.4all.website/',postMessage:p=>messages.push(p)};
 runInNewContext(template.replace('__BUILD_VERSION__','"test"').replace('__STATIC_PATHS__','[]'),{Set,URL,self:{location:{origin:'https://app.4all.website'},addEventListener:(n,f)=>listeners[n]=f,clients:{get:async()=>client,matchAll:async()=>windows},skipWaiting:async()=>skipped++}});
 const send=async safe=>{let task;listeners.message({data:{type:'ACTIVATE_UPDATE',safe},source:{id:'one'},waitUntil:p=>task=p});await task;};
 await send(false);assert.equal(skipped,0);assert.equal(messages.at(-1).type,'UPDATE_BLOCKED');windows.push({id:'two'},{id:'frame'});await send(true);assert.equal(skipped,1);assert.equal(messages.at(-1).type,'UPDATE_COMMIT');
});
