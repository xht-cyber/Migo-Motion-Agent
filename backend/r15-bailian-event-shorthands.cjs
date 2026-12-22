'use strict';

const list=value=>Array.isArray(value)?value:[];
const only=(row,keys)=>row&&Object.keys(row).every(key=>keys.includes(key));
const fail=(code,message,details)=>require('./r15-contract.cjs').fail(code,message,details);
const phases=['motion_start','arrival','hold_start','hold_end','motion_end'];
const timed=value=>Number.isFinite(value)&&value>=0;
const BODY=['left_arm','right_arm','head'];
const ALL=[...BODY,'left_eye','right_eye'];

function normalizeEyes(plan,log,{isEye,all}){
 for(const t of all(plan)){
  if(!isEye(t))continue;
  const shortcut=t.kind??t.tool;
  if(!['open','close','closed'].includes(shortcut))continue;
  const level=shortcut==='open'?1:0;
  if(t.kind!==undefined&&t.tool!==undefined&&t.kind!==t.tool||t.level!==undefined&&t.level!==level||t.duration_s!==undefined&&t.move_s!==undefined&&t.move_s!==t.duration_s)
   fail('EYE','眼睑动作的开合值或移动时长有冲突',{task:t.name,level:t.level,duration_s:t.duration_s,move_s:t.move_s});
  const before=structuredClone(t);
  t.kind='eyelid';t.level=level;
  if(t.tool!==undefined)delete t.tool;
  if(t.duration_s!==undefined){t.move_s=t.duration_s;delete t.duration_s;}
  log.push({rule:'bailian-eyelid-state-tool-alias-1',task:t.name,before,after:t,semantic_change:false});
 }
}

function resolveMilestones(draft,nodes,log,{reference,anchor}){
 const markers=nodes.filter(t=>t.tool==='stationary'&&only(t,['name','part','tool','start','at'])&&reference(t.start??t.at)?.task);
 if(!markers.length)return;
 const aliases=new Map(markers.map(t=>[t.name,reference(t.start??t.at)]));
 function resolve(ref,seen=new Set()){
  if(!ref||!aliases.has(ref.task))return ref;
  if(seen.has(ref.task))fail('REFERENCE','时间标记相互依赖，无法确定到位',{task:ref.task,depends_on:[...seen]});
  if(!phases.includes(ref.event))return ref;
  const base=aliases.get(ref.task),offset=(base.offset_s??0)+(ref.offset_s??0);
  return resolve({...anchor(base.task,base.event),...(offset?{offset_s:offset}:{})},new Set(seen).add(ref.task));
 }
 const {plan,intent}=draft;
 for(const t of nodes)for(const field of ['start','at','hold_until']){
  const before=reference(t[field]);
  if(!aliases.has(before?.task))continue;
  const {task,...rest}=resolve(before);
  t[field]={[field==='start'?'after':'task']:task,...rest};
 }
 for(const r of intent.requirements){
  for(const field of ['from','to'])if(aliases.has(r.scope?.[field]?.task))
   r.scope[field]=resolve(reference(r.scope[field]));
 }
 const keeps=aliasesForOtherReferences(intent.requirements);
 const removed=new Set(markers.filter(t=>!keeps.has(t.name)));
 // Only resolved placeholders disappear. Actions with a target or duration
 // never qualify as aliases and continue through the normal compiler.
 for(const field of ['tasks','eyes'])if(Array.isArray(plan[field]))plan[field]=plan[field].filter(t=>!removed.has(t));
 log.push({rule:'bailian-timeline-milestone-alias-1',aliases:[...removed].map(t=>({name:t.name,trigger:resolve(aliases.get(t.name))})),semantic_change:false});
 return removed;
}

function aliasesForOtherReferences(requirements){
 return new Set(requirements.flatMap(r=>[...list(r.tasks),...list(r.other_tasks),r.source?.task,r.temporal_relation?.after]));
}

function addStandbyGroup(draft,table,log,api){
 const {plan,intent}=draft,{reference,parts,subjects,sameParts}=api;
 const requirements=intent.requirements;
 for(const macro of list(plan.tasks)){
  if(macro.part!=='all'||!['move','return'].includes(macro.tool)||
     !only(macro,['name','part','tool','start','at','pose','return_together']))continue;
  const goal=macro.pose;
  if(goal!==undefined&&(!goal||!Object.keys(goal).length||!only(goal,BODY)||Object.entries(goal).some(([part,pose])=>
     !only(pose,require('./r15-action-shapes.cjs').legalAxes(part))||!Object.keys(pose).length||Object.values(pose).some(value=>value!==0))))continue;
  const source=reference(macro.start??macro.at);
  if(!source?.task||source.event!=='hold_end'||aliasesForOtherReferences(requirements).has(macro.name))continue;
  const prior=requirements.find(r=>r.predicate==='return_together');
  if(prior){
   const from=reference(prior.scope?.from??prior.source);
   if(!sameParts(prior.parts,ALL)||!api.same(source,from))continue;
  }else{
   const shared=requirements.find(r=>r.predicate==='starts_at'&&r.first_event==='hold_end'&&
    r.tasks?.length===1&&r.tasks[0]===source.task&&sameParts(r.parts,ALL));
   if(!shared)continue;
   const {first_event,tasks,...basis}=shared;
   requirements[requirements.indexOf(shared)]={...basis,predicate:'return_together',scope:{kind:'interval',from:source}};
  }
  plan.tasks=plan.tasks.filter(t=>t!==macro);
  log.push({rule:'bailian-named-standby-group-1',task:macro.name,trigger:source,semantic_change:false});
 }
 for(const clock of list(plan.tasks)){
  const cohort=api.motionProtocol&&api.isEye(clock)&&requirements.some(r=>
   ['hold','hold_s','holds'].includes(r.predicate)&&r.tasks?.includes(clock.name)&&parts(r.parts).length>1&&
    subjects(clock).every(p=>parts(r.parts).includes(p)));
  if((clock.part!=='all'&&!cohort)||clock.tool!=='hold'||!only(clock,['name','part','tool','start','at','hold_s','duration_s']))continue;
  const group=requirements.find(r=>r.predicate==='return_together'&&r.scope?.from?.task===clock.name);
  if(!group||!sameParts(group.parts,ALL))continue;
  const track=parts(group.parts).find(p=>BODY.includes(p)&&table.entries.some(t=>t!==clock&&t.tool!=='hold'&&subjects(t).includes(p)));
  if(!track)continue;
  const seconds=clock.duration_s??clock.hold_s;
  if(!timed(seconds)||clock.hold_s!==undefined&&clock.duration_s!==undefined&&clock.hold_s!==clock.duration_s)continue;
  clock.part=track;clock.duration_s=seconds;delete clock.hold_s;
  if(clock.at!==undefined){
   const {task,...rest}=reference(clock.at);
   clock.start={...rest,...(task?{after:task}:{})};delete clock.at;
  }
  log.push({rule:'bailian-shared-hold-clock-on-active-track-1',task:clock.name,clock_track:track,held_parts:group.parts,hold_s:seconds});
  const value=requirements.find(r=>['hold','hold_s','holds'].includes(r.predicate)&&r.tasks?.length===1&&r.tasks[0]===clock.name&&timed(r.value));
  if(value?.parts===undefined&&value)value.parts=parts(group.parts);
  const interval=requirements.find(r=>r.predicate==='hold'&&r.scope?.kind==='interval'&&sameParts(r.parts,group.parts)&&
   api.same(reference(r.scope.from),reference(clock.start??clock.at))&&r.scope.to?.task===clock.name&&r.scope.to?.event==='hold_end'&&
   (r.scope.to.offset_s??0)===0);
  if(!value||!interval||interval.value!==undefined&&interval.value!==value.value||
     !only(interval,['origin','predicate','scope','parts','value','unit'])||interval.origin!==value.origin)continue;
  requirements.splice(requirements.indexOf(interval),1);
  log.push({rule:'bailian-equivalent-dwell-interval-1',task:clock.name,seconds:value.value,interval:interval.scope,semantic_change:false});
 }
}

function bindOrdering(draft,nodes,log,api){
 const {parts,subjects,reference,same,anchor,assignStart}=api;
 const rs=draft.intent.requirements;
 for(const r of rs){
  const group=parts(r.parts);
  if(!group.length||r.scope||r.tasks?.length!==1)continue;
  if(r.predicate!=='before'&&!(r.predicate==='starts_at'&&r.first_event&&!r.other_tasks))continue;
  const lead=nodes.find(t=>t.name===r.tasks[0]);
  if(!lead)continue;
  let first=lead,phase=r.first_event??'hold_end';
  if(r.other_tasks?.length){
   const copy=nodes.find(t=>t.name===r.other_tasks[0]);
   const link=reference(copy?.at);
   if(r.predicate!=='before'||r.other_tasks.length!==1||copy?.kind!=='eyelid'||copy.level!==1||
      (lead.kind??lead.tool)!=='blink'||link?.task!==lead.name||link.event!=='motion_end'||
      !subjects(copy).every(part=>subjects(lead).includes(part))||group.some(part=>subjects(copy).includes(part)))continue;
   first=copy;phase='arrival';
  }
  if(!phases.includes(phase)||subjects(first).some(part=>group.includes(part)))continue;
  const written=nodes.filter(t=>subjects(t).length&&subjects(t).every(part=>group.includes(part)))
   .map(t=>reference(t.start??t.at)).filter(ref=>ref?.task===first.name);
  if(r.predicate==='before'&&!r.first_event&&written.length&&written.every(a=>same(a,written[0])))phase=written[0].event;
  const ref=anchor(first.name,phase);
  const acceptable=t=>subjects(t).length&&subjects(t).every(p=>group.includes(p))&&t.tool!=='hold'&&
   (t.start===undefined&&t.at===undefined||same(reference(t.start??t.at),ref));
  const pool=group.map(part=>{
   const eligible=nodes.filter(t=>t!==lead&&t!==first&&subjects(t).includes(part)&&acceptable(t)&&!api.dependsOnArrival(first,t,nodes));
   const bound=eligible.filter(t=>same(reference(t.start??t.at),ref));
   return bound.length?bound:eligible;
  });
  if(pool.some(ts=>ts.length!==1))continue;
  const targets=[...new Set(pool.flat())];
  for(const t of targets)if(t.start===undefined&&t.at===undefined)assignStart(t,ref);
  if(r.predicate==='before'){
   r.tasks=[first.name];r.other_tasks=targets.map(t=>t.name);r.first_event=phase;
  }else{
   const index=rs.indexOf(r);
   const others=targets.map((t,i)=>{
    const {first_event,id,...rest}=r;
    return {...rest,...(i===0&&id?{id}:{}),parts:subjects(t),tasks:[t.name],other_tasks:[first.name]};
   });
   rs[index]=others.shift();rs.push(...others);
  }
  log.push({rule:'bailian-unique-subject-from-timeline-1',trigger:ref,targets:targets.map(t=>t.name),semantic_change:false});
 }
}

function bind(draft,table,log,api){
 const removed=resolveMilestones(draft,table.entries,log,api)||new Set();
 table={...table,entries:table.entries.filter(t=>!removed.has(t))};
 addStandbyGroup(draft,table,log,api);
 const present=new Set([...list(draft.plan.tasks),...list(draft.plan.eyes)]);
 const nodes=table.entries.filter(t=>present.has(t));
 bindOrdering(draft,nodes,log,api);
 for(const r of draft.intent.requirements){
  if(r.predicate==='direction'&&r.axis==='roll'&&r.parts?.length===1&&r.parts[0]==='head'&&['left','right'].includes(r.direction)){
   const tracks=nodes.filter(t=>t.part==='head'&&t.tool==='move'),first=tracks[0];
   if(!first||r.tasks?.length&&!(r.tasks.length===1&&r.tasks[0]===first.name)||r.scope||!Number.isFinite(first.pose?.roll))continue;
   if(!r.tasks?.length&&tracks.slice(1).some(t=>t.pose?.roll!==0))continue;
   const before={predicate:r.predicate,axis:r.axis,direction:r.direction};
   r.predicate='arrival_target';r.tasks=[first.name];
   r.endpoint={kind:'angle_direction',axes:{roll:r.direction==='right'?'negative':'positive'}};
   delete r.axis;delete r.direction;
   log.push({rule:'bailian-configured-standby-roll-direction-1',before,endpoint:r.endpoint,semantic_change:false});
  }
  if(r.predicate==='starts_at'&&r.tasks===undefined&&r.value===undefined&&r.scope===undefined&&r.other_tasks===undefined){
   const tracks=nodes.filter(t=>isInitialSubject(t,r,nodes,api));
   if(tracks.length===1){r.tasks=[tracks[0].name];r.value=0;r.unit='seconds';}
  }
  if(!['hold','hold_s','holds'].includes(r.predicate)||r.parts!==undefined||r.tasks?.length!==1)continue;
  const t=nodes.find(t=>t.name===r.tasks[0]),group=t&&api.subjects(t);
  if(group?.length&&group.every(p=>ALL.includes(p)))r.parts=group;
 }
}

function isInitialSubject(task,requirement,nodes,api){
 if(!api.sameParts(api.subjects(task),requirement.parts)||task.start!==undefined||task.at!==undefined)return false;
 const overlapping=nodes.filter(t=>t!==task&&api.subjects(t).some(p=>api.subjects(task).includes(p)));
 return overlapping.every(t=>api.dependsOnArrival(t,task,nodes));
}

const GUIDE='多个部位到位后停留，用最后到位的真实任务名与其到位或保持结束事件。程序合并同一动作的表述。时序里无需生成“都到位”或“共同回位”的伪动作。有指向真实动作的开始事件时，重复描述可省略。用 blink 的 motion_end 表示眼睛重新睁开；若需要单独控制眼睑，用 eyelid level:1。';

module.exports={normalizeEyes,bind,GUIDE};

