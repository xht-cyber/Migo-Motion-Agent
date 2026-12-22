'use strict';
const {M}=require('./runtime-v04/core.cjs');

const DESIGN_GUIDE='眼部半睁或半闭描述的是开度目标。新建从默认睁眼直接过渡到该开度，沿原话时点启动。只有明确要求先闭眼、眨眼或从指定开度开始时，才单独加相应眼睑动作和明确需求。准备姿态不是默认动作。scope 的唯一写法为 {kind:"interval",from:{...},to:{...}}。';
const REVIEW_GUIDE='实测 eyelid_approach 区分了开度目标、起始开度和之前的实际最小开度。只说半睁、半闭、微眯等开度目标时，从默认睁开直接到目标是有效实现。场景气氛不授权在同步起步前增加闭眼或延迟身体。仅当原话确实要求先闭、指定低开度起态或指定开合方向时，才把该项单独当成语义要求；请引用明确原话并核对实际轨迹。独立核对其余语义、部位、时序和数值。';
const TOL=1e-5,EPS=1e-7;
const refs=(r)=>[...(r.tasks||[]),...(r.other_tasks||[])];
const isNamed=(task,names)=>names.includes(task.id)||names.includes(task.name);
const covers=(task,side)=>task.side==='both'||task.side===side;
const typed=(r)=>r.origin==='user_explicit';

function observe(p,requirement,facts,models,runs){
 if(p.operation!=='create'||!typed(requirement)||requirement.scope||requirement.tasks?.length!==1||
    !(requirement.value>0&&requirement.value<1))return null;
 const phase=p.eyes.find(eye=>eye.kind==='eyelid'&&isNamed(eye,requirement.tasks));
 if(!phase)return null;
 const requirements=p.semantic_contract.requirements;
 const linked=requirements.some(r=>typed(r)&&['parallel','starts_at','starts_at_event'].includes(r.predicate)&&
  isNamed(phase,refs(r))&&p.tasks.some(task=>isNamed(task,refs(r))||
    r.predicate==='starts_at_event'&&isNamed(task,[r.scope?.from?.task])));
 if(!linked)return null;
 const window=facts.windows.find(w=>w.id===phase.id);
 if(!window)return null;
 const sides=(phase.side==='both'?['left','right']:[phase.side]).filter(side=>
  requirement.parts.includes('eyes')||requirement.parts.includes(side+'_eye'));
 return sides.map(side=>{
  const curve=models.find(m=>m.id==='logic.'+side+'.open');
  if(!curve)return {side,task:phase.id,pass:false,reason:'Missing actual eyelid curve'};
  const authorized=p.eyes.flatMap(event=>{
   if(event===phase||!covers(event,side)||!['eyelid','blink'].includes(event.kind))return [];
   const earlier=facts.windows.find(w=>w.id===event.id&&w.end<=window.start+TOL);
   if(!earlier)return [];
   const proof=requirements.find(r=>typed(r)&&r.tasks?.length===1&&isNamed(event,r.tasks)&&
    (r.parts.includes('eyes')||r.parts.includes(side+'_eye'))&&
    (event.kind==='blink'?r.predicate==='blink_count'&&r.value>0:
     r.predicate==='eyelid_level'&&r.value===event.level&&event.level<requirement.value));
   return proof?[{task:event.id,requirement_id:proof.id,start_s:earlier.start}]:[];
  }).sort((a,b)=>a.start_s-b.start_s);
  const stop=authorized[0]?.start_s??window.start;
  const level=t=>M.evaluate(curve,t,-1)[0];
  const minimum=stop>TOL?M.analyzeModel(M.clipModel(curve,0,stop)).min:level(0);
  return {side,task:phase.id,configured_open_at_start:level(0),target_level:requirement.value,
   actual_start_s:window.start,first_lid_motion_s:runs(curve,0,window.arrival).find(x=>x.sign)?.start??null,
   level_at_transition_start:level(window.start),minimum_before_named_or_authorized_action:minimum,
   named_earlier_lid_requirements:authorized,pass:minimum>=requirement.value-EPS};
 });
}

module.exports={DESIGN_GUIDE,REVIEW_GUIDE,observe};
