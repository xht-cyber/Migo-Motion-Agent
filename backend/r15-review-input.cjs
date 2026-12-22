'use strict';
const V=require('./plan-version.cjs');
// Preserve measured semantics while keeping solver-internal matrices and all
// duplicated geometry-region samples out of model context. Full evidence is
// sealed with the artifact and linked by hash; hard checks cannot be waived.
function compactFacts(f){return {...f,samples:f.samples.map(s=>({time_s:s.time_s,hands_m:s.hands_m})),eyes:Object.fromEntries(Object.entries(f.eyes).map(([side,x])=>[side,{...x,open_range:{min:x.open_range.min,max:x.open_range.max}}])),full_observation_sha256:V.hash(f)};}
function of(result){const f=result.facts,a=result.audit;return{facts:compactFacts(f),checks:{pass:a.pass,method:a.method,rows:a.rows,duration_s:a.duration_s,mechanical:{pass:a.mechanical.pass,errors:a.mechanical.errors,policy:a.mechanical.reviewPolicy,full_checks_sha256:V.hash(a.mechanical)},semantic_facts_sha256:a.semantic_facts_sha256,hardware_validated:false,full_audit_sha256:V.hash(a)}};}

function armDisplacements(f,compact){
 const times=new Map((f.samples||[]).map(sample=>[sample.time_s,sample.hands_m]));
 const out=[];
 for(const w of f.windows||[]){
  if(!['left_arm','right_arm'].includes(w.part)||w.start>=w.end)continue;
  const hand=w.part.replace('_arm','_hand');
  const point=t=>times.get(Number(t.toFixed(10)))?.[hand];
  // For a sustained/oscillating task this is net displacement, not excursion.
  const start=point(w.start),end=point(w.end);
  if(!start||!end)continue;
  const delta=start.map((x,i)=>Number((end[i]-x).toFixed(12)));
  const outward=w.part==='right_arm'?-delta[0]:delta[0];
  out.push({task_id:w.id,task_name:w.name,part:w.part,window_s:[w.start,w.end],
   net_displacement_m:{lateral:delta[0],vertical:delta[1],forward:delta[2],outward},
   ...(compact?{lateral_direction:Math.abs(outward)<=f.thresholds.position_epsilon?'no_measurable_change':outward>0?'outward':'inward'}:{}),
   method:'actual_hand_fk_endpoints_on_subject_motion_window'});
 }
 return out;
}

function nativePitchView(input,motion,pitch){
 const {M}=require('./runtime-v04/core.cjs'),F=require('./r15-facts.cjs'),T=motion.Meta.Duration;
 const at=time=>M.evaluate(pitch,time,-1);
 const range=M.analyzeModel(pitch);
 const coordinate_frame='dasheng-293-native-pitch';
 const toNative=channel=>channel.id!=='ParamAngleY'?channel:{...channel,coordinate_frame,min:range.min,max:range.max,
  initial:at(0)[0],final:at(T)[0],monotone_legs:F.runs(pitch,0,T).filter(leg=>leg.sign!==0)};
 for(const part of ['head','head_pitch']){
  const view=input.facts.parts[part];
  if(view)input.facts.parts[part]={...view,channels_observed:view.channels_observed.map(toNative)};
 }
 input.checks.rows=input.checks.rows.map(row=>{
  const time=row.actual?.endpoint_s,channels=row.actual?.channels;
  if(!Number.isFinite(time)||!channels?.some(channel=>channel.id==='ParamAngleY'))return row;
  return {...row,actual:{...row.actual,channels:channels.map(channel=>channel.id==='ParamAngleY'?
   {...channel,coordinate_frame,final:at(time)}:channel)}};
 });
}

function eyeEvidence(result,{expressions=false}={}){
 const F=require('./r15-facts.cjs'),{M}=require('./runtime-v04/core.cjs');
 const eye=result.eye.built,facts=result.facts,models=F.models(eye.motion),end=facts.duration_s;
 const seconds=t=>Number(t.toFixed(10)),point=(axes,t)=>Object.fromEntries(Object.entries(axes).map(([k,m])=>[k,M.evaluate(m,t,-1)[0]]));
 return Object.fromEntries(['left','right'].map(side=>{
  const ids=['logic.'+side+'.x','logic.'+side+'.y'],axes={x:models.find(m=>m.id===ids[0]),y:models.find(m=>m.id===ids[1])};
  const {blinks,open_range,smile_range}=facts.eyes[side];
  const owned=eye.schedule.filter(e=>e.eyes===side||e.eyes==='both');
  const gaze_events=owned.filter(e=>expressions?['gaze_to','gaze_hold'].includes(e.kind):e.kind!=='blink').map(e=>{
   const arrival=e.segments.find(s=>s.kind==='gaze_to')?.end_s??e.start_s;
   const reset=e.segments.find(s=>s.kind==='return_default');
   return {event_id:e.action_id,start_s:seconds(e.start_s),arrival_s:seconds(arrival),observed_at_arrival:point(axes,arrival),
    ...(reset?{return_to_default_interval_s:[seconds(reset.start_s),seconds(reset.end_s)]}:{})};
  });
  const gaze_holds=F.intervals(models,ids,0,end).filter(w=>!w.moving).map(w=>({
   interval_s:[seconds(w.start),seconds(w.end)],observed:point(axes,(w.start+w.end)/2)
  }));
  const expression_events=expressions?owned.filter(e=>['eyelid','smile'].includes(e.kind)).map(e=>{
   const arrival=e.segments.find(s=>s.kind==='expression_to')?.end_s??e.start_s;
   const returnStart=e.segments.find(s=>s.kind==='return_default')?.start_s;
   const model=models.find(m=>m.id==='logic.'+side+'.'+(e.kind==='eyelid'?'open':'smile'));
   return {event_id:e.action_id,kind:e.kind,start_s:seconds(e.start_s),arrival_s:seconds(arrival),
    hold_end_s:seconds(returnStart??e.end_s),observed_level_at_arrival:M.evaluate(model,arrival,-1)[0],
    ...(returnStart!==undefined?{return_start_s:seconds(returnStart)}:{})};
  }):null;
  return [side,{blinks,open_range:{min:open_range.min,max:open_range.max},gaze_events,gaze_holds,
   ...(expressions?{expression_events,...(smile_range?{smile_range:{min:smile_range.min,max:smile_range.max}}:{})}:{}),
   final_pose_at_group_end:{time_s:end,...point(axes,end)},method:'actual logical x/y polynomial curves'}];
 }));
}
// The delivery reviewer receives stable references to observed facts. These
// references contain no designer prose, and an absent observation is never
// manufactured as an empty successful measurement. Keep of() unchanged so old
// sealed review inputs retain their original hash and identity.
function deliveryOf(result,{plan=null,parent=null,reviewPolicy=null}={}){
 if(!result?.facts||!result?.audit)throw Object.assign(Error('动作审核缺少实际曲线与检查结果'),{code:'R15_REVIEW_EVIDENCE'});
 const input=of(result),f=result.facts,a=result.audit,evidence_catalog=[];
 const R=require('./r15-review.cjs'),compact=R.compactEvidence(reviewPolicy),gazePolicy=R.verifiesGaze(reviewPolicy),delta=R.usesDelta(reviewPolicy);
 const sameBody=delta&&plan.eye_only&&f.parent_diff?.body_byte_identical;
 if(gazePolicy){
  input.facts.eyes=eyeEvidence(result,{expressions:R.usesExpressionEvidence(reviewPolicy)});
  if(f.action_timeline)input.facts.action_timeline={...f.action_timeline,
   events:f.action_timeline.events.map(({id,kind,part,task_id,name,time_s,depends_on})=>({
    id,kind,part,task_id,name,time_s,...(depends_on.length?{depends_on}:{})
   }))};
  // The actual source for each row already appears under its requirement ID.
  input.checks.rows=a.rows.map(({quote,...row})=>row);
  input.facts.parts=Object.fromEntries(Object.entries(f.parts).map(([part,value])=>[part,{
   ...value,channels_observed:value.channels_observed.map(({count_evidence,...channel})=>{if(sameBody)delete channel.monotone_legs;return channel;})
  }]));
 }
 const add=(ref,kind,value,trusted_measurement=true)=>evidence_catalog.push({ref,kind,trusted_measurement,value});
 const reference=(value,data_path)=>compact?{data_path}:value;
 add('hard/curve','hard_checks',{pass:a.pass,mechanical:input.checks.mechanical});
 for(const [i,row]of(a.rows||[]).entries())add('measurement/'+(row.requirement_id||i),'predicate_result',compact?{requirement_id:row.requirement_id,status:row.status,data_path:`deterministic_checks.rows[${i}]`}:row,row.status!=='requires_independent_review'&&row.actual!==undefined&&row.actual!==null);
 const nativeProfile=result.body.built.report.hardware_profile;
 const nativePitch=plan&&require('./r15-draft-interface.cjs').usesOriginalPose(plan.draft_interface_policy)&&
  nativeProfile?.id==='dasheng-293'?nativeProfile.measurements.find(row=>row.id==='ParamAngleY'):null;
 let nativeObservation=null;
 if(nativePitch){
  const {M,config}=require('./runtime-v04/core.cjs'),motion=JSON.parse(result.body.built.json);
  const pitch=M.prepareMotion(motion,config,{mode:'raw'}).models.find(row=>row.id===nativePitch.id);
  nativeObservation={...nativePitch,positive:'up',unit:'degrees',start:M.evaluate(pitch,0,-1)[0],end:M.evaluate(pitch,motion.Meta.Duration,-1)[0]};
  if(require('./r15-draft-interface.cjs').usesStageClock(plan.draft_interface_policy))nativePitchView(input,motion,pitch);
 }
 for(const [part,value]of Object.entries(f.parts||{})){
  const observed=reference(value,'actual_result_facts.parts.'+part);
  if(part==='head'&&nativeObservation)add('body/'+part,'body_curve',{...observed,native_pitch:nativeObservation});
  else add('body/'+part,'body_curve',observed);
 }
 for(const [side,value]of Object.entries(f.eyes||{}))add('eyes/'+side,'logical_eye_curve',reference(value,'actual_result_facts.eyes.'+side));
 for(const [i,w]of(f.windows||[]).entries())add('time/window/'+w.id,'compiled_events',reference(w,`actual_result_facts.windows[${i}]`));
 if(f.samples?.length){
  if(gazePolicy){
   input.facts.hand_samples=sameBody?input.facts.samples.filter((s,i,all)=>i===0||i===all.length-1):input.facts.samples;
   add('fk/hand_samples','trusted_hand_fk',{data_path:'actual_result_facts.hand_samples'});
  }else add('fk/hand_samples','trusted_hand_fk',{coordinate_frame:f.coordinate_frame,samples:f.samples.map(s=>({time_s:s.time_s,hands_m:s.hands_m}))});
 }
 if(compact)delete input.facts.samples;
 if(require('./r15-event-timing.cjs').usesCompactProtocol(plan?.event_timing_policy))
  for(const value of armDisplacements(f,compact))add('fk/task/'+value.task_id,'trusted_hand_fk',value);
 if(f.cycle_observations?.length)for(const [i,value]of f.cycle_observations.entries())add('cycles/'+value.part,'complete_roundtrip_observation',reference(value,`actual_result_facts.cycle_observations[${i}]`));
 if(sameBody&&f.cycle_observations)input.facts.cycle_observations=f.cycle_observations.map(({part,status,observed_cycles,method})=>({part,status,observed_cycles,method}));
 if(f.parent_diff)add('difference/parent','actual_parent_child_difference',reference(f.parent_diff,'actual_result_facts.parent_diff'));
 if(parent)add('parent/identity','program_bound_parent',{run_id:parent.record?.run_id,version_id:parent.record?.plan_version?.version_id,body_sha256:parent.record?.output_sha256,duration_s:parent.motion?.Meta?.Duration},false);
 if(plan?.active_interpretation){
  for(const [i,event]of(f.action_timeline?.events||[]).entries())add('event/'+event.id,'canonical_action_event',reference(event,`actual_result_facts.action_timeline.events[${i}]`));
  for(const change of require('./r15-interpretation.cjs').changesForReview(plan.active_interpretation,plan.event_timing_policy))add(change.ref,'interpretation_change',change,false);
 }
 if(R.usesRevisionSegments(reviewPolicy)){
  const changes=require('./r15-review-delta.cjs').changes(plan,parent);
  for(const evidence of require('./r15-revision-segments.cjs').entries(plan,result,changes))evidence_catalog.push(evidence);
 }
 if(R.usesGroundedReview(reviewPolicy)){
  const claims=require('./r15-review-grounding.cjs').evidence(plan,result);
  if(claims.length){
   input.facts.source_bound_motion=claims;
   for(const claim of claims)add(claim.ref,'source_bound_motion_fact',claim);
  }
 }
 if(plan)add('intent/requirements','canonical_intent',reference(plan.semantic_contract?.requirements||[],'intent_contract.requirements'),false);
 return{...input,evidence_catalog};
}
function calibratedNodEvidence(payload){
 const nod=payload.reference_nod_observation,facts=payload.actual_result_facts;
 if(nod?.physical_order!=='raise_then_lower'||!nod.observed?.length||!Number.isFinite(facts?.duration_s))return null;
 const span=facts.duration_s,eps=1e-7;
 const covers=interval=>interval&&Math.abs(interval[0])<=eps&&Math.abs(interval[1]-span)<=eps;
 const fixedArms=['left_arm','right_arm'].every(part=>{
  const intervals=facts.parts?.[part]?.intervals;
  return intervals?.length&&covers([intervals[0].start,intervals.at(-1).end])&&intervals.every(row=>row.moving===false);
 });
 const centeredEyes=['left','right'].every(side=>facts.eyes?.[side]?.gaze_holds?.some(hold=>
  covers(hold.interval_s)&&hold.observed?.x===0&&hold.observed?.y===0));
 return {nod:{observed:nod.observed,physical_order:nod.physical_order,refs:['cycles/head','body/head','body/head_pitch']},
  ...(fixedArms?{stationary_arms:{span_s:[0,span],refs:['body/arms','body/left_arm','body/right_arm']}}:{}),
  ...(centeredEyes?{centered_logical_gaze:{span_s:[0,span],refs:['eyes/left','eyes/right']}}:{})};
}
module.exports={of,compactFacts,deliveryOf,armDisplacements,calibratedNodEvidence};
