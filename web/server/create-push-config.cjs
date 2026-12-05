'use strict';
// Run on the deployment host. Refuses to overwrite existing signing keys.
const fs=require('node:fs'),path=require('node:path'),webpush=require('web-push');
const target=process.argv[2]?path.resolve(process.argv[2]):path.join(__dirname,'.env.web-push');
const keys=webpush.generateVAPIDKeys();const fd=fs.openSync(target,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL,0o600);
try{fs.writeFileSync(fd,`WEB_PUSH_PUBLIC_KEY=${keys.publicKey}\nWEB_PUSH_PRIVATE_KEY=${keys.privateKey}\nWEB_PUSH_SUBJECT=https://app.4all.website\n`);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}console.log('Web Push configuration created; private key was not printed.');
