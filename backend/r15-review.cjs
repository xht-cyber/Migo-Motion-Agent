'use strict';
// A reviewer audits meaning against observations. It does not author a second
// execution contract, choose a parent or manufacture source metadata.
const D=require('./schema-validation.cjs'),ME=require('./r15-measurement.cjs'),V=require('./plan-version.cjs'),Arms=require('./r15-arm-motion-review.cjs');
const POLICY='r15-review-evidence-3',VERSION='r15-independent-semantic-review-2';
const ACTIVE_POLICY='r15-review-evidence-4',ACTIVE_VERSION='r15-independent-semantic-review-3';
const OBSERVATION_POLICY='r15-review-evidence-5',OBSERVATION_VERSION='r15-independent-semantic-review-4';
const COMPACT_POLICY='r15-review-evidence-6',COMPACT_VERSION='r15-independent-semantic-review-5';
const ARM_POLICY='r15-review-evidence-7',ARM_VERSION='r15-independent-semantic-review-6';
const CURRENT_POLICY='r15-review-evidence-8',CURRENT_VERSION='r15-independent-semantic-review-7';
const DELTA_POLICY='r15-review-evidence-9',DELTA_VERSION='r15-independent-semantic-review-8';
const LINKED_POLICY='r15-review-evidence-10',LINKED_VERSION='r15-independent-semantic-review-9';
const REVOCATION_POLICY='r15-review-evidence-11',REVOCATION_VERSION='r15-independent-semantic-review-10';
const BASIS_POLICY='r15-review-evidence-12',BASIS_VERSION='r15-independent-semantic-review-11';
const DRAFT_REVISION_POLICY='r15-review-evidence-13',DRAFT_REVISION_VERSION='r15-independent-semantic-review-12';
const EXPRESSION_POLICY='r15-review-evidence-14',EXPRESSION_VERSION='r15-independent-semantic-review-13';
const REVISION_VIEW_POLICY='r15-review-evidence-15',REVISION_VIEW_VERSION='r15-independent-semantic-review-14';
const FREE_DIRECTION_POLICY='r15-review-evidence-16',FREE_DIRECTION_VERSION='r15-independent-semantic-review-15';
const MEASURED_BINDING_POLICY='r15-review-evidence-17',MEASURED_BINDING_VERSION='r15-independent-semantic-review-16';
const CURVE_FACT_POLICY='r15-review-evidence-18',CURVE_FACT_VERSION='r15-independent-semantic-review-17';
const PREVIEW_STYLE_POLICY='r15-review-evidence-19',PREVIEW_STYLE_VERSION='r15-independent-semantic-review-18';
const ORDINARY_POLICY='r15-review-evidence-20',ORDINARY_VERSION='r15-independent-semantic-review-19';
const DRAFT_CORRECTION_POLICY='r15-review-evidence-21',DRAFT_CORRECTION_VERSION='r15-independent-semantic-review-20';
const DRAFT_OBSERVATIONS_POLICY='r15-review-evidence-22',DRAFT_OBSERVATIONS_VERSION='r15-independent-semantic-review-21';
const RETURN_PROOF_POLICY='r15-review-evidence-23',RETURN_PROOF_VERSION='r15-independent-semantic-review-22';
const REVISION_SEGMENTS_POLICY='r15-review-evidence-24',REVISION_SEGMENTS_VERSION='r15-independent-semantic-review-23';
const REVISION_SOURCE_SPAN_POLICY='r15-review-evidence-25',REVISION_SOURCE_SPAN_VERSION='r15-independent-semantic-review-24';
const REVISION_TIMING_POLICY='r15-review-evidence-26',REVISION_TIMING_VERSION='r15-independent-semantic-review-25';
const REVIEW_SUBSET_POLICY='r15-review-evidence-27',REVIEW_SUBSET_VERSION='r15-independent-semantic-review-26';
const GROUNDED_REVIEW_POLICY='r15-review-evidence-28',GROUNDED_REVIEW_VERSION='r15-independent-semantic-review-27';
const COMPACT_RESPONSE_POLICY='r15-review-evidence-29',COMPACT_RESPONSE_VERSION='r15-independent-semantic-review-28';
const usesGroundedReview=policy=>[GROUNDED_REVIEW_POLICY,COMPACT_RESPONSE_POLICY].includes(policy);
const usesReviewSubset=policy=>policy===REVIEW_SUBSET_POLICY||usesGroundedReview(policy);
const usesRevisionTiming=policy=>policy===REVISION_TIMING_POLICY||usesReviewSubset(policy);
const usesRevisionSegments=policy=>policy===REVISION_SEGMENTS_POLICY||policy===REVISION_SOURCE_SPAN_POLICY||usesRevisionTiming(policy);
const usesReturnProof=policy=>policy===RETURN_PROOF_POLICY||usesRevisionSegments(policy);
const usesDraftObservations=policy=>policy===DRAFT_OBSERVATIONS_POLICY||usesReturnProof(policy);
const usesDraftCorrections=policy=>policy===DRAFT_CORRECTION_POLICY||usesDraftObservations(policy);
const usesFocusedStyle=policy=>policy===ORDINARY_POLICY||usesDraftCorrections(policy);
const usesPreviewStyle=policy=>policy===PREVIEW_STYLE_POLICY||usesFocusedStyle(policy);
const usesBoundOrdinaryFacts=policy=>policy===CURVE_FACT_POLICY||usesPreviewStyle(policy);
const bindsMeasuredFacts=policy=>policy===MEASURED_BINDING_POLICY||usesBoundOrdinaryFacts(policy);
const usesFreeDirection=policy=>policy===FREE_DIRECTION_POLICY||bindsMeasuredFacts(policy);
const usesRevisionView=policy=>policy===REVISION_VIEW_POLICY||usesFreeDirection(policy);
const usesExpressionEvidence=policy=>policy===EXPRESSION_POLICY||usesRevisionView(policy);
const bindsDraftRevision=policy=>policy===DRAFT_REVISION_POLICY||usesExpressionEvidence(policy);
const BASIS_GUIDANCE='审核通过项在 basis 里直接引用本项适用的实际曲线编号即可，例如 body/head、eyes/left、fk/task/task_1。也可以用 evidence_refs 列表。程序会核对真实证据，二者写一次即可。';
const Delta=require('./r15-review-delta.cjs');
const usesBasisEvidence=policy=>policy===BASIS_POLICY||bindsDraftRevision(policy);
const linksEvidence=policy=>[LINKED_POLICY,REVOCATION_POLICY].includes(policy)||usesBasisEvidence(policy);
const usesDelta=policy=>policy===DELTA_POLICY||linksEvidence(policy);
const verifiesArmMotion=policy=>policy===ARM_POLICY||verifiesGaze(policy);
const verifiesGaze=policy=>policy===CURRENT_POLICY||usesDelta(policy);
const hasMeasuredCoverage=policy=>[ACTIVE_POLICY,OBSERVATION_POLICY,COMPACT_POLICY].includes(policy)||verifiesArmMotion(policy);
const verifiesObservations=policy=>[OBSERVATION_POLICY,COMPACT_POLICY].includes(policy)||verifiesArmMotion(policy);
const compactEvidence=policy=>policy===COMPACT_POLICY||verifiesArmMotion(policy);
const reviewPolicies=new Map([
 [REVISION_SEGMENTS_VERSION,REVISION_SEGMENTS_POLICY],
 [REVISION_SOURCE_SPAN_VERSION,REVISION_SOURCE_SPAN_POLICY],
 [REVISION_TIMING_VERSION,REVISION_TIMING_POLICY],
 [REVIEW_SUBSET_VERSION,REVIEW_SUBSET_POLICY],
 [GROUNDED_REVIEW_VERSION,GROUNDED_REVIEW_POLICY],
 [COMPACT_RESPONSE_VERSION,COMPACT_RESPONSE_POLICY],
 [RETURN_PROOF_VERSION,RETURN_PROOF_POLICY],
 [DRAFT_OBSERVATIONS_VERSION,DRAFT_OBSERVATIONS_POLICY],
 [DRAFT_CORRECTION_VERSION,DRAFT_CORRECTION_POLICY],
 [ORDINARY_VERSION,ORDINARY_POLICY],
 [PREVIEW_STYLE_VERSION,PREVIEW_STYLE_POLICY],
 [CURVE_FACT_VERSION,CURVE_FACT_POLICY],
 [MEASURED_BINDING_VERSION,MEASURED_BINDING_POLICY],
 [FREE_DIRECTION_VERSION,FREE_DIRECTION_POLICY],
 [REVISION_VIEW_VERSION,REVISION_VIEW_POLICY],
 [EXPRESSION_VERSION,EXPRESSION_POLICY],
 [DRAFT_REVISION_VERSION,DRAFT_REVISION_POLICY],
 [BASIS_VERSION,BASIS_POLICY],
 [REVOCATION_VERSION,REVOCATION_POLICY],
 [LINKED_VERSION,LINKED_POLICY],
 [DELTA_VERSION,DELTA_POLICY],
 [CURRENT_VERSION,CURRENT_POLICY],
 [ARM_VERSION,ARM_POLICY],
 [COMPACT_VERSION,COMPACT_POLICY],
 [OBSERVATION_VERSION,OBSERVATION_POLICY],
 [ACTIVE_VERSION,ACTIVE_POLICY],
 [VERSION,POLICY]
]);
const reviewVersions=new Map([...reviewPolicies].map(([version,policy])=>[policy,version]));
const policyForVersion=version=>reviewPolicies.get(version)??null;
const versionForPolicy=policy=>reviewVersions.get(policy)??null;
const obj=(properties,required=[])=>({type:'object',additionalProperties:false,properties,required});
const text={type:'string',minLength:1,maxLength:1200},refs={type:'array',maxItems:30,uniqueItems:true,items:text};
function typed(v){if(Array.isArray(v))v.forEach(typed);else if(v&&typeof v==='object'){if(!v.type&&(v.enum||v.const!==undefined))v.type=typeof(v.const??v.enum[0]);Object.values(v).forEach(typed);}return v;}
function measurementSchema(policy){
 const base=require('./r15-contract.cjs').schema({eventPolicy:policy}).properties.intent_contract.properties.requirements.items.properties,shared=ME.schema(policy),properties={quote:text,reason:text,requirement_ids:refs};
 for(const key of ['predicate','parts','tasks','other_tasks','space','axis','direction','value','unit','state','region','scope']){
  const rule=shared[key]||base[key];if(rule)properties[key]=structuredClone(rule);
 }
 return typed(obj(properties,['quote','reason','predicate','parts']));
}
function schema(eventPolicy,policy=POLICY){return obj({
 verdict:{type:'string',enum:['pass','revise','insufficient']},
 issues:{type:'array',maxItems:20,items:obj({kind:{type:'string',enum:['omission','conflict','unsupported','quality']},layer:{type:'string',enum:['intent','plan','execution','quality','capability']},quote:text,message:text,requirement_ids:refs,evidence_refs:refs,allowed_change:text},['kind','layer','quote','message','evidence_refs'])},
 measurements:{type:'array',maxItems:20,items:measurementSchema(eventPolicy)},
 ...(eventPolicy||hasMeasuredCoverage(policy)?{intent_checks:{type:'array',maxItems:120,items:obj({
  ref:text,verdict:{type:'string',enum:['supported','unsupported','insufficient']},basis:text,evidence_refs:refs,
  ...(verifiesArmMotion(policy)?{directions:{type:'array',maxItems:3,uniqueItems:true,items:{type:'string',
   enum:[...new Set([...Object.keys(ME.PHYSICAL),...(verifiesGaze(policy)?Object.keys(require('./r15-execute.cjs').DIRECTIONS):[])])]}}}:{})
 },['ref','verdict','basis',...(linksEvidence(policy)?[]:['evidence_refs'])])}}:{}),
 evidence_refs:hasMeasuredCoverage(policy)?{...refs,maxItems:160}:refs,user_message:{type:'string',minLength:1,maxLength:800}
 },['verdict','issues','measurements','user_message',...(usesDelta(policy)?[]:['evidence_refs'])]);}
function fail(code,message,details={}){throw Object.assign(Error(message),{code:'R15_'+code,stage:'independent-review',details});}
function sourceFor(quote,currentInput,semanticContext){
 const turns=[{id:'current',text:currentInput},...(semanticContext||[])],matches=turns.filter(t=>typeof t.text==='string'&&t.text.includes(quote));
 if(!matches.length)fail('REVIEW_COVERAGE','审核引用必须来自当前原话或已经确认的真实用户轮次',{quote,allowed_fix:'Quote the supplied user words verbatim. Do not invent source locators or combine several turns into one quote.'});
 return matches[0];
}
function assertDesignRequirements(plan){
 const unsupported=plan.semantic_contract.requirements.filter(r=>{
  if(r.predicate!=='target'||r.origin!=='user_explicit')return false;
  const quote=r.quote.normalize('NFKC');
  const values=[...quote.matchAll(/(?<![\w.])[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?![\d.])/g)].map(m=>Number(m[0]));
  return r.unit!=='normalized'||!values.includes(r.value)||!/(?:归一化|normaliz(?:ed|ation))/i.test(quote)&&!new RegExp('\\b'+r.axis+'\\b','i').test(quote);
 });
 if(unsupported.length){
  const requirement_ids=unsupported.map(r=>r.id);
  throw Object.assign(Error('方案把自行选定的关节值标成了用户明确指定'),{
   code:'R15_INTERPRETATION',stage:'design_requirements',
   details:{requirement_ids,checks:unsupported.map(r=>({requirement_id:r.id,quote:r.quote,axis:r.axis,value:r.value,unit:r.unit})),
    allowed_fix:'Keep designer-selected values in task.pose. State the actual user outcome (for example, a physical direction using hand_fk). Use a user_explicit scalar target only if the quoted user message fixes that normalized joint value.'}
  });
 }
}

const measuredTransaction=plan=>require('./r15-draft-interface.cjs').usesMeasuredEdits(plan.draft_interface_policy);
function observedRefs(requirement,catalog,axisEvidence=false){
 const parts=new Set(requirement.parts);
 const arms=parts.has('left_arm')||parts.has('right_arm');
 return catalog.filter(e=>{
  if(!e.trusted_measurement)return false;
  if(e.kind==='body_curve')return !parts.size||parts.has(e.ref.slice('body/'.length))||
   axisEvidence&&parts.has('head')&&/^body\/head_(yaw|pitch|roll|lift)$/.test(e.ref);
  if(e.kind==='logical_eye_curve')return !parts.size||parts.has('eyes')||parts.has(e.ref.slice('eyes/'.length)+'_eye');
  if(e.kind!=='trusted_hand_fk'||parts.size&&!arms)return false;
  if(!e.value?.part)return true;
  return (!parts.size||parts.has(e.value.part))&&(!requirement.tasks?.length||
   requirement.tasks.some(task=>[e.value.task_id,e.value.task_name].includes(task)));
 }).map(e=>e.ref);
}
function reviewTargets(plan,catalog,policy,{executed=null,parent=null,includeVerified=false}={}){
 const motions=verifiesArmMotion(policy)?Arms.targets(plan,catalog):[];
 const requirements=plan.semantic_contract.requirements.map(r=>{
  if(r.predicate==='design_intent')return {ref:r.id,kind:'meaning',evidence_refs:observedRefs(r,catalog)};
  const ref='measurement/'+r.id;
  const measurement=catalog.find(e=>e.ref===ref&&e.kind==='predicate_result'&&
   e.trusted_measurement&&e.value.requirement_id===r.id&&e.value.status==='satisfied');
  const coveredByMotion=r.parts?.length&&r.parts.every(part=>motions.some(t=>t.part===part&&(!r.tasks?.length||r.tasks.some(name=>[t.task_name,t.task_id].includes(name)))));
  if(r.predicate==='moves'&&!r.direction&&!coveredByMotion){
   const bind=linksEvidence(policy)&&measuredTransaction(plan);
   const observations=observedRefs(r,catalog,bind);
   const witness=bind&&measurement&&r.parts.length===1&&['head','left_eye','right_eye'].includes(r.parts[0])&&
    observations.length?{measurement_ref:measurement.ref,part:r.parts[0],evidence_refs:observations}:null;
   return {ref:r.id,kind:'movement_meaning',measurement_ref:measurement?.ref??null,
    evidence_refs:[...observations,...(bind&&measurement?[measurement.ref]:[])],...(witness?{bound_evidence:witness}:{})};
  }
  return {ref:r.id,kind:'measurement',measurement_ref:measurement?.ref??null,
   ...(verifiesGaze(policy)&&r.predicate==='eye_direction'?{eye_direction:r.direction,evidence_refs:observedRefs(r,catalog)}:{})};
 });
 const changes=usesDelta(policy)?Delta.changes(plan,parent):require('./r15-interpretation.cjs').changesForReview(plan.active_interpretation);
 const armTargets=usesReturnProof(policy)?motions.map(target=>{
  const returnProof=Arms.returnEvidence(target,catalog,executed);
  return returnProof?{...target,kind:'measurement',measurement_ref:target.evidence_refs[0],return_evidence:returnProof}:target;
 }):motions;
 const targets=requirements.concat(armTargets,changes.map(change=>{
  const binding={plan,executed,parent,catalog};
  const historical=linksEvidence(policy)?Delta.bindRevision(change,{...binding,
   bindEyeRevocation:policy===REVOCATION_POLICY||usesBasisEvidence(policy),bindScalarHold:usesBoundOrdinaryFacts(policy)}):null;
  const previousBinding=historical||(bindsDraftRevision(policy)?Delta.bindDraftRevision(change,binding):null)||
   (usesDraftCorrections(policy)?Delta.bindCurrentDraftCorrection(change,binding):null);
  const segments=usesRevisionSegments(policy)?require('./r15-revision-segments.cjs').bind(change,binding,previousBinding,{
   narrowOptionalSource:policy===REVISION_SOURCE_SPAN_POLICY||usesRevisionTiming(policy),
   verifyParentGazeTiming:usesRevisionTiming(policy)}):null;
  if(segments){
   const refs=[...new Set([...segments.measurement_refs,...segments.segment_refs,...segments.observation_refs])];
   return {ref:change.ref,kind:'revision',evidence_refs:[change.ref,...refs],
    current_observation_refs:refs,bound_evidence:segments};
  }
  const bound=previousBinding;
  const current=!bound&&usesDraftObservations(policy)?Delta.currentDraftObservations(change,binding):[];
  return {ref:change.ref,kind:'revision',evidence_refs:[change.ref,...(bound?.measurement_refs??(bound?[bound.measurement_ref]:current))],
   ...(current.length?{current_observation_refs:current}:{}),
   ...(bound?{bound_evidence:bound}:{})};
 }));
 const scoped=usesDelta(policy)?Delta.scope(targets,{plan,executed,parent,includeVerified}):targets;
 return usesReviewSubset(policy)?groupRevisions(scoped,changes,catalog):scoped;
}
function groupRevisions(targets,changes,catalog){
 const changesByRef=new Map(changes.map(change=>[change.ref,change]));
 const measured=new Map(catalog.filter(e=>e.trusted_measurement&&e.kind==='revision_curve_segment').map(e=>[e.ref,e.value]));
 const previous=new Map();
 return targets.flatMap(target=>{
  const change=changesByRef.get(target.ref),bound=target.bound_evidence;
  if(!change?.source?.quote||!Number.isInteger(change.source.start)||!Number.isInteger(change.source.end)||
     bound?.kind!=='revised_motion_segments'||bound.source_turn_id!==change.source.turn_id||
     !bound.segment_refs?.length||bound.segment_refs.some(ref=>!measured.has(ref)))return [target];
  const {id,...constraint}=change.requirement;
  const {prior_requirement_id,...proof}=bound;
  const identity=V.hash([change.source,change.kind,change.revision_basis,change.reason,constraint,proof,
   bound.segment_refs.map(ref=>measured.get(ref))]);
  const prior=previous.get(identity);
  if(prior){
   prior.equivalent_refs.push(target.ref);
   return [];
  }
  const representative={...target,equivalent_refs:[]};
  previous.set(identity,representative);
  return [representative];
 }).map(target=>{
  if(target.equivalent_refs?.length)return target;
  const {equivalent_refs,...original}=target;
  return original;
 });
}

function subsetPayload(payload,pending){
 if(!pending?.length)return payload;
 const refs=new Set(pending);
 return {...payload,review_targets:payload.review_targets.filter(target=>refs.has(target.ref)),
  review_subset:{pending_refs:pending}};
}

function verifyMeaningDirections(target,assessment,plan,executed,parent){
 const part=target.bound_evidence?.part,directions=assessment.directions||[];
 if(target.kind!=='movement_meaning'||!part||!directions.length)return null;
 const req=plan.semantic_contract.requirements.find(r=>r.id===target.ref),F=require('./r15-facts.cjs');
 let probe;
 if(part==='head'){
  if(directions.length!==1||!['left','right','up','down'].includes(directions[0]))
   return {coverageError:'use_one_measurable_head_direction'};
  const direction=directions[0],axes=direction==='left'||direction==='right'?['yaw','roll']:['pitch'];
  const time=executed.audit.rows.find(r=>r.requirement_id===target.ref)?.actual?.interval_s;
  if(!time)return {coverageError:'head_direction_needs_a_compiled_window'};
  const ids=require('./r15-measurement.cjs').JOINT_AXES.head;
  const cited=axes.filter(axis=>assessment.evidence_refs.includes('body/head_'+axis));
  const models=F.models(executed.body.built.motion);
  const moved=axes.filter(axis=>F.intervals(models,[ids[axis]],...time).some(w=>w.moving));
  const candidates=cited.length?cited:moved.length?moved:axes;
  if(candidates.length!==1)return {coverageError:'head_direction_needs_one_actual_axis'};
  probe={...req,predicate:'direction',space:'joint_scalar',axis:candidates[0],direction};
 }else{
  const vectors=require('./r15-execute.cjs').DIRECTIONS;
  const components=value=>[...new Set(value.flatMap(k=>k.split('_')))].sort().join('_');
  const direction=Object.keys(vectors).find(key=>components([key])===components(directions));
  if(!direction)return {coverageError:'use_a_supported_logical_eye_direction'};
  probe={...req,predicate:'eye_direction',space:'logical_eye',direction};
 }
 const measurement=F.verify({...plan,semantic_contract:{...plan.semantic_contract,requirements:[probe]}},
  executed,parent,executed.facts).rows[0];
 if(measurement?.status!=='satisfied')
  return {failure:{...measurement,requirement_id:target.ref,expected:{part,direction:probe.direction,axis:probe.axis},
   message:'The direction affirmed by independent review is not supported by the actual task curves.'}};
 return {measurement};
}
function bindMeaningEvidence(target,assessment,catalog,executed,policy){
 const canReadBasis=['meaning','movement_meaning'].includes(target.kind)||!!target.current_observation_refs;
 if(!canReadBasis||assessment.evidence_refs.length||target.bound_evidence)return {};
 // A reference in the judgment counts only if it names trusted data for
 // this target. Keep the model's original text and receipt unmodified.
 const mentioned=new Set(assessment.basis.match(/(?<![A-Za-z0-9_./-])(?:[A-Za-z0-9_-]+\/)+[A-Za-z0-9_-]+(?![A-Za-z0-9_/-]|\.[A-Za-z0-9_-])/g)||[]);
 if(target.kind==='meaning'&&usesBoundOrdinaryFacts(policy)){
  const names=new Set(assessment.basis.match(/(?<![A-Za-z0-9_/-])[A-Za-z0-9_-]+(?![A-Za-z0-9_/-])/g)||[]);
  for(const window of executed.facts.windows){
   if(![window.id,window.name].some(name=>names.has(name))||window.end<=window.start)continue;
   if(window.part==='eyes'||window.part==='left_eye')mentioned.add('eyes/left');
   if(window.part==='eyes'||window.part==='right_eye')mentioned.add('eyes/right');
   if(['head','left_arm','right_arm'].includes(window.part)){
    mentioned.add('body/'+window.part);
    mentioned.add('fk/task/'+window.id);
   }
  }
 }
 const refs=(target.current_observation_refs||target.evidence_refs)
  .filter(ref=>mentioned.has(ref)&&catalog.some(entry=>entry.ref===ref&&entry.trusted_measurement));
 return refs.length?{evidence_refs:refs}:{};
}
function verifiedCoverage(raw,plan,catalog,policy,executed,parent,{accepted=[],allowMissing=false}={}){
 const delta=usesDelta(policy);
 const targets=reviewTargets(plan,catalog,policy,{executed,parent,includeVerified:true});
 const known=new Map(targets.map(t=>[t.ref,t])),assessments=new Map();
 const aliases=new Map(targets.flatMap(target=>(target.equivalent_refs??[]).map(ref=>[ref,target.ref])));
 const retained=new Map(accepted.map(judgment=>[judgment.ref,judgment]));
 // Old raw replies can additionally describe verified historical changes.
 if(delta)for(const row of reviewTargets(plan,catalog,CURRENT_POLICY))if(!known.has(row.ref))known.set(row.ref,row);
 const unknown=[],duplicates=[];
 for(const rawItem of raw.intent_checks||[]){
  const canonical=aliases.get(rawItem.ref);
  const a=canonical?{...rawItem,ref:canonical,evidence_refs:rawItem.evidence_refs.map(ref=>ref===rawItem.ref?canonical:ref)}:rawItem;
  if(!known.has(a.ref))unknown.push(a.ref);
  const previous=assessments.get(a.ref);
  if(!previous)assessments.set(a.ref,a);
  else if(!verifiesObservations(policy)||known.get(a.ref)?.kind==='arm_motion'||previous.verdict!==a.verdict)duplicates.push(a.ref);
  else assessments.set(a.ref,{...previous,evidence_refs:[...new Set([...previous.evidence_refs,...a.evidence_refs])],
   repeat_judgments:[...(previous.repeat_judgments||[]),{basis:a.basis,evidence_refs:a.evidence_refs}]});
 }
 if(unknown.length||duplicates.length)fail('REVIEW_COVERAGE','审核引用的需求不存在或重复',{
  path:'intent_checks',unknown,duplicates,required_refs:[...known.keys()]
 });
 if(raw.verdict!=='pass')return {coverage:[],pending:[],judgments:[]};
 for(const [ref,old] of retained){
  if(assessments.has(ref)&&V.hash(assessments.get(ref))!==V.hash(old))fail('REVIEW_COVERAGE','补审应只提交待核对项',{
   path:'intent_checks',reason:'settled_judgment_repeated_or_changed',requirement_ref:ref
  });
  assessments.set(ref,old);
 }
 const coverage=[],diagnostics=[],directionFailures=[],referenced_observations=[],judgments=[];
 for(const target of targets){
  let a=assessments.get(target.ref);
  const problem=(path,reason,allowed_refs)=>diagnostics.push({path,requirement_ref:target.ref,reason,allowed_refs});
  if(target.return_evidence){
   coverage.push({ref:target.ref,kind:'measurement',authority:'program_verified',
    measurement_ref:target.measurement_ref,return_evidence:target.return_evidence});
   continue;
  }
  if(a&&a.verdict!=='supported'){
   problem('intent_checks','non_supporting_item_under_pass',target.evidence_refs||[target.measurement_ref]);
   continue;
  }
  if(delta&&target.authority==='program_verified'){
   if(!target.measurement_ref)fail('REVIEW_EVIDENCE','实际曲线检查缺少当前要求的有效证据',{requirement_id:target.ref});
   if(!target.eye_direction||!a?.directions?.length){
    coverage.push({ref:target.ref,kind:'measurement',measurement_ref:target.measurement_ref,authority:'program_verified'});
    continue;
   }
  }
  if(['measurement','movement_meaning'].includes(target.kind)&&
      (!target.measurement_ref||!delta&&![...(raw.evidence_refs||[]),...(a?.evidence_refs||[])].includes(target.measurement_ref))){
   problem('evidence_refs','requires_own_satisfied_measurement',[target.measurement_ref].filter(Boolean));
   continue;
  }
  let boundFields={};
  if(a?.verdict==='supported'&&linksEvidence(policy)&&target.kind==='arm_motion')
   boundFields=Arms.bindOmittedFields(target,a,{implicitFreeDirection:usesFreeDirection(policy),bindMeasuredDirections:bindsMeasuredFacts(policy)});
  else if(a?.verdict==='supported'&&usesBasisEvidence(policy))boundFields=bindMeaningEvidence(target,a,catalog,executed,policy);
  if(Object.keys(boundFields).length)a={...a,...boundFields};
  const relevant=target.current_observation_refs||target.evidence_refs;
  const linked=target.bound_evidence&&(target.bound_evidence.kind==='revised_motion_segments'?
   !a?.evidence_refs.length||a.evidence_refs.every(ref=>ref===target.ref):
   !a?.evidence_refs.length||target.kind==='revision'&&target.bound_evidence.kind!=='open_to_blink');
  if(target.kind!=='measurement'&&(!a||!linked&&!a.evidence_refs.some(ref=>relevant.includes(ref)))){
   if(usesBasisEvidence(policy))
    problem(a?'intent_checks.evidence_refs':'intent_checks',a?'requires_relevant_curve_evidence':'requires_independent_judgment',relevant);
   else problem('intent_checks','requires_judgment_and_relevant_evidence',target.evidence_refs);
   continue;
  }
  if(target.kind==='arm_motion'){
   const result=Arms.inspect(target,a,catalog,plan.original_input);
   if(result.coverageError){problem('intent_checks.directions',result.coverageError,target.evidence_refs);continue;}
   if(result.failures.length){directionFailures.push(...result.failures);referenced_observations.push(result.evidence);}
  }
  const checkedDirection=target.kind==='movement_meaning'&&a?verifyMeaningDirections(target,a,plan,executed,parent):null;
  if(checkedDirection?.coverageError){problem('intent_checks.directions',checkedDirection.coverageError,target.evidence_refs);continue;}
  if(checkedDirection?.failure)directionFailures.push(checkedDirection.failure);
  if(target.eye_direction&&a?.directions?.length){
   const axes=direction=>direction.split('_').sort().join('_');
   if(axes(a.directions.join('_'))!==axes(target.eye_direction)){
    problem('intent_checks.directions','logical_eye_direction_disagrees_with_the_measured_requirement',target.evidence_refs);continue;
   }
  }
  if(a)judgments.push(assessments.get(target.ref));
  coverage.push({ref:target.ref,kind:target.kind,measurement_ref:target.measurement_ref||null,
   ...(target.equivalent_refs?.length?{equivalent_refs:target.equivalent_refs}:{}),
   ...(delta?{authority:target.authority||'independent_model'}:{}),
   ...(target.bound_evidence?{bound_evidence:target.bound_evidence}:{}),
   ...(checkedDirection?.measurement?{direction_measurement:checkedDirection.measurement}:{}),
   ...(target.kind==='arm_motion'?{directions:a.directions}:{}),
   ...(Object.keys(boundFields).length?{program_bound_fields:boundFields}:{}),
   ...(a?{judgment:{basis:a.basis,evidence_refs:a.evidence_refs,...(a.repeat_judgments?{repeat_judgments:a.repeat_judgments}:{})}}:{})});
 }
 const missingOnly=allowMissing&&diagnostics.every(row=>row.reason==='requires_independent_judgment');
 if(diagnostics.length&&!missingOnly)fail('REVIEW_COVERAGE','审核仍缺少对应的实测依据或语义判断',{diagnostics});
 if(directionFailures.length)fail('REVIEW','实测动作方向与审核确认的用户方向不符',{
  layer:'plan',checks:directionFailures,referenced_observations,
  allowed_change:'Correct the failed axis or gaze direction on the named part. Use geometry for an affected arm. Keep arrival, delay, terminal hold and protected parts.'});
 return {coverage,pending:diagnostics.map(row=>row.requirement_ref),judgments};
}
// A pass can restate an observed physical displacement in the wrong field.
// Replay it on the sealed curves before treating it as evidence, without
// changing the model's decision, the published intent, or the plan.
function verifyReportedObservation(report,i,plan,executed,parent,catalog){
 const path='measurements.'+i,requirements=plan.semantic_contract.requirements;
 const reject=(reason,evidence={})=>fail('REVIEW_MEASUREMENT','审核把实测观察和待补测项混在一起，现有证据无法确认该条目',{
  path,reason,reported:report,...evidence,
  allowed_fix:'On pass use evidence_refs and intent_checks.basis for existing results. Use measurements only for a genuinely missing check with revise or insufficient.'
 });
 const {predicate,parts,space,axis,direction,value,unit,requirement_ids,scope,tasks}=report;
 if(!['moves','direction'].includes(predicate)||space!=='hand_fk'||parts.length!==1||!ME.PHYSICAL[direction]||
    axis!==ME.PHYSICAL[direction].axis||!requirement_ids?.length||
    Object.keys(report).some(k=>!['quote','reason','requirement_ids','predicate','parts','space','axis','direction','value','unit','scope','tasks'].includes(k)))
  reject('report_is_not_a_typed_hand_displacement');
 if(value==null?unit!==undefined&&unit!=='none':unit!=='metres')reject('invalid_observation_unit');
 const matching=requirement_ids.every(id=>{
  const r=requirements.find(item=>item.id===id);
  const existing=catalog.find(entry=>entry.ref==='measurement/'+id);
  return r&&r.quote===report.quote&&['moves','direction'].includes(r.predicate)&&r.parts.length===1&&r.parts[0]===parts[0]&&
   (!r.direction||r.direction===direction)&&(!r.axis||r.axis===axis)&&
   V.hash(r.scope||null)===V.hash(scope||null)&&V.hash(r.tasks||[])===V.hash(tasks||[])&&
   existing?.trusted_measurement&&existing.value.status==='satisfied';
 });
 if(!matching)reject('no_matching_satisfied_requirement_for_subject_direction_and_window');
 if(tasks?.some(name=>!executed.facts.windows.some(w=>w.id===name||w.name===name||plan.tasks.find(t=>t.id===w.id)?.group_name===name)))
  reject('unknown_compiled_task_window');
 const probe={id:'reported_direction',quote:report.quote,predicate:'direction',parts,space,axis,direction,...(scope?{scope}:{}),...(tasks?{tasks}:{})};
 const checks=require('./r15-facts.cjs').verify({...plan,semantic_contract:{...plan.semantic_contract,requirements:[probe]}},executed,parent,executed.facts);
 const row=checks.rows[0],point=row?.actual?.parts?.[0],delta=point?.end-point?.start;
 // The wire may round an observation to four decimal places in metres.
 const tolerance_m=0.00005;
 if(row?.status!=='satisfied'||!Number.isFinite(delta)||value!=null&&Math.abs(value-delta)>tolerance_m)
  reject('reported_value_or_direction_disagrees_with_curve',{actual:row,delta_m:Number.isFinite(delta)?delta:null,tolerance_m});
 return {path,requirement_ids:[...requirement_ids],part:parts[0],axis,direction,reported_m:value??null,actual_delta_m:delta,tolerance_m,measurement:row};
}
function canonicalReviewRefs(raw,catalog,policy){
 const measured=catalog.filter(e=>e.kind==='predicate_result'&&e.trusted_measurement&&e.value.status==='satisfied');
 const aliases=new Map(measured.map(e=>[e.value.data_path,e.ref]).filter(([path])=>path));
 if(usesFocusedStyle(policy)){
  const registered=new Map();
  for(const {ref,value} of catalog){
   const path=value?.data_path;
   if(!path||!path.startsWith('actual_result_facts.'))continue;
   registered.set(path,registered.has(path)?null:ref);
  }
  for(const [path,ref] of registered)if(ref)aliases.set(path,ref);
 }
 const judgments=new Map(bindsMeasuredFacts(policy)?measured.map(e=>[e.ref,e.value.requirement_id]):[]);
 const refs=values=>[...new Set((values||[]).map(ref=>aliases.get(ref)||ref))];
 return {...raw,evidence_refs:refs(raw.evidence_refs),
  issues:raw.issues.map(i=>({...i,evidence_refs:refs(i.evidence_refs)})),
  ...(raw.intent_checks?{intent_checks:raw.intent_checks.map(i=>({...i,ref:judgments.get(i.ref)||i.ref,evidence_refs:refs(i.evidence_refs)}))}:{})};
}
function validate(raw,{plan,hard,executed,parent=null,semanticContext=plan?.semantic_context||[],currentInput=plan?.original_input||'',evidenceCatalog=null,policy=POLICY,acceptedJudgments=[],allowMissingJudgments=false}={}){
 const original=raw;
 if(policy===COMPACT_RESPONSE_POLICY&&['pass','revise','insufficient'].includes(raw?.verdict))
  raw={issues:[],measurements:[],user_message:raw.verdict==='pass'?'独立审核通过。':'独立审核发现待核对的问题。',...raw};
 if(usesRevisionView(policy)&&['revise','insufficient'].includes(raw?.verdict)&&Array.isArray(raw.intent_checks))
  raw={...raw,intent_checks:raw.intent_checks.map(check=>check?.verdict==='conflict'?{...check,verdict:'unsupported'}:check)};
 const active=hasMeasuredCoverage(policy),current=verifiesObservations(policy);
 if(!active&&policy!==POLICY)fail('REVIEW_EVIDENCE','无法确认独立审核协议版本',{policy});
 if(active){
  if(!plan?.active_interpretation||hard?.pass!==true||hard?.mechanical?.pass!==true)
   fail('REVIEW','实际曲线与机械检查必须通过',{hard_checks:hard});
  assertDesignRequirements(plan);
 }
 const groundedCatalog=usesGroundedReview(policy)?
  evidenceCatalog||require('./r15-review-input.cjs').deliveryOf(executed,{plan,parent,reviewPolicy:policy}).evidence_catalog:null;
 const claims=(groundedCatalog??[]).filter(row=>row.kind==='source_bound_motion_fact'&&row.trusted_measurement).map(row=>row.value);
 const failed=claims.filter(claim=>claim.status==='violated');
 if(failed.length)fail('REVIEW','实际曲线和用户明确要求不符',{layer:'execution',checks:failed,
  allowed_change:'Correct only the measured incompatible movement, keeping the requested direction, hold, return timing and unaffected parts.'});
 const grounding=usesGroundedReview(policy)?require('./r15-review-grounding.cjs').normalize(raw,claims,currentInput):{raw,observations:[]};
 raw=grounding.raw;
 const fields=schema(plan?.event_policy,policy);
 if(current&&raw?.verdict==='pass'){
  const report=fields.properties.measurements.items.properties;
  report.unit={...report.unit,enum:[...report.unit.enum,'metres']};
  report.value={oneOf:[report.value,{type:'null'}]};
 }
 const errors=D.diagnose(raw,fields,'review');if(errors.length)fail('REVIEW_FORMAT','独立审核回复结构需要内部修正',{diagnostics:errors});
 const parentTurns=parent?.r12Plan?[...(parent.r12Plan.semantic_context||[]).map(t=>({...t,verified_parent:true})),{id:'parent_input:'+parent.record.plan_version.version_id,text:parent.r12Plan.original_input,verified_parent:true}]:[],reviewTurns=[...semanticContext,...parentTurns];
 const catalog=groundedCatalog||evidenceCatalog||require('./r15-review-input.cjs').deliveryOf(executed,{plan,parent,reviewPolicy:policy}).evidence_catalog,knownRefs=new Set(catalog.map(x=>x.ref)),ids=new Set((plan?.semantic_contract?.requirements||[]).map(x=>x.id));
 if(linksEvidence(policy))raw=canonicalReviewRefs(raw,catalog,policy);
 const verifyRefs=(values,path)=>{for(const ref of values)if(!knownRefs.has(ref))fail('REVIEW_FORMAT','审核引用了不存在的实际证据',{path,actual:ref,allowed_evidence_refs:[...knownRefs]});};
 verifyRefs(raw.evidence_refs||[],'evidence_refs');
 for(const [i,issue]of raw.issues.entries()){
  sourceFor(issue.quote,currentInput,reviewTurns);verifyRefs(issue.evidence_refs,'issues.'+i+'.evidence_refs');
  if(issue.requirement_ids?.some(id=>!ids.has(id)))fail('REVIEW_COVERAGE','审核问题关联了不存在的规范需求',{path:'issues.'+i+'.requirement_ids',actual:issue.requirement_ids,allowed_requirement_ids:[...ids]});
 }
 if(active)for(const a of raw.intent_checks||[])verifyRefs(a.evidence_refs,'intent_checks.'+a.ref);
 if(plan?.active_interpretation&&!active){
  const active=plan.semantic_contract.requirements;
  const changes=require('./r15-interpretation.cjs').changesForReview(plan.active_interpretation);
  const needed=new Map([...active.map(r=>[r.id,r]),...changes.map(change=>[change.ref,change])]);
  const assessments=raw.intent_checks||[];
  if(new Set(assessments.map(a=>a.ref)).size!==assessments.length||assessments.some(a=>!needed.has(a.ref)))fail('REVIEW_COVERAGE','审核必须关联真实且不重复的活动需求或修订',{required_refs:[...needed.keys()]});
  for(const a of assessments)verifyRefs(a.evidence_refs,'intent_checks.'+a.ref);
  if(raw.verdict==='pass'){
   const missing=[...needed].filter(([id,r])=>{
    const a=assessments.find(x=>x.ref===id);
    if(a?.verdict!=='supported')return true;
    if(r.predicate==='design_intent')return !a.evidence_refs.some(ref=>catalog.some(e=>e.ref===ref&&e.trusted_measurement&&e.kind!=='hard_checks'));
    const matching=r.requirement_id?[id]:['measurement/'+r.id];
    return !a.evidence_refs.some(ref=>matching.includes(ref));
   }).map(([id])=>id);
   if(missing.length)fail('REVIEW_COVERAGE','审核未逐项确认需求与解释修订的证据',{missing,allowed_fix:'For each active requirement, independently justify its meaning from actual user turns and cite its own measurement. Assess each interpretation change and explain why actual user facts are preserved.'});
  }
 }
 const verified_observations=[...grounding.observations];
 const measurements=raw.measurements.flatMap((request,i)=>{
  const turn=sourceFor(request.quote,currentInput,reviewTurns),r=Object.fromEntries(Object.entries(request).filter(([k])=>!['reason','requirement_ids'].includes(k)));
  if(request.requirement_ids?.some(id=>!ids.has(id)))fail('REVIEW_COVERAGE','补测关联了不存在的规范需求',{path:'measurements.'+i+'.requirement_ids',actual:request.requirement_ids,allowed_requirement_ids:[...ids]});
  if(current&&raw.verdict==='pass'){
   verified_observations.push(verifyReportedObservation(request,i,plan,executed,parent,catalog));
   return [];
  }
  Object.assign(r,{id:'review_measure_'+V.hash(r).slice(0,12),origin:turn.verified_parent?'inherited':'user_explicit',source_turn_id:turn.id,...(turn.verified_parent?{parent_version_id:parent.record.plan_version.version_id}:{})});
  const binding=ME.resolve(r,{legacy:!plan?.measurement_policy,eventPolicy:plan?.event_policy,...ME.headDirectionOptions(plan)});if(plan?.event_policy)binding.issues.push(...require('./r15-events.cjs').diagnostics(r,{returnStartPolicy:plan.return_start_policy}));if(!binding.supported||binding.issues.length)fail('REVIEW_MEASUREMENT','审核提出的补测组合不受支持，不能以空证据通过',{path:'measurements.'+i,diagnostics:[ME.diagnostic(r,binding)],reason:request.reason});
  return{requirement:binding.requirement||r,reason:request.reason,requirement_ids:request.requirement_ids||[],binding:{space:binding.space,unit:binding.unit,channels:binding.channels,measurement_version:plan?.measurement_policy||'r15-measurement-1'},normalization:binding.normalization};
 });
 if(hard?.pass===false)fail('REVIEW','独立审核不能豁免实际曲线或机械硬检查',{hard_checks:hard,review:raw});
 if(raw.verdict==='pass'&&(raw.issues.length||measurements.length))fail('REVIEW_FORMAT','仍有语义问题或待补测项时不能宣告动作通过',{verdict:raw.verdict,issue_count:raw.issues.length,measurement_count:measurements.length,allowed_fix:'Use revise/insufficient until the issue is resolved and requested measurements have been executed. A positive sentence cannot waive a pending measurement.'});
 const partial=usesReviewSubset(policy)&&allowMissingJudgments;
 const judgments=active?verifiedCoverage(raw,plan,catalog,policy,executed,parent,{
  accepted:usesReviewSubset(policy)?acceptedJudgments:[],allowMissing:partial}):null;
 if(verifiesGaze(policy)&&raw.verdict!=='pass'&&!measurements.length){
  for(const row of (hard.rows||[]).filter(x=>x.predicate==='eye_direction'&&x.status==='satisfied')){
   const target=reviewTargets(plan,catalog,policy,{executed,parent,includeVerified:true}).find(x=>x.ref===row.requirement_id);
   const judgment=(raw.intent_checks||[]).find(a=>a.ref===row.requirement_id&&a.verdict==='unsupported');
   if(!target||!judgment||!raw.issues.some(issue=>issue.kind==='unsupported'&&
       issue.evidence_refs.some(ref=>target.evidence_refs.includes(ref)||ref===target.measurement_ref)))continue;
   fail('REVIEW_MEASUREMENT','眼部异议需要与已测到位区间区分',{requirement_id:row.requirement_id,
    observed:row.actual,eye_sides:target.evidence_refs,
    allowed_fix:'Check the observed arrival and hold windows. If the user asks for a different direction, longer hold, or a specific time window, request that precise measurement or cite evidence for the separate issue. The end-of-group pose alone is not evidence that gaze never moved.'});
  }
 }
 if(!usesDelta(policy)&&raw.verdict==='pass'&&![...raw.evidence_refs,...(active?(raw.intent_checks||[]).flatMap(a=>a.evidence_refs):[])].some(ref=>catalog.find(x=>x.ref===ref)?.trusted_measurement))fail('REVIEW_FORMAT','动作通过必须引用实际测量证据，不能只引用用户文字或设计摘要',{allowed_evidence_refs:catalog.filter(x=>x.trusted_measurement).map(x=>x.ref)});
 if(raw.verdict!=='pass'&&!raw.issues.length&&!measurements.length)fail('REVIEW_FORMAT','未通过审核必须说明具体语义问题或所需补测',{allowed_fix:'Name the actual omission/conflict or a supported measurement request. Do not request another full contract.'});
 return{policy,version:versionForPolicy(policy)??(current?OBSERVATION_VERSION:active?ACTIVE_VERSION:VERSION),verdict:raw.verdict,issues:structuredClone(raw.issues),measurements,evidence_refs:[...(raw.evidence_refs||[])],
  user_message:raw.user_message,...(grounding.observations.length?{grounded_observations:grounding.observations}:{}),...(active?{coverage:judgments.coverage}:{}),...(partial?{pending_judgments:judgments.pending,accepted_judgments:judgments.judgments}:{}),...(current?{verified_observations}:{}),raw_review:structuredClone(original)};
}
function guide(payload={}){const tail=payload.event_policy?'\n使用intent_checks逐项核对所有既有需求和interpretation_changes.ref。条目形如{ref:活动需求id或修改ref,verdict:"supported/unsupported/insufficient",basis:"原话和结果依据",evidence_refs:["measurement/该需求id"]}。普通客观需求须引用自身测量；定性需求引用体现它的实际观察。变更须查真实当前原话，引用该变更ref，具体说明是否真撤销、替换，或仅移除模型臆加。无关硬检查引用不能代替。发现遗漏或不成立语义时返回问题并明确应先重新解释还是调整动作；缺实际数值则按统一事件请求补测。':'';const requested=new Set(['moves','direction','cycles','blink_count','final_state',...(payload.intent_contract?.requirements||[]).map(r=>r.predicate)]),definitions=Object.fromEntries([...requested].filter(p=>ME.DEFINITIONS[p]).map(p=>[p,ME.DEFINITIONS[p]]));return `你是独立的Migo语义验收角色。直接阅读用户原话、已经确认的选择、真实选中父版、规范意图及实际曲线测量，不接受设计器总结作为证据。先从原话检查遗漏、误解、无依据禁止或硬锁、否定变肯定、错误父版和越权编辑，再检查执行事实。用户未指定的普通设计参数允许合理设计；真正不唯一的指代不能自行选一侧。\n本轮仅返回简短JSON审核结果，不生成independent_requirements，不填写parent_version_id/source_turn_id/原文位置，不重写执行计划。verdict为pass/revise/insufficient；issues只报告实质遗漏/冲突/能力或质量问题，quote逐字取自实际用户轮次。issues的layer标明intent/plan/execution/quality/capability。evidence_refs只使用提供的evidence_catalog.ref。pass必须没有未解决issues或measurements，并引用可信实际测量。\n方向、次数、运动/静止区间、时间、末态和局部保护以可信测量为准，不能用“关节变大”、任务名称、summary或自己混算进入段来推翻数值。原话存在而规范意图遗漏的可测要求，放measurements请求补测；程序绑定需求ID、来源和父版本并执行。补测不替代语义遗漏的解决。已有需求的数值争议也用补测，不用文字自判覆盖实际结果。用户只要求保持末态，不能擅加完整时长或全程静止。原话的确不能由当前证据判断就insufficient并明确所需证据。主观自然度、正式眼屏和真机没有实测时标明待验，不能冒充机械事实。\n共享测量说明：${JSON.stringify(definitions)}。可补测谓词：${Object.keys(ME.DEFINITIONS).join(",")}。物理手部轴x/y/z使用hand_fk米，y向上；关节upper/lower等使用joint_scalar，逻辑眼睛使用logical_eye；身体cycles仅完整主体往返，眼睛使用blink_count。\nJSON顶层仅verdict、issues、measurements、evidence_refs、user_message。issues每项{kind:"omission/conflict/unsupported/quality",layer:"intent/plan/execution/quality/capability",quote:"真实原话",message:"具体问题",evidence_refs:["实际ref"]}，可选requirement_ids和allowed_change。measurements每项{quote:"真实原话",reason:"缺什么证据",predicate:"共享谓词",parts:["实际部位"]}，按需补axis/space/direction/value/unit/scope/tasks/other_tasks/state/region；不适用字段省略，不填null。通过示例：{"verdict":"pass","issues":[],"measurements":[],"evidence_refs":["hard/curve","fk/hand_samples"],"user_message":"已核对实际动作。"}。只返回JSON。${tail}`;}
function activeGuide(payload){
 if(usesDelta(payload.semantic_review_policy))return Delta.guide(payload,schema(payload.event_policy,payload.semantic_review_policy),linksEvidence(payload.semantic_review_policy),{implicitFreeDirection:usesFreeDirection(payload.semantic_review_policy),bindMeasuredDirections:bindsMeasuredFacts(payload.semantic_review_policy)})+
  (usesDraftObservations(payload.semantic_review_policy)?'\n首次新建同一轮草稿修正以前一稿作为对照。若 review_targets 给出 current_observation_refs，请从这些实际曲线、时序事件或当前需求实测中引用依据，独立判断最终动作是否保留原话；仅引用退役草稿不算证明。':'')+
  (usesBasisEvidence(payload.semantic_review_policy)?'\n'+BASIS_GUIDANCE:'')+
  (payload.candidate_review_scope==='current_measured_product'?'\n只验收当前候选已有的实际曲线。历史故障属于以前的尝试。依据产品支持的头、双臂、逻辑视线、眼睑和笑眼判断情绪，眉毛、瞳孔、躯干和步态不构成创作任务的必要验收条件。需要拒绝时写明原话与现有曲线的具体差异。':'')+
  (usesExpressionEvidence(payload.semantic_review_policy)?
   '\n普通模式以原话要求的完整实现为准。按身体、视线、眼睑、笑眼各自的曲线证据看先后、保持、末态和表情是否匹配。只对 review_targets 列出的待判断项写 intent_checks。列表为空时，仍独立检查原话有没有遗漏；没有实质问题就返回 pass 和空 issues、measurements，省略 intent_checks。除非目标要求方向判断，否则省略 directions；yaw、pitch、roll 是轴名，不能写进 directions。': '')+
  (usesRevisionView(payload.semantic_review_policy)?
   '\n修改项用 candidate_current_measurement 检查当前要求。selected_parent_prior_measurement 是改前对照，已经被本轮合法替换的旧值本来就应不同。只有本轮要求保留的内容才需要对比后保持。证据编号只取 evidence_catalog 的 ref，bound_evidence 是对象名。intent_checks 的 verdict 仅用 supported、unsupported、insufficient，issues.kind 才使用 conflict。':'');
 const current=verifiesObservations(payload.semantic_review_policy);
 const fields=schema(payload.event_policy,payload.semantic_review_policy),keys=Object.keys(fields.properties);
 const directionRules='手部方向使用实际 FK 位移，y 向上；关节数值增减不代表手部方向。往返次数以主体完整往返为准。事件时间以实际事件和曲线区间为准。眼部使用逻辑坐标。';
 const example={
  verdict:'revise',
  issues:[{kind:'conflict',layer:'intent',quote:'【实际用户原话】',message:'【实际要求与动作的具体差异】',evidence_refs:[]}],
  measurements:[],evidence_refs:[],user_message:'我会调整这段动作。'
 };
 const repair=payload.review_feedback?'\n本轮需要修正 review_feedback 中列出的字段、需求及允许证据。返回完整答复，按原话重新判断。':'';
 return [
  '你是独立的Migo语义验收角色。先根据原始用户轮次、已确认对象和所选父版还原真实要求，再对照实际曲线、事件和差异。提出需求不等于实现需求。',
  '检查左右、方向、时序、数量、遗漏、无依据硬锁、父版和修改范围。普通设计参数可以由设计器选择。若只有部位在动的证据，核对它是否实现原话中的运动含义。',
  ...(require('./r15-event-timing.cjs').usesCompactProtocol(payload.event_timing_policy)?[
   '对手臂使用 fk/task/... 的实际分轴位移。纵向抬起不等于向外伸；仅有 moves 不证明原话指定的方向。原话有方向而意图遗漏时返回 revise，逐字引用原话简短片段并用 direction 补测对应任务；必要时指出实际向外与向上位移的差异。不要凭任务名、总移动量或微小的同向分量直接认定完整动作符合原话，不要自造用户未指定的位移数值。',
  ]:[]),
  directionRules,
  ...(compactEvidence(payload.semantic_review_policy)?[
   'fk/task 的 lateral_direction 与 net_displacement_m.outward 是程序已按实际侧别计算的结果。outward 正表示离开身体中线，负表示靠近中线。不要再用原始 x 正负重判方向。对斜向动作，可单独判断实际幅度或表现是否符合原话。若方向补测显示 satisfied，不能继续声称符号反了；剩余问题用明确的语义或质量证据描述。引用目录中带 data_path 的条目时，同一份数据位于该路径。',
  ]:[]),
  ...(payload.semantic_review_policy===CURRENT_POLICY?[
   '眼部 eyes/left、eyes/right 取自实际逻辑曲线。用 gaze_events 的到位坐标和 gaze_holds 的实际固定区间核对视线。final_pose_at_group_end 只表示整组结束的单点，回到中心不否定之前的到位或保持。身体 samples 没有眼部数据。左上、右上等可用 left_up、right_up 表达；手臂方向仍使用物理枚举。只有用户明确要求持续到指定时刻才核对该时域。',
  ]:[]),
  ...(verifiesArmMotion(payload.semantic_review_policy)?[
   '新建动作中，每条 arm_motion 是一个独立的实际手臂任务。pass 时必须给每条各一项 intent_checks，用对应 fk/task 证据，填写 directions 为原话对该手所要求的方向数组，例如 ["outward"]。用户没有指定方向的动作才能填 []。设计草稿遗漏时仍从原话核对。右臂、左臂各自引用本次曲线，选中右臂证据不能代替左臂。若确实主要向上、仅有很小向外分量，应明确要求设计器修正。',
  ]:[]),
  '只输出一个JSON对象。允许字段：'+keys.join('、')+'。必填：'+fields.required.join('、')+'。verdict使用pass、revise或insufficient。问题和补测为空时用空数组。',
  'pass时逐条使用review_targets。measurement的measurement_ref直接列在evidence_refs。movement_meaning还要在intent_checks给出该项判断和相关观察。meaning和revision各需要一条intent_checks，说明语义判断并引用该目标允许的证据。没有这三类目标时，intent_checks可省略。',
  'intent_checks每项包含ref、verdict、basis、evidence_refs。ref使用review_targets.ref，verdict使用supported、unsupported或insufficient，basis写具体依据。evidence_refs使用实际evidence_catalog.ref。',
  '发现问题用revise或insufficient，并至少说明一项问题或补测。issues写kind、layer、quote、message、evidence_refs，可附requirement_ids。quote逐字引用真实用户轮次。kind值为omission/conflict/unsupported/quality，layer值为intent/plan/execution/quality/capability。补测填写quote、reason、predicate、parts及适用的scope、方向或数值。待解决问题、待补测项、通用硬检查引用不能代替逐项证据。',
  ...(current?[
   '严格区分已提供的实测与尚缺的补测。已提供的实测只写对应的 evidence_catalog.ref，并可在 intent_checks.basis 用自然语言说明实际值和单位。已给出左手上升的实际 FK 数值、头部角度、眨眼次数或事件秒数时，直接引用它。严禁把这些实测值抄进 measurements 申请再次测量。pass 时 issues 和 measurements 都必须是 []。只有 revise 或 insufficient 才能申请缺失的测量。方向、是否动之类的定性补测省略 value 和 unit；绝不填 null。',
   '通过答复结构（编号须换成当前证据）：'+JSON.stringify({verdict:'pass',issues:[],measurements:[],evidence_refs:['measurement/当前客观需求ID'],user_message:'已核对动作。'})
  ]:[]),
  '字段定义及取值：'+JSON.stringify(fields),
  '修订答复结构示例，方括号内文字须替换为本次证据：'+JSON.stringify(example)+repair
 ].join('\n');
}
module.exports={POLICY,VERSION,ACTIVE_POLICY,ACTIVE_VERSION,COMPACT_POLICY,COMPACT_VERSION,ARM_POLICY,ARM_VERSION,CURRENT_POLICY,CURRENT_VERSION,DELTA_POLICY,DELTA_VERSION,LINKED_POLICY,LINKED_VERSION,REVOCATION_POLICY,REVOCATION_VERSION,BASIS_POLICY,BASIS_VERSION,DRAFT_REVISION_POLICY,DRAFT_REVISION_VERSION,REVISION_SEGMENTS_POLICY,REVISION_SOURCE_SPAN_POLICY,REVISION_TIMING_POLICY,REVIEW_SUBSET_POLICY,GROUNDED_REVIEW_POLICY,usesReviewSubset,usesGroundedReview,subsetPayload,groupRevisions,usesRevisionSegments,BASIS_GUIDANCE,usesBasisEvidence,usesDelta,verifiesGaze,policyForVersion,versionForPolicy,hasMeasuredCoverage,verifiesObservations,compactEvidence,schema,measurementSchema,guide,activeGuide,reviewTargets,assertDesignRequirements,validate};
Object.assign(module.exports,{ORDINARY_POLICY,ORDINARY_VERSION,DRAFT_CORRECTION_POLICY,DRAFT_CORRECTION_VERSION,DRAFT_OBSERVATIONS_POLICY,DRAFT_OBSERVATIONS_VERSION,usesRevisionView,usesExpressionEvidence,usesBoundOrdinaryFacts,usesPreviewStyle,usesFocusedStyle});

Object.assign(module.exports,{RETURN_PROOF_POLICY,RETURN_PROOF_VERSION});
module.exports.COMPACT_RESPONSE_POLICY=COMPACT_RESPONSE_POLICY;
