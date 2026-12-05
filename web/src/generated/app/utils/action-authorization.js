import { createWalletActionAuth } from './wallet-action-auth.js';
import { getLocale } from './i18n.js';

// Bridge older reviewed actions to the same credential prompt as wallet/exchange.
// Their exact quotes, validation, journal locks and native commands stay intact.
export function installActionAuthorization(doc = document) {
  doc.documentElement.dataset.actionAuthorization = 'on';
  const replaying = new WeakSet();
  let pending = null;
  const selector = 'input[data-wallet-password="true"][data-password-biometric-confirm]';
  function prepare() {
    for (const input of doc.querySelectorAll(selector)) input.required = false;
    if (pending && !pending.current()) pending.auth.cancel();
  }
  const observer = new MutationObserver(prepare);
  observer.observe(doc.documentElement, { childList:true, subtree:true, attributes:true,
    attributeFilter:['style','hidden','disabled','data-password-biometric-generation'] });
  prepare();
  async function authorize(event) {
    const button = event.target.closest?.('button');
    if (!button || replaying.has(button)) return;
    const root = button.closest('#app');
    if (!root || button.disabled) return;
    const input = [...root.querySelectorAll(selector)].find(field => {
      // Сначала окно целиком: поле пароля может лежать в своей маленькой форме
      // (защита от автозаполнения поиска, 13.11.2026), а кнопка — рядом, вне её.
      const scope = field.closest('dialog, [role="dialog"]') || field.closest('form') || root;
      return !field.disabled && scope.contains(button) && button.matches(field.dataset.passwordBiometricConfirm);
    });
    if (!input) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (pending) return;
    const generation = input.dataset.passwordBiometricGeneration;
    const current = () => input.isConnected && button.isConnected && !button.disabled
      && input.dataset.passwordBiometricGeneration === generation && button.getClientRects().length > 0;
    // A native HTML modal is in the browser's top layer; its credential prompt
    // must stay in that same layer instead of becoming an inaccessible underlay.
    const auth = createWalletActionAuth({el:input.closest('dialog') || root,getLocale});
    const owner = {auth,current}; pending = owner;
    input.value = '';
    let password = null;
    try {
      password = await auth.request(current);
      if (!password || !current()) return;
      // The original handler takes its own local copy synchronously. Clear the
      // internal field immediately after dispatch, before any network wait.
      input.value = password;
      replaying.add(button);
      try { button.click(); } finally { replaying.delete(button); input.value = ''; }
    } catch {
      if (input.isConnected) {
        const scope = input.closest('dialog, [role="dialog"]') || input.closest('form') || input.parentElement;
        let error = scope.querySelector('[data-authorization-error]');
        if (!error) { error=doc.createElement('p');error.dataset.authorizationError='';error.className='form-error';error.setAttribute('role','alert');scope.appendChild(error); }
        error.textContent = String(getLocale()).startsWith('ru')
          ? 'Не удалось подтвердить действие. Проверьте настройки биометрии и повторите.'
          : 'Could not authorize the action. Check biometric settings and try again.';
      }
    } finally {
      password=null;input.value='';auth.cleanup();if(pending===owner)pending=null;
    }
  }
  doc.addEventListener('click', authorize, true);
  return () => { observer.disconnect();doc.removeEventListener('click',authorize,true);pending?.auth.cleanup();delete doc.documentElement.dataset.actionAuthorization; };
}
