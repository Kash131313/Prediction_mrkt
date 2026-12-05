export const APP_EXCHANGE_COMMANDS=Object.freeze(['get_exchange_rates','get_exchange_preview','get_exchange_operations','recheck_exchange_operations','exchange_tokens_with_password','start_exchange_sse','stop_exchange_sse','recheck_wallet_transfer_operations','recheck_wallet_code_update_operations']);
export function appExchangeError(error){const code=typeof error==='string'?error:error?.message;
 if(code==='WALLET_DECRYPT_FAILED')return 'EXCHANGE_PASSWORD';
 if(code==='TRANSFER_PENDING')return 'EXCHANGE_PENDING';
 if(['EXCHANGE_CHANGED','EXCHANGE_EXPIRED'].includes(code))return code;
 return /^(?:EXCHANGE|ARCHIVE|SESSION|APP|WALLET)_[A-Z_]+$/.test(code||'')?code:'EXCHANGE_READ';
}
