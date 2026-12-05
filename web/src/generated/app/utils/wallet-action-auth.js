

import { isAuthenticated, getSessionGeneration } from './session.js';

// Created without prompting. Call request() only from the explicit action.
export function createWalletActionAuth({el,getLocale}) {
  let alive=true,pending=null,cancelPending=null;
  function cancel(){cancelPending?.();}
  async function request(isCurrent=()=>true, summary='') {
    if(!alive||pending||!el.isConnected)return null;
    const generation=getSessionGeneration(),ru=String(getLocale()).startsWith('ru');
    const current=()=>alive&&el.isConnected&&isAuthenticated()&&generation===getSessionGeneration()&&isCurrent();
    let cancelled=false,overlay=null,settle=null,background=[];
    const cancellation=new Promise(resolve=>{cancelPending=()=>{cancelled=true;settle?.(null);resolve(null);};});
    const onVisibility=()=>{if(document.hidden)cancel();};
    window.addEventListener('app-access-locked',cancel);window.addEventListener('wallet-identity-changed',cancel);document.addEventListener('visibilitychange',onVisibility);
    const task=(async()=>{
      if(!current()||cancelled)return null;
      overlay=document.createElement('div');overlay.className='wallet-auth-overlay';
      overlay.innerHTML=`<section class="wallet-auth-dialog" role="dialog" aria-modal="true" aria-labelledby="walletActionTitle"><h2 id="walletActionTitle">${ru?'Пароль кошелька':'Wallet password'}</h2><p id="walletActionSummary"></p><label class="form-label" for="walletActionPassword">${ru?'Введите пароль':'Enter password'}</label><div class="password-field-wrap"><input id="walletActionPassword" class="form-input" type="password" autocomplete="current-password" data-password-biometric="off"><button type="button" id="walletActionToggle" class="pwd-toggle" tabindex="-1" aria-label="${ru?'Показать пароль':'Show password'}">👁</button></div><button id="walletActionContinue" class="btn-primary">${summary&&typeof summary==='object'?(ru?'Подтвердить':'Confirm'):(ru?'Продолжить':'Continue')}</button><button id="walletActionCancel" class="btn-secondary">${ru?'Отмена':'Cancel'}</button></section>`;
      // summary: строка или {title, rows:[[название, значение]]} — подробное подтверждение перед паролем.
      const box=overlay.querySelector('#walletActionSummary');
      if(summary&&typeof summary==='object'){if(summary.title)overlay.querySelector('#walletActionTitle').textContent=summary.title;box.className='wallet-auth-summary';for(const [label,value] of summary.rows||[]){const row=document.createElement('div');row.className='wallet-auth-row';const k=document.createElement('span');k.textContent=label;const v=document.createElement('strong');v.textContent=value;row.append(k,v);box.appendChild(row);}overlay.querySelector('label[for=walletActionPassword]').textContent=ru?'Пароль кошелька':'Wallet password';}
      else box.textContent=summary;
      el.appendChild(overlay);
      background=[...el.children].filter(node=>node!==overlay).map(node=>[node,node.inert]);
      for(const [node]of background)node.inert=true;
      const input=overlay.querySelector('input'),submit=overlay.querySelector('#walletActionContinue');const eye=overlay.querySelector('#walletActionToggle');eye.addEventListener('click',()=>{const shown=input.type==='password';input.type=shown?'text':'password';eye.textContent=shown?'🙈':'👁';eye.setAttribute('aria-label',shown?(ru?'Скрыть пароль':'Hide password'):(ru?'Показать пароль':'Show password'));input.focus();});
      return new Promise(resolve=>{
        settle=value=>{input.value='';resolve(value);};
        submit.addEventListener('click',()=>{if(current()&&!cancelled&&input.value)settle(input.value);});
        overlay.querySelector('#walletActionCancel').addEventListener('click',cancel);
        input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();submit.click();}else if(event.key==='Escape')cancel();});
        input.focus();
      });
    })();
    pending=task;
    try{return await Promise.race([task,cancellation]);}
    finally{overlay?.remove();for(const [node,inert]of background)node.inert=inert;cancelPending=null;pending=null;window.removeEventListener('app-access-locked',cancel);window.removeEventListener('wallet-identity-changed',cancel);document.removeEventListener('visibilitychange',onVisibility);}
  }
  return{request,cancel,cleanup(){alive=false;cancel();}};
}
