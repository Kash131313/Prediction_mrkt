'use strict';
// Explicit operator entry point; never used by HTTP/service auto-start.
const fs = require('node:fs');
const p = require('./protocol.cjs');
const { Journal } = require('./journal.cjs');
const { ChainAdapter } = require('./adapter.cjs');
const m = require('./maintenance.cjs');
process.umask(0o077);
(async () => {
  const [action, ...args] = process.argv.slice(2), file = process.env.WALLET_REGISTRAR_CONFIG;
  if (!file) p.fail('CONFIG_REQUIRED');
  const source = JSON.parse(fs.readFileSync(file, 'utf8')), config = p.config(source.public);
  if (action === 'initialize') {
    if (source.enabled !== false || args.length !== 1 || args[0] !== '--fresh-install') p.fail('FRESH_INSTALL_CONFIRMATION_REQUIRED');
    m.initialize(source.dataDirectory, config, true); return { initialized: true };
  }
  if (action === 'restore') {
    if (source.enabled !== false || args.length !== 1) p.fail('RESTORE_REQUIRES_DISABLED_CONFIG');
    return m.restoreBackup(args[0], source.dataDirectory, config);
  }
  if(action==='rebind'||action==='bootstrap-code'||action==='bootstrap-wallet-code'){
    if(source.enabled!==false||args.length!==2)p.fail('REBIND_REQUIRES_DISABLED_CONFIG');
    const next=p.config(JSON.parse(fs.readFileSync(args[0],'utf8')));
    const j=new Journal(source.dataDirectory,config);
    try{await m.backupJournal(j,args[1]);return action==='bootstrap-code'?m.bootstrapCode(j,next):action==='bootstrap-wallet-code'?m.bootstrapWalletCode(j,next):m.rebind(j,next);}finally{j.close();}
  }
  if (!['backup', 'recheck', 'recover-request'].includes(action) || args.length !== 1) p.fail('INVALID_OPERATOR_COMMAND');
  const j = new Journal(source.dataDirectory, config);
  try {
    if (action === 'backup') return await m.backupJournal(j, args[0]);
    const adapter = new ChainAdapter(source.adapterBinary, file);
    if (action === 'recheck') return await m.recheck(j, adapter, args[0]);
    const st = fs.lstatSync(args[0]);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 4096) p.fail('INVALID_RECOVERY_FILE');
    return await m.recoverRequest(j, adapter, JSON.parse(fs.readFileSync(args[0], 'utf8')));
  } finally { j.close(); }
})().then(result => process.stdout.write(JSON.stringify(result) + '\n')).catch(e => {
  // No SDK output, paths, JSON input, signatures or secrets in errors.
  const safe = ['CONFIG_REQUIRED', 'JOURNAL_MISSING', 'CORRUPT_JOURNAL', 'JOURNAL_CONFIG_CHANGED', 'BOOTSTRAP_CONTEXT_CHANGED', 'BOOTSTRAP_JOURNAL_NOT_EMPTY', 'CORRUPT_BACKUP', 'INSECURE_BACKUP', 'RESTORE_TARGET_NOT_EMPTY', 'REQUEST_NOT_FOUND', 'RECHECK_NOT_READONLY', 'FRESH_INSTALL_CONFIRMATION_REQUIRED', 'INITIALIZATION_NOT_EMPTY', 'RESTORE_REQUIRES_DISABLED_CONFIG', 'REBIND_REQUIRES_DISABLED_CONFIG', 'REBIND_CONTEXT_CHANGED', 'INVALID_OPERATOR_COMMAND', 'CODE_MISMATCH'];
  process.stderr.write((safe.includes(e.code) ? e.code : 'OPERATOR_ACTION_FAILED') + '\n'); process.exitCode = 1;
});
