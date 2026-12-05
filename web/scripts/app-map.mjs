// Карта приложения (docs/КАРТА.md): автоматическая часть собирается из кода.
//   node web/scripts/app-map.mjs          — пересобрать раздел между метками AUTO в docs/КАРТА.md
//   node web/scripts/app-map.mjs --check  — проверить, что карта совпадает с кодом (так делает тест)
// Источник данных для каждой команды задаётся вручную в SOURCES ниже: новая команда без
// источника — ошибка, чтобы карта не отставала от кода.
import {readFile,writeFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {APP_MARKET_READS,APP_MARKET_WRITES} from '../src/core/app-market-commands.js';
import {APP_EXCHANGE_COMMANDS} from '../src/core/app-exchange-commands.js';
import {APP_SETTINGS_COMMANDS} from '../src/core/app-settings-commands.js';

const ROOT=fileURLToPath(new URL('../../',import.meta.url)),WEB=path.join(ROOT,'web'),SRC=path.join(WEB,'src');
const MAP=path.join(ROOT,'docs/APP_MAP.md'),BEGIN='<!-- AUTO:BEGIN — раздел собирается командой node web/scripts/app-map.mjs, не править вручную -->',END='<!-- AUTO:END -->';
const rel=f=>path.relative(ROOT,f).split(path.sep).join('/');

// Откуда команда берёт данные. Коды: снимок — снимок маркета на сервере (/api/market/read/v1);
// копия — копия контракта маркета с сервера, расчёт в браузере; сеть — прямо из блокчейна;
// архив — архив сервера (/api/archive/v1); сервер — другие адреса сервера; браузер — только
// в браузере; подпись — действие: подпись в браузере и отправка в сеть; поток — сигналы сервера.
export const SOURCES={
 // Маркет: показ
 web_community:'сервер: лайки и избранное (/api/market/read/v1/likes, community)',
 get_web_creation:'снимок: условия создания события',
 get_web_creation_review:'сеть: контракт маркета и свой кошелёк — расчёт перед подписью создания',
 get_web_secondary:'снимок: предложения и позиции; история сделок — архив + сеть',
 get_web_profile:'«мои ставки» — копия (расчёт в браузере); сводка и приглашения — снимок; история — архив',
 get_wallet_info:'браузер: свой кошелёк; активен ли — сеть (для кошелька, созданного на сайте, один раз за сеанс)',
 get_wallet_balances:'сеть: свой кошелёк',
 get_creator_stats:'снимок (на старых экранах — копия)',
 get_market_ban_status:'снимок (на старых экранах — сеть)',
 get_market_config_values:'снимок (на старых экранах — сеть)',
 get_market_events_page:'снимок (на старых экранах — копия)',
 get_market_personal_page:'копия: расчёт в браузере',
 get_market_event:'снимок (на старых экранах — копия)',
 get_private_invitation_ids:'копия: расчёт в браузере',
 get_my_bet:'снимок (на старых экранах — копия)',
 get_event_participant_counts:'снимок (на старых экранах — копия)',
 get_active_secondary_listings:'копия: расчёт в браузере',
 get_user_trading_page:'копия: расчёт в браузере',
 get_secondary_history:'архив + сеть',
 get_market_settlement_state:'снимок (на старых экранах — копия)',
 get_market_claim_quote:'снимок для показа; перед подписью — сеть',
 get_market_activity_marker:'снимок: версия маркета (по потоку сигналов)',
 start_market_sse:'поток: сигналы маркета /api/market/read/v1/stream',
 start_market_subscription:'поток: сигналы маркета /api/market/read/v1/stream',
 estimate_market_action_fee:'браузер: фиксированная оценка сетевой комиссии',
 register_creator_event_reminder:'сервер: напоминание создателю (push)',
 get_market_operations:'браузер: журнал своих операций',
 recheck_market_operations:'браузер + сеть: проверка результата своих операций',
 // Маркет: расчёты перед подписью
 get_market_creation_quote:'сеть: расчёт перед подписью',
 get_private_invitation_quote:'сеть: расчёт перед подписью',
 get_invitation_rejection_quote:'сеть: расчёт перед подписью',
 get_publication_quote:'сеть: расчёт перед подписью',
 get_dispute_quote:'сеть: расчёт перед подписью',
 get_listing_quote:'сеть: расчёт перед подписью',
 get_purchase_quote:'сеть: расчёт перед подписью',
 // Обмен, код кошелька
 get_exchange_rates:'сеть: обменник',
 get_exchange_preview:'сеть: кошелёк, обменник и маркет — расчёт перед подписью',
 get_exchange_operations:'браузер: журнал обменов',
 recheck_exchange_operations:'браузер + сеть: проверка обменов',
 exchange_tokens_with_password:'подпись: обмен',
 start_exchange_sse:'поток: сигналы обменника (сервер)',
 stop_exchange_sse:'браузер: закрыть поток обменника',
 recheck_wallet_transfer_operations:'браузер + сеть: проверка переводов',
 recheck_wallet_code_update_operations:'браузер + сеть: проверка обновления кода кошелька',
 check_wallet_code_update:'сеть: свой кошелёк',
 get_wallet_code_update_operations:'браузер: журнал обновлений кода',
 upgrade_wallet_code_with_password:'подпись: обновление кода кошелька',
 // Общие
 get_platform:'браузер',get_app_version:'браузер',get_language:'браузер',set_language:'браузер',get_local_wallet_info:'браузер: свой кошелёк',
 get_app_state:'браузер',has_saved_admin_keys:'браузер',has_stored_wallet_password:'браузер',is_password_biometric_enabled:'браузер',lock_media_session:'браузер',
 web_sender_names:'архив (история) + снимок (имена)',get_wallet_name:'снимок: имя кошелька (в старом режиме — реестр имён в сети)',get_wallet_names:'снимок: имена кошельков (в старом режиме — реестр имён в сети)',resolve_wallet_name:'сеть: реестр имён — поиск получателя перевода',copy_to_clipboard:'браузер',ai_manager_ask:'сервер: помощник (/api/ai/…, OpenAI)',
 push_device_action:'сервер: push и лента уведомлений; журнал ленты — браузер',
 web_notification_open:'браузер + архив: открыть уведомление',web_notifications_sync:'сервер/архив: лента уведомлений',web_notifications_flush:'архив: сохранить состояние ленты',web_notification_device:'сервер: push этого устройства',
 financial_archive_action:'архив',
 'plugin:opener|open_url':'браузер: открыть ссылку',
};
for(const c of APP_MARKET_WRITES)SOURCES[c]??='подпись: действие маркета (перед этим — расчёт из сети)';

// Обработчик определяется по спискам команд и по тому, в каком файле обработки команда
// действительно упоминается (так не пропустить команды, проверяемые через if, а не case).
const HANDLER_FILES=[['общий (`core/app-feature-service.js`)','src/core/app-feature-service.js'],['рамка (`app-features-ui.js`)','src/app-features-ui.js'],['рамка (`platform/app-commands.js`)','src/platform/app-commands.js'],['push браузера (`platform/app-web-push.js`)','src/platform/app-web-push.js']];
let handlerText=null;
async function handler(c){
 if(APP_MARKET_WRITES.includes(c))return 'маркет: действие (`core/app-market-service.js`)';
 if(APP_MARKET_READS.includes(c))return 'маркет (`core/app-market-service.js`)';
 if(APP_EXCHANGE_COMMANDS.includes(c))return 'обмен (`core/app-exchange-service.js`)';
 if(APP_SETTINGS_COMMANDS.includes(c))return 'код кошелька (`core/app-settings-service.js`)';
 handlerText??=await Promise.all(HANDLER_FILES.map(async([label,f])=>[label,await readFile(path.join(WEB,f),'utf8')]));
 if(c.startsWith('plugin:PushNotificationPlugin|'))return 'push браузера (`platform/app-web-push.js`)';
 for(const [label,body] of handlerText)if(body.includes(`'${c}'`)||body.includes(`"${c}"`))return label;
 return null;
}

// Какие функции контрактов вызываются действиями (вручную, сверяется с ABI тестом).
// Действия пользователя подписывает кошелёк: PrivateNoteV3.execute → функция маркета/обменника.
// В by: имя команды рамки (связь с экранами берётся из A3) или «#описание» для других участников.
export const CONTRACT_CALLS=[
 ['PredictionMarketV5','placeBet',['place_bet']],
 ['PredictionMarketV5','createEventWithBettingDeadline',['create_market_events_multi','create_private_bet']],
 ['PredictionMarketV5','acceptInvitation',['accept_private_invitation']],
 ['PredictionMarketV5','rejectInvitation',['reject_private_invitation']],
 ['PredictionMarketV5','requestPublication',['request_private_publication']],
 ['PredictionMarketV5','resolveEvent',['resolve_event']],
 ['PredictionMarketV5','cancelEvent',['cancel_event']],
 ['PredictionMarketV5','proposePrivateResult',['propose_private_result']],
 ['PredictionMarketV5','confirmPrivateResult',['confirm_private_result']],
 ['PredictionMarketV5','openDispute',['open_dispute']],
 ['PredictionMarketV5','disputePrivateResult',['dispute_private_result']],
 ['PredictionMarketV5','claimPosition',['claim_winnings']],
 ['PredictionMarketV5','continueAutoSettlement',['continue_market_settlement','trigger_timeout','#сторож 4all-keeper']],
 ['PredictionMarketV5','finalizeEvent',['finalize_event','#сторож 4all-keeper']],
 ['PredictionMarketV5','triggerTimeout',['trigger_timeout']],
 ['PredictionMarketV5','syncEvent',['#сторож 4all-keeper']],
 ['PredictionMarketV5','listBetForSale',['submit_listing_action']],
 ['PredictionMarketV5','editListing',['submit_listing_action']],
 ['PredictionMarketV5','cancelListing',['submit_listing_action']],
 ['PredictionMarketV5','buyBet',['buy_secondary_listing']],
 ['PredictionMarketV5','activateNamedWallet',['#служба активации 4all-wallet-registrar (экран wallet-activation)']],
 ['PredictionMarketV5','setConfig',['#админка: настройки контракта']],
 ['PredictionMarketV5','adminResolve',['#админка: решение по спору']],
 ['PredictionMarketV5','setMarketBan',['#админка: бан']],
 ['PredictionMarketV5','clearMarketBan',['#админка: снять бан']],
 ['PrivateNoteV3','execute',['#все действия маркета и обмен (подпись в браузере)']],
 ['PrivateNoteV3','withdraw',['#перевод одному получателю (экран wallet-transfer)']],
 ['PrivateNoteV3','batchWithdraw',['#перевод нескольким (экран wallet-batch-transfer)']],
 ['PrivateNoteV3','upgradeCode',['upgrade_wallet_code_with_password','#экран wallet-code']],
 ['ExchangeVault5','exchange',['exchange_tokens_with_password']],
 ['ExchangeVault5','setRate',['#админка: обменник']],
 ['ExchangeVault5','setPairLimits',['#админка: обменник']],
 ['ExchangeVault5','setPairEnabled',['#админка: обменник']],
 ['ExchangeVault5','setVmshellRefill',['#админка: обменник']],
 ['ExchangeVault5','syncExcessLiquidity',['#админка: обменник']],
 ['ExchangeVault5','withdraw',['#админка: вывод из обменника']],
 ['UpdateCustodianMultisigWallet','sendTransaction',['#админка: вывод с кошелька платформы']],
];
const CONTRACT_TITLES={PredictionMarketV5:'PM5 — маркет',PrivateNoteV3:'кошелёк пользователя',ExchangeVault5:'обменник',UpdateCustodianMultisigWallet:'кошелёк платформы (Multisig)'};

// Экраны главного окна: какая функция показывает экран, какие службы зовёт, куда ведёт.
function nativeAnalysis(nat){
 const heads=[...nat.matchAll(/^ (?:async )?function ([a-zA-Z]+)\(/gm)];
 const fns=heads.map((m,k)=>({name:m[1],body:nat.slice(m.index,k+1<heads.length?heads[k+1].index:nat.length)}));
 const SKIP=new Set(['stop','mount','html','backTo','error','job','installRefresh','resume','navigate','mountSetup','authorize','prepare','scan','open','initial']);
 const screensOf=f=>uniq([...f.body.matchAll(/(?:html|mount|mountSetup)\(([^,)]{1,80})[,)]/g)].flatMap(m=>[...m[1].matchAll(/'([a-z][a-z0-9-]+)'/g)].map(x=>x[1])));
 const byName=new Map(fns.map(f=>[f.name,f]));
 const localMap=new Map();const lm=/const local=\{([^}]*)\}/.exec(nat);if(lm)for(const m of lm[1].matchAll(/'([a-z0-9-]+)':(?:\(\)=>)?([a-zA-Z]+)/g))localMap.set(m[1],m[2]);
 const resolve=route=>localMap.has(route)?screensOf(byName.get(localMap.get(route))||{body:''}):[route];
 const rows=[];
 for(const f of fns){if(SKIP.has(f.name))continue;const own=screensOf(f);if(!own.length)continue;
  const callees=fns.filter(g=>g!==f&&!SKIP.has(g.name)&&new RegExp(`(?<![.\\w])${g.name}(?=\\(|;|\\)|\\}|,)`).test(f.body));
  const nav=uniq([...[...f.body.matchAll(/navigate\(\s*'([a-z0-9-]+)'/g)].map(m=>m[1]),...[...f.body.matchAll(/navigate\(\(\{([^}]*)\}\)/g)].flatMap(m=>[...m[1].matchAll(/:'([a-z0-9-]+)'/g)].map(x=>x[1]))]);
  const goes=uniq([...callees.flatMap(screensOf),...nav.flatMap(resolve)]).filter(x=>!own.includes(x));
  const services=uniq([...f.body.matchAll(/\b(transfers|reader|registrar|onboarding|upgrades|vault|session|homeEvents|personal|walletNames|archive)\.([a-zA-Z]+)\(/g)].map(m=>m[1]+'.'+m[2]));
  rows.push({screens:own,fn:f.name,services,goes});}
 return {rows,resolve};
}

async function walkAny(dir,out=[]){for(const e of await readdir(dir,{withFileTypes:true})){const f=path.join(dir,e.name);if(e.isDirectory())await walkAny(f,out);else out.push(f);}return out;}
async function walk(dir,out=[]){for(const e of await readdir(dir,{withFileTypes:true})){const f=path.join(dir,e.name);if(e.isDirectory())await walk(f,out);else if(f.endsWith('.js')||f.endsWith('.mjs'))out.push(f);}return out;}
const text=async f=>readFile(f,'utf8');
const uniq=a=>[...new Set(a)].sort();
const commandsIn=s=>uniq([...s.matchAll(/invoke\(\s*["'`]([a-zA-Z_:|]+)["'`]/g)].map(m=>m[1]));
function importsOf(file,s){return [...s.matchAll(/(?:import\s[^'"]*?from\s*|import\(\s*)["'](\.{1,2}\/[^"']+)["']/g)].map(m=>path.resolve(path.dirname(file),m[1].split('?')[0]));}

export async function buildMap(){
 const files=await walk(SRC),src=new Map();for(const f of files)src.set(f,await text(f));
 // 1. Экраны во встроенной рамке (app.html)
 const screens=[];
 for(const [file,s] of src){if(!file.includes(`${path.sep}generated${path.sep}app${path.sep}screens${path.sep}`)&&!file.endsWith('app-feature-entry.js'))continue;
  const names=[...s.matchAll(/registerScreen\(\s*["']([a-z0-9-]+)["']/g)].map(m=>m[1]);const loop=/for\s*\(const name of \[([^\]]+)\]\)\s*\{[^]*?registerScreen\(name/.exec(s);if(loop)names.push(...[...loop[1].matchAll(/'([a-z0-9-]+)'/g)].map(m=>m[1]));
  if(!names.length)continue;
  // Общие модули рамки, которые экран тянет за собой (только generated/app и platform).
  const seen=new Set(),queue=[file],shared=[];while(queue.length){const f=queue.pop();if(seen.has(f))continue;seen.add(f);const body=src.get(f)??src.get(f+'.js');if(body===undefined)continue;if(f!==file)shared.push(f);
   for(const i of importsOf(f,body)){const t=src.has(i)?i:src.has(i+'.js')?i+'.js':null;if(t&&(t.includes(`${path.sep}generated${path.sep}app${path.sep}`)||t.includes(`${path.sep}platform${path.sep}`)))queue.push(t);}}
  // Меню разделов (app-feature-entry.js) подключает все экраны рамки — его «общие модули» не считаем.
  const own=commandsIn(s),via=file.endsWith('app-feature-entry.js')?[]:uniq(shared.flatMap(f=>commandsIn(src.get(f)))).filter(c=>!own.includes(c));
  const goes=uniq([...s.matchAll(/navigateTo\(\s*["']([a-z0-9-]+)["']/g)].map(m=>m[1]));
  for(const name of names)screens.push({name,file:rel(file),own,via,goes});
 }
 screens.sort((a,b)=>a.name.localeCompare(b.name));
 // 2. Экраны главного окна (кошелёк, главная) — native-wallet-ui.js
 const nativeFile=path.join(SRC,'native-wallet-ui.js'),nat=src.get(nativeFile);
 const nativeScreens=uniq([...nat.matchAll(/(?:html|mount|mountSetup)\(([^,)]{1,80})[,)]/g)].flatMap(m=>[...m[1].matchAll(/'([a-z][a-z0-9-]+)'/g)].map(x=>x[1])));
 const {rows:nativeRows,resolve:resolveNative}=nativeAnalysis(nat);
 // 3. Все команды сайта: кто вызывает, кто обрабатывает, откуда данные
 const usage=new Map();
 for(const sc of screens)for(const c of [...sc.own,...sc.via])(usage.get(c)??usage.set(c,new Set()).get(c)).add(sc.name);
 for(const [file,s] of src)for(const c of commandsIn(s))if(!usage.has(c))usage.set(c,new Set());
 const commands=await Promise.all([...usage.keys()].sort().map(async c=>({name:c,handler:await handler(c),source:SOURCES[c]||(c.startsWith('plugin:PushNotificationPlugin|')?'браузер: push-уведомления браузера (разрешение, подписка, подтверждение)':null),screens:[...usage.get(c)].sort()})));
 const missing=commands.filter(c=>c.handler&&!c.source).map(c=>c.name);
 // 4. Модули главного окна, которые никто не подключает (кандидаты на удаление)
 const top=files.filter(f=>path.dirname(f)===SRC),entries=new Set(['main.js','app-feature-entry.js','config.js']);
 const importedTop=new Set();for(const [file,s] of src)for(const i of importsOf(file,s))importedTop.add(path.basename(i.endsWith('.js')?i:i+'.js'));
 const htmlEntries=(await text(path.join(WEB,'index.html')))+(await text(path.join(WEB,'app.html')));
 const unused=top.map(f=>path.basename(f)).filter(n=>!entries.has(n)&&!importedTop.has(n)&&!htmlEntries.includes(n)).sort();
 // 5. Адреса сервера
 const ARCHIVE_ROUTERS=new Set(['financial-archive.js','archive-history-api.js','admin-notifications.js','agent-broker.js']),PREFIX={'push-registry.js':'/api/push/v2'};
 const routes=[];for(const name of (await readdir(path.join(ROOT,'media-server'))).filter(n=>n.endsWith('.js')).sort()){const s=await text(path.join(ROOT,'media-server',name));
  for(const m of s.matchAll(/\b(app|router)\.(get|post|put|delete)\(\s*(\[[^\]]*\]|'[^']+')/g)){const base=m[1]==='router'?(ARCHIVE_ROUTERS.has(name)?'/api/archive/v1':PREFIX[name]||'(router)'):'';for(const p of [...m[3].matchAll(/'([^']+)'/g)].map(x=>x[1]))routes.push({method:m[2].toUpperCase(),path:base+p,file:'media-server/'+name});}}
 routes.sort((a,b)=>a.path.localeCompare(b.path)||a.method.localeCompare(b.method));
 // 6. Контракты
 const contracts=(await readdir(path.join(ROOT,'contracts'))).filter(n=>n.endsWith('.sol')).sort();
 // 7. Функции контрактов: действия (CONTRACT_CALLS) и чтения (поиск по коду)
 const code=[];for(const f of [...await walk(SRC),...await walk(path.join(WEB,'server'))])code.push([rel(f),await text(f)]);
 for(const f of (await walkAny(path.join(WEB,'chain-core/src'))).filter(f=>f.endsWith('.rs')))code.push([rel(f),await text(f)]);
 for(const n of (await readdir(path.join(ROOT,'media-server'))).filter(n=>n.endsWith('.js')))code.push(['media-server/'+n,await text(path.join(ROOT,'media-server',n))]);
 for(const n of (await readdir(path.join(ROOT,'media-server/wallet-registrar'))).filter(n=>n.endsWith('.cjs')))code.push(['media-server/wallet-registrar/'+n,await text(path.join(ROOT,'media-server/wallet-registrar',n))]);
 const callErrors=[],contractRows=[];
 for(const name of Object.keys(CONTRACT_TITLES)){
  const abi=JSON.parse(await text(path.join(ROOT,'contracts',name+'.abi.json'))).functions.map(f=>f.name);
  const writes=CONTRACT_CALLS.filter(r=>r[0]===name);for(const [,fn] of writes)if(!abi.includes(fn))callErrors.push(name+'.'+fn+' нет в ABI');
  const writeNames=new Set(writes.map(r=>r[1])),reads=[];
  for(const fn of abi){if(writeNames.has(fn)||fn==='constructor')continue;
   const getter=/^(get|is|has|estimate)[A-Z]/.test(fn),pat=new RegExp(getter?`["']${fn}["']`:`get\\(\\s*["']${fn}["']`);
   const files=uniq(code.filter(([,b])=>pat.test(b)).map(([f])=>f));if(files.length)reads.push({fn,files});}
  const unusedFns=abi.filter(fn=>fn!=='constructor'&&!writeNames.has(fn)&&!reads.some(r=>r.fn===fn));
  contractRows.push({name,writes:writes.map(([,fn,by])=>({fn,by})),reads,unused:unusedFns});
 }
 const writeCommands=[...APP_MARKET_WRITES,'exchange_tokens_with_password','upgrade_wallet_code_with_password'];
 for(const c of writeCommands)if(!CONTRACT_CALLS.some(r=>r[2].includes(c)))callErrors.push('у действия '+c+' не указана функция контракта (CONTRACT_CALLS)');
 return {screens,nativeScreens,nativeRows,resolveNative,commands,missing:[...missing,...callErrors],unused,routes,contracts,contractRows};
}

const cell=v=>String(v).replaceAll('|','\\|');
export function renderMap(m){
 const out=[BEGIN,'','## Generated source inventory','',
  'This section is generated from the application source. Code identifiers are retained for review.','',
  '### Embedded application screens','','| Screen | Source |','|---|---|',
  ...m.screens.map(x=>`| \`${x.name}\` | \`${x.file}\` |`),'',
  '### Main-window screens','','| Screen |','|---|',...m.nativeScreens.sort().map(x=>`| \`${x}\` |`),'',
  '### Commands','','| Command | Handler |','|---|---|',...m.commands.map(x=>`| \`${cell(x.name)}\` | ${x.handler||'not found'} |`),'',
  '### API routes','','| Method | Path | Source |','|---|---|---|',...m.routes.map(x=>`| ${x.method} | \`${cell(x.path)}\` | \`${x.file}\` |`),'',
  '### Contracts','','| Contract |','|---|',...m.contracts.map(x=>`| \`${x}\` |`),END];
 return out.join('\n');
}

export async function mapStatus(){
 const m=await buildMap(),doc=await text(MAP),i=doc.indexOf(BEGIN),j=doc.indexOf(END);
 if(i<0||j<0)throw Error('В docs/КАРТА.md нет меток AUTO');
 const fresh=renderMap(m);return {m,doc,fresh,current:doc.slice(i,j+END.length),i,j};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===path.resolve(process.argv[1])){
 const {m,doc,fresh,current,i,j}=await mapStatus();
 if(m.missing.length){console.error('Нет источника данных для команд (добавьте в SOURCES):',m.missing.join(', '));process.exit(1);}
 if(process.argv.includes('--check')){if(current!==fresh){console.error('docs/КАРТА.md отстала от кода: node web/scripts/app-map.mjs');process.exit(1);}console.log('Карта совпадает с кодом');}
 else{await writeFile(MAP,doc.slice(0,i)+fresh+doc.slice(j+END.length));console.log('Карта обновлена: экранов',m.screens.length+m.nativeScreens.length,'команд',m.commands.length,'адресов',m.routes.length);}
}
