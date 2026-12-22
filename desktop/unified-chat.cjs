'use strict';
// Only complete local help utterances are short-circuited. This is not an
// action parser: every other utterance goes unchanged to the existing designer.
const HELP=new Set(['你能做什么','能做什么','有哪些功能','能生成新动作吗','能眨眼吗','能调整疑惑/开心风格吗','软件通过是否代表真机通过']);
const normalize=t=>String(t||'').trim().replace(/[？?。！!]+$/u,'');
const Failure=require('../backend/failure-fact.cjs');
const fs=require('node:fs'),path=require('node:path');
const {clean}=require('../backend/privacy.cjs');
const failureQuestion=/^(?:(?:我问你|我想知道|请(?:先)?(?:告诉我|说明|解释(?:一下)?)?)\s*)?(?:(?:刚才|上次|这次|这一步|这个任务|这个动作|这组动作|它)\s*)?(?:为什么(?:这次|又|会|还是)?失败|为什么没(?:有)?(?:完成|成功|生成(?:动作(?:文件)?)?)|怎么回事|(?:又)?哪(?:里|儿)出错|错在哪(?:里|儿)?|(?:具体)?(?:问题|错误|原因)出?在哪(?:里|儿)?|卡在哪(?:里|儿|一步)|这个报错是什么意思)(?:了)?(?:吗|呢)?$/u;
const explainOnly=/^(?:先|只)?(?:解释|说明)(?:一下)?(?:原因)?$|^(?:先|暂时)?(?:别|不要)(?:继续)?生成(?:动作(?:文件)?)?$/u;
const failureReason=/^(?:(?:请|那|所以)\s*)?(?:(?:当前|本次|这次|上次|刚才|这一轮)(?:的)?\s*)?(?:失败的原因|没成功的原因|具体问题|原因)是什么(?:呢|啊)?$/u;
function isFailureInquiry(text,{hasFailure=false}={}){
 // Every clause must be a question or an explanation-only qualifier. A
 // request to retry belongs to the existing conversation decision path.
 const clauses=text.split(/[，,。！？!?；;\n]+/u).map(s=>s.trim()).filter(Boolean);
 const asksReason=s=>failureQuestion.test(s)||hasFailure&&failureReason.test(s);
 return clauses.some(asksReason)&&clauses.every(s=>asksReason(s)||explainOnly.test(s));
}
function local(text,c){
 const t=normalize(text);
 if(HELP.has(t))return require('./capability-answer.cjs').answer(t,{generated:true});
 if(isFailureInquiry(t,{hasFailure:!!Failure.latestUnpublished(c.messages||[])})){
  return Failure.direct('这次失败怎么回事',c.messages||[],{unpublishedOnly:true})||
   {topic:'失败原因',provider:'本地任务记录',text:'这段对话里暂时没有能核对的失败原因。请打开出现失败的那段对话，我可以根据记录说明。',followups:[]};
 }
 return null;
}
function recordedFailure(c,latest,dataDir){
 const fact=latest.fact;
 const message=(c.messages||[]).find(m=>m.id===latest.message_id);
 const base={message_id:latest.message_id,summary:clean(latest.summary,700),artifact_status:fact.artifact_status,
  ...(message?.candidate_preview?{previewable_unpassed_draft:true,draft_failure_code:message.candidate_preview.code}:{}),
  terminal:{code:fact.code,stage:fact.stage,message:clean(fact.message,500)}};
 const id=message?.job_id||fact.job_id;
 if(!dataDir||!/^[a-f0-9-]{36}$/i.test(id||''))return base;
 const read=suffix=>{
  try{return JSON.parse(fs.readFileSync(path.join(dataDir,'jobs',id+suffix+'.json'),'utf8').replace(/^\uFEFF/,''));}
  catch{return null;}
 };
 const job=read('');
 if(job?.id!==id||job.conversationId!==c.id)return base;
 const requests=read('.product-requests');
 const phases=new Map();
 for(const row of Array.isArray(requests)?requests:[]){
  if(row.job_id!==id||row.conversation_id!==c.id||typeof row.phase!=='string')continue;
  phases.set(row.phase,(phases.get(row.phase)||0)+1);
 }
 const rows=read('.product-feedback');
 const diagnostics=(Array.isArray(rows)?rows:[]).filter(r=>r.code&&r.message).slice(-8).map(r=>{
  const evidence=r.actual_evidence||{};
  const issues=[...(evidence.diagnostics||[]),...(evidence.review?.issues||[])].slice(0,8).map(x=>({
   ...(x.path?{path:clean(x.path,160)}:{}),...(x.layer?{layer:clean(x.layer,100)}:{}),
   ...(x.message||x.reason?{message:clean(x.message||x.reason,500)}:{}),
   ...Object.fromEntries(['actual','expected'].filter(k=>typeof x[k]==='number'||typeof x[k]==='string').map(k=>[k,typeof x[k]==='string'?clean(x[k],160):x[k]]))
  }));
  return{code:clean(r.code,80),layer:r.layer||null,stage:r.stage||null,message:clean(r.message,500),issues};
 });
 return{...base,model_calls:job.metrics?.calls??null,request_phases:[...phases].map(([phase,calls])=>({phase,calls})),diagnostics};
}
function context(c,selectedRunId=null,{dataDir=null,parentChoice=null}={}){
 const history=(c.messages||[]).filter(m=>m.status!=='pending');
 const messages=history.slice(-12);
 const latestFailure=Failure.latestUnpublished(dataDir?history.filter(m=>m.context_kind!=='explain'&&m.type!=='explanation'):history);
 return{schema:'migo-unified-dialogue-1',selected_run_id:parentChoice?parentChoice.run_id:selectedRunId||c.taskStore?.selected_eye_run?.run_id||null,
  ...(latestFailure?{recorded_failure:dataDir?recordedFailure(c,latestFailure,dataDir):{message_id:latestFailure.message_id,
   summary:clean(latestFailure.summary,700),artifact_status:latestFailure.fact.artifact_status}}:{}),
  turns:messages.map((m,i)=>({id:m.id,role:m.role,text:clean(m.role==='user'?m.text:m.answer?.text||m.parsed?.question||m.parsed?.message||m.error||'',1200),status:m.status||null,
   ...(m.role==='assistant'&&m.answer?.text&&!m.answer.failure_fact&&messages[i-1]?.role==='user'&&
      isFailureInquiry(normalize(messages[i-1].text),{hasFailure:!!latestFailure})?{unverified_failure_explanation:true}:{}),
   ...(m.result?{published_run_id:m.result.run_id,published_status:m.result.status}:{}),
   ...(m.failure_fact?{failure:{code:m.failure_fact.code,stage:m.failure_fact.stage,message:clean(m.failure_fact.message,500),artifact_status:m.failure_fact.artifact_status}}:{})})),
  rule:'Conversation is context, not an accepted plan. Assistant suggestions and explanations do not establish user requirements or program facts. Selected successful artifact is authoritative for edits. Failed drafts are never parents. Questions/discussion do not authorize generation. Resolve pending clarification from actual user turns.'};
}
module.exports={local,context,isFailureInquiry};
