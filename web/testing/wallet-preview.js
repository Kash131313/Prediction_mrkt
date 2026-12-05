// Экран «Кошелёк» из настоящего кода на искусственных данных: без сети, кошелька и отправки.
import '../src/style.css';
import '../src/generated/app/style.css';
import {nativeWalletDashboard} from '../src/native-wallet-dashboard.js';
import {balanceAmount} from '../src/ui-kit.js';
import {createRail} from '../src/app-rail.js';
const el=nativeWalletDashboard('ru-RU');document.querySelector('#root').append(el);
const set=(id,v)=>{const n=el.querySelector('#'+id);if(n)n.textContent=v;};
set('nickDisplay','Test13');set('addrText','0:31cb66…3191');
set('balNACKL',balanceAmount('52.131399'));set('balSHELL',balanceAmount('9'));set('balUSDC',balanceAmount('4'));
el.querySelector('#recentCard').hidden=false;
const rows=[['Перевод от контракта #4ALL','+2.94 NACKL',1],['Исходящий перевод','−2 NACKL',0],['Оплата маркета #4ALL','−1 NACKL',0],['Входящий перевод','+200 NACKL',1],['Оплата маркета #4ALL','−50 NACKL',0]];
const limit=window.matchMedia('(min-width:768px)').matches?6:3;
el.querySelector('#recentList').innerHTML=rows.slice(0,limit).map(r=>`<div class="h4-item"><span class="h4-item-text">${r[0]}</span><span class="${r[2]?'h4-plus':'h4-minus'}" style="white-space:nowrap">${r[1]}</span></div>`).join('');
createRail({host:document.body,language:()=>'ru',name:()=>'Test13',onSelect:()=>{}}).setActive('wallet-dashboard');el.querySelector('.h4').classList.add('rail-content');
