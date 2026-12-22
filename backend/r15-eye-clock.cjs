'use strict';

const Expression=require('./eye-expression.cjs');
const StageTiming=require('./r15-stage-timing.cjs');
const fail=(...args)=>require('./r15-contract.cjs').fail(...args);
const enabled=p=>require('./r15-draft-interface.cjs').usesEventHandoff(p?.draft_interface_policy);
const GUIDE='眼部默认睁开、居中。半睁直接用 eyelid(level:0.5)，随后睁开用 level:1。运动用 move_s、停留用 hold_s。后续身体或眼部动作可引用具名眼部事件的 arrival、hold_end；眨完用 motion_end。头部 pose 填归一化关节值。';
const transition=e=>Expression.isExpression(e.kind) ? .25 : .35;
const hold=.4;
function normalize(draft,eyes,log){
 for(const e of eyes){
  if(!['gaze','eyelid','smile'].includes(e.kind)||!Object.hasOwn(e,'duration_s'))continue;
  if(!Number.isFinite(e.duration_s)||e.move_s!==undefined&&e.move_s!==e.duration_s)
   fail('TIME','眼部运动时长与同一事件的 move_s 冲突',{event:e.name,move_s:e.move_s,duration_s:e.duration_s});
  e.move_s=e.duration_s;delete e.duration_s;
  log.push({rule:'eye-transition-seconds',event:e.name,move_s:e.move_s,semantic_change:false});
 }
 // Two absolute events on a lane bound the time available for an omitted
 // transition. Keep both authored anchors, all explicit holds, and every target.
 const requirements=draft.intent.requirements;
 for(const eye of eyes){
  if(!Expression.isExpression(eye.kind)||eye.move_s!==undefined||eye.hold_until||
     !Number.isFinite(eye.at?.at_s)||eye.at.task)continue;
  const part=eye.side+'_eye';
  const locked=requirements.some(r=>r&&['moving_duration','tempo_slower','tempo_faster','preserve_tempo'].includes(r.predicate)&&
   (!r.tasks?.length||r.tasks.includes(eye.name))&&(!r.parts?.length||eye.side==='both'||r.parts.some(p=>p===part||p==='eyes')));
  if(locked)continue;
  const start=eye.at.at_s+(eye.at.offset_s??0);
  const next=Math.min(...eyes.filter(o=>o!==eye&&(o.side===eye.side||o.side==='both'||eye.side==='both')&&
   Expression.lane(o.kind)===Expression.lane(eye.kind)&&Number.isFinite(o.at?.at_s)&&!o.at.task)
   .map(o=>o.at.at_s+(o.at.offset_s??0)).filter(t=>t>start));
  const available=next-start-(eye.hold_s??0);
  if(available>0&&available<transition(eye)){
   eye.move_s=available;
   log.push({rule:'fit-implicit-eye-transition',event:eye.name,start_s:start,next_start_s:next,
    default_move_s:transition(eye),move_s:available,hold_s:eye.hold_s??null});
  }
 }
}
function predecessor(p,name){
 if(!name||!enabled(p))return null;
 const hits=(p.eyes||[]).filter(e=>e.name===name||e.id===name);
 if(hits.length>1||hits.length&&(p.tasks||[]).some(t=>[t.id,t.name,t.group_name].includes(name)))
  fail('REFERENCE','时间引用对应多个动作',{name});
 return hits[0]||null;
}
function order(p){
 const ordered=[],seen=new Set(),active=new Set();
 function visit(e){
  if(seen.has(e))return;
  if(active.has(e))fail('REFERENCE','眼部事件时间相互依赖',{name:e.name});
  active.add(e);
  for(const ref of [e.at,e.hold_until]){
   const stage=StageTiming.stageFor(p,ref?.task,ref?.event);
   for(const name of stage?.members??[ref?.task]){
    const prior=predecessor(p,name);
    if(prior)visit(prior);
   }
  }
  active.delete(e);seen.add(e);ordered.push(e);
 }
 p.eyes.forEach(visit);
 return ordered;
}
function phase(kind,event,start,move,held,blinkDuration){
 if(['start','motion_start'].includes(event))return start;
 if(kind==='blink'){
  if(['end','motion_end'].includes(event))return start+blinkDuration;
 }else{
  if(['arrival','hold_start','end','motion_end'].includes(event))return start+move;
  if(event==='hold_end'&&Number.isFinite(held))return start+move+held;
 }
 fail('REFERENCE','眼部事件缺少可确定的时间点',{kind,event});
}
function actionTime(a,event){
 return phase(a.kind,event,a.binding.time_s+a.offset_s,a.move_s,a.hold_s,
  a.kind==='blink'?require('./r15-blink-cadence.cjs').length(a):0);
}
// Resolve a body's dependency using the same eye defaults as the eye compiler.
// Unbuilt body anchors return null to the existing dependency scheduler.
function bodyAnchor(p,e,event,bodyRef,active=new Set()){
 if(active.has(e))fail('REFERENCE','身体与眼部的时间引用存在循环',{name:e.name});
 const next=new Set(active).add(e);
 function resolve(ref={}){
  const prior=predecessor(p,ref.task);
  let t=ref.at_s??0;
  if(StageTiming.stageFor(p,ref.task,ref.event))t=bodyRef(ref.task,ref.event);
  else if(prior)t=bodyAnchor(p,prior,ref.event||'start',bodyRef,next);
  else if(ref.task&&ref.task!=='group')t=bodyRef(ref.task,ref.event||'start');
  else if(ref.task==='group'&&!['start','motion_start'].includes(ref.event||'start'))
   fail('REFERENCE','身体启动依赖尚未确定的整组结束时间',{name:e.name,ref});
  return t===null?null:t+(ref.offset_s||0);
 }
 const t=resolve(e.at||{});
 if(t===null)return null;
 const engine=require('./r15-execute.cjs');
 const move=e.kind==='hold'&&e.direction==='center'||engine.neutralHold(e,p)?0:e.move_s??transition(e);
 if(event==='hold_end'&&e.hold_until){
  const until=resolve(e.hold_until);
  if(until===null)return null;
  const end=engine.newEyeEnd(e.side,p,e);
  const neutral=Expression.isExpression(e.kind)&&e.level===Expression.neutral(e.kind);
  return until-(!neutral&&end.mode==='return_default'?end.transition_s:0);
 }
 const blink=e.kind==='blink'?require('./r15-blink-cadence.cjs').length({...engine.EYE_PROFILE.default,...e.timing,cycles:e.cycles||1}):0;
 return phase(e.kind,event,t,move,e.hold_s??hold,blink);
}
function verify(p,result,facts){
 const rows=[];
 for(const task of [...p.tasks,...p.eyes]){
  const eye=Object.hasOwn(task,'side'),ref=eye?task.at:task.start;
  const name=eye?ref?.task:ref?.after,stage=StageTiming.stageFor(p,name,ref?.event);
  const source=predecessor(p,name);
  if(!stage&&!source)continue;
  const observed=facts.windows.find(w=>w.id===task.id)?.start;
  const read=(task,event)=>require('./r15-events.cjs').reference({task,event},p,facts);
  const anchor=stage?StageTiming.resolve(stage,read):read(source.id,ref.event||(eye?'start':'end'));
  const expected=Number.isFinite(anchor)?anchor+(ref.offset_s??0):null;
  const pass=Number.isFinite(expected)&&Number.isFinite(observed)&&Math.abs(expected-observed)<=1e-5;
  rows.push({requirement_id:(stage?'stage_anchor.':'eye_anchor.')+task.id,predicate:stage?'start_after_stage':'start_after_eye_event',status:pass?'satisfied':'violated',
   actual:{source:stage?stage.members:source.id,subject:task.id,event:ref.event,expected_start_s:expected,observed_start_s:observed}});
 }
 return rows;
}
module.exports={enabled,GUIDE,transition,hold,normalize,predecessor,order,bodyAnchor,actionTime,verify};
