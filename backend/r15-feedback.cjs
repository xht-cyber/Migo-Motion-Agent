'use strict';
// Full feedback remains in the Job evidence. Omit duplicates in the model view
// while keeping user requirements, measurements and the failed candidate.
const V=require('./plan-version.cjs'),R=require('./r15-review-input.cjs');
const pick=(x,fields)=>Object.fromEntries(fields.filter(k=>x?.[k]!==undefined).map(k=>[k,x[k]]));
const expectedFields=['parts','tasks','other_tasks','space','axis','direction','region','state','value','unit','scope','endpoint','origin'];
const checkRows=details=>Array.isArray(details?.checks)?details.checks:details?.checks?.rows||[];
function requirementsFor(details,plan){
 const ids=new Set([...(details?.requirement_ids||[]),...checkRows(details).map(r=>r.requirement_id)]);
 return (plan?.semantic_contract?.requirements||[]).filter(r=>ids.has(r.id))
  .map(r=>pick(r,['id','quote','predicate',...expectedFields]));
}
function measurementAction(row,requirements=[]){
 const req=requirements.find(r=>r.id===row.requirement_id);
 const actual=row.actual;
 const expected=row.expected||(req?pick(req,expectedFields):pick(actual,['expected_s','expected_total_cycles','expected_delta']));
 const direction=(Array.isArray(actual?.parts)?actual.parts:[]).filter(p=>Number.isFinite(p.start)&&Number.isFinite(p.end)&&Number.isFinite(p.expected_sign))
  .map(p=>({...pick(p,['part','axis','axis_m','expected_sign']),displacement:p.end-p.start,
   displacement_in_requested_direction:(p.end-p.start)*p.expected_sign}));
 return {requirement_id:row.requirement_id,quote:row.quote||req?.quote,predicate:row.predicate||req?.predicate,
  status:row.status,problem:row.message||row.status,expected,actual,
  ...(direction.length?{signed_motion:direction}:{}),
  correction:row.predicate==='preserve_eyes'?'Restore the requested eye identity unless the original instruction supports a narrower preservation scope.':
   actual?.unexpected_return_starts?.length?'The measured motion returns after arriving. Keep the requested final pose, use end=hold or exclude only these arms from return, and preserve the movement times and event offset.':
   row.predicate==='direction'?'Use the measured axis and signed displacement to correct the target or pose. Preserve the requested direction and other locks.':
   'Correct the permitted plan or its mistaken interpretation against the expected and actual evidence. Preserve the original request.'};
}
function forModel(full){
 const out=structuredClone(full),facts=out.actual_evidence?.facts;
 if(facts?.schema==='r15-observed-curves-1')out.actual_evidence.facts=R.compactFacts(facts);
 if(out.actual_evidence?.review)delete out.actual_evidence.review.raw_review;
 out.repair_actions=[...(out.actual_evidence?.diagnostics||[]).map(d=>({path:d.path,from_path:d.from_path||d.path,to_path:d.to_path||d.path,problem:d.message||d.reason,expected:d.expected??d.allowed_values??d.allowed_fields??d.expected_type,actual:d.actual_contract_value??d.actual_value??d.received_type,correction:d.allowed_fix||'Correct this field from the original intent; preserve the requirement'})),
  ...checkRows(out.actual_evidence).filter(c=>!['satisfied','requires_independent_review'].includes(c.status)).map(c=>measurementAction(c,out.failed_requirements))];
 for(const action of out.repair_actions){
  if(!/^(?:plan\.)?tasks(?:\[\d+\]|\.\d+)\.pose$/.test(action.path||''))continue;
  if(action.correction?.includes('geometry'))continue;
  action.correction='For a real oscillate task, give the numeric center pose as well as excursion and cycles. If the task continues an existing motion, give a continue alias with continues, event and duration instead of opening a new oscillate. For a directed move obtain a geometry pose and preserve the physical direction requirement.';
 }
 const details=out.actual_evidence;
 if(out.code==='R15_INTERPRETATION'&&details?.requirement_id&&!out.repair_actions.length)
  out.repair_actions.push({requirement_id:details.requirement_id,predicate:details.predicate,actual:details.actual,unit:details.unit,source:details.source,problem:out.message,correction:details.allowed_change});
 if(details?.path&&!out.repair_actions.some(r=>r.path===details.path))
  out.repair_actions.push({path:details.path,problem:out.message,actual:details.actual,expected:details.expected,correction:details.allowed_fix||details.allowed_change});
 if(out.code==='R15_EYE_WINDOW'&&Number.isFinite(details?.available_end_s)){
  out.repair_actions.push({problem:out.message,actual:{required_end_s:details.required_end_s,interval_s:details.actual_interval_s,missing_s:details.missing_s},
   offending_events:details.offending_events,
   expected:{available_end_s:details.available_end_s},unit:'seconds',
   correction:details.allowed_change||'Replan only unlocked eye timing within the actual channel window. Preserve count, selected parent, body, and explicit time locks.'});
 }
 if(out.code==='R15_REFERENCE'&&details?.task)
  out.repair_actions.push({requirement_id:details.requirement_id,problem:out.message,actual:{task:details.task},
   correction:'Use a real task ID or name. For a channel-wide eye predicate, omit the task selector if the original request has no task-specific scope.'});
 const dynamics=dynamicEvidence(out.actual_evidence);
 if(dynamics)out.repair_actions.push({...dynamics,correction:'Only adjust unlocked timing or excursion on the failing motion. Keep user locks and software limits.'});
 out.feedback_view={policy:'r15-repair-evidence-view-1',full_feedback_sha256:V.hash(full),full_feedback_utf8_bytes:Buffer.byteLength(JSON.stringify(full)),omitted:'Only repeated per-sample solver parameters/region geometry and redundant eye-analysis internals; full evidence retained with Job',requirements_and_failure_checks_preserved:true};
 return out;
}
function dynamicEvidence(d){
 if(!d?.servo||(!Number.isFinite(d.speed_upper_bound)&&!Number.isFinite(d.acceleration_upper_bound)))return null;
 return {servo:d.servo,interval_s:d.interval,actual:pick(d,['speed_upper_bound','acceleration_upper_bound']),
  expected:pick(d.policy,['speed_deg_s','acceleration_deg_s2']),units:{speed:'deg/s',acceleration:'deg/s²'}};
}
// Cosmetic prose/source locators do not count as repair progress. Keep the
// numeric root and the measured predicate in the signature, not a whole reply.
function failureSignature(error){
 const d=error.details||error.actual_evidence||{}, rows=d.diagnostics||checkRows(d);
 const compact=rows.map(x=>({path:x.path,requirement_id:x.requirement_id,predicate:x.predicate,type:x.reason||x.status,actual:x.actual_value??x.actual_contract_value??x.actual??x.issues,minimum:x.minimum,maximum:x.maximum,expected:x.allowed_values||x.expected}));
 return V.hash({code:error.code,field:d.field,actual:d.actual??d.value,minimum:d.minimum,maximum:d.maximum,goal:d.direction||d.expected,dynamics:dynamicEvidence(d),requirements:d.requirement_ids,measurements:(d.measurements||[]).map(m=>pick(m.requirement||m,['predicate',...expectedFields])),review_issues:(d.review?.issues||[]).map(i=>({kind:i.kind,layer:i.layer,requirement_ids:i.requirement_ids,evidence_refs:i.evidence_refs})),roots:compact});
}
// Compare the remaining excess for a given channel and event. Candidate
// prose, arbitrary task names and tiny floating point changes do not count.
function eyeWindowProgress(details,observed){
 const d=details?.offending_events;
 if(!d?.length||!Number.isFinite(details.missing_s))return null;
 const key=V.hash(d.map(e=>[e.kind,e.eyes,e.slot]).sort());
 const best=observed.get(key),remaining=d.some(e=>e.usable_s===0)?Infinity:details.missing_s;
 if(best!==undefined&&remaining>=best-.001)return false;
 observed.set(key,remaining);
 return true;
}
function progressKey(error,requirements){
 if(error.code==='R15_EYE_WINDOW'&&error.details?.offending_events?.length)return V.hash([error.code,error.details.offending_events,Math.round(error.details.missing_s*1000)]);
 const rows=checkRows(error.details).filter(r=>!['satisfied','requires_independent_review'].includes(r.status));
 if(!rows.length||!rows.every(r=>r.status==='violated'&&r.predicate==='direction'&&r.actual?.parts?.length))return failureSignature(error);
 const subjects=rows.map(row=>{
  const action=measurementAction(row,requirements);
  const observed=action.signed_motion?.map(p=>({...pick(p,['part','axis','axis_m','expected_sign']),sign:Math.sign(p.displacement_in_requested_direction)}));
  return {direction:action.expected.direction,scope:action.expected.scope,observed};
 }).map(r=>V.hash(r)).sort();
 return V.hash({code:error.code,directional_progress:subjects});
}
function classify(error){
 const code=error.code||'';
 if(code==='R15_NO_EFFECT'&&error.details?.suggested_edit?.trim_tail===true)
  return {kind:'standby_tail_repair',layer:'execution',retryable:true,use_tools:false};
 if(code==='R12_REFERENCE'&&error.details?.name)return {kind:'candidate_correction',layer:'plan',retryable:true,use_tools:false};
 if(code==='TARGET_RANGE'&&(Number.isFinite(error.details?.value)&&Array.isArray(error.details?.range)||
    Array.isArray(error.details?.servo_before_deg)))
  return {kind:'target_range_repair',layer:'execution',retryable:true,use_tools:false};
 if(code==='R15_OPERATION'&&error.details?.phase==='conversation')return {kind:'candidate_correction',layer:'dialogue',retryable:true,use_tools:false};
 if(code==='R15_EVIDENCE'&&checkRows(error.details).some(row=>row.actual?.capability_gap))
  return {kind:'unsupported_measurement',layer:'capability',retryable:false,use_tools:false};
 if(error.review_format_terminal)return {kind:'review_error',layer:'review_format',retryable:false,use_tools:false};
 if(code==='R15_TIME'&&error.details?.diagnostics?.length)return {kind:'candidate_correction',layer:'plan',retryable:true,use_tools:false};
 if(code==='R15_REVIEW')return {kind:'intent_or_plan',layer:error.details?.layer||'intent',retryable:true,use_tools:false};
 if(/^(TRAJECTORY_DESIGN_DYNAMICS|OUTPUT_CHECK_FAILED|MAPPED_CONTINUITY|R(?:12|15)_TIME)$/.test(code))
  return {kind:'trajectory_feasibility',layer:'execution',retryable:true,use_tools:true};
 if(/^(R15_(?:EVIDENCE|ACCEPTANCE_MEASURE|NEAR_HEAD)|R12_(?:SOLVER|RANGE|CURVE|NO_EFFECT))$/.test(code))
  return {kind:'measured_mismatch',layer:'plan',retryable:true,use_tools:true};
 if(/^(MODEL_JSON|R15_(?:DIALOGUE|DIALOGUE_FORMAT|ACTION_PENDING|FORMAT|QUOTE|CONTRACT|INTERPRETATION|ISSUE|UNIT|CONTENT|REFERENCE|INHERITANCE|MEASUREMENT|OPERATION|PARENT|SELECTOR|PROTECTION|COUNT|DESIGN|TOOL|EYE|EYE_QUALITY|EYE_WINDOW|EYE_DESIGN)|R12_TOOL(?:_CONFLICT)?)$/.test(code))
  return {kind:'candidate_correction',layer:code==='R15_INTERPRETATION'?'interpretation':'plan',retryable:true,use_tools:false};
 return {kind:'terminal_failure',layer:error.stage||'runtime',retryable:false,use_tools:false};
}
function numericDiagnostic(d,candidate){
 const integer=d.expected_type==='integer',plan=candidate?.plan||candidate,reqs=candidate?.intent?.requirements||candidate?.intent_contract?.requirements;
 const bodyCount=d.path?.match(/(?:^|\.)(?:tasks\.(\d+)|edits\.(\d+)\.task)\.cycles$/);
 const task=bodyCount&&(bodyCount[1]!==undefined?plan?.tasks?.[bodyCount[1]]:plan?.edits?.[bodyCount[2]]?.task);
 let userLocked=d.user_locked;
 if(task&&Array.isArray(reqs)&&plan.operation==='create'){
  const parts=task.part==='arms'?['left_arm','right_arm']:[task.part];
  userLocked??=reqs.some(r=>['user_explicit','inherited'].includes(r?.origin)&&['cycles','cycles_delta'].includes(r.predicate)&&(!r.parts?.length||parts.some(part=>r.parts.includes(part)))&&(!r.tasks?.length||r.tasks.includes(task.name)));
 }
 return {path:d.path,error_type:d.reason||'invalid_field',actual:d.actual_contract_value??d.actual_value??d.received_type??d.declared_value??d.declared,allowed_range:d.minimum!==undefined||d.maximum!==undefined?{minimum:d.minimum,maximum:d.maximum,integer}:undefined,expected:d.expected??d.allowed_values??d.allowed_fields??d.expected_type??d.expected_value??d.planned,unit:d.expected_unit??(/cycles/.test(d.path||'')?'count':/(?:_s|duration|hold)/.test(d.path||'')?'seconds':undefined),user_locked:userLocked??'consult confirmed intent',adjustable_variables:d.adjustable_variables||(userLocked===false?['cycles','excursion','tempo']:undefined)||'Only system_design variables; preserve all explicit and inherited locks'};
}
const originalForModel=forModel;
function historyView(history,currentFeedback,{compact=false,compactToolDrafts=false}={}){
 const candidate=currentFeedback?.failed_candidate;
 return history.flatMap(m=>{
  let f;try{f=JSON.parse(m.content);}catch{return [m];}
  if(m.role==='assistant'){
   if(candidate&&V.hash(f)===V.hash(candidate))return [];
   if(compact&&currentFeedback&&f?.action==='draft')return [{role:'assistant',content:JSON.stringify({
    action:'draft',previous_proposal_sha256:V.hash(f)
   })}];
   if(compactToolDrafts&&currentFeedback&&f?.action==='tool'&&f.arguments?.draft){
    const {draft,...args}=f.arguments;
    return [{role:'assistant',content:JSON.stringify({...f,arguments:args,draft_sha256:V.hash(draft)})}];
   }
   return [m];
  }
  if(!f||!f.code&&f.kind!=='tool_result')return [m];
  return [{role:'user',content:JSON.stringify({kind:f.kind||'repair_feedback',code:f.code,tool:f.tool_call?.name,feedback_sha256:V.hash(f),evidence_location:'Full current feedback is in the current user payload; previous tool evidence remains in working_task.tool_results and persisted Job records.'})}];
 });
}
function toolView(result,requirements=[]){
 if(!result||typeof result!=='object')return result;
 const out=structuredClone(result);delete out.candidate;if(out.result)out.result=toolView(out.result,requirements);
 if(out.tool_identity){
  const {sha256,scope,start}=out.tool_identity;
  out.tool_identity={sha256,draft_sha256:scope?.draft_sha256??out.tool_identity.draft_sha256,
   interpretation_sha256:scope?.interpretation_sha256??out.tool_identity.interpretation_sha256,start};
 }
 const candidateView=({scope,runtime,...evidence})=>evidence;
 if(out.checked_candidate)out.checked_candidate=candidateView(out.checked_candidate);
 if(out.endpoint)out.endpoint=candidateView(out.endpoint);
 if(Array.isArray(out.candidates))out.candidates=out.candidates.map(candidateView);
 if(out.trials){out.trials=out.trials.map(({candidate,status,code,message,duration_s,changes,details})=>({
  candidate,status,code,message,duration_s,changes,
  ...(details?{failed_measurements:checkRows(details).map(check=>measurementAction(check,requirements)),
   field:details.field,actual:details.actual,servo:details.servo,speed_upper_bound:details.speed_upper_bound,
   acceleration_upper_bound:details.acceleration_upper_bound,policy:details.policy}:{}),
 }));}
 if(out.actual_evidence){const a=out.actual_evidence;out.actual_evidence={body_sha256:a.body_sha256,eye_sha256:a.eye_sha256,audit:a.audit?{pass:a.audit.pass,rows:a.audit.rows,duration_s:a.audit.duration_s,mechanical:a.audit.mechanical?{pass:a.audit.mechanical.pass,errors:a.audit.mechanical.errors}:null}:null};}
 if(out.facts)out.facts=R.compactFacts(out.facts);
 if(out.details?.facts?.samples&&out.details.facts.eyes)out.details.facts=R.compactFacts(out.details.facts);
 if(out.tool_assistance)out.tool_assistance=toolView(out.tool_assistance,requirements);
 // The full mechanical report is saved with the tool result. Do not resend
 // every successful polynomial endpoint/range table in each history copy:
 // retain every requirement check and actual failure, with the full identity.
 if(out.checks?.mechanical){const full=out.checks.mechanical;out.checks.mechanical={pass:full.pass,errors:full.errors,full_report_sha256:V.hash(full),evidence:'Full mechanical report retained in the persisted tool result; this is its model context view.'};}
 if(out.suggestions)out.suggestions=out.suggestions.map(r=>toolView(r,requirements));
 if(out.tool_calls)out.tool_calls=out.tool_calls.map(c=>({...c,...(c.result?{result:toolView(c.result,requirements)}:{})}));
 return out;
}
function priorToolView(tool,{summarizeSchema=false}={}){
 if(summarizeSchema&&tool.tool_call?.name==='describe_draft'&&tool.result?.status!=='TOOL_ERROR')
  return {tool_call:tool.tool_call,tool_sha256:tool.tool_sha256,description:'Draft schema already delivered. Use current executable fields and diagnostics. Exact schema is available via describe_draft.'};
 const t=toolView(tool),result=t.result||t;
 // A completed compilation is evidence, not another copy of the working
 // draft. Keep its identity, observations relevant to failures, and any
 // usable geometry/feasibility proposals in the current tool result.
 if(result.status!=='CHECKED_NOT_PUBLISHED')return t;
 const checks=result.checks;
 return {kind:t.kind,tool:t.tool_call?.name||t.name,tool_sha256:t.tool_sha256,
  candidate_id:result.candidate_id,stage:result.stage,status:result.status,
  actual_curve_identity:pick(result.facts,['duration_s','body_sha256','eye_sha256','full_observation_sha256']),
  failed_checks:checkRows({checks}).filter(x=>!['satisfied','requires_independent_review'].includes(x.status)),
  mechanical_pass:checks?.mechanical?.pass,measurement_refs:checkRows({checks}).map(x=>x.requirement_id)};
}
function workingView(w,feedback,{compact=false,summarizeSchema=false,toolJobId=null}={}){
 if(!w)return null;
 const toolResults=(w.tool_results||[]).filter(row=>!toolJobId||row.job_id===toolJobId);
 return {id:w.id,status:w.status,original_commission:w.original_commission,user_turns:w.user_turns,
  pending_question:w.pending_question,clarification_resolution:w.clarification_resolutions?.at(-1)||null,parent_run_id:w.parent_run_id,
  ...(w.pending_choice_kind?{pending_choice_kind:w.pending_choice_kind}:{}),
  ...(w.pending_capability_evidence?{pending_capability_evidence:w.pending_capability_evidence}:{}),
  ...(w.active_interpretation?{active_interpretation_version:w.active_interpretation.interpretation_version}:
   {confirmed:w.confirmed,constraints:w.constraints,design_choices:w.design_choices}),
  draft:w.draft?{operation:w.draft.operation,tasks:w.draft.tasks,eyes:w.draft.eyes,end:w.draft.end}:null,
  tool_results:toolResults.slice(-3).map(t=>t.tool_sha256&&t.tool_sha256===feedback?.tool_sha256?
   {tool_call:t.tool_call,tool_sha256:t.tool_sha256,data_path:'feedback.result'}:compact?priorToolView(t,{summarizeSchema}):toolView(t)),
  last_feedback:w.last_feedback?{code:w.last_feedback.code,message:w.last_feedback.message,requirement_ids:w.last_feedback.requirement_ids}:null};
}
function wireFeedback(full){
 const view=module.exports.forModel(full);
 // The exact model response and all observations remain in Job evidence.
 // The next model call needs the failed candidate once and the observed
 // failures; successful curves do not need to travel with every repair.
 if(view.failed_candidate)delete view.failed_raw_reply;
 const d=view.actual_evidence;
 if(d?.facts)d.facts=pick(d.facts,['duration_s','body_sha256','eye_sha256','full_observation_sha256']);
 return view;
}
module.exports={failureSignature,progressKey,eyeWindowProgress,classify,requirementsFor,numericDiagnostic,toolView,workingView,historyView,forModel(full){const out=originalForModel(full);const source=full.actual_evidence;if(full.code==='R15_INTERPRETATION'&&source?.predicate==='cycles'&&source.unit==='count'&&source.source?.quote)out.repair_actions.push({requirement_id:source.requirement_id,actual:source.actual,unit:source.unit,quote:source.source.quote,correction:require('./r15-cycle-provenance.cjs').GUIDE});if(full.code==='R12_TOOL_CONFLICT'){const repair=require('./r15-timeline-guidance.cjs').collisionRepair(full.actual_evidence);if(repair)out.repair_actions.push(repair);}if(out.actual_evidence?.facts?.schema==='r15-observed-curves-2')out.actual_evidence.facts=R.compactFacts(out.actual_evidence.facts);for(const [i,d]of (full.actual_evidence?.diagnostics||[]).entries())Object.assign(out.repair_actions[i],numericDiagnostic(d,full.failed_candidate));if(out.tool_assistance)out.tool_assistance=toolView(out.tool_assistance,full.failed_requirements);out.failure_signature=failureSignature(full);return out;}};
module.exports.wireFeedback=wireFeedback;

function measuredError(details,{compact=false}={}){
 if(!details||typeof details!=='object'||Array.isArray(details))return details;
 const {facts,...error}=details;
 if(compact&&Array.isArray(error.normalization)&&(error.diagnostics?.length||error.checks?.length)){
  // Keep actual failure values, exact paths and source choices. The replay
  // log retains every successful provenance and normalization operation.
  error.normalization_sha256=V.hash(error.normalization);
  delete error.normalization;
 }
 // The solver's error and each failed measurement stay verbatim. The complete
 // curve observation is already in the local job record.
 return facts?{...error,facts:pick(facts,['duration_s','body_sha256','eye_sha256'])}:error;
}

function programFeedback(full,options){
 const {code,message,stage,original_request,actual_evidence,allowed_change,failed_candidate,failed_raw_reply}=full;
 const peakScope=actual_evidence?.facts?.cycle_observations?.some(part=>part.observed_cycles>0)&&
  checkRows(actual_evidence).some(row=>row.predicate==='in_region'&&row.status==='violated');
 const cycleScope=checkRows(actual_evidence).some(row=>['cycles','cycles_delta'].includes(row.predicate)&&
  row.status==='violated'&&row.actual?.parts?.some(part=>(part.windows||part.after?.windows||[])
   .some(proof=>proof.visible_peaks?.counts_match_cycles===false)));
 return {code,message,...(stage?{stage}:{}),original_request,actual_evidence:measuredError(actual_evidence,options),allowed_change,
  ...(code==='R15_NO_EFFECT'&&actual_evidence?.suggested_edit?{repair_actions:[{
   field:'edits.set_end',suggested_edit:actual_evidence.suggested_edit,
   correction:'Use the proposed tail edit if the user asked to shorten the ending. Keep the selected parent and the preceding motion.'
  }]}:{}),
  ...(code==='TARGET_RANGE'?{repair_actions:actual_evidence?.diagnostics||(actual_evidence?.servo_before_deg?[{
   task:actual_evidence.task,waypoint_index:actual_evidence.waypoint_index,actual:actual_evidence.servo_before_deg,
   allowed_range:actual_evidence.software_servo_range_deg,locked_axes:actual_evidence.locked_axes,
   allowed_fix:actual_evidence.allowed_change
  }]:[{
   id:actual_evidence?.id,actual:actual_evidence?.value,allowed_range:actual_evidence?.range,
   allowed_fix:'Correct this compiler target and keep existing limits and other requirements.'
  }])}:{}),
  ...(peakScope?{scope_guidance:'in_region checks the entire selected interval. If the user means the top or bottom of each swing, keep the heading/region and declare arrival_target with endpoint.kind:swing_peak and upper/lower. Use swing_peak_pose on existing sequences once, then submit its edits with the original requirements.'}:{}),
  ...(cycleScope?{cycle_guidance:'Keep the requested cycle count. Use the measured visible peak times to remove an extra full-height approach/return turn. For an existing arm sequence, swing_peak_pose with tasks and extremum and no region can retain the peak poses while correcting the phase.'}:{}),
  ...(failed_candidate?{failed_candidate}:failed_raw_reply?{failed_raw_reply}:{})};
}

module.exports.programFeedback=programFeedback;
module.exports.measuredError=measuredError;
