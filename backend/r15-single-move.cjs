'use strict';

const {M}=require('./runtime-v04/core.cjs');
const {parts,standby}=require('./runtime-v04/generated.cjs');
const GUIDE='一次定向抬起、外展、转头、抬头或低头，到位后回待机，使用一个定向动作和正常收尾。到位定时停留只写在该动作的 hold_s，hold 要求引用该任务即可。此类动作无需 cycles 或 round_trip。明确的重复摆动、点头或摇头仍按实际往返回合填写次数。';
const METHOD='single_directed_arrival_and_standby_return_1';
const EPS=1e-5;
const near=(a,b)=>Math.abs(a-b)<=EPS;
const named=(task,name)=>[task.id,task.name,task.group_name].includes(name);

function measure(plan,r,facts,models,part,runs){
 // This verifies the ordinary positioning path separately from repeated
 // cycles. It never widens the requested interval or changes the trajectory.
 if(plan.operation!=='create'||r.value!==1||r.tasks?.length!==1||r.axis||
    r.scope&&r.scope.kind!=='all'||!parts[part])return null;
 const subjects=plan.tasks.filter(t=>t.part===part&&named(t,r.tasks[0]));
 const [task]=subjects;
 if(subjects.length!==1||!['move','tilt','region'].includes(task.tool)||task.round_trip||task.cycles!==undefined)return null;
 const arrived=plan.semantic_contract.requirements.some(q=>['arrival_target','arm_elevation','direction'].includes(q.predicate)&&
  q.origin==='user_explicit'&&q.parts.includes(part)&&q.tasks?.length===1&&named(task,q.tasks[0]));
 if(!arrived)return null;
 const [window]=facts.windows.filter(w=>w.id===task.id&&w.part===part&&!w.continuation);
 const events=facts.action_timeline.events.filter(e=>e.part===part);
 const starts=events.filter(e=>e.kind==='return_start'),ends=events.filter(e=>e.kind==='return_end');
 if(!window||starts.length!==1||ends.length!==1)return null;
 const {start,arrival,hold_end:heldUntil}=window,{time_s:reset}=starts[0],{time_s:finished}=ends[0];
 if(![start,arrival,heldUntil,reset,finished].every(Number.isFinite)||
    start<0||arrival<=start+EPS||heldUntil<arrival-EPS||reset<heldUntil-EPS||
    finished<=reset+EPS||finished>facts.duration_s+EPS)return null;
 const channels=parts[part].map(id=>{
  const curve=models.find(m=>m.id===id);
  if(!curve)return {id,pass:false};
  const at=t=>M.evaluate(curve,t,-1)[0];
  const rest=at(start),target=at(arrival),returned=at(finished);
  const moving=(a,b)=>b-a<=EPS?[]:runs(curve,a,b).filter(leg=>leg.sign!==0);
  const out=moving(start,arrival),back=moving(reset,finished);
  const direction=Math.abs(target-rest)>EPS?Math.sign(target-rest):0;
  const passes=direction?
   out.length===1&&back.length===1&&out[0].sign===direction&&back[0].sign===-direction&&
   near(out[0].from,rest)&&near(out[0].to,target)&&near(back[0].from,target)&&near(back[0].to,rest):
   out.length===0&&back.length===0;
  return {id,initial:rest,target,returned,changed:direction!==0,outbound_legs:out.length,return_legs:back.length,
   pass:passes&&near(rest,standby[id])&&near(returned,rest)&&near(at(reset),target)&&
    !moving(0,start).length&&!moving(arrival,reset).length&&!moving(finished,facts.duration_s).length};
 });
 if(!channels.some(c=>c.changed)||!channels.every(c=>c.pass))return null;
 return {part,status:'measured',observed_cycles:1,method:METHOD,approach_hold_and_final_return_excluded:false,
  windows:[{task:task.id,status:'measured',observed_cycles:1,subject_interval_s:[start,finished],
   arrival_s:arrival,return_start_s:reset,return_end_s:finished,channels}]};
}

module.exports={GUIDE,METHOD,measure};
