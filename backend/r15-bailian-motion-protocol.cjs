'use strict';

const {PHYSICAL,BODY,EYE}=require('./r15-measurement.cjs');
const Events=require('./r15-events.cjs');
const {legalAxes}=require('./r15-action-shapes.cjs');
const list=value=>Array.isArray(value)?value:[];
const only=(value,fields)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>fields.includes(key));
const fail=(code,message,details)=>require('./r15-contract.cjs').fail(code,message,details);
const sourceKeys=['id','quote','source_turn_id','origin','label'];
const base=r=>Object.fromEntries(Object.entries(r).filter(([key])=>sourceKeys.includes(key)));
const marksEye=type=>['gaze','blink','smile','eyelid','open','close','hold'].includes(type);

function partsAliases(plan,log){
 for(const row of [...list(plan.tasks),...list(plan.eyes)]){
  if(row?.part!=='both_eyes'||!marksEye(row.kind??row.tool))continue;
  row.part='eyes';
  log.push({rule:'bailian-both-eye-part-alias-1',task:row.name,part:'eyes',semantic_change:false});
 }
}

function typedRequirements(requirements,nodes,log,{parts,subjects,directionCheck}){
 const named=name=>nodes.filter(t=>t.name===name);
 const rows=[];
 for(const r of requirements){
  const identity=base(r),before=structuredClone(r);
  if(directionCheck&&r.predicate==='arrive_target')r.predicate='arrival_target';
  if(directionCheck&&r.predicate==='open_after_blink'&&r.endpoint?.kind==='event'&&r.endpoint.event==='motion_end'&&
     only(r.endpoint,['kind','event'])&&only(r,[...sourceKeys,'predicate','parts','tasks','endpoint'])&&r.tasks?.length===1){
   const previous=rows.find(b=>b.predicate==='blink_count'&&b.tasks?.length===1&&b.tasks[0]===r.tasks[0]&&
    b.value>0&&parts(r.parts).length&&parts(r.parts).every(p=>parts(b.parts).includes(p)));
   if(previous){log.push({rule:'bailian-blink-complete-reopens-lid-1',before,measured_by:previous,semantic_change:false});continue;}
  }
  const track=(r.tasks?.length===1&&named(r.tasks[0]).length===1)?named(r.tasks[0])[0]:null;
  const onEyes=parts(r.parts).length>0&&parts(r.parts).every(p=>EYE.includes(p));
  if(['greeting_behavior','gesture_style','emotion_style'].includes(r.predicate)&&typeof r.label==='string'&&
     only(r,[...sourceKeys,'predicate'])){
   r.predicate='design_intent';
  }else if(r.predicate==='sequence_trigger'&&track&&only(r,[...sourceKeys,'predicate','parts','tasks','triggered_by','triggers'])&&
     parts(r.parts).length&&parts(r.parts).every(p=>subjects(track).includes(p))&&Events.KINDS.includes(r.triggered_by)&&
     Array.isArray(r.triggers)&&r.triggers.length&&new Set(r.triggers).size===r.triggers.length&&
     r.triggers.every(n=>named(n).length===1&&n!==track.name)){
   const converted=r.triggers.map((n,i)=>{
    const {id,...evidence}=identity;
    return {...evidence,...(!i&&id?{id}:{}),predicate:'start_after',parts:subjects(named(n)[0]),tasks:[n],
     source:{task:track.name,event:r.triggered_by}};
   });
   rows.push(...converted);
   log.push({rule:'bailian-typed-sequence-trigger-1',before,after:converted,semantic_change:false});
   continue;
  }else if(r.predicate==='arrival_target'&&onEyes&&r.endpoint?.kind==='eyelid_level'&&only(r.endpoint,['kind','level'])&&
     Number.isFinite(r.endpoint.level)&&!['value','unit','axis','scope','state','direction','other_tasks'].some(k=>r[k]!==undefined)){
   r.predicate='eyelid_level';r.value=r.endpoint.level;r.unit='normalized';delete r.endpoint;
  }else if(r.predicate==='arrival_target'&&onEyes&&r.endpoint?.kind==='gaze_direction'&&
     only(r.endpoint,['kind','direction','event'])){
   r.endpoint.kind='direction';
  }else if(['arm_motion','head_motion'].includes(r.predicate)&&track&&
     only(r,[...sourceKeys,'predicate','parts','tasks','direction','endpoint'])&&
     parts(r.parts).length&&parts(r.parts).every(p=>subjects(track).includes(p))&&
     Object.hasOwn(PHYSICAL,r.direction)){
   const arm=r.predicate==='arm_motion';
   if(arm&&!parts(r.parts).every(p=>p.endsWith('_arm'))||!arm&&!parts(r.parts).every(p=>p==='head')){rows.push(r);continue;}
   if(r.endpoint){
    if(!only(r.endpoint,['kind','axes'])||r.endpoint.kind!=='angle_direction'||!only(r.endpoint.axes,['yaw','pitch','roll'])||
       Object.keys(r.endpoint.axes).length!==1){rows.push(r);continue;}
    const [[axis,value]]=Object.entries(r.endpoint.axes);
    if(track.pose?.[axis]!==value||!Number.isFinite(value)||Math.abs(value)>1){rows.push(r);continue;}
    if(!arm){
     const {id,...evidence}=identity;
     rows.push({...evidence,predicate:'target',parts:r.parts,tasks:r.tasks,axis,value,unit:'normalized'});
    }
    // The arm has no yaw/pitch/roll axis. This provider echo is a copy
    // of the unusable actuator proposal; retain its separate physical goal.
    delete r.endpoint;
   }
   r.predicate='direction';
  }
  rows.push(r);
  if(before.predicate!==r.predicate||before.endpoint?.kind!==r.endpoint?.kind)
   log.push({rule:'bailian-motion-protocol-alias-1',before,after:r,semantic_change:false});
 }
 return rows;
}

function bind(draft,table,log,api){
 const {intent}=draft;
 intent.requirements=typedRequirements(intent.requirements,table.entries,log,api);
 const {parts,subjects,sameParts}=api;
 for(const t of table.entries){
  if(t.tool!=='move'||t.round_trip||!subjects(t).length||!subjects(t).every(p=>p.endsWith('_arm')))continue;
  const related=intent.requirements.filter(r=>r.tasks?.length===1&&r.tasks[0]===t.name&&parts(r.parts).some(p=>subjects(t).includes(p)));
  const goal=r=>r.predicate==='direction'?r.direction:api.directionCheck&&r.predicate==='arrival_target'&&r.endpoint?.kind==='direction'&&
   only(r.endpoint,['kind','direction','event'])&&(!r.endpoint.event||r.endpoint.event==='arrival')?r.endpoint.direction:undefined;
  const physical=related.filter(r=>Object.hasOwn(PHYSICAL,goal(r))&&!r.scope&&!r.axis&&r.value===undefined);
  const direction=goal(physical[0]||{});
  if(!direction||physical.some(r=>goal(r)!==direction)||
     !sameParts(physical.flatMap(r=>parts(r.parts)),subjects(t))||
     related.some(r=>['target','arm_elevation','arrival_target','amplitude_larger','amplitude_smaller'].includes(r.predicate)&&!physical.includes(r)))continue;
  const pose=t.pose;
  const unsupported=pose&&only(pose,['yaw','pitch','roll'])&&Object.values(pose).length&&Object.values(pose).every(Number.isFinite);
  if(t.direction!==undefined&&t.direction!==direction||pose!==undefined&&!unsupported||!unsupported&&t.direction===undefined)continue;
  delete t.pose;delete t.direction;
  log.push({rule:'bailian-creative-arm-direction-1',task:t.name,parts:subjects(t),direction,before:pose??null,
   source:'named_physical_goal',semantic_change:false});
 }
}

function bindHoldParticipants(requirements,related,clock,nodes,source,log,api){
 const {parts,subjects,reference,same,dependsOnArrival,anchor}=api;
 const covered=subjects(clock);
 const scope={kind:'interval',from:anchor(clock.name),to:anchor(clock.name,'hold_end')};
 for(const r of related){
  const remaining=parts(r.parts).filter(p=>!covered.includes(p));
  if(!remaining.length)continue;
  const departures=remaining.map(part=>{
   const relevant=nodes.filter(t=>t!==clock&&subjects(t).includes(part)&&t.tool!=='hold'&&
    !same(reference(t.start??t.at),source));
   return relevant.at(-1);
  });
  if(departures.some(t=>!t||!dependsOnArrival(clock,t,nodes)))
   fail('TIME','共同停留需要在所有指定部位到位之后开始',{clock:clock.name,parts:r.parts,
    relevant_tasks:departures.map(t=>t?.name??null),allowed_fix:'Use the latest actual arrival as the hold clock, and keep the exact hold seconds.'});
  const {id,...evidence}=base(r);
  const checks=[{...r,tasks:[clock.name],parts:parts(r.parts).filter(p=>covered.includes(p))},
   ...remaining.map(part=>({...evidence,predicate:'stationary',parts:[part],scope})),
   ...[...new Set(departures)].map(t=>({...evidence,predicate:'before',parts:subjects(t),tasks:[t.name],other_tasks:[clock.name],first_event:'arrival'}))];
  if(!checks[0].parts.length)fail('TIME','保持要求未覆盖已选停留来源部位',{clock:clock.name,parts:r.parts});
  requirements.splice(requirements.indexOf(r),1,...checks);
  log.push({rule:'bailian-shared-plateau-from-movement-arrival-1',task:clock.name,affected:parts(r.parts),semantic_change:false});
 }
}

const GUIDE='只用已经定义的需求名。风格写 design_intent；手臂向外等实际方向用 direction，头歪用 arrival_target，视线用 eye_direction，眨眼用 blink_count，眼睑开合用 eyelid_level。启动条件只写在各任务 start/at；需验证时用 starts_at 引用该任务。hold 的秒数写 hold_s，相关部位可共同保持。return_together 只给参与部位和一个真实 hold_end 来源。手臂 pose 只用 upper/lower；若用手部物理方向代替 pose，将 direction 同时绑定到该臂任务的方向要求，交给求解器。';

module.exports={bind,partsAliases,bindHoldParticipants,GUIDE};

