// Журнал переводов этого устройства нужен, пока перевод не появился в общей истории; потом показываем только подробную карточку истории.
export function pendingOperations(operations,rows){const known=new Set(rows.map(row=>row.id));return operations.map((record,index)=>({record,index})).filter(({record})=>{const ids=[record.entry.message_id,...record.entry.progress.map(p=>p.message_id)].filter(Boolean);return !ids.some(id=>known.has(id));});}
import {senderTransferStatus} from './sender-transfer-status.js';
// Порядок экрана истории: сверху только переводы, которые ещё ждут подтверждения;
// остальное (общая история и неудачные попытки этого устройства) — строго по дате.
// Скрытые на этом устройстве записи не показываются.
export function historyItems(operations,rows,hidden=new Set()){
 const time=e=>e.created_at>1e12?Math.floor(e.created_at/1000):e.created_at;
 const ops=pendingOperations(operations,rows).filter(({record})=>!hidden.has(record.entry.message_id)).map(({record,index})=>({kind:'operation',record,index,id:record.entry.message_id,timestamp:time(record.entry),waiting:['pending','sent'].includes(senderTransferStatus(record.entry))}));
 const waiting=ops.filter(o=>o.waiting).sort((a,b)=>b.timestamp-a.timestamp);
 const rest=[...ops.filter(o=>!o.waiting),...rows.filter(row=>!hidden.has(row.id)).map(row=>({kind:'row',row,id:row.id,timestamp:row.timestamp}))].sort((a,b)=>b.timestamp-a.timestamp||String(b.id).localeCompare(String(a.id)));
 return [...waiting,...rest];
}
