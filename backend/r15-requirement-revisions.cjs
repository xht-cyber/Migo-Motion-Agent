'use strict';

const V=require('./plan-version.cjs');
const RULE='r15-selected-parent-requirement-revision-1';
const BODY=new Set(['left_arm','right_arm','head']);
const EYES=new Set(['left_eye','right_eye']);
const BODY_FIELDS=new Set(['cycles','hold','starts_at','moving_duration','direction','target','arm_elevation','arrival_target','in_region']);
const EYE_FIELDS=new Set(['blink_count','eyelid_level','smile_level','eye_direction','arrival_target','hold']);
const expand=parts=>[...new Set((parts||[]).flatMap(p=>p==='eyes'?['left_eye','right_eye']:[p]))];
const eyeParts=e=>e.side==='both'?['left_eye','right_eye']:[e.side+'_eye'];
const names=t=>[t.id,t.name,t.group_name].filter(Boolean);
const hasRef=(t,ref)=>names(t).includes(ref);
const equal=(a,b)=>V.hash(a??null)===V.hash(b??null);
const scope=r=>!r.scope||['all','tasks'].includes(r.scope.kind)&&Object.keys(r.scope).length===1?null:r.scope;
const current=(r,text)=>r?.origin==='user_explicit'&&
 [undefined,'current'].includes(r.source_turn_id)&&(r.quote===undefined||typeof r.quote==='string'&&r.quote.length>0&&text.includes(r.quote));

function eyeKind(requirement){
 return ({blink_count:['blink'],eyelid_level:['eyelid'],smile_level:['smile'],hold:['gaze','hold','eyelid','smile'],
  eye_direction:['gaze','hold'],arrival_target:['gaze','hold']})[requirement.predicate]||[];
}

// Resolve a constraint to a single event per participating part. Do not split
// an aggregate count, duration or direction across multiple tasks of one part.
function subjects(requirement,rows,domain,aliases=[]){
 const parts=expand(requirement.parts);
 const allowed=domain==='eye'?EYES:BODY;
 if(!parts.length||parts.some(p=>!allowed.has(p))||requirement.other_tasks?.length)return null;
 const forPart=(row,part)=>domain==='eye'?eyeParts(row).includes(part)&&eyeKind(requirement).includes(row.kind):row.part===part;
 const refs=requirement.tasks||[];
 const lookup=ref=>rows.filter(t=>hasRef(t,ref)||aliases.some(a=>a.id===t.id&&a.name===ref));
 const matching=refs.length?refs.map(lookup):[];
 if(matching.some(found=>!found.length||found.some(t=>!parts.some(part=>forPart(t,part)))))return null;
 const slots=parts.map(part=>{
  const candidates=(refs.length?[...new Set(matching.flat())]:rows).filter(t=>forPart(t,part));
  return candidates.length===1?{part,id:candidates[0].id}:null;
 });
 return slots.every(Boolean)?slots:null;
}

function dimension(r){
 switch(r.predicate){
 case 'direction':
  if(r.axis)return r.axis==='yaw'?'horizontal':r.axis==='pitch'?'vertical':r.axis;
  if(['up','down','horizontal','slightly_up'].includes(r.direction))return 'vertical';
  if(['outward','inward'].includes(r.direction))return 'lateral';
  if(['left','right'].includes(r.direction))return 'horizontal';
  if(['forward','backward'].includes(r.direction))return 'depth';
  return r.direction;
 case 'target':return r.axis;
 case 'arrival_target':{
  const e=r.endpoint;
  return !e?null:[e.kind,e.event??'arrival',Object.keys(e).filter(k=>k.endsWith('_deg')).sort(),e.axis??null];
 }
 default:return null;
 }
}

const content=r=>Object.fromEntries(Object.entries(r).filter(([k])=>
 !['id','origin','quote','source_turn_id','parent_version_id','parts','tasks','scope'].includes(k)));

function selectedEdits(plan,previous){
 const result=[];
 for(const e of plan.edits||[]){
  if(!e)continue;
  if(e.kind==='replace_eyes'){
   if(!e.target||e.eyes?.length!==1)continue;
   const targets=e.target.all&&!e.target.part?previous.eyes:
    require('./r15-channel-tempo.cjs').select(previous,e.target,require('./r15-contract.cjs').fail,{split:true});
   if(targets.length===1)result.push({domain:'eye',target:targets[0],edit:e,proposal:e.eyes[0]});
  }else if(['cycles_set','cycles_add','hold_after','set_start','replace_task'].includes(e.kind)&&
    (e.kind!=='replace_task'||e.target)){
   const targets=e.target?require('./r15-contract.cjs').select(previous.tasks,e.target):previous.tasks;
   for(const target of targets)result.push({domain:'body',target,edit:e,proposal:e.task});
  }
 }
 return result;
}

function authorizes(use,requirement,part,log){
 const {domain,edit:e,proposal:t,target}=use;
 if(domain==='eye'){
  if(!t||!eyeParts(t).includes(part)||!eyeKind(requirement).includes(t.kind)||
     e.target.part&&e.target.part!=='eyes'&&e.target.part!==part)return false;
  const measured={blink_count:t.cycles??1,eyelid_level:t.level,smile_level:t.level,eye_direction:t.direction,hold:t.hold_s,
   arrival_target:t.direction};
  return measured[requirement.predicate]!==undefined&&measured[requirement.predicate]===
   (requirement.predicate==='eye_direction'?requirement.direction:requirement.predicate==='arrival_target'?requirement.endpoint?.direction:requirement.value);
 }
 if(e.kind==='cycles_set')return requirement.predicate==='cycles'&&e.value===requirement.value;
 if(e.kind==='cycles_add')return requirement.predicate==='cycles_delta'&&e.value===requirement.value&&
  log.some(n=>n.rule===require('./r15-count-transaction.cjs').SIGNED_POLICY&&n.task===target.id&&n.delta===e.value);
 if(e.kind==='hold_after')return requirement.predicate==='hold'&&e.value===requirement.value;
 if(e.kind==='set_start')return requirement.predicate==='starts_at'&&e.start?.at_s===requirement.value&&!e.start.offset_s;
 if(!t||t.part!==target.part)return false;
 switch(requirement.predicate){
 case 'cycles':return t.cycles===requirement.value;
 case 'hold':return t.hold_s===requirement.value;
 case 'starts_at':return t.start?.at_s===requirement.value&&!t.start.offset_s;
 case 'moving_duration':return t.duration_s===requirement.value;
 case 'target':return t.pose?.[requirement.axis]===requirement.value;
 case 'in_region':return t.tool==='region'&&typeof t.region==='string'&&t.region.endsWith(requirement.region);
 default:return ['direction','arm_elevation','arrival_target'].includes(requirement.predicate);
 }
}

function retainedEyeHold(old,slots,uses,log){
 if(old.predicate!=='hold'||!old.tasks?.length)return null;
 const split=uses.find(({domain,edit,target,proposal})=>domain==='eye'&&target.side==='both'&&
  target.kind==='gaze'&&proposal.kind===target.kind&&edit.target.part===proposal.side+'_eye'&&
  slots.filter(slot=>slot.id===target.id).length===2&&log.some(n=>
   n.rule==='bailian-selected-eye-direction-1'&&n.target===target.id&&
   n.split_part===edit.target.part&&n.split_name===proposal.name));
 if(!split)return null;
 const {target,proposal}=split;
 if(!['move_s','hold_s','at','hold_until'].every(field=>equal(target[field],proposal[field])))return null;
 return {tasks:[...new Set([...old.tasks,proposal.name])]};
}

function revise(plan,requirements,parent,text,retired,log,{eyeHoldEdits=false}={}){
 const previous=parent.r12Plan,earlier=previous.semantic_contract.requirements;
 const candidates=requirements.filter(r=>current(r,text)),uses=selectedEdits(plan,previous);
 const retained=new Map();
 const parentId=parent.record.plan_version.version_id;
 const publish=(old,revised,remaining,record)=>{
  log.push({rule:RULE,requirement_id:old.id,parent_version_id:parentId,
   previous:{parts:old.parts,tasks:old.tasks??null},remaining:remaining??null,revised,...record});
  if(remaining)retained.set(old.id,remaining);
  else retired.push({id:old.id,quote:text,reason:'A current explicit edit replaces the same selected parent requirement.'});
 };
 for(const old of earlier){
  if(old.origin==='system_design'||retired.some(row=>row.id===old.id))continue;
  if(old.predicate==='total_duration'&&plan.edits?.length){
   const times=candidates.filter(r=>r.predicate==='total_duration'&&r.unit==='seconds'&&Number.isFinite(r.value));
   if(times.length===1&&times[0].value!==old.value)publish(old,[times[0].id],null,{domain:'group',field:'total_duration'});
   continue;
  }
  if(old.predicate==='final_state'&&!old.tasks?.length&&!scope(old)&&!old.other_tasks?.length){
   const ending=plan.edits?.filter(e=>e?.kind==='set_end');
   const parts=expand(old.parts);
   if(ending?.length!==1||!parts.length||parts.some(p=>!BODY.has(p)))continue;
   const [e]=ending,covered=e.end_scope||[...BODY];
   const affected=parts.filter(part=>covered.includes(part)||covered.includes('arms')&&part.endsWith('_arm'));
   const replaced=affected.map(part=>candidates.find(r=>r.predicate==='final_state'&&r.state===e.end&&r.state!==old.state&&
    !r.tasks?.length&&!r.other_tasks?.length&&!scope(r)&&r.parts.includes(part)));
   if(affected.length&&replaced.every(Boolean)){
    const remaining=parts.filter(p=>!affected.includes(p));
    publish(old,[...new Set(replaced.map(r=>r.id))],remaining.length?{parts:remaining}:null,{domain:'body',field:'end'});
   }
   continue;
  }
  const domain=expand(old.parts).every(p=>EYES.has(p))?'eye':'body';
  const catalog=domain==='eye'?previous.eyes:previous.tasks;
  if(!(domain==='eye'?EYE_FIELDS:BODY_FIELDS).has(old.predicate)||
     domain==='eye'&&old.predicate==='hold'&&!eyeHoldEdits)continue;
  const slots=subjects(old,catalog,domain);
  if(!slots)continue;
  const splitHold=domain==='eye'?retainedEyeHold(old,slots,uses,log):null;
  if(splitHold){
   publish(old,[],splitHold,{domain,field:'hold'});
   continue;
  }
  const changed=new Map();
  for(const slot of slots){
   const possible=uses.filter(u=>u.domain===domain&&u.target.id===slot.id).flatMap(use=>{
    const aliases=use.proposal?.name?[{id:slot.id,name:use.proposal.name}]:[];
    return candidates.filter(r=>(r.predicate===old.predicate||old.predicate==='cycles'&&r.predicate==='cycles_delta')&&
     !equal(content(r),content(old))&&equal(dimension(r),dimension(old))&&equal(scope(r),scope(old))&&
     subjects(r,catalog,domain,aliases)?.some(s=>s.id===slot.id&&s.part===slot.part)&&authorizes(use,r,slot.part,log));
   });
   const distinct=new Map(possible.map(r=>[V.hash(content(r)),r]));
   if(distinct.size===1)changed.set(slot,[...distinct.values()][0].id);
  }
  if(!changed.size)continue;
  const rest=slots.filter(s=>!changed.has(s));
  const remaining=rest.length?{parts:rest.map(s=>s.part),...(old.tasks?.length?{tasks:[...new Set(rest.map(s=>s.id))]}:{})}:null;
  publish(old,[...new Set(changed.values())],remaining,{domain,field:old.predicate,changed_slots:[...changed.keys()]});
 }
 return retained;
}

function matchesRemainder(original,inherited,parentVersion,log){
 if(!original||inherited.parent_version_id!==parentVersion)return false;
 const row=log.find(n=>n.rule===RULE&&n.requirement_id===original.id&&n.parent_version_id===parentVersion&&n.remaining);
 return !!row&&equal(row.previous,{parts:original.parts,tasks:original.tasks??null})&&
  equal({...original,...row.remaining,origin:'inherited',parent_version_id:parentVersion},inherited);
}

module.exports={RULE,revise,matchesRemainder};
