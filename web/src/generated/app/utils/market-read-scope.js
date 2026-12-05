// Owns read requests and subscriptions for one mounted market screen.
// Closing a view invalidates replies; it does not cancel a signed operation.
export function createMarketReadScope(isMounted = () => true) {
  let closed = false;
  let generation = 0;
  const requests = new Map();
  const cleanups = new Set();
  const active = () => !closed && isMounted();
  function own(cleanup) {
    if (!active()) { cleanup(); return; }
    cleanups.add(cleanup);
  }
  return {
    active,
    begin(kind) {
      const epoch = generation;
      const ticket = {};
      requests.set(kind, ticket);
      return () => active() && epoch === generation && requests.get(kind) === ticket;
    },
    invalidate() { generation++; requests.clear(); },
    own,
    async subscribe(listen, name, handler) {
      try {
        const unlisten = await listen(name, (...args) => { if (active()) handler(...args); });
        // Registration may finish after navigation. Release that listener too.
        own(unlisten);
      } catch { /* Polling and manual refresh remain available. */ }
    },
    close() {
      if (closed) return;
      closed = true;
      generation++;
      requests.clear();
      for (const cleanup of cleanups) { try { cleanup(); } catch {} }
      cleanups.clear();
    },
  };
}

const MARKET_VIEW_FOCUS_SELECTORS = ["#searchInput","#myBetsSearchInput","#myEventsSearchInput","#myHistSearchInput",
  "#range-catalog","#range-my-bets","#range-my-events","#range-my-history","#range-my-incoming",
  "#range-trade-listings","#range-trade-positions","#range-trade-history"];
export function captureMarketView(content) {
  for (const selector of MARKET_VIEW_FOCUS_SELECTORS) {
    const input=content.querySelector(selector);
    if (input && input.ownerDocument.activeElement===input) return {
      scrollTop:content.scrollTop,focused:true,selector,start:input.selectionStart,end:input.selectionEnd,direction:input.selectionDirection,
    };
  }
  return {scrollTop:content.scrollTop,focused:false};
}

export function restoreMarketView(content,state) {
  if (state.focused && MARKET_VIEW_FOCUS_SELECTORS.includes(state.selector)) {
    const input=content.querySelector(state.selector);
    if (input) {
      input.focus({preventScroll:true});
      if (typeof input.setSelectionRange==="function") {
        try { input.setSelectionRange(state.start,state.end,state.direction); } catch {}
      }
    }
  }
  content.scrollTop=state.scrollTop;
}
