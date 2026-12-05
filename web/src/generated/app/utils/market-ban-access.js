import { refreshBanStatus } from './ban.js';
import { marketBanDecision } from './market-ban-policy.js';
import { getLocale } from './i18n.js';
import { marketActionErrorText } from './market-action-error.js';

const selectors = {
  participation:'#btnCreate,.outcome-btn,#btnConfirmBet,#btnMakePublic,[data-accept],[data-secondary-buy],[data-secondary-sell],[data-secondary-edit]',
  exit:'#btnClaim,#btnResolve,.propose-outcome-btn,#btnConfirmPrivateResult,#btnDisputePrivateResult,#btnDispute,#btnTimeout,#btnCancelEvent,[data-decline],[data-secondary-cancel]',
  maintenance:'#btnFinalize,#btnContinueSettlement',
};

export function mountMarketBanAccess(el, {creation=false}={}) {
  let status=null,closed=false,loaded=false,generation=0,timer,reading=false;
  const notice=document.createElement('div'),message=document.createElement('span');
  notice.className='market-ban-notice';notice.setAttribute('role','status');
  notice.style.cssText='padding:10px 14px; font-size:12px; color:#ffb3b3; overflow-wrap:anywhere;';
  notice.append(message);
  const anchor=el.querySelector('.screen-nav');if(anchor)anchor.after(notice);else el.prepend(notice);
  const kind=node=>creation&&node.closest('#btnSubmit,#btnPwdConfirm')?'participation'
    :Object.entries(selectors).find(([,selector])=>node.closest(selector))?.[0];
  const owned=new Set();
  function update() {
    if(closed||!el.isConnected)return;
    const decision=marketBanDecision(status,'participation');
    const locale=getLocale()==='ru-RU'?'ru':'en';
    let text=decision?marketActionErrorText(decision,locale,''):'';
    if(!status)text=locale==='ru'?'Не удалось проверить доступ к операциям. Повторяем автоматически…':'Could not check access to operations. Retrying automatically…';
    if(decision==='MARKET_BAN_PARTICIPATION')text+=' '+(status.ban_policy_version===1
      ?(locale==='ru'?'Выплаты и допустимые выходы доступны.':'Payouts and permitted exits remain available.')
      :marketActionErrorText('MARKET_BAN_LEGACY',locale,''));
    if(message.textContent!==text)message.textContent=text;
    notice.hidden=!loaded||!decision;
    // Never overwrite journal/stage disabled flags when a ban is lifted.
    for(const node of el.querySelectorAll('button')) {
      const action=kind(node);if(!action)continue;
      if(marketBanDecision(status,action)) {if(!owned.has(node)){owned.add(node);node.inert=true;node.classList.add('market-ban-disabled');node.setAttribute('aria-disabled','true');}}
      else if(owned.has(node)){owned.delete(node);node.inert=false;node.classList.remove('market-ban-disabled');node.removeAttribute('aria-disabled');}
    }
    for(const node of owned)if(!node.isConnected)owned.delete(node);
  }
  const capture=event=>{const node=event.target.closest?.('button');const action=node&&kind(node);
    if(action&&marketBanDecision(status,action)){event.preventDefault();event.stopImmediatePropagation();}};
  el.addEventListener('click',capture,true);
  const observer=new MutationObserver(update);observer.observe(el,{subtree:true,childList:true});
  function schedule(){if(creation)return;clearTimeout(timer);if(!closed&&el.isConnected)timer=setTimeout(()=>{if(document.hidden)schedule();else void refresh();},status?60000:5000);}
  async function refresh(){if(closed||!el.isConnected||reading)return;reading=true;const turn=++generation;try{const next=await refreshBanStatus(true);if(!closed&&turn===generation&&el.isConnected){status=next;loaded=true;update();}}catch{if(!closed&&turn===generation){status=null;loaded=true;update();}}finally{reading=false;schedule();}}
  const resume=()=>{if(!document.hidden)void refresh();};
  document.addEventListener('visibilitychange',resume);if(creation)window.addEventListener('4all-market-changed',resume);
  update();void refresh();
  const dispose=()=>{closed=true;generation++;clearTimeout(timer);document.removeEventListener('visibilitychange',resume);if(creation)window.removeEventListener('4all-market-changed',resume);observer.disconnect();el.removeEventListener('click',capture,true);owned.clear();};
  el.__cleanupMarketBan=dispose;
  return {refresh,dispose};
}
