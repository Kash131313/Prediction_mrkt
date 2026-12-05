import css from './generated/app/style.css?inline';
import {BOTTOM_NAV_CSS} from './app-rail.js';
// Shadow DOM isolates the unchanged original stylesheet from the guest catalog.
export function nativeWalletShell(){
 const dialog=document.createElement('dialog');dialog.className='native-wallet-shell';dialog.style.cssText='position:fixed;inset:0;margin:0;padding:0;border:0;border-radius:0;outline:none;width:100%;max-width:none;height:100dvh;max-height:none;background:#0b1014;color:#f2f6f8;';
 const host=document.createElement('div');dialog.append(host);const shadow=host.attachShadow({mode:'open'}),style=document.createElement('style');style.textContent=css.replaceAll(':root',':host')+'\n:host{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:16px;} #app{height:100dvh;}'+BOTTOM_NAV_CSS;shadow.append(style);
 const root=document.createElement('div');root.id='app';shadow.append(root);document.body.append(dialog);dialog.showModal();
 const mount=(name,el)=>{for(const input of root.querySelectorAll('input,textarea'))input.value='';root.className='screen-'+name;root.replaceChildren(el);window.dispatchEvent(new Event('4all-screen-changed'));};
 return {dialog,root,host,mount,close:()=>dialog.close()};
}
export function passwordEyes(el,en=false){for(const input of el.querySelectorAll('input[type=password]')){if(input.closest('.password-field-wrap'))continue;const wrap=document.createElement('div'),button=document.createElement('button');wrap.className='password-field-wrap';input.before(wrap);wrap.append(input);button.type='button';button.className='pwd-toggle';button.textContent='👁';button.setAttribute('aria-label',en?'Show password':'Показать пароль');button.onclick=()=>{const show=input.type==='password';input.type=show?'text':'password';button.textContent=show?'🙈':'👁';button.setAttribute('aria-label',en?(show?'Hide password':'Show password'):(show?'Скрыть пароль':'Показать пароль'));};wrap.append(button);}}
