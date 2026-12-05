// Главная из настоящего кода на искусственных данных: без сети, кошелька и отправки.
import '../src/style.css';
import '../src/generated/app/style.css';
import {homeHtml,paintBalance,paintPersonal,paintEvents} from '../src/home-view.js';
import {createRail} from '../src/app-rail.js';
const lang=new URLSearchParams(location.search).get('lang')||'ru';
document.querySelector('#root').innerHTML=homeHtml({lang,name:'Test13',unread:23});
const now=1800000000,root=document.querySelector('#root');
const ev=(id,title,tokenId,betCount,pool)=>({id:String(id),title,category:'crypto',status:1,winner:255,isPrivate:false,isPublished:false,refundable:false,createdAt:now-1000,bettingDeadline:now+86400*10,deadline:now+86400*12,resolveBy:now+86400*13,coolingEnd:0,disputeExpiresAt:0,totalPool:pool,tokenId,betCount,outcomes:[{index:1,name:'Yes',pool:'0'},{index:2,name:'No',pool:'0'}]});
const events=[ev(38,'Will Bitcoin be above $75,000 USD at 12:00 UTC on December 22, 2026?',1,0,'0'),ev(37,'Will the Federal Reserve cut the federal funds rate at the December 2026 FOMC meeting?',2,0,'0'),ev(35,'Will an asteroid with a diameter of more than 1 km collide with planet Earth before November 1, 2027?',1,1,'5'),ev(34,'Will Max Verstappen win the 2026 Formula 1 Abu Dhabi Grand Prix?',1,1,'15'),ev(33,'Will Bitcoin (BTC) reach $80,000 or higher by November 20, 2026?',1,4,'156'),ev(13,'The price of Nackl 01/01/2027 exceeds 1$',3,6,'2.08')];
paintBalance(root,{balances:{nackl:'52131399000',shell:'9000000000',usdc:'4000000'}});
const me='0:'+'a'.repeat(64);
paintPersonal(root,{events,created:[],invited:[],positions:[{betId:'1',eventId:'33',owner:me,owned:true,outcome:2,amountNano:'3000000000',amount:'3',claimed:false},{betId:'2',eventId:'35',owner:me,owned:true,outcome:2,amountNano:'5000000000',amount:'5',claimed:false},{betId:'3',eventId:'13',owner:me,owned:true,outcome:1,amountNano:'3000000',amount:'3',claimed:false}]},lang,now);
paintEvents(root,events,lang,now,{limit:window.matchMedia('(min-width:768px)').matches?6:3});
if(new URLSearchParams(location.search).has('rail')){const host=document.body;createRail({host,language:()=>lang,name:()=>'Test13',onSelect:()=>{}}).setActive('main');document.querySelector('.h4').classList.add('rail-content');}
