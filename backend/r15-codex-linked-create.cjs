'use strict';

const {isDeepStrictEqual}=require('node:util');
const partsOfEye=eye=>eye.side==='both'?['left_eye','right_eye']:[eye.side+'_eye'];
const expand=part=>part==='eyes'?['left_eye','right_eye']:part==='arms'?['left_arm','right_arm']:[part];
const all=(array)=>Array.isArray(array)?array:[];
const unique=(list,name)=>{
 const matched=list.filter(item=>item?.name===name);
 return matched.length===1?matched[0]:null;
};

const GUIDE='按同一个实际事件组织联动：动作起点只写身体 start 或眼部 at；已有 before/parallel 时不重复填 starts_at。' +
 '“同一拍动作”给各任务相同的实际起点。“都到位后”用最后到位的事件作为下一段触发；定长共同停留从最后到位开始。' +
 '眨眼的 side 明确选侧，blink_count 决定次数；整段一直睁开用 open，眨眼自身的自然睁开不填 open。' +
 '眼睑和笑眼恢复默认时，写同一 kind 的恢复事件（eyelid level:1，smile level:0），其 at 和其他共同回位用同一事件。' +
 '独立指令锁定局部静止时，scope 用 interval 的 from/to 指向实际事件。手臂外展或上抬可用 move 加 direction，程序选择可行姿态。';
const STAGE_GUIDE='阶段末态用 requirements 中的 final_state，列出 tasks 并用 scope:{kind:"tasks"}；整组末态才用 plan.end。共同停留用一条 hold 指向所有实际到位任务，有明确区间就保留 from/to。末段恢复睁开按命名的 eyelid level:1 事件验收，只有要求全程睁眼才填整个部位的 open。';
const PLAYBACK_GUIDE='用户要求某部位把指定姿态保持到播放结束时，final_state 用 scope:{kind:"all"} 并列出部位和目标任务；其余部位按要求回位。';
const REACH_GUIDE='手臂只指定移动方向时，用 move 和同名任务的 direction 要求，由程序求姿态。只有原话要求到某个区域才使用 region，并同时保留该到位要求。';

function bindDirectedReach(plan,intent,log,text){
 if(/腰|胯|髋|叉腰|口袋|waist|hip|pocket/iu.test(text))return;
 const tasks=all(plan.tasks),nodes=tasks.concat(all(plan.eyes)),requirements=all(intent.requirements);
 const {arms,directions}=require('./r15-action-shapes.cjs');
 const {blocked}=require('./r15-capability-dialogue.cjs');
 for(const task of tasks){
  if(!task||!arms.includes(task.part)||!['move','region'].includes(task.tool)||typeof task.name!=='string'||unique(nodes,task.name)!==task||
     !['waist_side',task.part.replace('_arm','_waist_side')].includes(task.region)||
     !Object.keys(task).every(key=>['name','part','tool','region','direction','duration_s','hold_s','start','quote','source_turn_id','requirement_ids'].includes(key)))continue;
  const subjects=requirements.filter(r=>all(r?.tasks).includes(task.name)||
   !all(r?.tasks).length&&(!all(r?.parts).length||all(r.parts).flatMap(expand).includes(task.part)));
  if(subjects.some(r=>r&&['target','arrival_target','arm_elevation','forbidden_region','in_region'].includes(r.predicate)))continue;
  const stated=subjects.filter(r=>r?.origin==='user_explicit'&&['direction','moves'].includes(r.predicate)&&
   r.tasks?.length===1&&r.tasks[0]===task.name&&(!r.parts?.length||r.parts.length===1&&r.parts[0]===task.part));
  const direction=stated[0]?.direction;
  if(!directions.includes(direction)||blocked(direction)||task.direction!==undefined&&task.direction!==direction||
     stated.some(r=>r.direction!==direction||r.scope||r.value!==undefined||r.endpoint))continue;
  log.push({rule:'unrequested-waist-target-on-directed-arm-1',task:task.name,part:task.part,
   before:{tool:task.tool,region:task.region},after:{tool:'move',direction}});
  task.tool='move';
  task.direction=direction;
  delete task.region;
 }
}

function bindPlaybackEnding(candidate,log){
 if(candidate.operation!=='create'||candidate.end!=='hold'||candidate.end_scope!==undefined)return;
 const tasks=all(candidate.tasks),nodes=tasks.concat(all(candidate.eyes));
 for(const r of all(candidate.intent_contract?.requirements)){
  if(r?.origin!=='user_explicit'||r.predicate!=='final_state'||r.state!=='hold'||
     r.scope?.kind!=='tasks'||Object.keys(r.scope).length!==1||!all(r.tasks).length)continue;
  const matches=r.tasks.map(name=>unique(nodes,name));
  if(matches.some(task=>!task||!tasks.includes(task)))continue;
  const bound=new Set(matches.flatMap(task=>expand(task.part)));
  const parts=new Set(all(r.parts).flatMap(expand));
  if(parts.size!==bound.size||[...parts].some(part=>!bound.has(part)))continue;
  const before=r.scope;
  r.scope={kind:'all'};
  log.push({rule:'named-part-hold-at-playback-end-1',requirement_id:r.id,parts:[...parts],
   tasks:[...r.tasks],before,after:r.scope});
 }
}

function bindTaskEnd(task,requirements,nodes,log){
 const ending=task?.final_state;
 if(!ending||Object.keys(ending).length!==2||ending.end_scope!=='task'||!['hold','standby'].includes(ending.state)||
    !['head','left_arm','right_arm','arms'].includes(task.part)||!task.name||unique(nodes,task.name)!==task)return;
 const parts=expand(task.part);
 const existing=requirements.find(r=>r?.predicate==='final_state'&&r.scope?.kind==='tasks'&&
  r.tasks?.length===1&&r.tasks[0]===task.name&&all(r.parts).length===parts.length&&parts.every(p=>r.parts.includes(p)));
 if(existing&&existing.state!==ending.state||!existing&&requirements.length>=40)return;
 const requirement=existing||{predicate:'final_state',origin:'system_design',parts,tasks:[task.name],
  scope:{kind:'tasks'},state:ending.state};
 if(!existing)requirements.push(requirement);
 delete task.final_state;
 log.push({rule:'task-local-final-state-alias-1',task:task.name,before:ending,after:structuredClone(requirement),semantic_change:false});
}

function bindNeutralLidOpen(r,subject,log){
 if(r.predicate!=='open'||subject?.kind!=='eyelid'||subject.level!==1||r.value!==undefined||r.unit!==undefined||
    r.scope!==undefined&&!(r.scope?.kind==='tasks'&&Object.keys(r.scope).length===1))return;
 if(!['left','right','both'].includes(subject.side))return;
 const sides=partsOfEye(subject),requested=all(r.parts).flatMap(expand);
 if(r.parts!==undefined&&(!requested.length||requested.some(part=>!sides.includes(part))))return;
 const before=structuredClone(r);
 if(r.parts===undefined)r.parts=sides;
 r.scope={kind:'interval',from:{task:subject.name,event:'arrival'},to:{task:subject.name,event:'hold_end'}};
 log.push({rule:'named-eyelid-open-window-1',task:subject.name,before,after:structuredClone(r),semantic_change:false});
}

function prepareEnvelope(draft,log,{commonClock=false,typedInterval=false,stageScope=false,holdWindow=false}={}){
 const requirements=all(draft.intent?.requirements),eyes=all(draft.plan?.eyes),body=all(draft.plan?.tasks),nodes=body.concat(eyes);
 if(draft.plan?.operation!=='create')return;
 if(stageScope)for(const task of body)bindTaskEnd(task,requirements,nodes,log);
 for(const r of requirements){
  if(!r||r.origin==='inherited')continue;
  if(typedInterval&&r.scope?.interval&&Object.keys(r.scope).length===1&&
     Object.keys(r.scope.interval).every(key=>['from','to'].includes(key))){
   const candidate={kind:'interval',...r.scope.interval};
   if(require('./r15-events.cjs').validInterval(candidate)){
    log.push({rule:'single-interval-wrapper-1',before:structuredClone(r.scope),after:structuredClone(candidate),semantic_change:false});
    r.scope=candidate;
   }
  }
  if(holdWindow&&r.predicate==='hold'&&r.from&&r.to){
   const scope={kind:'interval',from:r.from,to:r.to};
   if((r.scope===undefined||isDeepStrictEqual(r.scope,scope))&&require('./r15-events.cjs').validInterval(scope)){
    r.scope=scope;delete r.from;delete r.to;
    log.push({rule:'direct-hold-window-to-scope-1',scope:structuredClone(scope),semantic_change:false});
   }
  }
  if(commonClock&&['eyelid_level','smile_level'].includes(r.predicate)&&r.tasks===undefined&&
     r.scope?.kind==='interval'&&r.scope.from&&r.scope.to&&all(r.parts).length&&Number.isFinite(r.value)){
   const parts=r.parts.flatMap(expand),kind=r.predicate==='eyelid_level'?'eyelid':'smile';
   const matching=eyes.filter(e=>e?.kind===kind&&e.level===r.value&&
    parts.every(part=>partsOfEye(e).includes(part))&&unique(nodes,e.name)===e);
   if(matching.length===1){
    r.tasks=[matching[0].name];
    log.push({rule:'explicit-eye-interval-subject-1',task:matching[0].name,scope:structuredClone(r.scope),semantic_change:false});
   }
  }
  const subject=all(r.tasks).length===1&&unique(nodes,r.tasks[0]);
  if(stageScope)bindNeutralLidOpen(r,subject,log);
  if(commonClock&&['eyelid_level','smile_level'].includes(r.predicate)&&subject&&
     r.value===subject.level&&r.unit==='normalized'&&['user_explicit','system_design','design_intent','design_choice'].includes(r.origin)){
   const prior={origin:r.origin,origin_detail:r.origin_detail};
   if(['design_intent','design_choice'].includes(r.origin))r.origin='system_design';
   if(typeof r.origin_detail==='string'&&r.origin_detail.length<=120)delete r.origin_detail;
   if(prior.origin!==r.origin||prior.origin_detail!==r.origin_detail)
    log.push({rule:'expression-source-annotation-1',task:subject.name,before:prior,after:{origin:r.origin},semantic_change:false});
  }
  if(r.predicate==='stationary'&&subject&&r.scope===undefined&&
     ['arrival','hold_start','motion_start'].includes(r.first_event)&&['hold_end','motion_end'].includes(r.last_event)){
   const {first_event,last_event}=r;
   r.scope={kind:'interval',from:{task:subject.name,event:first_event},to:{task:subject.name,event:last_event}};
   delete r.first_event;delete r.last_event;
   log.push({rule:'named-stationary-window-1',before:{first_event,last_event},after:structuredClone(r.scope),semantic_change:false});
  }
  if(r.predicate==='direction'&&subject?.part?.endsWith('_arm')&&r.direction===undefined&&
     ['up','down','outward','inward'].includes(r.value)){
   r.direction=r.value;delete r.value;
   log.push({rule:'physical-arm-direction-alias-1',task:subject.name,direction:r.direction,semantic_change:false});
  }
  if(r.predicate==='open'&&subject?.kind==='blink'&&r.scope===undefined&&all(r.parts).length&&
     partsOfEye(subject).length===r.parts.flatMap(expand).length&&r.parts.flatMap(expand).every(p=>partsOfEye(subject).includes(p))&&
     requirements.some(q=>q?.predicate==='blink_count'&&q.value>0&&q.tasks?.length===1&&q.tasks[0]===subject.name)){
   // Task-local reopening and a separate all-time open requirement can
   // coexist in the schema; the latter still forbids the corresponding blink.
   const at={task:subject.name,event:'motion_end'};
   r.scope={kind:'interval',from:at,to:{...at}};
   log.push({rule:'named-blink-reopening-1',task:subject.name,parts:[...r.parts],after:structuredClone(r.scope),semantic_change:false});
  }
 }
}

function bindStarts(candidate,log){
 if(candidate.operation!=='create')return;
 const requirements=all(candidate.intent_contract?.requirements),eyes=all(candidate.eyes),body=all(candidate.tasks),nodes=body.concat(eyes);
 for(const r of [...requirements]){
  if(r?.predicate!=='starts_at'||r.origin==='inherited'||!all(r.tasks).length||r.value!==undefined||
     r.unit!==undefined||r.scope!==undefined||r.other_tasks!==undefined||r.parts!==undefined&&!Array.isArray(r.parts))continue;
  const subjects=r.tasks.map(name=>unique(nodes,name));
  if(subjects.some(x=>!x)||new Set(subjects).size!==subjects.length)continue;
  const bindings=subjects.map(subject=>{
   const eye=eyes.includes(subject),timing=eye?subject.at:subject.start;
   const parts=eye?partsOfEye(subject):expand(subject.part);
   if(!timing||!parts.every(p=>['head','left_arm','right_arm','left_eye','right_eye'].includes(p)))return null;
   const ref=eye?timing.task:timing.after,offset_s=timing.offset_s??0;
   if(!Number.isFinite(offset_s)||offset_s<0)return null;
   if(Number.isFinite(timing.at_s)&&!ref&&timing.event===undefined)
    return {predicate:'starts_at',parts,tasks:[subject.name],value:timing.at_s+offset_s,unit:'seconds'};
   if(timing.at_s!==undefined||ref===subject.name||!unique(nodes,ref)||
      !['arrival','hold_end','motion_end','start','motion_start','end'].includes(timing.event))return null;
   return (eye?parts.map(part=>[part]):[parts]).map(subjects=>({predicate:'starts_at_event',parts:subjects,tasks:[subject.name],
    scope:{kind:'interval',from:{task:ref,event:timing.event,offset_s}},value:offset_s,unit:'seconds'}));
  });
  if(bindings.some(x=>!x))continue;
  const derived=bindings.flat();
  if(requirements.length+derived.length-1>40)continue;
  const parts=new Set(derived.flatMap(d=>d.parts));
  if(r.parts?.length&&(r.parts.flatMap(expand).some(p=>!parts.has(p))||new Set(r.parts.flatMap(expand)).size!==parts.size))continue;
  const before=structuredClone(r);
  const rows=derived.map((entry,index)=>{
   if(index===0)return {...r,...entry};
   let suffix=index,id;
   do{id=r.id+'_event_'+suffix++;}while(requirements.some(q=>q.id===id));
   const next={...r,...entry,id};requirements.push(next);return next;
  });
  Object.assign(r,rows[0]);
  log.push({rule:'actual-named-start-per-track-1',before,after:structuredClone(rows),semantic_change:false});
 }
}

function armStandbyAcrossEvents(plan,task,requirements,{simultaneousStarts=false}={}){
 const nodes=all(plan.tasks).concat(all(plan.eyes));
 function dependency(node){
  const start=node.start??node.at;
  if(!start||start.at_s!==undefined||!['arrival','motion_end','hold_end','start','motion_start','end'].includes(start.event)||
     !Number.isFinite(start.offset_s??0)||(start.offset_s??0)<0)return null;
  return unique(nodes,start.after??start.task);
 }
 function follows(node,target){
  const seen=new Set([node]);
  for(let next=dependency(node);next&&!seen.has(next);next=dependency(next)){
   if(next===target)return true;
   seen.add(next);
  }
  return false;
 }
 const trigger=dependency(task);
 function afterParallelStart(other){
  const sibling=dependency(other),start=sibling?.start??sibling?.at;
  return simultaneousStarts&&sibling&&sibling!==task&&['arrival','hold_end','motion_end'].includes(other.start?.event)&&
   dependency(sibling)===trigger&&start.event===task.start.event&&
   (start.offset_s??0)===(task.start.offset_s??0);
 }
 const measuredAfter=other=>requirements.some(r=>r?.origin==='user_explicit'&&
  r.predicate==='before'&&['arrival','hold_end','motion_end'].includes(r.first_event)&&
  all(r.tasks).includes(task.name)&&all(r.other_tasks).includes(other.name));
 if(!trigger||trigger===task||follows(trigger,task)||
    plan.tasks.some(other=>other&&other!==task&&[task.part,'arms'].includes(other.part)&&
     !follows(other,task)&&!measuredAfter(other)&&!afterParallelStart(other)))return null;
 return {kind:'configured_arm_standby_until_timeline_event',task_name:task.name,anchor:{...task.start}};
}

function measureLinkedShake(plan,requirement,windows,models,runs){
 if(requirement.scope||windows.length<3||requirement.tasks?.length!==windows.length||
    windows.some(w=>w.part!=='head'))return null;
 const ordered=[...windows].sort((a,b)=>a.start-b.start);
 const tasks=ordered.map(w=>plan.tasks.find(t=>t.id===w.id));
 if(tasks.some((task,index)=>task?.tool!=='move'||!Number.isFinite(task.pose?.yaw)||
    Object.keys(task.pose).some(axis=>axis!=='yaw')||
    index>0&&(![tasks[index-1]?.id,tasks[index-1]?.name].includes(task.start?.after)||
      Math.abs(ordered[index-1].end-ordered[index].start)>1e-5)))return null;
 const {M}=require('./runtime-v04/core.cjs');
 const curve=models.find(model=>model.id==='ParamAngleX');
 if(!curve)return null;
 const from=ordered[0].start,to=ordered.at(-1).end;
 const measure=require('./r15-observation.cjs').alternatingTrips(curve,from,to,runs);
 const neutral=require('./runtime-v04/generated.cjs').standby.ParamAngleX;
 const centered=Math.abs(M.evaluate(curve,from,-1)[0]-neutral)<=1e-6;
 const measured=centered&&measure.status==='measured'&&!measure.partial_return;
 return {part:'head',status:measured?'measured':'insufficient',observed_cycles:measured?measure.count:null,
  windows:[{task_ids:ordered.map(w=>w.id),subject_interval_s:[from,to],centered,actual_yaw:measure}],
  method:'contiguous_named_yaw_moves_alternating_measured_extrema_1'};
}

module.exports={GUIDE,STAGE_GUIDE,PLAYBACK_GUIDE,REACH_GUIDE,prepareEnvelope,bindPlaybackEnding,bindDirectedReach,bindStarts,armStandbyAcrossEvents,measureLinkedShake};
