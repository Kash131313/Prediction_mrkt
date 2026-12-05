import engine from '../generated/engine.json';
let ready;
async function executeRequest(request) {
  ready ||= (async () => {
    const base = new URL(engine.module, self.location.origin).href;
    const module = await import(/* @vite-ignore */ base);
    await module.default({ module_or_path: new URL(engine.wasm, self.location.origin) });
    return module.execute;
  })();
  return JSON.parse((await ready)(JSON.stringify(request)));
}
self.onmessage = async ({ data }) => {
  try { self.postMessage({ id: data.id, result: await executeRequest(data.request) }); }
  catch (error) { self.postMessage({ id: data.id, error: String(error?.message || error).slice(0, 200) }); }
};
