'use strict';
// First install only. Do not print the key or overwrite an existing key file.
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const file=path.resolve(process.argv[2]||'.env.agent');
fs.writeFileSync(file,'AGENT_STORAGE_KEY='+crypto.randomBytes(32).toString('hex')+'\n',{flag:'wx',mode:0o600});
process.stdout.write('Agent storage key file created with mode 0600.\n');
