'use strict';
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');

if(!isMainThread&&workerData?.kind==='desktop-artifact-read'){
 if(process.env.MIGO_R12_READ_AUDIT)require('../backend/resource-audit.cjs').install();
 const {root,operation,options}=workerData;
 try{
  const value=operation==='history'?require('../backend/artifact-http.cjs').history(root,options):
   require('../backend/preview.cjs').load(root,options.id);
  parentPort.postMessage({value});
 }catch(error){
  parentPort.postMessage({error:{message:error.message,code:error.code}});
 }
}

function readArtifact(root,operation,options){
 return new Promise((resolve,reject)=>{
  const worker=new Worker(__filename,{workerData:{kind:'desktop-artifact-read',root,operation,options}});
  let answered=false;
  worker.once('message',reply=>{
   answered=true;
   if(reply.error)reject(Object.assign(Error(reply.error.message),{code:reply.error.code}));
   else resolve(reply.value);
  });
  worker.once('error',reject);
  worker.once('exit',code=>{if(!answered)reject(Error('后台动作读取提前结束（'+code+'）'));});
 });
}

module.exports={readArtifact};
