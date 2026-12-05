// Existing journals remain compatible; sender confirmation never means recipient credit.
export function senderTransferStatus(entry){
 if(entry.execution===null)return 'pending';
 if(entry.execution===false)return 'rejected';
 const sent=entry.progress.filter(p=>p.message_id&&p.status!=='not_sent').length;
 return sent===entry.recipients.length?'sent':sent?'partial':'rejected';
}
