// Свежесть кошелька и уведомлений (13.11.2026) — то же правило, что у маркета:
// основное — сигнал сервера по потоку своего кошелька; запасное — одна проверка
// раз в 30 с, только у открытой вкладки; свёрнутая вкладка закрывает соединение,
// а при возвращении переподключается и сразу просит экраны обновиться.
// Экраны слушают window-событие '4all-wallet-signal' с detail.kind:
// 'history' (новая операция, значит и баланс), 'notifications', 'refresh' (проверить всё).
export const WALLET_CHECK_MS=30000;
export class WalletSignals{
 #archive;#signal;#emit;#doc;#timer=null;#loop=null;#controller=null;#stopped=true;#visibility=null;#delay=1000;#setTimer;#clearTimer;#wait;
 constructor({archive,emit=detail=>globalThis.dispatchEvent?.(new CustomEvent('4all-wallet-signal',{detail})),doc=globalThis.document,setTimer=setInterval,clearTimer=clearInterval,wait=ms=>new Promise(r=>setTimeout(r,ms))}={}){this.#archive=archive;this.#emit=emit;this.#doc=doc;this.#setTimer=setTimer;this.#clearTimer=clearTimer;this.#wait=wait;}
 get running(){return !this.#stopped;}
 start(){
  if(!this.#archive?.walletStream||!this.#stopped)return;this.#stopped=false;
  if(this.#doc&&!this.#visibility){this.#visibility=()=>this.#sync(true);this.#doc.addEventListener('visibilitychange',this.#visibility);}
  this.#sync(false);
 }
 stop(){this.#stopped=true;this.#controller?.abort();this.#controller=null;if(this.#timer){this.#clearTimer(this.#timer);this.#timer=null;}if(this.#visibility){this.#doc?.removeEventListener('visibilitychange',this.#visibility);this.#visibility=null;}}
 #hidden(){return !!this.#doc?.hidden;}
 #sync(returned){
  if(this.#stopped)return;
  if(this.#hidden()){this.#controller?.abort();this.#controller=null;if(this.#timer){this.#clearTimer(this.#timer);this.#timer=null;}return;}
  if(!this.#timer)this.#timer=this.#setTimer(()=>{if(!this.#hidden())this.#emit({kind:'refresh',fallback:true});},WALLET_CHECK_MS);
  if(returned)this.#emit({kind:'refresh',returned:true});
  if(!this.#loop)this.#loop=this.#run().finally(()=>{this.#loop=null;});
 }
 async #run(){
  while(!this.#stopped&&!this.#hidden()){
   const controller=new AbortController();this.#controller=controller;let opened=false;
   try{await this.#archive.walletStream({signal:controller.signal,onEvent:kind=>{if(kind==='ready'){if(opened)return;opened=true;this.#delay=1000;return;}this.#emit({kind});}});}
   catch(error){if(error?.message==='ARCHIVE_AUTH_REQUIRED'){await this.#wait(30000);}}
   finally{if(this.#controller===controller)this.#controller=null;}
   if(this.#stopped||this.#hidden())return;
   // Обрыв связи: после переподключения экраны проверят всё (могли пропустить сигнал).
   if(opened)this.#emit({kind:'refresh',reconnected:true});
   await this.#wait(this.#delay);this.#delay=Math.min(this.#delay*2,30000);
  }
 }
}
