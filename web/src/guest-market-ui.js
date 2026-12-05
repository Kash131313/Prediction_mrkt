import {replaceKeepingEventCards} from './platform/events-dom.js';
import css from './generated/app/style.css?inline';
import {createGuestNativeView} from './generated/guest-native-view.js';
import {safeSource} from './core/market.js';
// Only display code lives here. The guest has no session, invoke or signing service.
export function mountGuestMarket(host,{events=[],event=null,counts=null,language='ru',thresholds,loading=false,onOpen,onBack,onConnect,onShare}={}){
 const shadow=host.shadowRoot||host.attachShadow({mode:'open'});const mode=event?'screen-market-event':'screen-market-main',existing=shadow.querySelector('#app');if(existing&&existing.className!==mode)shadow.replaceChildren();
 const style=document.createElement('style');style.textContent=css.replaceAll(':root',':host')+`\n:host{display:block;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:16px;color:#edf2f4;}#app{height:auto;min-height:0;}#app.screen-market-main>.market-page,.event-detail-page{height:auto;min-height:0;overflow:visible;background:transparent;}.market-content,.event-detail-content{height:auto;max-height:none;overflow:visible;} .guest-native-list{width:100%;max-width:760px;margin:0 auto;}@media(min-width:768px){.guest-native-list{max-width:none;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:14px;align-items:stretch}.guest-native-list>.ev-card{height:100%;margin:0}.guest-native-list>:not(.ev-card){grid-column:1/-1}} .event-detail-page{max-width:760px;margin:0 auto;}@media(min-width:768px){.event-detail-page{max-width:none;margin:0}.event-detail-content{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:stretch;align-content:start;grid-template-areas:\"head head\" \"timer pool\" \"rules side\";padding:16px 0 40px!important}.event-detail-content>.ev-grp{min-width:0;padding:16px;border:1px solid #26333d;border-radius:16px;background:rgba(18,26,33,.92)}.event-detail-content>.ev-grp>*{margin-top:0!important}.ev-g-head{grid-area:head}.ev-g-timer{grid-area:timer}.ev-g-pool{grid-area:pool}.ev-g-rules{grid-area:rules}.ev-g-side{grid-area:side}.ev-g-timer .event-timer-box{border:0!important;background:none!important;padding:0!important;margin:0 0 12px!important}.ev-g-timer .event-timer-main{font-size:40px}.event-detail-content>.guest-connect{grid-column:1/-1;width:auto;min-width:240px;justify-self:start;margin-top:4px}}.market-content,.market-page .market-content{padding:0!important;} .guest-connect{display:block;width:100%;margin-top:18px;}`;if(!shadow.querySelector('style'))shadow.append(style);
 const root=shadow.querySelector('#app')||document.createElement('div');root.id='app';root.className=mode;if(!root.isConnected)shadow.append(root);const view=createGuestNativeView(language,thresholds),en=language==='en';
 if(!event){if(!root.querySelector('.guest-native-list'))root.innerHTML='<section class="market-page"><div class="market-content"><div class="guest-native-list"></div></div></section>';const list=root.querySelector('.guest-native-list');replaceKeepingEventCards(list,events.map(e=>view.card(e.model)).join(''));if(!events.length&&!loading){const empty=document.createElement('p');empty.className='market-list-state';empty.textContent=en?'No events match your search.':'Событий по вашему запросу нет.';list.append(empty);}for(const card of list.querySelectorAll('[data-evid]')){const open=()=>onOpen?.(card.dataset.evid);card.onclick=open;card.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}};}return;}
 const contentKey=JSON.stringify([event,counts,language,thresholds,Math.floor(Date.now()/60000)]);if(root.__guestContentKey===contentKey)return;root.__guestContentKey=contentKey;
 root.innerHTML='<section class="event-detail-page"><div class="screen-nav"><button class="back-btn" data-back></button><button class="back-btn" data-share style="margin-left:auto"></button></div><div class="event-detail-content"></div></section>';
 const back=root.querySelector('[data-back]');back.textContent=en?'← Events':'← События';back.onclick=onBack;const share=root.querySelector('[data-share]');share.textContent=en?'Share':'Поделиться';share.onclick=onShare;
 const content=root.querySelector('.event-detail-content');content.innerHTML=view.detail(event.model,counts);groupGuestDetail(content);const connect=document.createElement('button');connect.className='btn-primary guest-connect';connect.textContent=en?'Wallet':'Кошелёк';connect.onclick=onConnect;content.append(connect);
 const source=root.querySelector('#btnOpenSource');if(source){const url=safeSource(source.dataset.url);source.disabled=!url;if(url)source.onclick=()=>window.open(url,'_blank','noopener,noreferrer');}
 const copy=root.querySelector('#btnCopySource');if(copy)copy.onclick=()=>void navigator.clipboard.writeText(copy.dataset.source).then(()=>{copy.textContent='✓';}).catch(()=>{});
}

// На мониторе страница события — карточки по макету: шапка, таймер | пул, правило | источник и исходы.
// Блоки из общей разметки раскладываются по тексту; незнакомый блок остаётся в карточке справа внизу.
function groupGuestDetail(content){
 const wide=matchMedia('(min-width:768px)').matches,kids=[...content.children].filter(el=>el.tagName!=='BUTTON'),groups={head:[],timer:[],pool:[],rules:[],side:[]};
 kids.forEach((el,i)=>{const t=el.textContent.trim();
  if(el.classList.contains('event-timer-box')||(i===1&&/UTC/.test(t)&&el.previousElementSibling?.classList.contains('event-timer-box')))groups.timer.push(el);
  else if(el.matches('h2,.event-creator-row')||(i>0&&el.previousElementSibling?.matches('.event-creator-row')))groups.head.push(el);
  else if(/^(Общий пул|0|[\d.,]+)|Total pool|Общий пул/.test(t)&&/Общий пул|Total pool/.test(t))groups.pool.push(el);
  else if(/^💰/.test(t)&&wide)groups.pool.push(el);
  else if(/^(Правило|Resolution|Conditions)/i.test(t))groups.rules.push(el);
  else groups.side.push(el);});
 const make=(name,list)=>{if(!list.length)return;const box=document.createElement('div');box.className='ev-grp ev-g-'+name;list[0].before(box);box.append(...list);};
 for(const name of Object.keys(groups))make(name,groups[name]);
}
