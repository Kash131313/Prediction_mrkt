import { overviewAddress } from './wallet-overview.js';
// Pending requests are recovered by reading, never by resubmitting a signature.
export function installWalletCodeUpdate({root,invoke,current,wallet,locale,requestAuth=async()=>null,cancelAuth=()=>{},events=typeof window!=='undefined'?window:null,schedule=setTimeout,cancel=clearTimeout}) {
  const ru=String(locale).startsWith('ru');
  const text=(a,b)=>ru?a:b;
  const section=root.querySelector('#walletUpdateSection'), overlay=root.querySelector('#walletUpdateOverlay');
  const open=root.querySelector('#btnWalletCodeUpdate');
  const submit=root.querySelector('#btnWalletUpdateConfirm'), close=root.querySelector('#btnWalletUpdateCancel');
  const status=root.querySelector('#walletUpdateError');
  let alive=true,busy=false,state=null,code=null,loadError=null,timer;
  const address=root.querySelector('#walletUpdateAddress');if(address)address.textContent=wallet;
  const active=()=>alive&&current();
  const message=(value,kind='info')=>{if(active()){status.textContent=value;status.style.color=kind==='error'?'#ff5252':kind==='success'?'#00e676':'#9ca3af';status.style.display='block';}};
  const validState=value=>{try{return value&&typeof value.blocked==='boolean'&&typeof value.other_pending==='boolean'
    &&Array.isArray(value.entries)&&value.entries.every(e=>overviewAddress(e.wallet)===overviewAddress(wallet)&&['pending','updated','rejected'].includes(e.outcome));}catch{return false;}};
  const draw=()=>{
    if(!active())return;
    const pending=state?.entries.some(e=>e.outcome==='pending');
    submit.disabled=busy||!state||state.blocked||state.preview===true||!code?.needs_update;
    close.disabled=false;
    submit.textContent=text('Обновить','Update');
    close.textContent=text('Закрыть','Close');
    section.style.display=pending||code?.needs_update?'':'none';
    const label=open.querySelector('.settings-row-text')||open;
    label.textContent=!code?text('Проверяем состояние кошелька…','Checking wallet status…'):pending?text('Обновление кошелька','Wallet update'):code.needs_update?text('Доступно обновление кошелька','Wallet update available'):text('Кошелёк обновлён','Wallet is up to date');
    if(loadError)message(loadError,'error');
    else if(!code||!state)message(text('Проверяем состояние кошелька…','Checking wallet status…'));
    else if(pending)message(text('Обновляем кошелёк. Результат появится автоматически…','Updating the wallet. The result will appear automatically…'));
    else if(state?.other_pending)message(text('Завершаем предыдущую операцию кошелька…','Completing the previous wallet operation…'));
    else if(state?.preview===true)message(text('В режиме просмотра обновление не отправляется.','Updates are not submitted in preview mode.'));
    else if(!code.needs_update)message(state.entries.at(-1)?.outcome==='updated'?text('Обновление подтверждено транзакцией и проверкой установленного кода.','The update is confirmed by its transaction and the installed code.'):text('Кошелёк обновлён. Повторное обновление не требуется.','The wallet is up to date. No further update is needed.'),'success');
    else if(state?.entries.at(-1)?.outcome==='rejected')message(text('Прежнее обновление отклонено, прежний код подтверждён. Можно заново проверить условия.','The previous update was rejected and the previous code verified. You may review the terms again.'));
    else if(code?.needs_update)message(text('Доступно обновление кошелька.','A wallet update is available.'));
    else message(text('Код кошелька совпадает с этой сборкой приложения.','The wallet code matches this app build.'));
  };
  async function load(recheck=false){
    if(!active()||busy)return;
    busy=true;loadError=null;draw();
    let phase='journal';
    try{
      const next=await invoke(recheck?'recheck_wallet_code_update_operations':'get_wallet_code_update_operations',{expectedWallet:wallet});
      if(!active())return;
      if(!validState(next))throw Error('WALLET_UPDATE_JOURNAL');
      state=next;phase='code';
      const status=await invoke('check_wallet_code_update');
      if(!active())return;
      if(!status||typeof status.needs_update!=='boolean')throw Error('WALLET_UPDATE_READ');
      code=status;
    }catch(_){
      code=null;
      loadError=phase==='journal'
        ?text('Не удалось прочитать журнал операций кошелька. Повторяем автоматически…','Could not load the wallet operation journal. Retrying automatically…')
        :text('Не удалось проверить код кошелька в сети. Повторяем автоматически…','Could not check the wallet code on the network. Retrying automatically…');
    }finally{busy=false;if(active()){cancel(timer);if(state?.blocked||!code)timer=schedule(()=>load(true),5000);draw();}}
  }
  open.onclick=()=>{if(!active())return;overlay.style.display='flex';draw();};
  close.onclick=()=>{if(!active())return;cancelAuth();overlay.style.display='none';};
  submit.onclick=async()=>{
    if(!active()||busy||submit.disabled)return;
    let passwordFailure=false;
    busy=true;draw();
    message(text('Сохраняем запрос и проверяем обновление…','Saving the request and checking the update…'));
    try{
      const password=await requestAuth(active);
      if(!password||!active())return;
      const next=await invoke('upgrade_wallet_code_with_password',{password,expectedWallet:wallet,reviewedCodeHash:code.onchain_code_hash});
      if(!active())return;
      if(!validState(next))throw Error('WALLET_UPDATE_JOURNAL');
      state=next;code=null;
    }catch(error){
      passwordFailure=/Неверный пароль|PASSWORD_INVALID|bad password/i.test(String(error));
      // Even a transport error can follow a successful durable reservation.
      // Read the original journal before making a retry available.
      if(!active())return;
      state=null;code=null;
      message(text('Результат обновления появится автоматически…','The update result will appear automatically…'));
    }finally{
      busy=false;
      if(active())await load(false);
      if(active()&&passwordFailure&&state&&!state.blocked&&code?.needs_update)
        message(text('Не удалось открыть кошелёк. Проверьте пароль.','Could not unlock the wallet. Check your password.'),'error');
    }
  };
  const updated=()=>load(false);events?.addEventListener('app-operations-updated',updated);
  const ready=load(false);
  return {ready,recover:()=>load(true),dispose(){alive=false;cancel(timer);events?.removeEventListener('app-operations-updated',updated);cancelAuth();overlay.style.display='none';}};
}
