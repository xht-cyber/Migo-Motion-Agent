'use strict';

const LEGACY_POLICY='r15-wire-brief-1',REVISION_POLICY='r15-wire-brief-2',PREVIOUS_POLICY='r15-wire-brief-3',POLICY='r15-wire-brief-4',EDIT_POLICY='r15-selected-edit-delta-1';
const REQUEST_VIEW='r15-request-context-compact-1';
const usesCompactPolicy=policy=>[LEGACY_POLICY,REVISION_POLICY,PREVIOUS_POLICY,POLICY].includes(policy);
const {revisionBasisView}=require('./r15-interpretation.cjs');
const {hash}=require('./plan-version.cjs');
const pick=(value,keys)=>value&&Object.fromEntries(keys.filter(key=>Object.hasOwn(value,key)).map(key=>[key,value[key]]));
const list=value=>Array.isArray(value)?value:[];

function uniqueUserTurns(q,keys){
 const seen=new Set();
 for(const key of keys){
  if(!q[key])continue;
  const view={...q[key]};
  for(const field of ['user_turns','recent_user_turns','original_user_context','recent_user_messages']){
   if(!Array.isArray(view[field]))continue;
   view[field]=view[field].filter(t=>{
    const identity=t?.id??t?.turn_id;
    if(!identity)return true;
    if(seen.has(identity))return false;
    seen.add(identity);return true;
   });
   if(!view[field].length)delete view[field];
  }
  q[key]=view;
 }
}

function planner(payload,{activeTools=false,resumeDraft=false,compactRequest=false}={}){
 const q={...payload,wire_context_policy:POLICY};
 if(compactRequest)q.request_view_policy=REQUEST_VIEW;
 // Keep one copy of each real turn and keep the verified full binding local.
 uniqueUserTurns(q,['clarification_context','working_task','dialogue_context','selected_parent']);
 if(q.working_task){
  if(!resumeDraft||q.feedback?.failed_candidate)delete q.working_task.draft;
  if(!activeTools)delete q.working_task.tool_results;
  if(compactRequest)q.working_task=compactWork(q.working_task,q.stage);
 }
 if(q.stage==='conversation'){
  // The first model call decides whether the current message starts work.
  // Historical diagnoses without a matching application record stay in the saved chat.
  if(q.dialogue_context?.turns)q.dialogue_context={...q.dialogue_context,
   turns:q.dialogue_context.turns.map(({unverified_failure_explanation,...turn})=>
    unverified_failure_explanation?{...turn,text:'',unverified_failure_explanation:true}:turn)};
  delete q.operation_hint;
  delete q.current_input;
 }
 if(q.stage==='conversation'&&q.selected_parent){
  const parent=q.selected_parent;
  q.selected_parent={...pick(parent,['run_id','version_id','duration_s','original_input']),
   tasks:list(parent.tasks).map(t=>pick(t,['id','name','part','tool','cycles'])),
   eyes:list(parent.eyes).map(e=>pick(e,['id','name','side','kind','cycles','direction']))};
 }
 if(q.stage==='conversation'&&q.selected_parent)q.delta_edit_policy=EDIT_POLICY;
 const main=q.stage===require('./r15-main-agent.cjs').STAGE;
 const operation=q.conversation_decision?.operation;
 if((main||q.stage==='draft')&&q.interpretation_context)
  q.interpretation_context=designInterpretation(q.interpretation_context,{operation,parent:q.selected_parent});
 if(operation==='create'){
  delete q.selected_parent;
  delete q.selected_parent_scope;
  delete q.explicit_ui_selection;
  delete q.available_successful_versions;
 }
 if(q.selected_parent&&(main||q.stage==='draft'&&operation==='modify')){
  q.delta_edit_policy=EDIT_POLICY;
  if(q.conversation_decision)q.conversation_decision=decisionView(q.conversation_decision);
  const {requirements,...parent}=q.selected_parent;
  q.selected_parent={...parent,
   eyes:list(parent.eyes).map(({source,source_turn_id,quote,...event})=>event),
   inherited_constraints:inheritedConstraints(requirements)};
 }
 return q.stage==='conversation'?{...q,current_input:payload.current_input}:q;
}

function compactWork(work,stage){
 const view={...work};
 if(stage==='conversation'){
  // The current user turn and recorded failure are enough to route dialogue.
  // Authored tasks and solver trials belong in the subsequent design request.
  delete view.draft;
  delete view.tool_results;
  return view;
 }
 if(view.draft){
  const omitOrigin=({source,fields,...entry})=>fields?
   {...entry,field_authority:Object.fromEntries(Object.entries(fields).map(([field,row])=>
    [field,pick(row,['kind','requirement_id'])]))}:entry;
  view.draft={...view.draft,tasks:list(view.draft.tasks).map(omitOrigin),eyes:list(view.draft.eyes).map(omitOrigin)};
 }
 return view;
}

function inheritedConstraints(requirements){
 // Same locks, summarized as read-only facts with no response-shaped
 // requirements, repeated quotes or origin/authority boilerplate.
 return list(requirements).map(({predicate,id,quote,source_turn_id,parent_version_id,origin,...constraint})=>
  ({ref:id,rule:predicate,...constraint}));
}
function decisionView({goal,...decision}){
 return decision;
}

function interpretationView(c,parent,policy=POLICY){
 const parentRows=new Map(list(parent?.requirements).map(r=>[r.id,r]));
 const q=pick(c,['policy','task_id','task_epoch','current_turn_id','confirmed_user_facts','parent_version','prior_version']);
 q.confirmed_user_facts=list(c.confirmed_user_facts).filter(f=>f.kind!=='user_message');
 const previous=list(c.prior_requirements).filter(r=>{
  const inherited=parentRows.get(r.id);
  return !inherited||policy===POLICY&&hash(inherited)!==hash(r);
 });
 if(previous.length)q.prior_requirements=previous;
 const recent=['superseded_requirements','revoked_requirements'].flatMap(k=>list(c.prior?.[k])
  .filter(h=>policy===POLICY||!parentRows.has(h.requirement_id)).map(h=>pick(h,['requirement_id','source','reason','authorization'])));
 if(recent.length)q.previous_revisions=policy===LEGACY_POLICY?recent:recent.map(revisionBasisView);
 return q;
}

// A compact view may deduplicate constraints only against the parent of
// this operation. A reference visible during dialogue never becomes a parent.
function designInterpretation(binding,{operation,parent,policy=POLICY,recordedDialogReference}={}){
 if(!usesCompactPolicy(policy))return binding;
 if(policy===POLICY&&['create','modify'].includes(operation)){
  const selected=binding?.parent_version;
  const hasCorrectParent=operation==='create'?selected===null:!!(parent?.version_id&&selected&&
   ['run_id','version_id','body_sha256'].every(key=>selected[key]===parent[key]));
  if(!hasCorrectParent)contextFailure(operation,'parent',{expected:operation==='create'?null:parent?.version_id,
   actual:selected?.version_id??null});
 }
 const historicalReference=operation==='create'&&policy===PREVIOUS_POLICY?recordedDialogReference:null;
 return interpretationView(binding,operation==='create'?historicalReference:parent,policy);
}

function contextFailure(operation,field,details={}){
 const message='动作的对话上下文与保存记录不一致，已保留现有版本。';
 throw Object.assign(Error(message),{code:'R15_SOURCE',stage:'source-context',details:{operation,field,...details}});
}

function creationDialogue(context,userTurns,currentTurn){
 if(!Array.isArray(context?.turns))return null;
 const current=new Set([...userTurns.map(t=>t.id),currentTurn]);
 const start=context.turns.findIndex(t=>t.role==='user'&&current.has(t.id));
 if(start===-1)return null;
 return {schema:context.schema,turns:context.turns.slice(start).filter(t=>
  t.role==='user'?current.has(t.id):!t.published_run_id&&!t.failure),rule:context.rule};
}

const countSummary=r=>pick(r,['part','status','observed_cycles','method','approach_hold_and_final_return_excluded']);
function measurementView(value){
 if(Array.isArray(value))return value.map(measurementView);
 if(value===null||typeof value!=='object')return value;
 const counted=value.method==='complete_return_to_start_cycles_with_compiler_subject_windows_1';
 if(counted)return {...countSummary(value),windows:list(value.windows).map(w=>pick(w,['task','subject_interval_s','observed_cycles','status','reason']))};
 return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,measurementView(v)]));
}

function reviewer(payload,policy=POLICY){
 const q={...payload,wire_context_policy:policy};
 // Narrow the model view of evidence already measured on the saved curves.
 // Runtime validation and sealed receipts still use the original full input.
 q.actual_result_facts=measurementView(payload.actual_result_facts);
 q.deterministic_checks=measurementView(payload.deterministic_checks);
 q.review_targets=measurementView(payload.review_targets);
 if(require('./r15-review.cjs').usesRevisionView(payload.semantic_review_policy)&&Array.isArray(q.review_targets))
  q.review_targets=q.review_targets.map(target=>{
   if(target.kind!=='revision'||!Object.hasOwn(target.bound_evidence||{},'after'))return target;
   const {before,after,...identity}=target.bound_evidence;
   return {...target,bound_evidence:{...identity,candidate_current_measurement:after,selected_parent_prior_measurement:before}};
  });
 if(q.supplemental_measurements)q.supplemental_measurements=measurementView(q.supplemental_measurements);
 if(q.review_feedback?.measurement_results)q.review_feedback=measurementView(q.review_feedback);
 const facts=q.actual_result_facts;
 if([PREVIOUS_POLICY,POLICY].includes(policy)){
  const equal=(x,y)=>JSON.stringify(x)===JSON.stringify(y);
  if(facts.hand_samples?.length>2)facts.hand_samples=facts.hand_samples.filter((sample,i,all)=>
   i===0||i===all.length-1||!equal(sample.hands_m,all[i-1].hands_m)||!equal(sample.hands_m,all[i+1].hands_m));
  const {arms,left_arm,right_arm}=facts.parts||{};
  if(arms?.channels_observed?.length&&arms.channels_observed.every(channel=>
   [...list(left_arm?.channels_observed),...list(right_arm?.channels_observed)].some(single=>equal(single,channel)))){
   const {channels_observed,...summary}=arms;
   facts.parts.arms={...summary,channel_details_at:['actual_result_facts.parts.left_arm','actual_result_facts.parts.right_arm']};
  }
 }
 for(const part of Object.values(facts.parts||{}))
  for(const channel of part.channels_observed||[]){
   const legs=channel.monotone_legs;
   if(Array.isArray(legs)&&legs.length>2){
    channel.monotone_leg_count=legs.length;
    channel.first_monotone_leg=legs[0];channel.last_monotone_leg=legs.at(-1);
    delete channel.monotone_legs;
   }
  }
 // Catalog references remain resolvable in the transmitted facts/checks.
 const revisionRefs=new Map(list(q.interpretation_changes).map((r,i)=>[r.ref,i]));
 q.evidence_catalog=list(payload.evidence_catalog).map(e=>{
  const i=revisionRefs.get(e.ref);
  if(e.kind==='interpretation_change'&&i!==undefined)
   return {...e,value:{data_path:'interpretation_changes['+i+']'}};
  return e;
 });
 uniqueUserTurns(q,['clarification_context','working_task','dialogue_context']);
 return q;
}

module.exports={POLICY,LEGACY_POLICY,REVISION_POLICY,EDIT_POLICY,REQUEST_VIEW,usesCompactPolicy,planner,reviewer,interpretationView,designInterpretation,contextFailure,creationDialogue,inheritedConstraints,decisionView};
