'use strict';

const {M,config,parts}=require('./runtime-v04/core.cjs');
const {shape}=require('./r15-observation.cjs');
const {compilerField}=require('./r15-events.cjs');
const {hash}=require('./plan-version.cjs');
const Expression=require('./eye-expression.cjs');
const TOL=1e-5,EPS=1e-7;
const close=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=TOL;
const value=(curve,time)=>M.evaluate(curve,time,-1)[0];
const samples=motion=>new Map(M.prepareMotion(motion,config,{mode:'raw'}).models.map(curve=>[curve.id,curve]));
const constant=(curve,[from,to],q)=>{
 if(to<=from+TOL)return Math.abs(value(curve,from)-q)<=EPS;
 const {min,max}=M.analyzeModel(M.clipModel(curve,from,to));
 return Math.abs(min-q)<=EPS&&Math.abs(max-q)<=EPS;
};

function sameSection(before,after,[a,b],[c,d],mayHold=false){
 if([a,b,c,d].some(t=>!Number.isFinite(t))||b<a-TOL||d<c-TOL)return false;
 if(mayHold&&constant(before,[a,b],value(before,a))&&constant(after,[c,d],value(before,a)))return true;
 if(!close(b-a,d-c)||b-a<=TOL||d-c<=TOL)return false;
 if(shape(before,a,b,after,c,d))return true;
 // Equivalent static splits can use different numbers of pieces; compare the
 // actual polynomials on the union of segment boundaries at the same clock.
 const cuts=[0,b-a,...[before,after].flatMap((curve,i)=>curve.segs.map(s=>s.t1-(i?c:a)))]
  .filter(t=>t>=0&&t<=b-a).sort((x,y)=>x-y);
 return cuts.slice(1).every((end,i)=>end-cuts[i]<=TOL||
  shape(before,a+cuts[i],a+end,after,c+cuts[i],c+end)||
  constant(before,[a+cuts[i],a+end],value(before,a+cuts[i]))&&
  constant(after,[c+cuts[i],c+end],value(before,a+cuts[i])));
}

function timeline(before,after,durations,sections=[]){
 const [oldEnd,newEnd]=durations,common=Math.min(oldEnd,newEnd);
 if(!before||!after||common<=TOL)return null;
 if(sameSection(before,after,[0,common],[0,common],true)&&
    constant(before,[common,oldEnd],value(before,common))&&
    constant(after,[common,newEnd],value(before,common)))return close(oldEnd,newEnd)?'same_clock':'static_tail';
 if(!sections.length)return null;
 const sameGap=(from,end,to,finish)=>
  constant(before,[from,end],value(before,from))&&constant(after,[to,finish],value(before,from))||
  close(from,to)&&close(end,finish)&&sameSection(before,after,[from,end],[to,finish],true);
 let from=0,to=0;
 for(const {old,next,hold=false} of sections){
  if(old[0]<from-TOL||next[0]<to-TOL||
     !sameGap(from,old[0],to,next[0])||
     !sameSection(before,after,old,next,hold))return null;
  from=old[1];to=next[1];
 }
 return sameGap(from,oldEnd,to,newEnd)?'verified_event_link':null;
}

const names=task=>[task?.id,task?.name,task?.group_name].filter(Boolean);
const refs=(plan,owner,ref)=>ref==='prior_tasks'?plan.tasks.filter(t=>t.ordinal<owner.ordinal):
 plan.tasks.filter(t=>t.id!==owner.id&&names(t).includes(ref));
function linkedTime(plan,body,task){
 const start=task?.start;
 if(!start?.after)return null;
 const sources=refs(plan,task,start.after);
 const times=sources.map(t=>{
  const row=body.events?.[t.id]||body.tasks.find(x=>x.id===t.id);
  return row&&compilerField(start.event||'end',row);
 });
 return times.length&&times.every(Number.isFinite)?Math.max(...times)+(start.offset_s||0):null;
}

function taskTiming(parent,plan,result,task){
 const oldTask=parent.r12Plan.tasks.find(t=>t.id===task.id);
 const before=parent.r12Body.tasks.find(t=>t.id===task.id);
 const after=result.body.tasks.find(t=>t.id===task.id);
 if(!oldTask||!before||!after)return null;
 const oldAnchor=linkedTime(parent.r12Plan,parent.r12Body,oldTask),newAnchor=linkedTime(plan,result.body,task);
 const follows=hash(oldTask.start??null)===hash(task.start??null)&&close(oldAnchor,before.start_s)&&Number.isFinite(newAnchor);
 const expected=follows?newAnchor:before.start_s;
 const exactLength=close(before.hold_end_s-before.start_s,after.hold_end_s-after.start_s);
 return {anchor:follows?task.start:null,parent_start_s:before.start_s,expected_start_s:expected,actual_start_s:after.start_s,
  old:[before.start_s,before.hold_end_s],next:[after.start_s,after.hold_end_s],pass:close(expected,after.start_s)&&exactLength};
}

function body(parent,plan,result,bodyParts){
 const before=parent.motion,after=result.body.built.motion;
 const a=samples(before),b=samples(after),durations=[before.Meta.Duration,after.Meta.Duration];
 const rows=bodyParts.flatMap(part=>{
  const oldRows=parent.r12Body.tasks.filter(t=>t.part===part).sort((x,y)=>x.start_s-y.start_s);
  const newRows=result.body.tasks.filter(t=>t.part===part).sort((x,y)=>x.start_s-y.start_s);
  const bound=oldRows.map(row=>taskTiming(parent,plan,result,plan.tasks.find(t=>t.id===row.id)||{id:row.id}));
  const canFollow=oldRows.length===newRows.length&&bound.every((item,i)=>item?.pass&&oldRows[i].id===newRows[i].id);
  const oldReturn=parent.bodyPlan?.final_return,newReturn=result.body.built.plan?.final_return;
  const genuineReturn=oldReturn?.actual_duration_s>0&&newReturn?.actual_duration_s>0&&
   parent.r12Plan.end===plan.end&&hash(parent.r12Plan.end_scope??null)===hash(plan.end_scope??null);
  const sections=canFollow?[...bound,...(genuineReturn?[{old:[oldReturn.start_s,oldReturn.end_s],
   next:[newReturn.start_s,newReturn.end_s]}]:[])]:[];
  return parts[part].map(id=>({id,mode:timeline(a.get(id),b.get(id),durations,sections)}));
 });
 return {pass:rows.length>0&&rows.every(row=>row.mode),duration_s:durations,channels:rows};
}

const eyeStart=a=>a.binding.time_s+a.offset_s;
const blinkLength=a=>require('./r15-blink-cadence.cjs').length(a);
const details=a=>Object.fromEntries(['kind','eyes','cycles','target','level','move_s','end','close_s','closed_s','open_s','gap_s']
 .filter(k=>a[k]!==undefined).map(k=>[k,a[k]]));
function resolvedEyeEvent(plan,body,anchor,eyeActions){
 try{return require('./r15-execute.cjs').event(plan,body,anchor,eyeActions)+(anchor?.offset_s||0);}
 catch(error){if(['CANCELLED','JOB_TIMEOUT'].includes(error.code))throw error;return null;}
}

function eyeSections(parent,plan,result,old,next,side){
 if(old.id!==next.id||hash(details(old))!==hash(details(next)))return null;
 const before=parent.r12Plan.eyes.find(e=>e.id===old.id),after=plan.eyes.find(e=>e.id===next.id);
 const oldStart=eyeStart(old),newStart=eyeStart(next);
 const oldBody={...parent.r12Body,built:{motion:parent.motion}};
 if(!close(oldStart,newStart)){
  const same=before?.at?.task&&hash(before.at)===hash(after?.at??null)&&
   close(oldStart,resolvedEyeEvent(parent.r12Plan,oldBody,before.at,parent.eyePlan.actions))&&
   close(newStart,resolvedEyeEvent(plan,result.body,after.at,result.eye.plan.actions));
  const rebound=require('./r15-eye-follow.cjs').bindingPreserved(plan,parent,result,old,next,before,after);
  if(!same&&!rebound)return null;
 }
 if(old.kind==='blink')return [{old:[oldStart,oldStart+blinkLength(old)],next:[newStart,newStart+blinkLength(next)]}];
 const end=a=>a.end.mode==='return_default'?a.end.transition_s:0;
 const exit=end(old),oldMove=oldStart+old.move_s,newMove=newStart+next.move_s;
 const oldHold=oldMove+old.hold_s,newHold=newMove+next.hold_s;
 if(!close(old.hold_s,next.hold_s)&&(!before?.hold_until?.task||hash(before.hold_until)!==hash(after?.hold_until??null)||
    !close(oldHold+exit,resolvedEyeEvent(parent.r12Plan,oldBody,before.hold_until))||
    !close(newHold+exit,resolvedEyeEvent(plan,result.body,after.hold_until))))return null;
 const returns=exit>0&&(!old.end.sides||old.end.sides.includes(side));
 return [
  ...(old.move_s>TOL?[{old:[oldStart,oldMove],next:[newStart,newMove]}]:[]),
  {old:[oldMove,oldHold],next:[newMove,newHold],hold:true},
  ...(returns?[{old:[oldHold,oldHold+exit],next:[newHold,newHold+exit]}]:[]),
 ];
}

function eyes(parent,plan,result,excluded=[],window=null){
 if(!parent)return {pass:false,reason:'No successful parent'};
 const before=parent.eyeMotion,after=result.eye.built.motion;
 const a=samples(before),b=samples(after),durations=[before.Meta.Duration,after.Meta.Duration];
 const lanes={lid:['open'],gaze:['x','y'],smile:['smile']};
 const rows=['left','right'].flatMap(side=>Object.entries(lanes).flatMap(([lane,axes])=>{
  if(excluded.includes(side+':'+lane))return [];
  const select=actions=>actions.filter(r=>(r.eyes===side||r.eyes==='both')&&Expression.lane(r.kind)===lane)
   .sort((x,y)=>eyeStart(x)-eyeStart(y));
  const old=select(parent.eyePlan.actions),next=select(result.eye.plan.actions);
  const rows=old.map((action,i)=>next[i]&&eyeSections(parent,plan,result,action,next[i],side));
  const sections=old.length===next.length&&rows.every(Boolean)?rows.flat():[];
  return axes.flatMap(axis=>{
   const id='logic.'+side+'.'+axis,x=a.get(id),y=b.get(id);
   if(axis==='smile'&&!x&&!y)return [];
   let mode=window?x&&y&&window[0]>=0&&window[1]<=Math.min(...durations)+TOL&&
    sameSection(x,y,window,window,true)&&'same_clock':timeline(x,y,durations,sections);
   if(!mode&&axis==='smile'&&!!x!==!!y&&constant(x||y,[0,x?durations[0]:durations[1]],0))mode='neutral_optional_channel';
   return [{id,mode}];
  });
 }));
 return {pass:rows.every(row=>row.mode),duration_s:durations,channels:rows};
}

function eyeEvents(parent,plan,result,refs,selectedSides=null){
 if(!parent)return {pass:false,events:[]};
 const before=samples(parent.eyeMotion),after=samples(result.eye.built.motion);
 const events=refs.map(ref=>{
  const matches=parent.r12Plan.eyes.filter(eye=>names(eye).includes(ref));
  if(matches.length!==1)return {ref,pass:false};
  const [event]=matches,old=parent.eyePlan.actions.find(action=>action.id===event.id);
  const next=result.eye.plan.actions.find(action=>action.id===event.id);
  if(!old||!next)return {ref,pass:false};
  const lane=Expression.lane(event.kind);
  const axes=lane==='gaze'?['x','y']:lane==='lid'?['open']:['smile'];
  const sides=(event.side==='both'?['left','right']:[event.side]).filter(side=>!selectedSides||selectedSides.includes(side));
  const pass=sides.length>0&&sides.every(side=>{
   const sections=eyeSections(parent,plan,result,old,next,side);
   return sections&&axes.every(axis=>{
    const id='logic.'+side+'.'+axis;
    const a=before.get(id),b=after.get(id);
    return a&&b&&sections.every(({old,next,hold})=>sameSection(a,b,old,next,hold));
   });
  });
  return {ref,id:event.id,old_start_s:eyeStart(old),new_start_s:eyeStart(next),pass};
 });
 return {pass:events.every(e=>e.pass),events};
}

module.exports={body,eyes,eyeEvents,taskTiming};
