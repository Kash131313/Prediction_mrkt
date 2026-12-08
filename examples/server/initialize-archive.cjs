'use strict';
// Local first-install operation. No network requests and no overwrite.
const fs=require('node:fs'),path=require('node:path');
if(process.argv.length!==3||process.argv[2]!=='--fresh-install')throw Error('FRESH_INSTALL_REQUIRED');
const file=process.env.FINANCIAL_ARCHIVE_FILE,release=process.env.RELEASE_DIR;
if(!file||!release||!path.isAbsolute(file)||!path.isAbsolute(release))throw Error('EXPLICIT_PATHS_REQUIRED');
if(fs.existsSync(file))throw Error('ARCHIVE_ALREADY_EXISTS');
process.umask(0o077);
const {createFinancialArchive}=require(path.join(release,'server/financial-archive.js'));
const archive=createFinancialArchive({file,origin:process.env.PUSH_PUBLIC_ORIGIN,dapp:process.env.PM_DAPP_ID,
  derive:async()=>{throw Error('INITIALIZATION_ONLY');},initialize:true});
archive.close();
console.log('Fresh scoped archive initialized locally; no chain operations submitted.');
