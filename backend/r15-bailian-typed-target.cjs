'use strict';

const {PHYSICAL}=require('./r15-measurement.cjs');
const {explicitFirstHeadDirection}=require('./r15-bailian-direction-check.cjs');
const only=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).every(k=>keys.includes(k));
const fail=(code,message,details)=>require('./r15-contract.cjs').fail(code,message,details);
const sourceKeys=['id','source_turn_id','quote','origin','label'];
const symbolicPose={
 up:{pitch:-.24},down:{pitch:.24},left:{yaw:.32},right:{yaw:-.32},
 tilt_left:{roll:.32},tilt_right:{roll:-.32}
};
const deltaSign={negative:-1,positive:1};
const bodyAndEyes=['left_arm','right_arm','head','left_eye','right_eye'];
const returnDuration=Symbol('authored shared standby duration');
function eyeDirection(value){
 const aliases={'up-right':'right_up','up-left':'left_up','down-right':'right_down','down-left':'left_down',
  'right-up':'right_up','left-up':'left_up','right-down':'right_down','left-down':'left_down'};
 return Object.hasOwn(aliases,value)?aliases[value]:value;
}

function headTarget(task){
 const p=task.pose,e=task.endpoint;
 if(only(p,['kind','direction'])&&p.kind==='direction'&&Object.hasOwn(symbolicPose,p.direction))return symbolicPose[p.direction];
 if(only(p,['kind','axes'])&&p.kind==='angle_direction'&&only(p.axes,['yaw','roll','pitch'])&&
    Object.keys(p.axes).length&&Object.values(p.axes).every(v=>Object.hasOwn(deltaSign,v)))
  return Object.fromEntries(Object.entries(p.axes).map(([axis,v])=>[axis,deltaSign[v]*.28]));
 if(p==='lift'&&only(e,['kind','direction'])&&e.kind==='direction'&&e.direction==='up')return symbolicPose.up;
 return null;
}

function directionClause(text){
 const q=[];
 for(const span of typeof text==='string'?text.split(/[。！？!?；;，,\n]/u):[]){
  if(/不|别|避免|如果|还是|或者/u.test(span))continue;
  const m=span.match(/(双臂|两臂|左臂|右臂|左手臂|右手臂)(?:再|先|一起|同时|慢慢|轻轻|稍微|稍稍|\s)*(?:向外|往外|向两侧|往两侧)(?:打开|展开|伸开|摆开)/u);
  if(m)q.push({parts:['双臂','两臂'].includes(m[1])?['left_arm','right_arm']:[m[1][0]==='左'?'left_arm':'right_arm'],quote:m[0]});
 }
 return q;
}

const phaseNames=['motion_start','motion_end','arrival','hold_start','hold_end'];

function bindEventAliases(draft,log,nodes,{reference}){
 const aliases=new Map(),names=new Set(nodes.map(t=>t.name));
 for(const t of nodes)for(const event of phaseNames){
  const label=t[event];
  if(typeof label!=='string'||!label.trim())continue;
  if(names.has(label)||aliases.has(label))
   fail('REFERENCE','动作事件别名与已有名称冲突',{alias:label,task:t.name,event});
  aliases.set(label,{task:t.name,event});delete t[event];
  log.push({rule:'bailian-authored-event-alias-1',alias:label,task:t.name,event,semantic_change:false});
 }
 const rewrite=(owner,key)=>{
  const raw=owner?.[key],ref=reference(raw);
  const declared=aliases.get(ref?.task);
  if(!declared)return;
  if(raw?.event!==undefined&&ref.event!==declared.event)
   fail('REFERENCE','动作事件别名与引用阶段冲突',{field:key,actual:raw,expected:declared});
  owner[key]=key==='start'?{after:declared.task,event:declared.event}:{...declared};
  if(ref.offset_s!==undefined)owner[key].offset_s=ref.offset_s;
 };
 for(const t of nodes)for(const field of ['start','at','hold_until'])rewrite(t,field);
 for(const r of draft.intent.requirements){
  for(const field of ['from','to'])rewrite(r.scope,field);
  rewrite(r,'source');
 }
}

function splitStandbyGroup(draft,log,{all,parts,same,reference}){
 const {plan,intent:{requirements}}=draft;
 if(plan.end==='hold'||plan.end_scope)return;
 const shared=requirements.find(r=>r.predicate==='return_together');
 const source=reference(shared?.scope?.from);
 if(source?.event!=='hold_end')return;
 const nodes=all(plan);
 for(const t of plan.tasks||[]){
  if(t.tool!=='move'||typeof t.part!=='string'||!t.part.includes(',')||!same(reference(t.start),source)||
     !only(t,['name','part','tool','pose','duration_s','hold_s','start'])||!Number.isFinite(t.duration_s)||
     requirements.some(r=>r.tasks?.includes(t.name)||r.other_tasks?.includes(t.name)||
      [r.scope?.from,r.scope?.to,r.source,r.from].some(v=>reference(v)?.task===t.name))||
     nodes.some(n=>n!==t&&['start','at','hold_until'].some(k=>reference(n[k])?.task===t.name)))continue;
  const lanes=parts(t.part.split(',').map(p=>p.trim()));
  if(lanes.length<2||!only(t.pose,lanes)||!lanes.every(p=>['left_arm','right_arm','head'].includes(p)&&parts(shared.parts).includes(p)))continue;
  const normalized=lanes.map(part=>{
   const raw=t.pose[part],name=t.name+'_'+part;
   if(nodes.some(n=>n.name===name)||!only(raw,part==='head'?['yaw','pitch','roll','lift']:['upper','lower'])||
      !Object.keys(raw).length||Object.values(raw).some(v=>v!==0&&(part==='head'||v!=='inward')))return null;
   return {...t,name,part,pose:Object.fromEntries(Object.keys(raw).map(axis=>[axis,0]))};
  });
  if(normalized.some(n=>!n))continue;
  plan.tasks.splice(plan.tasks.indexOf(t),1,...normalized);
  log.push({rule:'bailian-split-shared-standby-tracks-1',task:t.name,source,parts:lanes,semantic_change:false});
 }
}

function bind(draft,text,log,{all,isEye,parts,subjects}){
 const {plan,intent}=draft,nodes=all(plan);
 const directions=directionClause(text);
 const knownNames=new Set(nodes.map(t=>t.name));
 const firstHead=explicitFirstHeadDirection(text);
 const collective=intent.requirements.find(r=>r.predicate==='return_together'&&bodyAndEyes.every(p=>parts(r.parts).includes(p)));
 const headMoves=nodes.filter(t=>t.part==='head'&&t.tool==='move');
 for(const t of nodes){
  if(t.start===null)delete t.start;
  if(t.at===null)delete t.at;
  if(!isEye(t)&&(t.kind??t.tool)==='blink'){
   const locks=intent.requirements.filter(r=>r.predicate==='blink_count'&&r.tasks?.length===1&&r.tasks[0]===t.name&&
    r.parts?.length===1&&isEye({part:r.parts[0]})&&Number.isInteger(r.value)&&r.value>0);
   const [required]=locks;
   if(locks.length===1&&(t.cycles===undefined||t.cycles===required.value)&&
      !intent.requirements.some(r=>r!==required&&r.tasks?.includes(t.name)&&parts(r.parts).some(p=>p==='head'||p.endsWith('_arm')))){
    log.push({rule:'bailian-bind-blink-to-declared-eye-1',task:t.name,before:t.part,after:required.parts[0],semantic_change:false});
    t.part=required.parts[0];t.cycles=required.value;
   }
  }
  const eyeKind=t.kind??t.tool;
  if(isEye(t)&&['gaze','eyelid','smile','blink'].includes(eyeKind)){
   if(t.kind===undefined){t.kind=eyeKind;delete t.tool;}
   if(t.tool==='move'){
    delete t.tool;
    log.push({rule:'bailian-eye-kind-over-generic-move-1',task:t.name,kind:t.kind,semantic_change:false});
   }
   if(t.kind==='blink'&&t.motion_end===true){
    delete t.motion_end;
    log.push({rule:'bailian-blink-event-from-curve-1',task:t.name,event:'motion_end',semantic_change:false});
   }
   if(['eyelid','smile'].includes(t.kind)&&t.unit==='normalized')delete t.unit;
   if(t.kind!=='blink'&&Number.isFinite(t.duration_s)&&(t.move_s===undefined||t.move_s===t.duration_s)){
    t.move_s=t.duration_s;delete t.duration_s;
   }
   if(t.kind==='gaze')t.direction=eyeDirection(t.direction);
  }
  for(const field of ['at','start']){
   const r=t[field];
   const target=r?.task??r?.after;
   const setup=target==='init'&&t===nodes[0]&&!knownNames.has('init')&&r.event==='motion_end';
   const start=target==='start'&&!knownNames.has('start')&&['motion_start','start','starts_at','immediately'].includes(r.event);
   if(!only(r,['task','after','event','offset_s'])||r.task!==undefined&&r.after!==undefined&&r.task!==r.after||
      !(setup||start)||r.offset_s!==undefined&&
      (!Number.isFinite(r.offset_s)||r.offset_s<0))continue;
   t[field]={at_s:0,...(r.offset_s===undefined?{}:{offset_s:r.offset_s})};
   log.push({rule:'bailian-timeline-start-origin-alias-1',task:t.name,field,semantic_change:false});
  }
  if(t.kind==='stationary'&&t.side==='both'&&only(t,['name','kind','side','hold_s','at','start'])&&
     Number.isFinite(t.hold_s)&&t.hold_s>0&&collective?.scope?.from?.task===t.name&&
     intent.requirements.some(r=>r.predicate==='hold'&&r.tasks?.length===1&&r.tasks[0]===t.name&&
      r.unit==='seconds'&&r.value===t.hold_s&&parts(r.parts).length&&parts(r.parts).every(p=>p.endsWith('_eye')))){
   t.part='all';t.tool='hold';delete t.kind;delete t.side;
   if(plan.eyes?.includes(t)){
    plan.eyes=plan.eyes.filter(eye=>eye!==t);
    (plan.tasks??=[]).push(t);
   }
   log.push({rule:'bailian-shared-dwell-clock-alias-1',task:t.name,duration_s:t.hold_s,semantic_change:false});
  }
  if(t.tool==='stationary'&&Number.isFinite(t.duration_s??t.hold_s)&&only(t,['name','part','tool','start','at','hold_s','duration_s']))
   t.tool='hold';
  if(t.part==='head'&&t.tool==='move'){
   const confirmedRoll=firstHead?.axis==='roll'&&headMoves.length===1&&intent.requirements.find(r=>
    r.predicate==='arrival_target'&&r.parts?.length===1&&r.parts[0]==='head'&&r.endpoint?.axes?.roll===(firstHead.joint_sign<0?'negative':'positive'));
   const explicitLift=t.pose==='upper'&&firstHead?.axis==='pitch'&&firstHead.joint_sign<0&&headMoves.length===1;
   const selected=headTarget(t)??(explicitLift?symbolicPose.up:t.pose==null&&confirmedRoll?{roll:firstHead.joint_sign*.28}:null);
   if(selected){const before=t.pose;t.pose={...selected};
    log.push({rule:'bailian-typed-head-target-1',task:t.name,before,after:t.pose});}
   if(selected&&only(t.endpoint,['kind','direction'])&&t.endpoint.kind==='direction'){
    const dir=t.endpoint.direction;
    if(firstHead?.axis==='pitch'&&firstHead.joint_sign!==Math.sign(t.pose.pitch)||!Object.hasOwn(symbolicPose,dir))
     fail('DESIGN','头部姿态和物理方向不一致',{task:t.name,endpoint:t.endpoint,pose:t.pose});
    if(!intent.requirements.some(r=>r.predicate==='arrival_target'&&r.tasks?.includes(t.name)&&r.endpoint?.direction===dir))
     intent.requirements.push({origin:'system_design',predicate:'arrival_target',parts:['head'],tasks:[t.name],endpoint:t.endpoint});
    delete t.endpoint;
   }
  }
  const poseAxes=only(t.pose,['upper','lower'])?Object.values(t.pose):[];
  const direction=typeof t.pose==='string'?t.pose:only(t.pose,['direction'])?t.pose.direction:
   poseAxes.length&&poseAxes.every(a=>a===poseAxes[0])?poseAxes[0]:null;
  if(t.tool==='move'&&subjects(t).length&&subjects(t).every(p=>p.endsWith('_arm'))&&Object.hasOwn(PHYSICAL,direction)){
   if(t.direction!==undefined&&t.direction!==direction)
    fail('DESIGN','手臂姿态和物理方向冲突',{task:t.name,pose:t.pose,direction:t.direction});
   log.push({rule:'bailian-actual-arm-solver-direction-1',task:t.name,before:t.pose,direction,semantic_change:false});
   t.direction=direction;delete t.pose;
   if(!intent.requirements.some(r=>r.predicate==='direction'&&r.tasks?.includes(t.name)&&r.direction===t.direction))
    intent.requirements.push({origin:'system_design',predicate:'direction',parts:subjects(t),tasks:[t.name],direction:t.direction});
  }
 }
 for(const r of intent.requirements){
  const endpoint=r.endpoint,lanes=parts(r.parts);
  if(r.predicate==='arrival_target'&&lanes.length&&lanes.every(p=>p.endsWith('_arm'))&&
     only(endpoint,['kind','axes'])&&endpoint.kind==='position_direction'&&
     only(endpoint.axes,['horizontal','vertical'])&&Object.keys(endpoint.axes).length===1){
   const direction=endpoint.axes.horizontal??endpoint.axes.vertical;
   const supported=endpoint.axes.horizontal!==undefined?['outward','inward','left','right']:['up','down'];
   if(supported.includes(direction)){
    r.endpoint={kind:'direction',direction};
    log.push({rule:'bailian-cartesian-arrival-direction-1',before:endpoint,after:r.endpoint,semantic_change:false});
   }
  }
  if(r.predicate==='hold'&&r.parts?.length===1&&r.parts[0]==='all'&&collective&&
     nodes.some(t=>t.name===collective.scope?.from?.task&&t.part==='all'&&t.tool==='hold'))r.parts=bodyAndEyes;
  if(r.predicate==='eye_direction')r.direction=eyeDirection(r.direction);
  if(['eyelid_level','smile_level'].includes(r.predicate)&&Number.isFinite(r.level)&&
     (r.value===undefined||r.value===r.level)&&(r.unit===undefined||r.unit==='normalized')){
   r.value=r.level;r.unit='normalized';delete r.level;
  }
  if(r.predicate==='direction'&&r.parts?.length===1&&r.parts[0]==='head'&&firstHead?.axis==='roll'&&
     headMoves.length&&headMoves.slice(1).every(t=>t.pose?.roll===0)&&
     (!r.tasks?.length||r.tasks.length===1&&r.tasks[0]===headMoves[0].name)&&
     r.direction===(firstHead.joint_sign<0?'right':'left')&&r.axis===undefined&&
     only(r,[...sourceKeys,'predicate','parts','tasks','direction'])){
   r.predicate='arrival_target';r.tasks=[headMoves[0].name];
   r.endpoint={kind:'angle_direction',axes:{roll:firstHead.joint_sign<0?'negative':'positive'}};delete r.direction;
  }
  if(!only(r,[...sourceKeys,'predicate','parts','tasks','value','unit','direction'])||r.tasks?.length!==1||
     nodes.filter(t=>t.name===r.tasks[0]).length!==1)continue;
  const t=nodes.find(t=>t.name===r.tasks[0]);
  const expressionKind={eyelid_level:'eyelid',smile_level:'smile'}[r.predicate];
  if(expressionKind&&t.kind===expressionKind&&r.unit===undefined&&Number.isFinite(r.value)&&r.value===t.level&&
     parts(r.parts).length&&parts(r.parts).every(p=>subjects(t).includes(p))){
   r.unit='normalized';
   log.push({rule:'bailian-measured-eye-level-unit-1',task:t.name,semantic_change:false});
  }
  if(r.predicate==='move')r.predicate='moves';
  if(r.predicate==='moves'&&r.direction===undefined&&r.unit===undefined&&Object.hasOwn(PHYSICAL,r.value)&&
     subjects(t).length&&subjects(t).every(p=>p.endsWith('_arm'))&&parts(r.parts).every(p=>subjects(t).includes(p))){
   const before=r.value;r.direction=before;delete r.value;
   log.push({rule:'bailian-physical-direction-value-alias-1',task:t.name,before,semantic_change:false});
  }
  if(r.predicate==='moves'&&Object.hasOwn(PHYSICAL,r.direction)&&subjects(t).length&&
     subjects(t).every(p=>p.endsWith('_arm'))&&parts(r.parts).length&&parts(r.parts).every(p=>subjects(t).includes(p)))
   r.predicate='direction';
  if(r.predicate==='gaze'&&(t.kind??t.tool)==='gaze')r.predicate='eye_direction';
  if(r.predicate==='eye_direction'&&r.direction===undefined&&(t.kind??t.tool)==='gaze'&&isEye(t))r.direction=t.direction;
  if(['blink','blink_count'].includes(r.predicate)&&(t.kind??t.tool)==='blink'&&
     (r.value===undefined||r.value===t.cycles)&&Number.isInteger(t.cycles)&&(r.unit===undefined||['count','cycles'].includes(r.unit))){
   r.predicate='blink_count';r.value=t.cycles;r.unit='count';
  }
  if(r.predicate==='hold'&&r.value===undefined&&Number.isFinite(t.hold_s??(t.tool==='hold'?t.duration_s:undefined))){
   if(r.unit===undefined||r.unit==='seconds'){r.value=t.hold_s??t.duration_s;r.unit='seconds';}
  }
 }
 for(const d of directions){
  const first=d.parts.map(part=>nodes.find(t=>t.tool==='move'&&subjects(t).includes(part)));
  if(first.some(t=>!t))continue;
  for(const t of new Set(first)){
   const affected=subjects(t).filter(p=>d.parts.includes(p));
   if(intent.requirements.some(r=>r.predicate==='direction'&&r.direction==='outward'&&r.tasks?.includes(t.name)&&
      affected.every(p=>parts(r.parts).includes(p))))continue;
   intent.requirements.push({origin:'user_explicit',quote:d.quote,predicate:'direction',parts:affected,tasks:[t.name],direction:'outward'});
   log.push({rule:'bailian-explicit-arm-opening-proof-1',task:t.name,parts:affected,source:d.quote,semantic_change:false});
  }
 }
}
function bindEyeReopen(draft,log,{all,subjects,sameParts,reference}){
 const {plan,intent}=draft,nodes=all(plan);
 for(const t of nodes){
  if(t.kind!=='blink'||t.cycles!==0||!only(t,['name','part','kind','side','cycles','at','duration_s'])||
     intent.requirements.some(r=>r.predicate==='blink_count'&&r.tasks?.includes(t.name)))continue;
  const source=reference(t.at),prior=nodes.filter(p=>p.name===source?.task&&p.kind==='blink'&&
   (p.cycles??1)>0&&sameParts(subjects(t),subjects(p)));
  if(source?.event!=='motion_end'||!prior.length||!Number.isFinite(t.duration_s)||t.duration_s<=0)continue;
  const duration=t.duration_s;
  t.kind='eyelid';t.level=1;t.move_s=duration;
  delete t.cycles;delete t.duration_s;
  for(const copy of nodes.filter(p=>p!==t&&p.name===t.name&&p.kind==='blink'&&p.cycles===0&&
    only(p,['name','part','kind','side','cycles'])&&sameParts(subjects(t),subjects(p)))){
   copy.kind='eyelid';copy.level=1;delete copy.cycles;
  }
  log.push({rule:'bailian-reopen-after-completed-blink-1',task:t.name,source:source.task,duration_s:duration,semantic_change:false});
 }
}

function bindSharedAnnotations(draft,log,{all,parts,subjects,same,reference}){
 const shared=draft.intent.requirements.filter(r=>r.predicate==='return_together');
 if(shared.length!==1)return;
 const [r]=shared,source=reference(r.scope?.from);
 for(const t of all(draft.plan)){
  const lanes=subjects(t);
  if(t.return_together!==true||!lanes.length||!lanes.every(p=>parts(r.parts).includes(p))||
     !same(reference(t.at??t.start),source))continue;
  delete t.return_together;
  log.push({rule:'bailian-shared-return-redundant-annotation-1',task:t.name,source,semantic_change:false});
 }
}

function bindStandbyMacro(draft,log,{all,parts,same,sameParts,reference}){
 const {plan,intent}=draft,nodes=all(plan);
 const shared=intent.requirements.filter(r=>r.predicate==='return_together');
 if(shared.length!==1||!sameParts(parts(shared[0].parts),bodyAndEyes)||plan.end==='hold'||plan.end_scope)return;
 const [r]=shared;
 const macros=(plan.tasks||[]).filter(t=>t.part==='all'&&
  (t.tool==='return_together'||t.tool==='return'&&t.return_together===true)&&
  only(t,['name','part','tool','start','duration_s','return_together']));
 if(macros.length!==1)return;
 const [macro]=macros,source=reference(macro.start),declared=reference(r.scope?.from);
 if(source?.event!=='hold_end'||!source.task||nodes.filter(t=>t.name===source.task).length!==1||
    !Number.isFinite(macro.duration_s)||macro.duration_s<=0||macro.duration_s>20||
    nodes.some(t=>t!==macro&&['start','at','hold_until'].some(field=>reference(t[field])?.task===macro.name))||
    intent.requirements.some(x=>x.tasks?.includes(macro.name)||x.other_tasks?.includes(macro.name)||
     x!==r&&[x.scope?.from,x.scope?.to,x.source,x.from].some(v=>reference(v)?.task===macro.name)))return;
 if(!same(source,declared)&&!(declared?.task===macro.name&&declared.event==='motion_start'&&!declared.offset_s))return;
 r.scope={kind:'interval',from:source};
 draft[returnDuration]=macro.duration_s;
 plan.tasks=plan.tasks.filter(t=>t!==macro);
 log.push({rule:'bailian-shared-standby-macro-to-event-1',task:macro.name,from:source,duration_s:macro.duration_s,semantic_change:false});
}

module.exports={bind,bindEventAliases,splitStandbyGroup,bindEyeReopen,bindSharedAnnotations,bindStandbyMacro,returnDuration,eyeDirection};

