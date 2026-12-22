'use strict';
// Narrow, versioned model-boundary normalization. Never edits the raw reply or user input.
const D=require('./body-protocol.cjs'),IR=require('./request-ir.cjs'),V=require('./plan-version.cjs');
const VERSION='action-model-normalization-1',EMPTY_FIELDS=['creative','design_source'];
const isObject=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const timeWords=/总时长|总共|总计|全程|用时|耗时|(?:整个|完整|整组|全部)(?:的)?动作|动作(?:的)?总|秒(?:钟)?(?:内|之内)(?:完成|结束|回|恢复)|(?:完成|结束|回位|回到待机).{0,5}(?:不超过|至少|最多)|overall|total\s*duration/i;
function explicitAmount(amount,input){
 if(!isObject(amount)||!Number.isFinite(amount.value))return null;
 try{const s=IR.span(amount.source,input),m=[...s.quote.matchAll(/([零一二两三四五六七八九十百半]+|\d+(?:\.\d+)?)\s*(次|遍|秒)/g)];return m.length===1&&m[0][2]==='秒'&&IR.number(m[0][1])===amount.value?{value:amount.value,source:s}:null;}catch{return null;}
}
function quoted(s,input){try{return IR.span(s,input);}catch{return null;}}
function explicitCompleteDuration(t,input){const a=explicitAmount(t.seconds,input),s=quoted(t.source,input);if(!a||!s||s.start>a.source.start||s.end<a.source.end)return false;const parts=input.split(/[，,；;。\n]/);return parts.some(q=>q.includes(a.source.quote)&&/(?:总时长|总用时|总耗时|(?:整个|完整|整组|全部)(?:的)?动作|动作(?:的)?总时长|全程|(?:动作|整组).{0,6}(?:总共|总计)|(?:整个|整组|全部)?动作.{0,8}秒(?:钟)?(?:内|之内)(?:完成|结束))/.test(q));}
function equalDerived(a,b){return Math.abs(a-b)<=Number.EPSILON*16*Math.max(1,Math.abs(a),Math.abs(b));}
// Prove a local movement endpoint using actual referenced event locks. This is NOT
// a claim that all body channels, approach, hold or final return end at that time.
function endpointProof(input,answer,total,schema){
 if(answer.operation!=='create'||timeWords.test(input)||!Array.isArray(answer.tasks)||!Array.isArray(answer.timing)||!Array.isArray(answer.relations))return null;
 if(D.diagnose(answer.tasks,schema.properties.tasks).length||D.diagnose(answer.relations,schema.properties.relations).length||answer.relations.some(r=>r.kind!=='parallel'))return null;
 if(D.diagnose(total,schema.properties.timing.items).length||Object.keys(total).some(k=>!['kind','seconds','source'].includes(k)))return null;
 const totalSource=quoted(total.source,input),amountSource=quoted(total.seconds.source,input);if(!totalSource||!amountSource||!Number.isFinite(total.seconds.value))return null;
 // A verbatim explicit amount might mean something not yet understood: never erase it.
 if(explicitAmount(total.seconds,input))return null;
 const tasks=new Map(answer.tasks.map(t=>[t.id,t]));if(tasks.size!==answer.tasks.length)return null;
 const other=answer.timing.filter(t=>t!==total);if(other.some(t=>t.kind==='total_duration'||D.diagnose(t,schema.properties.timing.items).length||!explicitAmount(t.seconds,input)||!quoted(t.source,input)||!tasks.has(t.task_id)))return null;
 const starts=new Map(),movement=new Set();for(const t of other){if(t.kind==='start_at'){if(starts.has(t.task_id))return null;starts.set(t.task_id,t);}else if(t.kind==='move_for'||t.kind==='continue_for'){if(movement.has(t.task_id))return null;movement.add(t.task_id);}}
 const ends=[];for(const t of other){if(!['move_for','continue_for'].includes(t.kind)||!['wave','oscillate','nod','tilt'].includes(tasks.get(t.task_id).motion))continue;
  const ownStart=starts.get(t.task_id),anchor=t.kind==='continue_for'?starts.get(t.after_task_id):ownStart;if(t.kind==='continue_for'&&(!anchor||t.after_task_id===t.task_id||!tasks.has(t.after_task_id)))continue;
  const offset=anchor?.seconds.value||0;if(offset<(ownStart?.seconds.value||0))continue;
  const end=offset+t.seconds.value,basis=[...(anchor?[{kind:'start_at',task_id:anchor.task_id,...explicitAmount(anchor.seconds,input)}]:[]),{kind:t.kind,task_id:t.task_id,...explicitAmount(t.seconds,input)}];
  if(!basis.every(b=>amountSource.start<=b.source.start&&amountSource.end>=b.source.end))continue;
  if(equalDerived(end,total.seconds.value))ends.push({kind:'local_movement_end',task_id:t.task_id,end_s:end,origin:'system_calculation',rule:'event-offset-plus-movement-duration-1',basis});
 }
 return ends.length?{rule:'derived-event-is-not-user-total-1',no_explicit_complete_duration:true,excluded_model_value:total.seconds.value,derived_intervals:ends,final_return_duration:'unchanged_runtime_policy',requires_final_request_coverage:true}:null;
}
function normalize(input,raw,schema){
 const candidate=structuredClone(raw),changes=[],diagnostics=D.diagnose(raw,schema).map(x=>({code:'BODY_PLAN_INVALID',...x,resolution:'rejected'}));
 if(isObject(candidate))for(const field of EMPTY_FIELDS){if(candidate[field]!==null||schema.required.includes(field))continue;
  // A nondefault style design cannot lose its missing provenance at this boundary.
  if(field==='design_source'&&isObject(candidate.design)&&Object.entries(candidate.design).some(([k,v])=>!['tempo','amplitude'].includes(k)||v!==1))continue;
  delete candidate[field];const path='plan.'+field;
  changes.push({rule:'optional-empty-field-1',path,before:null,after:{field_absent:true},origin:'model_output',semantic_effect:'none; independent user requirements remain mandatory'});
  const diag=diagnostics.find(x=>x.path===path&&x.received_type==='null');if(diag)diag.resolution='normalized';
 }
 if(isObject(raw)&&Array.isArray(raw.timing))for(const [i,t]of raw.timing.entries()){
  if(!isObject(t)||!isObject(t.seconds)||typeof t.kind!=='string')continue;
  const schemaErrors=D.diagnose(t,schema.properties.timing.items),valueSource=quoted(t.seconds.source,input),valid=explicitAmount(t.seconds,input);
  if(t.kind==='total_duration'){
   const supported=explicitCompleteDuration(t,input);
   if(!supported){const proof=endpointProof(input,raw,t,schema),path='plan.timing.'+i,issue={code:'IR_MODEL_TIME_SOURCE',path,reason:'A computed event endpoint cannot become a user-locked complete duration',model_value:t.seconds.value,user_complete_duration_evidence:timeWords.test(input),resolution:proof?'normalized':'rejected',...(proof?{proof}:{})};diagnostics.push(issue);
    if(proof){candidate.timing=candidate.timing.filter((_,index)=>index!==i);changes.push({rule:'derived-event-is-not-user-total-1',path,before:structuredClone(t),after:{field_absent:true},origin:'system_calculation',proof});}
   }
  }else if(!schemaErrors.length&&(!valid||!quoted(t.source,input))){diagnostics.push({code:'IR_MODEL_UNIT',path:'plan.timing.'+i,reason:'Explicit seconds must have one matching, same-unit verbatim source',model_value:t.seconds.value,source:valueSource,resolution:'rejected'});}
 }
 const remaining=D.diagnose(candidate,schema);for(const issue of remaining)if(!diagnostics.some(d=>d.path===issue.path&&d.resolution==='rejected'))diagnostics.push({code:'BODY_PLAN_INVALID',...issue,resolution:'rejected'});
 const evidence={version:VERSION,input_sha256:V.hash(raw),output_sha256:V.hash(candidate),original_input_sha256:V.hash(input),changes,diagnostics,raw_candidate_retained:true,empty_field_whitelist:EMPTY_FIELDS};
 const rejected=diagnostics.filter(d=>d.resolution==='rejected');if(rejected.length)throw Object.assign(Error('模型候选尚有'+rejected.length+'项结构或时间来源问题'),{code:remaining.length?'ORCH_MODEL_STRUCTURE':'IR_MODEL_TIME_SOURCE',details:{phase:'semantic_precheck',diagnostic_version:VERSION,diagnostics,normalization:evidence}});
 return{candidate,evidence};
}
module.exports={VERSION,EMPTY_FIELDS,normalize,endpointProof};
