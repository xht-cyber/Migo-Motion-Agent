'use strict';

const ME=require('./r15-measurement.cjs'),Events=require('./r15-events.cjs'),V=require('./plan-version.cjs');
const list=value=>Array.isArray(value)?value:[];
const only=matches=>matches.length===1?matches[0]:null;
const sidePart=side=>side==='both'?'eyes':side==='left'||side==='right'?side+'_eye':null;
const covers=(event,part)=>sidePart(event.side)===part||event.side==='both'&&ME.EYE.includes(part);
const directions=new Set(['left','right','up','down','left_up','right_up','left_down','right_down','center']);
const Expression=require('./eye-expression.cjs');
const kinds=new Set(['blink','gaze','hold',...Expression.kinds]);
const gazeKinds=new Set(['gaze','hold']);
const keysWithin=(object,keys)=>Object.keys(object).every(key=>keys.includes(key));
const fullOpen=r=>r.origin==='user_explicit'&&r.predicate==='open'&&list(r.parts).length&&
 r.parts.every(p=>ME.EYE.includes(p))&&!r.tasks?.length&&!r.other_tasks?.length&&
 (!r.scope||r.scope.kind==='all'&&keysWithin(r.scope,['kind']));
const compatibleOffset=(r,offset)=>(r.value===undefined||r.value===offset)&&
 (r.unit===undefined||r.unit==='seconds');

function equivalentRelativeStart(r,at){
 const scope=r.scope,from=scope?.from;
 return scope?.kind==='interval'&&keysWithin(scope,['kind','from'])&&
  from&&keysWithin(from,['task','event','offset_s'])&&Events.validEndpoint(from)&&at.at_s===undefined&&
  typeof at.task==='string'&&from.task===at.task&&eventKind(from.event)===eventKind(at.event)&&
  (from.offset_s??0)===(at.offset_s??0)&&compatibleOffset(r,at.offset_s??0);
}

function bindFixedBase(raw,log){
 if(raw?.action!=='draft'||raw.plan?.operation!=='create'||!Array.isArray(raw.intent?.requirements))return raw;
 const fixed=new Set(['torso','base']);
 const eligible=r=>r?.predicate==='stationary'&&r.origin!=='inherited'&&
  Array.isArray(r.parts)&&r.parts.some(part=>fixed.has(part))&&
  keysWithin(r,['id','predicate','origin','parts','scope','quote','label','source_turn_id'])&&
  (r.scope===undefined||r.scope?.kind==='all'&&keysWithin(r.scope,['kind']));
 if(!raw.intent.requirements.some(eligible))return raw;
 const draft=structuredClone(raw);
 draft.intent.requirements=draft.intent.requirements.flatMap((r,index)=>{
  if(!eligible(r))return [r];
  const fixedParts=r.parts.filter(part=>fixed.has(part));
  const rest=r.parts.filter(part=>!fixed.has(part));
  const after=rest.length?{...r,parts:rest}:null;
  log.push({rule:'configured-fixed-base-stationary-1',path:'intent.requirements.'+index,before:r,after,
   fixed_parts:fixedParts,proof:'Dasheng 293 has no actuated torso or base channel in its compiled pose.'});
  return after?[after]:[];
 });
 return draft;
}

function compactDraft(raw,log){
 if(raw?.action!=='draft'||!Array.isArray(raw.intent?.requirements))return raw;
 const draft=structuredClone(raw),requirements=draft.intent.requirements,plan=draft.plan;
 const record=(rule,path,before,after)=>log.push({rule,path,before,after,semantic_change:false});
 for(const [i,r] of requirements.entries()){
  if(r&&fullOpen(r)&&r.value===true&&r.unit===undefined){
   delete r.value;
   record('r15-open-state-boolean-alias-1','intent.requirements.'+i+'.value',true,'implicit in open');
  }
 }
 if(plan.operation!=='create'||!Array.isArray(plan.eyes)||!Array.isArray(plan.tasks))return draft;
 const eyes=plan.eyes,tasks=plan.tasks;
 const names=new Set([...tasks,...eyes].map(e=>e?.name).filter(Boolean));
 const reserved=new Set([...names,...requirements.flatMap(r=>list(r?.tasks))]);
 for(const [i,r] of requirements.entries()){
  if(!isEyeStart(r)||r.origin==='inherited'||
     r.tasks!==undefined&&!Array.isArray(r.tasks)||list(r.tasks).length>1)continue;
  const duplicate=r.predicate==='starts_at_event'&&r.scope;
  if(!duplicate&&(r.scope||r.value!==undefined||r.unit!==undefined))continue;
  const ref=r.tasks?.[0],matches=eyes.filter(e=>e&&compatibleEye(r,e));
  const eye=ref?only(matches.filter(e=>e.name===ref))||
   (!names.has(ref)?only(matches.filter(e=>!e.name)):null):only(matches);
  const at=eye?.at,absolute=Number.isFinite(at?.at_s);
  if(!at||!keysWithin(at,['at_s','task','event','offset_s'])||!Events.validEndpoint(at)||
     !absolute&&!only(tasks.filter(t=>t?.name===at.task)))continue;
  if(duplicate&&(absolute||!equivalentRelativeStart(r,at)))continue;
  if(r.other_tasks!==undefined&&(!Array.isArray(r.other_tasks)||r.other_tasks.length!==1||r.other_tasks[0]!==at.task))continue;
  if(r.at!==undefined&&(!r.at||!keysWithin(r.at,['at_s','task','event','offset_s'])||
     !Events.validEndpoint(r.at)||r.at.at_s!==at.at_s||r.at.task!==at.task||eventKind(r.at.event)!==eventKind(at.event)||
     (r.at.offset_s??0)!==(at.offset_s??0)))continue;
  if(!absolute&&r.predicate==='starts_at'&&r.at===undefined&&ref)continue;
  const before=structuredClone(r);
  const name=ref||eye.name||compactEyeName(reserved);
  if(!eye.name){eye.name=name;names.add(name);reserved.add(name);}
  r.tasks=[name];r.predicate='starts_at';delete r.at;
  if(duplicate){delete r.scope;delete r.value;delete r.unit;}
  if(absolute){r.value=at.at_s+(at.offset_s??0);r.unit='seconds';}
  record('r15-eye-start-single-anchor-1','intent.requirements.'+i,before,structuredClone(r));
 }
 plan.eyes=eyes.filter((eye,i)=>{
  if(!eye)return true;
  const sides=eye.side==='both'?['left_eye','right_eye']:[sidePart(eye.side)];
  if(eye.kind==='hold'&&eye.open===true&&keysWithin(eye,['kind','side','at','open'])&&
     (!eye.at||eye.at.at_s===0&&keysWithin(eye.at,['at_s']))&&
     sides.every(side=>side&&!eyes.some(e=>e&&e!==eye&&gazeKinds.has(e.kind)&&covers(e,side))&&
      requirements.some(r=>r&&fullOpen(r)&&r.value===undefined&&
      (r.parts.includes(side)||r.parts.includes('eyes'))))){
   record('r15-open-state-no-gaze-event-1','plan.eyes.'+i,structuredClone(eye),'verified by open constraint');
   return false;
  }
  if(eye.kind==='gaze'&&directions.has(eye.direction)&&plan.end==='hold'&&eye.hold_s===undefined&&
     (eye.hold_until==='group_end'||eye.hold_until&&typeof eye.hold_until==='object'&&
      keysWithin(eye.hold_until,['event'])&&['group_end','end'].includes(eye.hold_until.event))&&
     sides.every(side=>side&&eyes.filter(e=>e&&gazeKinds.has(e.kind)&&covers(e,side)).length===1)){
   const before=eye.hold_until;
   delete eye.hold_until;
   record('r15-final-gaze-held-by-group-1','plan.eyes.'+i+'.hold_until',before,'plan.end:hold');
  }
  return true;
 });
 return draft;
}

function compactEyeName(reserved){
 let i=1;
 while(reserved.has('eye_event_'+i))i++;
 return 'eye_event_'+i;
}

const Arrival=require('./r15-arrival-target.cjs');
const gazeDirection=r=>Arrival.isGaze(r)&&Arrival.phase(r)==='arrival'&&r.endpoint?.kind==='direction'?r.endpoint.direction:
 r.predicate==='eye_direction'?r.direction:null;
function compatibleEye(r,e){
 if(!r.parts.every(part=>covers(e,part)))return false;
 if(Object.hasOwn(Expression.predicates,r.predicate))return e.kind===Expression.predicates[r.predicate];
 if(r.predicate==='blink_count'||r.predicate==='open')return e.kind==='blink';
 if(r.predicate==='eye_direction'||Arrival.isGaze(r)&&Arrival.phase(r)!=='group_end')return ['hold','gaze'].includes(e.kind);
 return kinds.has(e.kind);
}

function uniqueNames(requirements,eyes,bodyNames,log){
 const names=new Set([...bodyNames,...eyes.map(e=>e?.name).filter(Boolean)]);
 const proposals=new Map();
 for(const r of requirements){
  if(!Array.isArray(r?.parts)||!r.parts.length||!r.parts.every(p=>ME.EYE.includes(p))||r.origin==='inherited')continue;
  for(const ref of list(r.tasks)){
   if(names.has(ref)||typeof ref!=='string')continue;
   const event=only(eyes.filter(e=>e&&!e.name&&compatibleEye(r,e)&&(!kinds.has(ref)||e.kind===ref)));
   if(!event)continue;
   if(!proposals.has(event))proposals.set(event,new Set());
   proposals.get(event).add(ref);
  }
 }
 const counts=new Map();
 for(const refs of proposals.values())for(const ref of refs)counts.set(ref,(counts.get(ref)||0)+1);
 for(const [event,refs] of proposals){
  if(refs.size!==1)continue;
  const [name]=refs;
  if(counts.get(name)!==1)continue;
  event.name=name;
  log.push({rule:'r15-unique-eye-event-name-1',name,side:event.side,kind:event.kind,semantic_change:false});
 }
}

function bindStart(r,eyes,tasks,log){
 if(r.predicate!=='starts_at'||r.scope||r.tasks?.length!==1||r.parts.length!==1)return;
 const eye=only(eyes.filter(e=>e?.name===r.tasks[0]&&compatibleEye(r,e)));
 const at=eye?.at;
 if(!at?.task||at.at_s!==undefined||!Events.validEndpoint(at)||at.task===eye.name||
  !only(tasks.filter(t=>t?.name===at.task)))return;
 const offset=at.offset_s??0;
 if(!Number.isFinite(offset)||offset<0||
  r.other_tasks!==undefined&&(!Array.isArray(r.other_tasks)||r.other_tasks.length!==1||r.other_tasks[0]!==at.task)||
  !(r.value===undefined&&r.unit===undefined||r.value===offset&&r.unit==='seconds'))return;
 const from={task:at.task,event:at.event,...(offset!==0?{offset_s:offset}:{})};
 const before=structuredClone(r);
 Object.assign(r,{predicate:'starts_at_event',unit:'seconds',value:offset,scope:{kind:'interval',from}});
 log.push({rule:'r15-body-to-eye-start-1',requirement_id:r.id,source:'eyes.at',before,after:structuredClone(r),semantic_change:false});
}

function normalize(candidate,log){
 const rs=list(candidate.intent_contract?.requirements),tasks=list(candidate.tasks),eyes=list(candidate.eyes);
 for(const r of rs){
  if(!r||r.origin==='inherited'||!Array.isArray(r.parts)||!r.parts.length||r.predicate!=='direction')continue;
  if(r.parts.every(p=>ME.EYE.includes(p))&&directions.has(r.direction)&&!r.axis&&
     (!r.space||r.space==='logical_eye')){
   r.predicate='eye_direction';
   log.push({rule:'r15-logical-eye-direction-type-1',requirement_id:r.id,before:'direction',after:r.predicate,semantic_change:false});
  }else if(!r.axis&&r.parts.length===1&&r.parts[0]==='head'&&['left','right'].includes(r.direction)&&
     (!r.space||r.space==='joint_scalar')){
   const task=only(tasks.filter(t=>t?.part==='head'&&t.tool==='move'&&(!r.tasks?.length||r.tasks.includes(t.name))));
   const axes=['yaw','roll'].filter(axis=>Number.isFinite(task?.pose?.[axis])&&task.pose[axis]!==0);
   if(axes.length!==1)continue;
   r.axis=axes[0];
   log.push({rule:'r15-unique-head-direction-axis-1',requirement_id:r.id,task:task.name,axis:r.axis,semantic_change:false});
  }
 }
 if(candidate.operation!=='create')return;
 uniqueNames(rs,eyes,tasks.map(t=>t?.name),log);
 for(const r of rs)if(r?.origin!=='inherited'&&r?.parts?.length===1&&ME.EYE.includes(r.parts[0]))
  bindStart(r,eyes,tasks,log);
}

const eventKind=e=>e==='start'?'motion_start':e==='end'?'motion_end':e;
const isEyeStart=r=>r?.parts?.length===1&&ME.EYE.includes(r.parts[0])&&['starts_at','starts_at_event'].includes(r.predicate);
const refs=t=>[t.id,t.name].filter(Boolean);
function anchor(tasks,at){
 if(!at?.task||Object.keys(at).some(k=>!['task','event','offset_s'].includes(k))||!Events.validEndpoint(at))return null;
 const task=only(tasks.filter(t=>refs(t).includes(at.task))),offset=at.offset_s??0;
 return task&&Number.isFinite(offset)&&offset>=0?{task:task.id,event:eventKind(at.event),offset_s:offset}:null;
}
function editAnchor(tasks,at){
 if(!at||!Events.validEndpoint(at)||Object.keys(at).some(k=>!['task','event','at_s','offset_s'].includes(k)))return null;
 const offset=at.offset_s??0;
 if(!Number.isFinite(offset)||offset<0)return null;
 if(Number.isFinite(at.at_s)&&at.at_s>=0)return {at_s:at.at_s+offset};
 if(at.task==='group')return {task:'group',event:eventKind(at.event),offset_s:offset};
 return anchor(tasks,at);
}
function sameAnchor(a,b){return !!a&&!!b&&a.task===b.task&&a.event===b.event&&a.offset_s===b.offset_s&&a.at_s===b.at_s;}
function claim(r,at,tasks,implicit=false){
 if(!isEyeStart(r)||!at||r.other_tasks!==undefined&&
  (!Array.isArray(r.other_tasks)||r.other_tasks.length!==1||
   !tasks.some(t=>t.id===at.task&&refs(t).includes(r.other_tasks[0]))))return false;
 if(r.predicate==='starts_at'&&!r.scope)
  return r.value===undefined&&r.unit===undefined||r.value===(at.at_s??at.offset_s)&&r.unit==='seconds';
 return r.predicate==='starts_at_event'&&r.scope?.kind==='interval'&&!r.scope.to&&
  sameAnchor(anchor(tasks,r.scope.from),at)&&
  (r.value===at.offset_s&&r.unit==='seconds'||implicit&&compatibleOffset(r,at.offset_s));
}

function unscopedDirection(r,eye){
 return gazeDirection(r)===eye.direction&&!r.tasks?.length&&
  (r.tasks===undefined||Array.isArray(r.tasks))&&!r.scope&&!r.other_tasks?.length;
}
function reuseUnchangedRequirements(requirements,previous,log){
 const ignore=new Set(['id','origin','quote','source_turn_id','parent_version_id']);
 const meaning=r=>V.hash(Object.fromEntries(Object.entries(r).filter(([k])=>!ignore.has(k))));
 const transactionOnly=require('./r15-dialogue.cjs').transactionOnly;
 for(let i=requirements.length-1;i>=0;i--){
  const r=requirements[i];
  if(r?.origin!=='user_explicit'||transactionOnly.has(r.predicate)||isEyeStart(r))continue;
  const old=only(previous.semantic_contract.requirements.filter(o=>o.origin!=='system_design'&&meaning(o)===meaning(r)));
  if(!old)continue;
  requirements.splice(i,1);
  log.push({rule:'r15-unchanged-parent-requirement-echo-1',retained_requirement_id:old.id,
   current_requirement:structuredClone(r),semantic_change:false});
 }
}

// Preserve the slot identity only for a one-to-one replacement of the same
// channel and the same anchor of an actual selected parent.
function normalizeRobotEyeDirections(fresh,requirements,log){
 const directions=require('./r15-execute.cjs').DIRECTIONS;
 const canonical=row=>{
  const before=row.direction;
  if(typeof before!=='string'||!before.startsWith('robot_')||!Object.hasOwn(directions,before.slice(6)))return;
  row.direction=before.slice(6);
  log.push({rule:'r15-logical-eye-robot-direction-1',before,after:row.direction,semantic_change:false});
 };
 for(const e of fresh)if(e.kind==='gaze'||e.kind==='hold')canonical(e);
 for(const r of requirements)if(r.predicate==='eye_direction'&&r.parts?.length&&r.parts.every(part=>ME.EYE.includes(part)))canonical(r);
}

function bindEditedEvents(plan,requirements,previous,log,{delta=false,allowMixed=false,bindAbsolute=false,measureSlot=false,distinctEvents=false,implicitStart=false,normalizeDirection=false}={}){
 const all=list(plan.edits),used=new Set(),timingConflicts=[];
 const edits=all.filter(e=>['replace_eyes','append_eyes'].includes(e?.kind));
 if(!previous||!edits.length||!allowMixed&&edits.length!==all.length)return;
 const fresh=edits.flatMap(e=>list(e.eyes)).filter(Boolean);
 if(normalizeDirection)normalizeRobotEyeDirections(fresh,requirements,log);
 const {select}=require('./r15-channel-tempo.cjs'),P=require('./r15-contract.cjs');
 const targets=new Map();
 for(const edit of edits.filter(e=>e.kind==='replace_eyes'&&e.target&&list(e.eyes).length===1)){
  const selected=edit.target.all&&!edit.target.part?previous.eyes:select(previous,edit.target,P.fail,{split:true});
  if(selected.length===1)targets.set(edit,selected[0]);
 }
 for(const [edit,old]of targets){
  const [eye]=edit.eyes;
  const echoedId=implicitStart&&eye?.id!==undefined&&eye.id===old.id;
  if(!eye||eye.id!==undefined&&!echoedId||old.side!==eye.side||old.kind!==eye.kind||
     [...targets.values()].filter(t=>t.id===old.id).length!==1)continue;
  const resolve=delta?editAnchor:anchor;
  const priorAnchor=implicitStart&&old.at===undefined?{at_s:0}:resolve(previous.tasks,old.at);
  const inheritAnchor=delta&&eye.at===undefined&&priorAnchor;
  const at=inheritAnchor?priorAnchor:resolve(previous.tasks,eye.at);
  if(!sameAnchor(at,priorAnchor))continue;
  const name=old.name||old.id;
  const reserved=new Set([...previous.tasks,...previous.eyes.filter(e=>e.id!==old.id)].flatMap(refs));
  if(reserved.has(name)||used.has(name)||eye.name&&reserved.has(eye.name))continue;
  const priorDirections=previous.semantic_contract.requirements.filter(r=>gazeDirection(r)&&compatibleEye(r,eye));
  const scopedGaze=priorDirections.some(r=>r.tasks?.length===1&&refs(old).includes(r.tasks[0])&&!r.scope)&&
   !priorDirections.some(r=>!r.tasks?.length&&!r.scope);
  const onlyIncomingGaze=delta&&scopedGaze&&fresh.filter(e=>['gaze','hold'].includes(e.kind)&&
   (e.side===eye.side||e.side==='both'||eye.side==='both')).length===1;
  const slotMeasure=r=>r.predicate==='blink_count'||Object.hasOwn(Expression.predicates,r.predicate);
  const wholeChannelSlot=r=>measureSlot&&slotMeasure(r)&&!r.scope&&!r.other_tasks?.length&&
   only(previous.eyes.filter(e=>compatibleEye(r,e)))?.id===old.id&&only(fresh.filter(e=>compatibleEye(r,e)))===eye&&
   (r.predicate==='blink_count'?(eye.cycles??1)===r.value:eye.level===r.value);
  const unscopedSlot=r=>r.tasks===undefined&&wholeChannelSlot(r);
  const unnamedStart=r=>delta&&isEyeStart(r)&&(r.tasks===undefined||Array.isArray(r.tasks)&&!r.tasks.length)&&
   only(fresh.filter(e=>compatibleEye(r,e)))===eye;
  const related=requirements.filter(r=>r?.origin==='user_explicit'&&Array.isArray(r.parts)&&r.parts.length&&
   (!distinctEvents||!Array.isArray(r.tasks)||!r.tasks.some(ref=>fresh.some(other=>other!==eye&&refs(other).includes(ref))))&&
   compatibleEye(r,eye)&&(list(r.tasks).length===1||onlyIncomingGaze&&unscopedDirection(r,eye)||unnamedStart(r)||unscopedSlot(r)));
  const aliases=[...new Set(related.map(r=>r.tasks?.[0]).filter(n=>typeof n==='string'&&!refs(old).includes(n)&&!reserved.has(n)))];
  if(aliases.length>1||eye.name&&aliases.length&&aliases[0]!==eye.name)continue;
  const alias=eye.name||aliases[0];
  if(alias&&edits.some(e=>e!==edit&&list(e.eyes).some(n=>n?.name===alias)))continue;
  const sameSlot=[...new Set([...refs(old),name,...(alias?[alias]:[])])];
  const rebound=[];
  if(inheritAnchor&&old.at!==undefined)eye.at=structuredClone(old.at);
  if(echoedId){
   delete eye.id;
   log.push({rule:'r15-redundant-selected-eye-id-1',selected_eye_id:old.id,semantic_change:false});
  }
  for(const r of related){
   if(!sameSlot.includes(r.tasks?.[0])&&!(onlyIncomingGaze&&unscopedDirection(r,eye))&&!unnamedStart(r)&&!unscopedSlot(r))continue;
   const useId=measureSlot&&(slotMeasure(r)||r.predicate==='open');
   const equivalent=useId&&wholeChannelSlot(r);
   if(useId&&(r.tasks?.[0]!==old.id||equivalent))log.push({rule:'r15-eye-measurement-selected-slot-1',requirement_id:r.id,
    parent_eye_id:old.id,parent_eye_name:name,before:r.tasks??null,after:[old.id],
    whole_channel_equivalent:equivalent,semantic_change:false});
   r.tasks=[useId?old.id:name];rebound.push(r.id);
   const prior=only(previous.semantic_contract.requirements.filter(o=>isEyeStart(o)&&
    o.parts[0]===r.parts[0]&&o.tasks?.length===1&&refs(old).includes(o.tasks[0])&&claim(o,at,previous.tasks)));
   const consistent=claim(r,at,previous.tasks,delta);
   if(delta&&r.predicate==='starts_at_event'&&r.scope?.from&&!consistent)
    timingConflicts.push({requirement_id:r.id,declared:r.scope.from,expected:at,
     explicit_value:r.value,explicit_unit:r.unit,
     allowed_fix:'Keep the selected eye event anchor, or express the user-requested scheduling change once in the replacement event at.'});
   if(prior&&consistent){
    requirements.splice(requirements.indexOf(r),1);
    log.push({rule:'r15-equivalent-eye-start-echo-1',current_requirement:structuredClone(r),inherited_requirement_id:prior.id,
     selected_eye_id:old.id,anchor:at,semantic_change:false});
   }else if(delta&&consistent&&r.predicate==='starts_at_event'&&(r.value===undefined||r.unit===undefined)){
    const before=structuredClone(r);
    Object.assign(r,{value:at.offset_s,unit:'seconds'});
    log.push({rule:'r15-equivalent-eye-start-offset-1',requirement_id:r.id,before,
     after:structuredClone(r),semantic_change:false});
   }
  }
  if(distinctEvents&&alias&&alias!==name){
   for(const r of requirements){
    if(Array.isArray(r.other_tasks)&&r.other_tasks.includes(alias))r.other_tasks=r.other_tasks.map(ref=>ref===alias?name:ref);
    for(const endpoint of [r.scope?.from,r.scope?.to])if(endpoint?.task===alias)endpoint.task=name;
   }
  }
  eye.name=name;used.add(name);
  log.push({rule:'r15-bound-edited-eye-event-1',previous_eye_id:old.id,name,model_alias:alias||null,anchor:at,
   ...(inheritAnchor?{inherited_anchor:true}:{}),requirement_ids:rebound,semantic_change:false});
 }
 // References from new, uniquely named append/replacement events can be
 // validated on the resulting timeline even without a prior slot identity.
 if(timingConflicts.length)P.fail('UNIT','视线要求和所选眼部事件的触发条件冲突',{diagnostics:timingConflicts});
 uniqueNames(requirements,fresh,[...previous.tasks,...previous.eyes].flatMap(refs),log);
 if(bindAbsolute)bindAbsoluteEditStarts(requirements,fresh,previous,log);
 if(delta)reuseUnchangedRequirements(requirements,previous,log);
}

function bindAbsoluteEditStarts(requirements,fresh,previous,log){
 const {fail}=require('./r15-contract.cjs');
 const reserved=new Set([...previous.tasks,...previous.eyes,...fresh].flatMap(refs));
 for(const r of requirements){
  if(!isEyeStart(r)||r.origin!=='user_explicit'||r.predicate!=='starts_at'||r.scope||
     r.other_tasks!==undefined||r.tasks!==undefined&&!Array.isArray(r.tasks)||list(r.tasks).length>1)continue;
  const ref=r.tasks?.[0];
  const eye=only(fresh.filter(e=>compatibleEye(r,e)&&(!ref||e.name===ref)));
  const at=editAnchor(previous.tasks,eye?.at);
  if(at?.at_s===undefined)continue;
  if(!compatibleOffset(r,at.at_s))fail('UNIT','眼部启动时间与所选事件的实际提交时间冲突',{
   requirement_id:r.id,declared:r.value,unit:r.unit,event_start_s:at.at_s});
  const before=structuredClone(r);
  if(!eye.name){eye.name=compactEyeName(reserved);reserved.add(eye.name);}
  Object.assign(r,{tasks:[eye.name],value:at.at_s,unit:'seconds'});
  if(V.hash(before)!==V.hash(r))log.push({rule:'r15-eye-edit-absolute-anchor-1',requirement_id:r.id,
   before,after:structuredClone(r),source:'eye event at',semantic_change:false});
 }
}

function validateEditedStarts(plan,policy){
 const E=require('./r15-event-timing.cjs'),out=[];
 for(const r of plan.semantic_contract.requirements.filter(isEyeStart)){
  if(r.origin==='inherited')continue;
  if(r.predicate==='starts_at'&&r.tasks?.length===1)
   bindStart(r,plan.eyes,plan.tasks,plan.normalization);
  const issue=E.diagnose(r,plan,policy,{eyeEvents:true});
  if(issue)out.push({requirement_id:r.id,...issue});
 }
 return out;
}

module.exports={compactDraft,bindFixedBase,normalize,covers,bindEditedEvents,validateEditedStarts};
