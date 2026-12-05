/** Крутит иконку кнопки "Обновить" на 360° при клике — визуальная обратная связь. */
export function spinRefreshButton(btnEl) {
  if (!btnEl) return;
  btnEl.style.transition = "transform 0.6s ease";
  btnEl.style.transform  = "rotate(360deg)";
  setTimeout(() => {
    btnEl.style.transition = "";
    btnEl.style.transform  = "";
  }, 600);
}

/** Готовая HTML-разметка кнопки "Обновить" — единый вид на всех экранах. */
export function refreshButtonHtml(id = "btnRefresh", title = "Обновить") {
  return `
    <button id="${id}" title="${title}"
      style="flex-shrink:0; background:none; border:none; color:#888;
             font-size:18px; padding:6px 10px; cursor:pointer; line-height:1;">
      🔄
    </button>
  `;
}

/** Готовая HTML-разметка индикатора свайпа — вставлять прямо перед скроллируемым контейнером. */
export const PTR_INDICATOR_HTML = `
  <div id="ptrIndicator" style="display:none; text-align:center; padding:8px 0;
       font-size:13px; color:#888; background:#111; border-bottom:1px solid #222;">
    ↓ Тяните вниз для обновления
  </div>
`;
