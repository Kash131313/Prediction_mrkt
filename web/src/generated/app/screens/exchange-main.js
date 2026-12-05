import {attachPullToRefresh,PTR_INDICATOR_HTML} from '../utils/pull-to-refresh.js';
import { createArchiveHistory } from '../utils/archive-history.js';
// User exchange screen. Native quotes/journal are authoritative.
import { registerScreen, navigateTo } from "../utils/router.js";
import { invoke } from "../utils/tauri-mock.js";
import { listen } from "../utils/tauri-mock.js";
import { overviewAddress } from "../utils/wallet-overview.js";
import { getLocale } from "../utils/i18n.js";
import { notDeployedScreenHtml, attachWalletGateOpenHandler } from "../utils/wallet-gate.js";
import { navHtml, NAV_ROUTES } from "../../../ui-kit.js";
import { exchangeCopy, EXCHANGE_TOKENS, installExchange, createExchangeStream } from "../utils/exchange-user.js";

const ownStream=createExchangeStream(invoke);

function render() {
  const t=exchangeCopy(getLocale()),ru=String(getLocale()).startsWith('ru');
  const options=selected=>EXCHANGE_TOKENS.map(token=>`<option ${token===selected?'selected':''}>${token}</option>`).join('');
  // Экран в общем стиле: заголовок, форма, меню внизу. id элементов не менять — их использует installExchange.
  return `<div class="wallet-page exchange-page"><div class="exchange-head">${ru?'Обмен':'Exchange'}</div><div class="wallet-content">${PTR_INDICATOR_HTML}
    <div class="exchange-grid"><div class="exchange-form">
    <div class="exchange-card">
      <div class="exchange-row"><label for="exchangeAmount">${t.from}</label><span id="exchangeBalance" class="exchange-caption"></span></div>
      <div class="exchange-line"><input class="form-input" inputmode="decimal" id="exchangeAmount" placeholder="0" autocomplete="off"><div class="exchange-token-select"><img id="exchangeFromIcon" src="/tokens/usdc.svg" alt=""><select class="form-input" id="exchangeFrom" aria-label="${t.from}">${options('USDC')}</select></div></div>
      <div class="exchange-row"><p id="exchangeReserve" class="exchange-caption"></p><button id="exchangeMax" class="exchange-max" type="button" hidden>${ru?'Макс':'Max'}</button></div>
    </div>
    <div class="exchange-direction"><button id="exchangeSwap" type="button" aria-label="${ru?'Поменять местами':'Swap direction'}">⇅</button></div>
    <div class="exchange-card">
      <label for="exchangeTo">${t.to}</label>
      <div class="exchange-line"><div id="exchangeResult" class="exchange-result" aria-live="polite">${t.loading}</div><div class="exchange-token-select"><img id="exchangeToIcon" src="/tokens/nackl.png" alt=""><select class="form-input" id="exchangeTo" aria-label="${t.to}">${options('NACKL')}</select></div></div>
    </div>
    <p id="exchangeCosts" class="exchange-caption exchange-rate-line"></p>
    <p id="exchangeStatus" role="status" class="exchange-caption"></p>
    <p id="exchangeOperationStatus" role="status" hidden></p>
    <button class="btn-primary" id="btnDoExchange" disabled>${t.review}</button>
    </div>
    <details id="exchangeRatesSection" class="exchange-history exchange-rates-box"><summary>${ru?'Все курсы':'All rates'}</summary><div id="exchangeRates" class="exchange-rates" aria-live="polite"></div><p id="exchangeRatesStatus" class="exchange-caption"></p></details>
    </div>
    <details id="exchangeHistorySection" class="exchange-history exchange-history-box" hidden><summary>${ru?'Последние обмены':'Recent swaps'}</summary><div id="exchangeHistory"></div></details>
  </div>${navHtml(ru?'ru':'en','exchange')}</div>`;
}
export function initExchangeMainScreen(){
  registerScreen('exchange-main',render,async(root,params)=>{
    let alive=true,controller=null,unlisten=null,releaseStream=null,archiveHistory=null;
    const live=()=>alive&&root.isConnected;
    // На широком экране (монитор, ноутбук) «Все курсы» и «Последние обмены» всегда раскрыты; на телефоне свёрнуты (18.11.2026).
    const wide=window.matchMedia('(min-width:768px)'),openBoxes=()=>{if(wide.matches)for(const box of root.querySelectorAll('.exchange-rates-box,.exchange-history-box'))box.open=true;};
    openBoxes();wide.addEventListener?.('change',openBoxes);
    root.__cleanupExchangeMain=()=>{alive=false;controller?.dispose();archiveHistory?.dispose();unlisten?.();releaseStream?.();root.querySelectorAll('input[type=password],input[data-wallet-password]').forEach(input=>input.value='');};
    for(const button of root.querySelectorAll('.bottom-nav .nav-btn[data-tab]'))button.addEventListener('click',()=>{if(button.dataset.tab!=='exchange')navigateTo(NAV_ROUTES[button.dataset.tab]);});
    // Local identity is enough to open the form. The native preview and send
    // both verify the actual owned, active account before allowing a payment.
    const walletInfo=await invoke('get_local_wallet_info').catch(()=>null);if(!live())return;
    if(!walletInfo?.address){const box=root.querySelector('.wallet-content');box.innerHTML=notDeployedScreenHtml({reason:'no_wallet'});attachWalletGateOpenHandler(box,navigateTo);return;}
    archiveHistory=createArchiveHistory({root,invoke,getWallet:()=>walletInfo.address,getLocale,category:'exchange',isCurrent:live});
    root.querySelector('#exchangeHistorySection').hidden=false;archiveHistory.mount(root.querySelector('#exchangeHistory'));
    controller=installExchange({root,invoke,wallet:overviewAddress(walletInfo.address),locale:getLocale(),historyRenderer:entries=>archiveHistory.setLocal(entries)});
    // Listener cleanup handles completion after route departure as well.
    listen('exchange_activity',()=>{if(live()){controller.refresh(true);void archiveHistory.load(false);}}).then(fn=>{if(live())unlisten=fn;else fn();}).catch(()=>{});
    releaseStream=ownStream(live);
    const stopPull=attachPullToRefresh(root.querySelector('.exchange-page'),root.querySelector('#ptrIndicator'),()=>controller.refresh(true),{canStart:()=>!root.querySelector('.wallet-auth-overlay')});root.__cleanupExchangePull=stopPull;
    await controller.refresh(true);
  });
}
