'use strict';
const fs=require('./evidence-fs.cjs'),path=require('./evidence-path.cjs'),A=require('assert/strict'),V=require('./plan-version.cjs'),Model=require('./r15-model.cjs');
const Main=require('./r15-main-agent.cjs');
const First=require('./r15-first-draft.cjs');
const LocalEye=require('./r15-local-eye-edit.cjs');
const LocalEdit=require('./r15-local-edit.cjs');
const I=require('./r15-interpretation.cjs');
function firstDraftRequest(q,p){
 A.equal(q.stage,Main.STAGE);
 A.equal(q.main_agent_policy,Main.POLICY);
 A(First.supports(q.first_draft_policy),'Unknown first draft policy');
 for(const key of ['conversation_decision','selected_parent','working_task'])A.equal(q[key],undefined);
 if(q.first_draft_policy!==First.RESOLVED_POLICY){A.equal(q.clarification_context,undefined);return;}
 const context=q.clarification_context,confirmed=q.answered_subject_choice;
 const actual=I.sideFromResolution({question:context?.question,
  answer:{id:p.active_interpretation?.confirmed_user_facts.find(f=>f.kind==='clarified_part')?.source_turn_id,text:q.current_input}});
 A(actual&&confirmed&&actual.source_turn_id,'Resolved first draft needs a persisted side selection');
 A.deepEqual(confirmed,{...actual,original_commission:context.original_commission});
 A(p.active_interpretation.confirmed_user_facts.some(f=>V.hash(f)===V.hash(actual)));
 A.equal(p.semantic_context?.[0]?.text,context.original_commission);
}
function verifyRegionCompilation(s,p,result,parent,design,base){
 const packet=s.region_compilation,policy=design.region_compilation_policy;
 if(!policy){A.equal(packet,undefined);return;}
 const Tools=require('./r15-dialogue-tools.cjs'),Identity=require('./r15-tool-identity.cjs');
 A.equal(policy,Tools.REGION_COMPILATION_POLICY);
 const tasks=Tools.regionTasks(p);
 if(!tasks.length){A.equal(packet,undefined);return;}
 A.equal(packet?.policy,policy);
 A.deepEqual(packet.candidates.map(c=>c.task_id),tasks.map(t=>t.id));
 const context={prepared:p,parent,interpretationBinding:design.interpretation_context||
  (design.stage===Main.STAGE?s.interpretation?.binding:undefined)};
 for(const [i,task] of tasks.entries()){
  const c=packet.candidates[i],{candidate_id,...content}=c;
  A.equal(candidate_id,V.hash(content));
  A.equal(c.stage,'compiled_region');
  A.deepEqual(c.scope,Identity.scope(context));
  A.deepEqual(c.curves,Identity.curveEvidence(result));
  const actual=Tools.verifyPreparedRegion(task,result,context).checked_candidate;
  for(const key of ['region','arrival_s','measurement','compiled_start'])A.deepEqual(c[key],actual[key]);
  if(c.origin?.kind==='program_prepublication_check'){
   A.deepEqual(c.origin.request_ids,s.evidence.request_ids);
   continue;
  }
  A.equal(c.origin?.kind,'model_tool_call');
  A(c.origin.request_ids.length);
  const replies=JSON.parse(fs.readFileSync(s.evidence.file));
  const index=replies.findIndex(r=>V.hash(r.request_ids)===V.hash(c.origin.request_ids));
  const reply=replies[index],call=reply?.decision;
  A(call?.action==='tool'&&call.name==='geometry'&&call.arguments?.draft);
  A.equal(call.arguments.part,task.part);
  A.equal(call.arguments.region,task.region);
  A.deepEqual(Tools.draftEnvelope(call.arguments.draft).draft,p.model_candidate);
  base({evidence:{...s.evidence,request_ids:reply.request_ids,index,sha256:V.hash(reply)},
   real_model:s.real_model,plan_sha256:p.sha256,raw_reply:reply.raw_content,proposal:call},p);
 }
}
function request(s,role,p){const e=s.evidence,rows=JSON.parse(fs.readFileSync(path.join(e.data_dir,'jobs',e.job_id+'.product-requests.json'))),rs=e.request_ids.map(id=>rows.find(r=>r.request_id===id));for(const r of rs){A(r);const q=r.planner_input;A.equal(q.protocol,'migo-intent-plan-1');A.equal(q.role,role);A.equal(q.current_input,p.original_input);if(q.stage===Main.STAGE&&!q.conversation_decision){
 const offered=q.clarification_context?.user_turns||[];
 for(const t of p.semantic_context||[])A(offered.some(u=>V.hash(u)===V.hash(t)));
}else if(!p.active_interpretation||q.stage!=='conversation')A.deepEqual(q.clarification_context?.user_turns||[],p.semantic_context||[]);const system=r.wire_messages.find(m=>m.role==='system').content;A.equal(s.wire_prompt?.policy,q.dialogue_protocol==='migo-dialogue-3'?'r15-prompts-4':p.semantic_check_policy==='r15-curve-check-5'?'r15-prompts-3':p.semantic_check_policy==='r15-curve-check-4'?'r15-prompts-2':'r15-prompts-1');A.equal(s.wire_prompt.role,role);A.equal(s.wire_prompt.sha256,require('./evaluation-baseline.cjs').sha(system));A(system.startsWith(role==='designer'?(['migo-dialogue-1','migo-dialogue-2','migo-dialogue-3'].includes(q.dialogue_protocol)?'你是Migo动作助手':'你是Migo自然语言动作设计器。'):'你是独立的Migo语义验收角色。'),'Recorded wire context has the wrong role');if(p.semantic_check_policy!=='r15-curve-check-5')A.equal(r.wire_messages.filter(m=>m.role==='user').length,1);A.deepEqual(JSON.parse(r.wire_messages.filter(m=>m.role==='user').at(-1).content),q);A(!('semantic_facts'in q));}return rs.at(-1).planner_input;}
function verifyMain(s,p,parent,design,base){
 const receipt=s.main_agent;
 A.equal(receipt?.policy,Main.POLICY);
 A.equal(design.main_agent_policy,Main.POLICY);
 A.equal(design.stage,Main.STAGE);
 A.equal(receipt.operation,p.operation);
 A.equal(s.conversation_decision,undefined);
 const Interface=require('./r15-draft-interface.cjs');
 A.equal(Interface.submittedDraft(s.proposal,design.draft_interface_policy).action,'draft');
 A.deepEqual(s.proposal,p.model_candidate);
 const origin=receipt.operation_source||s;
 const initial=receipt.operation_source?request(origin,'designer',p):design;
 const initialDraft=Interface.entryDraft(origin.proposal,initial.draft_interface_policy,parent,p.original_input);
 if(initial.first_draft_policy!==undefined){
  firstDraftRequest(initial,p);
  A(First.accepts(initialDraft,initial.first_draft_policy,initial.draft_interface_policy),'First draft is outside the supported direct generation interface');
  A.equal(p.operation,'create');
 }
 if(initial.local_eye_edit_policy!==undefined){
  A(LocalEye.accepts(origin.proposal,initial.local_eye_edit_policy),'First local-eye draft is outside the supported edit interface');
  A.equal(p.operation,'modify');
  A.equal(initial.selected_parent?.version_id,parent.record.plan_version.version_id);
  A.equal(initial.selected_parent.run_id,parent.record.run_id);
  A.equal(initial.selected_parent.body_sha256,parent.record.output_sha256);
 }
 if(initial.local_edit_policy!==undefined){
  A(LocalEdit.supports(initial.local_edit_policy));
  A(LocalEdit.accepts(initialDraft,initial.selected_parent,initial.local_edit_policy),'First local draft is outside the supported edit interface');
  if(p.operation==='modify'){
   A.equal(initial.selected_parent?.version_id,parent.record.plan_version.version_id);
   A.equal(initial.selected_parent.run_id,parent.record.run_id);
   A.equal(initial.selected_parent.body_sha256,parent.record.output_sha256);
  }else A.equal(parent,null);
 }
 const decision=Main.decision(initialDraft);
 A.equal(decision?.action,'design');
 A.equal(decision.operation,p.operation);
 if(receipt.operation_source){
  base(origin,p);
  const first=initial;
  A.equal(first.stage,Main.STAGE);
  A.equal(first.main_agent_policy,Main.POLICY);
  A.equal(first.conversation_decision,undefined);
  A.equal(origin.evidence.job_id,s.evidence.job_id);
  A.equal(origin.evidence.data_dir,s.evidence.data_dir);
  A.equal(origin.evidence.fixture,s.evidence.fixture);
  A(!origin.evidence.request_ids.some(id=>s.evidence.request_ids.includes(id)));
  A.deepEqual(design.conversation_decision,decision);
 }else A.equal(design.conversation_decision,undefined);
 if(p.operation==='modify'){
  A.equal(design.selected_parent?.version_id,parent.record.plan_version.version_id);
  A.equal(design.selected_parent.run_id,parent.record.run_id);
  A.equal(design.selected_parent.body_sha256,parent.record.output_sha256);
  const constraints=require('./r15-wire-context.cjs').inheritedConstraints(parent.r12Plan.semantic_contract.requirements);
  const projected=LocalEdit.supports(design.local_edit_policy)?LocalEdit.constraints(constraints):
   design.local_eye_edit_policy===LocalEye.POLICY?LocalEye.parentConstraints(constraints):constraints;
  A.deepEqual(design.selected_parent.inherited_constraints,projected);
 }
}
function verifyCoverageRounds(review,designer,p,result,parent,base,reviewPolicy,wireInput,finalRequest){
 const Review=require('./r15-review.cjs'),Wire=require('./r15-wire-context.cjs');
 const rounds=review.coverage_rounds??[];
 A(Array.isArray(rounds));
 A(Review.usesReviewSubset(reviewPolicy)||rounds.length===0);
 const seen=new Set([...designer.evidence.request_ids,...review.source.evidence.request_ids]);
 const options={plan:p,hard:result.audit,executed:result,parent,policy:reviewPolicy};
 let pending=[],accepted=[];
 for(const receipt of rounds){
  base(receipt,p);
  A.equal(receipt.evidence.job_id,designer.evidence.job_id);
  A.equal(receipt.evidence.data_dir,designer.evidence.data_dir);
  A.equal(receipt.evidence.fixture,designer.evidence.fixture);
  for(const id of receipt.evidence.request_ids){A(!seen.has(id));seen.add(id);}
  const q=request(receipt,'independent_reviewer',p);
  A.equal(q.semantic_review_policy,reviewPolicy);
  A.deepEqual(q.active_interpretation,finalRequest.active_interpretation);
  A.deepEqual(q.actual_parent,finalRequest.actual_parent);
  A.deepEqual(q.confirmed_user_facts,finalRequest.confirmed_user_facts);
  A.deepEqual(q.interpretation_changes,finalRequest.interpretation_changes);
  A.deepEqual(q.intent_contract,p.semantic_contract);
  const expected=JSON.parse(JSON.stringify(Wire.reviewer(Review.subsetPayload({...wireInput,
   supplemental_measurements:q.supplemental_measurements},pending),q.wire_context_policy)));
  for(const key of ['review_subset','review_targets','evidence_catalog','actual_result_facts','deterministic_checks'])
   A.deepEqual(q[key],expected[key]);
  const checked=Review.validate(receipt.proposal,{...options,acceptedJudgments:accepted,allowMissingJudgments:true});
  A.equal(checked.verdict,'pass');
  A(checked.pending_judgments.length>0);
  A(!pending.length||checked.pending_judgments.length<pending.length);
  accepted=checked.accepted_judgments;
  pending=checked.pending_judgments;
 }
 return {pending,accepted};
}
function verify(s,p,{result,parent},base){A(result,'New artifacts require recomputed actual curves');const design=request(s,'designer',p),review=s.semantic_review,R=require('./r15-review.cjs');
 const main=!!s.main_agent||design.stage===Main.STAGE;
 if(main)verifyMain(s,p,parent,design,base);
 verifyRegionCompilation(s,p,result,parent,design,base);
 const curveReview=p.semantic_check_policy==='r15-curve-check-5';
 const reviewPolicy=curveReview?R.policyForVersion(review?.schema):R.POLICY;
 A.equal(design.publication_policy??null,p.publication_policy??null);
 A.equal(design.head_direction_policy??null,p.head_direction_policy??null);
 A.equal(design.track_assembly_policy??null,p.track_assembly_policy??null);
 A.equal(design.arm_elevation_policy??null,p.arm_elevation_policy??null);
 A.equal(design.arrival_policy??null,p.arrival_policy??null);
 A.equal(design.conversation_decision?.edit_mode??null,p.body_edit_mode??null);
 A.equal(!!s.resume_basis,!!design.resume_basis);
 if(s.resume_basis)A(s.conversation_decision&&!main&&p.publication_policy);
 if(p.source_binding_policy)A.equal(design.source_binding_policy,p.source_binding_policy,'Program source-binding policy must be present in the original production wire');if(s.conversation_decision){const decisionPlan=s.resume_basis?require('./r15-design-resume.cjs').verifyBasis(s,p,design):p;base(s.conversation_decision,decisionPlan);const cq=request(s.conversation_decision,'designer',decisionPlan);if(cq.first_draft_policy!==undefined){firstDraftRequest(cq,decisionPlan);A.equal(s.conversation_decision.proposal.action,'design');A.equal(p.operation,'create');}else A.equal(cq.stage,(LocalEye.supports(cq.local_eye_edit_policy)||LocalEdit.supports(cq.local_edit_policy))?Main.STAGE:'conversation');require('./r15-conversation.cjs').validate(s.conversation_decision.proposal);A.equal(s.conversation_decision.proposal.operation,p.operation);const wire=require('./r15-wire-context.cjs');
 A.deepEqual(design.conversation_decision,design.delta_edit_policy===wire.EDIT_POLICY?
  wire.decisionView(s.conversation_decision.proposal):s.conversation_decision.proposal);
 if(design.delta_edit_policy===wire.EDIT_POLICY){
  A(parent);A.equal(design.selected_parent.version_id,parent.record.plan_version.version_id);
  A.deepEqual(design.selected_parent.inherited_constraints,wire.inheritedConstraints(parent.r12Plan.semantic_contract.requirements));
 }}
 if(p.active_interpretation){
 const Events=require('./r15-events.cjs');
 A.equal(p.event_policy,Events.POLICY);
 A.equal(design.event_policy,p.event_policy);
 A.equal(design.direction_window_policy??null,p.direction_window_policy??null);
 A.equal(design.continuation_window_policy??null,p.continuation_window_policy??null);
 A.equal(design.waist_target_policy??null,p.waist_target_policy??null);
 A.equal(design.return_start_policy??null,p.return_start_policy??null);
 A.equal(design.cycle_provenance_policy??null,p.cycle_provenance_policy??null);
 A.equal(design.event_timing_policy??null,p.event_timing_policy??null);
 A.equal(design.draft_interface_policy??null,p.draft_interface_policy??null);
 A.equal(design.software_dynamics_policy??null,p.software_dynamics_policy??null);
 if(p.draft_interface_policy&&!main)A(s.conversation_decision,'Draft binding requires the actual conversation receipt');
 const wire=require('./r15-wire-context.cjs');
 if(!main||design.conversation_decision){
  const policy=design.wire_context_policy;
  if(policy===wire.POLICY&&p.operation==='create'&&
     (design.selected_parent!==undefined||design.selected_parent_scope!==undefined))
   wire.contextFailure(p.operation,'selected_parent');
  // For legacy staged creation, replay the verified request's dialogue
  // reference exactly as its sender used it. It remains outside the plan.
  const expected=wire.designInterpretation(s.interpretation?.binding,{
   operation:p.operation,policy:policy??null,
   parent:parent?{run_id:parent.record.run_id,version_id:parent.record.plan_version.version_id,
    body_sha256:parent.record.output_sha256,requirements:parent.r12Plan.semantic_contract.requirements}:null,
   recordedDialogReference:!main?design.selected_parent:null
  });
  if(policy===wire.POLICY&&V.hash(design.interpretation_context??null)!==V.hash(expected??null))
   wire.contextFailure(p.operation,'interpretation_context');
  A.deepEqual(design.interpretation_context,expected);
 }else A.equal(design.interpretation_context,undefined);
 A.deepEqual(p.active_interpretation.active_requirements,p.semantic_contract.requirements.map(r=>r.id));
 A.equal(p.active_interpretation.requirement_set_sha256,V.hash(p.semantic_contract.requirements));
 }
 if(p.publication_policy){
  const Publication=require('./r15-publication.cjs');
  A(Publication.supports(p.publication_policy),'Unrecognized program publication policy');
  const checked=Publication.programReceipt(p,result,parent);
  A.deepEqual(s.program_check,checked);
  A.deepEqual(s.interpretation.publication,checked.binding);
  if(!Publication.requiresReview(p.publication_policy)){
   A.equal(review,undefined);
   return {pass:true,program_verified:true};
  }
 }else A.equal(s.program_check,undefined);
 if(curveReview)A(reviewPolicy,'Unrecognized curve audit source version');else A.equal(review?.schema,'r15-independent-semantic-review-1');
 A.equal(review.independent_context,true);base(review.source,p);A.notDeepEqual(review.source.evidence.request_ids,s.evidence.request_ids);A.equal(review.source.evidence.fixture,s.evidence.fixture);A.equal(review.source.evidence.job_id,s.evidence.job_id);const q=request(review.source,'independent_reviewer',p);
 if(p.active_interpretation){
 A.equal(q.software_dynamics_policy??null,p.software_dynamics_policy??null);
 if(require('./r15-event-timing.cjs').usesCompactProtocol(p.event_timing_policy))A.equal(q.event_timing_policy,p.event_timing_policy);
 A.equal(q.event_policy,p.event_policy);
 const bound=require('./r15-publication.cjs').assertChecked(p,result,q.active_interpretation);
 A.deepEqual(q.active_interpretation,bound);
 A.deepEqual(s.interpretation.publication,bound);
 A.deepEqual(q.confirmed_user_facts,p.active_interpretation.confirmed_user_facts);
 A.deepEqual(q.interpretation_changes,R.usesDelta(reviewPolicy)?require('./r15-review-delta.cjs').changes(p,parent):I.changesForReview(p.active_interpretation,p.event_timing_policy));
 A(!('independent_acceptance_policy' in design)&&!s.independent_acceptance,'Historical pre-design extraction is not a publication requirement for active interpretation');
 }A(!('summary'in q)&&!('failed_candidate'in q)&&!('plan'in q),'Reviewer must not inherit designer self-explanation');if(p.semantic_check_policy==='r15-curve-check-4')A.equal(q.semantic_review_policy,'r15-review-predicates-2');A.deepEqual(q.intent_contract,p.semantic_contract);if(design.independent_acceptance_policy||s.independent_acceptance){const I=require('./r15-independent-acceptance.cjs'),proof=s.independent_acceptance;A([I.POLICY,I.PREVIOUS_POLICY].includes(proof?.policy));A.equal(design.independent_acceptance_policy,proof.policy);base(proof.source,p);const iq=request(proof.source,'requirements_reviewer',p);A.equal(iq.stage,'requirements');A.equal(iq.independent_acceptance_policy,proof.policy);A(!('plan'in iq)&&!('intent_contract'in iq)&&!('actual_result_facts'in iq));A.notDeepEqual(proof.source.evidence.request_ids,s.evidence.request_ids);A.notDeepEqual(proof.source.evidence.request_ids,review.source.evidence.request_ids);A.equal(proof.source.evidence.job_id,s.evidence.job_id);A.equal(proof.source.evidence.fixture,s.evidence.fixture);const i=I.normalize(proof.source.proposal,p.original_input,p.semantic_context||[],proof.policy,{hasParent:!!parent}),checks=I.guard(i,p,result,parent);A.deepEqual(i,proof.intent);A.deepEqual(i,design.independent_requirements);A.deepEqual(checks,proof.checks);A.deepEqual(checks,q.independent_acceptance);}const input=p.semantic_check_policy==='r15-curve-check-5'?require('./r15-review-input.cjs').deliveryOf(result,{plan:p,parent,reviewPolicy}):require('./r15-review-input.cjs').of(result);
 const targets=R.hasMeasuredCoverage(reviewPolicy)?R.reviewTargets(p,input.evidence_catalog,reviewPolicy,{executed:result,parent}):null;
 const rounds=(review.measurement_rounds||[]).map(r=>r.checks);
 const wire=require('./r15-wire-context.cjs'),wireInput={semantic_review_policy:reviewPolicy,actual_result_facts:input.facts,deterministic_checks:input.checks,
  evidence_catalog:input.evidence_catalog,review_targets:targets,interpretation_changes:q.interpretation_changes,supplemental_measurements:rounds};
 // The recorded wire is JSON: signed zero and absent optional properties
 // must compare in that same representation after recompiling the motion.
 const coverageState=curveReview?verifyCoverageRounds(review,s,p,result,parent,base,reviewPolicy,wireInput,q):{pending:[],accepted:[]};
 const finalInput=R.subsetPayload(wireInput,coverageState.pending);
 const expected=JSON.parse(JSON.stringify(wire.usesCompactPolicy(q.wire_context_policy)?wire.reviewer(finalInput,q.wire_context_policy):finalInput));
 if(p.semantic_check_policy==='r15-curve-check-5'){A.equal(q.semantic_review_policy,reviewPolicy);A.deepEqual(q.evidence_catalog,expected.evidence_catalog);
  if(R.hasMeasuredCoverage(reviewPolicy)){
   A.deepEqual(q.review_targets,expected.review_targets);
   A.deepEqual(q.review_subset,expected.review_subset);
   const checked=R.validate(review.source.proposal,{plan:p,hard:result.audit,executed:result,parent,policy:reviewPolicy,
    acceptedJudgments:coverageState.accepted});
   A.equal(checked.verdict,'pass');A.deepEqual(review.coverage,checked.coverage);
   if(R.verifiesObservations(reviewPolicy))A.deepEqual(review.verified_observations,checked.verified_observations);
  }for(const round of review.measurement_rounds||[]){base(round.source,p);request(round.source,'independent_reviewer',p);const r=R.validate(round.source.proposal,{plan:p,hard:result.audit,executed:result,parent,policy:reviewPolicy});A.deepEqual(r.measurements.map(x=>x.requirement),round.requirements);const checks=require('./r15-facts.cjs').verify({...p,semantic_contract:{...p.semantic_contract,requirements:round.requirements}},result,parent,result.facts);A(checks.pass);A.deepEqual(checks,round.checks);A.equal(V.hash(checks),round.checks_sha256);}A.deepEqual(q.supplemental_measurements||[],expected.supplemental_measurements);}A.deepEqual(q.actual_result_facts,expected.actual_result_facts);A.deepEqual(q.deterministic_checks,expected.deterministic_checks);A.equal(review.facts_sha256,V.hash(result.facts));A.equal(review.deterministic_checks_sha256,V.hash(result.audit));if(R.usesDelta(reviewPolicy))A.deepEqual(q.actual_parent,require('./r15-review-delta.cjs').parentView(parent));else if(parent)A.equal(q.actual_parent.version_id,parent.record.plan_version.version_id);else A.equal(q.actual_parent,null);if(design.explicit_ui_selection&&parent)A.equal(design.selected_parent.version_id,parent.record.plan_version.version_id);if(!curveReview)require('./r15-workflow.cjs').verifyReview(review.source.proposal,p,result.audit,result,parent,reviewPolicy);return{pass:true,independent_request_ids:review.source.evidence.request_ids};}
module.exports={verify};
