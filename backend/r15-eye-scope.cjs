'use strict';

const V=require('./plan-version.cjs');
const P=require('./r15-contract.cjs');
const Arrival=require('./r15-arrival-target.cjs'),Expression=require('./eye-expression.cjs');

const sides=part=>part==='eyes'?['left','right']:part==='left_eye'?['left']:part==='right_eye'?['right']:[];
function lanes(r){
 const channel=(r?.predicate==='eye_direction'||Arrival.isGaze(r)&&['direction','gaze_change'].includes(r.endpoint?.kind))?'gaze':['open','blink_count','eyelid_level'].includes(r?.predicate)?'lid':r?.predicate==='smile_level'?'smile':null;
 return channel&&Array.isArray(r.parts)?r.parts.flatMap(part=>sides(part).map(side=>side+':'+channel)):[];
}
const eventLanes=e=>(e.side==='both'?['left','right']:[e.side]).map(side=>side+':'+Expression.lane(e.kind));
const explicit=r=>r?.origin==='user_explicit';
const eyeEdit=e=>e.kind==='replace_eyes'||e.kind==='append_eyes';
const preservedSides=r=>r?.predicate==='preserve_eyes'?
 (Array.isArray(r.parts)&&r.parts.length?[...new Set(r.parts.flatMap(sides))]:['left','right']):[];
function protectedSides(requirements){
 return [...new Set(requirements.filter(explicit).flatMap(preservedSides))];
}

const eyeParts=['left_eye','right_eye'];
const bodyParts=['left_arm','right_arm','head'];
const stationaryRevision='r15-inherited-stillness-narrowing-1';
const wholeGroup=r=>!r.tasks?.length&&!r.other_tasks?.length&&(!r.scope||
 r.scope.kind==='all'&&Object.keys(r.scope).length===1);
const currentSource=(r,text)=>explicit(r)&&[undefined,'current'].includes(r.source_turn_id)&&
 (r.quote===undefined||typeof r.quote==='string'&&r.quote.length>0&&text.includes(r.quote));
const BLINK_REASSIGNMENT='r15-selected-blink-reassignment-1';

function sameBlinkWindow(requirement,refs){
 const {scope}=requirement;
 if(!scope||scope.kind!=='interval'||requirement.tasks?.length||requirement.other_tasks?.length)return false;
 const a=scope.from,b=scope.to;
 return refs.includes(a?.task)&&refs.includes(b?.task)&&['start','motion_start'].includes(a?.event)&&
  ['end','motion_end'].includes(b?.event)&&!a.offset_s&&!b.offset_s;
}

function reassignBlink(plan,requirements,previous,text,retired,log){
 const edits=plan.edits??[];
 if(edits.length!==1)return;
 const [edit]=edits,[incoming]=edit.eyes??[];
 if(edit.kind!=='replace_eyes'||!edit.target?.task||edit.target.part||edit.eyes?.length!==1||incoming?.kind!=='blink')return;
 const matches=previous.eyes.filter(e=>[e.id,e.name].includes(edit.target.task));
 if(matches.length!==1)return;
 const [old]=matches;
 if(old.kind!=='blink'||!['left','right'].includes(old.side)||!['left','right'].includes(incoming.side)||old.side===incoming.side)return;
 const outgoingPart=old.side+'_eye',incomingPart=incoming.side+'_eye';
 const current=requirements.filter(r=>currentSource(r,text));
 const refs=[old.id,old.name,incoming.name].filter(Boolean);
 const stop=current.find(r=>r.parts?.includes(outgoingPart)&&
  (r.predicate==='blink_count'&&r.value===0||r.predicate==='open'||r.predicate==='stationary'&&!r.axis)&&
  (wholeGroup(r)||sameBlinkWindow(r,refs)));
 const start=current.some(r=>r.predicate==='blink_count'&&r.value===(incoming.cycles??1)&&r.parts?.includes(incomingPart));
 if(!stop||!start||protectedSides(current).includes(old.side)||previous.eyes.some(e=>e.id!==old.id&&e.kind==='blink'&&
    [old.side,'both'].includes(e.side)))return;
 const oldRefs=[old.id,old.name].filter(Boolean);
 for(const oldCount of previous.semantic_contract.requirements.filter(r=>r.predicate==='blink_count'&&r.origin!=='system_design'&&
  r.parts.length===1&&r.parts[0]===outgoingPart&&!r.other_tasks?.length&&
  (wholeGroup(r)||!r.scope&&r.tasks?.length===1&&oldRefs.includes(r.tasks[0])))){
  if(!retired.some(r=>r.id===oldCount.id))retired.push({id:oldCount.id,quote:stop.quote??text,
   reason:'The current request explicitly removes the blink on the selected old side.'});
 }
 const alias=incoming.name;
 if(old.name){
  for(const r of requirements){
   for(const key of ['tasks','other_tasks'])if(alias&&r[key]?.includes(alias))r[key]=r[key].map(ref=>ref===alias?old.name:ref);
   for(const bound of [r.scope?.from,r.scope?.to])if(alias&&bound?.task===alias)bound.task=old.name;
  }
  incoming.name=old.name;
 }
 log.push({rule:BLINK_REASSIGNMENT,old_id:old.id,old_name:old.name??null,old_side:old.side,new_side:incoming.side,
  stop_requirement_id:stop.id,semantic_change:true});
}

function normalizePreservation(requirements,edits,log){
 if(!edits.length||!edits.every(eyeEdit))return;
 const changed=new Set(edits.flatMap(e=>e.eyes||[]).flatMap(eye=>sides(
  eye?.side==='both'?'eyes':eye?.side+'_eye')).map(side=>side+'_eye'));
 if(!changed.size)return;
 for(let i=requirements.length-1;i>=0;i--){
  const r=requirements[i];
  if(!explicit(r)||r.predicate!=='preserve_unselected'||!wholeGroup(r))continue;
  const protectedParts=r.parts===undefined||r.parts?.length===0?
   [...bodyParts,...eyeParts.filter(p=>!changed.has(p))]:r.parts;
  if(!Array.isArray(protectedParts)||!protectedParts.every(p=>[...bodyParts,...eyeParts,'eyes'].includes(p)))continue;
  const eyes=[...new Set(protectedParts.flatMap(p=>sides(p).map(side=>side+'_eye')))];
  if(eyes.some(p=>changed.has(p)))continue;
  const body=protectedParts.filter(p=>bodyParts.includes(p));
  const derived=[];
  if(body.length)derived.push({...r,predicate:'preserve_body',parts:body});
  if(eyes.length){
   const eye={...r,predicate:'preserve_eyes',parts:eyes};
   if(derived.length)delete eye.id;
   derived.push(eye);
  }
  if(!derived.length)continue;
  requirements.splice(i,1,...derived);
  log.push({rule:'r15-preserve-unselected-eye-edit-1',before:structuredClone(r),
   after:structuredClone(derived),semantic_change:false});
 }
}

function narrowStationary(current,previous,retired,edits,text,log,bodyChanges=null){
 const revisions=new Map();
 const requested=new Set(current.filter(r=>currentSource(r,text)).flatMap(lanes));
 const changed=new Set(edits.filter(eyeEdit).flatMap(e=>e.eyes||[]).filter(e=>
  ['left','right','both'].includes(e?.side)&&['blink','gaze','eyelid','smile'].includes(e.kind))
  .flatMap(eventLanes).filter(lane=>requested.has(lane)).map(lane=>lane.split(':')[0]+'_eye'));
 if(!changed.size&&!bodyChanges?.size)return revisions;
 for(const old of previous){
  const reassign=log.find(row=>row.rule===BLINK_REASSIGNMENT&&sameBlinkWindow(old,[row.old_id,row.old_name]));
  if(old.predicate!=='stationary'||old.origin==='system_design'||!wholeGroup(old)&&!reassign||
     retired.some(r=>r.id===old.id))continue;
  const parts=old.parts.flatMap(part=>part==='eyes'?eyeParts:[part]);
  const includes=part=>reassign?part===reassign.new_side+'_eye'&&changed.has(part):changed.has(part)||(!old.axis&&bodyChanges?.has(part));
  const replaced=parts.filter(includes);
  if(!replaced.length)continue;
  const kept=[...new Set(parts.filter(part=>!includes(part)))];
  const bodyChanged=replaced.some(part=>bodyChanges?.has(part));
  log.push({rule:stationaryRevision,requirement_id:old.id,before:old.parts,after:kept,
   changed_parts:[...new Set(replaced)],source:bodyChanged?'current body edit':'current eye edit',semantic_change:true});
  if(kept.length)revisions.set(old.id,kept);
  else retired.push({id:old.id,quote:text,reason:bodyChanged?
   'The current explicitly requested motion replaces earlier stillness on the edited part.':
   'The current explicitly requested eye event replaces earlier stillness on the edited eyes.'});
 }
 return revisions;
}

function matchesInheritedRevision(original,requirement,log){
 const revision=log.find(r=>r.rule===stationaryRevision&&r.requirement_id===original?.id);
 if(!revision||!revision.after.length)return false;
 return V.hash({...original,parts:revision.after,origin:'inherited',parent_version_id:requirement.parent_version_id})===V.hash(requirement);
}

function windowIdentity(r){
 const scope=r.scope&&!(r.scope.kind==='all'&&Object.keys(r.scope).length===1)?r.scope:null;
 return V.hash({scope,tasks:r.tasks||[],other_tasks:r.other_tasks||[]});
}
function sameWindow(a,b,normalization=[]){
 if((Arrival.isGaze(a)||Arrival.isGaze(b))&&Arrival.phase(a)!==Arrival.phase(b))return false;
 if(windowIdentity(a)===windowIdentity(b))return true;
 if(a.predicate===b.predicate&&!a.scope&&!b.scope&&!a.other_tasks?.length&&!b.other_tasks?.length){
  const scoped=a.tasks?.length===1&&!b.tasks?.length?a:b.tasks?.length===1&&!a.tasks?.length?b:null;
  if(scoped&&normalization.some(n=>n.rule==='r15-eye-measurement-selected-slot-1'&&n.whole_channel_equivalent&&
    [a.id,b.id].includes(n.requirement_id)&&[n.parent_eye_id,n.parent_eye_name].includes(scoped.tasks[0])))return true;
 }
 if(a.tasks?.length!==1||b.tasks?.length!==1)return false;
 return normalization.some(n=>n.rule==='r15-bound-edited-eye-event-1'&&
  [n.previous_eye_id,n.name].includes(a.tasks[0])&&[n.previous_eye_id,n.name].includes(b.tasks[0])&&
  windowIdentity({...a,tasks:[n.name]})===windowIdentity({...b,tasks:[n.name]}));
}
const sameChannelWindow=(a,b,normalization)=>lanes(a).length>0&&
 V.hash([...new Set(lanes(a))].sort())===V.hash([...new Set(lanes(b))].sort())&&sameWindow(a,b,normalization);
const sameSlot=(a,b,normalization=[])=>a.predicate===b.predicate&&sameChannelWindow(a,b,normalization);
const replacesOpenWithBlink=(old,current,edited,normalization)=>old.predicate==='open'&&
 current.predicate==='blink_count'&&current.unit==='count'&&Number.isInteger(current.value)&&current.value>0&&
 sameChannelWindow(old,current,normalization)&&lanes(old).every(lane=>edited.includes(lane));
function meaning(r){
 const {id,quote,source_turn_id,parent_version_id,origin,parts,scope,tasks,other_tasks,...value}=r;
 return V.hash({...value,parts:[...new Set(parts.flatMap(sides))].sort(),window:windowIdentity(r)});
}

function inherit(current,previous,retired,edits,normalization=[],{compactEyeDraft=false}={}){
 if(!edits.some(eyeEdit))return;
 const prior=previous.filter(r=>lanes(r).length&&r.origin!=='system_design');
 const restatedOpen=current.filter(r=>explicit(r)&&r.predicate==='open');
 const sameValue=new Set(current.filter(r=>explicit(r)&&lanes(r).length&&
  prior.some(old=>!retired.some(item=>item.id===old.id)&&meaning(old)===meaning(r))));
 for(let i=current.length-1;i>=0;i--)if(sameValue.has(current[i]))current.splice(i,1);
 const replace=edits.some(e=>e.kind==='replace_eyes');
 const appendedBlinks=compactEyeDraft?edits.filter(e=>e.kind==='append_eyes')
  .flatMap(e=>(e.eyes||[]).filter(eye=>eye.kind==='blink')):[];
 if(!replace&&!appendedBlinks.length)return;
 for(const old of prior){
  if(retired.some(r=>r.id===old.id))continue;
  const required=lanes(old);
  const replacement=current.find(r=>explicit(r)&&required.every(lane=>lanes(r).includes(lane))&&
   sameWindow(old,r,normalization)&&meaning(old)!==meaning(r)&&
   (replace||old.predicate==='open'&&r.predicate==='blink_count'&&r.value>0&&r.unit==='count'&&
    !restatedOpen.some(open=>lanes(open).some(lane=>required.includes(lane)))&&
    required.every(lane=>appendedBlinks.some(eye=>eventLanes(eye).includes(lane)))));
  if(replacement)retired.push({id:old.id,quote:replacement.quote,
   ...(replacement.source_turn_id?{source_turn_id:replacement.source_turn_id}:{}),
   reason:'This typed current requirement replaces the prior value on the same eye channel.'});
 }
}

function alreadyOpen(parent,lane,requirement){
 if(requirement.predicate!=='open'||requirement.tasks?.length||
    (requirement.scope&&requirement.scope.kind!=='all'))return false;
 const core=require('./runtime-v04/core.cjs'),M=core.M;
 const model=M.prepareMotion(parent.eyeMotion,core.config,{mode:'raw'}).models
  .find(channel=>channel.id==='logic.'+lane.split(':')[0]+'.open');
 return !!model&&M.analyzeModel(model).min>=.95;
}

function executionIdentity(eye){
 const {kind,direction,cycles,move_s,hold_s,hold_until,timing,tempo,retiming,level}=eye;
 let at=eye.at;
 if(!at||at.task==='group'&&at.event==='start')at={at_s:at?.offset_s||0};
 else if(at.at_s!==undefined)at={at_s:at.at_s+(at.offset_s||0)};
 return V.hash({kind,direction,cycles,move_s,hold_s,hold_until,timing,tempo,retiming,at,...(level!==undefined?{level}:{})});
}

function timingHold(edit,selected,fresh,requirements){
 if(edit.kind!=='replace_eyes'||selected.length!==1||fresh.length!==1)return null;
 const [old]=selected,[event]=fresh;
 if(!['gaze','hold','eyelid','smile'].includes(old.kind)||old.side!==event.side||
    old.hold_s===event.hold_s||executionIdentity({...old,hold_s:event.hold_s})!==executionIdentity(event))return null;
 const participants=eventLanes(old).map(lane=>lane.split(':')[0]);
 return requirements.find(r=>explicit(r)&&r.predicate==='hold'&&r.tasks?.length===1&&
  [old.id,old.name].includes(r.tasks[0])&&participants.every(side=>r.parts.some(p=>sides(p).includes(side))))||null;
}

function keepEventReference(p,added,selected,removed){
 if(added.length!==1)return;
 const current=added[0], old=selected.filter(e=>removed.includes(e.id)&&e.name&&
  V.hash(eventLanes(current))===V.hash(eventLanes(e)));
 if(current.name||old.length!==1)return;
 const [from]=old;
 const inherited=p.semantic_contract.requirements.filter(r=>r.origin==='inherited'&&r.tasks?.includes(from.name));
 if(!inherited.length||!from.at?.task||!current.at?.task||from.at.event!==current.at.event||
  (from.at.offset_s??0)!==(current.at.offset_s??0))return;
 const targets=p.tasks.filter(t=>[t.id,t.name].includes(from.at.task)&&[t.id,t.name].includes(current.at.task));
 if(targets.length!==1)return;
 current.name=from.name;
 p.normalization.push({rule:'r15-preserve-eye-event-reference-1',name:from.name,prior_eye_id:from.id,
  anchor_task:targets[0].id,requirement_ids:inherited.map(r=>r.id),semantic_change:false});
}

function apply(p,edit,selected,fresh,parent,source,{relativeTransactions=false,timedEyeEdits=false,unifiedCadence=false,eyeHoldEdits=false}={}){
 const protectedEyeSides=protectedSides(p.semantic_contract.requirements);
 const changed=new Set(p.semantic_contract.requirements.filter(explicit)
  .flatMap(r=>lanes(r).filter(lane=>!alreadyOpen(parent,lane,r))));
 const hold=eyeHoldEdits&&timingHold(edit,selected,fresh,p.semantic_contract.requirements);
 if(hold)for(const lane of eventLanes(selected[0]))changed.add(lane);
 const reassign=edit.kind==='replace_eyes'&&selected.length===1&&fresh.length===1&&p.normalization.find(r=>
  r.rule===BLINK_REASSIGNMENT&&r.old_id===selected[0].id&&r.new_side===fresh[0].side);
 if(reassign)changed.add(reassign.old_side+':lid');
 const kind=edit.target?.part;
 const targeted=kind&&kind!=='eyes'?sides(kind):['left','right'];
 const authorized=[...changed].filter(lane=>{
  const side=lane.split(':')[0];
  return targeted.includes(side)&&!protectedEyeSides.includes(side);
 });
 const included=new Set(selected.map(e=>e.id));
 const removed=[],carried=[],added=[];
 for(const eye of p.eyes){
  const keep=eventLanes(eye).filter(lane=>!included.has(eye.id)||!authorized.includes(lane));
  if(keep.length===eventLanes(eye).length){carried.push(eye);continue;}
  removed.push(eye.id);
  if(keep.length)carried.push({...eye,side:keep[0].split(':')[0]});
 }
 for(const event of fresh){
  const slots=eventLanes(event),allowed=slots.filter(lane=>authorized.includes(lane));
  for(const lane of slots.filter(lane=>!authorized.includes(lane))){
   // A model may repeat the retained event. Its identity must agree with the
   // real parent; a change to the unselected curve needs new user authority.
   const matching=parent.r12Plan.eyes.filter(old=>eventLanes(old).includes(lane)&&
    executionIdentity(old)===executionIdentity(event));
   if(matching.length!==1)P.fail('PROTECTION','眼部方案改到了本轮未授权的通道',{
    channel:lane,attempted_event:event,allowed_channels:authorized,
    allowed_fix:'Keep this inherited event unchanged. Specify only the requested eyelid or gaze change.'});
  }
  if(allowed.length)added.push(allowed.length===slots.length?event:{...event,side:allowed[0].split(':')[0]});
 }
 if(timedEyeEdits&&edit.kind==='replace_eyes'&&added.length===1){
  const fresh=added[0],bindings=p.normalization.filter(n=>n.rule==='r15-bound-edited-eye-event-1'&&
   n.name===fresh.name&&removed.includes(n.previous_eye_id));
  if(bindings.length===1)fresh.id=bindings[0].previous_eye_id;
 }
 if(reassign&&added.length===1&&removed.includes(reassign.old_id))added[0].id=reassign.old_id;
 if(relativeTransactions&&edit.kind==='replace_eyes')keepEventReference(p,added,selected,removed);
 if(unifiedCadence&&edit.kind==='replace_eyes'&&added.length===1&&selected.length===1&&removed.includes(selected[0].id)){
  const transfer=!!reassign&&p.normalization.some(n=>n.rule==='bailian-selected-side-transfer-1'&&
   n.preserve_blink_cadence&&[selected[0].id,selected[0].name].includes(n.target));
  require('./r15-blink-cadence.cjs').bind(p,parent,selected[0],added[0],{transfer});
 }
 p.eyes=[...carried,...added];
 const edited=[...new Set([...(p.eye_edit_channels||[]),...authorized])].sort();
 p.eye_edit_channels=edited;
 p.changes.push({kind:edit.kind,selected_eye_ids:[...new Set(removed)],eye_channels:authorized,source});
 p.normalization.push({rule:'r15-eye-channel-bounded-edit-1',authorized_channels:authorized,
  selected_parent_event_ids:selected.map(e=>e.id),preserved_parent_event_ids:carried.filter(e=>e.id).map(e=>e.id),
  requirement_ids:p.semantic_contract.requirements.filter(explicit).filter(r=>
   lanes(r).some(lane=>authorized.includes(lane))||r===hold&&authorized.length).map(r=>r.id)});
}
function checkProtectedOpenness(requirements,parent){
 const protectedSet=new Set(protectedSides(requirements));
 const open=requirements.filter(r=>explicit(r)&&r.predicate==='open'&&!r.tasks?.length&&
  (!r.scope||r.scope.kind==='all')&&r.parts.some(part=>sides(part).some(side=>protectedSet.has(side))));
 if(!open.length)return;
 const actual=require('./r15-parent-transaction.cjs').eyelids(parent);
 for(const r of open){
  const conflicts=actual.filter(x=>x.blinks>0&&protectedSet.has(x.side)&&r.parts.some(part=>sides(part).includes(x.side)));
  if(conflicts.length)P.fail('PROTECTION','全程睁眼与实际父版的保留要求冲突',{
   requirement_id:r.id,requirement_ids:[r.id],actual_parent:{version_id:parent.record.plan_version.version_id,eyelids:conflicts},
   allowed_fix:'Preserve the actual original eyelid curve on this side. Keeping it unchanged does not mean adding a new no-blink constraint. If the user explicitly requested a change to this eye, reconcile the genuine conflicting scopes without silently removing a real constraint.'
  });
 }
}

module.exports={inherit,apply,reassignBlink,preservedSides,protectedSides,sameSlot,replacesOpenWithBlink,checkProtectedOpenness,executionIdentity,
 normalizePreservation,narrowStationary,matchesInheritedRevision};
