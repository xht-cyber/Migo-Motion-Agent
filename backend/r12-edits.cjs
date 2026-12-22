'use strict';
// Transactions on the existing canonical plan, never a second interpretation pipeline.
const S=require('./r12-scopes.cjs'),V=require('./plan-version.cjs'),copy=structuredClone;
function apply(p,c,parent,api){
 const {fail,span,literals,parts}=api,text=p.original_input,previous=parent.r12Plan;
 const eyesOnly=c.edits?.length&&c.edits.every(e=>['replace_eyes','append_eyes','inherit_eyes'].includes(e.kind));p.eye_only=!!eyesOnly;
 const bodyProtectedNew=['migo-edit-scope-3','migo-edit-scope-4','migo-edit-scope-5'].includes(p.edit_policy)&&/身体(?:文件|部分|动作)?[^，。；]{0,18}(?:不变|不改|保留|保持)/.test(text)&&/(?:只|仅).*(?:眼|视线)/.test(text);
 const bodyProtected=bodyProtectedNew||/(?:身体|身体部分|身体动作)(?:部分)?(?:完全)?(?:不变|保持不变)|只(?:改|修改|调整)(?:一下)?(?:逻辑)?(?:眼|眨眼|视线)|只把(?:逻辑)?(?:眼|眨眼|视线)/.test(text);
 const pick=e=>{const s=S.attributeSelector(p,e,fail),word={head:'头部?',left_arm:'左(?:手|臂|胳膊)',right_arm:'右(?:手|臂|胳膊)',arms:'(?:双手|双臂|两手|两臂)'}[s.part];if(word&&!s.task&&!s.ordinal&&!s.all&&new RegExp('(?:所有|全部).*'+word+'|'+word+'(?:的)?(?:所有|全部|各段|动作都|动作全|那部分)').test(e.quote)){s.all=true;p.normalization.push({rule:'explicit-part-collection-3',source:e.quote,effective_selector:copy(s)});}return S.select(p.tasks,s,fail);},change=(t,field,before,after,source)=>p.changes.push({task:t.id,field,before:copy(before??null),after:copy(after??null),source});
 function make(raw,old){
  if(!raw)fail('FORMAT','新增或替换动作需要实际任务设计');span(text,raw.quote);
  if(raw.part==='arms')fail('REFERENCE','结构编辑请分别设计双臂任务，或使用两项新增操作');
  const id=old?.id||'task_'+(Math.max(0,...p.tasks.map(t=>Number(t.id.split('_').at(-1))||0))+1),t={...copy(raw),id,ordinal:old?.ordinal||Math.max(0,...p.tasks.map(t=>t.ordinal))+1,group_name:raw.name,source:span(text,raw.quote),fields:{}};
  for(const k of ['cycles','duration_s','hold_s','amplitude','tempo'])if(t[k]!==undefined)t.fields[k]=api.explicitFor(text,t,k,t[k]);
  if(p.tasks.some(x=>x.id!==id&&x.name===t.name))fail('REFERENCE','任务名称重复',{name:t.name});return t;
 }
 for(const e of c.edits||[]){const source=span(text,e.quote);
  if(bodyProtected&&!['replace_eyes','append_eyes','inherit_eyes'].includes(e.kind))fail('PROTECTION','本次只允许修改眼部，身体事务被拒绝',{edit:e,from_path:'edits.kind',allowed_eye_operations:['replace_eyes','append_eyes'],available_eye_ids:previous.eyes.map(x=>x.id),allowed_repair:'用replace_eyes和eyes列表替换所选眼部；target.task/tasks只引用available_eye_ids。不要用remove_task修改身体，也不要解除身体或时长保护。'});
  if(['replace_eyes','append_eyes'].includes(e.kind)){
   if(!Array.isArray(e.eyes))fail('CONTENT','眼部修改需要明确的眼部列表');
   const adding=e.kind==='append_eyes'||/加上|补上|新增/.test(e.quote)&&!/改为|换成|只把/.test(e.quote),fresh=[],inherited=[];
   const inherit=a=>({...copy(a),source:{kind:'inherited',parent_version_id:parent.record.plan_version.version_id,original:a.source}});
   for(const a of e.eyes){if(!text.includes(a.quote)){const match=previous.eyes.find(b=>['kind','side','cycles','direction','at','hold_s','move_s','quote'].every(k=>V.hash(a[k]??null)===V.hash(b[k]??null)));if(!match)fail('SOURCE','引用必须来自本轮原话，或完整匹配继承眼部');if(!adding)inherited.push(inherit(match));continue;}fresh.push({...copy(a),source:span(text,a.quote)});}
   if(!fresh.length&&!(e.eyes.length===0&&!adding&&previous.eyes.length&&/删|去掉|取消|移除/.test(e.quote)))fail('CONTENT','没有实际新增或修改眼部');
   let replacement=[...inherited,...fresh];if(!adding&&['migo-edit-scope-2','migo-edit-scope-3','migo-edit-scope-4','migo-edit-scope-5'].includes(p.edit_policy)&&(e.target||/视线|眼神/.test(e.quote)&&/改|方向/.test(e.quote))){let selected=previous.eyes;if(e.target&&Object.keys(e.target).some(k=>!['task','tasks','ordinal','all'].includes(k)))fail('REFERENCE','眼部选择器不能使用身体部位或身体任务区间',{selector:e.target});if(e.target?.tasks?.some(id=>!previous.eyes.some(x=>x.id===id)))fail('REFERENCE','所选眼部任务不存在',{selector:e.target});if(e.target?.tasks)selected=selected.filter(x=>e.target.tasks.includes(x.id));else if(e.target?.task)selected=selected.filter(x=>x.id===e.target.task);else if(e.target?.ordinal)selected=selected.filter((x,i)=>i+1===e.target.ordinal);else if(!e.target?.all)selected=selected.filter(x=>x.kind!=='blink');if(!selected.length||!e.target&&selected.length!==1)fail('REFERENCE','眼部局部修改没有唯一实际目标',{selector:e.target,available:previous.eyes.map(x=>({id:x.id,kind:x.kind,direction:x.direction}))});const chosen=new Set(selected.map(x=>x.id));let inserted=false;replacement=previous.eyes.flatMap(x=>{if(!chosen.has(x.id))return[inherit(x)];if(inserted)return[];inserted=true;return fresh;});p.normalization.push({rule:'source-bound-eye-target-1',source,selected_eye_ids:[...chosen],preserved_eye_ids:previous.eyes.filter(x=>!chosen.has(x.id)).map(x=>x.id)});}p.eyes=(adding?[...previous.eyes.map(inherit),...fresh]:replacement).map((a,i)=>({...a,id:'eye_'+(i+1)}));
  }else if(e.kind==='inherit_eyes'){
   const inherited=parent.retainedEyes;if(!inherited||!require('./r12-facts.cjs').retainsEyes(text))fail('PARENT','没有可确认的上次眼部修改可保留');p.eyes=copy(inherited.eyes);p.eye_open_sides=copy(inherited.open_sides);p.retained_eye_source={run_id:inherited.run_id,version_id:inherited.version_id};p.changes.push({kind:'inherit_eyes',from_version_id:inherited.version_id,source});
  }else if(e.kind==='constraints'){
   if(e.release_total){if(!/(?:取消|解除|不再|不用|不必).*(?:总时长|完整时长|时长限制)/.test(e.quote))fail('SOURCE','解除总时长需要明确原话');p.ledger.total_s=null;}
   if(e.total_s!==undefined){if(!p.ledger.total_s||p.ledger.total_s!==e.total_s)fail('TIME','总时长修改必须与原话的完整时长相同');}
   if(e.release_forbidden?.length){if(!/(?:允许|可以|解除|取消|不再)/.test(e.quote))fail('SOURCE','解除禁止要求缺少明确原话');p.ledger.forbidden=p.ledger.forbidden.filter(f=>!e.release_forbidden.includes(f.kind));}
  }else if(e.kind==='set_end'){if(!e.end||!(e.end==='standby'?/回位|回待机|恢复|复位|收回/.test(e.quote):/保持|停住|停在|不回|别收/.test(e.quote)))fail('SOURCE','末态修改必须有对应的明确原话');p.end=e.end;p.end_scope=e.end_scope?[...new Set(e.end_scope)]:null;}
  else if(e.kind==='add_task'){const t=make(e.task);p.tasks.push(t);change(t,'added',null,t,source);}
  else if(e.kind==='remove_task'){
   const removed=pick(e),ids=new Set(removed.map(t=>t.id));for(const eye of p.eyes.filter(x=>!x.at)){const original=previous.eyes.find(x=>x.id===eye.id),binding=parent.eyePlan?.actions.find(a=>a.id===original?.id)?.binding;if(binding?.task_ids?.some(id=>ids.has(id)))eye.at={task:binding.task_ids[0],event:binding.event};}p.tasks=p.tasks.filter(t=>!ids.has(t.id));S.rebind(p.tasks,p.eyes,removed,e,fail);for(const t of removed)change(t,'removed',t,null,source);
  }else if(e.kind==='replace_task'){
   const scope=require('./r14-edit-scope.cjs'),slot=scope.scopedTarget(p,e,api);if(slot?.point_ordinal){scope.replacePoint(p,e,slot,{...api,parent});continue;}const selected=slot?[p.tasks.find(t=>t.id===slot.task_id)]:pick(e);if(selected.length!==1)fail('REFERENCE','替换需要一个明确任务；集合替换请分别提供设计');const old=selected[0],t=make(e.task,old);p.tasks[p.tasks.indexOf(old)]=t;
   for(const x of p.tasks)if([old.name,old.id,old.group_name].includes(x.start?.after))x.start.after=t.name;
   for(const x of p.eyes)if([old.name,old.id,old.group_name].includes(x.at?.task))x.at.task=t.name;change(t,'replaced',old,t,source);
  }else if(e.kind==='order'){
   if(!e.order||e.order.length<2||new Set(e.order).size!==e.order.length)fail('REFERENCE','顺序修改需要至少两个不同的实际任务');
   const list=e.order.map(task=>S.select(p.tasks,{task},fail)[0]);for(let i=0;i<list.length;i++){const t=list[i],before=t.start;t.start=i?{after:list[i-1].name,event:'hold_end'}:{at_s:0};change(t,'start',before,t.start,source);}
  }else if(e.kind==='set_start'){if(!e.start)fail('TIME','缺少新的时间关系');for(const t of pick(e)){const before=t.start;t.start=copy(e.start);change(t,'start',before,t.start,source);}}
  else if(e.kind==='swap'){for(const t of pick({...e,target:e.target||{all:true}})){const before=t.part;t.part=before==='left_arm'?'right_arm':before==='right_arm'?'left_arm':before;change(t,'part',before,t.part,source);}}
  else if(['tempo','amplitude'].includes(e.kind)){
   const v=e.value;if(!Number.isFinite(v)||v<(e.kind==='tempo'?.4:.01)||v>(e.kind==='tempo'?1.6:1.5))fail('DESIGN','幅度或节奏超出支持设计范围',{edit:e});
   const pointScope=['migo-edit-scope-2','migo-edit-scope-3','migo-edit-scope-4','migo-edit-scope-5'].includes(p.edit_policy)?require('./r14-edit-scope.cjs').scopedTarget(p,e,api):null;if(pointScope?.point_ordinal){require('./r14-edit-scope.cjs').adjustPoint(p,e,pointScope,api);continue;}const targets=e.target?pick(e):[p];for(const t of targets){const before=t[e.kind]||1;if(/慢|小|缩/.test(e.quote)?v>=before:/快|大/.test(e.quote)?v<=before:false)fail('DESIGN','参数变化方向与原话不一致',{before,value:v});t[e.kind]=v;if(t!==p)change(t,e.kind,before,v,source);}
  }else if(['cycles_add','cycles_set','hold_after'].includes(e.kind)){
   for(const t of pick(e)){if(e.kind==='hold_after'){const n=literals(e.quote).find(n=>n.unit==='seconds');if(!n||Math.abs(n.value-e.value)>1e-9)fail('TIME','保持时间与原话不符');change(t,'hold_s',t.hold_s,e.value,source);t.hold_s=e.value;t.fields.hold_s={kind:'user_explicit',value:e.value,source};}
    else{if(!['wave','oscillate','nod','region'].includes(t.tool))fail('CAPABILITY','所选动作不是可重复任务');const n=literals(e.quote).find(n=>n.unit==='count'),sign=/增|加|多|再/.test(e.quote)?1:/减|少/.test(e.quote)?-1:0;if(!n||!Number.isInteger(e.value)||(e.kind==='cycles_add'?e.value!==sign*n.value:e.value!==n.value))fail('COUNT','次数修改与原话不符',{edit:e});const before=t.cycles||2,next=e.kind==='cycles_add'?before+e.value:e.value;if(next<1||next>12)fail('COUNT','次数支持1至12次');t.cycles=next;t.fields.cycles={kind:'user_explicit',value:next,source,derivation:{before,operation:e.kind,value:e.value}};change(t,'cycles',before,next,source);
     if(t.duration_s&&t.fields.duration_s?.kind==='system_design'){const old=t.duration_s;t.duration_s*=next/before;t.fields.duration_s={...t.fields.duration_s,value:t.duration_s,derivation:{rule:'preserve-designed-per-cycle-time-2',before:old,old_cycles:before,new_cycles:next}};change(t,'duration_s',old,t.duration_s,source);}
    }
   }
  }else fail('FORMAT','未知编辑操作',{kind:e.kind});
  p.changes.push({kind:e.kind,target:e.target||null,...(e.value!==undefined?{value:e.value}:{}),source});
 }
 if(!p.changes.length)fail('CONTENT','没有实际修改事务');
}
function normalizeEyeReplacement(text,c,parent,changes,{span,fail}){
 // A typed, source-bound alias, not permission to delete a body task. Keep
 // historical contracts unchanged; the caller dispatches this rule by identity.
 const eyes=parent.r12Plan.eyes,body=parent.r12Plan.tasks;
 for(let i=0;i<c.edits.length;i++){
  const e=c.edits[i];if(e.kind!=='remove_task')continue;
  const ids=e.target?.tasks||(e.target?.task?[e.target.task]:[]);
  if(!ids.length||!ids.some(id=>eyes.some(x=>x.id===id)))continue;
  if(Object.keys(e).some(k=>!['kind','target','quote'].includes(k))||Object.keys(e.target).some(k=>!['task','tasks'].includes(k))||e.target.task&&e.target.tasks||new Set(ids).size!==ids.length||ids.some(id=>!eyes.some(x=>x.id===id)||body.some(x=>[x.id,x.name,x.group_name].includes(id))))fail('REFERENCE','眼部删除别名必须唯一引用真实眼部，不能混合身体或未知对象',{from_path:'edits.'+i+'.target',selector:e.target,available_eye_ids:eyes.map(x=>x.id),allowed_repair:'使用replace_eyes，仅选择真实眼部ID；身体修改须独立表达并遵守原话保护'});
  const next=c.edits[i+1],pair=next?.kind==='append_eyes';
  if(pair&&(Object.keys(next).some(k=>!['kind','eyes','quote'].includes(k))||!next.eyes?.length))fail('FORMAT','删除并追加眼部的事务含无法安全转换的字段',{from_path:'edits.'+(i+1),allowed_repair:'用replace_eyes直接提供新眼部列表；不要附加身体选择或其他操作字段'});
  const original=copy(c.edits.slice(i,i+(pair?2:1))),sources=original.map(x=>span(text,x.quote)),lo=Math.min(...sources.map(x=>x.start)),hi=Math.max(...sources.map(x=>x.end)),effective={kind:'replace_eyes',target:{tasks:copy(ids)},eyes:pair?copy(next.eyes):[],quote:text.slice(lo,hi)};
  changes.push({rule:'typed-eye-remove-append-to-replacement-1',from_path:'edits.'+i+(pair?' / edits.'+(i+1):''),parent_version_id:parent.record.plan_version.version_id,selected_eye_ids:copy(ids),original_edits:original,effective_edit:copy(effective),source:span(text,effective.quote),reason:'Exact parent eye IDs establish the namespace. Removing the selected old eye events and appending their explicit replacement is one eye-only transaction; body tasks and unselected eye events remain inherited.'});
  c.edits.splice(i,pair?2:1,effective);
 }
}
function resolveEmptyEyeSelector(text,c,parent,changes,{span,fail}){
 // An empty object has no selected ID. Resolve it only when the verified
 // parent supplies exactly one eye task; never treat it as an all wildcard.
 for(const [i,e]of c.edits.entries()){
  if(e.kind!=='replace_eyes'||!e.target||Object.keys(e.target).length)continue;
  const eyes=parent.r12Plan.eyes,source=span(text,e.quote);
  if(eyes.length!==1)fail('REFERENCE','空眼部选择器不能唯一确定目标',{from_path:'edits.'+i+'.target',selector:e.target,available_eye_tasks:eyes.map(x=>({id:x.id,kind:x.kind,side:x.side})),allowed_repair:'局部替换用target.task或target.tasks引用真实眼部ID；确需替换整组眼部时用target:{all:true}，保留未要求修改的眼部。'});
  const effective={task:eyes[0].id};
  changes.push({rule:'unique-parent-eye-empty-selector-1',from_path:'edits.'+i+'.target',original_selector:copy(e.target),effective_selector:copy(effective),parent_version_id:parent.record.plan_version.version_id,source,reason:'The verified parent has one actual eye task. An empty selector resolves to that unique task, not to body tasks or an unrestricted collection.'});
  e.target=effective;
 }
}
function preserveDeletionTimeline(p,parent){
 const removed=p.changes.filter(c=>c.field==='removed'),added=parent.r12Plan.changes?.filter(c=>c.field==='added')||[];
 if(!removed.length||!added.length||!parent.r12Plan.parent||p.changes.some(c=>c.field&&c.field!=='removed')||parent.r12Plan.changes.some(c=>c.field?c.field!=='added':c.kind!=='add_task')||removed.some(c=>!added.some(a=>a.task===c.task)))return;
 const base=require('./artifact-store.cjs').inspect(require('path').dirname(parent.dir),parent.r12Plan.parent.run_id),fields=['id','name','part','tool','pose','points','region','cycles','duration_s','hold_s','amplitude','tempo','start','continues'],execution=t=>Object.fromEntries(fields.filter(k=>t[k]!==undefined).map(k=>[k,t[k]]));
 if(V.hash(p.tasks.map(execution))!==V.hash(base.r12Plan.tasks.map(execution))||['tempo','amplitude','end','end_scope'].some(k=>V.hash(p[k]??null)!==V.hash(base.r12Plan[k]??null)))return;
 p.preserved_body_duration={kind:'verified_ancestor_timeline',duration_s:base.motion.Meta.Duration,run_id:base.record.run_id,version_id:base.record.plan_version.version_id,body_sha256:base.record.output_sha256};
 p.normalization.push({rule:'remove-added-task-preserve-original-timeline-1',source:removed.map(c=>c.source),removed_tasks:removed.map(c=>c.task),effective:copy(p.preserved_body_duration),reason:'Removing only the added body tasks restores the unchanged original task set. Preserve its verified complete duration, including static padding previously protected by an eye-only edit; do not infer a shorter original timeline from the current eye end.'});
}
module.exports={apply,normalizeEyeReplacement,resolveEmptyEyeSelector,preserveDeletionTimeline};
