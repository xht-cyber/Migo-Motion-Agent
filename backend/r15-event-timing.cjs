'use strict';

const Events=require('./r15-events.cjs');
const PREVIOUS_POLICY='r15-event-timing-1',DUPLICATE_ANCHOR_POLICY='r15-event-timing-2',POLICY='r15-event-timing-3';
const EYE_SUBJECT_POLICY='r15-event-timing-4';
const STATIONARY_EVENT_POLICY='r15-event-timing-5';
const GUIDE='时间只在对应任务里写一次。例如任务 B 的 start 写 {after:"A",event:"arrival",offset_s:0.5}。B 的启动要求只写 {origin:"user_explicit",predicate:"starts_at",parts:["left_arm"],tasks:["B"]}。省略 scope、value、unit，程序用 A 的实际到位事件核验 B 的启动。运动时间写 task.duration_s；用户锁定这个时长时用 moving_duration 和主体 tasks。停在到位姿态用 final_state/state:hold 和 plan.end:hold；定量停留才用 hold。';
const TOL=1e-5;
const usesEyeSubjects=policy=>[EYE_SUBJECT_POLICY,STATIONARY_EVENT_POLICY].includes(policy);
const usesCompactProtocol=policy=>[DUPLICATE_ANCHOR_POLICY,POLICY].includes(policy)||usesEyeSubjects(policy);
const supports=policy=>policy===PREVIOUS_POLICY||usesCompactProtocol(policy);
const usesTypedAliases=policy=>policy===POLICY||usesEyeSubjects(policy);
const eventKind=value=>value==='start'?'motion_start':value==='end'?'motion_end':value;

function uniqueSubject(r,tasks,{groupedBody=false}={}){
 if(!Array.isArray(r.parts)||r.parts.length!==1||r.tasks!==undefined&&!Array.isArray(r.tasks))return null;
 const matches=tasks.filter(t=>(t?.part===r.parts[0]||groupedBody&&r.tasks?.length===1&&t?.part==='arms'&&
  ['left_arm','right_arm'].includes(r.parts[0]))&&(!r.tasks?.length||r.tasks.includes(t.name)));
 return matches.length===1?matches[0]:null;
}
function eventAnchor(r,tasks,subject){
 const a=r.scope?.from;
 if(r.scope?.kind!=='interval'||r.scope.to||!a?.task||!Events.validEndpoint(a)||a.task===subject?.name)return null;
 if(a.offset_s!==undefined&&(!Number.isFinite(a.offset_s)||a.offset_s<0))return null;
 const anchors=tasks.filter(t=>t?.name===a.task);
 return anchors.length===1?a:null;
}
function scheduledAnchor(subject,tasks){
 const start=subject?.start;
 if(!start?.after||start.at_s!==undefined)return null;
 const from={task:start.after,event:start.event||'motion_end',
  ...(start.offset_s!==undefined?{offset_s:start.offset_s}:{})};
 return eventAnchor({scope:{kind:'interval',from}},tasks,subject);
}

function matchingAnchorReference(requirement,anchor){
 return !Object.hasOwn(requirement,'other_tasks')||
  Array.isArray(requirement.other_tasks)&&requirement.other_tasks.length===1&&requirement.other_tasks[0]===anchor.task;
}

function canNormalizeDuration(requirement){
 return Number.isFinite(requirement.duration_s)&&requirement.duration_s>0&&
  (requirement.value===undefined||requirement.value===requirement.duration_s)&&
  (requirement.unit===undefined||requirement.unit==='seconds');
}

function canNormalizeRelativeStart(requirement,anchor){
 return matchingAnchorReference(requirement,anchor)&&
  (requirement.value===undefined&&requirement.unit===undefined||
   requirement.value===(anchor.offset_s??0)&&requirement.unit==='seconds');
}

function duplicateAnchor(r,tasks,subject){
 const scope=r.scope;
 if(!scope||!['task','tasks'].includes(scope.kind)||!Object.hasOwn(scope,'from'))return null;
 const declared=eventAnchor({scope:{...scope,kind:'interval'}},tasks,subject);
 const expected=scheduledAnchor(subject,tasks);
 const equivalent=subject&&tasks.filter(t=>t?.name===subject.name).length===1&&
  (r.tasks===undefined||Array.isArray(r.tasks)&&r.tasks.length===1&&r.tasks[0]===subject.name)&&
  r.value===undefined&&r.unit===undefined&&Object.keys(scope).every(k=>k==='kind'||k==='from')&&
  declared&&Object.keys(declared).every(k=>['task','event','offset_s'].includes(k))&&
  expected&&declared.task===expected.task&&eventKind(declared.event)===eventKind(expected.event)&&
  (declared.offset_s??0)===(expected.offset_s??0);
 return {expected,declared:scope.from,binding:equivalent?expected:null};
}

function bindNamedEyeStart(r,eyes,anchors,log){
 if(!['starts_at','starts_at_event'].includes(r.predicate)||r.tasks?.length!==1||
    !Array.isArray(r.parts)||!r.parts.length||r.parts.some(part=>!require('./r15-measurement.cjs').EYE.includes(part)))return;
 const name=r.tasks[0],named=anchors.filter(task=>task?.name===name);
 if(named.length!==1||!eyes.includes(named[0]))return;
 const event=named[0],at=event.at;
 if(!at?.task||!at.event||at.at_s!==undefined||!r.parts.every(part=>require('./r15-draft-bindings.cjs').covers(event,part)))return;
 const from={task:at.task,event:at.event,...(at.offset_s!==undefined?{offset_s:at.offset_s}:{})};
 if(!eventAnchor({scope:{kind:'interval',from}},anchors,event)||!canNormalizeRelativeStart(r,from))return;
 if(r.scope!==undefined){
  const declared=r.scope?.from;
  if(!declared||!Object.keys(r.scope).every(key=>key==='kind'||key==='from')||
     ![undefined,'interval','task','tasks'].includes(r.scope.kind)||
     !Object.keys(declared).every(key=>['task','event','offset_s'].includes(key))||
     declared.task!==from.task||eventKind(declared.event)!==eventKind(from.event)||(declared.offset_s??0)!==(from.offset_s??0))return;
 }
 let parts=r.parts;
 if(event.side==='both'&&parts.length===2&&parts.includes('left_eye')&&parts.includes('right_eye'))parts=['eyes'];
 if(parts.length!==1)return;
 const before=structuredClone(r);
 Object.assign(r,{predicate:'starts_at_event',parts,scope:{kind:'interval',from},value:from.offset_s??0,unit:'seconds'});
 if(!require('node:util').isDeepStrictEqual(before,r))log.push({
  rule:'r15-named-eye-start-anchor-1',requirement_id:r.id,subject_task:name,source_field:'eyes.at',
  before,after:structuredClone(r),semantic_change:false});
}

function bindSharedStarts(r,eyes,anchors,requirements,log){
 if(r.predicate!=='starts_at'||r.origin==='inherited'||r.scope!==undefined||r.value!==undefined||
    r.unit!==undefined||r.other_tasks!==undefined||!Array.isArray(r.tasks)||r.tasks.length<2||
    new Set(r.tasks).size!==r.tasks.length||requirements.length+r.tasks.length-1>40)return;
 const subjects=r.tasks.map(name=>anchors.filter(t=>t?.name===name));
 if(subjects.some(rows=>rows.length!==1))return;
 const rows=subjects.map(([subject])=>{
  const eye=eyes.includes(subject),at=eye?subject.at:subject.start;
  const from=eye&&at?.task&&at.at_s===undefined?{task:at.task,event:at.event??'motion_end',offset_s:at.offset_s??0}:
   eye?null:scheduledAnchor(subject,anchors);
  const part=eye?(subject.side==='both'?'eyes':subject.side+'_eye'):subject.part;
  return {subject,part,from:from&&eventAnchor({scope:{kind:'interval',from}},anchors,subject)};
 });
 const [first]=rows;
 if(!first.from||rows.some(({part,from})=>!['head','left_arm','right_arm','eyes','left_eye','right_eye'].includes(part)||!from||
    from.task!==first.from.task||eventKind(from.event)!==eventKind(first.from.event)||
    (from.offset_s??0)!==(first.from.offset_s??0)))return;
 const specified=new Set((r.parts||[]).flatMap(part=>part==='eyes'?['left_eye','right_eye']:[part]));
 const scheduled=new Set(rows.flatMap(({part})=>part==='eyes'?['left_eye','right_eye']:[part]));
 if(specified.size&&([...specified].some(part=>!scheduled.has(part))||specified.size!==scheduled.size))return;
 const before=structuredClone(r);
 const derived=rows.map(({subject,part,from},index)=>{
  let id=r.id;
  if(index)for(let suffix=index+1;;suffix++){id=r.id+'_start_'+suffix;if(!requirements.some(q=>q.id===id))break;}
  const entry={...r,id,predicate:'starts_at_event',parts:[part],tasks:[subject.name],scope:{kind:'interval',from},
    value:from.offset_s??0,unit:'seconds'};
  if(index)requirements.push(entry);
  return entry;
 });
 Object.assign(r,derived[0]);
 log.push({rule:'shared-scheduled-starts-1',requirement_id:r.id,before,after:structuredClone(derived),semantic_change:false});
}

function normalize(candidate,log,policy=POLICY,{requireDurationWitness=false,eyeAnchors=false,linkedStarts=false}={}){
 if(candidate.operation!=='create')return;
 const tasks=candidate.tasks??[],requirements=candidate.intent_contract?.requirements??[];
 if(!Array.isArray(tasks)||!Array.isArray(requirements))return;
 const eyes=Array.isArray(candidate.eyes)?candidate.eyes:[];
 const anchors=eyeAnchors?tasks.concat(eyes):tasks;
 for(const r of [...requirements]){
  if(!r||typeof r!=='object')continue;
  if(linkedStarts&&eyeAnchors)bindSharedStarts(r,eyes,anchors,requirements,log);
  const subject=uniqueSubject(r,tasks);
  const current=usesTypedAliases(policy)&&r.origin!=='inherited';
  if(usesEyeSubjects(policy)&&eyeAnchors&&current)bindNamedEyeStart(r,eyes,anchors,log);
  if(current&&r.predicate==='moving_duration'&&Object.hasOwn(r,'duration_s')&&canNormalizeDuration(r)){
   const before=structuredClone(r);
   r.value=r.duration_s;
   r.unit='seconds';
   delete r.duration_s;
   log.push({rule:'r15-motion-duration-alias-1',requirement_id:r.id,before,after:structuredClone(r),semantic_change:false});
  }
  if(usesCompactProtocol(policy)&&r.origin!=='inherited'&&r.predicate==='starts_at'){
   const duplicate=duplicateAnchor(r,anchors,subject);
   if(duplicate?.binding&&(!current||matchingAnchorReference(r,duplicate.binding))){
    const before=structuredClone(r),from=duplicate.binding;
    Object.assign(r,{predicate:'starts_at_event',tasks:[subject.name],scope:{kind:'interval',from},value:from.offset_s??0,unit:'seconds'});
    log.push({rule:'r15-equivalent-duplicate-start-anchor-1',requirement_id:r.id,subject_task:subject.name,
     source_field:'task.start',before,after:structuredClone(r),semantic_change:false});
   }
  }
  if(subject&&r.predicate==='starts_at'&&!r.scope&&r.value===undefined&&r.unit===undefined){
   const start=subject.start;
   if(start?.after){
    const scope={kind:'interval',from:{task:start.after,event:start.event||'motion_end',
     ...(start.offset_s!==undefined?{offset_s:start.offset_s}:{})}};
    const anchor=eventAnchor({...r,scope},anchors,subject);
    if(anchor&&(!current||matchingAnchorReference(r,anchor))){
     const before=structuredClone(r);
     Object.assign(r,{predicate:'starts_at_event',tasks:[subject.name],scope,value:start.offset_s??0,unit:'seconds'});
     log.push({rule:policy,requirement_id:r.id,before,after:structuredClone(r),semantic_change:false});
    }
   }else if(Number.isFinite(start?.at_s)){
    const before=structuredClone(r);
    Object.assign(r,{tasks:[subject.name],value:start.at_s+(start.offset_s||0),unit:'seconds'});
    log.push({rule:policy,requirement_id:r.id,before,after:structuredClone(r),semantic_change:false});
   }
  }
  if(subject&&r.predicate==='moving_duration'&&!r.scope&&subject.duration_s>0&&
     (r.value===undefined&&r.unit===undefined||!r.tasks?.length&&Number.isFinite(r.value)&&r.unit==='seconds')){
   if(requireDurationWitness&&r.value===undefined&&r.origin==='user_explicit'&&
      !require('./r15-independent-acceptance.cjs').literals(r.quote||'').some(n=>n.unit==='seconds'&&Math.abs(n.value-subject.duration_s)<=TOL))continue;
   const before=structuredClone(r);
   Object.assign(r,{tasks:[subject.name],value:r.value??subject.duration_s,unit:'seconds'});
   log.push({rule:'r15-typed-motion-duration-1',requirement_id:r.id,before,after:structuredClone(r),semantic_change:false});
  }
  const anchor=subject&&eventAnchor(r,anchors,subject);
  if(current&&anchor&&r.predicate==='starts_at'&&canNormalizeRelativeStart(r,anchor)){
   const before=structuredClone(r);
   Object.assign(r,{predicate:'starts_at_event',tasks:[subject.name],value:anchor.offset_s??0,unit:'seconds'});
   log.push({rule:'r15-equivalent-relative-start-1',requirement_id:r.id,before,after:structuredClone(r),semantic_change:false});
  }
  if(anchor&&(r.predicate==='starts_at_event'||!current&&r.predicate==='starts_at')&&r.value===undefined&&r.unit===undefined){
   const before=structuredClone(r);
   Object.assign(r,{predicate:'starts_at_event',tasks:[subject.name],value:anchor.offset_s??0,unit:'seconds'});
   log.push({rule:policy,requirement_id:r.id,before,after:structuredClone(r),semantic_change:false});
  }
  if(r.predicate==='moves'&&r.unit==='seconds'&&Number.isFinite(r.value)&&r.value>0&&
     subject&&Math.abs(subject.duration_s-r.value)<=TOL&&!r.scope&&!r.axis&&!r.state){
   const before=structuredClone(r);
   if(r.direction&&requirements.length>=40)continue;
   const measured={...r,predicate:'moving_duration',tasks:[subject.name]};
   delete measured.direction;delete measured.space;
   if(r.direction){
    let id=r.id+'_duration';
    for(let i=2;requirements.some(q=>q.id===id);i++)id=r.id+'_duration_'+i;
    measured.id=id;requirements.push(measured);
    delete r.value;delete r.unit;
   }else{
    delete r.space;
    Object.assign(r,measured);
   }
   log.push({rule:'r15-typed-motion-duration-1',requirement_id:measured.id,before,
    after:structuredClone(measured),semantic_change:false});
  }
 }
}
function diagnose(r,candidate,policy=POLICY,{eyeEvents=false,eyeAnchors=false,groupedBody=false}={}){
 if(r.origin==='inherited')return null;
 const tasks=Array.isArray(candidate.tasks)?candidate.tasks:[],subject=uniqueSubject(r,tasks,{groupedBody});
 const anchors=eyeAnchors?tasks.concat(Array.isArray(candidate.eyes)?candidate.eyes:[]):tasks;
 if(usesTypedAliases(policy)&&r.predicate==='moving_duration'&&Object.hasOwn(r,'duration_s'))return {
  code:'UNIT',message:'运动时长字段无法等价转换为秒数。',actual_value:r.duration_s,declared_value:r.value,declared_unit:r.unit,
  allowed_fix:'Keep the explicit movement duration as a positive value with unit=seconds. Resolve any conflicting values against the original request, and remove only the redundant duration_s alias.'};
 if(usesCompactProtocol(policy)&&r.predicate==='starts_at'){
  const duplicate=duplicateAnchor(r,anchors,subject);
  if(duplicate&&(!duplicate.binding||usesTypedAliases(policy)&&!matchingAnchorReference(r,duplicate.binding)))return {code:'UNIT',message:'重复启动条件不能与动作计划唯一、等价地绑定。',
   actual_value:duplicate.declared,planned_anchor:duplicate.expected,
   allowed_fix:'Resolve the differing subject, trigger or delay against the original request. Keep the correct event and offset in the subject task.start. Then use a starts_at requirement that names the subject task without scope/value/unit.'};
  if(usesTypedAliases(policy)&&(r.scope?.from?.task!==undefined||r.other_tasks?.length))return {
   code:'UNIT',message:'相对启动条件缺少唯一事件或与声明的偏移冲突，不能按绝对秒数核验。',
   declared_scope:r.scope,declared_value:r.value,declared_unit:r.unit,declared_tasks:r.other_tasks,
   planned_anchor:scheduledAnchor(subject,anchors),allowed_fix:GUIDE};
 }
 if(r.predicate==='starts_at_event'){
  if(eyeEvents&&r.parts?.length===1&&require('./r15-measurement.cjs').EYE.includes(r.parts[0])){
   const names=Array.isArray(candidate.eyes)?candidate.eyes.filter(e=>e?.name===r.tasks?.[0]&&require('./r15-draft-bindings.cjs').covers(e,r.parts[0])):[];
   const a=r.scope?.from,actual=names[0]?.at;
   const kind=x=>x==='start'?'motion_start':x==='end'?'motion_end':x;
   if(names.length===1&&r.tasks?.length===1&&eventAnchor(r,anchors,names[0])&&actual?.task===a.task&&
    actual.at_s===undefined&&kind(actual.event)===kind(a.event)&&r.unit==='seconds'&&
    r.value===(a.offset_s??0)&&(actual.offset_s??0)===r.value&&matchingAnchorReference(r,a))return null;
   const bound=names.length===1&&r.tasks?.length===1;
   return {code:'UNIT',message:bound?'眼部启动要求与实际触发事件、偏移或单位不一致。':'启动要求未能唯一绑定到对应的眼部事件。',
    declared:r.scope?.from,planned:actual,eye_event_refs:r.tasks||[],declared_value:r.value,declared_unit:r.unit,
    ...(actual?{expected_value:actual.offset_s??0,expected_unit:'seconds'}:{}),
    allowed_fix:'Use the single actual eye event and its eyes.at trigger. Keep a genuine user delay. If an equivalent prior trigger is inherited, omit the duplicate timing requirement.'};
  }
  const a=subject&&eventAnchor(r,anchors,subject);
  if(!a||r.unit!=='seconds'||!Number.isFinite(r.value)||r.value!==(a.offset_s??0)||usesTypedAliases(policy)&&!matchingAnchorReference(r,a))
   return {code:'UNIT',message:'事件启动须绑定唯一主体和另一任务事件，秒数与事件偏移一致。',allowed_fix:GUIDE};
 }
 if(r.predicate==='moves'&&r.value!==undefined&&r.unit==='seconds')
  return {code:'UNIT',message:'运动秒数需要独立的实际持续时间检查。',allowed_fix:GUIDE};
 return null;
}
function measureStart(plan,r,facts,parent,spans,eyeSpans=null){
 const [part]=r.parts||[],ref=r.scope?.from,refs=r.tasks||[],events=facts.action_timeline?.events||[];
 const grouped=require('./r15-draft-interface.cjs').usesBailianEventTimeline(plan.draft_interface_policy);
 const aliases=entry=>[entry.task_id||entry.id,entry.name,...(grouped?[plan.tasks?.find(t=>t.id===(entry.task_id||entry.id))?.group_name]:[])];
 const trigger=events.filter(e=>e.kind===(ref?.event==='start'?'motion_start':ref?.event==='end'?'motion_end':ref?.event)&&
  e.task_id&&aliases(e).includes(ref?.task));
 const eyeEvent=eyeSpans&&require('./r15-measurement.cjs').EYE.includes(part);
 const candidates=facts.windows.filter(w=>(w.part===part||eyeEvent&&w.part==='eyes')&&refs.some(n=>aliases(w).includes(n)));
 const agreed=grouped&&trigger.length>1&&trigger.every(e=>Math.abs(e.time_s-trigger[0].time_s)<=TOL);
 if(trigger.length!==1&&!agreed||candidates.length!==1||trigger.some(event=>candidates[0].id===event.task_id))
  return {status:'insufficient',message:'The trigger or subject event is not uniquely measurable.'};
 const [w]=candidates,stageTiming=require('./r15-stage-timing.cjs');
 const stage=require('./r15-draft-interface.cjs').usesStageClock(plan.draft_interface_policy)&&
  stageTiming.stageFor(plan,ref?.task,ref?.event);
 const stageEnd=stage?stageTiming.resolve(stage,(task,event)=>Events.reference({task,event},plan,facts,parent)):null;
 const expected=stage?stageEnd===null?null:stageEnd+(ref.offset_s??0):Events.reference(ref,plan,facts,parent);
 const intervals=eyeEvent?null:spans(part,w.start,w.end);
 const held=plan.event_timing_policy===STATIONARY_EVENT_POLICY&&!eyeEvent&&
  plan.tasks.some(task=>task.id===w.id&&task.tool==='hold')&&w.end-w.start>TOL&&
  intervals?.length>0&&intervals.every(interval=>!interval.moving)&&
  Math.abs(intervals[0].start-w.start)<=TOL&&Math.abs(intervals.at(-1).end-w.end)<=TOL;
 const observed=held?w.start:eyeEvent?eyeSpans(w,part):intervals?.find(x=>x.moving)?.start??null;
 const actual={part,trigger_event_id:trigger[0].id,trigger_s:trigger[0].time_s,offset_s:r.value,
  expected_s:expected,observed_start_s:observed,subject_window_s:[w.start,w.end],
  ...(stage?{stage_end_s:stageEnd,stage_members:stage.members}:{}),
  ...(agreed?{trigger_event_ids:trigger.map(e=>e.id)}:{}),...(held?{verified_stationary_start:true}:{})};
 return {status:observed===null||expected===null?'insufficient':Math.abs(observed-expected)<=TOL?'satisfied':'violated',actual};
}
function returnDuringTerminalHold(facts,r){
 if(r.predicate!=='final_state'||r.state!=='hold'||r.tasks?.length||r.scope&&r.scope.kind!=='all')return [];
 return (facts.action_timeline?.events||[]).filter(e=>e.kind==='return_start'&&r.parts.includes(e.part))
  .map(e=>({part:e.part,event_id:e.id,time_s:e.time_s}));
}
module.exports={POLICY,PREVIOUS_POLICY,DUPLICATE_ANCHOR_POLICY,EYE_SUBJECT_POLICY,STATIONARY_EVENT_POLICY,GUIDE,supports,usesCompactProtocol,normalize,diagnose,measureStart,returnDuringTerminalHold};
