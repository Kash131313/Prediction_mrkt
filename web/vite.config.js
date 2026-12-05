import { defineConfig } from 'vite';
import { readdir, readFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { readFileSync } from 'node:fs';

async function files(directory, base = '') {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = path.posix.join(base, entry.name);
    if (entry.isDirectory()) result.push(...await files(path.join(directory, entry.name), name));
    else result.push(name);
  }
  return result;
}
const policy = ["default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "media-src 'self' blob:", "font-src 'self'", "object-src 'none'",
  "base-uri 'none'", "form-action 'self'", "connect-src 'self' https://4all.website:8443 https://mainnet.ackinacki.org"].join('; ');

const proxy = {
  '/api/market/read/v1':{target:process.env.FOURALL_EVENTS_DEV_URL||'http://127.0.0.1:5181',changeOrigin:true},
  '^/wallet-registrar/v1/(challenges|registrations)$': {
    target: 'https://4all.website:8443', changeOrigin: true,
    rewrite: value => value.replace(/^\/wallet-registrar/, ''),
    configure(server) { server.on('proxyReq', request => { request.removeHeader('cookie'); request.removeHeader('authorization'); request.removeHeader('origin'); }); },
  },
};

export default defineConfig({
  // Внизу настроек: версия (поднимает deploy/release.sh при каждой выкладке) и дата выпуска.
  define: { __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version),
    __RELEASE_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10).split('-').reverse().join('.')) },
  resolve: { alias: { '@tauri-apps/api/event': path.resolve('src/platform/app-commands.js') } },
  build: { rollupOptions: { input: { main: path.resolve('index.html'), app: path.resolve('app.html') } } },
  server: { host: '127.0.0.1', port: 5174, strictPort: true, proxy, fs: { strict: true, allow: [process.cwd()] } },
  preview: { host: '127.0.0.1', port: 5175, strictPort: true, proxy, headers: { 'Content-Security-Policy': policy,
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' } },
  plugins: [{
    name: '4all-pwa-static-only',
    generateBundle(_options,bundle){for(const chunk of Object.values(bundle))if(chunk.type==='chunk')for(const name of Object.keys(chunk.modules))if(/\/retired\/|\/(?:browser-messenger|messenger-|app-voice-recorder)/.test(name))throw Error('RETIRED_MESSENGER_BUNDLED:'+name);},
    async writeBundle() {
      const { writeFile } = await import('node:fs/promises');
      // Vite copies public/ wholesale. Keep only the engine referenced by this build;
      // old engines remain in source/dev and in each independently deployed release.
      const engine=JSON.parse(await readFile('src/generated/engine.json','utf8'));
      const active=/^\/engine\/([a-f0-9]{20})\/fourall_web_chain\.js$/.exec(engine.module)?.[1];
      if(!active || engine.wasm!==`/engine/${active}/fourall_web_chain_bg.wasm`) throw Error('BUILD_ENGINE');
      for(const entry of await readdir('dist/engine',{withFileTypes:true})) if(entry.name!==active) await rm(path.join('dist/engine',entry.name),{recursive:true,force:false});
      const names = (await files('dist')).filter(name => /^(assets\/|engine\/|brand\/|icons\/|tokens\/|(?:index|app)\.html$|manifest\.webmanifest$)/.test(name)).sort();
      const hash = createHash('sha256');
      for (const name of names) hash.update(name).update(await readFile(path.join('dist', name)));
      for (const source of ['service-worker-template.js','notification-delivery-store.js','wallet-delivery-store.js','wallet-push-worker.js']) hash.update(source).update(await readFile('src/pwa/'+source));
      const version = hash.digest('hex').slice(0, 20);
      const template = await readFile('src/pwa/service-worker-template.js', 'utf8');
      const pushStore=(await readFile('src/pwa/notification-delivery-store.js','utf8')).replace(/^export /gm,'');
      await writeFile('dist/sw.js', template.replace('__BUILD_VERSION__', JSON.stringify(version)).replace('__STATIC_PATHS__', JSON.stringify(names.map(name => '/' + name)))+'\n'+pushStore+'\n'+(await readFile('src/pwa/wallet-delivery-store.js','utf8')).replace(/^import .*\n/gm,'').replace(/^export /gm,'')+'\n'+await readFile('src/pwa/wallet-push-worker.js','utf8')) ;
      await writeFile('dist/security-headers.txt', `Content-Security-Policy: ${policy}; frame-ancestors 'self'\nX-Content-Type-Options: nosniff\nReferrer-Policy: no-referrer\nPermissions-Policy: camera=(self), microphone=(), geolocation=()\n`);
    },
  }],
});
