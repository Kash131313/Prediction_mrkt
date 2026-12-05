import { spawnSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const target = process.env.ASTRA_WEB_CARGO_TARGET || path.join(process.platform === 'darwin' ? '/private/tmp' : tmpdir(), 'astra-web-chain-target');
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
run('cargo', ['build', '--locked', '--manifest-path', 'chain-core/Cargo.toml', '--target',
  'wasm32-unknown-unknown', '--release', '--target-dir', target]);
await mkdir(path.join(root, 'public/sdk'), { recursive: true });
run(path.join(root, '.tools/bin/wasm-bindgen'), [path.join(target, 'wasm32-unknown-unknown/release/fourall_web_chain.wasm'),
  '--target', 'web', '--out-dir', 'public/sdk', '--out-name', 'fourall_web_chain']);

// Сайт загружает модуль из /engine/<id>/ (src/generated/engine.json), а не из public/sdk.
// После каждой сборки публикуем новую версию туда; id — хэш содержимого, старая папка удаляется.
const { createHash } = await import('node:crypto');
const { readFile, writeFile, readdir, rm } = await import('node:fs/promises');
const js = await readFile(path.join(root, 'public/sdk/fourall_web_chain.js'));
const wasm = await readFile(path.join(root, 'public/sdk/fourall_web_chain_bg.wasm'));
const engineId = createHash('sha256').update(js).update(wasm).digest('hex').slice(0, 20);
const engineDir = path.join(root, 'public/engine', engineId);
await mkdir(engineDir, { recursive: true });
await writeFile(path.join(engineDir, 'fourall_web_chain.js'), js);
await writeFile(path.join(engineDir, 'fourall_web_chain_bg.wasm'), wasm);
for (const entry of await readdir(path.join(root, 'public/engine'), { withFileTypes: true }))
  if (entry.isDirectory() && entry.name !== engineId) await rm(path.join(root, 'public/engine', entry.name), { recursive: true });
await writeFile(path.join(root, 'src/generated/engine.json'), JSON.stringify({
  module: `/engine/${engineId}/fourall_web_chain.js`, wasm: `/engine/${engineId}/fourall_web_chain_bg.wasm`,
}) + '\n');
console.log('engine', engineId);
