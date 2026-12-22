'use strict';
// This is recoverable work, not an ArtifactStore version or a successful parent.
const crypto=require('crypto');
const ACTIVE=new Set(['WAITING_USER','DESIGNING','CHECKING','RECOVERABLE_FAILURE']);
// Publishing a file completes one operation, not the user's conversation or
// commission. Keep its source turns for subsequent edits and explanations until
// a verified new commission replaces it. Cancelled work is not continued.
const CONTINUABLE=new Set([...ACTIVE,'COMPLETED']);
const copy=x=>x===undefined?undefined:structuredClone(x),now=()=>new Date().toISOString();
function current(c){return c.working_task||null;}
function fresh(c,user){return{schema:'migo-working-task-2',id:crypto.randomUUID(),task_epoch:(current(c)?.task_epoch||0)+1,original_commission:user.text,user_turns:[{id:user.id,text:user.text}],confirmed:[],constraints:[],design_choices:[],parent_run_id:c.taskStore?.selected_eye_run?.run_id||null,tool_results:[],feedback_history:[],decision_history:[],created_at:now()};}
function begin(c,message,user){const old=current(c);message.working_task_before=old?copy(old):null;const w=old&&CONTINUABLE.has(old.status)?old:fresh(c,user);if(!w.user_turns.some(t=>t.id===user.id))w.user_turns.push({id:user.id,text:user.text});w.status='DESIGNING';w.last_message_id=message.id;w.updated_at=now();c.working_task=w;}
function append(w,key,item){if(item===undefined||item===null)return;w[key]??=[];w[key].push({...copy(item),recorded_at:now()});}
function recordPatch(w,patch={}){if(!w)return null;const p=copy(patch);
 if(p.active_interpretation&&w.active_interpretation?.interpretation_sha256!==p.active_interpretation.interpretation_sha256){
  if(w.active_interpretation)append(w,'interpretation_history',{...w.active_interpretation,interpretation_status:'SUPERSEDED',artifacts:'STALE'});
  w.interpretation_receipt=null;
 }
 if(p.tool_result)append(w,'tool_results',p.tool_result);if(p.last_feedback)append(w,'feedback_history',{feedback:p.last_feedback});if(p.decision)append(w,'decision_history',{decision:p.decision});delete p.tool_result;delete p.decision;delete p.transition;
 if(p.design_resume)p.design_resume.owner_message_id=w.last_message_id;
 Object.assign(w,p);w.updated_at=now();return w;}
function record(c,message,patch){const w=current(c);if(!w||w.last_message_id!==message.id)return null;return recordPatch(w,patch);}
function resolveQuestion(c,message,decision,options={}){
 const w=current(c),before=message.working_task_before;if(!w||decision.action!=='design'||!['create','modify'].includes(decision.operation)||!w.pending_question||!before?.pending_question)return;
 const user=c.messages.find(m=>m.id===options.userMessageId&&m.role==='user')||c.messages.filter(m=>m.role==='user'&&w.user_turns.some(t=>t.id===m.id)).at(-1);
 if(!user||before.user_turns?.some(t=>t.id===user.id))return;
 const resolution={question:w.pending_question,answer:{id:user.id,text:user.text},dialogue_decision:copy(decision),
  ...(w.pending_choice_kind?{choice_kind:w.pending_choice_kind}:{}),
  ...(w.pending_capability_evidence?{capability_evidence:w.pending_capability_evidence}:{}),
  status:'MODEL_READY_TO_DESIGN',semantic_proof:false};
 append(w,'clarification_resolutions',resolution);
 clearQuestion(w);
 w.updated_at=now();
}
function clearQuestion(w){
 w.pending_question=null;
 delete w.pending_choice_kind;
 delete w.pending_capability_evidence;
}

function creationTurns(c,user){
 const previous=c.messages.slice(0,c.messages.findIndex(m=>m.id===user.id));
 const boundary=previous.findLastIndex(m=>m.role==='assistant'&&
  (m.result?.run_id||m.draft_parsed?.r12_plan?.operation==='modify'||m.parsed?.r12_plan?.operation==='modify'));
 return boundary<0?[]:previous.slice(boundary+1).filter(m=>m.role==='user').map(m=>({id:m.id,text:m.text}));
}

function applyDecision(c,message,decision={},options={}){
 const w=current(c);
 if(!w||w.last_message_id!==message.id)return {applied:false,reason:'stale_working_task_owner'};
 append(w,'decision_history',{decision,validated_new_commission:options.validatedNewCommission===true});
 const relation=decision.task_relation||decision.relation,before=message.working_task_before;
 const user=c.messages.find(m=>m.id===options.userMessageId&&m.role==='user')||
  c.messages.findLast(m=>m.role==='user'&&w.user_turns.some(t=>t.id===m.id));
 const pending=!!before?.pending_question;
 const closedChoice=pending&&(require('../backend/r15-interpretation.cjs').sideFromResolution({question:before.pending_question,answer:user})||
  require('../backend/r15-capability-dialogue.cjs').shortPermissionReply(before.pending_choice_kind,user?.text)==='accept');
 const explicitNew=['new','new_commission'].includes(relation)&&options.validatedNewCommission===true&&
  !closedChoice&&(!pending||user?.text.trim().length>8||options.explicitlyAbandonsPending);
 const creating=decision.action==='design'&&decision.operation==='create';
 const startsAfterOtherMotion=creating&&!!(before?.published_run_id||before?.draft?.operation==='modify'||before?.active_interpretation?.parent_version);
 const redundantDefaultReturn=creating&&options.supersedePendingQuestion?.kind==='equivalent_default_return'&&
  before.pending_choice_kind==='reference'&&user?.text===before.original_commission&&
  options.supersedePendingQuestion.question===before.pending_question;
 if(!explicitNew&&pending&&(decision.operation==='modify'||redundantDefaultReturn)&&options.supersedePendingQuestion){
  append(w,'superseded_questions',{question:w.pending_question,by_user_turn_id:user?.id,...options.supersedePendingQuestion});
  clearQuestion(w);
 }else if(!explicitNew)resolveQuestion(c,message,decision,options);
 if(!explicitNew&&!startsAfterOtherMotion)return {applied:true,transition:'continue',task_id:w.id};

 if(!user)throw Object.assign(Error('新委托缺少真实用户轮次'),{code:'R15_SOURCE'});
 const referenced=new Set(options.referencedTurnIds||[]);
 const turns=explicitNew?w.user_turns.filter(t=>referenced.has(t.id)):creationTurns(c,user);
 c.working_task_history??=[];
 c.working_task_history.push({...copy(before||w),status:'SUPERSEDED',superseded_at:now()});
 const next=fresh(c,turns[0]||user);
 next.user_turns=[...turns.filter(t=>t.id!==user.id),{id:user.id,text:user.text}];
 if(creating)next.parent_run_id=null;
 if(!explicitNew){
  const ids=new Set(next.user_turns.map(t=>t.id));
  next.clarification_resolutions=copy((w.clarification_resolutions||[]).filter(r=>ids.has(r.answer?.id)));
 }
 next.last_message_id=message.id;
 next.status='DESIGNING';
 next.transition={from_task_id:w.id,kind:'new_commission',verified:explicitNew,at:now()};
 c.working_task=next;
 return {applied:true,transition:'new_commission',task_id:next.id};
}
function update(c,message){const w=current(c);if(!w||w.last_message_id!==message.id)return;const p=message.parsed,op=p?.r12_plan?.operation||p?.dialogue_action;
 if(op==='explain'||op==='answer'){const before=message.working_task_before;if(before){c.working_task=copy(before);append(c.working_task,'dialogue_history',{kind:'explanation',message_id:message.id});c.working_task.updated_at=now();}else c.working_task=null;return;}
 if(message.task_cancelled||message.status==='cancelled'||op==='cancel'||message.turn_decision?.primary==='cancel'){w.status='CANCELLED';clearQuestion(w);}
 else if(message.status==='error'){
  const failure=message.failure_fact||{code:message.error_code,message:message.error};
  if(w.status==='RECOVERABLE_FAILURE'&&require('node:util').isDeepStrictEqual(w.last_feedback,failure))return;
  recordPatch(w,{status:'RECOVERABLE_FAILURE',last_feedback:failure});
 }
 else if(p?.decision==='clarify'){
  clearQuestion(w);
  w.status='WAITING_USER';
  w.pending_question=p.question;
  const kind=Object.hasOwn(p,'clarification_choice_kind')?p.clarification_choice_kind:p.r12_plan?.model_candidate?.choice_kind;
  if(kind)w.pending_choice_kind=kind;
  if(p.capability_evidence)w.pending_capability_evidence=copy(p.capability_evidence);
 }
 else if(message.result&&['PASS','PASS_WITH_WARNINGS'].includes(message.result.status)){w.status='COMPLETED';w.published_run_id=message.result.run_id;clearQuestion(w);w.last_feedback=null;if(w.active_interpretation)w.active_interpretation.interpretation_status='VERIFIED';}
 else if(p?.decision==='ready'){w.status='CHECKING';w.draft=p.r12_plan;}
 // Never infer a new commission from plan.operation=create or model task_relation.
 if(p?.r12_plan?.semantic_contract){w.constraints=copy(p.r12_plan.semantic_contract.requirements);w.confirmed=copy(p.r12_plan.active_interpretation?.confirmed_user_facts||[]);w.design_choices=copy(p.r12_plan.semantic_contract.design_freedom);const ids=new Set(w.constraints.map(r=>r.source_turn_id).filter(id=>id&&id!=='current'));for(const id of ids)if(!w.user_turns.some(t=>t.id===id)){const u=c.messages.find(m=>m.id===id&&m.role==='user');if(!u)throw Object.assign(Error('动作要求引用的工作轮次不存在'),{code:'R15_SOURCE'});w.user_turns.push({id:u.id,text:u.text});}}
 w.updated_at=now();
}
function context(c){const w=current(c);if(!w||!CONTINUABLE.has(w.status))return null;const turns=w.user_turns.map(t=>{const actual=c.messages.find(m=>m.id===t.id&&m.role==='user');if(!actual||actual.text!==t.text)throw Object.assign(Error('工作任务来源与会话不一致'),{code:'R15_SOURCE'});return{id:t.id,text:t.text};});return{...copy(w),user_turns:turns,rule:'Commission context is retained after a successful publication for natural follow-up edits, short replies and explanations. This record is not an ArtifactStore parent: use the separately verified real selected version. A first create may complete a previously clarified commission; only a separately verified new commission changes task identity. Explanations preserve pending questions; solver results and feedback remain available after a recoverable failure.'};}
module.exports={current,begin,update,context,ACTIVE,CONTINUABLE,recordPatch,record,applyDecision};
