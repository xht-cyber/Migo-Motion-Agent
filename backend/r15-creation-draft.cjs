'use strict';

const {BODY,EYE}=require('./r15-measurement.cjs');
const expand=part=>part==='arms'?['left_arm','right_arm']:part==='eyes'?['left_eye','right_eye']:[part];
const equalSubjects=(a,b)=>a.length===b.length&&a.every(part=>b.includes(part));
const list=value=>Array.isArray(value)?value:[];

function orderUntimedMoves(tasks,eyes,log){
 const names=[...tasks,...eyes].map(task=>task?.name);
 for(const part of [...BODY,'arms']){
  const lane=tasks.filter(task=>task.part===part);
  if(lane.length<2||lane.some((task,i)=>task.tool!=='move'||!task.name||
     names.filter(name=>name===task.name).length!==1||Object.hasOwn(task,'start')&&(i>0||!Number.isFinite(task.start?.at_s))))continue;
  // A bilateral task claims both arm lanes. Keep mixed bilateral/individual
  // drafts explicit so their starts do not get inferred from array order.
  if(part==='arms'&&tasks.some(task=>['left_arm','right_arm'].includes(task.part))||
     part.endsWith('_arm')&&tasks.some(task=>task.part==='arms'))continue;
  for(let i=1;i<lane.length;i++){
   const task=lane[i];
   task.start={after:lane[i-1].name,event:'hold_end'};
   log.push({rule:'quick-untimed-move-order-1',task:task.name,part,start:structuredClone(task.start)});
  }
 }
}

function normalizeStyleOrigin(requirement,index,log){
 if(requirement?.predicate!=='design_intent'||typeof requirement.label!=='string'||!requirement.label.trim()||
    ![undefined,'design_intent','design_choice'].includes(requirement.origin))return;
 // An unlabeled design choice has no authority to impose a user constraint.
 log.push({rule:'quick-style-origin-1',requirement_index:index,before:requirement.origin??null,after:'system_design'});
 requirement.origin='system_design';
}

function compact(raw,log,{firstBuild=false,typedCreate=false,trackReturn=false,handoff=false,fastCreate=false,createEvents=false,codexLinkedCreate=false,codexCommonClock=false,codexLidApproach=false,codexStageScope=false,codexHoldWindow=false,untimedMoves=false,styleOrigin=false,implicitMove=false,wrappedMove=false,quickActions=false,bailianCreate=false,bailianPreflight=false,bailianSegments=false,bailianSolver=false,bailianFields=false,bailianReturnEvents=false,bailianReturnForms=false,bailianEventTimeline=false,bailianClockInput=false,bailianActionRegistry=false,bailianMilestones=false,bailianMotionProtocol=false,bailianDirectionCheck=false,bailianTypedTarget=false,text,semanticContext=[]}={}){
 if(raw?.action!=='draft'||raw.plan?.operation!=='create'||!Array.isArray(raw.intent?.requirements))return raw;
 const draft=structuredClone(raw);
 if(codexLinkedCreate)require('./r15-codex-linked-create.cjs').prepareEnvelope(draft,log,{commonClock:codexCommonClock,typedInterval:codexLidApproach,stageScope:codexStageScope,holdWindow:codexHoldWindow});
 const creative=bailianFields&&require('./r15-bailian-segments.cjs').freeCommission(text,semanticContext,draft.intent.requirements,{fields:true});
 if(bailianFields)require('./r15-bailian-fields.cjs').bind(draft,log,{creative});
 if(bailianClockInput)require('./r15-bailian-clock-input.cjs').bind(draft,log,{actionRegistry:bailianActionRegistry,milestones:bailianMilestones,motionProtocol:bailianMotionProtocol,directionCheck:bailianDirectionCheck,typedTarget:bailianTypedTarget,text});
 if(bailianCreate)require('./r15-bailian-create.cjs').bind(draft.plan,log,{solver:bailianSolver});
 if(!bailianCreate&&quickActions)require('./r15-action-shapes.cjs').bindQuickActions(draft.plan,log);
 if(bailianPreflight)require('./r15-bailian-create.cjs').bindTiming(draft.plan,log);
 const tasks=list(draft.plan.tasks).filter(Boolean),eyes=list(draft.plan.eyes).filter(Boolean);
 if(implicitMove){
  const {bindCompactMove}=require('./r15-action-shapes.cjs');
  list(draft.plan.tasks).forEach((task,index)=>bindCompactMove(task,'plan.tasks.'+index,log,{wrapped:wrappedMove}));
 }
 if(bailianSegments)require('./r15-bailian-segments.cjs').bind(draft,tasks,eyes,log,{solver:bailianSolver,fields:bailianFields,returnEvents:bailianReturnEvents,returnForms:bailianReturnForms,eventTimeline:bailianEventTimeline,clockInput:bailianClockInput,actionRegistry:bailianActionRegistry,motionProtocol:bailianMotionProtocol,text,semanticContext});
 if(createEvents)require('./r15-create-events.cjs').bind(draft,tasks,eyes,log);
 if(handoff)require('./r15-eye-clock.cjs').normalize(draft,eyes,log);
 if(typedCreate)require('./r15-create-bindings.cjs').bind(draft,tasks,eyes,log,{fastCreate,trackReturn});
 if(untimedMoves&&draft.intent.requirements.length&&draft.intent.requirements.every(r=>r?.predicate==='design_intent'))
  orderUntimedMoves(tasks,eyes,log);
 const parts=[...new Set([...tasks.flatMap(t=>expand(t.part)).filter(p=>BODY.includes(p)),
  ...eyes.flatMap(e=>e.side==='both'?expand('eyes'):[e.side+'_eye']).filter(p=>EYE.includes(p))])];
 const holdFields=new Set(['id','quote','source_turn_id','label','origin','predicate','parts','tasks','value','unit']);
 draft.intent.requirements=draft.intent.requirements.filter((r,index)=>{
  if(!r)return true;
  if(styleOrigin)normalizeStyleOrigin(r,index,log);
  if(firstBuild){
   // Event measurement takes the union of these lists for parallel. Preserve
   // every named participant, and let the compiler reject missing references.
   if(r.predicate==='parallel'&&r.other_tasks===undefined&&Array.isArray(r.tasks)&&r.tasks.length>=2&&
      new Set(r.tasks).size===r.tasks.length&&r.tasks.every(name=>typeof name==='string'&&
       [...tasks,...eyes].filter(t=>t.name===name).length===1)){
    const before=r.tasks;
    r.tasks=before.slice(0,1);
    r.other_tasks=before.slice(1);
    log.push({rule:'parallel-task-lists',requirement_index:index,before,after:[r.tasks,r.other_tasks],semantic_change:false});
   }
   const axes=r.endpoint?.axes;
   const headTasks=tasks.filter(t=>t.part==='head');
   if(r.predicate==='arrival_target'&&r.parts?.length===1&&r.parts[0]==='head'&&
      r.endpoint?.kind==='angle_direction'&&axes&&Object.hasOwn(axes,'yaw')&&
      ['positive','negative','neutral'].includes(axes.yaw)&&
      (axes.heading===undefined||axes.heading===axes.yaw)&&headTasks.length&&
      headTasks.every(t=>t.tool==='move'&&t.pose&&Object.keys(t.pose).every(k=>k==='yaw'))){
    const before={...axes};
    axes.heading=axes.yaw;
    delete axes.yaw;
    log.push({rule:'pure-head-yaw-heading',requirement_index:index,before,after:{...axes},semantic_change:false});
   }
  }
  if(r.predicate==='design_intent'&&r.parts===undefined&&parts.length){
   r.parts=parts;
   log.push({rule:'r15-creation-design-subjects-1',requirement_index:index,parts,semantic_change:false});
  }
  if(r.origin!=='system_design'||r.predicate!=='hold'||r.unit!=='seconds'||!Number.isFinite(r.value)||r.value<0||
     !Array.isArray(r.parts)||!r.parts.length||!Array.isArray(r.tasks)||!r.tasks.length||
     Object.keys(r).some(k=>!holdFields.has(k)))return true;
  const subjects=[...new Set(r.parts.flatMap(expand))];
  const referenced=r.tasks.map(name=>tasks.filter(t=>t.name===name));
  if(referenced.some(matches=>matches.length!==1))return true;
  const selected=referenced.map(([task])=>task);
  const actual=[...new Set(selected.flatMap(t=>expand(t.part)))];
  if(!equalSubjects(subjects,actual)||selected.some(t=>t.hold_s!==r.value))return true;
  log.push({rule:'r15-creation-same-designed-hold-1',requirement_index:index,echo:r,
   verified_fields:selected.map(t=>({task:t.name,hold_s:t.hold_s})),semantic_change:false});
  return false;
 });
 return draft;
}

module.exports={compact};
