'use strict';

const {hash}=require('./plan-version.cjs');
const bodyParts=new Set(['left_arm','right_arm','head']);
const eyeParts=new Set(['eyes','left_eye','right_eye']);
const amplitude=new Set(['amplitude_larger','amplitude_smaller']);
const preservation=new Set(['preserve_body','preserve_eyes','preserve_eye_relations','preserve_unselected','preserve_duration','total_duration']);
const eyeEdits=new Set(['append_eyes','replace_eyes']);
const close=(a,b)=>Math.abs(a-b)<1e-7;
const same=(a,b)=>hash(a??null)===hash(b??null);
const names=row=>[row.id,row.name,row.group_name].filter(Boolean);
const participating=side=>side==='both'?['left_eye','right_eye']:[side+'_eye'];
const partMatches=(row,side)=>Array.isArray(row?.parts)&&row.parts.some(part=>part==='eyes'||participating(side).includes(part));
const requirementFor=(row,eye)=>partMatches(row,eye.side)&&
 (row.tasks===undefined||Array.isArray(row.tasks)&&(!row.tasks.length||row.tasks.some(ref=>names(eye).includes(ref))));
const directionOf=row=>row.predicate==='eye_direction'?row.direction:
 row.predicate==='arrival_target'&&row.endpoint?.kind==='direction'?row.endpoint.direction:undefined;

function gazePair(events,requirements){
 if(events.length!==2||events.some(e=>e?.kind!=='gaze'||!['left','right','both'].includes(e.side))||events[0].side!==events[1].side)return null;
 const look=events.find(e=>e.direction&&e.direction!=='center'),returned=events.find(e=>e.direction==='center');
 if(!look||!returned||!Number.isFinite(look.hold_s)||look.hold_s<=0||look.hold_until)return null;
 if(!requirements.some(r=>requirementFor(r,look)&&directionOf(r)===look.direction)||
    !requirements.some(r=>requirementFor(r,returned)&&(directionOf(r)==='center'||r.predicate==='final_state'&&r.state==='standby')))return null;
 return {look,returned};
}

function localGazePair(raw){
 const edits=raw?.plan?.edits,requirements=raw?.intent?.requirements;
 if(raw?.action!=='draft'||raw.plan?.operation!=='modify'||![undefined,'continue'].includes(raw.task_relation)||
    !Array.isArray(edits)||!edits.length||!edits.every(e=>eyeEdits.has(e?.kind)&&Array.isArray(e.eyes))||
    !Array.isArray(requirements)||!requirements.every(r=>r?.origin==='user_explicit'&&
     (preservation.has(r.predicate)||['eye_direction','arrival_target','hold','starts_at','starts_at_event','before','final_state','open'].includes(r.predicate))))return false;
 return !!gazePair(edits.flatMap(e=>e.eyes),requirements);
}

function smallerOrLarger(edit,old,requirements,parent,models){
 if(!edit.task||edit.task.part!==old.part||edit.task.tool!==old.tool||!bodyParts.has(old.part))return null;
 const applies=r=>Array.isArray(r.parts)&&r.parts.includes(old.part)&&
  (r.tasks===undefined||Array.isArray(r.tasks)&&(!r.tasks.length||r.tasks.some(ref=>names(old).includes(ref))));
 const explicit=(requirements??[]).filter(r=>r?.origin==='user_explicit'&&applies(r));
 const wanted=explicit.filter(r=>amplitude.has(r.predicate));
 if(requirements&&(wanted.length!==1||explicit.some(r=>!amplitude.has(r.predicate)&&!preservation.has(r.predicate))))return null;
 const oscillate=old.tool==='oscillate'&&old.round_trip===true;
 const field=oscillate?'excursion':'pose';
 if(old.tool!=='move'&&!oscillate)return null;
 const target=edit.task[field],before=old[field],keys=Object.keys(target||{});
 if(!keys.length||keys.length!==Object.keys(before||{}).length||keys.some(k=>!Object.hasOwn(before,k)))return null;
 const compared=Object.keys(edit.task).filter(k=>![field,'quote','source_turn_id','amplitude'].includes(k));
 if(compared.some(k=>!same(edit.task[k],old[k])))return null;
 const {pose,axes}=require('./r12-compile.cjs'),{M,standby}=require('./runtime-v04/core.cjs');
 if(keys.some(k=>!axes[old.part][k]||!Number.isFinite(target[k])||!Number.isFinite(before[k])||
    Math.abs(target[k])>1||k==='lift'&&target[k]<0)||
    edit.task.amplitude!==undefined&&!Number.isFinite(edit.task.amplitude))return null;
 const row=parent.r12Body.tasks.find(r=>r.id===old.id);
 if(!row)return null;
 const a=oscillate?before:pose(old.part,before),b=oscillate?target:pose(old.part,target);
 const global=parent.r12Plan.amplitude;
 const pairs=Object.keys(a).map(id=>{
  if(oscillate)return [a[id],b[id]];
  const incoming=M.evaluate(models.find(m=>m.id===id),row.start_s,1)[0];
  return [a[id],b[id]].map(q=>standby[id]+global*(q-standby[id])-incoming);
 });
 const changed=pairs.filter(([x])=>!close(x,0));
 if(!changed.length||pairs.some(([x,y])=>close(x,0)&&!close(y,0)))return null;
 const scale=changed[0][1]/changed[0][0];
 if(!changed.every(([x,y])=>close(y,scale*x))||!Number.isFinite(scale)||scale<=0)return null;
 const value=Number((scale*(edit.task.amplitude??1)).toFixed(12)),prior=old.amplitude??1;
 const limits=require('./r15-operations.cjs').definitions.amplitude;
 if(value<limits.min||value>limits.max||value===prior||
    (wanted[0]&&(wanted[0].predicate==='amplitude_smaller'?value>=prior:value<=prior)))return null;
 return {kind:'amplitude',target:{task:old.id},value,
  ...Object.fromEntries(['quote','source_turn_id'].filter(k=>edit[k]!==undefined).map(k=>[k,edit[k]]))};
}

function normalize(raw,parent,log){
 if(raw?.action!=='draft'||!Array.isArray(raw.intent?.requirements))return raw;
 const proposal=structuredClone(raw),reqs=proposal.intent.requirements;
 for(const r of reqs){
  if(r?.predicate==='before'&&['start','motion_start'].includes(r.second_event)){
   log.push({rule:'r15-before-default-motion-start-1',before:r.second_event,after:'default',semantic_change:false});
   delete r.second_event;
  }
 }
 if(!parent||proposal.plan?.operation!=='modify'||!Array.isArray(proposal.plan.edits))return proposal;
 proposal.intent.requirements=reqs.flatMap(r=>{
  if(r?.origin!=='user_explicit'||r.predicate!=='preserve_unselected'||!Array.isArray(r.parts)||
     !r.parts.some(p=>eyeParts.has(p))||r.parts.some(p=>!eyeParts.has(p)&&!bodyParts.has(p))||r.tasks?.length||r.other_tasks?.length)return [r];
  const body=r.parts.filter(p=>bodyParts.has(p)),eye=r.parts.filter(p=>eyeParts.has(p));
  const retainedEyes={...r,predicate:'preserve_eyes',parts:eye};
  if(body.length)delete retainedEyes.id;
  const rows=body.length?[{...r,parts:body},retainedEyes]:[retainedEyes];
  log.push({rule:'r15-preservation-by-domain-1',before:r,after:rows,semantic_change:false});
  return rows;
 });
 let models;
 proposal.plan.edits=proposal.plan.edits.flatMap(edit=>{
  if(edit?.kind==='replace_eyes'&&Array.isArray(edit.eyes)&&edit.eyes.length===2){
   const pair=gazePair(edit.eyes,reqs);
   if(pair){
    const first={...edit,eyes:[pair.look]},last={kind:'append_eyes',eyes:[pair.returned]};
    log.push({rule:'r15-eye-gaze-handoff-edit-1',before:edit,after:[first,last],semantic_change:false});
    return [first,last];
   }
  }
  if(edit?.kind!=='replace_task'||typeof edit.target?.task!=='string'||
     Object.keys(edit.target).length!==1||Object.keys(edit).some(k=>!['kind','target','task','quote','source_turn_id'].includes(k)))return [edit];
  const old=parent.r12Plan.tasks.find(t=>names(t).includes(edit.target.task));
  if(!old||!reqs.some(r=>r?.origin==='user_explicit'&&amplitude.has(r.predicate)))return [edit];
  models??=require('./r15-facts.cjs').models(parent.motion);
  const replacement=smallerOrLarger(edit,old,reqs,parent,models);
  if(!replacement)return [edit];
  log.push({rule:'r15-pose-to-amplitude-1',before:edit,after:replacement,semantic_change:false});
  return [replacement];
 });
 return proposal;
}

function bindGazeReturn(plan){
 const reqs=plan.semantic_contract.requirements;
 for(const side of ['left','right','both']){
  const events=plan.eyes.filter(eye=>eye.side===side&&eye.kind==='gaze'&&eye.source?.kind!=='inherited');
  const pair=gazePair(events,reqs);
  if(!pair)continue;
  const {look,returned}=pair;
  const at=returned.at;
  if(at?.task&&(!names(look).includes(at.task)||at.event!=='hold_end'||at.offset_s))continue;
  if(reqs.some(r=>['starts_at','starts_at_event','ends_at'].includes(r.predicate)&&requirementFor(r,returned)))continue;
  const anchor={task:look.id,event:'hold_end'};
  returned.at=anchor;
  plan.normalization.push({rule:'r15-return-after-gaze-hold-1',look:look.id,returned:returned.id,before:at??null,after:anchor,semantic_change:false});
 }
}

function orderEyes(plan){
 const eyes=plan.eyes;
 const followers=new Map(eyes.flatMap(e=>{
  const prior=gazePredecessor(plan,e.at);
  if(!prior)return [];
  if(e.kind!=='gaze'||e.direction!=='center'||e.side!==prior.side||e.at.offset_s)
   require('./r15-contract.cjs').fail('REFERENCE','眼部回正须引用同侧真实视线事件的停留结束',{event:e.id,at:e.at});
  return [[e.id,prior.id]];
 }));
 if(!followers.size)return eyes;
 const ordered=eyes.filter(e=>!followers.has(e.id));
 for(const e of eyes.filter(x=>followers.has(x.id))){
  const position=ordered.findIndex(x=>x.id===followers.get(e.id));
  if(position<0)require('./r15-contract.cjs').fail('REFERENCE','回正事件没有唯一的原视线父事件',{event:e.id});
  ordered.splice(position+1,0,e);
 }
 return ordered;
}

function gazePredecessor(plan,ref){
 if(!ref?.task||ref.event!=='hold_end'||ref.at_s!==undefined||
    !require('./r15-draft-interface.cjs').usesDirectEdits(plan.draft_interface_policy))return null;
 const found=plan.eyes.filter(e=>names(e).includes(ref.task));
 if(!found.length)return null;
 if(found.length!==1||plan.tasks.some(t=>names(t).includes(ref.task))||found[0].kind!=='gaze'||
    !found[0].direction||found[0].direction==='center'||!Number.isFinite(found[0].hold_s)||found[0].hold_s<=0||found[0].hold_until)
  require('./r15-contract.cjs').fail('REFERENCE','不能唯一确定回正前的视线停留',{at:ref});
 return found[0];
}

function verifyGazeReturns(plan,result){
 return plan.eyes.flatMap(e=>{
  const prior=gazePredecessor(plan,e.at);
  if(!prior)return [];
  const schedule=result.eye.built.schedule;
  const hold=schedule.find(row=>row.action_id===prior.id)?.segments.find(s=>s.kind==='gaze_hold');
  const ret=schedule.find(row=>row.action_id===e.id);
  const expected=hold?.end_s??null,observed=ret?.start_s??null;
  return [{requirement_id:'eye_return.'+e.id,predicate:'return_after_gaze_hold',
   status:expected!==null&&observed!==null&&Math.abs(expected-observed)<=1e-5?'satisfied':'violated',
   actual:{look:prior.id,return:e.id,hold_end_s:expected,return_start_s:observed}}];
 });
}

module.exports={normalize,localGazePair,bindGazeReturn,orderEyes,gazePredecessor,verifyGazeReturns,smallerOrLarger};
