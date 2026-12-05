import { mergeMarketPage } from './market-pages.js';
import { marketCardPhase } from './market-catalog.js';

// Replace an already loaded catalog only after all its pages have been read.
// Failed/late reads keep the visible cards and the current pagination intact.
export function createLiveCatalog({active,events,begin,read,map,commit,changed,error=()=>{},now=()=>Date.now()}) {
  let inFlight=false, queued=false, timeKey=null, lastAttempt=-Infinity;
  async function refresh() {
    const previous=events();
    if (!active() || !Array.isArray(previous)) return;
    if(inFlight){queued=true;return;}
    const current=begin(); inFlight=true;lastAttempt=now();
    try {
      let rows=[], before=null, page;
      do {
        page=mergeMarketPage(await read(before),rows,before,map);
        if (!active() || !current() || events()!==previous) return;
        rows=page.events;before=page.cursor;
      } while(page.hasMore && rows.length<Math.max(20,previous.length));
      const old=new Map(previous.map(e=>[e.id,e]));
      rows=rows.map(event=>{
        const saved=old.get(event.id);
        return saved?{...event,creator:typeof event.creator==='object'?event.creator:typeof saved.creator==='object'?saved.creator:event.creator,creatorAddress:saved.creatorAddress||event.creatorAddress,opponentName:saved.opponentName||event.opponentName}:event;
      });
      const same=JSON.stringify(rows)===JSON.stringify(previous);commit({...page,events:rows});error(false);if(!same)changed();
    } catch { if(active()&&current())error(true); }
    finally { inFlight=false; if(queued){queued=false;void refresh();} }
  }
  function tick() {
    if(!active())return;
    const rows=events();if(!Array.isArray(rows))return;
    const seconds=Math.floor(now()/1000);
    const key=JSON.stringify([Math.floor(seconds/60),rows.map(e=>[e.id,marketCardPhase(e,seconds)])]);
    if(timeKey!==null && key!==timeKey)changed();
    timeKey=key;
    // Also recover a missed stream event or an unavailable marker baseline.
    if(now()-lastAttempt>=30000)void refresh();
  }
  return {refresh,tick};
}
