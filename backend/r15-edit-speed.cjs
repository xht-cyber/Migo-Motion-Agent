'use strict';

const G=require('./runtime-v04/generated.cjs'),Core=require('./runtime-v04/core.cjs');
const {M}=Core;
const ReferenceNod=require('./runtime-v04/dasheng-nod-curve.cjs');
const RULE='r15-parent-edit-speed-1';
const END_RULE='r15-parent-return-speed-1';
const EYE_RULE='r15-parent-eye-speed-1';
const EYE_RETURN_RULE='r15-parent-eye-return-speed-1';
const EPS=1e-8,TOL=1e-5;
const ranges=Core.G.resolve(Core.config,{bodyOnly:true}).ranges;
const spans=Object.fromEntries(G.IDS.map((id,i)=>[id,ranges[i][1]-ranges[i][0]]));
const supported=new Set(['move','tilt','sequence','oscillate','wave','nod','region']);
const timed=new Set(['moving_duration','ends_at','continues_after','tempo_slower','tempo_faster']);
const timingFields=new Set(['user_explicit','contract_bound_design_time','transaction_seconds']);
const countPredicates=new Set(['cycles','cycles_delta']);
const amplitudePredicates=new Set(['amplitude_larger','amplitude_smaller']);
const scoped=(r,t)=>r.parts.includes(t.part)&&(!r.tasks?.length||r.tasks.some(id=>[t.id,t.name,t.group_name].includes(id)));
const sample=(curves,ids,t,side)=>Object.fromEntries(ids.map(id=>[id,M.evaluate(curves.find(m=>m.id===id),t,side)[0]]));
const distance=(ids,a,b)=>Math.hypot(...ids.map(id=>(b[id]-a[id])/spans[id]));
const measured=(curves,ids,lo,hi)=>distance(ids,sample(curves,ids,lo,1),sample(curves,ids,hi,-1));

function unlocked(plan,parent){
 return parent&&plan.operation==='modify'&&require('./r15-draft-interface.cjs').usesEditSpeed(plan.draft_interface_policy)&&
  plan.ledger.total_s===null&&!plan.semantic_contract.edit_scope.preserve_duration&&
  !plan.semantic_contract.requirements.some(r=>r.origin!=='system_design'&&['total_duration','preserve_duration'].includes(r.predicate));
}

function forParent(plan,parent){
 if(!unlocked(plan,parent))return null;
 const holdOnly=require('./r15-draft-interface.cjs').usesHoldReturn(plan.draft_interface_policy)&&
  plan.changes.length>0&&plan.changes.every(c=>c.task&&c.field==='hold_s');
 const edits=new Map();
 for(const task of plan.tasks){
  const changes=plan.changes.filter(c=>c.task===task.id);
  if(!supported.has(task.tool)||!changes.length||changes.some(c=>c.field==='tempo'&&c.before!==c.after)||
     timingFields.has(task.fields?.duration_s?.kind)||task.hold_window)continue;
  const original=parent.r12Plan.tasks.find(t=>t.id===task.id&&t.part===task.part);
  const row=parent.r12Body.tasks.find(t=>t.id===task.id&&t.part===task.part);
  if(!original||!row?.points?.length)continue;
  const requirements=plan.semantic_contract.requirements.filter(r=>r.origin!=='system_design'&&scoped(r,task));
  if(requirements.some(r=>timed.has(r.predicate))||(task.tempo??1)!==(original.tempo??1)||plan.tempo!==parent.r12Plan.tempo)continue;
  const direct=(field)=>changes.some(c=>c.field===field&&c.before!==c.after);
  const replacement=changes.some(c=>c.field==='replaced');
  const amplitude=direct('amplitude')||replacement&&requirements.some(r=>r.origin==='user_explicit'&&amplitudePredicates.has(r.predicate));
  const count=direct('cycles')||replacement&&task.cycles!==original.cycles&&
   requirements.some(r=>r.origin==='user_explicit'&&countPredicates.has(r.predicate));
  const nodPhase=plan.nod_phase_edit_policy===ReferenceNod.EDIT_POLICY&&count&&!amplitude&&
   ReferenceNod.isReference(task.nod_curve_policy)&&ReferenceNod.isReference(original.nod_curve_policy);
  if(amplitude||count)edits.set(task.id,{row,amplitude,count,nodPhase});
 }
 if(!edits.size&&!holdOnly)return null;
 return {edits,holdOnly,curves:M.prepareMotion(parent.motion,Core.config,{mode:'raw'}).models,
  parent_version_id:parent.record.plan_version.version_id};
}

function retime(context,task,points,incoming,start,markers){
 const info=context?.edits.get(task.id);
 if(!info||!info.amplitude&&task.fields?.duration_s?.kind===require('./r15-cycle-cadence.cjs').KIND)return null;
 const ids=G.parts[task.part],row=info.row;
 let priorTime=row.start_s;
 const prior=row.points.map(point=>{
  const end=priorTime+point.move_s;
  const length=measured(context.curves,ids,priorTime,end);
  priorTime=end+point.hold_s;
  return {length,seconds:point.move_s};
 });
 const moving=prior.filter(p=>p.length>EPS);
 if(!moving.length)return null;
 const average=moving.reduce((sum,p)=>sum+p.length,0)/moving.reduce((sum,p)=>sum+p.seconds,0);
 const priorPhases=info.nodPhase?new Map(prior.map((leg,index)=>[ReferenceNod.phase(index,prior.length),leg])):null;
 const previousOffsets=[start],retimedOffsets=[start],legs=[];
 let pose=incoming;
 for(const [i,point] of points.entries()){
  const next={...pose,...point.target},length=distance(ids,pose,next);
  const priorLeg=priorPhases?priorPhases.get(ReferenceNod.phase(i,points.length)):
   prior.length===points.length&&row.tool===task.tool?prior[i]:null;
  const speed=priorLeg?.length>EPS?priorLeg.length/priorLeg.seconds:priorPhases?length/point.move_s:average;
  const from=retimedOffsets.at(-1),oldDuration=point.move_s;
  previousOffsets.push(previousOffsets.at(-1)+oldDuration+point.hold_s);
  if(length>EPS){
   point.move_s=Math.max(.05,length/speed);
   legs.push({from_s:from,to_s:from+point.move_s,parent_speed:speed,
    expected_speed:length/point.move_s,minimum_segment_applied:length/speed<.05});
  }
  retimedOffsets.push(from+point.move_s+point.hold_s);
  pose=next;
 }
 if(!legs.length)return null;
 const translate=time=>{
  if(time===undefined||time<=start)return time;
  const i=previousOffsets.findIndex((t,i)=>i>0&&time<=t+EPS);
  if(i<1)return retimedOffsets.at(-1);
  const hold=points[i-1].hold_s,previousMoveEnd=previousOffsets[i]-hold,newMoveEnd=retimedOffsets[i]-hold;
  if(time>=previousMoveEnd-EPS)return newMoveEnd+time-previousMoveEnd;
  return retimedOffsets[i-1]+(time-previousOffsets[i-1])*(newMoveEnd-retimedOffsets[i-1])/(previousMoveEnd-previousOffsets[i-1]);
 };
 return {times:Object.fromEntries(Object.entries(markers).map(([key,time])=>[key,translate(time)])),
  receipt:{rule:RULE,task:task.id,part:task.part,parent_version_id:context.parent_version_id,
   amplitude_changed:info.amplitude,count_changed:info.count,...(info.nodPhase?{phase_policy:ReferenceNod.EDIT_POLICY}:{}),legs}};
}

function closing(context,parent,plan,rows,start){
 if(!context||plan.end!=='standby'||plan.end_scope?.length||plan.final_return_design?.duration_kind!==
    require('./r15-default-ending.cjs').POLICY)return null;
 const original=parent.bodyPlan.final_return;
 if(!original?.actual_duration_s)return null;
 const parts=Object.keys(G.parts).map(part=>({part,last:rows.filter(r=>r.part===part).at(-1)}))
  .filter(({part,last})=>last&&distance(G.parts[part],last.outgoing,G.standby)>EPS);
 if(!parts.length||!context.holdOnly&&!parts.every(({last})=>context.edits.has(last.id)))return null;
 const ids=parts.flatMap(({part})=>G.parts[part]);
 const oldEnd=original.actual_duration_s+parent.bodyPlan.stages.at(-1).end_s;
 const oldDistance=measured(context.curves,ids,oldEnd-original.actual_duration_s,oldEnd);
 if(oldDistance<=EPS)return null;
 if(context.holdOnly){
  const prior=sample(context.curves,G.IDS,oldEnd-original.actual_duration_s,1);
  const current=Object.assign({},G.standby,...parts.map(({last})=>last.outgoing));
  if(distance(G.IDS,prior,current)>EPS)return null;
 }
 const newDistance=Math.hypot(...parts.map(({part,last})=>distance(G.parts[part],last.outgoing,G.standby)));
 const targetSpeed=oldDistance/original.actual_duration_s;
 const seconds=context.holdOnly?original.actual_duration_s:Math.max(.1,newDistance/targetSpeed);
 if(seconds>3)return null;
 return {seconds,receipt:{rule:END_RULE,parts:parts.map(({part})=>part),
  parent_version_id:context.parent_version_id,legs:[{from_s:start,to_s:start+seconds,parent_speed:targetSpeed,
   expected_speed:newDistance/seconds,minimum_segment_applied:seconds===.1&&newDistance/targetSpeed<.1}]}};
}

function retimeEyes(plan,parent,actions,adjustments){
 if(!unlocked(plan,parent))return;
 const X=require('./eye-expression.cjs');
 const replacements=plan.changes.filter(change=>change.kind==='replace_eyes');
 if(replacements.length!==1||replacements[0].selected_eye_ids.length!==1)return;
 const prior=parent.eyePlan.actions.find(a=>a.id===replacements[0].selected_eye_ids[0]);
 if(!prior||!X.isExpression(prior.kind)||prior.move_s<=EPS)return;
 const matches=actions.filter(a=>a.source?.kind!=='inherited'&&a.kind===prior.kind&&a.eyes===prior.eyes);
 if(matches.length!==1)return;
 const next=matches[0],raw=plan.eyes.find(e=>e.id===next.id);
 if(!raw||raw.hold_until||next.level===prior.level)return;
 const sides=next.eyes==='both'?['left','right']:[next.eyes];
 if(plan.semantic_contract.requirements.some(r=>r.origin!=='system_design'&&timed.has(r.predicate)&&
   r.parts.some(p=>p==='eyes'||sides.some(side=>p===side+'_eye'))&&
   (!r.tasks?.length||r.tasks.some(id=>[prior.id,raw.id,raw.name].includes(id)))))return;
 const start=next.binding.time_s+next.offset_s,oldStart=prior.binding.time_s+prior.offset_s;
 if(Math.abs(start-oldStart)>TOL)return;
 const channels=sides.map(side=>'logic.'+side+'.'+X.axis(next.kind));
 const curves=M.prepareMotion(parent.eyeMotion,Core.config,{mode:'raw'}).models;
 const from=sample(curves,channels,oldStart,1),to=sample(curves,channels,oldStart+prior.move_s,-1);
 const oldDistance=Math.hypot(...channels.map(id=>to[id]-from[id]));
 const newDistance=Math.hypot(...channels.map(id=>next.level-from[id]));
 if(oldDistance<=EPS||newDistance<=EPS)return;
 const speed=oldDistance/prior.move_s;
 next.move_s=newDistance/speed;
 adjustments.push({rule:EYE_RULE,action:next.id,channels,from_s:start,to_s:start+next.move_s,
  parent_version_id:parent.record.plan_version.version_id,expected_speed:speed});
 if(!require('./r15-draft-interface.cjs').usesEyeReturnSpeed(plan.draft_interface_policy)||
    prior.end.mode!=='return_default'||prior.end.transition_s<=EPS)return;

 return ()=>{
  // The scheduler may hand off a lane directly to the next expression.
  // Reuse only the old return that still exists on the same channels.
  if(next.end.mode!=='return_default')return;
  const returning=end=>channels.filter(id=>!end.sides||end.sides.includes(id.split('.')[1]));
  const oldChannels=returning(prior.end),ids=returning(next.end);
  if(!ids.length||ids.length!==oldChannels.length||ids.some((id,i)=>id!==oldChannels[i]))return;
  const oldFrom=oldStart+prior.move_s+prior.hold_s;
  const oldTo=oldFrom+prior.end.transition_s;
  const a=sample(curves,ids,oldFrom,1),z=sample(curves,ids,oldTo,-1);
  const oldTravel=Math.hypot(...ids.map(id=>z[id]-a[id]));
  const newTravel=Math.hypot(...ids.map(id=>z[id]-next.level));
  if(oldTravel<=EPS||newTravel<=EPS)return;
  const returnSpeed=oldTravel/prior.end.transition_s;
  const from=start+next.move_s+next.hold_s;
  next.end.transition_s=newTravel/returnSpeed;
  adjustments.push({rule:EYE_RETURN_RULE,action:next.id,channels:ids,from_s:from,to_s:from+next.end.transition_s,
   parent_version_id:parent.record.plan_version.version_id,expected_speed:returnSpeed});
 };
}

function check(result,curves,eyes){
 const body=result.body.adjustments.filter(a=>[RULE,END_RULE].includes(a.rule)).map(a=>{
  const ids=(a.parts||[a.part]).flatMap(part=>G.parts[part]);
  const legs=a.legs.map(leg=>{
   const seconds=leg.to_s-leg.from_s;
   const actual=measured(curves,ids,leg.from_s,leg.to_s)/seconds;
   return {...leg,observed_speed:actual,pass:Number.isFinite(actual)&&Math.abs(actual-leg.expected_speed)<=TOL};
  });
  return {requirement_id:'edit_speed.'+(a.task||'return'),predicate:'preserve_parent_motion_speed',
   status:legs.every(leg=>leg.pass)?'satisfied':'violated',
   actual:{task:a.task??null,parts:a.parts||[a.part],unit:'normalized_joint_travel_per_second',
    parent_version_id:a.parent_version_id,legs}};
 });
 const transfer=result.body.adjustments.find(a=>a.rule===require('./r15-bailian-local-edits.cjs').ARM_TIMING_RULE);
 if(transfer){
  const row=result.body.tasks.find(t=>t.id===transfer.id&&t.part===transfer.part);
  const actual=row&&{start_s:row.start_s,approach_s:row.arrival_s-row.start_s,hold_s:row.hold_end_s-row.arrival_s,
   return_s:result.body.built.plan.final_return?.actual_duration_s};
  const fields=['start_s','approach_s','hold_s',...(transfer.return_s===null?[]:['return_s'])];
  body.push({requirement_id:'edit_speed.transferred_side',predicate:'preserve_transferred_arm_timing',
   status:actual&&fields.every(key=>Math.abs(actual[key]-transfer[key])<=TOL)?'satisfied':'violated',
   actual:{expected:transfer,measured:actual??null,tolerance_s:TOL}});
 }
 const eye=(result.eye.plan.design_adjustments||[]).filter(a=>[EYE_RULE,EYE_RETURN_RULE].includes(a.rule)).map(a=>{
  const from=sample(eyes,a.channels,a.from_s,1),to=sample(eyes,a.channels,a.to_s,-1);
  const actual=Math.hypot(...a.channels.map(id=>to[id]-from[id]))/(a.to_s-a.from_s);
  const returning=a.rule===EYE_RETURN_RULE;
  return {requirement_id:'edit_speed.'+a.action+(returning?'.return':''),predicate:returning?'preserve_parent_eye_return_speed':'preserve_parent_eye_speed',
   status:Number.isFinite(actual)&&Math.abs(actual-a.expected_speed)<=TOL?'satisfied':'violated',
   actual:{...a,observed_speed:actual,unit:'logical_eye_level_per_second'}};
 });
 return [...body,...eye];
}

module.exports={RULE,END_RULE,forParent,retime,retimeEyes,closing,check};
