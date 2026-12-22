'use strict';
// Local serial key poses for delegated head design, using existing calibrated amplitudes.
const C=require('./runtime-v04/compiler.cjs');
function build(d,program,incoming){const points=[],segments=[],baseTempo=d.semantic_derivation.design_base_tempo||1,ratio=baseTempo/d.design.tempo,subset=q=>Object.fromEntries(C.parts.head.map(id=>[id,q[id]]));let q={...incoming},at=0;const times=d.semantic_derivation.design_timing||[];
 for(const task of program.tasks){const requested=times.find(t=>t.task_id===task.id&&t.kind==='move_for'),cycles=task.design_cycles||1,T=requested?Math.max(requested.seconds*ratio,(['nod','oscillate'].includes(task.motion)?(task.motion==='oscillate'?2.7:1.8)*cycles:2)/d.design.tempo):(['nod','oscillate'].includes(task.motion)?(task.motion==='oscillate'?2.7:1.8)*cycles:2)/d.design.tempo,start=at;
  if(task.motion==='oscillate'){for(let i=0;i<cycles;i++)for(const z of [8,-8,q.ParamAngleZ])points.push({target:subset({...q,ParamAngleZ:z}),move_s:T/(3*cycles),hold_s:0});}
  else if(task.motion==='nod'){for(let i=0;i<cycles;i++){const target={...q,ParamAngleY:6};points.push({target:subset(target),move_s:T/(2*cycles),hold_s:0},{target:subset(q),move_s:T/(2*cycles),hold_s:0});}}
  else{q={...q,ParamAngleZ:8};points.push({target:subset(q),move_s:T,hold_s:0});}
  at+=T;const proposedStart=times.find(t=>t.task_id===task.id&&t.kind==='start_at');segments.push({model_task_id:task.id,motion:task.motion,cycles:['nod','oscillate'].includes(task.motion)?cycles:null,start_offset_s:start,end_offset_s:at,requested_start_s:proposedStart?.seconds??null,start_adjustment:proposedStart&&Math.abs(proposedStart.seconds*ratio-start)>1e-9?'unlocked start serialized after prior head motion to avoid channel conflict':null,requested_s:requested?.seconds??null,effective_s:T,origin:requested?'system_design':'runtime_policy',adjustment:requested&&Math.abs(T-requested.seconds)>1e-9?'tempo scaling and bounded head design minimum':null});
 }
 return{action:{kind:'waypoints',points},anchor:q,segments,rule:program.rule};
}
module.exports={build};
