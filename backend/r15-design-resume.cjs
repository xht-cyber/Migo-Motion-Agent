'use strict';

const A=require('node:assert/strict'),V=require('./plan-version.cjs');
const POLICY='r15-confirmed-design-resume-1';
const transient=new Set(['CODEX_TIMEOUT','MODEL_CONNECTION','JOB_TIMEOUT']);
const retry=text=>typeof text==='string'&&/^(?:重试|再试一次|继续生成)[。！!．.]?$/u.test(text.trim());
const selectedIdentity=artifact=>artifact?{
 run_id:artifact.record.run_id,version_id:artifact.record.plan_version.version_id,body_sha256:artifact.record.output_sha256
}:null;

function checkpoint(source,{text,turnId,selected}){
 if(!source?.evidence?.request_ids?.length||source.evidence.canonical_scope)return null;
 return {source,source_turn_id:turnId,source_input:text,selected: selectedIdentity(selected),started_at:new Date().toISOString()};
}

function measuredDraft(work,draft,checkpoint){
 const entry=work.tool_results?.findLast(row=>row.recorded_at>=checkpoint.started_at&&
  [row.result?.tool_identity?.scope?.draft_sha256,row.result?.draft_identity?.prepared_sha256].includes(draft.sha256)&&
  ['CHECKED_BILATERAL_GEOMETRY','CHECKED_NOT_PUBLISHED'].includes(row.result?.status));
 if(!entry)return null;
 const r=entry.result;
 return {status:r.status,tool:entry.tool_call.name,draft_sha256:draft.sha256,
  ...(r.changes?{poses:r.changes.map(change=>({task_id:change.task_id,part:change.part,pose:change.after,
   directional_delta_m:change.directed_m}))}:{}),
  body_sha256:r.body_sha256||r.facts?.body_sha256,eye_sha256:r.eye_sha256||r.facts?.eye_sha256};
}

function resume(c,{currentTurn,text,selected,dataDir,jobId,fixture}){
 if(!dataDir||!jobId||!retry(text))return null;
 const current=c.messages.findLast(m=>m.role==='assistant'&&m.job_id===jobId);
 const before=current?.working_task_before,checkpoint=before?.design_resume,work=c.working_task;
 if(!checkpoint||before.status!=='RECOVERABLE_FAILURE'||before.pending_question||
    before.id!==work?.id||before.task_epoch!==work.task_epoch||checkpoint.owner_message_id!==before.last_message_id||
    V.hash(checkpoint.selected)!==V.hash(selectedIdentity(selected)))return null;
 const failed=c.messages.find(m=>m.id===before.last_message_id&&m.role==='assistant');
 if(!failed?.job_id||failed.task_cancelled||failed.result||failed.status!=='error')return null;
 let job;
 try{job=require('../desktop/job-records.cjs').readJob(dataDir,failed.job_id);}catch{return null;}
 if(job.conversationId!==c.id||!['FAILED','TIMED_OUT'].includes(job.state)||
    !transient.has(job.error?.code||failed.error_code))return null;
 const {source,source_turn_id,source_input}=checkpoint,origin=source?.evidence,decision=source?.proposal;
 if(origin?.data_dir!==dataDir||origin.fixture!==fixture||origin.canonical_scope||decision?.action!=='design'||
    !['create','modify'].includes(decision.operation)||decision.operation==='modify'&&!selected)return null;
 if(!work.user_turns.some(t=>t.id===source_turn_id&&t.text===source_input)||
    !c.messages.some(t=>t.id===source_turn_id&&t.role==='user'&&t.text===source_input))return null;
 try{
  const sourceJob=require('../desktop/job-records.cjs').readJob(dataDir,origin.job_id);
  if(sourceJob.conversationId!==c.id)return null;
  require('./r12-source.cjs').verifyBase(source,{schema:'migo-plan-3',model_contract:'migo-intent-plan-1',
   sha256:source.plan_sha256,original_input:source_input});
 }catch{return null;}
 const basis={policy:POLICY,task_id:work.id,task_epoch:work.task_epoch,source_turn_id,
  retry_turn_id:currentTurn,source_job_id:origin.job_id,source_request_ids:origin.request_ids,
  previous_job_id:failed.job_id,operation:decision.operation,
  parent:decision.operation==='modify'?selectedIdentity(selected):null};
 const recoveredFeedback=work.feedback_history?.findLast(row=>row.recorded_at>=checkpoint.started_at&&
  row.feedback?.failed_candidate&&!transient.has(row.feedback.code))?.feedback||null;
 const draft=work.draft;
 const usableDraft=!!draft&&draft.operation===decision.operation&&
  (draft.parent?.version_id||null)===(basis.parent?.version_id||null)&&
  draft.active_interpretation?.task_id===work.id&&
  (draft.original_input===source_input||retry(draft.original_input))&&
  draft.active_interpretation.original_turn_ids?.includes(source_turn_id)&&
  draft.active_interpretation.interpretation_sha256===work.active_interpretation?.interpretation_sha256;
 return {basis,checkpoint,decision,feedback:recoveredFeedback,usableDraft,
  measurement:usableDraft?measuredDraft(work,draft,checkpoint):null};
}

function verifyBasis(s,p,design){
 const b=s.resume_basis,source=s.conversation_decision,binding=s.interpretation.binding;
 A.equal(b.policy,POLICY);
 A(retry(p.original_input),'Resume must follow an explicit retry turn');
 A.deepEqual(b,design.resume_basis);
 A.equal(b.task_id,binding.task_id);
 A.equal(b.task_epoch,binding.task_epoch);
 A.equal(b.retry_turn_id,binding.current_turn_id);
 A.equal(b.operation,p.operation);
 A.deepEqual(b.parent,binding.parent_version);
 A.equal(b.source_job_id,source.evidence.job_id);
 A.deepEqual(b.source_request_ids,source.evidence.request_ids);
 A.equal(source.evidence.data_dir,s.evidence.data_dir);
 A.equal(source.evidence.fixture,s.evidence.fixture);
 A.notEqual(b.source_job_id,s.evidence.job_id);
 A.notEqual(b.previous_job_id,s.evidence.job_id);
 const original=p.semantic_context?.find(t=>t.id===b.source_turn_id);
 A(original&&b.source_turn_id!==b.retry_turn_id);
 return {...p,original_input:original.text};
}

module.exports={POLICY,checkpoint,resume,verifyBasis};
