// Признак «сейчас идёт подпись или отправка операции». Его отмечает VaultSession.withSecret —
// через него проходят все денежные действия. Обновление сайта ждёт, пока операций нет (15.11.2026).
let active = 0;
const idle = new Set();

export function operationStarted() {
  active++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    active = Math.max(0, active - 1);
    if (!active) for (const callback of [...idle]) { try { callback(); } catch {} }
  };
}

export const operationActive = () => active > 0;

export function onOperationsIdle(callback) {
  idle.add(callback);
  return () => idle.delete(callback);
}
