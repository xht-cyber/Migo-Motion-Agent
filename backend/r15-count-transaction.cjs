'use strict';

const V=require('./plan-version.cjs');
const POLICY='r15-measured-relative-repetitions-1';
const bodyParts=new Set(['left_arm','right_arm','head']);
const same=(a,b)=>V.hash(a??null)===V.hash(b??null);
const metadata=new Set(['id','quote','source_turn_id','parent_version_id','origin']);
const substantive=r=>Object.fromEntries(Object.entries(r).filter(([key])=>!metadata.has(key)));

// Read a single explicit signed count. The designer still determines which
// real task the user means, and independent review checks that interpretation.
const spokenCounts=text=>require('./r15-independent-acceptance.cjs').literals(text,{spokenCounts:true}).filter(x=>x.unit==='count');
function signedValue(text,n){
 const prefix=text.slice(0,n.start).split(/[，。；！？,;!?"\n]/).at(-1);
 if(/不(?:要|许|准|用|能)|不能|别|勿|而非|并非/u.test(prefix))return null;
 const minus=/(?:减少|减去|减|少(?:挥|摆|做|转|点|来)?|去掉|删掉)\s*$/u;
 const plus=/(?:增加|加上|加|多(?:挥|摆|做|转|点|来)?|补上)\s*$/u;
 const sign=minus.test(prefix)?-1:plus.test(prefix)?1:0;
 return sign&&n.value>0?{...n,delta:sign*n.value}:null;
}
function signedCount(text){
 const counts=spokenCounts(text);
 return counts.length===1?signedValue(text,counts[0]):null;
}
function signedCounts(text){return spokenCounts(text).map(n=>signedValue(text,n)).filter(Boolean);}
function observed(parent,task){
 const w=parent.r12Body.tasks.find(t=>t.id===task.id&&t.part===task.part);
 if(!w)return null;
 const F=require('./r15-facts.cjs');
 const start=w.cycle_pattern?w.cycle_start_s:w.arrival_s;
 const evidence=F.cycleEvidence(F.models(parent.motion),[{id:w.id,part:w.part,start:w.start_s,arrival:w.arrival_s,end:w.end_s,
  ...(w.cycle_pattern?{cycle_start:w.cycle_start_s,cycle_pattern:w.cycle_pattern}:{})}],w.part,start,w.end_s);
 return evidence.status==='measured'?evidence.observed_cycles:null;
}
function matches(r,task){
 return r.parts?.length===1&&r.parts[0]===task.part&&
  (!r.tasks?.length||r.tasks.length===1&&[task.id,task.name,task.group_name].includes(r.tasks[0]))&&
  (!r.scope||r.scope.kind==='all'&&Object.keys(r.scope).length===1)&&!r.other_tasks?.length;
}

function bindAbsoluteTaskRefs(body,requirements,parent,log){
 const edits=(body.edits||[]).filter(e=>e.kind==='cycles_set');
 if(!edits.length)return;
 const select=require('./r15-contract.cjs').select;
 for(const r of requirements){
  if(r.origin!=='user_explicit'||r.predicate!=='cycles'||r.unit!=='count'||r.tasks?.length||r.scope||
     !Array.isArray(r.parts)||!r.parts.length)continue;
  const selected=edits.filter(e=>e.value===r.value&&e.target)
   .flatMap(e=>select(parent.r12Plan.tasks,e.target)).filter(t=>r.parts.includes(t.part));
  if(selected.length!==r.parts.length||new Set(selected.map(t=>t.part)).size!==r.parts.length)continue;
  r.tasks=selected.map(t=>t.id);
  log.push({rule:'r15-absolute-count-selected-tasks-1',requirement_id:r.id,tasks:[...r.tasks],semantic_change:false});
 }
}

function bind(body,requirements,parent,text,log,retired,{modelIntent=false}={}){
 const plan=parent.r12Plan;
 if(!Array.isArray(body.edits))return;
 const countRows=requirements.filter(r=>r.origin==='user_explicit'&&['cycles','cycles_delta'].includes(r.predicate)&&r.unit==='count'&&
  r.parts?.length===1&&bodyParts.has(r.parts[0]));
 if(countRows.length!==1)return;
 const [r]=countRows;
 const edits=body.edits.filter(e=>['replace_task','cycles_set','cycles_add'].includes(e?.kind));
 if(edits.length!==1||!edits[0].target)return;
 const [e]=edits,P=require('./r15-contract.cjs'),targets=P.select(plan.tasks,e.target);
 const count=modelIntent?r.predicate==='cycles_delta'&&e.kind==='cycles_add'&&Number.isInteger(r.value)&&r.value!==0?{delta:r.value}:null:signedCount(text);
 if(!count||r.source_turn_id&&r.source_turn_id!=='current'||!modelIntent&&r.quote&&(!text.includes(r.quote)||!r.quote.includes(count.text)))return;
 if(targets.length!==1||!matches(r,targets[0])||targets[0].tool!=='oscillate')return;
 const [task]=targets,base=observed(parent,task);
 const allowed_fix='Use the same signed delta in cycles_delta and cycles_add, targeting the actual selected oscillation. Do not rebuild the task or untouched eye events.';
 if(base===null||base!==task.cycles)P.fail('INTERPRETATION','父版没有可确认的完整往返次数',{task:task.id,observed:base,planned:task.cycles,allowed_fix});
 const total=base+count.delta,proposed=e.kind==='replace_task'?e.task?.cycles:e.kind==='cycles_set'?e.value:base+e.value;
 const expected=r.predicate==='cycles_delta'?count.delta:total;
 if(total<1||total>12||r.value!==expected||proposed!==total)
  P.fail('INTERPRETATION','相对次数和选中父版的实测不一致',{
   task:task.id,base_cycles:base,signed_delta:count.delta,expected_cycles:total,proposed_cycles:proposed,
   requirement_value:r.value,expected_requirement_value:expected,source:text,allowed_fix
  });
 if(e.kind==='replace_task'){
  const ignored=new Set([...metadata,'cycles','duration_s']);
  const extra_lock=Number.isFinite(e.task.duration_s)&&!same(e.task.duration_s,task.duration_s);
  const proportional=Number.isFinite(task.duration_s)&&Math.abs(e.task.duration_s-task.duration_s*total/base)<1e-7;
  const editsExtra=Object.keys(e.task).filter(k=>!ignored.has(k)&&!same(e.task[k],task[k]));
  if(editsExtra.length||extra_lock&&(!proportional||task.fields?.duration_s?.kind==='user_explicit'))
   P.fail('PROTECTION','次数修改同时改了未授权的轨迹参数',{
    task:task.id,changed_fields:[...editsExtra,...(extra_lock&&(!proportional||task.fields?.duration_s?.kind==='user_explicit')?['duration_s']:[])],allowed_fix
   });
 }
 const priorRows=plan.semantic_contract.requirements.filter(old=>old.predicate==='cycles'&&old.value===base&&(matches(old,task)&&
  (old.tasks?.length===1||plan.tasks.filter(t=>t.part===task.part&&t.tool==='oscillate').length===1)));
 for(const old of priorRows)if(!retired.some(x=>x.id===old.id))
  retired.push({id:old.id,quote:text,reason:'The signed current edit replaces the absolute count measured on the very same selected parent task.'});
 const editIndex=body.edits.indexOf(e);
 const before={requirement:structuredClone(r),edit:structuredClone(e)};
 if(modelIntent)r.tasks=[task.id];
 else{
  Object.assign(r,{predicate:'cycles_delta',value:count.delta,tasks:[task.id],quote:text,source_turn_id:'current'});
  body.edits[editIndex]={kind:'cycles_add',target:{task:task.id},value:count.delta,quote:text,source_turn_id:'current'};
 }
 log.push({rule:POLICY,parent_version_id:parent.record.plan_version.version_id,task:task.id,measured_before:base,
  delta:count.delta,expected_after:total,retired_requirement_ids:priorRows.map(r=>r.id),source:text,before,after:{requirement:structuredClone(r),edit:structuredClone(body.edits[editIndex])},semantic_change:false});
}

function removeExactEyeEchoes(body,requirements,parent,log){
 if(!Array.isArray(body.edits))return;
 const {executionIdentity}=require('./r15-eye-scope.cjs'),old=parent.r12Plan.eyes;
 const eyeKeys=new Set(['kind','side','name','direction','cycles','at','move_s','hold_s','hold_until','timing','tempo','retiming','quote','source_turn_id']);
 const eyeEditKeys=new Set(['kind','target','eyes','quote','source_turn_id']);
 const eyeRequirements=new Set(['eye_direction','blink_count','open','final_state','starts_at','ends_at','moving_duration','hold']);
 // A new requirement or event, additional parameters or an unproven schedule
 // still go to the existing edit protection. Only byte-equivalent event intent
 // is recognized here; the compiled channel comparison remains authoritative.
 body.edits=body.edits.filter(e=>{
  if(e?.kind!=='replace_eyes'||e.target?.all!==true||Object.keys(e.target).length!==1||
     Object.keys(e).some(k=>!eyeEditKeys.has(k))||!Array.isArray(e.eyes)||e.eyes.length!==old.length||
     !e.eyes.every((a,i)=>a&&Object.keys(a).every(k=>eyeKeys.has(k))&&
      a.side===old[i].side&&a.name===old[i].name&&executionIdentity(a)===executionIdentity(old[i])))return true;
  const eyeOnly=r=>r.origin==='user_explicit'&&eyeRequirements.has(r.predicate)&&r.parts?.length&&r.parts.every(p=>p==='eyes'||p.endsWith('_eye'));
  const echoes=requirements.filter(r=>eyeOnly(r)&&parent.r12Plan.semantic_contract.requirements.some(o=>same(substantive(o),substantive(r))));
  if(requirements.some(r=>eyeOnly(r)&&!echoes.includes(r)))return true;
  for(const r of echoes)requirements.splice(requirements.indexOf(r),1);
  log.push({rule:'r15-exact-parent-eye-echo-1',parent_version_id:parent.record.plan_version.version_id,
   omitted_edit:structuredClone(e),retained_event_ids:old.map(a=>a.id),removed_requirement_ids:echoes.map(r=>r.id),semantic_change:false});
  return false;
 });
}
module.exports={SIGNED_POLICY:POLICY,signedCount,signedCounts,bindAbsoluteTaskRefs,bind,removeExactEyeEchoes};
