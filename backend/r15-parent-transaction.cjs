'use strict';

// Program-owned transaction metadata is separate from motion requirements.
const P=require('./r15-contract.cjs'),V=require('./plan-version.cjs');
const aliases=new Set(['superseded','superseded_requirements']);
const groupDuration=new Set(['preserve_duration','total_duration']);
const meaning=r=>Object.fromEntries(Object.entries(r).filter(([field])=>!['id','origin','quote','source_turn_id','parent_version_id'].includes(field)));

const allWindow=r=>!r.tasks?.length&&!r.other_tasks?.length&&(!r.scope||r.scope.kind==='all');
const sameParts=(a,b)=>V.hash([...new Set(a.parts)].sort())===V.hash([...new Set(b.parts)].sort());

const motionPredicates=new Set(['moves','direction','target','arrival_target','arm_elevation','in_region','cycles']);
const bodySubjects=new Set(['left_arm','right_arm','head']);
const movingTools=new Set(['move','oscillate','sequence','region','near_head','continue']);

function reassignArm(requirements,edits,previous,text,retired,log,{typedDirection=false}={}){
 const [edit]=edits;
 if(edits.length!==1||edit?.kind!=='replace_task'||edit.task?.tool!=='move'||!edit.target?.task)return null;
 const old=previous.tasks.find(t=>[t.id,t.name].includes(edit.target.task));
 const arms=['left_arm','right_arm'];
 if(!arms.includes(old?.part)||!arms.includes(edit.task.part)||old.part===edit.task.part)return null;
 const current=requirements.filter(r=>r.origin==='user_explicit'&&[undefined,'current'].includes(r.source_turn_id)&&
  (!r.quote||text.includes(r.quote)));
 if(typedDirection)for(const r of current){
  if(r.predicate==='stationary'&&r.parts.includes(old.part)&&
     (['entire','entire_group'].includes(r.scope)||r.scope?.kind==='entire_group'&&Object.keys(r.scope).length===1)){
   const before=r.scope;r.scope={kind:'all'};
   log.push({rule:'r15-stationary-whole-group-alias-1',requirement:r.id,before,after:r.scope,semantic_change:false});
  }
 }
 const stop=current.find(r=>r.predicate==='stationary'&&r.parts.includes(old.part)&&!r.axis&&allWindow(r));
 const taskRefs=[old.id,old.name,edit.task.name];
 const incoming=current.filter(r=>r.parts.length===1&&r.parts[0]===edit.task.part&&
  !r.other_tasks?.length&&(!r.tasks?.length||r.tasks.length===1&&taskRefs.includes(r.tasks[0])));
 if(!stop||!incoming.some(r=>motionPredicates.has(r.predicate)))return null;
 if(typedDirection){
  for(const r of incoming.filter(r=>r.predicate==='moves'&&['outward','inward','up','down'].includes(r.direction)&&
      (!r.space||r.space==='hand_fk'))){
   r.predicate='direction';
   log.push({rule:'r15-arm-physical-direction-alias-1',requirement_id:r.id,from:'moves',to:'direction',semantic_change:false});
  }
  if(edit.task.id===old.id){
   delete edit.task.id;
   log.push({rule:'r15-selected-replacement-id-echo-1',id:old.id,semantic_change:false});
  }
 }
 const comparable=r=>{
  const {parts,tasks,...fields}=meaning(r);
  if(r.predicate==='direction'&&['outward','inward','up','down'].includes(fields.direction))fields.space??='hand_fk';
  return fields;
 };
 const matched=[];
 for(const prior of previous.semantic_contract.requirements){
  if(prior.origin==='system_design'||prior.parts.length!==1||prior.parts[0]!==old.part||prior.other_tasks?.length||
     prior.tasks?.length!==1||![old.id,old.name].includes(prior.tasks[0])||
     !['direction','arrival_target','moves','hold','moving_duration'].includes(prior.predicate))continue;
  const fresh=incoming.find(r=>V.hash(comparable(r))===V.hash(comparable(prior)));
  if(fresh&&!retired.some(r=>r.id===prior.id)){
   matched.push(prior.id);
   retired.push({id:prior.id,quote:fresh.quote??text,reason:'The unchanged requirement is bound to the arm now selected by the user.'});
  }
 }
 if(matched.length)log.push({rule:'r15-selected-arm-reassignment-1',task:old.id,from:old.part,to:edit.task.part,
  retired_requirement_ids:matched,semantic_change:true});
 return edit;
}

function authorizedMotionEdits(requirements,edits,previous,text){
 const current=requirements.filter(r=>r?.origin==='user_explicit'&&motionPredicates.has(r.predicate)&&
  Array.isArray(r.parts)&&(r.tasks===undefined||Array.isArray(r.tasks))&&
  (r.predicate!=='cycles'||Number.isInteger(r.value)&&r.value>0)&&
  [undefined,'current'].includes(r.source_turn_id)&&(r.quote===undefined||typeof r.quote==='string'&&r.quote&&text.includes(r.quote)));
 const matched=new Set();
 for(const edit of edits){
  if(!['add_task','replace_task'].includes(edit?.kind)||!bodySubjects.has(edit.task?.part)||
     !movingTools.has(edit.task.tool))continue;
  const {part,name}=edit.task;
  const subjectProtected=requirements.some(r=>r?.origin==='user_explicit'&&r.predicate==='preserve_body'&&
   (!r.parts?.length||r.parts.includes(part)));
  if(subjectProtected)continue;
  const old=edit.kind==='replace_task'?previous.tasks.find(t=>
   t.part===part&&[t.id,t.name].includes(edit.target?.task)):null;
  if(edit.kind==='replace_task'&&!old)continue;
  const references=[name,old?.id,old?.name].filter(Boolean);
  if(current.some(r=>r.parts?.includes(part)&&(!r.tasks?.length||r.tasks.some(id=>references.includes(id)))))
   matched.add(edit);
 }
 return matched;
}

function terminalReplacements(requirements,old,retired,edits,previous){
 const standby=edits.filter(e=>e?.kind==='set_end'&&e.end==='standby');
 if(standby.length!==1)return;
 const subjects=standby[0].end_scope||previous.tasks.map(t=>t.part);
 if(!Array.isArray(subjects))return;
 for(const r of old){
  if(r.predicate!=='final_state'||r.state!=='hold'||!allWindow(r)||!r.parts?.length||
   !r.parts.every(part=>subjects.includes(part)||subjects.includes('arms')&&part.endsWith('_arm'))||
   retired.some(row=>row.id===r.id))continue;
  const replacement=requirements.find(n=>n?.origin==='user_explicit'&&n.predicate==='final_state'&&
   n.state==='standby'&&Array.isArray(n.parts)&&allWindow(n)&&sameParts(r,n));
  if(replacement)retired.push({id:r.id,quote:replacement.quote,
   reason:'The current typed return replaces the previous final hold on the very same body part.'});
 }
}

function resolveEchoes(intent,parent,log){
 const previous=parent?.r12Plan.semantic_contract?.requirements||[];
 intent.requirements=intent.requirements.filter((r,index)=>{
  if(r?.origin!=='inherited')return true;
  const matches=previous.filter(old=>(r.id===undefined||old.id===r.id)&&V.hash(meaning(old))===V.hash(meaning(r)));
  if(matches.length!==1)P.fail('INHERITANCE','草稿重述的继承要求与所选父版不一致',{
   path:'intent.requirements.'+index,actual:r,expected:previous.find(old=>old.id===r.id),
   selected_parent_version_id:parent?.record.plan_version.version_id||null,
   allowed_fix:'Submit only changes requested this turn. The program imports unchanged requirements from the selected sealed version.'
  });
  log.push({rule:'r15-parent-requirement-echo-1',path:'intent.requirements.'+index,
   requirement_id:matches[0].id,claimed_parent_version_id:r.parent_version_id??null,
   selected_parent_version_id:parent.record.plan_version.version_id,semantic_change:false});
  return false;
 });
}

function bindRequirementIds(candidate,parent,binding,log,{keepActiveIdentity=false}={}){
 const requirements=candidate.intent_contract.requirements;
 const unavailable=new Set((parent?.r12Plan.semantic_contract?.requirements||[]).map(r=>r.id));
 for(const interpretation of [parent?.r12Plan.active_interpretation,binding.prior]){
  for(const r of [...(interpretation?.superseded_requirements||[]),...(interpretation?.revoked_requirements||[])])
   unavailable.add(r.requirement_id);
 }
 const active=new Map((binding.prior_requirements||[]).map(r=>[r.id,r]));
 const reserved=new Set([...unavailable,...active.keys()]);
 const assigned=new Set(requirements.map(r=>r?.id)), remap=new Map();
 for(const r of requirements){
  if(!r||r.origin==='inherited'||!reserved.has(r.id))continue;
  const prior=active.get(r.id);
  if(keepActiveIdentity&&prior&&!unavailable.has(r.id)&&V.hash(prior)===V.hash(r))continue;
  // Ambiguous designer references must still fail the duplicate-ID check.
  if(requirements.filter(other=>other?.id===r.id&&other.origin!=='inherited').length!==1)continue;
  const before=r.id,key={turn:binding.current_turn_id,source:r.source_turn_id,quote:r.quote,meaning:meaning(r)};
  let suffix=0,after;
  do{after='current_'+V.hash({...key,suffix:suffix++}).slice(0,20);}while(reserved.has(after)||assigned.has(after));
  r.id=after;assigned.add(after);remap.set(before,after);
  log.push({rule:'r15-current-requirement-identity-1',before,after,
   source_turn_id:r.source_turn_id,semantic_change:false});
 }
 // Retirement IDs deliberately remain bound to the old contract.
 const list=value=>Array.isArray(value)?value:[];
 for(const node of [...list(candidate.tasks),...list(candidate.edits).map(e=>e?.task),...list(candidate.intent_contract.issues)]){
  if(Array.isArray(node?.requirement_ids))node.requirement_ids=node.requirement_ids.map(id=>remap.get(id)||id);
 }
 for(const row of log.filter(r=>r.rule===require('./r15-requirement-revisions.cjs').RULE))
  row.revised=row.revised.map(id=>remap.get(id)||id);
}

function canonicalize(intent,log,{defaultParts=false}={}){
 const {BODY}=require('./r15-measurement.cjs');
 const wholeSubjects={
  preserve_body:BODY,
  preserve_eyes:['left_eye','right_eye'],
  preserve_eye_relations:['left_eye','right_eye'],
  preserve_unselected:BODY,
  preserve_duration:[],
  total_duration:[],
  before:[],
  parallel:[],
  design_intent:[],
 };
 const declarations=[];
 intent.requirements=intent.requirements.filter((r,index)=>{
  if(!r||typeof r!=='object'||Array.isArray(r))return true;
  const path='intent.requirements.'+index;
  const all=Array.isArray(r.parts)&&r.parts.length===1&&r.parts[0]==='all';
  if(defaultParts&&!aliases.has(r.predicate)){
   const whole=Object.hasOwn(wholeSubjects,r.predicate);
   const omitted=r.parts==null||Array.isArray(r.parts)&&r.parts.length===0;
   if(whole&&(omitted||all)){
    const parts=[...wholeSubjects[r.predicate]];
    if(r.parts===undefined||V.hash(r.parts)!==V.hash(parts)){
     log.push({rule:'r15-whole-requirement-subjects-1',path:path+'.parts',before:r.parts??null,after:[...parts],predicate:r.predicate,semantic_change:false});
     r.parts=parts;
    }
   }else if(omitted||!Array.isArray(r.parts)||all){
    P.fail('FORMAT','该要求需要明确动作部位',{path:path+'.parts',predicate:r.predicate,
     actual:r.parts??null,allowed_fix:'Identify the actual body part or eye for this requirement. Keep the original requirement and scope.'});
   }
  }else if(groupDuration.has(r.predicate)&&(r.parts===undefined||all)){
   log.push({rule:'r15-group-duration-requirement-1',path:path+'.parts',before:r.parts??null,after:[],semantic_change:false});
   r.parts=[];
  }
  if(!aliases.has(r.predicate))return true;
  const refs=r.superseded_requirement_id?[r.superseded_requirement_id]:r.requirement_ids;
  const valid=Array.isArray(refs)&&refs.length&&refs.every(id=>typeof id==='string'&&id)&&
   !(r.superseded_requirement_id&&r.requirement_ids)&&
   Object.keys(r).every(k=>['predicate','origin','parts','superseded_requirement_id','requirement_ids','reason','quote','source_turn_id'].includes(k));
  if(!valid)P.fail('FORMAT','旧要求替换记录需要引用实际选中父版的要求', {path,actual:r,
   allowed_fix:'Only submit the revised requirements and edits. The program derives the corresponding supersession from the selected parent.'});
  declarations.push({path,refs,original:r});
  return false;
 });
 return declarations;
}

function finish({before,derived,declared,previous,text,log}){
 const programIds=new Set(derived.filter(r=>!before.some(b=>b.id===r.id)).map(r=>r.id));
 for(const declaration of declared){
  if(!declaration.refs.every(id=>programIds.has(id)))P.fail('INHERITANCE','替换记录无法从本轮修改和真实父版证实',{
   path:declaration.path,requested_ids:declaration.refs,confirmed_replacements:[...programIds],
   selected_parent_requirement_ids:previous.map(r=>r.id),
   allowed_fix:'Remove unverified retirement metadata. Keep the revised requirement and the actual selected-parent edit. If an additional old constraint really must be cancelled, declare it separately with current user evidence.'});
  log.push({rule:'r15-verified-redundant-retirement-1',path:declaration.path,before:declaration.original,
   after:{derived_replacement_ids:declaration.refs},semantic_change:false});
 }
 // Program-derived changes belong to the current transaction. Historical
 // wording on the proposed target cannot become authority to retire a lock.
 for(const r of derived)if(programIds.has(r.id)){
  const before={quote:r.quote,source_turn_id:r.source_turn_id??null};
  Object.assign(r,{quote:text,source_turn_id:'current'});
  log.push({rule:'r15-current-transaction-retirement-source-1',requirement_id:r.id,before,
   after:{quote:text,source_turn_id:'current'},semantic_change:false});
 }
}

function eyelids(parent){
 const F=require('./r15-facts.cjs'),curves=F.models(parent.eyeMotion),duration=parent.motion.Meta.Duration;
 return ['left','right'].map(side=>({side,blinks:F.blink(curves.find(c=>c.id==='logic.'+side+'.open'),0,duration)}));
}

function diagnostics(rows,contract,parent){
 if(!parent||!rows.some(d=>d.predicate==='blink_count'))return;
 const actual=eyelids(parent);
 for(const d of rows){
  if(d.predicate!=='blink_count')continue;
  const req=contract.requirements.find(r=>r.id===d.requirement_id);
  const sides=[...new Set((req?.parts||[]).flatMap(p=>p==='eyes'?['left','right']:p==='left_eye'?['left']:p==='right_eye'?['right']:[]))];
  d.selected_parent={version_id:parent.record.plan_version.version_id,
   eyelids:actual.filter(r=>sides.includes(r.side))};
  d.allowed_fix='If the user retained this side, remove its new count and its proposed blink event; use the measured selected parent, never a later version. A genuinely new explicit count must cite the current user words and side.';
 }
}

module.exports={canonicalize,finish,diagnostics,eyelids,resolveEchoes,bindRequirementIds,terminalReplacements,authorizedMotionEdits,reassignArm};
