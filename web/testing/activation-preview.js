// Экран активации из настоящей разметки и текстов в трёх состояниях (?state=working|created|failed).
// Без сети и кошелька; переключение состояний повторяет view() из native-wallet-ui.js.
import '../src/style.css';
import '../src/generated/app/style.css';
import {registrationHtml,registrationText} from '../src/generated/app/utils/wallet-registration.js';
const c=registrationText('ru-RU'),kind=new URLSearchParams(location.search).get('state')||'working';
const root=document.querySelector('#root');root.innerHTML=`<div class="wallet-page">${registrationHtml('ru-RU')}</div>`;
const q=id=>root.querySelector('#'+id),label=(id,v)=>{q(id).textContent=v;};
const [title,status,button]={start:[c.title,c.hint,c.submit],working:[c.working,c.workingHint,''],created:[c.created,c.active,c.openWallet],failed:[c.notCreated,c.notCreatedHint,c.retry]}[kind];
label('regName','Test13');label('regTitle',title);label('regStatus',status);
q('regSubmit').style.display=button?'':'none';q('regSubmit').textContent=button;
root.querySelector('.back-btn').style.visibility=kind==='working'?'hidden':'';
q('regProgress').style.display=kind==='working'?'block':'none';q('regProgress').firstElementChild.style.width='40%';
