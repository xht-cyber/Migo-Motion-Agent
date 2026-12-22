'use strict';
const {parentPort,isMainThread}=require('worker_threads'),crypto=require('crypto'),pending=new Map();
if(!isMainThread){parentPort.on('message',m=>{if(!m.checkpoint_reply)return;const p=pending.get(m.id);if(!p)return;pending.delete(m.id);if(!pending.size)parentPort.unref();m.error?p.reject(Object.assign(Error(m.error.message),m.error)):p.resolve(m.value);});parentPort.unref();}
function request(kind,payload){if(isMainThread)throw Error('Worker checkpoint requires production worker');const id=crypto.randomUUID(),p=new Promise((resolve,reject)=>{pending.set(id,{resolve,reject});parentPort.ref();parentPort.postMessage({checkpoint:true,id,kind,payload});});p.catch(()=>{});return p;}
module.exports={request};
