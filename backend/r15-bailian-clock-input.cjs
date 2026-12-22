'use strict';

const {isDeepStrictEqual:equal}=require('node:util');
const EyeClock=require('./r15-eye-clock.cjs');
const Events=require('./r15-events.cjs');
const {BODY,EYE}=require('./r15-measurement.cjs');
const list=x=>Array.isArray(x)?x:[];
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const owns=(x,fields)=>object(x)&&Object.keys(x).every(k=>fields.includes(k));
const parts=x=>[...new Set(list(x).flatMap(p=>p==='arms'?BODY.slice(0,2):['eyes','both_eyes'].includes(p)?EYE.slice(0,2):[p]))];
const subjects=t=>t.side?parts([t.side==='both'?'eyes':t.side+'_eye']):parts([t.part]);
const isEye=t=>!!t.side||!!t.part&&EYE.includes(t.part);
const sameParts=(a,b)=>equal(parts(a).sort(),parts(b).sort());
const kind=k=>({start:'motion_start',at:'motion_start',end:'motion_end',arrival_target:'arrival'})[k]||k;
const direction=d=>typeof d==='string'&&d.startsWith('robot_')?d.slice(6):d;
const fail=(code,message,details)=>require('./r15-contract.cjs').fail(code,message,details);
const anchor=(task,event='arrival')=>({task,event});
const same=(a,b)=>!!a&&!!b&&a.task===b.task&&a.event===b.event&&(a.offset_s??0)===(b.offset_s??0)&&a.at_s===b.at_s;
const without=(r,fields)=>Object.fromEntries(Object.entries(r).filter(([key])=>!fields.includes(key)));
const all=plan=>[...list(plan.tasks),...list(plan.eyes)].filter(object);

function reference(raw){
 if(raw==='start')return {at_s:0};
 if(typeof raw==='string'){
  const pair=raw.includes(':')?raw.split(/:(.*)/s).slice(0,2).reverse():raw.match(/^(.*)\.([a-z_]+)$/)?.slice(1);
  if(!pair||!pair[0]||!Events.KINDS.includes(kind(pair[1])))return null;
  return anchor(pair[0],kind(pair[1]));
 }
 if(!owns(raw,['task','after','event','at_s','offset_s','side'])||raw.task&&raw.after&&raw.task!==raw.after||
    raw.offset_s!==undefined&&(!Number.isFinite(raw.offset_s)||raw.offset_s<0))return null;
 const name=raw.task??raw.after,offset=raw.offset_s===undefined?{}:{offset_s:raw.offset_s};
 if(!name)return Number.isFinite(raw.at_s)&&raw.at_s>=0&&raw.event===undefined?{at_s:raw.at_s,...offset}:null;
 if(typeof name!=='string'||raw.at_s!==undefined||raw.side!==undefined&&!['left','right','both'].includes(raw.side))return null;
 const event=kind(raw.event??(raw.after?'motion_end':'motion_start'));
 if(!Events.KINDS.includes(event))return null;
 return {...anchor(raw.side&&raw.side!=='both'?raw.side+'_eye.'+name:name,event),...offset};
}

function eventTable(plan,log){
 const entries=all(plan).filter(t=>typeof t.name==='string'&&t.name.length);
 const named=new Map();
 for(const task of entries){
  if(!named.has(task.name))named.set(task.name,[]);
  named.get(task.name).push(task);
 }
 for(const [name,items] of named){
  if(items.length!==2||!items.every(t=>t.kind&&['left','right'].includes(t.side))||items[0].side===items[1].side)continue;
  for(const task of items){
   const next=name+'_'+task.side;
   if(named.has(next)||entries.some(t=>t.name===next))continue;
   task.name=next;
   log.push({rule:'bailian-track-qualified-name-1',before:name,after:next,part:subjects(task),semantic_change:false});
  }
 }
 function resolve(name,scope=[]){
  const qualified=name.match(/^(head|left_arm|right_arm|left_eye|right_eye)\.(.+)$/s);
  const id=qualified?.[2]??name;
  const candidates=entries.filter(t=>t.name===id||named.get(id)?.includes(t));
  const lanes=qualified?[qualified[1]]:candidates.length>1?scope:[];
  const matches=lanes.length?candidates.filter(t=>lanes.some(p=>subjects(t).includes(p))):candidates;
  if(matches.length>1)fail('REFERENCE','事件引用有多个同名动作', {reference:name,parts:lanes,candidates:matches.map(t=>({name:t.name,parts:subjects(t)}))});
  return matches[0]?.name??name;
 }
 const bindRef=(ref,scope)=>ref?.task?{...ref,task:resolve(ref.task,scope)}:ref;
 return {entries,resolve,bindRef};
}

function normalizeStarts(plan,table,log){
 for(const t of table.entries){
  const eye=isEye(t), field=eye?'at':'start';
  const others=[eye?'start':'at','starts_at','starts_at_event'].filter(k=>t[k]!==undefined);
  const authored=[field,...others].filter(k=>t[k]!==undefined);
  if(!authored.length)continue;
  const refs=authored.map(key=>table.bindRef(reference(t[key])));
  if(refs.some(r=>!r))continue;
  if(refs.some(r=>!same(r,refs[0])))fail('TIME','同一动作写了两个不同的启动点',{task:t.name,fields:authored.map((key,i)=>({key,value:refs[i]}))});
  const {task,...rest}=refs[0];
  const canonical=task?{[eye?'task':'after']:task,...rest}:rest;
  if(!others.length&&equal(t[field],canonical))continue;
  const before=Object.fromEntries(authored.map(k=>[k,t[k]]));
  for(const key of others)delete t[key];
  t[field]=canonical;
  log.push({rule:'bailian-timeline-reference-1',task:t.name,before,after:canonical,semantic_change:false});
 }
}

function bindStartRequirements(requirements,table,log){
 const derived=[];
 for(const r of requirements){
  const temporal=owns(r.temporal_relation,['after'])?r.temporal_relation.after:undefined;
  const alias=r.predicate==='start_after';
  if(!temporal&&!alias||r.predicate==='return_together'||!alias&&r.source!==undefined)continue;
  const ref=table.bindRef(reference(temporal??r.source));
  const tasks=table.entries.filter(t=>r.tasks?.length?r.tasks.includes(t.name):
   subjects(t).length&&sameParts(subjects(t),r.parts));
  if(!ref?.task||tasks.length!==1)continue;
  const [t]=tasks,eye=isEye(t),key=eye?'at':'start',existing=reference(t[key]);
  if(existing&&!same(existing,ref))fail('TIME','动作表与先后要求的触发点冲突',{task:t.name,actual:existing,required:ref});
  const {task,...rest}=ref;
  t[key]??={...rest,[eye?'task':'after']:task};
  if(r.value!==undefined&&alias&&r.value!==(ref.offset_s??0))
   fail('TIME','启动偏移与事件要求冲突',{task:t.name,actual:r.value,required:ref});
  const start={...without(r,['id','source','temporal_relation','endpoint','direction','axis','scope','other_tasks','value','unit']),
   predicate:'starts_at',tasks:[t.name]};
  if(alias)Object.assign(r,{predicate:'starts_at',tasks:[t.name]});
  else derived.push(start);
  delete r.temporal_relation;
  delete r.source;
  log.push({rule:'bailian-timeline-start-from-source-1',task:t.name,trigger:ref,semantic_change:false});
 }
 requirements.push(...derived);
}

function explicitReturn(r,table){
 const scope=r.scope;
 if(scope?.task&&(typeof scope.from!=='string'||!Events.KINDS.includes(kind(scope.from))))
  fail('REFERENCE','共同回位的范围重复给出任务，请确认两个写法是否一致',{scope,allowed_fix:GUIDE});
 if(scope&&!owns(scope,['kind','from','task','to'])||scope?.to||scope?.kind!==undefined&&scope.kind!=='interval')
  fail('TIME','共同回位只声明开始事件',{scope,allowed_fix:'Keep the shared return start; put any separate end requirement on the actual finishing event.'});
 const shortlist=[scope?.from,r.from,r.source,r.start_at_event,r.trigger,r.temporal_relation?.after].filter(v=>v!==undefined);
 const refs=shortlist.map(raw=>{
  if(typeof raw==='string'&&Events.KINDS.includes(kind(raw)))return scope?.task?anchor(scope.task,kind(raw)):{event:kind(raw)};
  return reference(raw);
 }).map(ref=>table.bindRef(ref));
 if(refs.some(r=>!r||r.at_s!==undefined)||r.temporal_relation&&!owns(r.temporal_relation,['after']))
  fail('REFERENCE','共同回位的事件引用不能识别',{references:shortlist,allowed_fix:GUIDE});
 const concrete=refs.find(r=>r.task),phase=kind(r.trigger_event);
 if(refs.some(r=>concrete&&r.task&&!same(r,concrete))||new Set([...refs.map(r=>r.event),...(phase?[phase]:[])]).size>1)
  fail('TIME','共同回位声明了不同的时间或事件',{references:refs,trigger_event:r.trigger_event});
 return concrete??(refs[0]||phase?{event:refs[0]?.event??phase}:null);
}

function bindReturn(draft,table,log){
 const intents=draft.intent.requirements;
 const returns=intents.filter(r=>r.predicate==='return_together');
 if(!returns.length)return;
 if(returns.length!==1)fail('TIME','共同回位应只有一个参与组和启动事件',{requirements:returns,allowed_fix:GUIDE});
 const [r]=returns,modes=['return','return_together'].filter(key=>draft.plan[key]!==undefined);
 const declarations=[r,...modes.map(key=>draft.plan[key])];
 if(declarations.some(d=>!object(d)||d.parts!==undefined&&!sameParts(d.parts,r.parts)))
  fail('TIME','共同回位声明的参与部位冲突',{declarations});
 const refs=declarations.map(d=>explicitReturn(d,table)).filter(Boolean);
 const concrete=refs.find(v=>v.task);
 const phase=refs[0]?.event;
 if(refs.some(a=>a.event!==phase||a.task&&concrete&&!same(a,concrete)))
  fail('TIME','共同回位声明指向了不同的事件',{references:refs,allowed_fix:GUIDE});
 const held=table.entries.filter(t=>t.tool==='hold'&&intents.some(q=>q.predicate==='hold'&&q.tasks?.includes(t.name)));
 const authored=Array.isArray(r.tasks)?r.tasks.map(name=>table.entries.find(t=>t.name===name)):[];
 const anchors=authored.map(t=>t&&reference(t.side?t.at:t.start));
 const sameAuthored=anchors[0]?.event===phase&&anchors.every(a=>same(a,anchors[0]));
 const source=concrete??(phase&&held.length===1?anchor(held[0].name,phase):null)??(sameAuthored?anchors[0]:null);
 if(phase&&!source)fail('REFERENCE','只写了回位阶段，未能唯一确定是哪一段动作结束',{phase,candidates:held.map(t=>t.name),allowed_fix:GUIDE});
 const before=structuredClone(r);
 if(source)r.scope={kind:'interval',from:source};
 for(const key of ['from','source','start_at_event','trigger','temporal_relation','trigger_event'])delete r[key];
 for(const key of modes){
  if(!owns(draft.plan[key],['parts','scope','from','source','start_at_event','trigger','temporal_relation','trigger_event','operation'])||
     draft.plan[key].operation!==undefined&&draft.plan[key].operation!=='return_together')
   fail('FORMAT','共同回位附带未能识别的字段',{path:'plan.'+key,received:draft.plan[key]});
  delete draft.plan[key];
 }
 if(modes.length||!equal(before,r))log.push({rule:'bailian-shared-return-reference-1',before,after:r,semantic_change:false});
}

function simpleArrivalAliases(r){
 const ep=r.endpoint,lanes=parts(r.parts),eye=lanes.length&&lanes.every(p=>EYE.includes(p));
 if(r.predicate==='gaze_target'&&eye&&owns(ep,['kind','direction','region'])&&
    (ep.kind==='direction'&&ep.direction||ep.kind==='direction_region'&&ep.region&&(!ep.direction||ep.direction===ep.region))){
  r.predicate='arrival_target';r.endpoint={kind:'direction',direction:direction(ep.direction??ep.region)};
 }else if(r.predicate==='arrival_target'&&eye&&owns(ep,['kind','direction','event'])&&['direction','direction_region'].includes(ep.kind)){
  r.endpoint={...ep,kind:'direction',direction:direction(ep.direction)};
 }else if(r.predicate==='arrival_target'&&lanes.length===1&&lanes[0]==='head'&&
    owns(ep,['kind','axes'])&&ep.kind==='angle_direction'&&owns(ep.axes,['yaw','pitch','roll'])){
  if(Object.values(ep.axes).every(v=>['negative','positive','neutral'].includes(v))){
   r.endpoint={kind:'angle_direction',axes:Object.fromEntries(Object.entries(ep.axes).map(([axis,value])=>
    [axis==='yaw'?'heading':axis==='pitch'?'elevation':'roll',axis==='pitch'?({positive:'negative',negative:'positive'}[value]??value):value]))};
  }else if(Object.keys(ep.axes).length===1&&Object.values(ep.axes).every(value=>Number.isFinite(value)&&Math.abs(value)<=1)){
   [[r.axis,r.value]]=Object.entries(ep.axes);
   r.predicate='target';r.unit='normalized';delete r.endpoint;
  }
 }else if(r.predicate==='blink'&&eye&&['count','cycles'].includes(r.unit)){
  r.predicate='blink_count';r.unit='count';
 }else if(r.predicate==='eyelid_state'&&eye&&r.unit==='level'){
  r.predicate='eyelid_level';r.unit='normalized';
 }
}


function bindUntargetedMeasurements(requirements,table,log,{typedTarget=false}={}){
 const kinds=new Map([['arrival_target','gaze'],['target',null],['eye_direction','gaze'],['eyelid_level','eyelid'],['smile_level','smile'],['blink_count','blink']]);
 if(typedTarget)kinds.set('direction',null);
 for(const r of requirements){
  if(r.tasks!==undefined||r.scope||r.endpoint?.event==='group_end'||!kinds.has(r.predicate)||!parts(r.parts).length)continue;
  const selected=parts(r.parts).map(part=>table.entries.filter(t=>{
   if(!subjects(t).includes(part))return false;
   return EYE.includes(part)?(t.kind??t.tool)===kinds.get(r.predicate):
    (!typedTarget||t.tool!=='hold')&&(t.part===part||t.part==='arms');
  }));
  if(!selected.every(rows=>rows.length===1&&typeof rows[0].name==='string'))continue;
  r.tasks=[...new Set(selected.flat().map(t=>t.name))];
  log.push({rule:'bailian-unique-authored-arrival-subject-1',predicate:r.predicate,tasks:r.tasks,semantic_change:false});
 }
}

function bind(draft,log,{actionRegistry=false,milestones=false,motionProtocol=false,directionCheck=false,typedTarget=false,text}={}){
 const {plan,intent}=draft;
 if(!intent.requirements.every(object)||!all(plan).length)return;
 if(typedTarget){
  const typed=require('./r15-bailian-typed-target.cjs');
  typed.bindEventAliases(draft,log,all(plan),{reference});
  typed.splitStandbyGroup(draft,log,{all,parts,same,reference});
  typed.bind(draft,text,log,{all,isEye,parts,subjects});
 }
 // Route in authored order before indexing. Split mixed arrays without
 // reordering the events of a lane when an equivalent duplicate is present.
 const needsRouting=list(plan.tasks).some(t=>!!t?.side);
 if(!actionRegistry&&needsRouting&&list(plan.eyes).length){
  const mixed=list(plan.tasks).filter(t=>t?.side);
  const duplicated=list(plan.eyes).filter(t=>mixed.some(m=>typeof m.name==='string'&&m.name===t?.name&&equal(m,t)));
  if(duplicated.length===plan.eyes.length){
   plan.eyes=[];
   log.push({rule:'bailian-identical-eye-lane-copy-1',tasks:duplicated.map(t=>t.name),semantic_change:false});
  }
 }
 for(const t of all(plan)){
  if((t.kind??t.tool)!=='blink'||!Number.isFinite(t.duration_s)||t.duration_s<=0||t.timing!==undefined)continue;
  const cycles=t.cycles??1;
  if(!Number.isInteger(cycles)||cycles<1||cycles>12)continue;
  const profile=require('./r15-execute.cjs').EYE_PROFILE.default;
  const expected=require('./r15-blink-cadence.cjs').length({cycles,...profile});
  t.timing=Object.fromEntries(Object.entries(profile).map(([key,value])=>[key,value*t.duration_s/expected]));
  log.push({rule:'bailian-blink-total-to-cadence-1',task:t.name,duration_s:t.duration_s,timing:t.timing,semantic_change:false});
  delete t.duration_s;
 }
 const protocol=motionProtocol?require('./r15-bailian-motion-protocol.cjs'):null;
 if(protocol)protocol.partsAliases(plan,log);
 const aliases=milestones?require('./r15-bailian-event-shorthands.cjs'):null;
 if(aliases)aliases.normalizeEyes(plan,log,{isEye,all});
 const registry=actionRegistry?require('./r15-bailian-action-registry.cjs'):null;
 if(registry){
  normalizeStarts(plan,{entries:all(plan),bindRef:ref=>ref},log);
  const typed=typedTarget?require('./r15-bailian-typed-target.cjs'):null;
  typed?.bindSharedAnnotations(draft,log,{all,parts,subjects,same,reference});
  typed?.bindEyeReopen(draft,log,{all,subjects,sameParts,reference});
  registry.mergeEyeCopies(plan,log,{same,reference});
  typed?.bindStandbyMacro(draft,log,{all,parts,same,sameParts,reference});
 }
 let table=eventTable(plan,log);
 normalizeStarts(plan,table,log);
 if(aliases){
  aliases.bind(draft,table,log,{reference,same,anchor,parts,subjects,isEye,sameParts,assignStart,dependsOnArrival,motionProtocol});
  table=eventTable(plan,log);
 }
 if(typedTarget){
  bindMeasuredHoldMarker(draft,table,log);
  bindDirectedStandby(draft,table,log);
 }
 for(const t of table.entries)if(t.kind==='gaze'&&direction(t.direction)!==t.direction){
  log.push({rule:'bailian-robot-frame-direction-alias-1',task:t.name,before:t.direction,after:direction(t.direction),semantic_change:false});
  t.direction=direction(t.direction);
 }
 if(protocol)protocol.bind(draft,table,log,{reference,parts,subjects,sameParts,directionCheck});
 for(const r of intent.requirements){
  const before=structuredClone(r);
  if(Array.isArray(r.tasks))r.tasks=r.tasks.map(name=>typeof name==='string'?table.resolve(name,parts(r.parts)):name);
  if(Array.isArray(r.other_tasks))r.other_tasks=r.other_tasks.map(name=>typeof name==='string'?table.resolve(name):name);
  if(actionRegistry&&Array.isArray(r.parts)&&r.parts.includes('both_eyes'))r.parts=parts(r.parts);
  simpleArrivalAliases(r);
  if(!equal(before,r))log.push({rule:'bailian-requirement-interface-alias-1',before,after:r,semantic_change:false});
 }
 bindUntargetedMeasurements(intent.requirements,table,log,{typedTarget});
 bindStartRequirements(intent.requirements,table,log);
 if(directionCheck)require('./r15-bailian-direction-check.cjs').bind(draft,table,text,log,{parts,subjects});
 bindReturn(draft,table,log);
 if(registry){
  normalizeHoldAndEdges(draft,table,log);
  const canonical=eventTable(plan,log);
  const broken=registry.diagnoseReferences(plan,{table:canonical,reference});
  const requirements=registry.diagnoseRequirements(intent.requirements,canonical,{reference,same,subjects,milestones});
  if(broken.length||requirements.length)fail(broken.length?'REFERENCE':'CONTRACT',
   '动作时间表存在需要定向修正的引用或要求',{diagnostics:[...broken,...requirements]});
 }
}


const timed=obj=>Number.isFinite(obj)&&obj>=0;
function phaseAt(t,field){
 return reference(t[field]);
}


function dependsOnArrival(task,earlier,nodes,seen=new Set()){
 if(seen.has(task))return false;
 seen.add(task);
 const ref=reference(task.start??task.at);
 if(!ref?.task)return false;
 if(ref.task===earlier.name)return ['arrival','hold_start','motion_end','hold_end'].includes(ref.event);
 const previous=nodes.find(t=>t.name===ref.task);
 return previous?dependsOnArrival(previous,earlier,nodes,seen):false;
}

function assignStart(t,ref){
 const {task,...rest}=ref,field=isEye(t)?'at':'start';
 t[field]={...rest,[isEye(t)?'task':'after']:task};
}

function normalizeHoldAndEdges(draft,table,log){
 const {requirements}=draft.intent;
 for(const r of requirements){
  if(['hold','holds','hold_s'].includes(r.predicate)){
   if(r.hold_s!==undefined){
    if(!timed(r.hold_s)||r.value!==undefined&&r.value!==r.hold_s||r.unit!==undefined&&r.unit!=='seconds')
     fail('TIME','停留要求中的秒数互相冲突',{requirement:r});
    r.value=r.hold_s;r.unit='seconds';delete r.hold_s;
   }
   if(timed(r.value)&&r.unit==='seconds')r.predicate='hold';
  }
  const explicit=r.predicate==='starts_at'&&r.first_event!==undefined&&r.other_tasks?.length===1&&Array.isArray(r.tasks)&&r.tasks.length;
  const before=r.predicate==='before'&&!r.scope&&r.tasks?.length===1&&r.other_tasks?.length===1;
  if(!explicit&&!before)continue;
  const predecessor=before?r.tasks[0]:r.other_tasks[0];
  const kinds=Events.KINDS;
  const ref=anchor(predecessor,kind(r.first_event??'hold_end'));
  const target=before?r.other_tasks:r.tasks;
  if(!kinds.includes(ref.event)||!table.entries.some(t=>t.name===predecessor))continue;
  const selected=target.map(name=>table.entries.find(t=>t.name===name));
  if(selected.some(t=>!t)||explicit&&(r.scope!==undefined||r.value!==undefined&&r.value!==0||r.unit!==undefined&&r.unit!=='seconds'))continue;
  if(explicit&&selected.some(t=>reference(t.start??t.at)&&!same(reference(t.start??t.at),ref)))
   fail('TIME','启动声明与动作表的实际触发冲突',{requirement:r,targets:selected.map(t=>({name:t.name,start:t.start??t.at})),expected:ref});
  for(const t of selected){
   if(t.start!==undefined||t.at!==undefined)continue;
   assignStart(t,ref);
   log.push({rule:'bailian-timeline-start-from-order-1',task:t.name,trigger:ref,semantic_change:false});
  }
  if(explicit){
   delete r.first_event;
   if(selected.length===1)continue;
   const rows=selected.map(t=>({...without(r,['id']),tasks:[t.name],parts:subjects(t)}));
   const index=requirements.indexOf(r);
   if(r.id)rows[0].id=r.id;
   // Keep iteration stable and append the derived rows only once.
   requirements[index]=rows.shift();
   requirements.push(...rows);
  }
 }
 const clock=draft.intent.requirements.find(r=>r.predicate==='return_together')?.scope?.from;
 if(clock)foldHoldClock(draft,table,clock,log);
}

function foldHoldClock(draft,table,from,log){
 const {plan,intent}=draft,clock=table.entries.find(t=>t.name===from.task);
 if(!clock||from.event!=='hold_end'||(from.offset_s??0)!==0)return;
 const returnGroup=intent.requirements.find(r=>r.predicate==='return_together');
 // A return macro has no movement of its own. It repeats the shared event.
 for(const t of list(plan.tasks)){
  if(t.part!=='all'||t.return_together!==true||!owns(t,['name','part','tool','start','return_together'])||
     t.tool!=='move'||!same(reference(t.start),from)||intent.requirements.some(r=>r.tasks?.includes(t.name)||r.other_tasks?.includes(t.name)))continue;
  plan.tasks=plan.tasks.filter(row=>row!==t);
  log.push({rule:'bailian-identical-shared-standby-macro-1',task:t.name,semantic_change:false});
 }
 if(clock.tool!=='hold'||!owns(clock,['name','part','tool','start','at','hold_s','duration_s']))return;
 const seconds=clock.hold_s??clock.duration_s;
 if(clock.hold_s!==undefined&&clock.duration_s!==undefined&&clock.duration_s!==seconds)
  fail('TIME','同一停留段的时长写法互相冲突',{task:clock.name,hold_s:clock.hold_s,duration_s:clock.duration_s});
 if(!isEye(clock)){
  if(clock.duration_s===undefined&&timed(seconds)){clock.duration_s=seconds;delete clock.hold_s;}
  return;
 }
 const trigger=reference(clock.at??clock.start),owner=table.entries.find(t=>t.name===trigger?.task);
 if(!owner||!isEye(owner)||!sameParts(subjects(owner),subjects(clock))||
    !['gaze','eyelid','smile'].includes(owner.kind??owner.tool)||!timed(seconds)||!['motion_start','arrival','hold_start'].includes(trigger.event)||
    (trigger.offset_s??0)!==0)return;
 const windows=intent.requirements.filter(r=>r.predicate==='hold'&&r.scope?.kind==='hold_window'&&
  owns(r.scope,['kind','tasks'])&&Array.isArray(r.scope.tasks)&&r.scope.tasks.includes(owner.name)&&sameParts(r.parts,returnGroup.parts));
 if(windows.length!==1)return;
 const [hold]=windows;
 const touched=hold.scope.tasks.map(name=>table.entries.find(t=>t.name===name));
 if(touched.some(t=>!t)||hold.value!==seconds||owner.hold_s!==undefined&&owner.hold_s!==seconds||owner.hold_until)
  fail('TIME','共同停留的动作来源或秒数冲突',{task:clock.name,owner:owner.name,value:seconds,requirement:hold});
 if(touched.some(t=>t!==owner&&!dependsOnArrival(owner,t,table.entries)))
  fail('TIME','共同停留需要一个在所有指定部位到位之后的事件',{task:clock.name,source:owner.name,participants:touched.map(t=>t.name),
   allowed_fix:'Use the last required arrival as the shared hold clock. Give it the exact hold_s, and point each return to its hold_end.'});
 for(const t of table.entries)for(const field of ['start','at','hold_until']){
  const ref=reference(t[field]);
  if(ref?.task!==clock.name)continue;
  if(ref.event!=='hold_end')fail('REFERENCE','合并停留时不能保留另一个人为阶段引用',{task:t.name,field,actual:t[field]});
  t[field]={...t[field],[field==='start'?'after':'task']:owner.name};
 }
 owner.hold_s=seconds;
 returnGroup.scope.from.task=owner.name;
 const basis=without(hold,['id','parts','scope','tasks','value','unit']);
 const stationary=parts(hold.parts).map(part=>({...basis,predicate:'stationary',parts:[part],
  scope:{kind:'interval',from:anchor(owner.name),to:anchor(owner.name,'hold_end')}}));
 intent.requirements.splice(intent.requirements.indexOf(hold),1,{...without(hold,['scope']),parts:subjects(owner),tasks:[owner.name]},...stationary);
 for(const field of ['tasks','eyes'])if(Array.isArray(plan[field]))plan[field]=plan[field].filter(t=>t!==clock);
 log.push({rule:'bailian-eye-hold-as-arrival-plateau-1',task:clock.name,owner:owner.name,hold_s:seconds});
}

function laterEyeArrival(last,earlier){
 if(![last,earlier].every(t=>t.side&&['gaze','eyelid','smile'].includes(t.kind)))return false;
 const a=last.at===undefined?{at_s:0}:reference(last.at),b=earlier.at===undefined?{at_s:0}:reference(earlier.at);
 if(!a||!b||!same({...a,offset_s:0},{...b,offset_s:0}))return false;
 return (a.offset_s??0)+(last.move_s??EyeClock.transition(last))>=
  (b.offset_s??0)+(earlier.move_s??EyeClock.transition(earlier));
}

function bindMeasuredHoldMarker(draft,table,log){
 const {intent:{requirements}}=draft;
 const shared=requirements.find(r=>r.predicate==='return_together');
 const end=reference(shared?.scope?.from);
 const clock=table.entries.find(t=>t.name===end?.task);
 if(end?.event!=='hold_end'||clock?.tool!=='none'||!timed(clock.duration_s)||
    !owns(clock,['name','part','tool','start','duration_s']))return;
 const hold=requirements.filter(r=>r.predicate==='hold'&&r.tasks?.length===1&&r.tasks[0]===clock.name&&
  r.unit==='seconds'&&r.value===clock.duration_s&&!r.scope&&sameParts(r.parts,shared.parts));
 if(hold.length!==1||requirements.some(r=>r!==hold[0]&&r!==shared&&r.tasks?.includes(clock.name)))return;
 const originalStart=reference(clock.start);
 const candidates=parts(shared.parts).map(p=>table.entries.findLast(t=>t!==clock&&subjects(t).includes(p)&&
  (isEye(t)?['gaze','eyelid','smile'].includes(t.kind):t.tool==='move')&&!same(reference(t.at??t.start),end)));
 if(candidates.some(t=>!t)||!candidates.some(t=>t.name===originalStart?.task))return;
 const depends=(t,other)=>t===other||dependsOnArrival(t,other,table.entries)||laterEyeArrival(t,other);
 const reached=candidates.filter(t=>candidates.every(other=>depends(t,other)));
 const source=reached.find(t=>t.name===originalStart.task)??reached[0];
 if(!source||!['motion_end','arrival'].includes(originalStart.event)||originalStart.offset_s||
    reached.some(t=>!depends(t,source)||!depends(source,t)))return;
 clock.tool='hold';
 clock.start={after:source.name,event:'arrival'};
 log.push({rule:'bailian-declared-dwell-after-latest-arrival-1',task:clock.name,before:originalStart,after:clock.start,
  participants:parts(hold[0].parts),duration_s:clock.duration_s,semantic_change:false});
}

function bindDirectedStandby(draft,table,log){
 const {plan,intent:{requirements}}=draft;
 if(plan.end==='hold'||plan.end_scope)return;
 const shared=requirements.find(r=>r.predicate==='return_together');
 const end=reference(shared?.scope?.from);
 if(end?.event!=='hold_end'||!table.entries.some(t=>t.name===end.task))return;
 for(const t of table.entries){
  const measured=requirements.filter(r=>r.predicate==='direction'&&r.tasks?.includes(t.name));
  if(t.tool!=='move'||t.pose!==undefined||t.direction!=='inward'||!same(reference(t.start),end)||
     !subjects(t).length||subjects(t).some(p=>!p.endsWith('_arm')||!parts(shared.parts).includes(p))||
     measured.some(r=>r.origin!=='system_design'||r.direction!=='inward')||
     requirements.some(r=>['target','arrival_target','arm_elevation','final_state'].includes(r.predicate)&&r.tasks?.includes(t.name)))continue;
  delete t.direction;t.pose={upper:0,lower:0};
  for(const row of measured)requirements.splice(requirements.indexOf(row),1);
  log.push({rule:'bailian-directed-standby-target-1',task:t.name,source:end,semantic_change:false});
 }
}

function holdInput(draft,body,eye,log,{actionRegistry=false,motionProtocol=false}={}){
 const {requirements}=draft.intent;
 const collective=requirements.find(r=>r.predicate==='return_together');
 const source=collective?.scope?.from;
 if(!source||source.event!=='hold_end')return;
 const all=[...body,...eye],clock=all.find(t=>t.name===source.task);
 if(!clock)return;
 const related=requirements.filter(r=>r.predicate==='hold'&&timed(r.value)&&r.unit==='seconds'&&!r.scope&&
  (r.tasks?.includes(clock.name)||!r.tasks?.length&&sameParts(r.parts,subjects(clock))||
   clock.tool==='hold'&&sameParts(r.parts,collective.parts)));
 if(!related.length)return;
 if(new Set(related.map(r=>r.value)).size>1)
  fail('TIME','同一停留事件写了不同秒数',{task:clock.name,values:related.map(r=>r.value)});
 const [hold]=related;
 const grouped=clock.tool==='hold'&&parts(hold.parts).length>1;
 const field=clock.tool==='hold'?'duration_s':'hold_s';
 if(clock.kind==='blink'||clock.hold_until||clock[field]!==undefined&&clock[field]!==hold.value)
  fail('TIME','动作表与明确的停留时长冲突',{task:clock.name,field,actual:clock[field],expected_s:hold.value});
 if(clock[field]===undefined){
  clock[field]=hold.value;
  log.push({rule:'bailian-timeline-bind-hold-seconds-1',task:clock.name,field,seconds:hold.value,semantic_change:false});
 }
 if(!grouped){
  if(motionProtocol&&parts(hold.parts).some(p=>!subjects(clock).includes(p)))
   require('./r15-bailian-motion-protocol.cjs').bindHoldParticipants(requirements,related,clock,all,source,log,{parts,subjects,reference,same,dependsOnArrival,anchor});
  if(!hold.tasks?.length)hold.tasks=[clock.name];
  return;
 }
 const selected=Array.isArray(hold.tasks)&&hold.tasks.some(name=>name!==clock.name)?
  hold.tasks.filter(name=>name!==clock.name).map(name=>all.find(t=>t.name===name)):
  parts(hold.parts).map(p=>all.findLast(t=>t!==clock&&subjects(t).includes(p)&&t.tool!=='hold'&&
   !same(phaseAt(t,t.side?'at':'start'),source)));
 if(!selected.length||selected.some(t=>!t))fail('REFERENCE','共同停留引用了不存在的到位动作',{requirement:hold});
 const arrivals=[...new Set(selected)];
 if(parts(hold.parts).some(p=>!arrivals.some(t=>subjects(t).includes(p))))
  fail('REFERENCE','共同停留缺少部分部位的到位事件',{parts:hold.parts,tasks:arrivals.map(t=>t.name)});
 if(actionRegistry&&clock.start===undefined){
  const latest=arrivals.find(t=>arrivals.every(other=>t===other||dependsOnArrival(t,other,all)||
   motionProtocol&&laterEyeArrival(t,other)));
  if(!latest)fail('TIME','共同停留没有可验证的到位起点',{task:clock.name,arrivals:arrivals.map(t=>t.name),
   allowed_fix:'Start the hold after the latest required arrival. Then bind every return to the hold end.'});
  clock.start={after:latest.name,event:'arrival'};
  log.push({rule:'bailian-group-hold-after-ordered-arrivals-1',task:clock.name,start:clock.start,semantic_change:false});
 }
 const start=phaseAt(clock,'start'),basis=arrivals.find(t=>t.name===start?.task);
 // If the model used the start of one of the requested arrivals as the
 // shared hold trigger, recover the corresponding arrival only when it is
 // the latest observable arrival. Other orderings are checked after build.
 if(basis&&start.event==='motion_start'&&(start.offset_s??0)===0){
  const locks=requirements.filter(r=>['starts_at','starts_at_event'].includes(r.predicate)&&r.tasks?.includes(clock.name));
  if(locks.length)fail('TIME','全组停留需等待到位，但停留起点已单独锁定',{task:clock.name,trigger:start});
  const eyeStart=t=>t.at===undefined?{at_s:0}:phaseAt(t,'at');
  const peers=isEye(basis)?arrivals.filter(t=>isEye(t)&&t!==basis&&same(eyeStart(t),eyeStart(basis))):[];
  const latest=[basis,...peers].sort((a,b)=>(b.move_s??EyeClock.transition(b))-(a.move_s??EyeClock.transition(a)))[0];
  clock.start={after:latest.name,event:'arrival'};
  log.push({rule:'bailian-group-hold-at-arrival-1',task:clock.name,before:start,after:clock.start,semantic_change:false});
 }
 const interval={kind:'interval',from:anchor(clock.name,'motion_start'),to:anchor(clock.name,'hold_end')};
 for(const r of related){
  const {id,parts:original,tasks,value,unit,...basis}=r;
  const checks=[{...r,tasks:[clock.name],parts:subjects(clock)},...parts(original).map(part=>({
   ...basis,predicate:'stationary',parts:[part],scope:interval
  })),...arrivals.map(t=>({...basis,predicate:'before',parts:subjects(t),tasks:[t.name],other_tasks:[clock.name],first_event:'arrival'}))];
  requirements.splice(requirements.indexOf(r),1,...checks);
  log.push({rule:'bailian-group-hold-measured-on-each-track-1',task:clock.name,seconds:hold.value,arrivals:arrivals.map(t=>t.name),semantic_change:false});
 }
}

function checkUnbound(draft){
 const declarations=draft.intent.requirements.filter(r=>r.predicate==='return_together');
 if(!declarations.length)return;
 const requested=declarations.flatMap(r=>parts(r.parts));
 const relevant=all(draft.plan).filter(t=>subjects(t).some(p=>requested.includes(p)));
 fail('TIME','无法把所有指定部位绑定到同一个回位事件',{
  path:'intent.requirements.return_together',declarations,tracks:relevant.map(t=>({name:t.name,parts:subjects(t),start:t.start??t.at,
   hold_s:t.hold_s,duration_s:t.duration_s})),allowed_fix:GUIDE});
}

const GUIDE='给每段动作一个真实名称。身体 start:{after:"任务名",event:"arrival"}，眼部 at:{task:"任务名",event:"arrival"}。眨完用 motion_end。到位停留用 hold_s。一起回位只写一个 return_together，填写参与部位及真正触发回位的 scope:{kind:"interval",from:{task:"触发任务名",event:"hold_end"}}。触发可来自手臂、头、视线、眼睑或笑眼。程序从这个事件安排并实测回位，已有回位段须引用同一事件。';

module.exports={bind,holdInput,checkUnbound,GUIDE};

