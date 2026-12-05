// Read-only recovery of saved market operations. Never signs or resends payments.
import { invoke } from "./tauri-mock.js";
import { getLang } from "./i18n.js";

// Match the native journal enum. An unfamiliar state is not proof of completion.
const marketOperationStates = new Set([
  "pending", "created", "rejected", "bet_placed", "invitation_accepted", "refunded", "dispute_opened",
  "position_bought", "payout_received", "payout_empty", "settlement_advanced", "settlement_unchanged",
  "event_finalized", "finalization_unchanged", "timeout_applied", "timeout_unchanged", "result_announced",
  "resolution_cancelled", "resolution_unchanged", "cancellation_applied", "cancellation_unchanged", "cancellation_observed",
  "private_result_proposed", "private_result_cooling", "private_result_resolved", "private_result_cancelled",
  "private_result_unchanged", "invitation_declined", "listing_changed", "listing_refunded", "listing_unchanged",
  "publication_approved", "publication_refunded", "admin_decision_applied", "admin_decision_superseded", "admin_decision_unchanged",
]);

export function mountMarketRecovery(root, { onBlocked = () => {}, onRecovered = () => {}, anchor = ".market-header", canCheck = () => true, fastPending = () => false } = {}) {
  const panel = document.createElement("section");
  panel.className = "market-operation-status";
  panel.setAttribute("role", "status");
  panel.hidden = true;
  root.querySelector(anchor)?.after(panel);
  let closed = false, loaded = false, loadError = false, lastBlocked = null;
  let records = [], activeRead = null, timer, queued = false, failures = 0;
  const live = () => !closed && root.isConnected && panel.isConnected;
  const text = (en, ru) => getLang() === "ru" ? ru : en;
  const pending = () => records.some(item => item.outcome.state === "pending");
  function render() {
    if (!live()) return;
    const blocked = !loaded || loadError || pending();
    if (blocked !== lastBlocked) {lastBlocked = blocked;onBlocked(blocked);}
    // Completed actions already appear in events and personal positions. Do not
    // put a technical journal or transaction IDs above the event catalog.
    panel.hidden = !loaded || !loadError && !pending();
    panel.textContent = loadError
      ? text("Could not load operations. Retrying automatically…", "Не удалось загрузить операции. Повторяем автоматически…")
      : pending() ? text("Checking the operation result…", "Проверяем результат операции…") : "";
  }
  function schedule(delay) {
    clearTimeout(timer);
    if (live()) timer = setTimeout(() => {
      if (!live()) return;
      if (document.hidden || !canCheck()) {schedule(5000);return;}
      return refresh(true);
    }, delay);
  }
  function refresh(recheck = false) {
    if (!live()) return Promise.resolve();
    if (activeRead) {queued = true;return activeRead;}
    if (recheck && (document.hidden || !canCheck())) {schedule(5000);return Promise.resolve();}
    activeRead = (async () => {
      let recovered = false;
      try {
        const next = await Promise.resolve().then(() => invoke(recheck ? "recheck_market_operations" : "get_market_operations"));
        if (!live()) return;
        if (!Array.isArray(next) || next.length > 256 || next.some(item => !marketOperationStates.has(item?.outcome?.state))) throw new Error("Invalid journal response");
        recovered = pending() && !next.some(item => item.outcome.state === "pending");
        records = next;loadError = false;failures = 0;
      } catch (_) {
        if (live()) {loadError = true;failures++;}
      } finally {
        activeRead = null;
        if (live()) {
          loaded = true;render();
          if (recovered) {try {Promise.resolve(onRecovered(records)).catch(() => {});} catch { /* The saved receipt is unchanged. */ }}
          const delay = queued || !recheck && pending() && !loadError ? 0
            : fastPending(records) ? 500 : loadError ? Math.min(30000,5000 * 2 ** Math.min(failures - 1,3)) : pending() ? 5000 : 30000;
          queued = false;schedule(delay);
        }
      }
    })();
    return activeRead;
  }
  const resume = () => {if (!document.hidden && live()) void refresh(true);};
  document.addEventListener("visibilitychange", resume);
  const operationsUpdated=()=>{if(live())void refresh();};
  (typeof window!=="undefined"?window:null)?.addEventListener?.("app-operations-updated",operationsUpdated);
  refresh.dispose = () => {if (closed) return;closed = true;clearTimeout(timer);document.removeEventListener("visibilitychange",resume);(typeof window!=="undefined"?window:null)?.removeEventListener?.("app-operations-updated",operationsUpdated);};
  root.__cleanupMarketRecovery = refresh.dispose;
  render();void refresh();
  return refresh;
}
