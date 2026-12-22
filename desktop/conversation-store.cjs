'use strict';
// The main service is the sole conversation writer, including worker requests.
const fs=require('fs'),path=require('path'),crypto=require('crypto'),{isMainThread,parentPort,threadId}=require('worker_threads');
const X=require('../backend/execution-context.cjs');
const POLICY=Object.freeze({version:'conversation-store-1',attempts:8,retry_ms:80,poll_ms:20});
const instances=new Map();
function problem(code,phase,id,jobId,e,attempts,started){
 const detail={phase,code:e?.code||code,syscall:e?.syscall||null,conversation_id:id,job_id:jobId||null,pid:process.pid,thread_id:threadId,attempts,elapsed_ms:Date.now()-started,path:'conversations/'+id+'.json'};
 return Object.assign(Error(code==='CONVERSATION_CANCELLED'?'本次保存已停止，已有成功记录保留。':'会话保存未完成，已有成功版本保留；请查看保存诊断。'),{code,storage:detail,cause:e});
}
class Store{
 constructor(dataDir){this.dataDir=path.resolve(dataDir);this.dir=path.join(this.dataDir,'conversations');fs.mkdirSync(this.dir,{recursive:true});this.queues=new Map();this.owners=new Map();this.replace=(a,b)=>fs.promises.rename(a,b);}
 file(id){if(!/^[a-f0-9-]{36}$/.test(id||''))throw Object.assign(Error('会话编号无效'),{code:'CONVERSATION_ID'});return path.join(this.dir,id+'.json');}
 claim(id,jobId){if(!id)return;if(this.owners.has(id)||this.queues.has(id))throw Object.assign(Error('该会话仍在保存或结束任务，请稍候'),{code:'JOB_BUSY'});this.owners.set(id,{jobId,revoked:false});}
 revoke(id,jobId){const o=this.owners.get(id);if(o?.jobId===jobId)o.revoked=true;}
 release(id,jobId){if(this.owners.get(id)?.jobId===jobId)this.owners.delete(id);}
 async drain(id){await this.queues.get(id)?.catch(()=>{});}
 check(id,jobId,check){check?.();const owner=this.owners.get(id);if(owner&&(owner.jobId!==jobId||owner.revoked))throw Object.assign(Error('会话写入所有权已失效'),{code:'CONVERSATION_CANCELLED'});if(jobId&&!owner)throw Object.assign(Error('任务不再拥有会话写入权'),{code:'CONVERSATION_CANCELLED'});}
 record(e){try{const d=path.join(this.dataDir,'storage-diagnostics');fs.mkdirSync(d,{recursive:true});fs.writeFileSync(path.join(d,Date.now()+'-'+crypto.randomUUID()+'.json'),JSON.stringify({schema:'conversation-storage-error-1',at:new Date().toISOString(),...e.storage,public_code:e.code},null,2));}catch{}}
 async pause(check){for(let ms=0;ms<POLICY.retry_ms;ms+=POLICY.poll_ms){check();await new Promise(r=>setTimeout(r,POLICY.poll_ms));}check();}
 async replaceBounded(tmp,destination,check,info){for(let attempt=1;attempt<=POLICY.attempts;attempt++){check();try{await this.replace(tmp,destination);return;}catch(e){info.attempts=attempt;if(!['EPERM','EACCES','EBUSY'].includes(e.code)||attempt===POLICY.attempts)throw e;await this.pause(check);}}}
 async staged(destination,bytes,check,info){const tmp=destination+'.'+process.pid+'-'+threadId+'-'+crypto.randomUUID()+'.tmp';let handle;
  try{check();info.phase='temp_create';handle=await fs.promises.open(tmp,'wx');info.phase='temp_write';await handle.writeFile(bytes);await handle.sync();await handle.close();handle=null;check();info.phase=destination.endsWith('.bak')?'backup_replace':'replace';await this.replaceBounded(tmp,destination,check,info);}
  finally{await handle?.close().catch(()=>{});await fs.promises.rm(tmp,{force:true}).catch(e=>this.record(problem('CONVERSATION_TEMP_CLEANUP_FAILED','temp_cleanup',info.id,info.jobId,e,1,info.started)));}
 }
 write(c,{jobId=null,check=null}={}){
  const id=c.id,file=this.file(id),snapshot=structuredClone(c),started=Date.now(),previous=this.queues.get(id)||Promise.resolve();
  const run=previous.catch(()=>{}).then(async()=>{const info={phase:'ownership',attempts:0,id,jobId,started};const live=()=>this.check(id,jobId,check);
   try{live();let prior=null;if(fs.existsSync(file)){info.phase='read_previous';prior=await fs.promises.readFile(file);const old=JSON.parse(prior.toString('utf8'));if(old.id!==id)throw Object.assign(Error('会话身份不匹配'),{code:'CONVERSATION_CORRUPT'});if((old.storage_revision||0)!==(snapshot.storage_revision||0))throw Object.assign(Error('旧快照不能覆盖新会话'),{code:'CONVERSATION_STALE'});}
    else if(snapshot.storage_revision)throw Object.assign(Error('原会话已不存在'),{code:'CONVERSATION_STALE'});
    snapshot.storage_revision=(snapshot.storage_revision||0)+1;snapshot.updated_at=new Date().toISOString();
    // Never replace a valid backup with an invalid primary or partial JSON.
    if(prior)await this.staged(file+'.bak',prior,live,info);
    await this.staged(file,JSON.stringify(snapshot,null,2),live,info);return snapshot;
   }catch(e){const cancelled=['CANCELLED','JOB_TIMEOUT','CONVERSATION_CANCELLED'].includes(e.code),code=cancelled?'CONVERSATION_CANCELLED':['CONVERSATION_STALE','CONVERSATION_CORRUPT'].includes(e.code)?e.code:'CONVERSATION_SAVE_FAILED';const err=problem(code,info.phase,id,jobId,e,info.attempts,started);this.record(err);throw err;}
  });
  this.queues.set(id,run);run.finally(()=>{if(this.queues.get(id)===run)this.queues.delete(id);}).catch(()=>{});return run;
 }
}
function get(dataDir){const k=path.resolve(dataDir);if(!instances.has(k))instances.set(k,new Store(k));return instances.get(k);}
async function write(dataDir,c){const context=X.current();X.check();let value;if(!isMainThread){value=await require('./worker-checkpoints.cjs').request('conversation',{conversation:c,job_id:context.jobId});}else value=await get(dataDir).write(c,{jobId:context.jobId||null,check:()=>X.check()});c.storage_revision=value.storage_revision;c.updated_at=value.updated_at;return c;}
module.exports={get,write,Store,POLICY};
