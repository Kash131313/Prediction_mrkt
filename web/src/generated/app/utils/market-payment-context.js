// Сумма и claimed не доказывают источник выплаты. Контекст приходит только
// после проверки конкретного сообщения и связанной операции PM в Rust.
const PAYMENT_REASONS = {
  contract_payment: 'Поступление по событию.',
  secondary_sale: 'Выручка от продажи ставки.',
  purchase_change: 'Возврат лишней оплаты покупки ставки.',
  sale_platform_fee: 'Комиссия площадке от продажи ставки.',
  position_payout: 'Выплата по ставке.',
  position_refund: 'Возврат по ставке.',
  position_win: 'Выигрыш по ставке.',
  public_pool_refund: 'Возврат ставки из публичного пула.',
  creator_fee: 'Комиссия создателю события.',
  creator_deposit: 'Возврат залога создателя события.',
  publication_deposit: 'Возврат залога публикации.',
  platform_fee: 'Комиссия площадке по событию.',
  confiscated_deposit: 'Конфискованный залог площадке.',
  creation_fee: 'Комиссия площадке за создание события.',
  listing_fee: 'Комиссия площадке за выставление ставки.',
};

export function verifiedMarketPaymentContext(tx) {
  const context = tx?.market_context;
  const hash = value => String(value || '').replace(/^message\//, '').toLowerCase();
  const id = hash(tx?.id);
  if (!context || ![1, 2, 3].includes(context.proof_version) || tx?.is_incoming !== true
    || tx.comment !== 'Перевод от контракта #4ALL'
    || !/^[a-f0-9]{64}$/.test(id) || hash(context.message_id) !== id
    || !/^[a-f0-9]{64}$/.test(String(context.source_transaction_id || ''))
    || !Number.isSafeInteger(context.event_id) || context.event_id <= 0
    || !Object.hasOwn(PAYMENT_REASONS, context.payment_kind)
    || (context.proof_version === 1 && context.payment_kind !== 'contract_payment')
    || (context.proof_version === 2 && (!['secondary_sale', 'purchase_change',
      'sale_platform_fee', 'position_payout', 'position_refund'].includes(context.payment_kind)
      || !/^[a-f0-9]{64}$/.test(String(context.source_call_id || ''))))
    || (context.proof_version === 3 && (['contract_payment', 'position_payout'].includes(context.payment_kind)
      || !/^[a-f0-9]{64}$/.test(String(context.source_trace_id || ''))))) return null;
  const field = ({1: 'nackl_nano', 2: 'shell_nano', 3: 'usdc_nano'})[context.bet_token];
  const amount = String(context.amount_nano || '');
  if (!field || !/^[1-9]\d*$/.test(amount)
    || BigInt(amount) > (1n << 128n) - 1n
    || String(tx[field] || '') !== amount
    || ['nackl_nano', 'shell_nano', 'usdc_nano'].some(key => key !== field && String(tx[key] || '') !== '')) return null;
  return {...context, event_title: `Событие #${context.event_id}`, reason: PAYMENT_REASONS[context.payment_kind]};
}






