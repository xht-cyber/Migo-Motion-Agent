'use strict';

const {standby,parts}=require('./runtime-v04/core.cjs');
const EPS=1e-8;
const RULE='r15-held-task-pose-1';

function track(rows,part){
 const channels=parts[part];
 let q=Object.fromEntries(channels.map(id=>[id,standby[id]]));
 const spans=[];
 for(const row of rows.filter(row=>row.part===part).sort((a,b)=>a.start_s-b.start_s)){
  let time=row.start_s;
  for(const point of row.points){
   const target={...q,...Object.fromEntries(channels.filter(id=>Object.hasOwn(point.target,id)).map(id=>[id,point.target[id]]))};
   const arrival=time+point.move_s;
   spans.push({task:row.id,start_s:time,end_s:arrival,from:q,target,
    moving:channels.some(id=>Math.abs(target[id]-q[id])>EPS)});
   if(point.hold_s>EPS)spans.push({task:row.id,start_s:arrival,end_s:arrival+point.hold_s,from:target,target,moving:false});
   time=arrival+point.hold_s;
   q=target;
  }
 }
 return spans;
}

function heldAt(rows,part,time){
 const spans=track(rows,part);
 const last=spans.filter(x=>x.end_s<=time+EPS).at(-1);
 const next=spans.find(x=>x.start_s<=time+EPS&&x.end_s>time+EPS);
 if(next?.moving)return {moving:next,pose:null,witness:null};
 const witness=next||last;
 const pose=next?.from||last?.target||Object.fromEntries(parts[part].map(id=>[id,standby[id]]));
 return {pose,witness:witness?{task:witness.task,interval_s:[witness.start_s,witness.end_s]}:null};
}

function rebindReturn(plan,parent){
 const scope=plan.semantic_contract.edit_scope;
 if(!parent||plan.eye_only||scope.body==='preserve'||scope.preserve_duration||!plan.preserved_tasks?.length)return;
 const affected=new Set(plan.changes.map(change=>change.task).filter(Boolean));
 const names=task=>[task.id,task.name,task.group_name];
 const targets=(r,task)=>r.tasks?.length?r.tasks.some(ref=>names(task).includes(ref)):r.parts?.includes(task.part);
 const protectedStart=task=>plan.semantic_contract.requirements.some(r=>r.origin!=='system_design'&&
  ['starts_at','starts_at_event','ends_at','preserve_unselected'].includes(r.predicate)&&targets(r,task));
 for(const old of plan.preserved_tasks.slice()){
  const task=plan.tasks.find(t=>t.id===old.id);
  if(!task||task.tool!=='move'||task.round_trip||(task.start?.event!=='hold_end')||
     protectedStart(task)||scope.body==='selected'&&!scope.task_ids.some(ref=>names(task).includes(ref)))continue;
  const channels=parts[task.part];
  if(!channels.every(id=>Math.abs(old.outgoing[id]-standby[id])<=EPS))continue;
  const [anchor,...ambiguous]=plan.tasks.filter(t=>t.part===task.part&&names(t).includes(task.start.after));
  const past=anchor&&parent.r12Plan.tasks.find(t=>t.id===anchor.id);
  if(!past||ambiguous.length||!affected.has(anchor.id)||(anchor.hold_s||0)<=(past.hold_s||0)+EPS)continue;
  plan.preserved_tasks=plan.preserved_tasks.filter(row=>row.id!==task.id);
  plan.changes.push({task:task.id,field:'linked_return',anchor:anchor.id,event:'hold_end'});
  plan.normalization.push({rule:'r15-follow-extended-hold-1',task:task.id,anchor:anchor.id,
   event:'hold_end',parent_start_s:old.start_s,reason:'Carry the existing same-part standby return after the edited hold. Its target, timing relationship and requested movement duration are preserved.'});
 }
}

module.exports={RULE,track,heldAt,rebindReturn};
