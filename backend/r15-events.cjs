'use strict';

// Compiler rows provide event boundaries. Curve observations provide independent
// evidence of motion within those boundaries. They are different evidence.
const POLICY='r15-action-events-1', TOL=1e-5;
const CONTINUATION_WINDOW_POLICY='r15-continue-derived-window-1';
const CONTINUATION_GUIDE='With a uniquely matching continue task in a new design, omit scope; use the same body part and the same duration in seconds. The compiler binds its actual continue_start and continue_end. If no unique continue task is supplied, supply an explicit interval.';
const RETURN_START_POLICY='r15-return-start-event-1';
const RETURN_START_GUIDE='Check the observed start of each participant’s return. Omit scope for synchronization, or give only from for an exact start. A uniquely established preceding continue_end is bound by the program. An explicit closed interval is still respected.';
const FIELDS={
 motion_start:'start_s', arrival:'arrival_s', hold_start:'end_s',
 hold_end:'hold_end_s', motion_end:'end_s', continue_start:'start_s',
 continue_end:'end_s'
};
const LEGACY={start:'motion_start',end:'motion_end',arrival:'arrival',hold_end:'hold_end'};
const KINDS=[...Object.keys(FIELDS),'return_start','return_end','group_end'];
const PREDICATES=['before','parallel','moving_duration','continues_after','return_together'];
const GUIDE={
 unit:'seconds',interval:'[from,to); coincident boundary alone is not overlap',
 events:KINDS,
 before:'All first tasks finish (including an assigned hold) no later than any second task starts.',
 parallel:'All specified participants have actual motion in a common positive-length interval; use the explicit window if present.',
 moving_duration:'Measure nonconstant motion per specified participant. Supply an explicit interval or named subject tasks; exclude final return from subject-task windows.',
 continues_after:'Specify an interval whose start is the later trigger and end is the continuation endpoint. The subject must already be moving into the trigger and continue without a stationary interval for the specified seconds.',
 return_together:'Specified participants actually begin moving toward a scheduled return together; final standby is a separate final_state requirement.'
};
const list=value=>Array.isArray(value)?value:[];
const rowIds=(plan,row)=>[row.task_id||row.id,row.name,plan.tasks?.find(t=>t.id===(row.task_id||row.id))?.group_name].filter(Boolean);
const matching=(plan,events,refs,kind)=>events.filter(e=>e.kind===kind&&e.task_id&&refs.some(ref=>rowIds(plan,e).includes(ref)||e.task_id===ref));
function compilerField(kind,row){
 const k=LEGACY[kind]||kind;
 if(k.startsWith('continue_')&&!row.continuation)return undefined;
 if(row.arrival_hold&&k==='hold_start')return row.arrival_hold.start_s;
 if(row.arrival_hold&&k==='hold_end')return row.arrival_hold.end_s;
 return row[FIELDS[k]];
}
function explicitReturns(plan,body,facts){
 const G=require('./runtime-v04/generated.cjs'),{M,config}=require('./runtime-v04/core.cjs');
 const models=M.prepareMotion(body.built.motion,config,{mode:'raw'}).models;
 const rows=[];
 for(const part of ['left_arm','right_arm','head']){
  const tasks=body.tasks.filter(t=>t.part===part).sort((a,b)=>a.start_s-b.start_s);
  const task=tasks.findLast(t=>plan.tasks.find(p=>p.id===t.id)?.tool!=='hold');
  if(!task||!task.arrival_hold&&plan.tasks.find(p=>p.id===task.id)?.tool!=='move')continue;
  const start=task.arrival_hold?.end_s??task.start_s,end=task.arrival_hold?task.end_s:task.arrival_s;
  if(end-start<=TOL)continue;
  const observed=facts.parts[part],channels=models.filter(m=>G.parts[part].includes(m.id));
  const differs=channels.some(m=>Math.abs(M.evaluate(m,start,1)[0]-G.standby[m.id])>TOL);
  const atStandby=channels.length===G.parts[part].length&&channels.every(m=>{
   if(Math.abs(M.evaluate(m,end,-1)[0]-G.standby[m.id])>TOL)return false;
   if(facts.duration_s-end<=TOL)return true;
   const bounds=M.analyzeModel(M.clipModel(m,end,facts.duration_s));
   return Math.max(Math.abs(bounds.min-G.standby[m.id]),Math.abs(bounds.max-G.standby[m.id]))<=TOL;
  });
  const motion=observed?.intervals.filter(i=>i.moving&&i.end>start+TOL&&i.start<end-TOL)||[];
  if(differs&&atStandby&&motion.length)rows.push({part,start:Math.max(start,motion[0].start),end:Math.min(end,motion.at(-1).end),taskId:task.id});
 }
 return rows;
}
function gazeReturns(result){
 const {M,config}=require('./runtime-v04/core.cjs');
 const {built,plan}=result.eye;
 const models=M.prepareMotion(built.motion,config,{mode:'raw'}).models;
 const rows=[];
 for(const scheduled of built.schedule){
  const action=plan.actions.find(item=>item.id===scheduled.action_id);
  if(!action||action.kind!=='gaze_to')continue;
  const neutralTarget=action.target?.x===0&&action.target?.y===0;
  for(const segment of scheduled.segments.filter(segment=>segment.kind==='return_default'||neutralTarget&&segment.kind==='gaze_to')){
   const {start_s:start,end_s:end}=segment;
   if(end-start<=TOL)continue;
   for(const side of action.eyes==='both'?['left','right']:[action.eyes]){
    const curves=['x','y'].map(axis=>models.find(item=>item.id==='logic.'+side+'.'+axis));
    if(curves.some(curve=>!curve))continue;
    const from=curves.map(curve=>M.evaluate(curve,start,1)[0]);
    const to=curves.map(curve=>M.evaluate(curve,end,-1)[0]);
    if(Math.hypot(...from)<=TOL||Math.hypot(...to)>TOL)continue;
    rows.push({start,end,part:side+'_eye',taskId:action.id});
   }
  }
 }
 return rows;
}
function expressionReturns(result,facts){
 const Expression=require('./eye-expression.cjs'),{M,config}=require('./runtime-v04/core.cjs');
 const {built,plan}=result.eye;
 const models=M.prepareMotion(built.motion,config,{mode:'raw'}).models;
 const rows=[];
 for(const scheduled of built.schedule){
  const action=plan.actions.find(item=>item.id===scheduled.action_id);
  if(!Expression.isExpression(action?.kind))continue;
  const axis=Expression.axis(action.kind),neutral=axis==='open'?1:0;
  for(const segment of scheduled.segments.filter(s=>s.kind==='return_default'||
    action.level===neutral&&s.kind==='expression_to')){
   const {start_s:start,end_s:end}=segment;
   if(end-start<=TOL)continue;
   for(const side of action.eyes==='both'?['left','right']:[action.eyes]){
    const curve=models.find(item=>item.id==='logic.'+side+'.'+axis);
    if(!curve||Math.abs(M.evaluate(curve,start,1)[0]-neutral)<=TOL||
       Math.abs(M.evaluate(curve,end,-1)[0]-neutral)>TOL)continue;
    if(facts.duration_s>end+TOL){
     const {min,max}=M.analyzeModel(M.clipModel(curve,end,facts.duration_s));
     if(Math.max(Math.abs(min-neutral),Math.abs(max-neutral))>TOL)continue;
    }
    rows.push({start,end,part:side+'_eye',taskId:action.id,axis});
   }
  }
 }
 return rows;
}

function namedEyeReturns(plan,rows,gaze,expressions){
 const names=plan.normalization?.find(note=>note.rule==='named-standby-return-1')?.added_tasks;
 if(!names?.length)return rows;
 const returning=plan.eyes.filter(eye=>names.includes(eye.name));
 if(!returning.length)return rows;
 const bySide=['left','right'].map(side=>({
  part:side+'_eye',actions:returning.filter(eye=>[side,'both'].includes(eye.side))
 })).filter(group=>group.actions.length);
 const output=rows.filter(row=>!bySide.some(group=>group.part===row.part));
 for(const {part,actions} of bySide){
  const measured=actions.map(action=>
   [...gaze,...expressions].filter(row=>row.part===part&&row.taskId===action.id));
  if(measured.some(matches=>matches.length!==1))continue;
  const tracks=measured.map(([track])=>track);
  if(!tracks.every(track=>near(track.start,tracks[0].start)))continue;
  output.push({part,start:tracks[0].start,end:Math.max(...tracks.map(track=>track.end)),
   taskIds:tracks.map(track=>track.taskId),source:'actual_named_logical_track_returns'});
 }
 return output;
}

function timeline(plan,result,facts){
 const events=[],add=(kind,seconds,part,task_id,source,depends_on=[],name=null)=>{
  if(!Number.isFinite(seconds))return;
  events.push({id:(task_id||part||'group')+'/'+kind,kind,part,task_id,name,time_s:seconds,unit:'seconds',source,depends_on});
 };
 const rows=Object.values(result.body.events||{}),findEvent=(ref,kind)=>{
  const hits=require('./r15-eye-clock.cjs').enabled(plan)?facts.windows.filter(w=>rowIds(plan,w).includes(ref)):rows.filter(r=>rowIds(plan,r).includes(ref));
  return hits.map(r=>r.id+'/'+(LEGACY[kind]||kind));
 };
 for(const w of facts.windows){
  const task=plan.tasks.find(t=>t.id===w.id),kind=task?'body_compiler':'eye_compiler';
  const eye=result.eye?.built.schedule?.find(a=>a.action_id===w.id);
  const typedEyes=require('./r15-eye-clock.cjs').enabled(plan);
  const gazeArrival=eye?.segments.find(s=>s.kind==='gaze_to'||typedEyes&&s.kind==='expression_to')?.end_s??w.start;
  const gazeHoldEnd=eye?.segments.find(s=>s.kind==='return_default')?.start_s??w.hold_end;
  const row={...w,start_s:w.start,arrival_s:eye&&eye.kind!=='blink'?gazeArrival:w.arrival,
   end_s:eye&&eye.kind!=='blink'?gazeArrival:w.end,hold_end_s:eye&&eye.kind!=='blink'?gazeHoldEnd:w.hold_end};
  const binding=eye?.binding;
  const dependencies=task?.start?.after?findEvent(task.start.after,task.start.event||'end'):
   (binding?.task_ids||[]).map(id=>id+'/'+(LEGACY[binding.event]||binding.event));
  for(const event of Object.keys(FIELDS)){
   const dependenciesForEvent=event==='motion_start'||event==='continue_start'?dependencies:[w.id+'/motion_start'];
   if(eye?.kind==='blink'&&['arrival','hold_start','hold_end'].includes(event))continue;
   add(event,compilerField(event,row),w.part,w.id,kind,dependenciesForEvent,w.name);
  }
 }
 const b=result.body,final=b.built.plan.final_return,scoped=b.adjustments?.find(a=>a.rule==='scoped-final-return-4');
 const start=scoped?.start_s??(final?.actual_duration_s>0?final.start_s:b.adjustments?.some(a=>a.rule==='complete-body-eye-final-state-tail-1')&&plan.end==='standby'?Math.max(0,...b.tasks.map(t=>t.hold_end_s)):null);
 const end=scoped?start+scoped.duration_s:final?.actual_duration_s>0?start+final.actual_duration_s:b.body_completed_s;
 const scope=scoped?.parts?.flatMap(p=>p==='arms'?['left_arm','right_arm']:[p])||Object.keys(facts.parts);
 if(Number.isFinite(start)&&Number.isFinite(end)&&end>start+TOL){
  for(const part of scope){
   const moving=(facts.parts[part]?.intervals||[]).filter(i=>i.moving&&i.end>start+TOL&&i.start<end-TOL);
   if(!moving.length)continue;
   const from=Math.max(start,moving[0].start),to=Math.min(end,moving.at(-1).end);
   add('return_start',from,part,null,'compiler_return_and_actual_motion',b.tasks.filter(t=>t.part===part).map(t=>t.id+'/hold_end'));
   add('return_end',to,part,null,'compiler_return_and_actual_motion',[part+'/return_start']);
  }
 }
 if(require('./r15-draft-interface.cjs').usesSharedTimeline(plan.draft_interface_policy)){
  for(const row of explicitReturns(plan,b,facts)){
   if(events.some(e=>e.part===row.part&&e.kind==='return_start'))continue;
   add('return_start',row.start,row.part,null,'explicit_return_and_actual_motion',[row.taskId+'/motion_start']);
   add('return_end',row.end,row.part,null,'explicit_return_and_actual_motion',[row.part+'/return_start']);
  }
 }
 if(plan.mixed_return_evidence){
  const rows=gazeReturns(result);
  const sourceMotion=require('./r15-draft-interface.cjs').usesSourceMotion(plan.draft_interface_policy)&&
   plan.normalization?.some(row=>row.rule==='source-bound-arm-arrival-return-1');
  const namedReturn=require('./r15-publication.cjs').usesTrackReturn(plan.publication_policy)&&
   plan.normalization?.some(row=>row.rule==='named-standby-return-1');
  const mergeExpressions=require('./r15-draft-interface.cjs').usesCodexLinkedCreate(plan.draft_interface_policy)||sourceMotion;
  const expressions=namedReturn||mergeExpressions?expressionReturns(result,facts):[];
  const originalGaze=namedReturn?rows.map(row=>({...row})):rows;
  if(mergeExpressions){
   for(const row of expressions){
    const existing=rows.find(entry=>entry.part===row.part&&Math.abs(entry.start-row.start)<=TOL);
    if(existing)existing.end=Math.max(existing.end,row.end);
    else rows.push(row);
   }
  }
  const evidence=namedReturn?namedEyeReturns(plan,rows,originalGaze,expressions):rows;
  for(const row of evidence){
   const source=row.source||(row.axis?'actual_logical_expression_return':'actual_logical_gaze_return');
   add('return_start',row.start,row.part,null,source,(row.taskIds??[row.taskId]).map(id=>id+'/motion_start'));
   add('return_end',row.end,row.part,null,source,[row.part+'/return_start']);
  }
 }
 const dwell=require('./r15-event-dwell.cjs');
 if(dwell.requested(plan)){
  const observed=dwell.lastMotion(dwell.curves(b.built.motion,result.eye.built.motion),facts.duration_s);
  add('return_end',observed,null,null,'last_actual_body_or_eye_motion',
   events.filter(e=>e.kind==='return_end').map(e=>e.id));
 }
 add('group_end',facts.duration_s,null,null,'serialized_group_duration',events.filter(e=>['return_end','hold_end'].includes(e.kind)).map(e=>e.id));
 return {policy:POLICY,unit:'seconds',events};
}
function reference(a,plan,facts,parent){
 if(!a)return null;
 const events=facts.action_timeline?.events||[];
 if(Number.isFinite(a.at_s))return a.at_s+(a.offset_s||0);
 if(a.event_id){
  const e=events.find(e=>e.id===a.event_id);
  return e?e.time_s+(a.offset_s||0):null;
 }
 const kind=LEGACY[a.event]||a.event||'motion_end';
 if(a.task==='parent')return parent?(kind==='motion_start'?0:parent.motion.Meta.Duration)+(a.offset_s||0):null;
 if(a.task==='group'&&kind==='motion_start')return a.offset_s||0;
 if(a.task==='group'&&['group_end','motion_end','hold_end'].includes(kind))return facts.duration_s+(a.offset_s||0);
 if(a.task==='group'&&kind==='return_end'){
  const completed=events.find(e=>e.id==='group/return_end');
  return completed?completed.time_s+(a.offset_s||0):null;
 }
 const hits=a.task?matching(plan,events,[a.task],kind):events.filter(e=>e.kind===kind&&(!a.part||e.part===a.part));
 if(!hits.length||!a.task&&new Set(hits.map(e=>e.time_s)).size!==1)return null;
 return Math.max(...hits.map(e=>e.time_s))+(a.offset_s||0);
}
function validEndpoint(a){
 if(!a)return false;
 if(Number.isFinite(a.at_s))return !a.event_id&&!a.event&&!a.task&&!a.part;
 if(a.event_id)return !a.event&&!a.task&&!a.part;
 const event=LEGACY[a.event]||a.event;
 return KINDS.includes(event)&&Boolean(a.task||a.part||['group_end','return_start','return_end'].includes(event));
}
function validInterval(scope){
 return scope?.kind==='interval'&&validEndpoint(scope.from)&&validEndpoint(scope.to);
}
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=TOL;
const uniqueTask=(tasks,name)=>{
 const matches=tasks.filter(t=>t.name===name);
 return matches.length===1?matches[0]:null;
};
const absolute=anchor=>anchor&&validEndpoint(anchor)&&Number.isFinite(anchor.at_s)?anchor.at_s+(anchor.offset_s||0):null;
const scopedEvent=(anchor,task,event)=>anchor?.task===task.name&&anchor.event===event&&!anchor.offset_s&&!anchor.event_id&&anchor.at_s===undefined;
function plannedContinueStart(task,tasks){
 const start=task.start;
 if(!start||start.offset_s)return null;
 if(!start.after)return Number.isFinite(start.at_s)?start.at_s:null;
 if(!['start','motion_start'].includes(start.event))return null;
 const trigger=uniqueTask(tasks,start.after);
 return trigger?.start&&!trigger.start.after&&Number.isFinite(trigger.start.at_s)?
  trigger.start.at_s+(trigger.start.offset_s||0):null;
}
// Keep absolute user windows as written. They can also identify a continue
// alias if their boundaries match the uniquely declared start and duration.
function continuationMatches(r,task,tasks){
 if(r.predicate!=='continues_after'||r.parts.length!==1||r.parts[0]!==task.part||
    r.unit!=='seconds'||!(r.value>0)||!near(r.value,task.duration_s)||
    r.tasks?.some(name=>name!==task.name&&name!==task.continues))return false;
 const {scope}=r;
 if(!validInterval(scope))return false;
 if(scopedEvent(scope.from,task,'continue_start')&&scopedEvent(scope.to,task,'continue_end'))return true;
 const start=plannedContinueStart(task,tasks);
 return start!==null&&near(absolute(scope.from),start)&&near(absolute(scope.to),start+task.duration_s);
}
function bindReturnStarts(requirements,tasks,normalization){
 for(const r of requirements){
  if(r.predicate!=='return_together'||r.origin==='inherited'||r.scope?.to||r.scope?.kind==='tasks')continue;
  const returning=tasks.filter(t=>r.parts.includes(t.part));
  const matches=returning.filter(t=>{
   if(t.tool!=='continue'||!uniqueTask(tasks,t.name)||!t.continues)return false;
   const original=uniqueTask(tasks,t.continues),trigger=uniqueTask(tasks,t.start?.after);
   if(!original||original.part!==t.part||!trigger||!r.parts.includes(trigger.part))return false;
   if(returning.some(other=>![t,original,trigger].includes(other)||other.hold_s))return false;
   if(requirements.filter(req=>continuationMatches(req,t,tasks)).length!==1)return false;
   const stated=r.scope?.from;
   if(!stated||scopedEvent(stated,t,'continue_end'))return true;
   const start=plannedContinueStart(t,tasks);
   return start!==null&&near(absolute(stated),start+t.duration_s);
  });
  if(matches.length!==1)continue;
  const [task]=matches;
  normalization.push({rule:RETURN_START_POLICY,requirement_id:r.id,anchor:{task:task.name,event:'continue_end'},
   declared_start:r.scope?.from?structuredClone(r.scope.from):null,
   reason:'Measure the synchronized return against the actual end of the unique preceding continuation.'});
 }
}
// A continue node is a compiler alias onto the original moving track. Bind
// both boundaries to that alias rather than re-encoding the scheduled time.
function bindContinuationWindows(requirements,tasks,normalization){
 const byName=name=>tasks.filter(t=>t.name===name);
 for(const requirement of requirements){
  if(requirement.predicate!=='continues_after'||requirement.origin==='inherited'||requirement.scope!==undefined||
     requirement.parts.length!==1||requirement.unit!=='seconds'||!(requirement.value>0))continue;
  const matches=tasks.filter(t=>{
   if(t.tool!=='continue'||t.part!==requirement.parts[0]||Math.abs(t.duration_s-requirement.value)>TOL||
      !Number.isFinite(t.duration_s)||!t.name||byName(t.name).length!==1)return false;
   if(requirement.tasks?.some(name=>name!==t.continues&&name!==t.name))return false;
   if(!t.continues||t.continues===t.name)return false;
   const originals=byName(t.continues);
   if(originals.length!==1||originals[0].part!==t.part||originals[0].tool!=='oscillate')return false;
   if(tasks.filter(other=>other.continues===t.continues&&other.part===t.part).length!==1)return false;
   const start=t.start;
   if(!start)return false;
   if(!start.after)return Number.isFinite(start.at_s);
   const trigger=byName(start.after);
   return trigger.length===1&&trigger[0].name!==t.name&&trigger[0].tool!=='continue'&&
    Object.hasOwn(FIELDS,LEGACY[start.event]||start.event||'motion_end');
  });
  if(matches.length!==1)continue;
  const [node]=matches;
  requirement.scope={kind:'interval',from:{task:node.name,event:'continue_start'},to:{task:node.name,event:'continue_end'}};
  normalization.push({rule:CONTINUATION_WINDOW_POLICY,requirement_id:requirement.id,track:node.part,continuation:node.name,
   original_task:node.continues,planned_trigger:structuredClone(node.start),duration_s:node.duration_s,
   before:null,after:structuredClone(requirement.scope),semantic_change:false});
 }
}
function diagnostics(r,{returnStartPolicy=null,mixedReturn=false}={}){
 if(r.first_event!==undefined&&r.predicate!=='before')return [{kind:'unexpected_first_event',field:'first_event',predicate:r.predicate}];
 if(!PREDICATES.includes(r.predicate))return [];
 const row=(kind,field)=>({kind,field,predicate:r.predicate});
 const startOnly=returnStartPolicy===RETURN_START_POLICY&&r.predicate==='return_together'&&
  r.scope?.to===undefined&&validEndpoint(r.scope?.from);
 if(r.scope?.kind==='interval'&&!validInterval(r.scope)&&!startOnly)return [row('invalid_event_window','scope')];
 if(r.predicate==='moving_duration'&&!validInterval(r.scope)&&!(r.scope?.kind!=='all'&&r.tasks?.length))return [row('motion_subject_window_required','scope')];
 if(r.predicate==='continues_after'&&!validInterval(r.scope))return [row('continuation_trigger_and_endpoint_required','scope')];
 const eligible=['left_arm','right_arm','head',...(mixedReturn&&r.predicate==='return_together'?['eyes','left_eye','right_eye']:[])];
 if(['return_together','continues_after'].includes(r.predicate)&&(!r.parts?.length||r.parts.some(part=>!eligible.includes(part))))return [row(mixedReturn?'unsupported_event_subject':'body_subject_required','parts')];
 if(r.predicate==='return_together'&&eachPart(r).length<2)return [row('several_return_participants_required','parts')];
 if(r.predicate==='continues_after'&&(!(r.value>0)||r.unit!=='seconds'))return [row('positive_seconds_required','value')];
 return [];
}
function intersections(a,b){
 return a.flatMap(x=>b.flatMap(y=>{
  const start=Math.max(x.start,y.start),end=Math.min(x.end,y.end);
  return end-start>TOL?[{start,end}]:[];
 }));
}
function eachPart(r){
 return [...new Set(list(r.parts).flatMap(p=>p==='eyes'?['left_eye','right_eye']:[p]))];
}
function firstBoundary(plan,requirement,event){
 if(requirement.first_event)return requirement.first_event;
 const from=requirement.scope?.from,kind=LEGACY[from?.event]||from?.event;
 if(['arrival','motion_end','hold_end'].includes(kind)&&rowIds(plan,event).includes(from.task))return kind;
 const eye=plan.eyes?.find(a=>a.id===event.task_id);
 if(!eye)return 'hold_end';
 if(eye.kind==='blink')return 'motion_end';
 const explicitHold=plan.semantic_contract.requirements.some(r=>r.predicate==='hold'&&
  r.origin!=='system_design'&&r.tasks?.some(ref=>[eye.id,eye.name].includes(ref)));
 return explicitHold?'hold_end':'arrival';
}
function observedArrivalOrder(firstTasks,ends,starts,events,parts,spans){
 const motion=(event,from,to)=>{
  const lanes=event.part==='eyes'?['left_eye','right_eye'].filter(part=>parts.includes(part)):[event.part];
  return lanes.map(part=>({part,event_id:event.id,moving:spans(part,from,to,event.task_id)?.filter(row=>row.moving)??[]}));
 };
 const sources=ends.flatMap(end=>{
  const start=firstTasks.find(event=>event.task_id===end.task_id);
  return motion(end,start.time_s,end.time_s);
 });
 const followers=starts.flatMap(start=>{
  const end=events.find(event=>event.kind==='motion_end'&&event.task_id===start.task_id);
  return motion(start,start.time_s,end?.time_s??start.time_s);
 });
 const actual={method:'arrival_and_onset_from_serialized_motion',sources,followers};
 if(!sources.length||!followers.length||[...sources,...followers].some(lane=>!lane.moving.length))
  return {actual,complete:false};
 return {actual:{...actual,first_end_s:Math.max(...sources.map(lane=>lane.moving.at(-1).end)),
  second_start_s:Math.min(...followers.map(lane=>lane.moving[0].start))},complete:true};
}
function measure(plan,r,facts,parent,spans){
 const events=facts.action_timeline?.events||[],subjects=list(r.tasks),other=list(r.other_tasks),parts=eachPart(r);
 const insufficient=(reason,actual=null)=>({status:'insufficient',message:reason,actual});
 const decided=(pass,actual)=>({status:pass?'satisfied':'violated',actual});
 const problems=diagnostics(r,{returnStartPolicy:plan.return_start_policy,mixedReturn:plan.mixed_return_evidence});
 if(problems.length)return insufficient('Missing or invalid canonical event references.',{issues:problems});
 if(r.predicate==='return_together'&&plan.return_start_policy===RETURN_START_POLICY){
  const explicit=r.scope?.kind==='interval',from=explicit?reference(r.scope.from,plan,facts,parent):null,
   to=explicit&&r.scope.to?reference(r.scope.to,plan,facts,parent):null;
  const binding=plan.normalization?.find(n=>n.rule===RETURN_START_POLICY&&n.requirement_id===r.id);
  const expected=binding?reference(binding.anchor,plan,facts,parent):null;
  const matches=parts.map(part=>events.filter(e=>e.kind==='return_start'&&e.part===part));
  if(matches.some(group=>group.length>1))return insufficient('A participant has more than one candidate return start.',{parts});
  const returns=matches.map(group=>group[0]||null);
  const actual={parts,return_events:returns,event_ids:returns.filter(Boolean).map(e=>e.id),
   ...(explicit?{declared_start_s:from,declared_end_s:to}:{}),
   ...(binding?{start_binding:{...binding.anchor,observed_continue_end_s:expected}}:{})};
  if((explicit&&(from===null||from<0||from>facts.duration_s+TOL||
    (r.scope.to&&(to===null||to<from-TOL||to>facts.duration_s+TOL))))||
    (binding&&(expected===null||expected<0||expected>facts.duration_s+TOL)))
   return insufficient('An explicit or derived return-start reference cannot be measured.',actual);
  if(returns.some(e=>!e))return decided(false,actual);
  const ts=returns.map(e=>e.time_s),synchronized=Math.max(...ts)-Math.min(...ts)<=TOL;
  const declaredMatches=!explicit||ts.every(t=>to===null?near(t,from):t>=from-TOL&&t<=to+TOL);
  return decided(synchronized&&declaredMatches&&(!binding||ts.every(t=>near(t,expected))),actual);
 }
 const explicit=r.scope?.kind==='interval',lo=explicit?reference(r.scope.from,plan,facts,parent):0,hi=explicit?reference(r.scope.to,plan,facts,parent):facts.duration_s;
 if(lo===null||hi===null||lo<0||hi>facts.duration_s+TOL||hi-lo<TOL)return insufficient('Required event window is not identifiable from the actual timeline.',{interval_s:[lo,hi]});
 const lookup=(ids,k)=>matching(plan,events,ids,k);
 if(r.predicate==='before'){
  const phases=require('./r15-draft-interface.cjs').usesFinishEvents(plan.draft_interface_policy);
  const firstTasks=lookup(subjects,'motion_start'),starts=lookup(other,'motion_start');
  const ends=phases?firstTasks.map(e=>events.find(end=>end.task_id===e.task_id&&end.kind===firstBoundary(plan,r,e))):
   lookup(subjects,'hold_end');
  if(!ends.length||ends.some(e=>!e)||!starts.length||
     subjects.some(id=>!lookup([id],phases?'motion_start':'hold_end').length)||
     other.some(id=>!lookup([id],'motion_start').length))return insufficient('No complete first/second task event sets.');
  const first_end_s=Math.max(...ends.map(e=>e.time_s)),second_start_s=Math.min(...starts.map(e=>e.time_s));
  if(parts.some(part=>!ends.concat(starts).some(e=>e.part===part||e.part==='eyes'&&part.endsWith('_eye'))))return insufficient('A specified participant has no matching sequence event.');
  if(r.first_event==='arrival'&&require('./r15-draft-interface.cjs').usesSourceArrivalOrder(plan.draft_interface_policy)){
   const source=require('./r15-arrival-order.cjs');
   const declared=source.extract(r.quote).filter(relation=>!relation.returning&&
    [...relation.source,...relation.follower].every(part=>parts.includes(part)));
   const matching=declared.filter(relation=>source.matchingRoles(relation,ends,starts));
   if(declared.length&&!matching.length)
    return insufficient('The source arrival and following movement are bound to the wrong parts.',{
     source_events:ends.map(event=>event.id),following_events:starts.map(event=>event.id),declared});
   const timing=observedArrivalOrder(firstTasks,ends,starts,events,parts,spans);
   if(!timing.complete)return insufficient('Actual moving curves are required for both the source arrival and following start.',timing.actual);
   const observed=timing.actual;
   const exact=matching.some(relation=>relation.exact);
   const matches=exact?observed.followers.every(lane=>near(lane.moving[0].start,observed.first_end_s)):
    observed.first_end_s<=observed.second_start_s+TOL;
   return decided(matches&&observed.first_end_s>=lo-TOL&&observed.second_start_s<=hi+TOL,
    {...observed,relation:exact?'same_time_as_arrival':'at_or_after_arrival'});
  }
  return decided(first_end_s<=second_start_s+TOL&&first_end_s>=lo-TOL&&second_start_s<=hi+TOL,{first_end_s,second_start_s,event_ids:[...ends,...starts].map(e=>e.id)});
 }
 if(r.predicate==='return_together'){
  const returns=parts.map(part=>events.find(e=>e.kind==='return_start'&&e.part===part));
  if(returns.some(e=>!e))return decided(false,{parts,return_events:returns.map(e=>e||null)});
  const ts=returns.map(e=>e.time_s);
  return decided(Math.max(...ts)-Math.min(...ts)<=TOL&&ts.every(t=>t>=lo-TOL&&t<=hi+TOL),{parts,return_events:returns,event_ids:returns.map(e=>e.id)});
 }
 const refs=[...subjects,...other],starts=lookup(refs,'motion_start'),ends=lookup(refs,'motion_end');
 if(refs.some(id=>!lookup([id],'motion_start').length||!lookup([id],'motion_end').length))return insufficient('A specified task has no actual motion boundaries.');
 const covered=(part,window)=>{
  const actual=spans(part,window.start,window.end,window.task_id);
  if(!actual)return null;
  return actual.filter(s=>s.moving).map(({start,end})=>({start,end}));
 };
 const subjectWindows=starts.map(s=>({part:s.part,task_id:s.task_id,event_ids:[s.id,s.task_id+'/motion_end'],start:Math.max(lo,s.time_s),end:Math.min(hi,ends.find(e=>e.task_id===s.task_id).time_s)}));
 const windowsFor=part=>refs.length?subjectWindows.filter(w=>w.part===part||w.part==='eyes'&&part.endsWith('_eye')):explicit||r.predicate==='continues_after'?[{start:lo,end:hi}]:[];
 if(r.predicate==='parallel'){
  const targets=subjectWindows.filter(w=>!parts.length||parts.includes(w.part)||w.part==='eyes'&&parts.some(p=>p.endsWith('_eye')));
  if(targets.length!==subjectWindows.length||parts.some(part=>!windowsFor(part).length))return insufficient('A specified participant has no matching subject window.');
  const groups=parts.length?parts.map(part=>({part,windows:windowsFor(part)})):targets.map(w=>({part:w.part,windows:[w]}));
  // With named tasks, all task references must overlap even if two belong
  // to the same participant. Do not substitute unrelated motion on a track.
  const tracks=(refs.length?targets.map(w=>({part:w.part,windows:[w]})):groups).flatMap(({part,windows})=>
   (part==='eyes'?['left_eye','right_eye']:[part]).map(side=>({part:side,windows,spans:windows.filter(w=>w.end-w.start>TOL).map(w=>covered(side,w))})));
  if(tracks.length<2||tracks.some(t=>t.spans.includes(null)))return insufficient('Not all reported participants have observed channels.',{tracks});
  const common=tracks.map(t=>t.spans.flat()).reduce((a,b)=>intersections(a,b));
  return decided(common.length>0,{tracks,overlaps:common,event_ids:[...starts,...ends].map(e=>e.id),interval_s:[lo,hi]});
 }
 const measured=[];
 for(const part of parts){
  const scopes=windowsFor(part).filter(w=>w.end-w.start>TOL);
  if(!scopes.length)return insufficient('No subject interval for the specified part.',{part,interval_s:[lo,hi]});
  const actual=scopes.map(w=>covered(part,w));
  if(actual.includes(null))return insufficient('No actual curve channels for the specified part.',{part});
  const merged=[];
  for(const segment of actual.flat().sort((a,b)=>a.start-b.start)){
   const last=merged.at(-1);
   if(last&&segment.start<=last.end+TOL)last.end=Math.max(last.end,segment.end);
   else merged.push({...segment});
  }
  const entering=r.predicate==='continues_after'?covered(part,{start:0,end:lo})?.some(i=>i.start<lo-TOL&&Math.abs(i.end-lo)<=TOL)??false:null;
  measured.push({part,subject_intervals:scopes,observed_motion_s:merged.reduce((n,s)=>n+s.end-s.start,0),motion:merged,entering_trigger:entering});
 }
 const pass=measured.length>0&&measured.every(m=>Math.abs(m.observed_motion_s-r.value)<=TOL&&m.entering_trigger!==false)&&
  (r.predicate!=='continues_after'||Math.abs(hi-lo-r.value)<=TOL);
 return decided(pass,{interval_s:[lo,hi],measurements:measured});
}
module.exports={POLICY,CONTINUATION_WINDOW_POLICY,CONTINUATION_GUIDE,RETURN_START_POLICY,RETURN_START_GUIDE,validEndpoint,validInterval,
 KINDS,PREDICATES,GUIDE,compilerField,timeline,reference,measure,diagnostics,bindContinuationWindows,bindReturnStarts,continuationMatches};
