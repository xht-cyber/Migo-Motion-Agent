'use strict';

const P=require('./r15-contract.cjs');
const V=require('./plan-version.cjs');
const POLICY='r15-main-agent-1';
const STAGE='main_agent';
const TERMINAL=['answer','ask_user','cancel'];

// Claim the operation from the actual response which first proposes work.
// This small projection is used by the existing conversation state machine.
function decision(raw){
 if(TERMINAL.includes(raw?.action))return raw;
 const draft=raw?.action==='tool'?raw.arguments?.draft:raw;
 if(raw?.action==='tool'&&!draft)return null;
 if(draft?.action!=='draft'||!['create','modify'].includes(draft.plan?.operation))
  P.fail('OPERATION','动作草稿必须明确新建或修改',{path:'plan.operation',
   allowed_fix:'Use plan.operation create or modify on the draft. A dialogue reply may answer, ask_user or cancel.'});
 const taskRelation=draft.task_relation;
 if(taskRelation!==undefined&&!['continue','new','new_commission'].includes(taskRelation))
  P.fail('DIALOGUE','当前任务关系无效',{path:'task_relation',actual:taskRelation});
 return {action:'design',operation:draft.plan.operation,
  ...(taskRelation?{task_relation:taskRelation==='new'?'new_commission':taskRelation}:{})};
}

const pick=(value,keys)=>Object.fromEntries(keys.filter(key=>value?.[key]!==undefined).map(key=>[key,value[key]]));

function geometryView(result){
 if(!result?.candidates?.length||!result.candidates.every(c=>c.stage==='geometric_endpoint'))return result;
 return {...pick(result,['status','input','start_state','start_hand_m','coordinate_frame','physical_axis','expected_sign','scope']),
  candidates:result.candidates.map(c=>pick(c,['candidate_id','stage','part','task_id','pose','hand_m','directional_delta_m','travel','preference']))};
}

function feedbackView(feedback){
 if(!feedback)return feedback;
 if(feedback.kind==='tool_result'&&feedback.tool_call?.name==='geometry')
  return {...feedback,result:geometryView(feedback.result)};
 const view={...feedback};
 if(view.code==='R15_FORMAT'&&view.actual_evidence?.normalization){
  const {normalization,...diagnostics}=view.actual_evidence;
  view.actual_evidence=diagnostics;
 }
 if(view.code==='R12_TOOL'&&view.actual_evidence?.axis){
  const {part,axis}=view.actual_evidence,axes=require('./r12-compile.cjs').axes[part];
  if(axes&&!Object.hasOwn(axes,axis))view.repair_actions=[...view.repair_actions,{
   part,actual:axis,allowed_axes:Object.keys(axes),
   correction:'Use only these normalized joint axes. For a physical direction use geometry; do not invent an axis.'
  }];
 }
 if(view.actual_evidence?.checks?.length){
  const unscoped=new Set(wholeMotionStationaryFailures(view.actual_evidence,view.failed_requirements).map(row=>row.requirement_id));
  view.repair_actions=view.repair_actions.map(action=>unscoped.has(action.requirement_id)?{...action,
   correction:'This measures stillness over the entire motion. If the user asked to stop after arriving, keep the approach and express the terminal pose with final_state (state: hold) and plan.end (hold) for the whole group. Use a scoped hold for a specified duration. Preserve real whole-motion restrictions.'
  }:action);
 }
 return view;
}

function wholeMotionStationaryFailures(details,requirements=[]){
 return (Array.isArray(details?.checks)?details.checks:[]).filter(row=>{
  if(row.predicate!=='stationary'||row.status!=='violated')return false;
  const requirement=requirements.find(r=>r.id===row.requirement_id);
  return requirement&&!requirement.tasks?.length&&(!requirement.scope||requirement.scope.kind==='all'&&
   !requirement.scope.from&&!requirement.scope.to)&&row.actual?.ranges?.length;
 });
}

function failureKey(error,requirements){
 if(error.code!=='R15_EVIDENCE')return null;
 const failures=wholeMotionStationaryFailures(error.details,requirements);
 if(!failures.length||error.details.checks.some(row=>!failures.includes(row)&&
   !['satisfied','requires_independent_review'].includes(row.status)))return null;
 // Extending the plan does not repair a whole-motion restriction. Retain
 // changes to actual movement ranges so a materially different repair can run.
 const channels=failures.map(row=>V.hash(row.actual.ranges.map(r=>pick(r,['id','range'])))).sort();
 return V.hash(['whole-motion-stillness',channels]);
}

function plannerView(wire){
 const q={...wire};
 if(q.working_task){
  q.working_task={...q.working_task};
  if(q.feedback?.failed_candidate)delete q.working_task.draft;
  if(q.working_task.tool_results?.length)q.working_task.tool_results=q.working_task.tool_results.map(tool=>
   tool.tool_call?.name==='geometry'&&tool.result?{...tool,result:geometryView(tool.result)}:tool);
 }
 return q;
}

module.exports={POLICY,STAGE,decision,feedbackView,failureKey,plannerView};
