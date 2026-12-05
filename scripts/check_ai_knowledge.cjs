// Exercise the actual assistant route with a fake provider; no socket or API key.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const guide=fs.readFileSync('media-server/app-guide.v1.md','utf8').trim();
const source=fs.readFileSync('media-server/server.js','utf8');
const start=source.indexOf("let aiGuideText = '';");
const end=source.indexOf("\napp.use((error, req, res, next) =>",start);
assert(start>0&&end>start);
const registrations=[],requests=[];
let resultStatus=200,providerStatus=200;
const context=vm.createContext({
 fs,AI_GUIDE_FILE:'media-server/app-guide.v1.md',AI_API_KEY:'fixture-only',
 AI_API_BASE:'https://provider.invalid/v1',AI_MODELS:['fixture-model'],AI_TIMEOUT_MS:1000,
 require:name=>require(require('node:path').join(__dirname,'../media-server',name)),console:{warn(){}},AbortSignal,Date,Map,Set,JSON,
 express:{json:()=>()=>{}},app:{post:(...args)=>registrations.push(args)},
 fetch:async(url,options)=>{requests.push({url,body:JSON.parse(options.body)});return {ok:providerStatus===200,status:providerStatus,text:async()=>'',json:async()=>({choices:[{message:{content:'Synthetic answer'}}],model:'fixture-model'})};},
});
vm.runInContext(source.slice(start,end),context);
const route=registrations.find(args=>args[0]==='/api/ai-assistant/ask').at(-1);
const run=async(body)=>{resultStatus=200;let reply;await route({body,ip:'fixture',get:()=>'https://app.4all.website'}, {status(n){resultStatus=n;return this;},json(value){reply=value;return this;}});return {status:resultStatus,reply};};
(async()=>{
 let checks=0;
 const sections=[...guide.matchAll(/^## (\d+)\. (.+)$/gm)];assert.equal(sections.length,23);checks++;
 assert(!/codeVersion|W0[012]|S0[012]|0\.1\.9[78]|VDSok|31\.77\.251\.208|45\.94\.209\.211|dailyLimit=|настройка 63|скрытым жестом|активация временно недоступна|не опубликован|локальная ASTRA/i.test(guide));checks++;
 for(const phrase of ['точное прежнее имя','сервису OpenAI']) {assert(guide.includes(phrase),phrase);checks++;}
 const cases=[
  'How do I restore my wallet?', 'Как создать новый кошелёк?', 'Почему обмен завис?',
  'Что означают два срока?', 'Who receives a sold position payout?', 'Как включить уведомления?',
  'Можно вернуть удалённые сообщения?', 'How do I update the app?', 'Как сбросить PIN?',
  'Почему не хватает резерва?', 'Как оспорить результат?', 'Как принять частное пари?',
 ];
 for(const question of cases){const answer=await run({question,history:[{role:'user',content:'How do I use the app?'},{role:'assistant',content:'A previous fixture reply.'}],style:'detailed'});assert.equal(answer.status,200);assert.equal(answer.reply.answer,'Synthetic answer');const messages=requests.at(-1).body.messages;assert(messages[0].content.includes(guide));assert(messages[0].content.includes('как готовый продукт'));assert.equal(messages.at(-1).content,question);assert.equal(messages.length,4);for(const [,number,title] of sections)assert(messages[0].content.includes(`## ${number}. ${title}`));checks++;}
 await run({question:'Explain the wallet',style:'short'});assert.equal(requests.at(-1).body.max_completion_tokens,1500);checks++;assert.equal(requests.at(-1).url,'https://provider.invalid/v1/chat/completions');assert.equal(requests.at(-1).body.model,'fixture-model');checks++;
 await run({question:'Explain the wallet',style:'detailed'});assert.equal(requests.at(-1).body.max_completion_tokens,4000);checks++;
 const before=requests.length;
 assert.equal((await run({question:'PIN: 1234'})).reply.error,'SENSITIVE_DATA_BLOCKED');assert.equal(requests.length,before);checks++;
 assert.equal((await run({question:'a'.repeat(1201)})).reply.error,'QUESTION_TOO_LONG');assert.equal(requests.length,before);checks++;
 vm.runInContext("aiGuideText='';",context);assert.equal((await run({question:'Help'})).reply.error,'KNOWLEDGE_BASE_UNAVAILABLE');assert.equal(requests.length,before);checks++;
 vm.runInContext('aiGuideText='+JSON.stringify(guide)+';',context);providerStatus=401;assert.equal((await run({question:'Help'})).reply.error,'AI_PROVIDER_AUTH');checks++;
 console.log(JSON.stringify({ok:true,checks,sections:sections.length,guideBytes:Buffer.byteLength(guide),networkRequests:0,realProviderCalls:0}));
})().catch(error=>{console.error(error);process.exit(1);});
