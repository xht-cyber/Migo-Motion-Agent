'use strict';
const V=require('./plan-version.cjs'),C=require('./eye-compiler.cjs'),compare=require('./revision-proof.cjs').compare;
const ids=a=>(a.eyes==='both'?['left','right']:[a.eyes]).flatMap(s=>(a.kind==='blink'?['open']:['x','y']).map(k=>'logic.'+s+'.'+k));
function prove(previous,plan,built){if(!previous)return{pass:true,parent_eye_plan:null,scope:'new eye composition; accepted body remains byte-identical'};const before=C.compile(previous),changed=new Set(plan.changes.map(c=>c.operation.action_id)),rows=[];
 for(const a of previous.actions.filter(a=>!changed.has(a.id))){const after=plan.actions.find(x=>x.id===a.id);if(!after||V.hash(a)!==V.hash(after))throw Object.assign(Error('未指定修改的眼部动作被改变'),{code:'EYE_PRESERVATION'});const w=before.schedule.find(s=>s.action_id===a.id);rows.push({action_id:a.id,scope:'unchanged action actual curves',...compare(before.motion,built.motion,[w.start_s,w.end_s],[w.start_s,w.end_s],ids(a))});}
 const T=plan.body.duration_s;for(const channel of before.motion.Curves.map(c=>c.Id)){const windows=[];for(const id of changed){const old=previous.actions.find(a=>a.id===id),now=plan.actions.find(a=>a.id===id);if([...ids(old),...ids(now)].includes(channel)){const a=before.schedule.find(a=>a.action_id===id),b=built.schedule.find(a=>a.action_id===id);windows.push([Math.min(a.start_s,b.start_s),old.kind==='blink'?Math.max(a.end_s,b.end_s):T]);}}
  windows.sort((a,b)=>a[0]-b[0]);let cursor=0;for(const [lo,hi]of[...windows,[T,T]]){if(lo>cursor+1e-8)rows.push({channel,scope:'outside explicitly changed action window',interval_s:[cursor,lo],...compare(before.motion,built.motion,[cursor,lo],[cursor,lo],[channel])});cursor=Math.max(cursor,hi);}
 }
 if(rows.some(r=>!r.pass))throw Object.assign(Error('其他不变的实际眼部曲线保留证明未通过'),{code:'EYE_PRESERVATION',details:rows});return{pass:true,parent_eye_plan:V.hash(previous),rows,method:'Saved polynomial/Bezier slices and relative coefficients, tolerance 1e-7; no whole-file-hash shortcut'};
}
module.exports={prove};
