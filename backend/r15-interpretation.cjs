'use strict';

const V=require('./plan-version.cjs');
const POLICY='r15-active-interpretation-1';
const clone=structuredClone;
const fail=(message,details)=>{throw Object.assign(Error(message),{code:'R15_INTERPRETATION',stage:'active-interpretation',details});};
const numeric=['cycles','cycles_delta','blink_count','hold','starts_at','starts_at_event','ends_at','moving_duration','continues_after','total_duration'];
const valueKey=r=>V.hash(Object.fromEntries(Object.entries(r).filter(([k])=>!['id','quote','source_turn_id','parent_version_id','origin'].includes(k))));
const comparison=['tempo_slower','tempo_faster','amplitude_smaller','amplitude_larger','preserve_body','preserve_eyes','preserve_eye_relations','preserve_duration','preserve_unselected','cycles_delta'];
const ledgerHistory=['superseded_requirements','revoked_requirements'];

// Compatibility for an existing closed hand-side question. Only literal
// answers to that closed question are materialized. This is not a parser of
// requests, movement, targets or general Chinese replies.
function sideFromResolution(resolution){
 const question=resolution?.question??'';
 const namedArms=/(?:左手|左臂).*?(?:右手|右臂)|(?:右手|右臂).*?(?:左手|左臂)/u.test(question);
 const options=/哪(?:一)?[边侧]的(?:手臂|胳膊|臂)\s*[：:]\s*(?:左[边侧]\s*(?:[、，,]|还是|或(?:者)?)\s*右[边侧]|右[边侧]\s*(?:[、，,]|还是|或(?:者)?)\s*左[边侧])/u.test(question);
 if(!namedArms&&!options)return null;
 const answer=/^\s*([左右])(?:手(?:臂)?|臂)?\s*[。.!！]?\s*$/u.exec(resolution.answer?.text||'');
 return answer?{id:'clarified_part:'+resolution.answer.id,kind:'clarified_part',part:answer[1]==='左'?'left_arm':'right_arm',source_turn_id:resolution.answer.id,source_text:resolution.answer.text,question:resolution.question}:null;
}

function binding(c,work,currentTurn,text,context,parent){
 const turns=[...context,{id:currentTurn,text}];
 for(const t of turns){
  const actual=(c.messages||[]).find(m=>m.role==='user'&&m.id===t.id);
  if(!actual||actual.text!==t.text)fail('活动解释必须引用实际保存的用户轮次。',{turn_id:t.id});
 }
 const turnIds=new Set(turns.map(t=>t.id));
 const known=work?.clarification_resolutions?.at(-1);
 const side=turnIds.has(known?.answer?.id)?sideFromResolution(known):null;
 const selected=parent?{run_id:parent.record.run_id,version_id:parent.record.plan_version.version_id,body_sha256:parent.record.output_sha256}:null;
 const prior=work?.active_interpretation;
 const taskId=work?.id||'turn:'+currentTurn,epoch=work?.task_epoch||1;
 const facts=[...turns.map(t=>({kind:'user_message',source_turn_id:t.id,text_sha256:V.hash(t.text)})),...(side?[side]:[]),...(selected?[{kind:'selected_parent',...selected}]:[])];
 const sameParent=prior?.parent_version?.version_id===selected?.version_id;
 // A successful creation has no parent. Its output may be legitimately
 // chosen next, but an expressly selected historical branch must not be
 // fused with the abandoned branch's current unpublished draft.
 const matchesPublishedParent=!!selected&&work?.published_run_id===selected.run_id;
 const hasPrior=prior?.task_id===taskId&&prior.task_epoch===epoch&&(sameParent||matchesPublishedParent);
 return {policy:POLICY,task_id:taskId,task_epoch:epoch,current_turn_id:currentTurn,
  original_turn_ids:turns.map(t=>t.id),confirmed_user_facts:facts,parent_version:selected,
  prior_version:prior?.task_id===taskId?prior.interpretation_version:0,
  prior:hasPrior?prior:null,
  prior_requirements:hasPrior?verifiedRequirements(prior,work.draft):[]};
}
function verifiedRequirements(state,draft){
 const rows=draft?.semantic_contract?.requirements;
 if(!rows||V.hash(rows)!==state.requirement_set_sha256)fail('活动解释引用的需求记录已变化。',{interpretation_version:state.interpretation_version});
 return rows;
}

function boundQuote(r,text,context,b){
 const source=require('./r15-contract.cjs').source(text,r.quote,context,r.source_turn_id);
 return {...source,turn_id:source.turn_id==='current'?b.current_turn_id:source.turn_id};
}
function literalEvidence(r,source,{spokenCounts,text,context,currentTurnId,groupOrigin,relativeTransactions,roundTripEdits=false}){
 const quote=source.quote;
 if(roundTripEdits&&r.predicate==='cycles_delta'&&r.unit==='count'){
  const whole=source.turn_id===currentTurnId?text:context.find(t=>t.id===source.turn_id)?.text;
  const from=whole===undefined?0:source.start,to=whole===undefined?quote.length:source.end;
  return require('./r15-count-transaction.cjs').signedCounts(whole??quote)
   .some(n=>n.delta===r.value&&n.start>=from&&n.end<=to);
 }
 if(relativeTransactions&&r.predicate==='cycles_delta'&&r.unit==='count'&&source.turn_id===currentTurnId){
  const delta=require('./r15-count-transaction.cjs').signedCount(text);
  if(delta)return r.value===delta.delta&&delta.start>=source.start&&delta.end<=source.end;
 }
 if(groupOrigin&&r.predicate==='starts_at'&&r.unit==='seconds'&&r.value===0&&!r.scope&&
    r.parts?.length===1&&require('./r15-timeline-normalization.cjs').hasGroupStart(quote,r.parts[0]))return true;
 if(r.predicate==='starts_at_event'&&r.value===0&&r.scope?.from?.offset_s===undefined)return true;
 if(r.predicate==='blink_count'&&r.value===0)return /不(?:要|许|能)?眨|禁止眨|保持[^，。；]*睁/.test(quote);
 if(!spokenCounts&&r.unit==='count'&&r.value===1&&/一下/.test(quote))return true;
 // A shortened quote must not hide ordinal or approximate wording outside
 // that quote. Still require the literal itself to be inside the cited span.
 const wholeTurn=spokenCounts&&r.unit==='count'?
  source.turn_id===currentTurnId?text:context.find(t=>t.id===source.turn_id)?.text:null;
 const literals=require('./r15-independent-acceptance.cjs').literals(wholeTurn??quote,{spokenCounts});
 return literals.some(l=>l.unit===r.unit&&Math.abs(l.value-Math.abs(r.value))<1e-7&&
  (wholeTurn===null||wholeTurn===undefined||l.start>=source.start&&l.end<=source.end));
}
function explicitNumeric(r,source,options){
 return r.origin==='user_explicit'&&numeric.includes(r.predicate)&&Number.isFinite(r.value)&&(options.modelIntent||literalEvidence(r,source,options));
}

function numericDiagnostics(contract,{text,context,binding:b,spokenCounts,groupOrigin,relativeTransactions,roundTripEdits=false,modelIntent=false}){
 if(modelIntent||!Array.isArray(contract?.requirements))return [];
 return contract.requirements.flatMap((r,i)=>{
  if(r?.origin!=='user_explicit'||!numeric.includes(r.predicate)||!Number.isFinite(r.value)||
   !['seconds','count'].includes(r.unit)||typeof r.quote!=='string')return [];
  let source;
  try{source=boundQuote(r,text,context,b);}catch(e){if(e.code==='R15_QUOTE')return [];throw e;}
  if(explicitNumeric(r,source,{spokenCounts,text,context,currentTurnId:b.current_turn_id,groupOrigin,relativeTransactions,roundTripEdits}))return [];
  return [{code:'INTERPRETATION',path:'intent_contract.requirements['+i+'].value',requirement_id:r.id,
   predicate:r.predicate,actual_value:r.value,unit:r.unit,source,message:'该数值缺少同值同单位的用户原话。',
   allowed_fix:'Quote the user-specified value and bind it to the correct subject and event. If the number is a design parameter, leave it only in the task and express the actual user goal or region without that time/count lock. Preserve every other requirement.'}];
 });
}

function validateAndTrack(k,{text,context,parent,binding:b,spokenCounts=false,groupOrigin=false,programRequirements=false,relativeTransactions=false,roundTripEdits=false,normalization=[],modelIntent=false,stableRetryIdentity=false}){
 if(b?.policy!==POLICY)fail('缺少当前解释的任务身份。');
 const side=b.confirmed_user_facts.find(x=>x.kind==='clarified_part');
 const currentAnswer=side?.source_turn_id===b.current_turn_id;
 const prior=b.prior,original=new Map((b.prior_requirements||[]).map(r=>[r.id,r]));
 const origByMeaning=new Map([...original.values()].map(r=>[valueKey(r),r.id]));
 const previousMeanings=new Map();
 if(stableRetryIdentity)for(const r of original.values()){
  const key=valueKey(r),matches=previousMeanings.get(key)??[];
  matches.push(r);previousMeanings.set(key,matches);
 }
 const inherited=new Map((parent?.r12Plan.semantic_contract?.requirements||[]).map(r=>[r.id,r]));
 const entries=[],seen=new Set(),active=[],retired=new Set();
 const numericContext={spokenCounts,text,context,currentTurnId:b.current_turn_id,groupOrigin,relativeTransactions,roundTripEdits,modelIntent};

 for(const r of k.requirements){
  if(r.origin==='inherited'){
   active.push(r);entries.push({requirement_id:r.id,authority:'verified_parent',parent_version_id:r.parent_version_id});continue;
  }
  let evidence=boundQuote(r,text,context,b);
  const isPureSide=evidence.turn_id===side?.source_turn_id;
  if(isPureSide&&(r.region||r.predicate==='target'||numeric.includes(r.predicate)||r.predicate==='forbidden_region')){
   fail('左右短答只确认部位，不能作为区域、位置或数值要求的来源。',{requirement_id:r.id,source:evidence,confirmed:side});
  }
  if(isPureSide&&['direction','arrival_target'].includes(r.predicate)){
   const originalTurn=context[0];
   if(!originalTurn)fail('左右回答缺少实际原委托。',{requirement_id:r.id});
   r.quote=originalTurn.text;r.source_turn_id=originalTurn.id;
   evidence=boundQuote(r,text,context,b);
  }
  if(currentAnswer&&isPureSide&&r.parts.some(p=>['left_arm','right_arm'].includes(p)&&p!==side.part)&&
   ['moves','direction','arrival_target','in_region','target','cycles','moving_duration','continues_after'].includes(r.predicate)&&r.origin!=='system_design'){
   fail('动作部位与已确认的用户回答冲突。',{requirement_id:r.id,actual:r.parts,confirmed:side});
  }
  if(r.origin==='user_explicit'&&numeric.includes(r.predicate)&&!explicitNumeric(r,evidence,numericContext)){
   fail('明确锁定的数字缺少用户原话中的同值同单位证据。',{requirement_id:r.id,predicate:r.predicate,actual:r.value,unit:r.unit,source:evidence,allowed_change:'Use real user wording for locked values. Keep inferred or designer-selected numbers in the plan, without a user lock.'});
  }
  if(r.origin==='system_design'&&(numeric.includes(r.predicate)||['forbidden_region','stationary'].includes(r.predicate))){
   fail('设计自由参数只能放在动作方案，不能另行增加验收锁。',{requirement_id:r.id,predicate:r.predicate});
  }
  if(k.operation==='create'&&comparison.includes(r.predicate)){
   fail('新建动作不能与不存在的父版本比较。绝对的风格或小幅度作为定性目标保留。',{requirement_id:r.id,predicate:r.predicate});
  }
  const retiredEarlier=[...(prior?.superseded_requirements||[]),...(prior?.revoked_requirements||[])].find(h=>
   h.requirement&&valueKey(h.requirement)===valueKey(r)&&h.authorization!=='machine_interpretation_revision_requires_independent_confirmation');
  if(retiredEarlier&&(evidence.turn_id!==b.current_turn_id||retiredEarlier.source?.turn_id===evidence.turn_id)){
   fail('历史已替换的数值或限制不能回到活动解释；恢复需要新的真实用户要求。',{requirement_id:r.id,source:evidence,retirement:retiredEarlier});
  }
  const meaning=valueKey(r);
  const available=stableRetryIdentity?(previousMeanings.get(meaning)??[]).filter(old=>!seen.has(old.id)&&
   old.origin===r.origin&&!(programRequirements&&inherited.has(old.id))):[];
  const sameSource=available.filter(old=>old.quote===r.quote&&old.source_turn_id===r.source_turn_id);
  const priorId=stableRetryIdentity?(available.find(old=>old.id===r.id)??sameSource[0]??
   (available.length===1?available[0]:null))?.id:origByMeaning.get(meaning);
  const previousId=programRequirements&&inherited.has(priorId)?undefined:priorId;
  const distinct=stableRetryIdentity?V.hash({meaning,authored_id:r.id,source:evidence}):meaning;
  const canonicalId=previousId||(original.has(r.id)?'requirement_'+distinct.slice(0,16):r.id);
  if(seen.has(canonicalId))fail('活动解释包含重复需求身份。',{requirement_id:canonicalId});
  r.id=canonicalId;seen.add(canonicalId);active.push(r);
  entries.push({requirement_id:r.id,authority:explicitNumeric(r,evidence,numericContext)?(modelIntent?'model_bound_user_value':'user_value_with_verbatim_witness'):'revisable_model_interpretation',source:evidence,semantic_entailment:'independent_review_required'});
 }
 if(currentAnswer&&!active.some(r=>r.parts.includes(side.part)&&['moves','direction','arrival_target'].includes(r.predicate))){
  fail('未将用户已确认的部位用于原动作委托。',{confirmed:side});
 }

 const superseded=[...(prior?.superseded_requirements||[])],revoked=[...(prior?.revoked_requirements||[])];
 for(const update of k.superseded_requirements||[]){
  const old=inherited.get(update.id)||original.get(update.id);
  if(!old)fail('替换或撤销必须引用实际父版或当前解释中的已有要求。',{requirement_id:update.id});
  const evidence=boundQuote(update,text,context,b);
  if(evidence.turn_id!==b.current_turn_id||currentAnswer)fail('历史原文或单纯左右短答不能授权解除已有要求。',{requirement_id:update.id,source:evidence});
  if(active.some(r=>r.id===old.id))fail('已撤销或替换的要求不能仍作为当前要求。',{requirement_id:old.id});
  const proof=relativeTransactions&&parent&&old.predicate==='cycles'&&normalization.find(log=>
   log.rule===require('./r15-count-transaction.cjs').SIGNED_POLICY&&log.retired_requirement_ids?.includes(old.id)&&
   log.measured_before===old.value&&log.parent_version_id===parent.record.plan_version.version_id&&log.source===text);
  const relativeReplacement=proof&&active.find(r=>r.origin==='user_explicit'&&r.predicate==='cycles_delta'&&
   r.value===proof.delta&&r.tasks?.length===1&&r.tasks[0]===proof.task&&
   entries.find(e=>e.requirement_id===r.id)?.source?.turn_id===b.current_turn_id);
  const replacement=relativeReplacement||active.find(n=>n.origin==='user_explicit'&&n.predicate===old.predicate&&valueKey(n)!==valueKey(old)&&n.parts.some(p=>old.parts.includes(p))&&
    (!old.tasks?.length||n.tasks?.some(t=>old.tasks.includes(t)))&&entries.find(e=>e.requirement_id===n.id)?.source?.turn_id===b.current_turn_id);
  if(!modelIntent&&numeric.includes(old.predicate)&&!replacement&&!literalEvidence(old,evidence,numericContext)){
   fail('原话缺少该数值要求的替换或撤销依据。',{requirement_id:old.id,source:evidence,original_value:old.value,unit:old.unit});
  }
  // A replacement value has evidence from this very turn. Pure cancellation
  // and other semantic substitutions still require independent agreement.
  const proposed={requirement_id:old.id,requirement:old,source:evidence,reason:update.reason,authorization:'current_user_words_require_independent_confirmation'};
  const history=replacement?superseded:revoked;
  if(!history.some(h=>h.requirement_id===old.id&&h.source?.turn_id===evidence.turn_id))history.push(proposed);
  retired.add(old.id);
 }
 for(const r of original.values()){
  if(retired.has(r.id)||active.some(n=>n.id===r.id||valueKey(n)===valueKey(r))||r.origin==='inherited')continue;
  const oldEvidence=prior.requirement_sources.find(x=>x.requirement_id===r.id);
  const protectedValue=oldEvidence?.authority==='user_value_with_verbatim_witness'&&
   (modelIntent||!roundTripEdits||r.predicate!=='cycles_delta'||literalEvidence(r,oldEvidence.source,numericContext));
  if(protectedValue){
   const replacement=active.find(n=>n.origin==='user_explicit'&&n.predicate===r.predicate&&n.parts.some(p=>r.parts.includes(p))&&(!r.tasks?.length||n.tasks?.some(t=>r.tasks.includes(t)))&&
    entries.find(e=>e.requirement_id===n.id)?.source?.turn_id===b.current_turn_id);
   const oldEarlier=oldEvidence.source.turn_id!==b.current_turn_id;
   if(!replacement||!oldEarlier)fail('已引用真实明确数值的要求不能因重试被删除或改写。需要本轮的替换或撤销依据。',{requirement_id:r.id,prior:r,source:oldEvidence.source});
   superseded.push({requirement_id:r.id,requirement:r,source:entries.find(e=>e.requirement_id===replacement.id).source,replaced_by:replacement.id,authorization:'current_user_words_require_independent_confirmation'});
  }else{
   superseded.push({requirement_id:r.id,requirement:r,source:oldEvidence?.source||null,reason:'Mutable machine interpretation revised; user source is unchanged.',authorization:'machine_interpretation_revision_requires_independent_confirmation'});
  }
 }
 const state={policy:POLICY,task_id:b.task_id,task_epoch:b.task_epoch,original_turn_ids:b.original_turn_ids,confirmed_user_facts:b.confirmed_user_facts,
  parent_version:b.parent_version,active_requirements:active.map(r=>r.id),requirement_set_sha256:V.hash(active),requirement_sources:entries,
  superseded_requirements:superseded,revoked_requirements:revoked,interpretation_source:'designer_proposal_bound_to_actual_user_turns',interpretation_status:'CANDIDATE'};
 const identity=V.hash(state);
 if(prior?.interpretation_sha256===identity)return prior;
 return {...state,preceding_version:b.prior_version||null,interpretation_version:b.prior_version+1,interpretation_sha256:identity,
  obsolete_artifacts:prior?{interpretation_version:prior.interpretation_version,design:'STALE',measurements:'STALE',audit:'STALE'}:null};
}

function publicationBinding(p,result){
 const i=p.active_interpretation;
 return {task_id:i.task_id,task_epoch:i.task_epoch,interpretation_version:i.interpretation_version,interpretation_sha256:i.interpretation_sha256,
  parent_version_id:p.parent?.version_id||null,plan_sha256:p.sha256,body_sha256:result.facts.body_sha256,eye_sha256:result.facts.eye_sha256};
}

// This locally issued decision basis belongs to the motion record, not a credential.
function revisionBasisView({authorization,...fields}){
 return authorization===undefined?fields:{...fields,revision_basis:authorization};
}

function changesForReview(i,eventTimingPolicy){
 const changes=ledgerHistory.flatMap(k=>i[k].map((r,index)=>({ref:k+'/'+index,kind:k,...r})));
 if(!require('./r15-event-timing.cjs').usesCompactProtocol(eventTimingPolicy))return changes;
 return changes.map(revisionBasisView);
}
module.exports={POLICY,binding,numericDiagnostics,validateAndTrack,publicationBinding,changesForReview,revisionBasisView,sideFromResolution};
