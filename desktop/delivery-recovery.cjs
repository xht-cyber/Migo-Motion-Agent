'use strict';

const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const Records=require('./job-records.cjs'),Artifacts=require('../backend/artifact-store.cjs');
const stopped=new Set(['FAILED','CANCELLED','INTERRUPTED','TIMED_OUT']);
const runId=/^N_\d+_[a-f0-9]+$/,jobId=/^[a-f0-9-]{36}$/;

function ownedFailedRun(dataDir,dir,onlyJob){
 const name=path.basename(dir);
 if(!runId.test(name))return false;
 try{
  if(!fs.lstatSync(dir).isDirectory())return false;
  const file=path.join(dir,'agent-record.json'),sealFile=path.join(dir,'acceptance.json');
  if(![file,sealFile].every(f=>fs.lstatSync(f).isFile()))return false;
  const bytes=fs.readFileSync(file),r=JSON.parse(bytes),seal=JSON.parse(fs.readFileSync(sealFile));
  if(r.run_id!==name||!Artifacts.pass(r.status)||!jobId.test(r.job_id||'')||onlyJob&&r.job_id!==onlyJob||
     seal.run_id!==name||seal.state!=='ACCEPTED'||seal.files?.['agent-record.json']!==Artifacts.sha(bytes))return false;
  const job=Records.readJob(dataDir,r.job_id);
  return job.id===r.job_id&&stopped.has(job.state);
 }catch{return false;}
}

function quarantine(dataDir,onlyJob){
 const root=path.join(dataDir,'results');
 if(!fs.existsSync(root)||!fs.lstatSync(root).isDirectory())return [];
 const rejected=path.join(dataDir,'.results-rejected'),moved=[];
 for(const name of fs.readdirSync(root)){
  const from=path.join(root,name);
  if(!ownedFailedRun(dataDir,from,onlyJob))continue;
  fs.mkdirSync(rejected,{recursive:true});
  if(!fs.lstatSync(rejected).isDirectory())throw Error('未提交产物隔离目录无效');
  const to=path.join(rejected,name+'-'+crypto.randomUUID());
  fs.renameSync(from,to);
  moved.push(name);
 }
 return moved;
}

function projectConversation(c,readJob,{currentJob=null,recoverUnownedPending=true}={}){
 const Tasks=require('./task-store.cjs');
 for(const m of c.messages){
  if(!m.job_id&&!(recoverUnownedPending&&m.status==='pending'))continue;
  let job;
  try{job=readJob(m.job_id);if(job.id!==m.job_id)job=null;}catch{}
  const candidate=Artifacts.pass(m.result?.status)&&job?.state!=='SUCCEEDED';
  const pending=m.status==='pending';
  if(job?.state==='RUNNING'){
   if(!candidate||currentJob===job.id)continue;
   hideResult(c,m);
   m.status='pending';
   continue;
  }
  if(job?.state!=='CANCELLED'&&!candidate&&!pending)continue;
  if(candidate)hideResult(c,m);
  m.status=job?.state==='CANCELLED'?'cancelled':'error';
  if(m.status==='cancelled')m.task_cancelled=true;
  m.error_code=job?.error?.code||(m.task_cancelled?'CANCELLED':'JOB_INTERRUPTED');
  m.error=job?.error?.message||m.error||'上次处理已中断，未交付新动作。可继续描述原任务。';
  if(job?.error?.failure_fact)m.failure_fact=job.error.failure_fact;
  Tasks.finish(c,m);
 }
}

function hideResult(c,m){
 const {run_id,plan_version}=m.result;
 const version=plan_version?.version_id;
 delete m.result;
 for(const key of ['selected_eye_run','selected_group_run']){
  if(c.taskStore?.[key]?.run_id!==run_id)continue;
  const previous=m.delivery_selection_before?.[key];
  if(previous&&c.messages.some(x=>x.result?.run_id===previous.run_id&&Artifacts.pass(x.result.status)))c.taskStore[key]=previous;
  else delete c.taskStore[key];
 }
 const current=c.taskStore?.current;
 if(version&&current?.plan_version_id===version){
  const accepted=c.taskStore.events.filter(e=>e.task_id===current.id&&e.plan_version_id&&e.plan_version_id!==version);
  current.version=accepted.length;
  if(accepted.length)current.plan_version_id=accepted.at(-1).plan_version_id;
  else delete current.plan_version_id;
 }
 const work=c.working_task;
 if(work?.published_run_id===run_id){
  const before=m.working_task_before;
  if(before?.id===work.id&&before.published_run_id&&before.published_run_id!==run_id)work.published_run_id=before.published_run_id;
  else delete work.published_run_id;
  if(work.active_interpretation?.interpretation_status==='VERIFIED')work.active_interpretation.interpretation_status='CANDIDATE';
  work.status='CHECKING';
 }
}

module.exports={projectConversation,quarantine};
