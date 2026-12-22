'use strict';

const V=require('./plan-version.cjs'),Events=require('./r15-events.cjs');
const RULE='r15-inherited-eye-event-anchor-1';
const OVERLAP='r15-inherited-eye-overlap-window-1';
const TAIL='r15-following-eyes-static-tail-1';
const TIME=1e-5;
const close=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=TIME;
const match=(row,ref)=>!!ref&&[row.id,row.name,row.group_name].includes(ref);
const applies=(r,eye)=>(!r.tasks?.length||r.tasks.some(ref=>match(eye,ref)))&&
 (!r.parts?.length||r.parts.some(part=>part==='eyes'||eye.side==='both'&&part.endsWith('_eye')||part===eye.side+'_eye'));
const eventName=event=>event==='end'?'motion_end':event;

function parentAnchor(parent,eye,requirements,{linked=false}={}){
 if(!Number.isFinite(eye.at?.at_s))return null;
 const oldAction=parent.eyePlan.actions.find(a=>a.id===eye.id);
 if(!oldAction||!close(oldAction.binding.time_s+oldAction.offset_s,eye.at.at_s))return null;
 if(requirements.some(r=>r.origin!=='system_design'&&
  (['starts_at','starts_at_event'].includes(r.predicate)||!linked&&r.predicate==='preserve_eyes')&&applies(r,eye)))return null;
 const anchors=new Map();
 for(const r of requirements){
  if(r.predicate!=='before'||r.origin==='system_design'||r.tasks?.length!==1||
     !r.other_tasks?.some(ref=>match(eye,ref))||r.scope)continue;
  const tasks=parent.r12Plan.tasks.filter(t=>match(t,r.tasks[0]));
  if(tasks.length!==1)continue;
  const [task]=tasks,owner=parent.r12Body.tasks.find(t=>t.id===task.id);
  const event=eventName(r.first_event||'hold_end');
  if(!owner||!['motion_end','hold_end','arrival'].includes(event)||
     !close(Events.compilerField(event,owner),eye.at.at_s))continue;
  anchors.set(task.id+'/'+event,{task:task.id,event});
 }
 // motion_end and hold_end can coincide today and diverge after a hold edit.
 // Only promote a single, named relation.
 return anchors.size===1?[...anchors.values()][0]:null;
}

function normalize(raw,parent,log,options){
 if(!parent||raw?.action!=='draft'||raw.plan?.operation!=='modify')return raw;
 const copy=structuredClone(raw),requirements=copy.intent?.requirements,edits=copy.plan.edits;
 if(!Array.isArray(requirements)||!Array.isArray(edits))return raw;
 const old=parent.r12Plan;
 const resolve=ref=>{
  const rows=[...old.tasks,...old.eyes].filter(row=>match(row,ref));
  return rows.length===1?rows[0]:null;
 };
 for(const req of requirements.filter(r=>r?.predicate==='before'&&r.parts===undefined)){
  if(!req.tasks?.length||!req.other_tasks?.length)continue;
  const refs=[...req.tasks,...req.other_tasks].map(resolve);
  if(refs.some(ref=>!ref))continue;
  req.parts=[...new Set(refs.map(row=>row.part||(row.side==='both'?'eyes':row.side+'_eye')))];
  log.push({rule:RULE,field:'before.parts',tasks:[...req.tasks,...req.other_tasks],after:req.parts});
 }
 if(!edits.some(edit=>edit&&['cycles_set','cycles_add','amplitude','tempo','hold_after','replace_task','set_start','order'].includes(edit.kind)))return copy;
 const timing=[...old.semantic_contract.requirements,...requirements.filter(r=>r?.predicate!=='before')];
 copy.plan.edits=edits.filter(edit=>{
  if(edit?.kind!=='replace_eyes'||!edit.target?.task||Object.keys(edit.target).length!==1||edit.eyes?.length!==1)return true;
  const eye=old.eyes.find(row=>match(row,edit.target.task)),next=edit.eyes[0];
  if(!eye||!next?.at?.task)return true;
  const anchor=parentAnchor(parent,eye,timing,options);
  if(!anchor||resolve(next.at.task)?.id!==anchor.task||eventName(next.at.event)!==anchor.event||
     next.at.at_s!==undefined||(next.at.offset_s??0)!==0||
     Object.keys(next.at).some(k=>!['task','event','offset_s'].includes(k)))return true;
  const safeFields=new Set(['name','kind','side','level','cycles','move_s','hold_s','timing','at','source_turn_id','quote']);
  if(Object.keys(next).some(k=>!safeFields.has(k)||
     !['at','source_turn_id','quote'].includes(k)&&V.hash(next[k])!==V.hash(eye[k]??null)))return true;
  log.push({rule:RULE,field:'plan.edits',eye:eye.id,removed_redundant_rebinding:true,anchor});
  return false;
 });
 return copy;
}

function bind(plan,parent,options){
 if(!parent)return;
 const requirements=plan.semantic_contract.requirements;
 const inherited=requirements.filter(r=>r.origin==='inherited'||r.predicate!=='before');
 for(const eye of plan.eyes.filter(e=>e.source?.kind==='inherited')){
  const old=parent.r12Plan.eyes.find(e=>e.id===eye.id);
  const anchor=old&&parentAnchor(parent,old,inherited,options);
  if(!anchor||!plan.tasks.some(t=>t.id===anchor.task)||!plan.changes.some(c=>c.task===anchor.task))continue;
  const before=eye.at;
  eye.at=anchor;
  plan.normalization.push({rule:RULE,eye:eye.id,before,after:anchor,parent_version_id:parent.record.plan_version.version_id});
 }
 bindOverlap(plan,parent);
}

function bindOverlap(plan,parent){
 for(const r of plan.semantic_contract.requirements.filter(r=>r.origin==='inherited'&&r.predicate==='parallel'&&r.scope?.kind==='interval')){
  const oldScope=parent.r12Plan.normalization.find(n=>n.rule===OVERLAP&&n.requirement_id===r.id)?.after;
  if(oldScope){
   plan.normalization.push({rule:OVERLAP,requirement_id:r.id,before:r.scope,after:oldScope});
   continue;
  }
  const {from,to}=r.scope,parts=r.parts.flatMap(part=>part==='eyes'?['left_eye','right_eye']:[part]);
  if(parts.length<2||!parts.every(p=>p==='left_eye'||p==='right_eye')||
     !Number.isFinite(from?.at_s)||!Number.isFinite(to?.at_s)||from.offset_s||to.offset_s||
     require('./r12-plan.cjs').literals(r.quote).some(n=>n.unit==='seconds'))continue;
  const participants=parts.map(part=>plan.eyes.filter(eye=>{
   const action=parent.eyePlan.actions.find(a=>a.id===eye.id);
   return action&&eye.source?.kind==='inherited'&&applies({parts:[part],tasks:r.tasks},eye)&&
    eye.at?.task&&close(action.binding.time_s+action.offset_s,from.at_s);
  }));
  if(participants.some(eyes=>eyes.length!==1))continue;
  const eyes=participants.flat(),anchor=eyes[0].at;
  if(eyes.some(e=>V.hash(e.at)!==V.hash(anchor))||!plan.changes.some(c=>c.task===anchor.task))continue;
  const ends=eyes.map(eye=>{
   const a=parent.eyePlan.actions.find(a=>a.id===eye.id);
   return a.binding.time_s+a.offset_s+(a.kind==='blink'?require('./r15-blink-cadence.cjs').length(a):
    a.move_s+a.hold_s+(a.end.mode==='return_default'?a.end.transition_s:0));
  });
  if(!close(Math.min(...ends),to.at_s))continue;
  const after={kind:'interval',from:anchor,to:{...anchor,offset_s:Number((to.at_s-from.at_s).toFixed(10))}};
  plan.normalization.push({rule:OVERLAP,requirement_id:r.id,before:r.scope,after});
 }
}

function observedScope(plan,requirement){
 return plan.normalization.find(r=>r.rule===OVERLAP&&r.requirement_id===requirement.id)?.after||requirement.scope;
}

function bindingPreserved(plan,parent,result,old,next,oldRaw,newRaw){
 if(!require('./r15-draft-interface.cjs').usesEyeFollow(plan.draft_interface_policy))return false;
 const row=plan.normalization.find(r=>r.rule===RULE&&r.eye===old.id&&r.before&&r.after);
 if(!row||row.parent_version_id!==parent.record.plan_version.version_id||
    V.hash(row.before)!==V.hash(oldRaw?.at??null)||V.hash(row.after)!==V.hash(newRaw?.at??null))return false;
 const owner=result.body.events[row.after.task];
 if(!owner||next.binding.event!==row.after.event||next.offset_s!==0||
    next.binding.task_ids.length!==1||next.binding.task_ids[0]!==row.after.task)return false;
 return close(old.binding.time_s+old.offset_s,row.before.at_s)&&close(next.binding.time_s,Events.compilerField(row.after.event,owner));
}

function canExtend(plan,events,available){
 return require('./r15-draft-interface.cjs').usesEyeFollow(plan.draft_interface_policy)&&
  !plan.ledger.total_s&&!plan.parent_playback_window&&!plan.semantic_contract.edit_scope.preserve_duration&&
  !plan.semantic_contract.requirements.some(r=>r.origin!=='system_design'&&['total_duration','preserve_duration'].includes(r.predicate))&&
  events.some(a=>a.end_s>available+TIME&&a.source?.kind==='inherited'&&a.binding.task_ids.some(id=>
   plan.changes.some(change=>change.task===id)));
}

module.exports={RULE,TAIL,normalize,bind,bindingPreserved,observedScope,canExtend};
