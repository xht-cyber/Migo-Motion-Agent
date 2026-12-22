'use strict';
const V=require('./plan-version.cjs'),Privacy=require('./privacy.cjs');
function create(e,{stage=null,input='',request_id=null,job_id=null,terminal=false}={}){const code=e.code||'INTERNAL_ERROR';let category='internal',repairable=false;if(/^R15_/.test(code)){category=code==='R15_ISSUE'?'request_conflict_or_ambiguity':code==='R15_CAPABILITY'?'capability_gap':code==='R15_EYE_QUALITY'?'quality_redesign':code==='R15_EVIDENCE'?'actual_semantic_evidence':code==='R15_REVIEW'?'independent_semantic_review':'semantic_contract';repairable=!['R15_BUDGET','R15_SOURCE','R15_PARENT'].includes(code);}else if(/^R12_(FORMAT|SOURCE|CONTENT|OPERATION|COVERAGE|COUNT|TIME|REFERENCE|DESIGN|TOOL|EYE)|^ORCH_MODEL_|^IR_MODEL_|^BODY_PLAN_INVALID/.test(code)){category='model_candidate';repairable=true;}else if(/^ORCH_CAPABILITY|ORCH_LEGACY_EDIT/.test(code)||code==='IR_ADAPTER_PENDING'||/UNSUPPORTED/.test(code))category='capability_gap';else if(/ORCH_.*CONFLICT|IR_REQUIREMENT_CONFLICT|IR_REFERENCE_AMBIGUOUS|IR_PARENT_REQUIRED/.test(code))category='request_conflict_or_ambiguity';else if(/BODY_GROUP_REQUIREMENT/.test(code)&&e.details?.expected!==undefined)category='local_semantic_extraction';else if(/RANGE|OUTPUT_CHECK|DYNAMICS|UNRESOLVED|IR_OUTPUT/.test(code))category='numerical_or_solver';else if(/CANCEL|TIMEOUT|JOB_TIMEOUT|HTTP|NETWORK|AUTH|SAVE|CONVERSATION_|PERSIST/.test(code))category='execution_infrastructure';const actual=e.details||null,repairState=e.repair_state||null,canRepair=repairable&&!terminal&&!repairState?.exhausted,p={schema:'failure-fact-1',stage:stage||(/ORCH_MODEL|IR_MODEL|BODY_GROUP_REQUIREMENT|BODY_PLAN/.test(code)?'semantic_validation':'execution'),code,category,message:Privacy.clean(e.message||'本次处理未完成',1000),actual_check:actual,request_id,job_id,related_requirements:actual?.requirement_ids?actual.requirement_ids:actual?.checks?actual.checks.map(c=>c.requirement_id):actual?.anchor?[actual.anchor]:actual?.requirement_id?[actual.requirement_id]:actual?.pending?.map(p=>({task:p.task||null,source:p.source||null,reason:p.reason}))||[],artifact_status:'NOT_PUBLISHED',model_repair_allowed:canRepair,...(repairState?{repair_state:repairState}:{}),...(terminal?{terminal:true}:{}),actions:canRepair?['一次定向语义修复；仍失败则停止']:repairable?[repairState?.identical_failure_repeated?'模型重复返回同一失败候选，已停止继续调用；保留诊断和旧成功版本':repairState?.exhausted?'本次语义修复机会已耗尽；保留诊断和旧成功版本':'本次任务已结束；查看诊断和旧成功版本，不自动重新规划']:category==='capability_gap'?['查看已保留要求及待适配项，旧成功版本保留']:['保留原话与诊断；不重复调用模型掩盖程序或执行错误'],not_established:['未据此证明机械超限、真机故障、堵转或不安全'],input_sha256:V.hash(input)};return{...p,fact_id:V.hash(p)};}
function attach(m,e,context={}){const f=e.failure_fact||create(e,{...context,terminal:true});m.status='error';m.error=f.message;m.error_code=f.code;m.failure_fact=f;if(m.parsed?.decision==='ready'){m.draft_parsed=structuredClone(m.parsed);m.parsed={...m.parsed,decision:'rejected',can_generate:false,message:'本次未通过：'+f.message};}return f;}
function fromMessage(m){if(m.failure_fact)return m.failure_fact;let e=m.parsed?.validation_error||m.result?.failure||m.result?.status==='REJECTED'&&m.result||{code:m.error_code,message:m.error};if(!e.code&&m.job_id){try{const x=require('./execution-context.cjs').current(),fs=require('fs'),path=require('path');if(x.dataDir&&/^[a-f0-9-]{36}$/.test(m.job_id)){const j=JSON.parse(fs.readFileSync(path.join(x.dataDir,'jobs',m.job_id+'.json')));e={...j.error,message:m.error||j.error?.message};}}catch{}}
 return create(e,{input:m.request||'',job_id:m.job_id});}
const describe=require('../public/failure-summary.js');
function latestUnpublished(messages){
 for(let i=messages.length-1;i>=0;i--){
  const m=messages[i];
  if(m.role!=='assistant')continue;
  if(['PASS','PASS_WITH_WARNINGS'].includes(m.result?.status))return null;
  if(m.status==='cancelled'||m.error_code==='CANCELLED'||m.failure_fact?.code==='CANCELLED')continue;
  if(m.status==='error'||m.result?.status==='REJECTED'){
   const fact=fromMessage(m);
   return {fact,message_id:m.id,summary:describe(fact)||fact.message};
  }
 }
 return null;
}
function direct(text,messages,{unpublishedOnly=false}={}){if(/\bR\d+\b/.test(text)||!(/报错|失败|语义动作|当前多段|这个错误|这次.*不行|什么意思|怎么回事/.test(text)))return null;const rows=messages.filter(m=>m.role==='assistant'&&(m.failure_fact||m.error||m.result?.status==='REJECTED'));const matched=[...rows].reverse().find(m=>m.error&&text.includes(m.error)),m=matched||rows.at(-1),f=unpublishedOnly?latestUnpublished(messages)?.fact:m&&fromMessage(m);if(!f)return null;const summary=describe(f);
 if(summary){
  const repeated=f.repair_state?.identical_failure_repeated&&!summary.includes('同一个问题')?'程序尝试修复后，草稿仍有同样的问题。':'';
  return {topic:'这次为什么没有完成',provider:'本地任务记录',text:summary+repeated+
   (messages.some(row=>row.candidate_preview&&(unpublishedOnly?f.job_id&&row.job_id===f.job_id:row.id===m?.id))?
    '这轮生成了未通过的曲线草稿，可以在原消息里预览。':'本轮未交付新动作，原需求仍在这段对话里。'),failure_fact:f,followups:[]};
 }
 if(!/R15_|R12_|ORCH_|IR_|BODY_GROUP_|BODY_PLAN_/.test(f.code))return null;const details=f.actual_check&&f.actual_check.expected!==undefined?'记录的检查值为：预期'+f.actual_check.expected+'，实际'+f.actual_check.actual+'。':'记录没有提供更具体的字段诊断，不能补造原因。';return{topic:'本次失败事实',provider:'本地任务事实',text:'这次停止在'+f.stage+'：'+f.message+'。'+details+' 本轮没有交付新的成功动作；旧成功版本保留。该记录不能证明关节越限或真机故障。',failure_fact:f,followups:[]};}
module.exports={create,attach,fromMessage,direct,latestUnpublished};
