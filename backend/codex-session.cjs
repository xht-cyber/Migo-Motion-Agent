'use strict';

const fs=require('node:fs'),path=require('node:path'),X=require('./execution-context.cjs');
const POLICY='migo-codex-session-1';
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);

function bind(c,artifact,work){
 const ctx=X.current(),record=artifact?.record;
 // Use only the product's selected, already inspected artifact and task ID.
 ctx.codexScope=uuid(c.id)&&uuid(ctx.jobId)&&ctx.conversationId===c.id?{
  conversation_id:c.id,task_id:work?.id||null,parent_run_id:record?.run_id||null,
  parent_version_id:record?.plan_version?.version_id||null,parent_job_id:record?.job_id||null,
  published_by_job:new Map(c.messages.filter(m=>m.job_id&&m.status!=='error'&&!m.task_cancelled&&
   ['PASS','PASS_WITH_WARNINGS'].includes(m.result?.status)).map(m=>[m.job_id,m.result.run_id]))
 }:null;
}

function fileOf(data,conversationId){
 return uuid(conversationId)&&typeof data==='string'&&path.isAbsolute(data)?
  path.join(data,'codex-session-links',conversationId+'.json'):null;
}

function read(file){
 try{return JSON.parse(fs.readFileSync(file,'utf8'));}
 catch{return null;}
}

function plan(ctx,{fresh=false}={}){
 const scope=ctx.codexScope;
 const file=scope&&scope.conversation_id===ctx.conversationId&&uuid(ctx.jobId)?fileOf(ctx.dataDir,scope.conversation_id):null;
 if(!file)return {mode:'ephemeral'};
 const previous=fresh?null:read(file);
 const sameTask=previous?.task_id===scope.task_id;
 const previousOutput=scope.published_by_job.get(previous?.job_id);
 const sameParent=previousOutput?previousOutput===scope.parent_run_id:
  previous?.parent_run_id===scope.parent_run_id&&previous?.parent_version_id===scope.parent_version_id;
 const producedParent=!!scope.parent_job_id&&scope.parent_job_id===previous?.job_id;
 const threadId=previous?.policy===POLICY&&previous.conversation_id===scope.conversation_id&&uuid(previous.thread_id)&&
  sameTask&&(sameParent||producedParent)?previous.thread_id:null;
 return {mode:threadId?'resume':'start',threadId,file,scope,jobId:ctx.jobId};
}

function remember(turn,threadId){
 if(!turn.file||!uuid(threadId))return false;
 X.check();
 try{
  fs.mkdirSync(path.dirname(turn.file),{recursive:true});
  require('../desktop/job-records.cjs').atomic(turn.file,{
   policy:POLICY,conversation_id:turn.scope.conversation_id,task_id:turn.scope.task_id,
   parent_run_id:turn.scope.parent_run_id,parent_version_id:turn.scope.parent_version_id,
   job_id:turn.jobId,thread_id:threadId
  });
  return true;
 }catch{return false;}
}

function forget(data,conversationId){
 const file=fileOf(data,conversationId);
 if(file)fs.rmSync(file,{force:true});
}

function wire(payload,turn){
 if(turn?.mode!=='resume')return payload;
 const system=payload.messages.find(m=>m.role==='system');
 const current=payload.messages.findLast(m=>m.role==='user');
 // The actual selected version and current tool result are in this user
 // message. Earlier assistant turns already live in the resumed thread.
 return system&&current?{...payload,messages:[system,current]}:payload;
}

module.exports={POLICY,uuid,bind,plan,remember,wire,forget};
