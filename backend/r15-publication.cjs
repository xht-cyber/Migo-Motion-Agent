'use strict';

const B=require('./evaluation-baseline.cjs');
const V=require('./plan-version.cjs');
const I=require('./r15-interpretation.cjs');
const P=require('./r15-contract.cjs');
const POLICY='r15-program-publication-2';
const VISIBLE_QUICK_POLICY='r15-program-publication-3';
const PRECISE_VISIBLE_QUICK_POLICY='r15-program-publication-4';
const FIXED_BASE_QUICK_POLICY='r15-program-publication-5';
const COMPLETED_MOTION_QUICK_POLICY='r15-program-publication-6';
const ORDINARY_POLICY='r15-program-and-independent-review-1';
const TRACK_RETURN_QUICK_POLICY='r15-program-publication-7';
const TRACK_RETURN_ORDINARY_POLICY='r15-program-and-independent-review-2';
const STAGED_TRACK_QUICK_POLICY='r15-program-publication-8';
const STAGED_TRACK_ORDINARY_POLICY='r15-program-and-independent-review-3';
const STAGED_PHASE_QUICK_POLICY='r15-program-publication-9';
const STAGED_PHASE_ORDINARY_POLICY='r15-program-and-independent-review-4';
const usesStagedPhases=policy=>[STAGED_PHASE_QUICK_POLICY,STAGED_PHASE_ORDINARY_POLICY].includes(policy);
const usesStagedTracks=policy=>usesStagedPhases(policy)||[STAGED_TRACK_QUICK_POLICY,STAGED_TRACK_ORDINARY_POLICY].includes(policy);
const usesTrackReturn=policy=>usesStagedTracks(policy)||[TRACK_RETURN_QUICK_POLICY,TRACK_RETURN_ORDINARY_POLICY].includes(policy);
const requiresReview=policy=>[ORDINARY_POLICY,TRACK_RETURN_ORDINARY_POLICY,STAGED_TRACK_ORDINARY_POLICY,STAGED_PHASE_ORDINARY_POLICY].includes(policy);
const usesFixedBase=policy=>[FIXED_BASE_QUICK_POLICY,COMPLETED_MOTION_QUICK_POLICY,TRACK_RETURN_QUICK_POLICY,STAGED_TRACK_QUICK_POLICY,STAGED_PHASE_QUICK_POLICY].includes(policy);
const usesPreciseArrival=policy=>policy===PRECISE_VISIBLE_QUICK_POLICY||usesFixedBase(policy);
const usesVisibleAmplitude=policy=>policy===VISIBLE_QUICK_POLICY||usesPreciseArrival(policy);
const isQuick=policy=>policy===POLICY||usesVisibleAmplitude(policy);
const supports=policy=>isQuick(policy)||requiresReview(policy);

function assertChecked(plan,result,reviewedBinding,active){
 const binding=I.publicationBinding(plan,result);
 const body=B.sha(result.body.built.json),eyes=B.sha(result.eye.built.json);
 if(result.audit?.pass!==true||result.audit.mechanical?.pass!==true||
    binding.body_sha256!==body||binding.eye_sha256!==eyes)
  P.fail('PUBLICATION_EVIDENCE','实际曲线与检查记录不一致，未发布动作',
   {plan_sha256:plan.sha256,body_sha256:body,eye_sha256:eyes});
 if(V.hash(binding)!==V.hash(reviewedBinding)||
    active&&active.interpretation_sha256!==binding.interpretation_sha256)
  P.fail('STALE','需求解释、草稿或曲线已变化，旧审核不能用于发布',
   {current:binding,reviewed:reviewedBinding||null});
 return binding;
}

function programReceipt(plan,result,parent){
 const binding=assertChecked(plan,result,I.publicationBinding(plan,result));
 const parentId=parent?.record.plan_version.version_id??null;
 if(binding.parent_version_id!==parentId||parent&&(plan.parent.run_id!==parent.record.run_id||
   plan.parent.body_sha256!==parent.record.output_sha256||result.proof?.parent_version_id!==parentId))
  P.fail('PARENT','实际完成检查的父版本与选中版本不一致',{selected:binding.parent_version_id,actual:parentId});
 if(parent&&(plan.eye_only||plan.semantic_contract.edit_scope.body==='preserve')&&binding.body_sha256!==parent.record.output_sha256){
  const tail=require('./r15-eye-tail.cjs');
  const proof=tail.allowed(plan)&&tail.measure(parent,JSON.parse(result.body.built.json));
  const linked=require('./r15-draft-interface.cjs').usesLinkedPreservation(plan.draft_interface_policy)&&
   require('./r15-linked-preservation.cjs').body(parent,plan,result,['left_arm','right_arm','head']);
  if(!linked?.pass&&(!proof?.pass||V.hash(proof)!==V.hash(result.facts.parent_diff?.body_static_tail??null)))
   P.fail('PROTECTION','受保护的身体曲线与所选父版不同',{
    parent_version_id:parentId,expected_body_sha256:parent.record.output_sha256,actual_body_sha256:binding.body_sha256
   });
 }
 const pending=result.audit.rows.filter(row=>row.status!=='satisfied');
 const qualitative=new Set(plan.semantic_contract.requirements.filter(r=>r.predicate==='design_intent').map(r=>r.id));
 const failures=[...pending.filter(row=>row.status!=='requires_independent_review'||!qualitative.has(row.requirement_id)),
  ...require('./r15-arm-motion-review.cjs').declaredFailures(plan,result.facts)];
 if(failures.length)P.fail('EVIDENCE','实际曲线仍有未通过的检查',{stage:'program_publication',checks:failures});
 return {schema:plan.publication_policy??POLICY,status:'passed',binding,facts_sha256:V.hash(result.facts),checks_sha256:V.hash(result.audit),
  qualitative_preview_only:pending.map(row=>row.requirement_id)};
}

module.exports={POLICY,VISIBLE_QUICK_POLICY,PRECISE_VISIBLE_QUICK_POLICY,FIXED_BASE_QUICK_POLICY,COMPLETED_MOTION_QUICK_POLICY,ORDINARY_POLICY,
 TRACK_RETURN_QUICK_POLICY,TRACK_RETURN_ORDINARY_POLICY,STAGED_TRACK_QUICK_POLICY,STAGED_TRACK_ORDINARY_POLICY,
 STAGED_PHASE_QUICK_POLICY,STAGED_PHASE_ORDINARY_POLICY,usesTrackReturn,usesStagedTracks,usesStagedPhases,
 usesFixedBase,usesPreciseArrival,usesVisibleAmplitude,isQuick,requiresReview,supports,assertChecked,programReceipt};
