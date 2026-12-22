'use strict';
// Contract-5 only: auditable design adaptation. The raw model reply never changes.
const D=require('./body-protocol.cjs'),IR=require('./request-ir.cjs'),V=require('./plan-version.cjs'),Old=require('./action-normalize-v1.cjs');
const VERSION='action-semantic-bridge-1',fail=(message,diagnostics)=>{throw Object.assign(Error(message),{code:'ORCH_MODEL_BRIDGE',details:{phase:'semantic_bridge',diagnostic_version:VERSION,diagnostics}});};
const span=(s,input)=>{try{return IR.span(s,input);}catch{return null;}};
function amount(a,input){const s=span(a?.source,input);if(!s)return false;const m=[...s.quote.matchAll(/([零一二两三四五六七八九十百半]+|\d+(?:\.\d+)?)\s*(次|遍|秒)/g)];return m.length===1&&m[0][2]==='秒'&&IR.number(m[0][1])===a.value;}
function normalize(input,raw,schema){const c=structuredClone(raw),changes=[],issues=[],designTimes=[],eyeOffsets=[];if(!c||typeof c!=='object')return Old.normalize(input,raw,schema);
 const delegation=span(c.creative,input),creative=c.operation==='create'&&delegation&&/(?:设计|创作|编排|生成|制作).*(?:新|动作|迎接|欢迎|开心|轻快)/.test(delegation.quote),record=(rule,path,before,after,origin,proof)=>changes.push({rule,path,before:structuredClone(before),after:structuredClone(after),origin,proof});
 if(c.operation==='clarify'&&(typeof c.question!=='string'||!c.question.trim()))issues.push({path:'plan.question',reason:'A clarify operation requires a nonempty actual question'});
 if(c.question===null&&['create','modify'].includes(c.operation)&&Array.isArray(c.unresolved)&&!c.unresolved.length){delete c.question;record('nonclarification-empty-question-1','plan.question',null,{field_absent:true},'model_boundary',{operation:c.operation,no_unresolved_requirements:true,independent_request_coverage_still_required:true});}
 if(Array.isArray(c.timing))c.timing=c.timing.filter((t,i)=>{if(!t||typeof t!=='object'||!t.seconds)return true;const target=c.tasks?.find(x=>x.id===t.task_id),q=span(t.seconds.source,input),explicit=amount(t.seconds,input);
  if(!t.source&&explicit){t.source=structuredClone(t.seconds.source);record('unique-numeric-source-alias-1','plan.timing.'+i+'.source',null,t.source,'system_derived',{same_unique_amount:true});}
  if(explicit){if(t.origin==='system_design')issues.push({path:'plan.timing.'+i,reason:'Explicit user time cannot be downgraded to system design'});delete t.origin;return true;}
  if(t.kind==='total_duration')return true;
  const design=creative&&target?.origin==='system_design'&&q&&q.start>=delegation.start&&q.end<=delegation.end&&!/\d|[一二两三四五六七八九十半]+\s*(?:秒|次)/.test(q.quote)&&['move_for','start_at'].includes(t.kind)&&Number.isFinite(t.seconds.value)&&t.seconds.value>=0&&t.seconds.value<=30;
  if(!design)return true;
  const d={kind:t.kind,task_id:t.task_id,seconds:t.seconds.value,origin:'system_design',source:structuredClone(t.seconds.source)};designTimes.push(d);record('delegated-time-is-design-1','plan.timing.'+i,t,d,'system_design',{delegation,not_a_user_lock:true,adjustable_with_audit:true});return false;
 });
 // Redundant isolated head/hold anchors may move ONLY to an already present unique eye task.
 for(const t of [...(c.tasks||[])])if(creative&&t.part==='head'&&t.motion==='hold'&&!t.region&&t.origin==='system_design'){
  const q=span(t.source,input),times=designTimes.filter(x=>x.task_id===t.id),eyes=(c.eyes||[]).filter(e=>e.kind==='blink'&&e.event==='start'&&e.stage_ordinal===1&&V.hash(e.source)===V.hash(t.source)),referenced=(c.relations||[]).some(x=>x.from===t.id||x.to===t.id)||(c.timing||[]).some(x=>x.task_id===t.id||x.after_task_id===t.id);
  if(q&&/眼睛|眼部|眨/.test(q.quote)&&!/(?:头部|头).{0,6}(?:保持|固定|不动)|保持.{0,6}头/.test(input)&&times.length===1&&times[0].kind==='start_at'&&eyes.length===1&&!referenced){const at=times[0],e={id:eyes[0].id,offset_s:at.seconds,origin:'system_design',source:at.source,model_anchor_task:t.id};eyeOffsets.push(e);c.tasks=c.tasks.filter(x=>x.id!==t.id);designTimes.splice(designTimes.indexOf(at),1);record('redundant-eye-anchor-to-logical-channel-1','plan.tasks.'+t.id,{task:t,timing:at},{eye_offset:e},'system_derived',{unique_existing_eye_id:eyes[0].id,independent_head_hold_not_requested:true});}
 }
 const returned=IR.scan(input,true).filter(x=>x.kind==='return');if(creative&&c.final_return?.required===true&&!returned.length&&span(c.final_return.source,input)&&!/(?:不要|禁止|不许|别|不)\s*(?:回位|回待机|回到待机|恢复待机)/.test(input)){
  record('unrequested-return-is-runtime-policy-1','plan.final_return',c.final_return,{field_absent:true},'runtime_policy',{rule:'single-final-return-1',user_return_lock:false});delete c.final_return;
 }
 if(designTimes.length)c.design_timing=[...(c.design_timing||[]),...designTimes];if(eyeOffsets.length)c.design_eye_offsets=[...(c.design_eye_offsets||[]),...eyeOffsets];
 if(issues.length)fail('设计来源与明确用户锁冲突',issues);
 let old;try{old=Old.normalize(input,c,schema);}catch(e){e.details={...e.details,bridge_changes:changes};throw e;}
 const evidence={...old.evidence,version:'action-model-normalization-2',input_sha256:V.hash(raw),output_sha256:V.hash(old.candidate),changes:[...changes,...old.evidence.changes],bridge:VERSION,raw_candidate_retained:true};return{candidate:old.candidate,evidence};
}
function derive(input,c,ctx,legacy){const a=structuredClone(c),programs=[],timing=a.design_timing||[],eyeOffsets=a.design_eye_offsets||[];delete a.design_timing;delete a.design_eye_offsets;
 if(new Set(a.tasks.map(t=>t.id)).size!==a.tasks.length)fail('任务ID重复，不能通过设计合并掩盖',[{path:'plan.tasks'}]);
 const delegation=span(a.creative,input),creative=a.operation==='create'&&delegation;for(const t of timing){const q=span(t.source,input);if(!creative||t.origin!=='system_design'||!a.tasks.some(x=>x.id===t.task_id&&x.origin==='system_design')||!q||q.start<delegation.start||q.end>delegation.end||/(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)\s*秒/.test(q.quote))fail('系统设计时间缺少明确创作授权或任务身份，或引用包含尚未独立承接的用户时间',[{time:t}]);}
 for(const t of eyeOffsets){const q=span(t.source,input);if(!creative||!q||q.start<delegation.start||q.end>delegation.end||/(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)\s*秒/.test(q.quote)||a.eyes.filter(e=>e.id===t.id).length!==1||eyeOffsets.filter(e=>e.id===t.id).length!==1)fail('眼部设计偏移没有唯一的已存在动作和设计来源',[{eye_offset:t}]);}
 // Model-authored parallel design is flexible. Explicit user simultaneity is never changed.
 const heads=a.tasks.filter(t=>t.part==='head');if(heads.length>1){if(!creative||heads.some(t=>t.origin!=='system_design'||!['nod','tilt'].includes(t.motion))||/(?:同时|一起|同步).{0,12}(?:点头|歪头)|(?:点头|歪头).{0,12}(?:同时|同步)/.test(input))fail('不能安全串行化用户锁定的头部并行任务',[{tasks:heads}]);
  const representative=heads[0],ids=new Set(heads.map(t=>t.id)),mapped=a.relations.map(r=>({...r,from:ids.has(r.from)?representative.id:r.from,to:ids.has(r.to)?representative.id:r.to}));if(a.relations.some(r=>r.kind==='after'&&ids.has(r.from)&&ids.has(r.to)))fail('头部任务已有非并行依赖，需明确设计',[{tasks:heads}]);a.relations=mapped.filter((r,i)=>r.from!==r.to&&mapped.findIndex(x=>V.hash(x)===V.hash(r))===i);a.tasks=a.tasks.filter(t=>t.part!=='head'||t===representative);programs.push({representative:representative.id,tasks:heads,rule:'delegated-head-sequence-1',origin:'system_derived',user_simultaneity_locked:false});
 }
 if(heads.length===1&&heads[0].origin==='system_design')programs.push({representative:heads[0].id,tasks:heads,rule:'delegated-head-keyposes-1',origin:'system_design'});
 const d=legacy.derive(input,a,ctx);d.evidence.bridge_version=VERSION;d.evidence.design_timing=timing;d.evidence.design_eye_offsets=eyeOffsets;d.evidence.head_programs=programs;d.evidence.design_base_tempo=c.design?.tempo||1;d.evidence.original_candidate_sha256=V.hash(c);d.evidence.input_sha256=V.hash(c);
 d.evidence.temporal_origins={user_explicit:'request_ir.timing',system_design:'design_timing and logical eye offsets',system_derived:'event_derivations and delegated head sequence',runtime_policy:'single-final-return-1 and tool defaults'};
 return d;
}
module.exports={VERSION,normalize,derive,amount};
