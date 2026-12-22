'use strict';

const {isDeepStrictEqual:equal}=require('node:util');
const TIME=1e-5,EPS=1e-7;
const parts=values=>[...new Set((values??[]).flatMap(p=>p==='eyes'?['left_eye','right_eye']:
 p==='arms'?['left_arm','right_arm']:[p]))].sort();
const sorted=values=>[...(values??[])].sort();
const ids=r=>[...(r.tasks??[]),...(r.other_tasks??[]),r.scope?.from?.task,r.scope?.to?.task].filter(Boolean);
const trusted=(executed)=>executed?.audit?.pass===true&&executed.audit.mechanical?.pass===true;

function names(plan,window){
 const task=plan.tasks.find(t=>t.id===window.id);
 return [window.id,window.name,task?.group_name].filter(Boolean);
}

function entries(plan,result,changes){
 if(!changes.length||!trusted(result))return [];
 const requested=new Set(parts(changes.flatMap(change=>change.requirement?.parts??[])));
 if(!requested.size)return [];
 const {M,parts:channels}=require('./runtime-v04/core.cjs'),F=require('./r15-facts.cjs');
 const expression=require('./eye-expression.cjs');
 const body=F.models(result.body.built.motion),eye=F.models(result.eye.built.motion);
 return result.facts.windows.flatMap(w=>{
  const affected=parts([w.part]),actualEnd=Math.max(w.end,w.hold_end??w.end);
  if(!affected.some(p=>requested.has(p))||w.continuation||!Number.isFinite(w.start)||
     !Number.isFinite(actualEnd)||actualEnd-w.start<=TIME)return [];
  const axis=w.eye_kind==='blink'?'open':expression.isExpression(w.eye_kind)?expression.axis(w.eye_kind):null;
  const relevant=channels[w.part]??affected.flatMap(p=>p.endsWith('_eye')?
   (axis?[axis]:['x','y']).map(a=>'logic.'+p.split('_')[0]+'.'+a):[]);
  const models=relevant.map(id=>(channels[w.part]?body:eye).find(m=>m.id===id));
  if(!models.length||models.some(m=>!m))return [];
  const observed=models.map(m=>{
   const a=M.analyzeModel(M.clipModel(m,w.start,actualEnd));
   return {id:m.id,min:a.min,max:a.max,from:M.evaluate(m,w.start,1)[0],to:M.evaluate(m,actualEnd,-1)[0]};
  });
  return [{ref:'segment/'+w.id,kind:'revision_curve_segment',trusted_measurement:true,value:{
   task_id:w.id,task_name:w.name,parts:affected,interval_s:[w.start,actualEnd],arrival_s:w.arrival,motion_end_s:w.end,
   channels:observed,moving:observed.some(axis=>axis.max-axis.min>EPS)
  }}];
 });
}

function sourceMatches(plan,prior,change){
 const source=change.source;
 return source?.turn_id===plan.active_interpretation.original_turn_ids.at(-1)&&source.quote===prior.quote&&
  Number.isInteger(source.start)&&Number.isInteger(source.end)&&source.start>=0&&source.end>source.start&&
  plan.original_input.slice(source.start,source.end)===source.quote;
}

const slot=r=>[sorted(r.tasks),sorted(r.other_tasks),r.scope??null,r.axis??null,r.space??null];

function containsSource(plan,outer,inner,requirement){
 return inner?.turn_id===outer.turn_id&&Number.isInteger(inner.start)&&Number.isInteger(inner.end)&&
  inner.start>=outer.start&&inner.end<=outer.end&&inner.end>inner.start&&inner.quote===requirement.quote&&
  plan.original_input.slice(inner.start,inner.end)===inner.quote;
}

function preservedGazeTiming(change,{plan,parent,executed,catalog},affected,activeSource){
 if(change.requirement.predicate!=='preserve_eye_relations'||change.requirement.tasks?.length||change.requirement.scope||
    !affected.every(part=>part.endsWith('_eye'))||!parent?.record?.generated_files?.includes('r15-result-facts.json')||
    plan.parent?.run_id!==parent.record.run_id||plan.parent.version_id!==parent.record.plan_version?.version_id)return null;
 const edits=plan.changes.filter(edit=>edit.kind==='replace_eyes'&&edit.selected_eye_ids?.length===1&&
  equal(sorted(edit.eye_channels),affected.map(part=>part.split('_')[0]+':gaze'))&&
  equal({...edit.source,turn_id:edit.source?.turn_id==='current'?change.source.turn_id:edit.source?.turn_id},change.source));
 if(edits.length!==1)return null;
 const target=edits[0].selected_eye_ids[0];
 const prior=JSON.parse(parent.read('r15-result-facts.json'));
 const current=executed.facts;
 const window=(facts,id)=>facts.windows.find(w=>w.id===id&&!w.continuation&&equal(parts([w.part]),affected));
 const oldTarget=window(prior,target),newTarget=window(current,target);
 if(!oldTarget||!newTarget||Math.abs(oldTarget.start-newTarget.start)>TIME)return null;
 const clocks=(facts,part)=>['return_start','return_end'].map(kind=>{
  const events=facts.action_timeline?.events.filter(e=>e.part===part&&e.kind===kind)??[];
  return events.length===1?events[0].time_s:null;
 });
 const before=affected.map(part=>clocks(prior,part)),after=affected.map(part=>clocks(current,part));
 if(!before.every((times,i)=>times.every((value,j)=>Number.isFinite(value)&&Number.isFinite(after[i][j])&&
    Math.abs(value-after[i][j])<=TIME)&&times[0]>oldTarget.start&&times[1]>times[0]))return null;
 const returnStart=before[0][0];
 if(!before.every(times=>Math.abs(times[0]-returnStart)<=TIME))return null;
 const returns=current.windows.filter(w=>window(current,w.id)&&Math.abs(w.start-returnStart)<=TIME);
 if(returns.length!==1)return null;
 const selected=[newTarget,returns[0]];
 const starts=selected.map(w=>{
  const matching=plan.semantic_contract.requirements.filter(r=>r.predicate==='starts_at'&&r.origin==='user_explicit'&&
   equal(parts(r.parts),affected)&&equal(activeSource(r.id),change.source)&&r.tasks?.length===1&&names(plan,w).includes(r.tasks[0]));
  return matching.length===1?matching[0]:null;
 });
 if(starts.some(r=>!r)||starts[0].id===starts[1].id)return null;
 const readings=starts.map((r,i)=>{
  const actual=executed.audit.rows.find(row=>row.requirement_id===r.id&&row.predicate==='starts_at'&&row.status==='satisfied')?.actual;
  if(!Number.isFinite(actual?.observed_start_s)||Math.abs(actual.observed_start_s-selected[i].start)>TIME)return null;
  return catalog.find(entry=>entry.ref==='measurement/'+r.id&&entry.trusted_measurement&&entry.value.status==='satisfied');
 });
 const segments=selected.map(w=>catalog.find(e=>e.ref==='segment/'+w.id&&e.trusted_measurement&&e.value.moving));
 if(readings.some(r=>!r)||segments.some(s=>!s))return null;
 const relevant=new Set(affected.map(p=>'eyes/'+p.split('_')[0]));
 for(const e of current.action_timeline.events){
  if(selected.some(w=>w.id===e.task_id)||affected.includes(e.part)&&['return_start','return_end'].includes(e.kind))relevant.add('event/'+e.id);
 }
 return {kind:'revised_motion_segments',prior_requirement_id:change.requirement_id,source_turn_id:change.source.turn_id,
  parent_version_id:plan.parent.version_id,requirement_ids:starts.map(r=>r.id),parts:affected,
  measurement_refs:readings.map(r=>r.ref),segment_refs:segments.map(e=>e.ref),
  observation_refs:catalog.filter(e=>e.trusted_measurement&&relevant.has(e.ref)).map(e=>e.ref),
  eye_timing:{gaze_start_s:newTarget.start,return_bounds_s:after}};
}

function bind(change,{plan,parent,executed,catalog},legacy,{narrowOptionalSource=false,verifyParentGazeTiming=false}={}){
 const prior=change.requirement;
 if(!prior||prior.id!==change.requirement_id||!trusted(executed)||!plan.active_interpretation||
    !['superseded_requirements','revoked_requirements'].includes(change.kind))return null;
 const active=plan.semantic_contract.requirements;
 // A prior-version user edit still needs its existing verified before/after proof.
 // Same-turn repairs can only use the actual quote and active requirement records.
 const sameTurn=change.kind==='superseded_requirements'&&
  change.revision_basis==='machine_interpretation_revision_requires_independent_confirmation'&&
  ['user_explicit','system_design'].includes(prior.origin)&&sourceMatches(plan,prior,change);
 if(!legacy&&!sameTurn)return null;
 const affected=parts(prior.parts);
 if(!affected.length)return null;
 const activeSource=id=>plan.active_interpretation.requirement_sources.find(s=>s.requirement_id===id)?.source;
 const measuredTimeline=verifyParentGazeTiming&&sameTurn&&prior.origin==='user_explicit'?
  preservedGazeTiming(change,{plan,parent,executed,catalog},affected,activeSource):null;
 if(measuredTimeline)return measuredTimeline;
 const optionalSource=narrowOptionalSource&&sameTurn&&prior.origin==='system_design'&&prior.predicate==='design_intent';
 const matchesSource=r=>equal(activeSource(r.id),change.source)||optionalSource&&r.origin==='user_explicit'&&
  containsSource(plan,change.source,activeSource(r.id),r);
 const activeIds=legacy?.requirement_ids??(legacy?.requirement_id?[legacy.requirement_id]:[]);
 const matches=legacy?active.filter(r=>activeIds.includes(r.id)):active.filter(r=>
  r.id!==prior.id&&r.predicate===prior.predicate&&r.origin!=='inherited'&&
  equal(parts(r.parts),affected)&&matchesSource(r)&&equal(slot(r),slot(prior)));
 if(!matches.length||!legacy&&matches.length!==1)return null;
 const measurements=matches.filter(r=>r.predicate!=='design_intent').map(r=>{
  const measured=executed.audit.rows.find(row=>row.requirement_id===r.id&&row.predicate===r.predicate&&
   row.status==='satisfied'&&row.actual!=null);
  const ref='measurement/'+r.id;
  return measured&&catalog.some(e=>e.ref===ref&&e.kind==='predicate_result'&&e.trusted_measurement&&
   e.value.requirement_id===r.id&&e.value.status==='satisfied')?ref:null;
 });
 if(measurements.includes(null))return null;
 const qualitative=matches.every(r=>r.predicate==='design_intent');
 let selectors=[...new Set(matches.flatMap(ids))];
 if(qualitative&&!selectors.length){
  const phaseRequirements=active.filter(r=>r.predicate==='before'&&equal(parts(r.parts),affected)&&
   equal(activeSource(r.id),change.source));
  if(phaseRequirements.length===1)selectors=[...new Set(ids(phaseRequirements[0]))];
 }
 const windows=executed.facts.windows.filter(w=>parts([w.part]).every(part=>affected.includes(part)));
 const matched=selectors.map(ref=>windows.filter(w=>names(plan,w).includes(ref)));
 if(matched.some((group,i)=>!group.length||group.length>1&&
    !group.every(w=>plan.tasks.some(t=>t.id===w.id&&t.group_name===selectors[i]))))return null;
 const taskIds=new Set((selectors.length?matched.flat():windows).map(w=>w.id));
 const segments=catalog.filter(e=>e.kind==='revision_curve_segment'&&e.trusted_measurement&&taskIds.has(e.value.task_id));
 if(!segments.length||selectors.length&&[...taskIds].some(id=>!segments.some(e=>e.value.task_id===id)))return null;
 if(qualitative&&!affected.every(part=>segments.some(e=>e.value.parts.includes(part)&&e.value.moving)))return null;
 const segmentIds=new Set(segments.map(e=>e.value.task_id));
 const aliases=new Set([
  ...affected.map(part=>part.endsWith('_eye')?'eyes/'+part.split('_')[0]:'body/'+part),
  ...[...segmentIds].map(id=>'fk/task/'+id),
  ...(executed.facts.action_timeline?.events??[]).filter(e=>segmentIds.has(e.task_id)).map(e=>'event/'+e.id)
 ]);
 const observation_refs=catalog.filter(e=>e.trusted_measurement&&aliases.has(e.ref)).map(e=>e.ref);
 return {...legacy,kind:'revised_motion_segments',prior_requirement_id:prior.id,
  source_turn_id:change.source?.turn_id,requirement_ids:matches.map(r=>r.id),parts:affected,
  measurement_refs:measurements,segment_refs:segments.map(e=>e.ref),observation_refs,
  ...(qualitative?{assessment:'independent_meaning_on_measured_segments'}:{}),
  ...(optionalSource&&matches.some(r=>!equal(activeSource(r.id),change.source))?{source_span:'verified_narrowed_user_intent'}:{})};
}

module.exports={entries,bind};
