'use strict';

const G=require('./runtime-v04/generated.cjs'),{M}=require('./runtime-v04/core.cjs');
const Expression=require('./eye-expression.cjs');
const TIME=1e-5,EPS=1e-7;
const sides=parts=>parts.flatMap(p=>p==='eyes'?['left_eye','right_eye']:[p]);
const matches=(refs,task)=>refs.some(ref=>[task.id,task.name,task.group_name].includes(ref));
const motionEnd=r=>['end','motion_end','return_end'].includes(r.scope?.from?.event);
const keyOf=r=>r.scope?.from?.event;

function placement(task,requirements,points,incoming){
 const holds=requirements.filter(r=>r.predicate==='hold'&&r.parts.includes(task.part)&&
  (!r.tasks?.length||matches(r.tasks,task)));
 if(holds.some(motionEnd))return null;
 if(holds.some(r=>keyOf(r)==='arrival'))return 0;
 if(['move','tilt'].includes(task.tool)&&task.round_trip&&(task.cycles??1)===1)return 0;
 if(task.tool==='sequence'&&points.length===2&&Object.entries(points[1].target)
  .every(([id,value])=>Math.abs(value-incoming[id])<=EPS))return 0;
 return null;
}

function bodyWindows(task,row){
 if(task.tool==='hold')return [{start_s:row.start_s,end_s:row.end_s}];
 let at=row.start_s;
 return row.points.flatMap((point,index)=>{
  at+=point.move_s;
  const start_s=at;
  at+=point.hold_s;
  const next=row.points[index+1];
  return at-start_s>TIME?[{start_s,end_s:at,target:point.target,
   ...(next?{next_move_end_s:at+next.move_s}:{})}]:[];
 });
}

function eyeWindow(schedule,action,side){
 if(schedule.kind==='blink')return [];
 const gaze=!Expression.isExpression(schedule.kind);
 const segment=schedule.segments.find(s=>s.kind===(gaze?'gaze_hold':'expression_hold'));
 if(!segment)return [];
 const prefix='logic.'+side+'.';
 const target=gaze?{[prefix+'x']:action.target.x,[prefix+'y']:action.target.y}:
  {[prefix+Expression.axis(schedule.kind)]:action.level};
 return [{start_s:segment.start_s,end_s:segment.end_s,target}];
}

function measureCommonClock(plan,r,facts,models,{explicitWindow}={}){
 const refs=r.tasks||[],parts=[...new Set(sides(r.parts))];
 if(r.scope&&!explicitWindow||refs.length<2||parts.length<2||
    !plan.semantic_contract.requirements.some(other=>other.predicate==='return_together'&&
      parts.every(part=>sides(other.parts).includes(part))))return null;
 const events=facts.action_timeline.events;
 const windows=refs.map(ref=>facts.windows.filter(w=>matches([ref],w)));
 if(windows.some(group=>!group.length))return null;
 const participants=parts.map(part=>{
  const hits=windows.flat().filter(w=>w.part===part||part.endsWith('_eye')&&w.part==='eyes');
  const returns=events.filter(e=>e.part===part&&e.kind==='return_start');
  if(hits.length!==1||returns.length!==1)return null;
  const [w]=hits, eye=plan.eyes.find(e=>e.id===w.id);
  if(eye?.kind==='blink')return null;
  const axes=eye?.kind==='gaze'?['x','y']:Expression.isExpression(eye?.kind)?[Expression.axis(eye.kind)]:[];
  const channels=G.parts[part]||axes.map(axis=>'logic.'+part.split('_')[0]+'.'+axis);
  const arrival=events.find(e=>e.task_id===w.id&&e.kind==='arrival');
  return channels.length&&arrival?{part,task:w.id,arrival_s:arrival.time_s,return_s:returns[0].time_s,channels}:null;
 });
 if(participants.some(p=>!p))return null;
 const latestArrival=Math.max(...participants.map(p=>p.arrival_s)),earliestReturn=Math.min(...participants.map(p=>p.return_s));
 const from=explicitWindow?.lo??latestArrival,to=explicitWindow?.hi??earliestReturn;
 const duration=to-from;
 const targetWindowValid=from>=latestArrival-TIME&&to<=earliestReturn+TIME&&duration>TIME;
 const observed=participants.map(({part,task,arrival_s,return_s,channels})=>({part,task,arrival_s,return_s,
  ranges:channels.map(id=>{
   const curve=models.find(m=>m.id===id);
   if(!curve||!targetWindowValid)return {id,pass:false};
   const target=M.evaluate(curve,arrival_s,1)[0],{min,max}=M.analyzeModel(M.clipModel(curve,explicitWindow?from:arrival_s,to));
   return {id,min,max,target,pass:Math.max(Math.abs(min-target),Math.abs(max-target))<=EPS};
  })}));
 return {method:explicitWindow?'declared_common_hold_from_actual_curves_1':'latest_arrival_to_common_return_from_curves_1',
  expected_s:r.value,observed_s:duration,interval_s:[from,to],
  ...(explicitWindow?{latest_arrival_s:latestArrival,earliest_return_s:earliestReturn}:{}),parts:observed,
  pass:targetWindowValid&&Math.abs(duration-r.value)<=TIME&&
   participants.every(p=>Math.abs(p.return_s-earliestReturn)<=TIME)&&observed.every(p=>p.ranges.every(range=>range.pass))};
}

function measure(plan,result,r,models,{lo,hi,intervals}){
 const refs=r.tasks||[],parts=[...new Set(sides(r.parts))];
 const namedEyeWindow=refs.length===1&&r.scope?.kind==='interval'&&
  require('./r15-draft-interface.cjs').usesCodexPlaybackEnding(plan.draft_interface_policy);
 const selections=parts.map(part=>{
  if(G.parts[part]){
   const rows=result.body.tasks.filter(row=>row.part===part&&
    (!refs.length||plan.tasks.some(t=>t.id===row.id&&matches(refs,t))));
   return {part,channels:G.parts[part],subjects:rows.map(row=>{
    const task=plan.tasks.find(t=>t.id===row.id)||row;
    const windows=bodyWindows(task,row);
    // A named post-motion gap can itself be a hold. Measure its actual curves;
    // it cannot be used to satisfy a request to hold the reached moving pose.
    if(!windows.length&&r.scope?.kind==='interval'&&r.scope.from?.event==='motion_end'&&
     r.scope.to?.event==='motion_start'&&matches([r.scope.from.task],task)&&Math.abs(lo-row.end_s)<=TIME){
     const successor=plan.tasks.filter(t=>t.part===part&&matches([r.scope.to.task],t));
     const next=successor.length===1&&result.body.tasks.find(candidate=>candidate.id===successor[0].id);
     if(next&&Math.abs(next.start_s-hi)<=TIME&&hi>lo+TIME)windows.push({start_s:lo,end_s:hi});
    }
    const anchor=motionEnd(r)?row.end_s:placement(task,[r],row.points,
     Object.fromEntries(G.parts[part].map(id=>[id,M.evaluate(models.find(m=>m.id===id),row.start_s,1)[0]])))===0?row.arrival_s:null;
    return {id:row.id,windows:anchor===null?windows:windows.filter(w=>Math.abs(w.start_s-anchor)<=TIME)};
   })};
  }
  const side=part.split('_')[0];
  const subjects=result.eye.built.schedule.filter(w=>w.eyes===side||w.eyes==='both').flatMap(w=>{
   const task=plan.eyes.find(t=>t.id===w.action_id);
   const action=result.eye.plan.actions.find(a=>a.id===w.action_id);
   if(!task||!action||refs.length&&!matches(refs,task))return [];
   if(w.kind==='blink'&&require('./r15-draft-interface.cjs').usesLinkedStarts(plan.draft_interface_policy)&&
      r.scope?.kind==='interval'&&r.scope.from?.event==='motion_end'&&r.scope.to?.event==='motion_start'&&
      matches([r.scope.from.task],task)&&Math.abs(lo-w.end_s)<=TIME&&hi>lo+TIME){
    const open='logic.'+side+'.open';
    return [{id:task.id,windows:[{start_s:lo,end_s:hi,target:{[open]:1}}]}];
   }
   const windows=eyeWindow(w,action,side);
   const [window]=windows;
   if(namedEyeWindow&&window&&lo>=window.start_s-TIME&&hi>window.end_s+TIME){
    const stayed=Object.entries(window.target).every(([id,target])=>{
     const curve=models.find(m=>m.id===id);
     if(!curve)return false;
     const {min,max}=M.analyzeModel(M.clipModel(curve,window.start_s,hi));
     return Math.max(Math.abs(min-target),Math.abs(max-target))<=EPS;
    });
    if(stayed)window.end_s=hi;
   }
   return [{id:task.id,windows}];
  });
  return {part,subjects};
 });
 function observe(part,task,window,channels){
  const from=Math.max(lo,window.start_s),to=Math.min(hi,window.end_s),observed_s=Math.max(0,to-from);
  if(observed_s<=TIME)return null;
  const ranges=channels.map(id=>{
   const model=models.find(m=>m.id===id);
   if(!model)return {id,pass:false};
   const {min,max}=M.analyzeModel(M.clipModel(model,from,to));
   const target=window.target?.[id]??M.evaluate(model,from,1)[0];
   return {id,min,max,target,pass:Math.max(Math.abs(min-target),Math.abs(max-target))<=EPS};
  });
  const departure=window.next_move_end_s!==undefined&&ranges.every(x=>x.pass)?
   intervals(models,channels,window.end_s,window.next_move_end_s).find(span=>span.moving)?.start:null;
  const leavesOnTime=window.next_move_end_s===undefined||Number.isFinite(departure)&&Math.abs(departure-window.end_s)<=TIME;
  return {part,task,interval_s:[from,to],observed_s,ranges,
   ...(window.next_move_end_s!==undefined?{departure_s:departure??null}:{}),
   pass:ranges.length>0&&ranges.every(x=>x.pass)&&Math.abs(observed_s-r.value)<=TIME&&leavesOnTime};
 }
 const observed=selections.map(({part,channels,subjects})=>{
  const checks=subjects.flatMap(({id,windows})=>windows.map(w=>
   observe(part,id,w,channels||Object.keys(w.target))).filter(Boolean));
  const required=refs.length&&r.scope?.kind!=='interval'?subjects.map(s=>s.id):[];
  const subjectsWithMatchingDuration=new Set(checks.filter(x=>x.pass).map(x=>x.task));
  const bound=refs.length||r.scope?.kind==='interval'||subjectsWithMatchingDuration.size===1;
  return {part,checks,pass:!!bound&&subjectsWithMatchingDuration.size>0&&required.every(id=>subjectsWithMatchingDuration.has(id))};
 });
 return {expected_s:r.value,parts:observed,pass:observed.length>0&&observed.every(p=>p.pass)};
}

module.exports={placement,measure,measureCommonClock};
