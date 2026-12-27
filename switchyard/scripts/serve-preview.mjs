import {captureSite,serveSite} from '../core/agent/site-preview.mjs';
const dir=process.argv[2];
if(!dir) throw Error('Provide the public build directory');
console.log(await serveSite(dir,await captureSite(dir),{keepAlive:true,ttl:24*60*60*1000}));
