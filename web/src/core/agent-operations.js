// Permissions route to existing application services; this list grants no access itself.
export const AGENT_OPERATIONS=Object.freeze({
 'wallet.upgradeStatus':{scope:'read'},'wallet.prepareUpgrade':{scope:'wallet_update'},'wallet.executeUpgrade':{scope:'wallet_update',write:true},'wallet.recheckUpgrade':{scope:'read'},'wallet.history':{scope:'read'},'wallet.overview':{scope:'read'},'wallet.operations':{scope:'read'},'wallet.recheck':{scope:'read'},
 'transfer.prepare':{scope:'transfer'},'transfer.execute':{scope:'transfer',write:true},
 'market.personal':{scope:'read'},'market.offers':{scope:'read'},'market.trades':{scope:'read'},'market.settlement':{scope:'read'},'market.prepare':{scope:'market'},'market.execute':{scope:'market',write:true},'market.prepareBatch':{scope:'market'},'market.executeBatch':{scope:'market',write:true},'market.operations':{scope:'read'},'market.recheck':{scope:'read'},
 'exchange.rates':{scope:'read'},'exchange.prepare':{scope:'exchange'},'exchange.execute':{scope:'exchange',write:true},'exchange.operations':{scope:'read'},'exchange.recheck':{scope:'read'},
 'notifications.history':{scope:'notifications'},'notifications.read':{scope:'notifications',write:true},'notifications.delete':{scope:'notifications',write:true},
 'community.state':{scope:'read'},'community.like':{scope:'community',write:true},'community.follow':{scope:'community',write:true},'market.profile':{scope:'read'},'market.catalog':{scope:'read'},'market.reminder':{scope:'notifications',write:true},'notifications.settings':{scope:'notifications'},'notifications.updateSettings':{scope:'notifications',write:true},
 'admin.data':{scope:'admin'},'admin.accountHistory':{scope:'admin'},'admin.overview':{scope:'admin'},'admin.prepare':{scope:'admin'},'admin.execute':{scope:'admin',write:true},'admin.operations':{scope:'admin'},'admin.recheck':{scope:'admin'},
});
export const AGENT_SCOPES=Object.freeze([...new Set(Object.values(AGENT_OPERATIONS).map(v=>v.scope))]);
