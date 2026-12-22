'use strict';

const RULE='r15-semantic-reflow-1';
const geometryFields=['id','part','tool','pose','points','region','cycles','excursion','start'];
const taskNames=task=>[task.id,task.name,task.group_name].filter(Boolean);
const Interface=require('./r15-draft-interface.cjs');

function protectsTask(requirements,task){
 const names=taskNames(task);
 return requirements.some(r=>r.origin!=='system_design'&&(
  r.predicate==='preserve_unselected'||r.predicate==='preserve_body'&&
  (!r.parts?.length||r.parts.includes(task.part))&&(!r.tasks?.length||r.tasks.some(id=>names.includes(id)))
 ));
}

function linkedTasks(plan,parent,changed){
 const retained=new Set((plan.preserved_tasks||[]).map(row=>row.id));
 const follows=Interface.usesLinkedPreservation(plan.draft_interface_policy);
 const refs=new Set([...parent.r12Plan.tasks,...plan.tasks].filter(task=>changed.has(task.id)).flatMap(taskNames));
 const follow=[];
 // Dependent events may be attached to another dependent event. Keep the
 // declared anchor and design, but do not reuse the old evaluated start state.
 while(true){
  const next=plan.tasks.filter(t=>retained.has(t.id)&&
   (refs.has(t.start?.after)||follows&&t.start?.after==='prior_tasks'&&
    plan.tasks.some(owner=>owner.ordinal<t.ordinal&&taskNames(owner).some(name=>refs.has(name))))&&
   (follows||!protectsTask(plan.semantic_contract.requirements,t)));
  if(!next.length)break;
  for(const task of next){
   retained.delete(task.id);
   for(const ref of taskNames(task))refs.add(ref);
   follow.push(task);
  }
 }
 return follow;
}

function cannotFitWindow(plan,parent,error){
 const detail=error.details||{};
 return !!plan.parent_playback_window&&(
  error.code==='R12_TIME'&&detail.selected_parent_run_id===parent.record.run_id||
  error.code==='R15_EYE_WINDOW'&&detail.required_end_s>detail.available_end_s);
}

function buildRetry(plan,parent,error,compile){
 if(!parent||plan.operation!=='modify'||!Interface.usesSemanticReflow(plan.draft_interface_policy)||
    !plan.publication_policy||plan.eye_only||plan.semantic_contract.edit_scope.body==='preserve')return null;
 const requirements=plan.semantic_contract.requirements;
 const changed=new Set(plan.changes.map(change=>change.task).filter(Boolean));
 if(!changed.size)return null;
 const detail=error.details||{};
 const windowRequired=plan.semantic_contract.edit_scope.preserve_duration||plan.ledger.total_s!==null||
  requirements.some(r=>r.origin!=='system_design'&&['total_duration','preserve_duration'].includes(r.predicate));
 let releaseWindow=!windowRequired&&cannotFitWindow(plan,parent,error);
 const conflict=error.code==='R12_TOOL_CONFLICT'&&(detail.first_task||detail.second_task)||
  error.code==='R15_EVIDENCE'&&(detail.checks||[]).some(row=>row.requirement_id?.startsWith('edit_scope.unselected.'));
 const linked=conflict||releaseWindow?linkedTasks(plan,parent,changed):[];
 const blockingIds=new Set([detail.first_task?.id,detail.second_task?.id,
  ...(detail.checks||[]).filter(row=>row.requirement_id?.startsWith('edit_scope.unselected.'))
   .map(row=>row.requirement_id.slice('edit_scope.unselected.'.length))]);
 if(!releaseWindow&&!linked.some(task=>blockingIds.has(task.id)))return null;
 const ids=new Set(linked.map(task=>task.id));
 const candidate={...plan,preserved_tasks:(plan.preserved_tasks||[]).filter(row=>!ids.has(row.id)),
  changes:[...plan.changes,...linked.map(task=>({task:task.id,field:'linked_transition_reflow'}))]};
 let result;
 while(!result){
  if(releaseWindow)delete candidate.parent_playback_window;
  try{result=compile(candidate,parent);}
  catch(recheck){
   if(['CANCELLED','JOB_TIMEOUT'].includes(recheck.code))throw recheck;
   if(!releaseWindow&&!windowRequired&&cannotFitWindow(plan,parent,recheck)){
    releaseWindow=true;
    continue;
   }
   // Keep the first failure and its full evidence for the design loop.
   error.details={...detail,reflow_attempt:{code:recheck.code||null,message:recheck.message,
    blocked_requirements:recheck.details?.checks?.map(row=>row.requirement_id)||[]}};
   // The original attempt may have stopped before there was a curve to show.
   // Keep a compiled retry with its own diagnosis for preview only.
   if(recheck.previewCandidate&&(!error.previewCandidate||recheck.previewCandidate.eye&&!error.previewCandidate.eye))
    Object.defineProperty(error,'previewFailure',{value:recheck});
   return null;
  }
 }
 const receipt={rule:RULE,trigger:error.code,released_inherited_window:releaseWindow,
  before_duration_s:parent.motion.Meta.Duration,after_duration_s:result.facts.duration_s,
  tasks:linked.map(task=>{
   const before=parent.r12Body.tasks.find(row=>row.id===task.id);
   const after=result.body.tasks.find(row=>row.id===task.id);
   return {task:task.id,part:task.part,anchor:task.start,before_start_s:before.start_s,
    after_start_s:after.start_s,design:Object.fromEntries(geometryFields
     .filter(key=>task[key]!==undefined).map(key=>[key,task[key]]))};
  })};
 result.body.adjustments.push(receipt);
 result.audit.rows.push({requirement_id:'execution.semantic_reflow',predicate:'semantic_reflow',
  status:'satisfied',actual:receipt});
 return result;
}

module.exports={RULE,buildRetry};
