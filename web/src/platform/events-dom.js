// Reuse unchanged event card nodes. Controls keep the original existing binding flow.
export function replaceKeepingEventCards(container,html){
 const previous=new Map([...container.querySelectorAll('[data-evid]')].map(node=>[node.dataset.evid,node]));
 container.innerHTML=html;
 for(const next of container.querySelectorAll('[data-evid]')){const old=previous.get(next.dataset.evid);if(old&&old.outerHTML===next.outerHTML)next.replaceWith(old);}
}
