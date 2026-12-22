'use strict';

const {PHYSICAL}=require('./r15-measurement.cjs');
const axes={x:'lateral',y:'vertical',z:'forward'};
// A broad directional cone rejects incidental sideways drift during a lift.
// This is a semantic check for a directed move, independent of hardware limits.
const MIN_DIRECTION_RATIO=.25;
function directionProof(delta,direction,multiAxis=false){
 const {axis,sign}=PHYSICAL[direction];
 const component=sign===undefined?delta.outward*(direction==='outward'?1:-1):delta[axes[axis]]*sign;
 const perpendicular=Math.max(...Object.keys(axes).filter(a=>a!==axis).map(a=>Math.abs(delta[axes[a]])));
 const minimum_ratio=multiAxis?null:MIN_DIRECTION_RATIO;
 return {pass:component>1e-7&&(multiAxis||component>=MIN_DIRECTION_RATIO*perpendicular),
  component_m:component,largest_perpendicular_m:perpendicular,minimum_ratio};
}

function targets(plan,catalog){
 if(plan.operation!=='create')return [];
 return catalog.flatMap(entry=>{
  if(!entry.trusted_measurement||!entry.ref.startsWith('fk/task/'))return [];
  const value=entry.value,task=plan.tasks.find(t=>t.id===value.task_id);
  if(task?.tool!=='move'||task.round_trip&&require('./r15-draft-interface.cjs').usesCyclePhases(plan.draft_interface_policy))return [];
  const requirements=plan.semantic_contract.requirements.filter(r=>r.origin!=='system_design'&&
   ['moves','direction'].includes(r.predicate)&&Object.hasOwn(PHYSICAL,r.direction)&&r.parts.includes(task.part)&&
   (!r.scope||['all','tasks'].includes(r.scope.kind))&&
   (!r.tasks?.length||r.tasks.some(name=>[task.name,task.id,task.group_name].includes(name))));
  return [{ref:'arm_motion/'+task.id,kind:'arm_motion',part:task.part,task_name:task.name,task_id:task.id,
   evidence_refs:[entry.ref],required_directions:[...new Set(requirements.map(r=>r.direction))],requirement_ids:requirements.map(r=>r.id)}];
 });
}

function bindOmittedFields(target,assessment,{implicitFreeDirection=false,bindMeasuredDirections=false}={}){
 const fields={};
 // Recover only identifiers explicitly written in the same supporting judgment.
 const cited=[...new Set(assessment.basis.match(/(?<![A-Za-z0-9_/-])fk\/task\/[A-Za-z0-9_-]+(?![A-Za-z0-9_/-])/g)||[])];
 if(!assessment.evidence_refs.length&&cited.length===1&&target.evidence_refs.includes(cited[0])){
  fields.evidence_refs=cited;
 }
 const refs=fields.evidence_refs||assessment.evidence_refs;
 if(bindMeasuredDirections&&assessment.directions===undefined&&refs.some(ref=>target.evidence_refs.includes(ref))){
  // The model supports the corresponding actual motion. Re-use its verified
  // input directions here. inspect() still measures them against this curve.
  return {...fields,directions:target.required_directions.slice()};
 }
 if(implicitFreeDirection&&assessment.directions===undefined&&target.required_directions.length===0&&
    refs.some(ref=>target.evidence_refs.includes(ref)))fields.directions=[];
 if(assessment.directions===undefined&&target.required_directions.length>0&&target.required_directions.length<=3&&refs.some(ref=>target.evidence_refs.includes(ref))){
  const described=new Set();
  for(const [,direction] of assessment.basis.matchAll(/\bdirection(?:\s*[:=]\s*|\s+(?=["']))["']?([a-z_]+)\b/gi)){
   described.add(direction.toLowerCase());
  }
  for(const [,list] of assessment.basis.matchAll(/\brequired_directions\s*:\s*\[([^\]\r\n]*)\]/gi)){
   for(const item of list.split(','))described.add(item.trim().replace(/^["']|["']$/g,'').toLowerCase());
  }
  if(described.size===target.required_directions.length&&target.required_directions.every(d=>described.has(d))){
   fields.directions=target.required_directions.slice();
  }
 }
 return fields;
}

function inspect(target,assessment,catalog,quote){
 const directions=assessment.directions;
 if(!Array.isArray(directions)||directions.some(d=>!Object.hasOwn(PHYSICAL,d))||
    target.required_directions.some(d=>!directions.includes(d)))return {coverageError:'requires_directions_from_original_request'};
 const evidence=catalog.find(e=>e.ref===target.evidence_refs[0]),delta=evidence.value.net_displacement_m;
 const multiAxisUserGoal=new Set(target.required_directions.map(d=>PHYSICAL[d].axis)).size>1;
 const failures=directions.flatMap(direction=>{
  const proof=directionProof(delta,direction,multiAxisUserGoal);
  if(proof.pass)return [];
  return [{requirement_id:target.ref,predicate:'direction',status:'violated',quote,
   message:'The measured motion contradicts the direction or has only an incidental component in that direction.',
   expected:{part:target.part,task:target.task_name,direction,minimum_direction_to_perpendicular_ratio:proof.minimum_ratio},
   actual:{window_s:evidence.value.window_s,component_m:proof.component_m,largest_perpendicular_m:proof.largest_perpendicular_m,net_displacement_m:delta}}];
 });
 return {failures,evidence};
}

function declaredFailures(plan,facts){
 const catalog=require('./r15-review-input.cjs').armDisplacements(facts,true)
  .map(value=>({ref:'fk/task/'+value.task_id,kind:'trusted_hand_fk',trusted_measurement:true,value}));
 return targets(plan,catalog).flatMap(t=>inspect(t,{directions:t.required_directions},catalog,plan.original_input).failures||[]);
}

function returnEvidence(target,catalog,executed){
 if(target.required_directions.length||executed?.audit?.pass!==true||executed.audit.mechanical?.pass!==true)return null;
 const row=catalog.find(item=>item.ref===target.evidence_refs[0]&&item.trusted_measurement&&item.value?.task_id===target.task_id);
 const window=row?.value?.window_s;
 if(!window?.every(Number.isFinite)||window.length!==2||window[1]<=window[0])return null;
 const TOL=1e-5,near=(a,b)=>Math.abs(a-b)<=TOL;
 const events=executed.facts?.action_timeline?.events?.filter(event=>event.part===target.part)??[];
 const start=events.find(event=>event.kind==='return_start'&&near(event.time_s,window[0])&&
  (event.depends_on?.includes(target.task_id+'/motion_start')||event.source==='compiler_return_and_actual_motion'));
 const end=start&&events.find(event=>event.kind==='return_end'&&near(event.time_s,window[1])&&event.depends_on?.includes(start.id));
 if(!end)return null;
 return {task_id:target.task_id,source:start.source,start_event_id:start.id,end_event_id:end.id,window_s:window};
}

module.exports={targets,inspect,declaredFailures,bindOmittedFields,directionProof,returnEvidence};
