'use strict';

const {isDeepStrictEqual}=require('node:util');
const V=require('./plan-version.cjs');
const I=require('./r15-interpretation.cjs');

function changes(plan,parent){
 const state=plan.active_interpretation;
 if(!state)return [];
 const list=I.changesForReview(state,plan.event_timing_policy);
 const previous=parent?.r12Plan.active_interpretation;
 if(!previous)return list;
 const signature=({ref,...change})=>V.hash(change);
 const sealed=new Set(I.changesForReview(previous,plan.event_timing_policy).map(signature));
 const priorRequirements=parent.r12Plan.semantic_contract.requirements;
 const turns=new Set([state.original_turn_ids.at(-1)]);
 const scoped=require('./r15-draft-interface.cjs').usesEventBindings(plan.draft_interface_policy);
 const substituted=change=>V.hash([change.kind,change.requirement_id,change.requirement,change.revision_basis]);
 const current=new Set(scoped?list.filter(c=>turns.has(c.source?.turn_id)&&
  ['superseded_requirements','revoked_requirements'].includes(c.kind)&&
  priorRequirements.some(r=>r.id===c.requirement_id&&V.hash(r)===V.hash(c.requirement))).map(substituted):[]);
 const transactionOnly=require('./r15-dialogue.cjs').transactionOnly;
 return list.filter(change=>{
  if(sealed.has(signature(change)))return false;
  if(!turns.has(change.source?.turn_id)&&current.has(substituted(change)))return false;
  const expired=change.revision_basis==='machine_interpretation_revision_requires_independent_confirmation'&&
   !turns.has(change.source?.turn_id)&&transactionOnly.has(change.requirement?.predicate)&&
   priorRequirements.some(r=>V.hash(r)===V.hash(change.requirement));
  return !expired;
 });
}

function unchangedMovement(requirement,hard,parent){
 if(!parent||requirement.origin!=='inherited'||!requirement.parts?.length||
    !parent.r12Plan.semantic_contract.requirements.some(r=>r.id===requirement.id))return false;
 const diff=hard.facts.parent_diff;
 const protectedChannels=hard.audit.rows.find(r=>r.requirement_id==='edit_scope.eye_channels'&&r.status==='satisfied')?.actual.channels||[];
 return requirement.parts.every(part=>{
  if(['head','left_arm','right_arm'].includes(part))return diff?.body_byte_identical===true;
  if(diff?.eye_byte_identical)return true;
  const sides=part==='eyes'?['left','right']:part==='left_eye'?['left']:part==='right_eye'?['right']:[];
  return sides.length>0&&sides.every(side=>['open','x','y'].every(axis=>
   protectedChannels.some(r=>r.id==='logic.'+side+'.'+axis&&r.preserved)));
 });
}

function scope(targets,{plan,executed,parent,includeVerified}){
 const currentChanges=new Set(changes(plan,parent).map(c=>c.ref));
 return targets.filter(t=>t.kind!=='revision'||currentChanges.has(t.ref)).flatMap(t=>{
  const requirement=plan.semantic_contract.requirements.find(r=>r.id===t.ref);
  const measured=t.kind==='measurement'||t.kind==='movement_meaning'&&executed&&unchangedMovement(requirement,executed,parent);
  if(!measured)return [t];
  return includeVerified?[{...t,kind:'measurement',authority:'program_verified'}]:[];
 });
}

function parentView(parent){
 if(!parent)return null;
 const p=parent.r12Plan;
 return {run_id:parent.record.run_id,version_id:parent.record.plan_version.version_id,
  body_sha256:parent.record.output_sha256,eye_sha256:parent.manifest.eye.output_sha256,
  duration_s:parent.motion.Meta.Duration,original_input:p.original_input};
}

function currentSource(plan,source){
 return Boolean(source?.quote&&source.turn_id===plan.active_interpretation.original_turn_ids.at(-1)&&
  Number.isInteger(source.start)&&Number.isInteger(source.end)&&source.start>=0&&
  plan.original_input.slice(source.start,source.end)===source.quote);
}

function bindDraftRevision(change,{plan,executed,catalog}){
 const prior=change.requirement;
 if(change.kind!=='superseded_requirements'||
    change.revision_basis!=='machine_interpretation_revision_requires_independent_confirmation'||
    prior?.origin!=='user_explicit'||prior.quote!==change.source?.quote||
    !currentSource(plan,change.source)||executed?.audit?.pass!==true||
    executed.audit.mechanical?.pass!==true)return null;
 const {id:priorId,...meaning}=prior;
 const replacements=plan.semantic_contract.requirements.filter(({id,...requirement})=>
  id!==priorId&&isDeepStrictEqual(requirement,meaning)&&
  plan.active_interpretation.requirement_sources.some(row=>row.requirement_id===id&&
   row.authority==='revisable_model_interpretation'&&isDeepStrictEqual(row.source,change.source)));
 if(replacements.length!==1)return null;
 const replacement=replacements[0],ref='measurement/'+replacement.id;
 const measured=catalog.some(entry=>entry.ref===ref&&entry.kind==='predicate_result'&&
  entry.trusted_measurement&&entry.value.requirement_id===replacement.id&&entry.value.status==='satisfied');
 const actual=executed.audit.rows.some(row=>row.requirement_id===replacement.id&&
  row.predicate===replacement.predicate&&row.status==='satisfied'&&row.actual!=null);
 if(!measured||!actual)return null;
 return {kind:'same_turn_draft_revision',prior_requirement_id:priorId,requirement_id:replacement.id,
  source_turn_id:change.source.turn_id,measurement_ref:ref};
}

function isCurrentDraftCorrection(change,{plan,executed,parent}){
 return plan.operation==='create'&&!plan.parent&&!parent&&!plan.active_interpretation.parent_version&&
  change.kind==='superseded_requirements'&&
  change.revision_basis==='machine_interpretation_revision_requires_independent_confirmation'&&
  change.requirement?.origin==='user_explicit'&&change.requirement.quote===change.source?.quote&&currentSource(plan,change.source)&&
  executed?.audit?.pass===true&&executed.audit.mechanical?.pass===true;
}

function bindCurrentDraftCorrection(change,{plan,executed,parent,catalog}){
 if(!isCurrentDraftCorrection(change,{plan,executed,parent}))return null;
 const prior=change.requirement,state=plan.active_interpretation;
 const {id:priorId,...meaning}=prior;
 const sourceIds=new Set(state.requirement_sources.filter(row=>isDeepStrictEqual(row.source,change.source))
  .map(row=>row.requirement_id));
 const sorted=values=>[...(values||[])].sort();
 const active=plan.semantic_contract.requirements.filter(requirement=>
  requirement.id!==priorId&&sourceIds.has(requirement.id)&&requirement.origin==='user_explicit'&&
  isDeepStrictEqual(sorted(requirement.parts),sorted(prior.parts))).flatMap(requirement=>{
   const ref='measurement/'+requirement.id;
   const row=executed.audit.rows.find(check=>check.requirement_id===requirement.id&&
    check.predicate===requirement.predicate&&check.status==='satisfied'&&check.actual!=null);
   const trusted=catalog.some(entry=>entry.ref===ref&&entry.kind==='predicate_result'&&
    entry.trusted_measurement&&entry.value.requirement_id===requirement.id&&entry.value.status==='satisfied');
   return row&&trusted?[{requirement,ref,actual:row.actual}]:[];
  });
 let matches=active.filter(({requirement:{id,...current}})=>isDeepStrictEqual(current,meaning));
 if(!matches.length&&['cycles','blink_count'].includes(prior.predicate)&&prior.unit==='count'&&prior.tasks?.length>1){
  // A retired aggregate count can be corrected into measured per-task counts.
  // The independent reviewer still judges which interpretation the user asked for.
  const split=prior.tasks.map(task=>active.filter(({requirement:r})=>r.predicate===prior.predicate&&
   r.unit===prior.unit&&r.tasks?.length===1&&r.tasks[0]===task&&isDeepStrictEqual(r.scope,prior.scope)));
  if(new Set(prior.tasks).size===prior.tasks.length&&split.every(rows=>rows.length===1))matches=split.flat();
 }
 const anchor=prior.scope?.from;
 if(!matches.length&&prior.predicate==='starts_at_event'&&prior.unit==='seconds'&&prior.value===0&&
    prior.tasks?.length===1&&anchor?.task&&anchor.event&&(anchor.offset_s??0)===0&&!prior.scope.to){
  matches=active.filter(({requirement:r,actual})=>r.predicate==='before'&&
   isDeepStrictEqual(r.tasks,[anchor.task])&&isDeepStrictEqual(r.other_tasks,prior.tasks)&&
   r.first_event===anchor.event&&Number.isFinite(actual.first_end_s)&&Number.isFinite(actual.second_start_s)&&
   Math.abs(actual.first_end_s-actual.second_start_s)<1e-6);
 }
 if(!matches.length)return null;
 const measurement_refs=matches.map(row=>row.ref);
 return {kind:'current_draft_correction',prior_requirement_id:priorId,
  requirement_ids:matches.map(row=>row.requirement.id),source_turn_id:change.source.turn_id,
  measurement_ref:measurement_refs[0],measurement_refs};
}

function currentDraftObservations(change,{plan,executed,parent,catalog}){
 if(!isCurrentDraftCorrection(change,{plan,executed,parent}))return [];
 const expand=parts=>(parts||[]).flatMap(part=>part==='eyes'?['left_eye','right_eye']:part==='arms'?['left_arm','right_arm']:[part]);
 const affected=new Set(expand(change.requirement.parts));
 const within=parts=>parts.length>0&&parts.every(part=>affected.has(part));
 const sources=plan.active_interpretation.requirement_sources;
 const measured=new Set(plan.semantic_contract.requirements.filter(r=>r.origin==='user_explicit'&&
  within(expand(r.parts))&&sources.some(source=>source.requirement_id===r.id&&isDeepStrictEqual(source.source,change.source)))
  .filter(r=>executed.audit.rows.some(row=>row.requirement_id===r.id&&row.status==='satisfied'&&row.actual!=null))
  .map(r=>'measurement/'+r.id));
 const observed=new Set();
 for(const part of affected){
  if(['head','left_arm','right_arm'].includes(part))observed.add('body/'+part);
  if(['left_eye','right_eye'].includes(part))observed.add('eyes/'+part.split('_')[0]);
  if(change.requirement.predicate==='cycles')observed.add('cycles/'+part);
 }
 for(const event of executed.facts?.action_timeline?.events||[])
  if(event.task_id&&within(expand([event.part])))observed.add('event/'+event.id);
 return catalog.filter(entry=>entry.trusted_measurement&&(measured.has(entry.ref)||observed.has(entry.ref))).map(entry=>entry.ref);
}

function bindRevision(change,{plan,executed,parent,catalog,bindEyeRevocation=false,bindScalarHold=false}){
 const revoked=bindEyeRevocation&&change.kind==='revoked_requirements';
 if(!parent?.r12Plan.semantic_contract||plan.parent?.version_id!==parent.record.plan_version.version_id||
    executed?.facts?.parent_diff?.parent_version_id!==plan.parent.version_id||
    !revoked&&change.kind!=='superseded_requirements')return null;
 const state=plan.active_interpretation;
 const currentSource=source=>!!source?.quote&&source.turn_id===state.original_turn_ids.at(-1)&&
  plan.original_input.slice(source.start,source.end)===source.quote;
 const old=parent.r12Plan.semantic_contract.requirements.find(r=>r.id===change.requirement_id);
 const Interface=require('./r15-draft-interface.cjs');
 const hold=bindScalarHold&&old?.predicate==='hold'&&old.unit==='seconds'&&old.tasks?.length>0;
 if(revoked&&(!Interface.usesCompactEyeDraft(plan.draft_interface_policy)||old?.predicate!=='open'))return null;
 if((revoked||hold)&&(change.revision_basis!=='current_user_words_require_independent_confirmation'||!currentSource(change.source)||
    plan.parent.run_id!==parent.record.run_id||plan.parent.body_sha256!==parent.record.output_sha256||
    executed.audit.pass!==true||executed.audit.mechanical.pass!==true||
    plan.semantic_contract.requirements.some(r=>r.id===old.id)))return null;
 const endpoint=old?.predicate==='final_state'&&Interface.usesEventBindings(plan.draft_interface_policy);
 const relative=old?.predicate==='cycles'&&Interface.usesMeasuredEdits(plan.draft_interface_policy);
 if(!old||(!revoked&&!hold&&!endpoint&&!relative&&!['blink_count','eye_direction'].includes(old.predicate))||V.hash(old)!==V.hash(change.requirement))return null;
 const {sameSlot,replacesOpenWithBlink}=require('./r15-eye-scope.cjs');
 const sameBodyScope=r=>V.hash([...r.parts].sort())===V.hash([...old.parts].sort())&&
  V.hash([r.scope??null,[...(r.tasks||[])].sort()])===V.hash([old.scope??null,[...(old.tasks||[])].sort()]);
 const replacements=plan.semantic_contract.requirements.filter(r=>r.origin==='user_explicit'&&r.id!==old.id&&
  (revoked?replacesOpenWithBlink(old,r,plan.eye_edit_channels||[],plan.normalization):
   hold?r.predicate==='hold'&&r.unit===old.unit&&r.value!==old.value&&sameBodyScope(r):
   relative?r.predicate==='cycles_delta'&&
    plan.normalization.some(n=>n.rule===require('./r15-count-transaction.cjs').SIGNED_POLICY&&n.after.requirement.quote===r.quote&&
     n.measured_before===old.value&&n.delta===r.value&&r.tasks?.includes(n.task)&&old.parts.length===1&&old.parts[0]===r.parts[0]):
   endpoint?r.predicate==='final_state'&&r.state!==old.state&&V.hash([...r.parts].sort())===V.hash([...old.parts].sort())&&
   V.hash([r.scope??null,r.tasks??[]])===V.hash([old.scope??null,old.tasks??[]]):
   sameSlot(old,r,Interface.usesCompactEyeDraft(plan.draft_interface_policy)?plan.normalization:[])&&(r.value!==old.value||r.direction!==old.direction))&&
  state.requirement_sources.some(s=>s.requirement_id===r.id&&s.source?.turn_id===change.source?.turn_id&&
   (!revoked&&!hold||currentSource(s.source))));
 if(replacements.length!==1)return null;
 const r=replacements[0],ref='measurement/'+r.id;
 const measured=catalog.find(e=>e.ref===ref&&e.kind==='predicate_result'&&e.trusted_measurement&&e.value.status==='satisfied');
 const after=executed.audit.rows.find(e=>e.requirement_id===r.id&&e.predicate===r.predicate&&e.status==='satisfied');
 if(!measured||!after?.actual||parent.r12Plan.semantic_check_policy!=='r15-curve-check-5')return null;
 const before=JSON.parse(parent.read('r12-check.json')).rows.find(e=>
  e.requirement_id===old.id&&e.predicate===old.predicate&&e.status==='satisfied');
 if(!before?.actual)return null;
 return {parent_version_id:plan.parent.version_id,prior_requirement_id:old.id,requirement_id:r.id,
  measurement_ref:ref,before:before.actual,after:after.actual,
  ...(revoked?{kind:'open_to_blink',source_turn_id:change.source.turn_id}:{})};
}

const STYLE_GUIDANCE='先判断动作是否大致实现原话。若方向、部位、动作、次数、明确时间、末态及保护范围都成立，且只剩“可以更轻快、更自然”之类的完成度意见，给 pass，维持各项完整核对，并在 user_message 里说可以怎样继续改。原话所要求的风格完全没有体现、明确要求被违反、或者关键证据不足时，仍须报告具体问题。';

function guide(payload,fields,linked=false,{implicitFreeDirection=false,bindMeasuredDirections=false}={}){
 return [
  '你是独立的Migo语义验收角色。判断本轮用户想要什么，和实际结果或对选中父版的实际变化是否一致。阅读用户原话、确认过的上下文和证据，检查遗漏、误解、越权、错误方向和时间、无依据硬锁。',
  'deterministic_checks 是程序已经从实际曲线计算的证据，程序负责验证和封存。模型无需逐项抄写测量、已接受的历史更改或未变的部位。眼部按实际到位和保持区间，整组结束点是单独事实。几何方向用分轴 FK，向上和向外不同。',
  '程序会把已测的头部方向轴、眼部事件和当前次数差绑定到对应判断；只需用原话核对方向、差值和未修改的范围。不要重抄目录编号。',
   '有 review_targets 才在 intent_checks 给对应判断。revision 用实际更改证据说明是否符合本轮原话；movement_meaning/meaning 对照实际运动和原话；arm_motion 必须用实际 fk/task。'+
    (bindMeasuredDirections?'对照原话与实际位移，确认匹配时无需再抄目标已列出的 required_directions。原话里的方向若有遗漏，指出遗漏或给出需要核对的方向。':
     'directions 表达原话对该手的所有方向。'+(implicitFreeDirection?'原话没要求方向时 directions 可省略，仍须说明实测动作如何实现语义。若原话有方向但草稿遗漏，必须补上方向或报告遗漏。':'无方向时填 []。'))+'普通未指定参数可自由设计。',
  STYLE_GUIDANCE,
  '若原话还有遗漏、违反或证据不足，用 revise 或 insufficient，issues 逐字引用用户原话并关联已有证据；必要时在 measurements 请求缺失的客观测量。通过时 issues 和 measurements 均为空。evidence_refs 可省略；只有需要说明证据时才引用实际目录 ID。严格校验仍由程序完成。',
  ...(linked?['revision 的 bound_evidence 已由程序绑定实际测量。对此给出 ref、verdict、basis 即可，无需再复制 evidence_refs。没有 bound_evidence 的判断仍应引用相关证据。']:[]),
  ...(payload.review_feedback?['根据 review_feedback 补齐真实待判断项或使用补测结果，保持有效判断，已测项目无须重列。']:[]),
  '只输出 JSON。字段定义：'+JSON.stringify(fields)
 ].join('\n');
}

module.exports={changes,scope,parentView,guide,bindRevision,bindDraftRevision,bindCurrentDraftCorrection,currentDraftObservations,STYLE_GUIDANCE};
