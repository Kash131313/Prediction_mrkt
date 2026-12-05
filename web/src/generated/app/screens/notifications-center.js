import { loadOlderNotifications, getNotificationArchiveStatus, retryNotificationArchiveUpload } from '../utils/notifications.js';
import { isAuthenticated, getSessionGeneration } from "../utils/session.js";
import { getCurrentWalletAddress } from "../utils/wallet-identity.js";
import { registerScreen, navigateTo, getCurrentScreen } from "../utils/router.js";
import { invoke } from "../utils/tauri-mock.js";
import { mapBlockchainEvent } from "../utils/market-data.js";
import {
  getNotifications,
  getUnreadNotificationCount,
  markAllNotificationsRead,
  markNotificationRead,
  deleteNotifications,
  subscribeNotificationCount,
  resyncNow,
  getNotificationFeedStatus,
} from "../utils/notifications.js";
import { attachPullToRefresh, PTR_INDICATOR_HTML } from "../utils/pull-to-refresh.js";
import { getLocale } from "../utils/i18n.js";

function formatTime(ts) {
  try {
    return new Date(ts).toLocaleString(getLocale(), {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

// Название события и текст уведомления могут попасть сюда из публичных данных
// блокчейна. Показываем их только как текст: автор события не должен иметь
// возможности внедрить разметку в центр уведомлений.
function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}


// Имена отправителей «Новое поступление» берём из истории кошелька (сервер их не знает).
// Запрашиваем редко и запоминаем, чтобы при перерисовке ленты имя не мерцало.
let senderNames = null, senderNamesAt = 0, senderNamesLoading = false;
const senderIds = item => [item.data?.transactionId, item.transactionId, String(item.id || "").replace(/^(chain-)?tx-/, "")].filter(Boolean);
function senderName(item) { if (!senderNames) return ""; for (const id of senderIds(item)) if (senderNames[id]) return senderNames[id]; return ""; }
function refreshSenderNames(onReady) {
  if (senderNamesLoading || (senderNames && Date.now() - senderNamesAt < 120000)) return;
  senderNamesLoading = true;
  invoke("web_sender_names").then(names => { const changed = JSON.stringify(names || {}) !== JSON.stringify(senderNames || {}); senderNames = names || {}; senderNamesAt = Date.now(); if (changed) onReady(); })
    .catch(() => { senderNamesAt = Date.now(); senderNames ||= {}; }).finally(() => { senderNamesLoading = false; });
}
export function initNotificationsCenterScreen() {
  registerScreen(
    "notifications-center",
    () => `
      <div class="market-page" style="background:#0d0d0d;">
        <div class="market-header">
          <button class="back-btn" id="btnNotifBack">
            <span class="back-arrow">←</span><span>${getLocale().startsWith("ru")?"Назад":"Back"}</span>
          </button>
          <span class="market-title">${getLocale().startsWith("ru")?"🔔 Уведомления":"🔔 Notifications"}</span>

        </div>

        ${PTR_INDICATOR_HTML}

        <div id="notifContent" style="padding:16px; flex:1; overflow-y:auto; -webkit-overflow-scrolling:touch;">
          <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:12px;">
            <div style="font-size:12px; color:#888;">
              ${getLocale().startsWith("ru")?"Непрочитанных:":"Unread:"} <span id="notifUnreadCount">${getUnreadNotificationCount()}</span>
            </div>
            <div style="display:flex; gap:7px;">
              <button id="btnNotifSelect"
                style="background:#111; border:1px solid #2a2a2a; border-radius:8px; padding:8px 10px; color:#e0e0e0; font-size:12px; cursor:pointer;">
                ${getLocale().startsWith("ru")?"Выбрать":"Select"}
              </button>
              <button id="btnNotifReadAll"
                style="background:#111; border:1px solid #2a2a2a; border-radius:8px; padding:8px 10px; color:#e0e0e0; font-size:12px; cursor:pointer;">
                ${getLocale().startsWith("ru")?"Прочитать всё":"Mark all read"}
              </button>
            </div>
          </div>
          <div id="notifSelectionBar" style="display:none; align-items:center; justify-content:space-between;
               gap:10px; margin-bottom:12px; padding:10px 12px; border:1px solid #245f45;
               border-radius:10px; background:#102018; font-size:12px; color:#b7d9c2;">
            <span id="notifSelectedCount">${getLocale().startsWith("ru")?"Выбрано: 0":"Selected: 0"}</span>
            <div style="display:flex; gap:8px;">
              <button id="btnNotifCancelSelection" style="background:#182018; border:1px solid #396047; border-radius:7px; padding:6px 9px; color:#d5eadb; font-size:12px; cursor:pointer;">${getLocale().startsWith("ru")?"Отмена":"Cancel"}</button>
              <button id="btnNotifDeleteSelected" style="background:#2a1010; border:1px solid #a63737; border-radius:7px; padding:6px 9px; color:#ff9696; font-size:12px; cursor:pointer;">${getLocale().startsWith("ru")?"Удалить":"Delete"}</button>
            </div>
          </div>
          <div id="notifActionStatus" role="status" hidden style="padding:10px;color:#aaa;font-size:12px;line-height:1.5;overflow-wrap:anywhere"></div>
          <div id="notifFeed"></div><button id="btnNotifArchiveMore" class="market-load-more" type="button"></button>
        </div>
      </div>
    `,
    (root) => {
      let unlistenBadge = null;
      let selectionMode = false;
      let alive = true;
      const generation=getSessionGeneration(), wallet=getCurrentWalletAddress();
      const current=()=>alive && isAuthenticated() && generation===getSessionGeneration() && wallet===getCurrentWalletAddress() && getCurrentScreen()==='notifications-center';
      const tr=(ru,en)=>getLocale().startsWith('ru')?ru:en;
      function clearActionStatus(){const status=root.querySelector('#notifActionStatus');status.hidden=true;status.textContent='';}
      async function safely(fn){
        clearActionStatus();const status=root.querySelector('#notifActionStatus');
        try{await fn();}catch{if(current()){status.textContent=tr('Не удалось сохранить изменение. Попробуйте ещё раз.','Could not save the change. Please try again.');status.hidden=false;}}
      }

      const selectedNotificationIds = new Set();

      function updateSelectionControls() {
        const selectedCount = selectedNotificationIds.size;
        root.querySelector("#notifSelectionBar").style.display = selectionMode ? "flex" : "none";
        root.querySelector("#btnNotifSelect").textContent = selectionMode ? tr("Готово","Done") : tr("Выбрать","Select");
        root.querySelector("#notifSelectedCount").textContent = `${tr("Выбрано:","Selected:")} ${selectedCount}`;
        const deleteBtn = root.querySelector("#btnNotifDeleteSelected");
        deleteBtn.disabled = selectedCount === 0;
        deleteBtn.style.opacity = selectedCount ? "1" : "0.45";
      }

      root.querySelector('#btnNotifArchiveMore').addEventListener('click', () => {
        if (current()) void loadOlderNotifications().catch(() => {});
      });
      async function initialHistory(){
        if(!current() || document.hidden)return;
        await loadOlderNotifications({initialOnly:true}).catch(()=>{});
      }
      const archiveConnected = () => { if (current()) { void retryNotificationArchiveUpload(); void initialHistory(); } };
      window.addEventListener('archive-access-connected', archiveConnected);
      // Retry unavailable sources automatically without opening a password form
      // or advancing a source whose first page has already been loaded.
      const historyRetry=setInterval(()=>{void initialHistory();},8000);
      function renderFeed() {
        const archive=getNotificationArchiveStatus(),more=root.querySelector('#btnNotifArchiveMore');
        more.hidden=!archive.more;more.disabled=archive.busy;more.textContent=tr('Загрузить ещё','Load more');
        const feedEl = root.querySelector("#notifFeed");
        const state=getNotificationFeedStatus();
        const items = getNotifications().filter(item=>!item.legacy);
        root.querySelector('#btnNotifReadAll').disabled=!state.ready || !getNotifications().some(item=>!item.read && !item.legacy);
        root.querySelector('#btnNotifSelect').disabled=!state.ready || !items.length;
        if (!items.length) {
          feedEl.innerHTML = `
            <div style="text-align:center; color:#666; padding:40px 12px;">
              ${!state.ready ? tr("Загрузка…","Loading…") : tr("Уведомлений пока нет","No notifications yet")}
            </div>
          `;
          updateSelectionControls();
          return;
        }

        feedEl.innerHTML = items.map(item => `
          <button data-notif-id="${escapeHtml(item.id)}"
            style="width:100%; text-align:left; background:${selectedNotificationIds.has(String(item.id)) ? "#10261a" : (item.read ? "#111" : "#151d15")};
                   border:1px solid ${selectedNotificationIds.has(String(item.id)) ? "#2ccf7d" : (item.read ? "#1f1f1f" : "#25452d")}; border-radius:12px;
                   padding:12px; color:#e0e0e0; cursor:pointer; margin-bottom:10px;">
            <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:10px; margin-bottom:6px;">
              <div style="display:flex; align-items:flex-start; gap:8px; min-width:0;">
                ${selectionMode ? `<span style="width:18px; height:18px; display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; border:1px solid ${selectedNotificationIds.has(String(item.id)) ? "#2ccf7d" : "#666"}; border-radius:50%; color:#07130c; background:${selectedNotificationIds.has(String(item.id)) ? "#2ccf7d" : "transparent"}; font-size:12px;">${selectedNotificationIds.has(String(item.id)) ? "✓" : ""}</span>` : ""}
                <div style="font-size:13px; font-weight:600; color:${item.read ? "#e0e0e0" : "#8ef5a8"};">
                  ${escapeHtml(item.title)}
                </div>
              </div>
              <div style="font-size:10px; color:#777; white-space:nowrap;">
                ${formatTime(item.timestamp)}
              </div>
            </div>
            <div style="font-size:12px; color:#b8b8b8; line-height:1.5;">
              ${escapeHtml(senderName(item) ? `${item.body} · ${tr("от", "from")} ${senderName(item)}` : item.body)}
            </div>
          </button>
        `).join("");

        refreshSenderNames(() => { if (current()) renderFeed(); });
        feedEl.querySelectorAll("[data-notif-id]").forEach(btn => {
          btn.addEventListener("click", async () => {
            clearActionStatus();
            const notifId = btn.dataset.notifId;
            const item = getNotifications().find(n => n.id === notifId);
            if (!item) return;
            if (selectionMode) {
              if (selectedNotificationIds.has(notifId)) selectedNotificationIds.delete(notifId);
              else selectedNotificationIds.add(notifId);
              renderFeed();
              return;
            }
            try{await markNotificationRead(notifId);}catch{await safely(()=>Promise.reject());return;}
            if(!current())return;
            await invoke('web_notification_open',{card:item});return;
            // 07.08.2026: сохранённые ключи теперь зашифрованы в Rust под
            // паролем кошелька, не в localStorage — см. admin-market.js.
            if (item.targetScreen === "admin-market") {
              const hasSaved = await invoke("has_saved_admin_keys").catch(() => false);
              if(!current())return;
              if (!hasSaved) {
                navigateTo("settings");
                return;
              }
            }
            // Уведомление — это самостоятельный предыдущий экран. Передаём
            // его явно, потому что у SPA-роутера нет браузерного history и
            // иначе целевые экраны возвращают в свои жёстко заданные разделы.
            const targetParams = {
              ...(item.params || {}),
              returnToScreen: "notifications-center",
            };
            // Уведомления о событии хранят только его ID — это нормально для
            // компактного локального журнала. Экран market-event, напротив,
            // работает с полной карточкой события. Раньше ID передавали как
            // есть, из-за чего страница открывалась пустой (undefined).
            if (item.targetScreen === "market-event" && item.params?.eventId != null) {
              const rawEvent = await invoke("get_market_event", {
                eventId: Number(item.params.eventId),
              }).catch(() => null);
              if(!current())return;
              if (rawEvent) {
                navigateTo("market-event", {
                  ...targetParams,
                  event: mapBlockchainEvent(rawEvent),
                });
              } else {
                // Не рисуем пустую карточку при временной проблеме сети или
                // старом событии, которое уже нельзя прочитать из цепочки.
                navigateTo("notifications-center");
              }
              return;
            }
            if (item.targetScreen) {
              navigateTo(item.targetScreen, targetParams);
            } else {
              renderFeed();
            }
          });
        });
        updateSelectionControls();
      }

      root.querySelector("#btnNotifBack").addEventListener("click", () => navigateTo("main"));
      root.querySelector("#btnNotifReadAll").addEventListener("click", () => {
        safely(async()=>{await markAllNotificationsRead();if(current())renderFeed();});
      });
      root.querySelector("#btnNotifSelect").addEventListener("click", () => {
        selectionMode = !selectionMode;
        selectedNotificationIds.clear();
        renderFeed();
      });
      root.querySelector("#btnNotifCancelSelection").addEventListener("click", () => {
        selectionMode = false;
        selectedNotificationIds.clear();
        renderFeed();
      });
      root.querySelector("#btnNotifDeleteSelected").addEventListener("click", async () => {
        if (!selectedNotificationIds.size) return;
        await safely(async()=>{
          await deleteNotifications([...selectedNotificationIds]);
          if(!current())return;
          selectionMode = false;
          selectedNotificationIds.clear();
          renderFeed();
        });
      });
      async function forceRecheck() {
        await Promise.allSettled([resyncNow(),retryNotificationArchiveUpload(),initialHistory()]);
        if(current())renderFeed();
      }

      const detachRefresh=attachPullToRefresh(root.querySelector("#notifContent"), root.querySelector("#ptrIndicator"), forceRecheck);

      unlistenBadge = subscribeNotificationCount((count) => {
        const el = root.querySelector("#notifUnreadCount");
        if (el) el.textContent = count;
        renderFeed();
      });

      renderFeed();
      forceRecheck();

      root.__cleanupNotificationsCenter = () => {
        alive=false;clearInterval(historyRetry);detachRefresh?.();window.removeEventListener('archive-access-connected', archiveConnected);
        if (unlistenBadge) unlistenBadge();
      };
    }
  );
}
