'use strict';
const Conversation=require('./r15-conversation.cjs'),Interpretation=require('./r15-interpretation.cjs'),Events=require('./r15-events.cjs'),Review=require('./r15-review.cjs');
const ToolIdentity=require('./r15-tool-identity.cjs'),Wire=require('./r15-wire-context.cjs');
const Publication=require('./r15-publication.cjs'),Delta=require('./r15-review-delta.cjs'),Branch=require('./r15-parent-branch.cjs');
const ParentSelection=require('./r15-parent-selection.cjs');
const Capability=require('./r15-capability-dialogue.cjs');
const P=require('./r15-contract.cjs'),E=require('./r15-execute.cjs'),F=require('./r15-facts.cjs'),X=require('./execution-context.cjs'),V=require('./plan-version.cjs'),D=require('./schema-validation.cjs'),Model=require('./r15-model.cjs');
function source(reply,p){const e=reply.metadata?.product_model_evidence;if(!e)P.fail('SOURCE','缺少生产请求收据');return{schema:'r12-model-source-1',kind:e.fixture?'R15_FIXED_MODEL_FIXTURE':'R15_REAL_MODEL',real_model:!e.fixture,raw_reply:reply.raw_content,proposal:reply.decision,evidence:e,plan_sha256:p.sha256,normalization:p.normalization||[],request_context:null,wire_prompt:{policy:reply.dialogue_protocol==='migo-dialogue-3'?'r15-prompts-4':p.semantic_check_policy==='r15-curve-check-5'?'r15-prompts-3':p.semantic_check_policy==='r15-curve-check-4'?'r15-prompts-2':'r15-prompts-1',role:e.semantic_role,sha256:reply.metadata.prompt_sha256}};}
function verifyReview(reply,p,hard,executed=null,parent=null,policy=Review.POLICY){if(p.semantic_check_policy==='r15-curve-check-5'){const r=Review.validate(reply,{plan:p,hard,executed,parent,policy});if(r.verdict!=='pass')P.fail('REVIEW','独立审核发现尚未解决的语义问题',{review:r,measurements:r.measurements,layer:r.issues[0]?.layer||'intent',allowed_change:'Repair the identified intent or permitted design; keep all user requirements'});return reply;}const modern=p.semantic_check_policy==='r15-curve-check-4',errors=D.diagnose(reply,Model.reviewSchema(modern));if(errors.length)P.fail('REVIEW_FORMAT','独立复核格式需修正',{diagnostics:errors});const ids=p.semantic_contract.requirements.map(r=>r.id);for(const id of ids)if(!reply.checks.some(x=>x.requirement_id===id))P.fail('REVIEW_COVERAGE','独立复核遗漏关键需求',{requirement_id:id});if(new Set(reply.checks.map(x=>x.requirement_id)).size!==reply.checks.length||reply.checks.some(x=>!ids.includes(x.requirement_id)))P.fail('REVIEW_COVERAGE','独立复核需求ID不真实或重复');for(const r of reply.coverage){P.source(p.original_input,r.quote,p.semantic_context,r.source_turn_id);if(r.requirement_ids.some(id=>!ids.includes(id)))P.fail('REVIEW_COVERAGE','原话覆盖引用未知需求');}for(const x of reply.issues)P.source(p.original_input,x.quote,p.semantic_context,x.source_turn_id);if(hard&&!hard.pass)P.fail('REVIEW','复核不能豁免确定性硬检查');if(reply.status!=='satisfied'||reply.checks.some(x=>x.status!=='satisfied')||reply.coverage.some(x=>x.status!=='satisfied')||reply.issues.length)P.fail('REVIEW','独立语义复核发现违反或证据不足',{review:reply,requirement_ids:reply.checks.filter(x=>x.status!=='satisfied').map(x=>x.requirement_id),allowed_change:'Preserve all original requirements; correct contract, design or actual execution according to the identified layer'});if(modern){for(const r of reply.independent_requirements){if(r.origin==='inherited'){const original=parent?.r12Plan.semantic_contract?.requirements.find(x=>x.id===r.id),core=x=>Object.fromEntries(Object.entries(x||{}).filter(([k])=>!['origin','parent_version_id'].includes(k)));if(!original||r.parent_version_id!==parent.record.plan_version.version_id||V.hash(core(original))!==V.hash(core(r)))P.fail('REVIEW_COVERAGE','独立复核不能编造或改变父版继承要求',{requirement_id:r.id});}else P.source(p.original_input,r.quote,p.semantic_context,r.source_turn_id);}if(executed){const independentPlan={...p,semantic_contract:{...p.semantic_contract,requirements:reply.independent_requirements}},observed=F.verify(independentPlan,executed,parent,executed.facts);if(!observed.pass)P.fail('REVIEW','独立复核所提取的要求与实际曲线不一致，不能凭复核文字发布',{review:reply,checks:observed.rows.filter(r=>!['satisfied','requires_independent_review'].includes(r.status)),layer:'contract_or_plan',allowed_change:'Restore original requirements and correct the design; do not remove independent requirements just to claim success'});}}return reply;}
function view(a){if(!a.r12Plan)P.fail('CAPABILITY','所选早期版本仍可预览和下载；当前统一编辑器尚未导入这种早期配方，请选择已支持的成功版本。旧文件保留。',{run_id:a.record.run_id});return{run_id:a.record.run_id,version_id:a.record.plan_version.version_id,body_sha256:a.record.output_sha256,duration_s:a.motion.Meta.Duration,original_input:a.r12Plan.original_input,original_user_context:a.r12Plan.semantic_context||[],requirements:a.r12Plan.semantic_contract?.requirements||[],tasks:require("./r15-bilateral-geometry.cjs").performedTasks(a).map(t=>require('./r15-dasheng-293.cjs').publicTask(t,!!a.r12Plan.hardware_profile)).map(t=>Object.fromEntries(['id','name','part','tool','cycles','duration_s','hold_s','tempo','amplitude','pose','excursion','points','start','round_trip'].filter(k=>t[k]!==undefined).map(k=>[k,t[k]]))),eyes:a.r12Plan.eyes,actual_eye_timing:a.eyePlan.actions.map(e=>({id:e.id,kind:e.kind,eyes:e.eyes,at_s:e.binding.time_s+e.offset_s,close_s:e.close_s,closed_s:e.closed_s,open_s:e.open_s,gap_s:e.gap_s,move_s:e.move_s,hold_s:e.hold_s})),actual_cycle_timing:require('./r15-cycle-cadence.cjs').view(a),actual_blink_timing:require('./r15-blink-cadence.cjs').view(a),actual_final_return:a.bodyPlan?.final_return||null,actual_timeline:a.r12Body.tasks.map(t=>({id:t.id,start_s:t.start_s,arrival_s:t.arrival_s,end_s:t.end_s,hold_end_s:t.hold_end_s})),eye_timeline:a.eyePlan.actions.map(a=>({id:a.id,kind:a.kind,eyes:a.eyes,time_s:a.binding.time_s+a.offset_s,cycles:a.cycles}))};}
async function independentReview(payload,p,executed,parent,ctx,limit){if(p.semantic_check_policy==='r15-curve-check-5')return deliveryReview(payload,p,executed,parent,ctx,limit);const seen=new Set();let feedback=null;while((ctx.meter?.calls||0)<limit){X.check();const q={...payload,...(feedback?{review_feedback:feedback}:{})};ctx.groupPlannerInput=q;ctx.modelPhase=feedback?'r15_independent_review_repair':'r15_independent_review';let reply;try{reply=await require('./model.cjs').parseModel(JSON.stringify(q),null,{system:Model.systemFor(q)});if(q.dialogue_protocol==='migo-dialogue-3')reply.dialogue_protocol=q.dialogue_protocol;verifyReview(reply.decision,p,executed?.audit,executed,parent);return reply;}catch(e){if(!['R15_REVIEW_FORMAT','R15_REVIEW_COVERAGE','R15_REVIEW_MEASUREMENT','MODEL_JSON'].includes(e.code))throw e;const key=V.hash({reply:reply?.decision||e.raw_content||null,code:e.code,details:e.details}),repeated=seen.has(key);seen.add(key);feedback={code:e.code,message:e.message,diagnostics:e.details,previous_review:reply?.decision||null,allowed_change:'Correct only this independent review format/coverage. Re-read the original request and actual facts. Never change the frozen executed plan or waive checks.'};ctx.afterDesignFeedback?.({...feedback,layer:'review_format',original_request:p.original_input});if(repeated||(ctx.meter?.calls||0)>=limit){e.review_format_terminal=true;throw e;}}}P.fail('BUDGET','独立核验修复达到调用上限，未发布结果');}
async function deliveryReview(payload,p,executed,parent,ctx,limit){
 const R=Review,seen=new Set(),measurement_rounds=[];
 const subset=R.usesReviewSubset(payload.semantic_review_policy);
 const coverage_rounds=[];
 let pending=[],accepted=[];
 let feedback=null,retriedTimeout=false,recheckedCalibratedFacts=false,recheckedEyelidStart=false,recheckedSourceMotion=false;
 while((ctx.meter?.calls||0)<limit){
  X.check();
  const q={...R.subsetPayload(payload,pending),...(feedback?{review_feedback:feedback}:{}),...(measurement_rounds.length?{supplemental_measurements:measurement_rounds.map(x=>x.checks)}:{})};
  if(feedback?.measurement_results&&R.verifiesGaze(payload.semantic_review_policy)){
   const {measurement_results,...rest}=feedback;
   q.review_feedback={...rest,measurement_results_path:`supplemental_measurements[${measurement_rounds.length-1}]`};
  }
  const wire=Wire.reviewer(q);
  ctx.groupPlannerInput=wire;ctx.modelPhase=feedback?'r15_independent_review_repair':'r15_independent_review';let reply;
  try{
   reply=await require('./model.cjs').parseModel(JSON.stringify(wire),null,{system:Model.systemFor(wire)});if(q.dialogue_protocol==='migo-dialogue-3')reply.dialogue_protocol=q.dialogue_protocol;
   const r=R.validate(reply.decision,{plan:p,hard:executed.audit,executed,parent,policy:payload.semantic_review_policy,
    acceptedJudgments:accepted,allowMissingJudgments:subset});
   if(r.pending_judgments?.length){
    if(pending.length&&r.pending_judgments.length>=pending.length)
     P.fail('REVIEW_COVERAGE','本轮补审未确认待判断项',{pending:r.pending_judgments});
    pending=r.pending_judgments;
    accepted=r.accepted_judgments;
    coverage_rounds.push(source(reply,p));
    feedback=null;
    ctx.afterDesignFeedback?.({code:'R15_REVIEW_PENDING',layer:'review_evidence',plan_sha256:p.sha256,
     pending_refs:pending,accepted_refs:accepted.map(judgment=>judgment.ref),original_request:p.original_input});
    continue;
   }
   if(r.verdict!=='pass'){
    pending=[];
    accepted=[];
    coverage_rounds.length=0;
   }
   if(r.verdict!=='pass'&&!recheckedSourceMotion&&r.grounded_observations?.length&&!r.measurements.length){
    recheckedSourceMotion=true;
    feedback={code:'R15_RECHECK_SOURCE_MOTION',plan_sha256:p.sha256,
     validated_observations:r.grounded_observations.map(row=>row.reviewed_fact),
     previous_issues:r.issues,
     allowed_change:'Recheck the same actual curves against the original wording and the verified scopes. A logical gaze in its requested quadrant needs no head tilt or invented magnitude. Logical gaze stability is not fixation on an external object. A common return start does not constrain end times. Independently report any real remaining omission or mismatch; use the observed fact refs and do not resubmit them as missing measurements.'};
    ctx.afterDesignFeedback?.({...feedback,layer:'review_evidence',original_request:p.original_input});
    continue;
   }
   const referenced_observations=payload.evidence_catalog.filter(e=>e.ref.startsWith('fk/task/')&&r.issues.some(i=>i.evidence_refs.includes(e.ref)));
   if(r.measurements.length){
    const ip={...p,semantic_contract:{...p.semantic_contract,requirements:r.measurements.map(x=>x.requirement)}};
    const key=V.hash(ip.semantic_contract.requirements);
    if(seen.has(key))P.fail('REVIEW_NO_PROGRESS','同一补测已经返回实际证据，审核仍未取得进展',{
     measurements:r.measurements,checks:measurement_rounds.find(m=>V.hash(m.requirements)===key)?.checks});
    seen.add(key);
    const checks=F.verify(ip,executed,parent,executed.facts),round={source:source(reply,p),requirements:ip.semantic_contract.requirements,checks,checks_sha256:V.hash(checks)};
    measurement_rounds.push(round);await ctx.saveWorkingDraft?.({tool_result:{name:'measure_actual_curves',requirements:ip.semantic_contract.requirements,result:checks},status:'CHECKING'});
    const recheckDirection=checks.pass&&r.issues.length&&r.issues.every(i=>['conflict','unsupported'].includes(i.kind))&&R.verifiesGaze(payload.semantic_review_policy)&&
     r.measurements.every(m=>['direction','eye_direction'].includes(m.requirement.predicate));
    if(!checks.pass||r.issues.length&&!recheckDirection){
     const expected=new Map(r.measurements.map(m=>[m.requirement.id,m.requirement]));
     P.fail('REVIEW','补测或原话核对发现需要修正的动作要求',{review:r,
      checks:checks.rows.map(row=>expected.has(row.requirement_id)?{...row,expected:expected.get(row.requirement_id)}:row),
      referenced_observations,
      requirement_ids:r.measurements.flatMap(x=>x.requirement_ids),layer:r.issues[0]?.layer||'intent',allowed_change:'Preserve the original request. Correct the intent/design using these actual measurements.'});
    }
    feedback={measurement_results:checks,...(recheckDirection?{remaining_issues:r.issues,referenced_observations}:{}),
     allowed_change:recheckDirection?'Every requested direction measurement passed. Use the signed measured direction. If a separate semantic or quality issue remains, state it with evidence. Do not repeat the measurement or request a new design based on a reversed sign. If the whole request is supported, finish the review.':
      'Measurements were executed. Use these facts to finish the concise review; do not repeat the same measurement or invent additional restrictions.'};continue;
   }
   const calibrated=payload.calibrated_nod_evidence;
   const verifiedLids=executed.audit.rows.flatMap(row=>(row.actual?.eyelid_approach||[]).filter(fact=>fact.pass));
   if(r.verdict!=='pass'&&!recheckedEyelidStart&&r.issues.length&&r.issues.every(issue=>
      ['execution','plan'].includes(issue.layer)&&['conflict','unsupported'].includes(issue.kind)&&
      verifiedLids.some(fact=>issue.evidence_refs.includes('eyes/'+fact.side)&&
       issue.evidence_refs.includes('time/window/'+fact.task)))){
    recheckedEyelidStart=true;
    feedback={code:'R15_RECHECK_LID_START',plan_sha256:p.sha256,previous_issues:r.issues,observed_eyelid_starts:verifiedLids,
     allowed_change:require('./r15-eyelid-approach.cjs').REVIEW_GUIDE};
    ctx.afterDesignFeedback?.({...feedback,layer:'review_evidence',original_request:p.original_input});
    continue;
   }
   if(r.verdict!=='pass'&&calibrated&&!recheckedCalibratedFacts&&r.issues.length&&
      r.issues.every(issue=>issue.evidence_refs.some(ref=>Object.values(calibrated).some(fact=>fact.refs.includes(ref))))){
    recheckedCalibratedFacts=true;
    feedback={code:'R15_RECHECK_CALIBRATED_FACTS',plan_sha256:p.sha256,previous_issues:r.issues,
     allowed_change:'Recheck these issues on the same measured candidate. Use calibrated_nod_evidence for actual count, stationary arms and logical gaze. Continue to report any explicit requirement that the current curves do not meet.'};
    ctx.afterDesignFeedback?.({...feedback,layer:'review_evidence',original_request:p.original_input});
    continue;
   }
   if(r.verdict!=='pass')P.fail('REVIEW','独立审核发现尚未解决的语义问题',{review:r,measurements:r.measurements,referenced_observations,layer:r.issues[0]?.layer||'intent',allowed_change:'Repair the identified intent or permitted design; keep all user requirements'});
   reply.measurement_rounds=measurement_rounds;reply.coverage_rounds=coverage_rounds;reply.coverage=r.coverage;reply.verified_observations=r.verified_observations;return reply;
  }catch(e){
   if(e.code==='CODEX_TIMEOUT'&&!retriedTimeout&&(ctx.meter?.calls||0)<limit){
    X.check();
    retriedTimeout=true;
    ctx.afterDesignFeedback?.({code:e.code,layer:'review_transport',retry:'same_frozen_candidate',
     plan_sha256:p.sha256,original_request:p.original_input});
    continue;
   }
   if(!['R15_REVIEW_FORMAT','R15_REVIEW_COVERAGE','R15_REVIEW_MEASUREMENT','MODEL_JSON'].includes(e.code))throw e;
   const key=V.hash([e.code,e.details||null]),repeated=seen.has(key);seen.add(key);
   feedback={code:e.code,message:e.message,diagnostics:e.details,allowed_change:pending.length?'Return only the outstanding review_targets. Keep the earlier judgments and executed candidate. Report any actual semantic problem.':'Return a complete semantic review and supply the specific missing evidence or judgment. Keep the executed plan and all user requirements.'};ctx.afterDesignFeedback?.({...feedback,layer:'review_format',original_request:p.original_input});
   if(repeated||(ctx.meter?.calls||0)>=limit){e.review_format_terminal=true;throw e;}
  }
 }
 P.fail('BUDGET','审核尚未完成，本次保留草稿，不发布动作');
}

function motionObservation(artifact,{includeHolds=false}={}){
 if(!artifact?.r12Plan?.semantic_check_policy?.startsWith('r15-'))return null;
 const facts=JSON.parse(artifact.read('r15-result-facts.json'));
 const pitch=facts.parts?.head?.channels_observed?.find(c=>c.id==='ParamAngleY');
 const events=facts.action_timeline?.events??[];
 const starts=includeHolds?new Map(events.filter(e=>e.kind==='hold_start').map(e=>[e.task_id,e])):new Map();
 const holds=includeHolds?events.filter(e=>e.kind==='hold_end'&&starts.has(e.task_id)).flatMap(end=>{
  const start=starts.get(end.task_id),seconds=Math.round((end.time_s-start.time_s)*1e6)/1e6;
  const intervals=facts.parts?.[end.part]?.intervals;
  return seconds>0&&intervals?.some(span=>!span.moving&&span.start<=start.time_s+1e-6&&span.end>=end.time_s-1e-6)?
   [{part:end.part,seconds,from_s:start.time_s,to_s:end.time_s}]:[];
 }):null;
 return{run_id:artifact.record.run_id,duration_s:facts.duration_s,actual_final_return:artifact.bodyPlan?.final_return||null,
  head_pitch:pitch?{initial_curve_value:pitch.initial,final_curve_value:pitch.final,
   actual_moving_legs:pitch.monotone_legs.slice(0,20),total_moving_legs:pitch.monotone_legs.length,
   task_cycle_counts:facts.cycle_observations?.find(c=>c.part==='head')?.windows.map(w=>({subject_interval_s:w.subject_interval_s,observed_cycles:w.observed_cycles}))||[]}:null,
  eyes:facts.eyes,...(holds?{actual_stationary_holds:holds}:{})};
}

function requestedHold(text,observation){
 if(!/(?:实际|实测)[^。！？?]{0,20}(?:停|保持)[^。！？?]{0,12}(?:多久|几秒|多少秒|多长时间)/u.test(text))return null;
 const matches=[['头','head'],['左臂','left_arm'],['右臂','right_arm']].filter(([label])=>text.includes(label));
 if(matches.length!==1)return null;
 const [[label,part]]=matches,holds=observation?.actual_stationary_holds?.filter(item=>item.part===part);
 return holds?.length===1?{label,...holds[0]}:null;
}
async function explain(text,c,{results,baseRunId,parentChoice=ParentSelection.resolve(c,text,baseRunId)}){
 const ctx=X.current();
 if(parentChoice.question)return {topic:'版本选择',text:parentChoice.question,followups:[]};
 const run=parentChoice.run_id;
 const artifact=run?require('./artifact-store.cjs').inspect(results,run):null;
 const model=require('./model.cjs'),provider=model.providerId(model.settings());
 const adapter=provider==='bailian'?require('./r15-bailian-dialogue.cjs'):null;
 const payload={role:'designer',dialogue_protocol:'migo-dialogue-3',stage:'conversation',dialogue_only:true,current_input:text,
  dialogue_context:ctx.unifiedDialogue,selected_motion_observation:motionObservation(artifact,{includeHolds:!!adapter})};
 const wire=Wire.planner(payload);
 if(ctx.r15ProgramPublication)require('./codex-session.cjs').bind(c,artifact,c.working_task);
 ctx.groupPlannerInput=wire;ctx.modelPhase='r15_dialogue_explanation';ctx.onPhase?.('核对记录并回答');
 X.check();
 const system=Model.systemFor(wire,{provider});
 let reply;
 try{reply=await model.parseModel(JSON.stringify(wire),null,{system});}
 catch(error){
  if(!adapter||error.code!=='MODEL_CONNECTION'||!['ECONNRESET','EPIPE','EAI_AGAIN'].includes(error.network_code))throw error;
  X.check();
  ctx.modelPhase='r15_dialogue_connection_retry';ctx.onPhase?.('正在恢复连接并继续回答');
  reply=await model.parseModel(JSON.stringify(wire),null,{system});
 }
 let decision=adapter?.terminal(reply.decision).decision??reply.decision;
 const unavailable=adapter?.unavailableSuggestion(decision?.text),technical=adapter?.technicalAnswer(decision?.text);
 if(unavailable||technical){
  X.check();
  const retry={...wire,answer_feedback:{...(unavailable?{unsupported:unavailable}:{}),
   ...(technical?{readable:'去掉内部参数名称和推测的数值，只用实际观测说人能听懂的话。'}:{}),
   allowed_motion:'头的俯仰/转头/歪头，手臂上下摆动或向两侧展开收拢，眼部视线和表情'}};
  ctx.groupPlannerInput=retry;ctx.modelPhase='r15_dialogue_explanation_repair';
  reply=await model.parseModel(JSON.stringify(retry),null,{system:system+'\n按 answer_feedback 用自然语言修正答复。'});
  decision=adapter.terminal(reply.decision).decision;
  if(adapter.unavailableSuggestion(decision?.text))decision={action:'answer',
   text:'当前动作工具不能行走、让躯干倾斜或让手臂前后伸缩。它可以通过头部转动、双臂上下摆动或向两侧展开，以及视线和眨眼来表现动作意图。'};
  if(adapter.technicalAnswer(decision?.text)){
   const eyes=payload.selected_motion_observation?.eyes;
   decision={action:'answer',text:eyes?'当前动作实测左眼眨了 '+eyes.left.blinks+' 次，右眼眨了 '+eyes.right.blinks+' 次。':'当前没有已选动作可核对具体实测。'};
  }
 }
 const hold=adapter&&requestedHold(text,payload.selected_motion_observation);
 if(hold&&!decision?.text?.includes(String(hold.seconds)))decision={action:'answer',
  text:hold.label+'到位后实测停了 '+hold.seconds+' 秒，从第 '+hold.from_s+' 秒停到第 '+hold.to_s+' 秒。'};
 if(decision?.action!=='answer')P.fail('DIALOGUE','本轮只解释已保存的记录，不执行动作',{actual:decision?.action});
 const answer=require('./r15-dialogue.cjs').terminal(decision,text);
 return{topic:'对话',text:answer.question,provider:reply.metadata.provider,model:reply.metadata.model,followups:[]};
}
async function handle(text,c,{results,baseRunId,operation,generationMode='quick',parentChoice=ParentSelection.resolve(c,text,baseRunId)}){
 const A=require('./artifact-store.cjs'),Dlg=require('./r15-dialogue.cjs'),Tools=require('./r15-dialogue-tools.cjs'),Feedback=require('./r15-feedback.cjs'),ctx=X.current();
 if(parentChoice.question)return {decision:'clarify',dialogue_action:'clarify',input:text,spec:null,
  question:parentChoice.question,message:parentChoice.question};
 const successful=parentChoice.accepted,selectedRun=parentChoice.run_id;
 const Main=require('./r15-main-agent.cjs'),First=require('./r15-first-draft.cjs'),LocalEye=require('./r15-local-eye-edit.cjs'),
  LocalEdit=require('./r15-local-edit.cjs'),Interface=require('./r15-draft-interface.cjs');
 const experimental=ctx.r15MainAgentPolicy===Main.POLICY;
 let combined=experimental,localSourcesOnly=false;
 const explicit=!!selectedRun&&parentChoice.source!=='latest';
 const selected=selectedRun?A.inspect(results,selectedRun):null,available=successful.map(m=>({run_id:m.result.run_id,version_id:m.result.plan_version.version_id,input:m.request||m.parsed.r12_plan.original_input}));
 const programPublication=ctx.r15ProgramPublication===true;
 const publicationPolicy=programPublication?(generationMode==='ordinary'?Publication.STAGED_PHASE_ORDINARY_POLICY:Publication.STAGED_PHASE_QUICK_POLICY):null;
 const independentReviewRequired=!programPublication||Publication.requiresReview(publicationPolicy);
 const modelSettings=require('./model.cjs').settings();
 const provider=require('./model.cjs').providerId(modelSettings);
 const reviewPolicy=Publication.requiresReview(publicationPolicy)?
  (provider==='bailian'?Review.COMPACT_RESPONSE_POLICY:Review.GROUNDED_REVIEW_POLICY):
  experimental?Review.LINKED_POLICY:Review.DRAFT_REVISION_POLICY;
 const reviewVersion=Review.versionForPolicy(reviewPolicy);
 const Resume=require('./r15-design-resume.cjs');
 const limit=ctx.limits?.max_calls===null?Infinity:ctx.limits?.max_calls??12,seen=new Map(),Context=require('./r15-context.cjs'),history=[];
 const currentTurn=[...(c.messages||[])].reverse().find(m=>m.role==='user')?.id;
 const fork=Branch.scope(c,selected,successful,explicit,currentTurn,ctx.workingTask,parentChoice.latest_run_id);
 const selectedView=selected?view(selected):null;
 if(fork)selectedView.actual_eyelids=require('./r15-parent-transaction.cjs').eyelids(selected);
 let conversationDecision=null;
 const sameBranchWork=()=>{
  if(!fork||conversationDecision?.operation==='create')return ctx.workingTask;
  if(!fork.continuation)return null;
  const w=ctx.workingTask;
  return {id:w.id,status:w.status,original_commission:fork.original_input,user_turns:fork.user_turns,
   pending_question:w.pending_question,pending_choice_kind:w.pending_choice_kind,pending_capability_evidence:w.pending_capability_evidence,
   clarification_resolutions:w.clarification_resolutions,parent_run_id:fork.binding.run_id};
 };
 const activeDialogue=fork?{selected_parent_scope:fork.binding,user_turns:fork.user_turns}:ctx.unifiedDialogue||null;
 const pending=()=>fork&&conversationDecision?.operation!=='create'?Branch.context(fork):Context.pending(c);
 const dialogueView=()=>conversationDecision?.operation==='create'?
  Wire.creationDialogue(ctx.unifiedDialogue,semanticContext,currentTurn):activeDialogue;
 let clarification=pending(),semanticContext=clarification?.user_turns||[];
 const resumeCandidate=!experimental&&programPublication&&Resume.resume(c,{currentTurn,text,selected,dataDir:ctx.dataDir,jobId:ctx.jobId,fixture:!!ctx.offlineTransport});
 const resume=resumeCandidate&&(resumeCandidate.decision.operation==='create'||!fork||fork.continuation)?resumeCandidate:null;
 const bailianDialogue=provider==='bailian'?require('./r15-bailian-dialogue.cjs'):null;
 const before=c.messages?.at(-1)?.working_task_before;
 const openingAfterDialogue=programPublication&&bailianDialogue&&(!before||before.status==='CANCELLED');
 const offerFirstDraft=!resume&&!experimental&&First.offer({selected,explicit,clarification,work:sameBranchWork(),conversation:c,allowContextual:openingAfterDialogue});
 const repeat=programPublication&&!fork?LocalEye.repeatForSelected(c,currentTurn,selected,sameBranchWork(),clarification):null;
 const priorCommission=programPublication&&bailianDialogue?sameBranchWork()||ctx.workingTask:null;
 const compactReturn=offerFirstDraft&&!clarification?.question&&!selected&&modelSettings.gpt_effort==='low';
 const draftInterfacePolicy=Interface.select({programPublication,provider,generationMode,compactReturn,compactTiming:compactReturn,singleMove:compactReturn});
 const independentCommission=!!priorCommission&&bailianDialogue.independentCommission(text,priorCommission,
  {explicitDetachment:Interface.usesScopedReturnDwell(draftInterfacePolicy),detachedLead:Interface.usesDetachedOpening(draftInterfacePolicy),
   separateClause:Interface.usesMeasuredStage(draftInterfacePolicy)});
 const discussion=bailianDialogue?.recentDiscussion(c.messages||[],currentTurn,ctx.unifiedDialogue)||[];
 const adoptedProposal=programPublication&&!selected&&!clarification?.question&&discussion.length&&bailianDialogue.approvesProposal(text)?discussion.at(-1):null;
 const approvedHead=adoptedProposal?bailianDialogue.proposalHeadRequirement(adoptedProposal,text):null;
 const approvedEyes=adoptedProposal?bailianDialogue.proposalEyeRequirement(text):null;
 const confirmedGeneration=!selected?bailianDialogue?.confirmedRetry(c.messages||[],currentTurn):null;
 const closedSideReply=programPublication&&bailianDialogue&&!selected&&clarification?.question?
  Interpretation.sideFromResolution({question:clarification.question,answer:{id:currentTurn,text}}):null;
 const offerLocalEdit=!resume&&!experimental&&programPublication&&(provider==='codex'||bailianDialogue!==null)&&
  LocalEye.offer({selected,successful,latestRun:parentChoice.latest_run_id,work:sameBranchWork(),fork,clarification,
   repeat:bailianDialogue?null:repeat});
 let feedback=null,attempt=0,lastPrepared=null,lastCompiled=null,conversationReply=null,retriedDesignerTimeout=false;
 let reachOfferUsed=false;
 const Arrival=require('./r15-arrival-target.cjs'),failedArrivalTargets=new Map();
 const regionFailures=new Map(),RegionFailure=require('./r15-region-failure.cjs');
 const eyeFailureProgress=new Map(),checkedGeometry=new Set(),checkedSuggestions=[],geometricEndpoints=[],toolResults=new Map(),regionCandidates=new Map(),resolvedStarts=new Map();
 const publishQuestion=({decision,evidence,subjectEvidence})=>{
  const resolved=Context.answeredQuestion(c,sameBranchWork(),decision.text);
  if(resolved)P.fail('DIALOGUE','已有替代方案的回答，请根据答复继续。',{resolution:resolved,
   capability_evidence:evidence,allowed_change:'Honor the real reply. If the user approved the alternative, use it. If they declined, explain the limit or ask about a different feasible option.'});
  const plan=Dlg.terminal(decision,text,semanticContext);
  plan.semantic_check_policy='r15-curve-check-5';
  plan.sha256=V.hash(V.content(plan));
  return {decision:'clarify',dialogue_action:'clarify',input:text,spec:null,question:plan.question,message:plan.question,
   r12_plan:plan,clarification_choice_kind:decision.choice_kind,...(evidence?{capability_evidence:evidence}:{}),
   ...(subjectEvidence?{subject_evidence:subjectEvidence}:{})};
 };
 const checkedCompile=(p,parent)=>{if(!programPublication)Review.assertDesignRequirements(p);return X.measure('candidate_compile',()=>E.compile(p,parent));};
 const quickOpening=Interface.usesQuickDirectDialogue(draftInterfacePolicy)&&!resume&&!experimental;
 const directIndependent=independentCommission&&(quickOpening||Interface.usesDetachedOpening(draftInterfacePolicy)&&!resume&&!experimental);
 const retryTurn=(c.messages||[]).findIndex(m=>m.id===currentTurn);
 const priorTurn=retryTurn>0?c.messages[retryTurn-1]:null;
 const directTransportRetry=programPublication&&bailianDialogue&&!resume&&!experimental&&!selected&&!clarification?.question&&
  confirmedGeneration?.kind==='repeated_commission'&&before?.status==='RECOVERABLE_FAILURE'&&!before?.draft&&
  priorTurn?.role==='assistant'&&priorTurn.status==='error'&&priorTurn.failure_fact?.code==='MODEL_CONNECTION';
 const directResolved=(quickOpening||Interface.usesConfirmedScope(draftInterfacePolicy)&&!resume&&!experimental)&&
  !!closedSideReply&&!!clarification.original_commission&&
  clarification.user_turns?.[0]?.text===clarification.original_commission&&
  sameBranchWork()?.pending_choice_kind==='subject';
 const firstPolicy=programPublication?(directResolved?First.RESOLVED_POLICY:First.POLICY):First.LEGACY_POLICY;
 const policies={softwareDynamicsPolicy:require('./runtime-v04/generated.cjs').REFERENCE_ONLY_DYNAMICS,draftInterfacePolicy,sourcePolicy:require('./r15-dialogue-provenance.cjs').POLICY,
  directionWindowPolicy:F.DIRECTION_WINDOW_POLICY,continuationWindowPolicy:Events.CONTINUATION_WINDOW_POLICY,waistTargetPolicy:require('./r15-waist-target.cjs').POLICY,returnStartPolicy:Events.RETURN_START_POLICY,cycleProvenancePolicy:programPublication?null:require('./r15-cycle-provenance.cjs').POLICY,eventTimingPolicy:require("./r15-event-timing.cjs").STATIONARY_EVENT_POLICY};
 const options=parent=>({...policies,...(programPublication?{publicationPolicy,dasheng293:true,referenceNod:require('./runtime-v04/dasheng-nod-curve.cjs').SMOOTH_POLICY,sourceAnglePolicy:require('./r15-source-motion.cjs').ANGLE_POLICY,eventDwellPolicy:require('./r15-event-dwell.cjs').POLICY,mixedReturn:true,headDirectionPolicy:F.HEAD_DIRECTION_POLICY,trackAssemblyPolicy:require('./r12-compile.cjs').TRACK_ASSEMBLY_POLICY,bodyEditMode:conversationDecision.edit_mode||null,armElevationPolicy:require('./r15-arm-elevation.cjs').POLICY,arrivalPolicy:Arrival.POLICY}:{}),semanticContext,conversationOperation:conversationDecision.operation,
  interpretationBinding:Interpretation.binding(c,parent&&fork&&!fork.continuation&&ctx.workingTask?{...ctx.workingTask,active_interpretation:null}:ctx.workingTask,currentTurn,text,semanticContext,parent)});
 const rememberDraft=async(p,b,status)=>{
   const prior=lastPrepared?.active_interpretation||ctx.workingTask?.active_interpretation;
   if(prior?.interpretation_sha256!==p.active_interpretation.interpretation_sha256){
    lastCompiled=null;toolResults.clear();regionCandidates.clear();checkedGeometry.clear();checkedSuggestions.length=0;geometricEndpoints.length=0;
  }
  lastPrepared=p;
  await persist({draft:p,active_interpretation:p.active_interpretation,active_interpretation_binding:b,status});
 };
 const geometryKey=(p,r)=>V.hash([p.sha256,r]);
 function rememberGeometry(p,result){
  const checked=new Set(result.tool_calls?.filter(c=>c.result).flatMap(c=>c.requirement_ids||[]));
  for(const r of Tools.constrainedGeometry(p))if(checked.has(r.id))checkedGeometry.add(geometryKey(p,r));
  checkedSuggestions.push(...(result.suggestions||[]).filter(s=>s.task_id).map(s=>({
   ...s,interpretation_sha256:p.active_interpretation.interpretation_sha256,parent:p.parent
  })));
 }
 const persist=async patch=>{
  if(!ctx.saveWorkingDraft)return;
  if(programPublication&&ctx.jobId&&patch.tool_result)patch={...patch,tool_result:{...patch.tool_result,job_id:ctx.jobId}};
  await ctx.saveWorkingDraft(patch);
 };
 const clarificationView=()=>{
  if(clarification&&confirmedGeneration?.stale_return_question&&clarification.question===confirmedGeneration.stale_return_question)
   return Context.forModel({...clarification,question:null,status:'MODEL_READY_TO_DESIGN'});
  return Context.forModel(clarification&&conversationDecision?{...clarification,question:sameBranchWork()?.pending_question||null,resolution:sameBranchWork()?.clarification_resolutions?.at(-1)||null,status:sameBranchWork()?.pending_question?'WAITING_USER':'MODEL_READY_TO_DESIGN'}:clarification);
 };
 if(fork||ctx.workingTask?.selected_parent_scope)await persist({selected_parent_scope:fork?.checkpoint||null});
 if(resume){
  conversationDecision=resume.decision;
  clarification=pending();
  semanticContext=clarification?.user_turns||[];
  feedback=resume.feedback?Feedback.programFeedback(resume.feedback,{compact:true}):null;
  await persist({design_resume:resume.checkpoint,status:'DESIGNING'});
 }
 while((ctx.meter?.calls||0)<limit){
  X.check();let designer,p,parent=conversationDecision?.operation==='create'?null:selected;
  const opening=attempt===0&&(directTransportRetry||directIndependent||directResolved||!independentCommission&&offerFirstDraft);
  const openingEdit=!independentCommission&&offerLocalEdit&&attempt===0;
  const mainWire=combined||opening||openingEdit;
  let preparation=conversationDecision?options(parent):null;
  const shouldIsolate=()=>directTransportRetry||independentCommission||conversationDecision?.operation==='create'&&ctx.workingTask?.transition?.kind==='new_commission'&&semanticContext.length===0;
  let isolated=shouldIsolate();
  const payload={protocol:P.PROTOCOL,role:'designer',dialogue_protocol:'migo-dialogue-3',source_binding_policy:policies.sourcePolicy,stage:combined?Main.STAGE:conversationDecision?'draft':'conversation',...(combined?{main_agent_policy:Main.POLICY}:{}),...(conversationDecision?{conversation_decision:conversationDecision}:{}),working_task:Feedback.workingView(resume?ctx.workingTask:sameBranchWork(),feedback,{compact:true,summarizeSchema:programPublication&&conversationDecision?.operation==='create',toolJobId:programPublication?ctx.jobId:null}),current_input:text,dialogue_context:isolated?null:dialogueView(),...(clarification?{clarification_context:clarificationView()}:{}),selected_parent:isolated||conversationDecision?.operation==='create'?null:selectedView,explicit_ui_selection:!!explicit,...(fork&&!isolated?{selected_parent_scope:fork.binding}:{}),available_successful_versions:isolated?[]:fork?available.filter(v=>v.run_id===selectedRun):available,operation_hint:operation,...(combined||conversationDecision?{tools:Tools.definitions,eye_product_profile:E.EYE_PROFILE,event_policy:Events.POLICY,event_definitions:{...Events.GUIDE,continues_after:Events.CONTINUATION_GUIDE,return_together:Events.RETURN_START_GUIDE},direction_window_policy:policies.directionWindowPolicy,continuation_window_policy:policies.continuationWindowPolicy,waist_target_policy:policies.waistTargetPolicy,return_start_policy:policies.returnStartPolicy,cycle_provenance_policy:policies.cycleProvenancePolicy,...(preparation?{interpretation_context:preparation.interpretationBinding}:{})}:{design_context:Conversation.designContext()}),...(feedback?{feedback}:{}),...(!isolated&&!fork&&conversationDecision?.operation!=='create'&&ctx.previous_user_request?{previous_user_request:ctx.previous_user_request}:{})};
  payload.context_view=Conversation.WIRE_CONTEXT_POLICY;
  if(independentCommission){
   for(const key of ['working_task','clarification_context','selected_parent','selected_parent_scope','explicit_ui_selection','operation_hint'])delete payload[key];
  }
  if(!isolated&&programPublication&&selected&&clarification?.question&&!conversationDecision)
   payload.pending_selected_operation=true;
  if(repeat&&!conversationDecision)payload.repeated_selected_request=repeat;
  if(openingEdit){
   payload.stage=Main.STAGE;
   payload.main_agent_policy=Main.POLICY;
   payload.event_policy=Events.POLICY;
   payload.direction_window_policy=policies.directionWindowPolicy;
   payload.continuation_window_policy=policies.continuationWindowPolicy;
   payload.waist_target_policy=policies.waistTargetPolicy;
   payload.return_start_policy=policies.returnStartPolicy;
   payload.cycle_provenance_policy=policies.cycleProvenancePolicy;
   delete payload.design_context;
  }
  if(resume){
   payload.resume_basis=resume.basis;
   if(resume.measurement&&attempt===0&&!feedback?.failed_candidate)payload.previous_checked_draft=resume.measurement;
  }
  if(programPublication)payload.motion_capabilities=Capability.PROFILE;
   if(programPublication){
    payload.publication_policy=publicationPolicy;
    payload.hardware_profile=require('./r15-dasheng-293.cjs').PROFILE;
    payload.reference_nod_policy=require('./runtime-v04/dasheng-nod-curve.cjs').SMOOTH_POLICY;
    payload.event_dwell_policy=require('./r15-event-dwell.cjs').POLICY;
    payload.mixed_return_evidence=true;
    payload.head_direction_policy=F.HEAD_DIRECTION_POLICY;
    payload.track_assembly_policy=require('./r12-compile.cjs').TRACK_ASSEMBLY_POLICY;
    payload.arm_elevation_policy=require('./r15-arm-elevation.cjs').POLICY;
    payload.arrival_policy=Arrival.POLICY;
   }
   if(!isolated&&programPublication&&payload.stage==='conversation'&&selected)payload.selected_motion_observation=motionObservation(selected);
   if(programPublication&&conversationDecision?.edit_mode==='full_body'&&selectedView){
    payload.selected_parent={...selectedView,body_plan:{end:selected.r12Plan.end,end_scope:selected.r12Plan.end_scope,
     tempo:selected.r12Plan.tempo,amplitude:selected.r12Plan.amplitude,tasks:selected.r12Plan.tasks.map(t=>
      Object.fromEntries(Object.keys(require('./r12-plan.cjs').schema.properties.tasks.items.properties)
       .filter(k=>!['quote','source_turn_id'].includes(k)&&t[k]!==undefined).map(k=>[k,t[k]])))}};
   }
  if(opening){
   payload.stage=Main.STAGE;
   payload.main_agent_policy=Main.POLICY;
   payload.first_draft_policy=firstPolicy;
   payload.event_policy=Events.POLICY;
   payload.direction_window_policy=policies.directionWindowPolicy;
   payload.continuation_window_policy=policies.continuationWindowPolicy;
   payload.waist_target_policy=policies.waistTargetPolicy;
   payload.return_start_policy=policies.returnStartPolicy;
   payload.cycle_provenance_policy=policies.cycleProvenancePolicy;
   for(const key of ['available_successful_versions','design_context','operation_hint','selected_parent','explicit_ui_selection','working_task','dialogue_context'])delete payload[key];
   if(directIndependent)delete payload.clarification_context;
   if(openingAfterDialogue&&!directIndependent&&!directResolved){
    const context=bailianDialogue.localEditContext(activeDialogue);
    if(context)payload.dialogue_context={...context,previous_task_cancelled:before?.status==='CANCELLED'};
   }
  }
  if(!independentCommission&&discussion.length&&(conversationDecision||fork))payload.recent_discussion=discussion;
  if(adoptedProposal)payload.approved_proposal={confirmation:text,discussion:adoptedProposal,operation:'create',
   ...(approvedHead?{required_motion:{part:approvedHead.part,motion:approvedHead.motion,quote:approvedHead.quote}}:{}),
   ...(approvedEyes?{explicit_eyelids:approvedEyes}:{})};
  if(closedSideReply&&!conversationDecision)payload.answered_subject_choice={...closedSideReply,original_commission:clarification?.original_commission};
  if(confirmedGeneration&&!conversationDecision){
   const {stale_return_question,...known}=confirmedGeneration;
   payload.generation_confirmed=known;
  }
  if(mainWire||conversationDecision){payload.region_compilation_policy=Tools.REGION_COMPILATION_POLICY;payload.event_timing_policy=policies.eventTimingPolicy;payload.draft_interface_policy=policies.draftInterfacePolicy;payload.software_dynamics_policy=policies.softwareDynamicsPolicy;}
  try{
   const work=sameBranchWork();
   const activeTools=history.some(m=>m.role==='user');
   const resumeDraft=resume&&attempt===0?resume.usableDraft:!!work?.draft&&(!selectedRun||work.published_run_id!==selectedRun);
   const planner=Wire.planner(payload,{activeTools:activeTools||(!programPublication&&resumeDraft),resumeDraft,
    compactRequest:programPublication});
   const wire=openingEdit?LocalEdit.wire(planner,{keepEarlierTurns:!!clarification?.question,
    policy:Interface.usesBailianLocalTransfer(draftInterfacePolicy)?LocalEdit.TRANSFER_POLICY:LocalEdit.POLICY}):mainWire?Main.plannerView(planner):planner;
   if(openingEdit&&!clarification?.question&&!repeat&&LocalEdit.standaloneLead(text)){
    wire.independent_opening=true;
    if(!explicit&&!fork&&Interface.usesFastCreate(wire.draft_interface_policy)){
     // Keep the real selection available for a design/modify follow-up. A new commission need not receive its tracks.
     const {run_id,version_id}=wire.selected_parent;
     wire.selected_parent={run_id,version_id};
    }
   }
   if(openingEdit&&bailianDialogue&&!wire.independent_opening){
    const context=bailianDialogue.localEditContext(activeDialogue);
    if(context)wire.dialogue_context=context;
   }
   if(programPublication&&generationMode==='quick'&&(opening||openingEdit)&&!feedback&&!resume&&!clarification?.question&&!explicit&&!fork&&!repeat){
    const quick=require('./r15-open-expression.cjs'),kind=Interface.usesQuickFlex(draftInterfacePolicy)&&
     quick.flexibleGoal(text,{rhythms:Interface.usesQuickRhythms(draftInterfacePolicy),
      sequence:Interface.usesQuickSequence(draftInterfacePolicy),scene:Interface.usesQuickScene(draftInterfacePolicy),
      typedScene:Interface.usesQuickTypedScene(draftInterfacePolicy),sceneEntry:Interface.usesSceneEntry(draftInterfacePolicy),
      actionRequest:Interface.usesReturnProvenance(draftInterfacePolicy),directQuestion:Interface.usesArrivalOrder(draftInterfacePolicy),
      sceneBudget:Interface.usesSceneBudget(draftInterfacePolicy)})?
     'expression':quick.profile(text,{compact:true});
    if(kind&&(opening||wire.independent_opening||kind==='expression'&&quick.independentInvitation(text))){
     wire.create_latency_profile={policy:quick.POLICY,kind};
    }
   }
   if(programPublication)require('./codex-session.cjs').bind(c,selected,ctx.workingTask);
   attempt++;ctx.groupPlannerInput=wire;ctx.modelPhase=openingEdit?'r15_local_edit':opening?'r15_first_draft':combined?(feedback?'r15_main_agent_followup':'r15_main_agent'):!conversationDecision?(feedback?'r15_dialogue_repair':'r15_dialogue_decision'):feedback?'r15_design_repair':'r15_design';ctx.onPhase?.(mainWire?'理解与设计动作':!conversationDecision?'理解当前对话':'设计动作与使用工具');
   const requestBody=JSON.stringify(wire),requestOptions={system:Model.systemFor(wire,{provider}),
    history:bailianDialogue&&feedback?.failed_candidate?[]:Feedback.historyView(history.slice(-8),feedback,{compact:true,
     compactToolDrafts:programPublication&&Interface.usesBilateralGeometry(policies.draftInterfacePolicy)})};
   const requestDesign=()=>require('./model.cjs').parseModel(requestBody,null,requestOptions);
   try{designer=await requestDesign();}catch(e){
    if(!programPublication||provider!=='codex'||e.code!=='CODEX_TIMEOUT'||retriedDesignerTimeout||(ctx.meter?.calls||0)>=limit)throw e;
    X.check();
    retriedDesignerTimeout=true;
    ctx.afterDesignFeedback?.({code:e.code,layer:'design_transport',retry:'same_planner_input',original_request:text});
    ctx.onPhase?.('模型响应超时，正在重试');
    designer=await requestDesign();
   }
   designer.dialogue_protocol='migo-dialogue-3';history.push({role:'assistant',content:designer.raw_content});
   const terminal=bailianDialogue?.terminal(designer.decision)||{decision:designer.decision,normalization:[]};
   const checkedDecision=Conversation.checkQuestion(Interface.entryDraft(terminal.decision,wire.draft_interface_policy,selected,text));
   if(closedSideReply&&!conversationDecision&&bailianDialogue.repeatsResolvedSide(checkedDecision,closedSideReply))
    P.fail('DIALOGUE','用户已经回答该部位选择，请继续原委托。',{
     confirmed:closedSideReply,allowed_fix:'Return design/create for the original commission using the confirmed side. Do not ask the same question again.'});
   const missingSubject=programPublication&&bailianDialogue?.unresolvedSubject(checkedDecision,{
    text,selected,clarification,dialogue:activeDialogue,
    quickFlex:Interface.usesQuickFlex(draftInterfacePolicy)||Interface.usesConfirmedScope(draftInterfacePolicy),
    reservedChoice:Interface.usesReservedChoice(draftInterfacePolicy),
    canonicalSideQuestion:Interface.usesProposalExecution(draftInterfacePolicy)
   });
   if(missingSubject)return publishQuestion(missingSubject);
   if(bailianDialogue&&Interface.usesBailianActionRegistry(policies.draftInterfacePolicy))
    bailianDialogue.checkInitialReturnQuestion(checkedDecision,{text,selected,work:sameBranchWork()});
   if(programPublication&&!conversationDecision&&confirmedGeneration)
    bailianDialogue.checkReturnQuestion(checkedDecision,confirmedGeneration,sameBranchWork());
   if(confirmedGeneration&&!conversationDecision&&checkedDecision?.action==='answer')
    P.fail('DIALOGUE','用户已经明确委托生成，请直接进入设计',
     {original_request:confirmedGeneration.original_request,allowed_fix:'Return design/create or a genuinely necessary clarification. Do not repeat the commission or ask for permission to start.'});
   if(adoptedProposal&&!conversationDecision&&checkedDecision?.action==='answer')
    P.fail('DIALOGUE','本轮已同意按前文方案制作，请执行已选方案。',{
     confirmation:text,discussion:adoptedProposal,allowed_fix:'Use the chosen proposal as the motion request. Return design/create or a complete draft. Ask only if the actual proposal cannot be identified.'});
   if(programPublication){
    const candidate=checkedDecision?.action==='tool'?checkedDecision.arguments?.draft:checkedDecision;
    const requirements=candidate?.intent?.requirements||candidate?.intent_contract?.requirements;
    const question=Capability.depthQuestion(Capability.intendedDepth(requirements,{text,context:semanticContext,requireQuote:true}));
    if(question)return publishQuestion(question);
   }
   if(opening){
    if(First.accepts(checkedDecision,payload.first_draft_policy,wire.draft_interface_policy))combined=true;
    else if(['draft','tool'].includes(checkedDecision?.action)){
     ctx.afterDesignFeedback?.({code:'R15_FIRST_DRAFT_DEFERRED',original_request:text,failed_candidate:designer.decision,
      message:'该草稿需使用完整设计流程'});
     history.length=0;
     continue;
    }
   }
   if(openingEdit&&['draft','tool'].includes(checkedDecision?.action)){
    if(LocalEdit.accepts(checkedDecision,wire.selected_parent,wire.local_edit_policy)){
     combined=true;
     localSourcesOnly=!clarification?.question;
    }
    else{
     ctx.afterDesignFeedback?.({code:'R15_LOCAL_EDIT_DEFERRED',original_request:text,failed_candidate:designer.decision,
      message:'当前草稿需要完整对话和设计流程'});
     history.length=0;
     continue;
    }
   }
   const awaiting=sameBranchWork();
   const permission=Capability.shortPermissionReply(awaiting?.pending_choice_kind,text);
   const knownAnswer=permission==='accept'||Interpretation.sideFromResolution({question:awaiting?.pending_question,answer:{id:currentTurn,text}});
   const decision=!conversationDecision&&combined?Main.decision(checkedDecision):checkedDecision;
   if(!conversationDecision&&decision){
    if(independentCommission&&decision.action==='design'&&decision.operation!=='create')
     P.fail('OPERATION','本轮明确另起动作，应按新委托独立设计。',{phase:'conversation',stage:'independent_commission_isolation',expected:'create'});
    if(permission==='decline'&&decision.action==='design')
     P.fail('DIALOGUE','用户未同意替代方案，请先回应其选择。',{question:awaiting.pending_question,reply:text,
      allowed_change:'Acknowledge the refusal without generating. If useful offer a different feasible alternative.'});
    Conversation.validate(decision);
    if(decision.edit_mode&&(!programPublication||decision.operation!=='modify'||!selected))
     P.fail('OPERATION','整体修改需要已选择的成功动作',{actual:decision.operation,edit_mode:decision.edit_mode});
    const branch=!combined&&(fork?.binding||payload.pending_selected_operation&&{version_id:selected.record.plan_version.version_id});
    const independentDesign=independentCommission&&decision.action==='design'&&decision.operation==='create';
    const stateDecision=directTransportRetry&&decision.action==='design'&&decision.operation==='create'?{...decision,task_relation:'continue'}:
    independentDesign?{...decision,task_relation:'new_commission'}:decision;
    Conversation.requireBranchOperation(stateDecision,branch);
    const detach=!!branch&&decision.operation==='create';
    const work=sameBranchWork();
    const replacesCommission=!knownAnswer&&!work?.published_run_id&&work?.user_turns?.some(t=>t.id!==currentTurn);
    let transitionEvidence=null;
    if(!independentDesign&&stateDecision.task_relation==='new_commission'&&(detach||replacesCommission)){
     const tq={role:'dialogue_reviewer',dialogue_protocol:'migo-dialogue-3',selected_parent:selected?view(selected):null,
      current_input:text,working_task:Feedback.workingView(work),dialogue_context:activeDialogue,
      proposed:{action:'new_commission',text:detach?'Determine whether the user explicitly requested an independent action outside the selected version. Editing or branching the selected version does not qualify.':'Replace the pending commission based on the actual user message'}};
     ctx.groupPlannerInput=tq;ctx.modelPhase='r15_task_transition_review';
     const tr=await require('./model.cjs').parseModel(JSON.stringify(tq),null,{system:Model.systemFor(tq)});
     Conversation.requireBranchOperation(decision,branch,tr.decision);
     Dlg.verifyTerminal(tr.decision);
     transitionEvidence={decision:tr.decision,evidence:tr.metadata.product_model_evidence};
    }
    const confirmDesign=programPublication&&!combined&&decision.action==='design'?
     Resume.checkpoint(source(designer,{sha256:null}),{text,turnId:currentTurn,selected}):null;
    const supersededDefault=confirmedGeneration?.stale_return_question&&decision.action==='design'&&decision.operation==='create';
    await persist({dialogue_decision:stateDecision,dialogue_transition_verified:independentDesign||!!transitionEvidence,design_resume:confirmDesign,
     ...(supersededDefault?{supersede_pending_question:{kind:'equivalent_default_return',question:confirmedGeneration.stale_return_question}}:
       repeat&&decision.operation==='modify'?{supersede_pending_question:repeat}:{}),
     ...(decision.action==='design'?{parent_run_id:decision.operation==='modify'?selected?.record.run_id??null:null}:{}),
     ...(transitionEvidence?{transition_review:transitionEvidence}:{}),status:'DESIGNING'});
    clarification=localSourcesOnly?null:pending();semanticContext=clarification?.user_turns||[];
    if(decision.action==='design'){
     conversationDecision=decision;conversationReply=designer;feedback=null;
     if(independentDesign||bailianDialogue&&decision.operation==='create'&&Interface.usesBailianArmReassignmentDirection(draftInterfacePolicy))history.length=0;
     clarification=localSourcesOnly?null:pending();semanticContext=clarification?.user_turns||[];
     if(!combined)continue;
     parent=decision.operation==='create'?null:selected;
     preparation=options(parent);isolated=shouldIsolate();
    }
   }
   if(designer.decision?.action==='tool'){
    const call=designer.decision,args=call.arguments===undefined?{}:call.arguments;
    let result,preparedDraft,bound,cached;
    try{
     Tools.validate(call.name,args);
     if(args.draft){
      const draft=Tools.prepareDraft(args,{text,parent,...preparation});
      if(!programPublication)Review.assertDesignRequirements(draft);preparedDraft=draft;
      Conversation.bindOperation(conversationDecision,preparedDraft,selected);
      if(lastPrepared?.sha256!==preparedDraft.sha256)lastCompiled=null;
     }
     const origin={kind:'model_tool_call',request_ids:designer.metadata.product_model_evidence?.request_ids||[]};
     bound=Tools.prepareCall(call.name,args,{text,parent,...preparation,capabilityDialogue:programPublication,eventPolicy:Events.POLICY,operation:conversationDecision?.operation,preparedDraft,origin,
      prepared:lastPrepared,compiled:lastCompiled,compile:checkedCompile,candidates:regionCandidates,resolvedStarts});
     if(preparedDraft)await rememberDraft(preparedDraft,preparation.interpretationBinding,'DESIGNING');
     const key='tool:'+bound.identity.sha256,n=(seen.get(key)||0)+1;seen.set(key,n);
     if(n>2)P.fail('TOOL_NO_PROGRESS','相同工具输入未产生进展，已保留当前草稿');
     cached=toolResults.get(key);
     if(cached)result=cached;
     else{
      result=Tools.executeCall(bound);
      if(result.checked_candidate)regionCandidates.set(result.candidate_id,result.checked_candidate);
      if(call.name==='geometry'&&result.candidates)geometricEndpoints.push(...result.candidates);
      if(call.name==='geometry'&&preparedDraft)rememberGeometry(preparedDraft,result);
      toolResults.set(key,result);
     }
    }catch(e){
     if(['CANCELLED','JOB_TIMEOUT','R15_TOOL_NO_PROGRESS'].includes(e.code))throw e;
     e=RegionFailure.record(e,regionFailures);
     if(e.code==='R15_GEOMETRY_BLOCKED')throw e;
     const failureKey='tool-error:'+V.hash([bound?.identity.sha256||[call.name,args.part,args.direction,args.region,args.task],Feedback.failureSignature(e)]);
     const failures=(seen.get(failureKey)||0)+1;seen.set(failureKey,failures);
     if(failures>2)P.fail('TOOL_NO_PROGRESS','相同工具错误未产生进展，已保留当前草稿',
      {tool:call.name,last_code:e.code,last_details:e.details||null});
     const assistance=!programPublication&&preparedDraft?Tools.autoAssist({prepared:preparedDraft,error:e,parent,compile:checkedCompile}):null;
     if(assistance?.tool_calls.some(t=>t.name==='geometry'))rememberGeometry(preparedDraft,assistance);
     result={status:'TOOL_ERROR',code:e.code,message:e.message,details:e.details,repair_route:assistance?.repair_route||Tools.repairRoute(e),...(assistance?.tool_calls.length?{tool_assistance:assistance}:{}),allowed_action:'Use the real tool feedback to revise the draft; do not change user requirements'};
     const failedRequirements=Feedback.requirementsFor(e.details,preparedDraft||lastPrepared);
     if(e.details&&!programPublication)result.repair_actions=Feedback.forModel({code:e.code,actual_evidence:e.details,
      failed_requirements:failedRequirements,failed_candidate:call.arguments?.draft}).repair_actions;
    }
    const tool_call={name:call.name,arguments:bound?.identity.arguments||call.arguments};
    const receipt={kind:'tool_result',origin:'model_tool_call',tool_call,cache:result.status==='TOOL_ERROR'?'not_cached':cached?'hit':'miss',tool_sha256:bound?.identity.sha256||null};
    feedback={...receipt,result:programPublication&&result.status==='TOOL_ERROR'?{status:result.status,code:result.code,message:result.message,details:Feedback.measuredError(result.details,{compact:true})}:Feedback.toolView(result),...(cached?{allowed_action:'This exact tool request has already been evaluated. Use its evidence or revise the design.'}:{})};
    if(combined&&!programPublication)feedback=Main.feedbackView(feedback);
    history.push({role:'user',content:JSON.stringify(feedback)});
    await persist({tool_result:{...receipt,result},last_feedback:feedback,status:'DESIGNING'});continue;
   }
   if(conversationDecision)Conversation.designResponse(checkedDecision);
   const simple=Dlg.terminal(checkedDecision,text,semanticContext);
   if(simple?.operation==='clarify'){
    const resolved=require('./r15-context.cjs').answeredQuestion(c,sameBranchWork(),simple.question);
    if(resolved)P.fail('DIALOGUE','这个问题已有用户回答，请继续原任务。',{stage:payload.stage,question:simple.question,resolution:resolved,allowed_change:'Use the recorded answer and original commission. Ask only if a different user choice is still unresolved.'});
   }
   if(simple){
    if(checkedDecision!==designer.decision){
     simple.model_candidate=structuredClone(designer.decision);
     simple.normalization.push(...terminal.normalization);
     if(checkedDecision!==terminal.decision)simple.normalization.push({rule:'clarification-choice-label-1',field:'choice_kind',
      before:terminal.decision.choice_kind,after:checkedDecision.choice_kind??null,semantic_change:false});
    }
    simple.semantic_check_policy='r15-curve-check-5';simple.sha256=V.hash(V.content(simple));
    return{decision:simple.operation==='clarify'?'clarify':'unsupported',dialogue_action:simple.operation,input:text,spec:null,question:simple.question,message:simple.question,r12_plan:simple,r12_source:source(designer,simple),
     ...(bailianDialogue&&simple.operation==='clarify'?{clarification_choice_kind:checkedDecision.choice_kind??null}:{})};
   }
   if(independentCommission)bailianDialogue.checkAbandonedDraft(designer.decision,priorCommission);
   const draft=X.measure('draft_prepare',()=>P.prepare(text,designer.decision,parent,preparation));
   Conversation.bindOperation(conversationDecision,draft,selected);
   if(programPublication){
    const question=Capability.depthQuestion(Capability.intendedDepth(draft.semantic_contract.requirements,{text,context:semanticContext}));
    if(question)return publishQuestion(question);
   }
   if(programPublication&&failedArrivalTargets.size)Arrival.preserveRepairTargets(draft.semantic_contract.requirements,failedArrivalTargets,P.fail);
   if(!programPublication)Review.assertDesignRequirements(draft);p=draft;lastCompiled=null;
   await rememberDraft(p,preparation.interpretationBinding,'CHECKING');
   const executed=checkedCompile(p,parent);lastCompiled=executed;const facts=executed.facts;
   const declaredFailures=require('./r15-arm-motion-review.cjs').declaredFailures(p,facts);
   if(declaredFailures.length)P.fail('REVIEW','实测手部方向与已声明的用户要求不符',{
    layer:'plan',checks:declaredFailures,allowed_change:'Use the geometry evidence to revise the directed movement. Keep timing, the terminal hold and all protected parts.'
   });
   if(!programPublication&&!reachOfferUsed&&!experimental&&p.operation==='create'&&(ctx.meter?.calls||0)+1<limit){
    reachOfferUsed=true;
    const reach=Tools.widerReach(p,parent,executed,checkedCompile);
    if(reach?.status==='CHECKED_WIDER_REACH'){
     const receipt={kind:'tool_result',origin:'program_design_suggestion',tool_call:{name:'feasibility'},result:reach};
     feedback={...receipt,allowed_action:'Optional already compiled poses for a larger reach. Apply only if consistent with the user’s original amplitude and style. Otherwise submit the existing valid draft. Preserve all timing, eye actions and other body parts.'};
     ctx.afterDesignFeedback?.({code:'R15_WIDER_REACH_SUGGESTED',original_request:text,tool_result:receipt});
     history.push({role:'user',content:JSON.stringify(feedback)});
     await persist({tool_result:receipt,last_feedback:feedback,status:'DESIGNING'});
     continue;
    }
   }
   const bodyHash=V.hash(executed.body.built.motion),eyeHash=V.hash(executed.eye.built.motion);
   const geometry_adoption=checkedSuggestions.filter(s=>s.interpretation_sha256===p.active_interpretation.interpretation_sha256&&
    ToolIdentity.same(s.parent,p.parent)&&bodyHash===s.actual_evidence.body_sha256&&eyeHash===s.actual_evidence.eye_sha256&&
    p.tasks.some(t=>t.id===s.task_id&&ToolIdentity.same(t.pose||null,s.after))).map(s=>({
    task_name:s.task_name,accepted:true,candidate_pose:s.after,actual_task_id:s.task_id,requirement_ids:s.requirement_ids,
    checked_candidate_body:s.actual_evidence.body_sha256,final_body:bodyHash
   }));
   const needGeometry=Tools.constrainedGeometry(p).filter(r=>!checkedGeometry.has(geometryKey(p,r))&&
    !geometry_adoption.some(s=>s.requirement_ids.includes(r.id)));
   if(!programPublication&&needGeometry.length){
    const guidance=Tools.verifyGeometry(p,parent,{compiled:executed,requirements:needGeometry,compile:checkedCompile});
    if(guidance.tool_calls.length){
     rememberGeometry(p,guidance);
     const call={name:'geometry',reason:'compiled directional movement with a forbidden region'};
     ctx.afterDesignFeedback?.({code:'R15_VERIFIED_DESIGN_GUIDANCE',layer:'tool',original_request:text,tool_assistance:guidance});
     feedback={kind:'tool_result',tool_call:call,result:Feedback.toolView(guidance),allowed_action:'The submitted draft passed curve checks. Adopt a checked candidate if appropriate, or submit the verified original draft. Preserve all user requirements.'};
     history.push({role:'user',content:JSON.stringify(feedback)});
     await persist({tool_result:{kind:'tool_result',tool_call:call,result:guidance},last_feedback:feedback,status:'DESIGNING'});
     continue;
    }
   }
   const checkContext={prepared:p,parent,...preparation};
   const evidenceContext={scope:ToolIdentity.scope(checkContext),runtime:ToolIdentity.runtime()};
   const regionEvidence=[];
   for(const task of Tools.regionTasks(p)){
    let candidate=[...regionCandidates.values()].find(c=>c.task_id===task.id&&ToolIdentity.matches(c,evidenceContext,executed));
    if(!candidate){
     const origin={kind:'program_prepublication_check',request_ids:designer.metadata.product_model_evidence?.request_ids||[]};
     const result=Tools.verifyPreparedRegion(task,executed,{...checkContext,origin});
     candidate=result.checked_candidate;
     await persist({tool_result:{kind:'tool_result',origin:origin.kind,
      tool_call:{name:'geometry',arguments:result.tool_identity.arguments},cache:'miss',tool_sha256:result.tool_identity.sha256,result},status:'CHECKING'});
    }
    regionEvidence.push(candidate);
   }
   const endpointEvidence=geometricEndpoints.filter(c=>ToolIdentity.inScope(c,evidenceContext)&&c.task_id&&
    p.tasks.some(t=>t.id===c.task_id&&ToolIdentity.same(t.pose||null,c.pose)));
   ctx.afterRequestIR?.({r15_intent_contract:p.semantic_contract,r15_derived_plan:p,actual_facts:facts,active_interpretation_version:p.active_interpretation.interpretation_version,source:source(designer,p),...(geometry_adoption.length?{geometry_adoption}:{}),...(endpointEvidence.length?{geometric_endpoint_adoption:endpointEvidence}:{}),...(regionEvidence.length?{checked_region_candidates:regionEvidence}:{})});
   if(independentReviewRequired&&(ctx.meter?.calls||0)>=limit)P.fail('BUDGET','独立语义审核尚未完成，已保存工作草稿，未发布动作');
   const proposalProof=[approvedHead?bailianDialogue.proposalHeadProof(approvedHead,facts):null,
    approvedEyes?bailianDialogue.proposalEyeProof(approvedEyes,facts):null].filter(Boolean);
   const proposalFailure=proposalProof.find(check=>!check.pass);
   if(proposalFailure)P.fail('EVIDENCE','当前曲线与已确认方案的动作或眼部保护范围不符',{
    check:proposalFailure,allowed_change:'Retain the accepted original head motion and honor the current explicit eyelid side, count and protection. Preserve other agreed parts.'});
   let reviewer,reviewSource,programCheck;
   const publicationBinding=Interpretation.publicationBinding(p,executed);
   if(programPublication){
    ctx.onPhase?.('检查身体与眼部曲线');
    programCheck=Publication.programReceipt(p,executed,parent);
   }
   if(independentReviewRequired){
   const reviewWork=sameBranchWork();
   const reviewDialogue=!isolated&&(bailianDialogue?bailianDialogue.reviewContext(activeDialogue):activeDialogue)||null;
   const input=require('./r15-review-input.cjs').deliveryOf(executed,{plan:p,parent,reviewPolicy}),reviewPayload={protocol:P.PROTOCOL,role:'independent_reviewer',semantic_review_policy:reviewPolicy,review_targets:Review.reviewTargets(p,input.evidence_catalog,reviewPolicy,{executed,parent}),dialogue_protocol:'migo-dialogue-3',conversation_decision:conversationDecision,active_interpretation:Interpretation.publicationBinding(p,executed),interpretation_changes:Delta.changes(p,parent),confirmed_user_facts:p.active_interpretation.confirmed_user_facts,event_policy:Events.POLICY,working_task:reviewWork?{original_commission:reviewWork.original_commission,user_turns:fork?semanticContext:reviewWork.user_turns,pending_question:reviewWork.pending_question||null,status:reviewWork.status}:null,current_input:text,dialogue_context:reviewDialogue,...(clarification?{clarification_context:clarificationView()}:{}),explicit_ui_selection:!!explicit,selected_parent:selected?{run_id:selected.record.run_id,version_id:selected.record.plan_version.version_id}:null,actual_parent:Delta.parentView(parent),intent_contract:p.semantic_contract,actual_result_facts:input.facts,deterministic_checks:input.checks,evidence_catalog:input.evidence_catalog,candidate_operation:p.operation};
   if(bailianDialogue&&Publication.requiresReview(publicationPolicy)){
    reviewPayload.candidate_review_scope='current_measured_product';
    if(require('./r15-draft-interface.cjs').usesPhaseClocks(p.draft_interface_policy))
     reviewPayload.boundary_event_contract=true;
   }
   if(executed.body.built.report.hardware_profile)reviewPayload.hardware_profile=executed.body.built.report.hardware_profile;
   if(executed.body.built.report.checks.reference_nod){
    const tasks=new Set(p.tasks.filter(task=>task.nod_curve_policy).map(task=>task.id));
    const observed=executed.facts.cycle_observations?.find(row=>row.part==='head')?.windows
     .filter(window=>tasks.has(window.task)&&window.status==='measured')
     .map(window=>({task:window.task,verified_nods:window.observed_cycles,interval_s:window.subject_interval_s}));
    if(observed?.length)reviewPayload.reference_nod_observation={profile:executed.body.built.report.checks.reference_nod.policy,
     physical_order:'raise_then_lower',observed};
   }
   if(bailianDialogue&&require('./r15-draft-interface.cjs').usesCalibratedReview(p.draft_interface_policy)){
    const calibrated=require('./r15-review-input.cjs').calibratedNodEvidence(reviewPayload);
    if(calibrated)reviewPayload.calibrated_nod_evidence=calibrated;
   }
   if(adoptedProposal)reviewPayload.approved_proposal={discussion:adoptedProposal,confirmation:text,program_observation:proposalProof};
   reviewPayload.event_timing_policy=p.event_timing_policy;
   if(p.software_dynamics_policy)reviewPayload.software_dynamics_policy=p.software_dynamics_policy;
   if(combined)reviewPayload.main_agent_policy=Main.POLICY;
   if(combined&&!experimental)reviewPayload.first_draft_policy=First.LEGACY_POLICY;
   ctx.onPhase?.('核对原话与实际动作');reviewer=await independentReview(reviewPayload,p,executed,parent,ctx,limit);
   reviewSource=source(reviewer,p);
   }
   X.check();
   const binding=Publication.assertChecked(p,executed,programCheck?.binding??publicationBinding,ctx.workingTask?.active_interpretation);
   const mainSource=source(designer,p);
   if(combined){
    mainSource.main_agent={policy:Main.POLICY,operation:conversationDecision.operation,
     ...(conversationReply!==designer?{operation_source:source(conversationReply,p)}:{})};
   }else if(resume){
    mainSource.conversation_decision={...resume.checkpoint.source,plan_sha256:p.sha256,normalization:p.normalization||[]};
    mainSource.resume_basis=resume.basis;
   }else mainSource.conversation_decision=source(conversationReply,p);
   mainSource.interpretation={binding:preparation.interpretationBinding,publication:binding};
   if(regionEvidence.length)mainSource.region_compilation={policy:Tools.REGION_COMPILATION_POLICY,candidates:regionEvidence};
   await persist({interpretation_receipt:{...binding,design:'CURRENT',measurements:'CURRENT',audit:'CURRENT'},status:'CHECKING'});
   if(programCheck)mainSource.program_check=programCheck;
   if(proposalProof.length)mainSource.approved_proposal_check=proposalProof;
   if(reviewer)mainSource.semantic_review={schema:reviewVersion,coverage:reviewer.coverage,verified_observations:reviewer.verified_observations,source:reviewSource,facts_sha256:V.hash(facts),deterministic_checks_sha256:V.hash(executed.audit),independent_context:true,...(reviewer.measurement_rounds?.length?{measurement_rounds:reviewer.measurement_rounds}:{}),...(reviewer.coverage_rounds?.length?{coverage_rounds:reviewer.coverage_rounds}:{})};
   const projectedHead=executed.body.adjustments.some(a=>a.rule===require('./r15-neck-projection.cjs').RULE);
   const reflow=executed.body.adjustments.some(a=>a.rule===require('./r15-semantic-reflow.cjs').RULE);
   const eyeTail=facts.parent_diff?.body_static_tail;
   X.check();
   Publication.assertChecked(p,executed,binding,ctx.workingTask?.active_interpretation);
   ctx.saveCandidatePreview?.(null);
   return{decision:'ready',input:text,spec:executed.body.built.spec,r12_plan:p,r12_source:mainSource,r15_facts:facts,
    ...(programCheck?{r15_program_check:programCheck}:{}),...(reviewer?{r15_review:reviewer.decision}:{}),eye_plan:executed.eye.plan,
    eye_source:{real_model:mainSource.real_model},message:reviewer?.decision.user_message||
     (eyeTail?'已保留原身体动作，在末尾保持姿势，为眼部动作留出时间。动作可以预览和下载。':
      reflow?'已重新衔接受影响的动作，实际曲线通过检查，可以预览和下载。':projectedHead?'头部组合姿态已调整到最接近的可行范围。动作已检查，可以预览和下载。':'动作已检查，可以预览和下载。'),
    r12_summary:{title:designer.decision.plan?.title||'新动作',duration_s:facts.duration_s,final_state:p.end==='hold'?'保持最终姿态':p.end_scope?.length?'部分部位保持最终姿势，其余恢复待机':'恢复待机',tasks:p.tasks.map(t=>({name:t.name,part:t.part,tool:t.tool,cycles:t.cycles||null})),changes:p.changes,logical_eye_only:true,semantic_review:reviewer?'independent_verified_with_curve_evidence':'program_verified_curves'},
    notes:[reviewer?'软件动作与逻辑眼部已核对，独立语义审核通过。':'软件动作与眼部曲线已核对。']};
  }catch(e){
   if(['CANCELLED','JOB_TIMEOUT'].includes(e.code))throw e;
   e=RegionFailure.record(e,regionFailures);
   if(ctx.saveCandidatePreview){
    const evidence=e.previewFailure||e;
    const candidate=evidence.previewCandidate||(p&&lastPrepared===p&&lastCompiled);
    const preview=candidate&&require('./preview.cjs').draft(ctx.jobId,candidate.body,candidate.eye);
    if(preview){
     const failures=Array.isArray(evidence.details?.checks)?evidence.details.checks:[];
     const requirements=new Map(p?.semantic_contract.requirements.map(r=>[r.id,r]));
     const checks=failures.map(row=>{
      const r=requirements.get(row.requirement_id);
      return {predicate:row.predicate,quote:r?.quote||row.quote,parts:r?.parts,status:row.status,
       value:r?.value,direction:r?.direction,actual:row.actual,message:row.message};
     });
     const eyeCheck=evidence.code==='R15_EYE_DESIGN'?evidence.details.actual_check:null;
     if(eyeCheck?.forbidden?.kind==='blink')checks.push({predicate:'open',parts:[eyeCheck.side+'_eye'],
      status:'violated',actual:{minimum_open:eyeCheck.range?.[0]}});
     ctx.saveCandidatePreview({preview,code:evidence.code,message:evidence.message,checks,
      window:evidence.code==='R15_EYE_WINDOW'?{interval_s:evidence.details?.actual_interval_s,
       available_end_s:evidence.details?.available_end_s,missing_s:evidence.details?.missing_s}:undefined});
    }
   }
   if(programPublication){
    const question=Capability.regionQuestion(e);
    if(question&&!Context.answeredQuestion(c,sameBranchWork(),question.decision.text))return publishQuestion(question);
   }
   const route=Feedback.classify(e),failed_requirements=Feedback.requirementsFor(e.details,p);
   if(programPublication&&e.details?.stage==='actual-curve-semantic-check')for(const r of failed_requirements){
    if(r.predicate==='arrival_target'&&r.origin==='user_explicit')failedArrivalTargets.set(r.id,r);
   }
   const draftInterface=preparation?.eventTimingPolicy?require('./r15-draft-interface.cjs'):null;
   const key=(combined&&Main.failureKey(e,failed_requirements))||draftInterface?.failureKey(e)||Feedback.progressKey(e,failed_requirements);
   let count=(seen.get(key)||0)+1;seen.set(key,count);
   if(preparation?.draftInterfacePolicy===draftInterface?.POLICY&&e.code==='R15_EYE_WINDOW'){
    const progress=Feedback.eyeWindowProgress(e.details,eyeFailureProgress);
    if(progress!==null)count=progress?1:2;
   }
   const allowed=route.retryable&&(designer||e.raw_content)&&count===1&&(ctx.meter?.calls||0)<limit;
   let assistance=null;
   if(!programPublication&&p&&allowed&&route.use_tools){
    assistance=Tools.autoAssist({prepared:p,compiled:lastCompiled,error:e,parent,maxCandidates:12,compile:checkedCompile});
    if(assistance.tool_calls.some(t=>t.name==='geometry'))rememberGeometry(p,assistance);
    if(assistance.tool_calls.length)await persist({tool_result:assistance,status:'DESIGNING'});
   }else if(!programPublication&&p&&allowed&&lastCompiled&&e.code==='R15_REVIEW'){
    assistance=Tools.reviewedDirectionAssist({prepared:p,compiled:lastCompiled,error:e,parent,compile:checkedCompile});
    if(assistance)await persist({tool_result:assistance,status:'DESIGNING'});
   }else if(!programPublication&&allowed&&draftInterface&&(e.code==='R15_FORMAT'||e.code==='R15_TOOL'&&draftInterface.usesActionShapes(preparation.draftInterfacePolicy))){
    assistance=draftInterface.directionRepairs(designer?.decision,e.details,preparation,Tools);
    if(assistance)await persist({tool_result:assistance,status:'DESIGNING'});
   }
   const full={code:e.code,message:e.message,...(programPublication&&e.stage?{stage:e.stage}:{}),repair_route:assistance?.repair_route||route,layer:route.layer,
    requirement_ids:e.details?.requirement_ids||failed_requirements.map(r=>r.id),failed_requirements,
    original_request:text,actual_evidence:e.details||null,allowed_change:p?.semantic_contract.edit_scope||null,
    must_preserve:'All confirmed user requirements, selected successful parent and untouched content',
    failed_candidate:designer?.decision||null,failed_raw_reply:e.raw_content||null,...(assistance?.tool_calls.length?{tool_assistance:assistance}:{})};
   ctx.afterDesignFeedback?.(full);
   if(e.code!=='R15_STALE')await persist({...(p||lastPrepared?{draft:p||lastPrepared}:designer?.decision?{unparsed_model_candidate:designer.decision}:{}),last_feedback:full,status:'RECOVERABLE_FAILURE'});
   e.repair_state={policy:'r15-root-cause-tool-repair-3',planning_attempts:attempt,total_calls:ctx.meter?.calls||0,max_calls:Number.isFinite(limit)?limit:null,identical_failure_repeated:count>1,tool_strategy_used:!!assistance?.tool_calls.length,exhausted:!allowed};
   if(!allowed)throw e;
   const isolatedRetry=independentCommission&&e.details?.stage==='independent_commission_isolation';
   if(isolatedRetry)history.length=0;
   const nextFeedback=isolatedRetry?{...full,failed_candidate:null,failed_raw_reply:null}:full;
   feedback=programPublication?Feedback.programFeedback(nextFeedback,{compact:true}):Feedback.wireFeedback(nextFeedback);
   if(bailianDialogue&&programPublication)require('./r15-bailian-create.cjs').targetedRepair(feedback);
   if(combined&&!programPublication)feedback=Main.feedbackView(feedback);
   history.push({role:'user',content:JSON.stringify(feedback)});
  }
 }
 P.fail('BUDGET','本次处理已停止，工作草稿已保留，未发布未核对动作');
}
module.exports={handle,explain,source,verifyReview,view};
