// The app threshold/gesture, with browser overscroll prevented instead of reloading the document.
export function attachBrowserRefresh(container,onRefresh,{canStart=()=>true,onHint=()=>{}}={}){
 let start=null,armed=false,busy=false,disposed=false,wheelDistance=0,wheelCount=0,wheelTimer,pointerId=null,suppressClick=false;
 const allowed=e=>!busy&&canStart()&&container.scrollTop<=0&&!(e.composedPath?.()||[e.target]).some(node=>node?.matches?.('input,textarea,select,button,a,[contenteditable=true]')||node!==container&&node?.scrollTop>0);
 const refresh=async()=>{if(busy||disposed)return;busy=true;onHint('loading');try{await onRefresh();}finally{busy=false;if(!disposed)onHint('');}};
 const reset=()=>{start=null;armed=false;onHint('');};
 const begin=e=>{reset();if(e.touches?.length===1&&allowed(e))start=e.touches[0].clientY;};
 const move=e=>{if(start===null)return;if(e.touches?.length!==1||container.scrollTop>0||!canStart()){reset();return;}const distance=e.touches[0].clientY-start;armed=distance>=70;if(distance>10){if(e.cancelable)e.preventDefault();onHint(armed?'release':'pull');}};
 const end=()=>{const fire=armed;reset();if(fire)void refresh();};
 const pointerBegin=e=>{suppressClick=false;if(e.pointerType==='touch'||e.button!==0||!allowed(e))return;reset();pointerId=e.pointerId;start=e.clientY;};
 const pointerMove=e=>{if(pointerId!==e.pointerId||start===null)return;if(container.scrollTop>0||!canStart()){pointerId=null;reset();return;}const distance=e.clientY-start;armed=distance>=70;if(distance>10){suppressClick=true;if(e.cancelable)e.preventDefault();onHint(armed?'release':'pull');}};
 const pointerEnd=e=>{if(pointerId!==e.pointerId)return;pointerId=null;const fire=armed;reset();if(fire)setTimeout(()=>{if(!disposed)void refresh();},0);};
 const pointerCancel=()=>{pointerId=null;reset();};
 const click=e=>{if(!suppressClick)return;suppressClick=false;e.preventDefault();e.stopPropagation();};
 const wheel=e=>{if(!allowed(e)||e.deltaY>=0||e.deltaMode!==0||Math.abs(e.deltaY)>60||Math.abs(e.deltaX)>Math.abs(e.deltaY)/2||e.ctrlKey)return;wheelDistance-=e.deltaY;wheelCount++;onHint(wheelDistance>=70&&wheelCount>=3?'release':'pull');clearTimeout(wheelTimer);wheelTimer=setTimeout(()=>{const fire=wheelDistance>=70&&wheelCount>=3&&container.scrollTop<=0&&canStart();wheelDistance=wheelCount=0;onHint('');if(fire)void refresh();},140);};
 container.addEventListener('pointerdown',pointerBegin);container.addEventListener('pointermove',pointerMove);container.addEventListener('pointerup',pointerEnd);container.addEventListener('pointercancel',pointerCancel);container.addEventListener('click',click,true);
 container.addEventListener('touchstart',begin,{passive:true});container.addEventListener('touchmove',move,{passive:false});container.addEventListener('touchend',end);container.addEventListener('touchcancel',reset);container.addEventListener('wheel',wheel,{passive:true});
 return ()=>{disposed=true;clearTimeout(wheelTimer);container.removeEventListener('pointerdown',pointerBegin);container.removeEventListener('pointermove',pointerMove);container.removeEventListener('pointerup',pointerEnd);container.removeEventListener('pointercancel',pointerCancel);container.removeEventListener('click',click,true);container.removeEventListener('touchstart',begin);container.removeEventListener('touchmove',move);container.removeEventListener('touchend',end);container.removeEventListener('touchcancel',reset);container.removeEventListener('wheel',wheel);};
}
