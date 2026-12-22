'use strict';
const crypto=require('crypto'),P=require('../backend/parts-agent.cjs');
const Memory=require('./dialogue-memory.cjs');
const Workflow=require('./advice-workflow.cjs');
const Tasks=require('./task-state.cjs');
const names={arms:'双臂',left_arm:'左臂',right_arm:'右臂',head:'头部',head_yaw:'左右转头部位',head_pitch:'俯仰部位',head_roll:'歪头部位',head_lift:'升降部位'},clone=x=>structuredClone(x),sha=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const draft=t=>/(?:拟|写|给|整理|提供|生成|转换|转成|转为|编写|帮我).{0,40}(?:需求语句|需求描述|创作指令|制作指令|提示词|动作口令|规范.{0,5}(?:指令|语句)|(?:粘贴|提交|发到|发送到).{0,15}创作|创作模式.{0,15}(?:语句|指令|用的话|提交|格式))/.test(t)||/(?:写|拟|设计|给我).{0,35}(?:完整中文|完整|规范)?指令/.test(t)&&!/(?:为什么|怎么回事)/.test(t);
function feasibility(t,agent){return /能不能|能否|可不可以|是否(?:能|可以|支持)|可以.{0,40}吗/.test(t)&&/动作|运动|生成|制作|先.+(?:再|然后)|同时/.test(t)&&agent.mentions(t).length>0;}
function latest(messages){return [...messages].reverse().find(m=>m.role==='assistant'&&m.answer?.topic==='动作方案建议')?.answer.motion_advice||null;}
function auditRequestedParameters(parsed){
 const ev=parsed.evidence||[],has=(field,pattern)=>ev.some(e=>(e.field===field||field.startsWith(e.field+'.'))&&pattern.test(e.quote));
 const need=(condition,field,pattern)=>{if(condition&&!has(field,pattern))throw Error('方案加入了原需求未明确给出的参数：'+field);};
 for(const [i,s]of parsed.spec.stages.entries())for(const [j,t]of s.tracks.entries()){
  const p='stages.'+i+'.tracks.'+j,a=t.action;
  if(a.kind==='source'){
   need(a.amplitude!==1,p+'.action.amplitude',/幅度[^，,；;]{0,20}\d+(?:\.\d+)?/);
   need(a.tempo!==1,p+'.action.tempo',/节奏[^，,；;]{0,20}\d+(?:\.\d+)?/);
   need(a.repeat!==1,p+'.action.repeat',/(?:重复|播放|做)[^，,；;]{0,12}(?:\d+|[一二两三四])/);
   need(a.repeat_mode==='continuous',p+'.action.repeat_mode',/主体连续|连续重复|中间不归位/);
   need(a.repeat_join_s!==.6,p+'.action.repeat_join_s',/(?:接缝|重复间隔).{0,12}\d+(?:\.\d+)?\s*秒/);
   need(a.amplitude_reference!==(P.catalog.find(s=>s.id===a.source_id)?.amplitude_reference_default||'mapping_neutral'),p+'.action.amplitude_reference',/参考位|source_start|configured_standby/);
  }
  need(t.hold.minimum_s>0,p+'.hold.minimum_s',/保持(?:至少)?.{0,8}(?:\d+(?:\.\d+)?|[一二两三四五六半])\s*秒/);
 }
}
function auditHeadSequence(original,parsed,agent){
 const start=original.indexOf('先');if(start<0||!/再|然后|接着/.test(original.slice(start))||/同时|并行|一边/.test(original))return;
 const all=agent.mentions(original);if(all.some(m=>!['M01','M02','M03','M04'].includes(m.source)))return;
 const required=original.slice(start).split(/[，,；;。]|(?=再|然后|接着)/).flatMap(c=>[...new Set(agent.mentions(c).sort((a,b)=>a.start-b.start).map(m=>m.source))]);
 if(required.length<2)return;
 const actual=parsed.spec.stages.flatMap(s=>[...new Set(s.tracks.map(t=>t.action.source_id).filter(Boolean))]);
 if(JSON.stringify(actual)!==JSON.stringify(required)||parsed.spec.stages.some(s=>s.tracks.some(t=>t.action.kind==='source'&&!t.part.startsWith('head'))))throw Error('核对方案与原需求的头部动作或顺序不一致，不能提供可执行指令。');
}
function serialise(parsed){
 if(parsed?.decision!=='ready'||parsed.spec?.schema_version!=='0.3.0')throw Error('没有已核对的部位方案。');
 const old=parsed.spec,patch={stages:[]},evidence=[],texts=[],ev=parsed.evidence||[],explicit=f=>f.split('.').reduce((o,k)=>o?.[k],parsed.patch)!==undefined&&ev.some(e=>(e.field===f||f.startsWith(e.field+'.'))&&/(?:\d+(?:\.\d+)?|[一二两三四五六半])\s*秒/.test(e.quote));
 const add=(field,quote)=>evidence.push({field,quote});
 for(const [i,s]of old.stages.entries()){
  const p='stages.'+i,stage={text:'',tracks:[]},segments=[];
  for(const [j,t]of s.tracks.entries()){
   const tp=p+'.tracks.'+j,a=t.action,action={kind:a.kind},words=[names[t.part]];
   if(a.kind==='source'){
    Object.assign(action,{source_id:a.source_id,amplitude:a.amplitude,tempo:a.tempo,repeat:a.repeat,repeat_mode:a.repeat_mode});
    words.push('使用'+a.source_id,'幅度'+a.amplitude+'倍','节奏'+a.tempo+'倍',(a.repeat_mode==='continuous'?'主体连续':'完整素材')+'播放'+a.repeat+'组');
    if(a.source_range.mode==='explicit'){action.source_range=clone(a.source_range);words.push('裁取'+a.source_range.start_s+'到'+a.source_range.end_s+'秒');}
    if(a.amplitude_reference!=='mapping_neutral'){action.amplitude_reference=a.amplitude_reference;words.push('幅度参考位'+a.amplitude_reference);}
    if(explicit(tp+'.action.repeat_join_s')||a.repeat_join_s!==.6){action.repeat_join_s=a.repeat_join_s;words.push('重复接缝'+a.repeat_join_s+'秒');}
   }else if(a.kind==='pose'){action.pose_id=a.pose_id;words.push('保持'+a.pose_id);}
   else words.push('继续保持上一姿态');
   const track={text:'',part:t.part,action};
   if(t.start_s!==0||explicit(tp+'.start_s')){track.start_s=t.start_s;words.push('延迟'+t.start_s+'秒开始连接');}
   if(explicit(tp+'.entry.duration_s')){track.entry={duration_s:t.entry.duration_s};words.push('入口连接'+t.entry.duration_s+'秒');}
   if(t.hold.minimum_s>0||explicit(tp+'.hold.minimum_s')){track.hold={mode:'stage_end',minimum_s:t.hold.minimum_s};words.push('到位后保持至少'+t.hold.minimum_s+'秒');}
   track.text=words.join('，');segments.push(track.text);stage.tracks.push(track);add(tp+'.part',track.text);add(tp+'.action',track.text);
   for(const k of ['start_s','entry','hold'])if(track[k]!==undefined)add(tp+'.'+k,track.text);
  }
  stage.text='第'+(i+1)+'阶段：'+segments.join('；同时');
  if(s.duration_s!==undefined){stage.duration_s=s.duration_s;const q='本阶段总时长'+s.duration_s+'秒';stage.text+='；'+q;add(p+'.duration_s',q);}
  else if(s.tail_hold_s>0||explicit(p+'.tail_hold_s')){stage.tail_hold_s=s.tail_hold_s;const q='本阶段结束后停顿'+s.tail_hold_s+'秒';stage.text+='；'+q;add(p+'.tail_hold_s',q);}
  patch.stages.push(stage);texts.push(stage.text+'。');
 }
 texts.push('最后统一回待机。');
 if(explicit('end_pose.transition_s')){patch.end_pose=clone(old.end_pose);const q='最后回待机连接'+old.end_pose.transition_s+'秒';texts.push(q+'。');add('end_pose',q);}
 if(old.duration.mode!=='derived'){patch.duration=clone(old.duration);const q='总时长'+old.duration.target_s+'秒，误差'+old.duration.tolerance_s+'秒';texts.push(q+'。');add('duration',q);}
 const request=texts.join('\n');if(request.length>1000)throw Error('这份制作指令超过当前1000字输入上限，请减少阶段或部位后再整理。');
 const decision={decision:'ready',message:'沿用对话中已核对的素材和编排；完整曲线检查将在生成时执行。',question:'',suggestions:[],patch,evidence},verified=P.validateDecision(decision,request);
 const expected=clone(old),actual=clone(verified.spec);for(const k of ['id','name','intent']){delete expected[k];delete actual[k];}
 if(!require('util').isDeepStrictEqual(expected,actual))throw Error('整理后的指令改变了方案参数，已停止提供创作指令。');
 return{request,decision,verified};
}
function answer(advice){const changes=advice.changes||[];return{topic:'动作方案建议',provider:'本地完整试算与检查',text:(changes.length?(advice.reference_binding?'已按本次要求修改，并完成曲线试算。以下列出修改前后的参数，尚未生成文件：\n':'规范化已完成。原参数无法全部通过检查；以下是经过试算的调整建议，尚未生成文件：\n')+changes.map(c=>'第'+c.stage+'阶段／'+(names[c.part]||c.part)+'：'+({amplitude:'幅度',tempo:'节奏',repeat:'重复组数',repeat_mode:'重复方式'}[c.parameter]||c.parameter)+c.before+(['amplitude','tempo'].includes(c.parameter)?'倍':c.parameter==='repeat'?'组':'')+' → '+c.after+(['amplitude','tempo'].includes(c.parameter)?'倍':c.parameter==='repeat'?'组':'')+'。').join('\n')+'\n\n仅调整上列字段，其他明确要求保留；必要时拆分组合轨道，使各部位分别控制。':'已整理好这份指令。')+(advice.reference_binding?'\n\n本次指代定位：'+advice.reference_binding.resolved+'。依据：'+advice.reference_binding.basis+'。':'')+'\n\n'+advice.summary+'\n最后收势：统一回待机，连接'+(advice.plan_version?.effective_spec.end_pose.transition_s??advice.canonical_decision.patch.end_pose?.transition_s??.8)+'秒。\n\n完整曲线离线试算：'+advice.curve_check+'，总时长'+advice.full_check.duration_s.toFixed(3)+'秒，最终回待机已检查。'+(advice.full_check.warning_count?'含'+advice.full_check.warning_count+'项检查提示，创作结果中可查看。':'')+(advice.plan_version?.changes?.length?'\n试算后的连接等差异：'+advice.plan_version.changes.map(c=>c.field+'：'+c.before+' → '+c.after).join('；'):'')+'\n\n可点击“带入创作模式”，或切换后发送“按上面方案生成”。将使用同一份方案，输出时核对动作曲线与本次试算一致。这里尚未保存可下载的新动作，也未进行真机验证。',followups:[],motion_advice:advice};}
async function reply(text,{messages=[],agent,planner=t=>P.parse(t),revisionParser,semanticIntent=null}={}){
 const state=Tasks.state(messages);
 if(require('../backend/trajectory-agent.cjs').requested(text))return require('../backend/trajectory-agent.cjs').advice(text);
 const Design=require('../backend/design-request.cjs'),designing=Design.requested(text)||Design.rough(text)||semanticIntent==='design';
 const explicitInstruction=require('../backend/instruction-reader.cjs').compile(text);
 if(Design.capability(text))return null;
 const entry=await require('./entry-advice.cjs').reply(text,{messages});if(entry)return entry;
 if(Tasks.futureRequest(text))return null; // Conversation wording is handled by the model, without invoking planning.
 const pending=[...messages].reverse().find(m=>m.role==='assistant')?.answer?.revision_pending;
 let pendingText=null;if(pending&&/^(?:第[一二两三四五六七八\d]+(?:个)?(?:阶段|段)|左手|右手|左臂|右臂|头部|[\d.]+倍)[。！!\s]*$/.test(text.trim())){pendingText=text;text=pending.text+'；'+(/^[\d.]+倍[。！!\s]*$/.test(text.trim())?'最终改为':'')+text;}
 const continuation=Memory.isContinuation(text,messages),freshRequest=Design.rough(text)||!continuation&&Memory.isRequest(text)&&(state.cancelled||state.awaitingNew||require('./conversation.cjs').isStandaloneRequest(text,agent));
 const parameterEdit=!freshRequest&&(Workflow.isParameterEdit(text)||semanticIntent==='revise')&&!!Memory.working(messages)&&!/(?:第一|第1)阶段[\s\S]*(?:第二|第2)阶段/.test(text);
 const wantsDraft=!!explicitInstruction||designing||semanticIntent==='rewrite'||parameterEdit||draft(text)||Memory.wantsRewrite(text,messages)||(messages.some(m=>m.parsed?.validation_error||m.result?.status==='REJECTED')&&/帮我.{0,8}(?:修好|改好|调整好)|让它.{0,6}(?:通过|能生成)|(?:修|改|调整)到.{0,8}(?:能生成|通过)/.test(text)),isFeasible=feasibility(text,agent);if(!wantsDraft&&!isFeasible)return null;
 if(state.awaitingNew&&!Memory.isRequest(text))return{topic:'等待新的动作描述',provider:'当前会话状态',text:'正在等你发送新的动作描述。请把这次想做的动作发来，我再整理和检查；不会自动继续上一份动作。',followups:[]};
 if(state.cancelled&&!Memory.isRequest(text))return{topic:'当前任务已取消',provider:'本地会话状态',text:'刚才的制作任务已取消，历史记录仍保留。请明确重新采用哪份方案，或描述一个新动作。',followups:[]};
 const source=explicitInstruction||Design.rough(text)||semanticIntent==='design'?{text,index:messages.length}:continuation?Memory.working([...messages,{role:'user',text}]):!parameterEdit&&Memory.isRequest(text)&&!Memory.directiveReference(text)?{text,index:messages.length}:Memory.working(messages);
 if(wantsDraft&&/第二阶段.{0,20}(?:改成|改为|想改).{0,20}(?:左右臂|双臂|两只手).{0,8}(?:都)?挥摆/.test(text))return{topic:'动作方案改写',provider:'本地改写范围核对',text:'你这条同时提出了“整理可提交指令”和“第二阶段改成左右臂都挥摆”。后者会改变原来“左臂保持”的动作内容，不能只重发旧指令。\n\n当前0.3支持左右臂分别使用W_LEFT和W_RIGHT。需要先明确：新增左臂的幅度、节奏和重复组数，是否与右臂相同？确认后应整理完整新方案再核对，不能把旧方案直接当成修改后方案。\n\n另外，中文动作名、登记别名和ID均可输入，不存在“必须英文ID、不能写中文名”的规则。',followups:[]};
 const cached=state.advice,cachedIndex=state.adviceIndex;
 const locked=/(?:其余|其他).{0,12}(?:不变|仍|保持)|(?:只|仅|单独).{0,20}(?:改|调|设|降)|(?:幅度|参数).{0,8}(?:不变|不能改|不要改)/.test(text);
 if(!parameterEdit&&!locked&&!state.newerEdit&&!pending&&wantsDraft&&cached?.version===2&&cached.full_check?.engine_sha256===require('../backend/advice-check.cjs').fingerprint()&&(!source||source.index<cachedIndex||source.text===cached.creative_request))return answer(cached);
 let design=null;let original=text;if(wantsDraft){if(!source)return{topic:'动作方案建议',provider:'本地需求定位',text:'可以帮你设计。先告诉我动作的用途或想表达的感觉，例如打招呼、开心回应或疑惑；时间、幅度、节奏可以暂时不填，我会说明设计选择并实际检查。',followups:[]};original=source.text;}
 const userOriginal=original;
 if(!parameterEdit&&(Design.rough(original)||designing||Design.unresolvedHand(original))){
  try{design=await Design.prepare(original,{contract:require('../backend/execution-context.cjs').current().requirementContract?.original_input===original?require('../backend/execution-context.cjs').current().requirementContract:undefined});if(design.question)return{topic:'动作设计',text:design.question,followups:[]};original=design.request;}catch(e){return{topic:'动作设计',text:'设计服务本次未完成：'+e.message+'。你的描述已经保留，不需要填写内部字段。',proposal_error:{code:e.code||'DESIGN_FAILED',message:e.message,details:e.details||null},followups:[]};}
 }
 const overlap=wantsDraft&&require('../backend/parts-policy.cjs').preflight(original);
 if(overlap)return{topic:'上文方案修正',provider:'本地上文与能力核对',text:'我能定位到你上文的需求：\n'+original+'\n\n需要修正的是“后一阶段提前开始”的时间关系，不是左右臂分开控制的能力。当前0.3支持不同部位异源并行，但同一通道不能同时由两个素材叠加控制。\n\n可选方向：\n1. 保持阶段顺序，M07结束后，头部和左臂保持实际末态，右臂播放W_RIGHT，最后回待机。这样会取消原要求的提前0.3秒。\n2. 重新安排为同阶段头部/左臂与右臂分别运动；右臂只分配一个素材，不能同时叠加M07和W_RIGHT。\n\n需要先确定你要的运动时间关系，我不会把两者说成完全等价，也不会凭空计算阶段时长。此处尚未生成或验证新的动作文件。',followups:['采用顺序方案，M07结束后再挥右手','我希望头部继续动，同时右手挥摆']};
 const previous=Workflow.findPrevious(messages,original);let parsed,c,changes=[],editFocus=null,referenceBinding=null;
 try{if(parameterEdit){const base=cached&&source.index<cachedIndex?(cached.plan_version?require('../backend/plan-version.cjs').effective(cached.plan_version):P.validateDecision(cached.canonical_decision,cached.creative_request).spec):Workflow.languageDraft(previous||await planner(original),original)?.draft_spec;if(!base)throw Error('尚无可核对的上文草案');const edited=await Workflow.reviseParameters(text,base,{parser:revisionParser,focus:pending?.focus||state.referenceFocus});if(edited.noChange)return{topic:'参数已符合要求',provider:'本地参数核对',text:'当前方案中的这些参数已经是你要求的数值，没有修改，也没有生成重复版本。',followups:[]};if(edited.blocked)return{topic:'修改方案参数',provider:'修改范围核对',text:edited.reason,followups:[],...(edited.pending?{revision_pending:{text,focus:edited.focus||null}}:{})};c=edited.canonical;changes=edited.changes;editFocus=edited.edit_focus;referenceBinding=edited.reference_binding;parsed=c.verified;}else parsed=design?.decision?P.validateDecision(design.decision,original):wantsDraft&&previous?(await Workflow.recoverSaved(previous,original)||await planner(original)):await planner(original);}catch(e){if(parameterEdit&&e.code)return{topic:'限定范围修改未通过',provider:'本地修改与检查',text:'已按你点名的修改范围核对，但修改后的方案未通过：'+e.message+'（'+e.code+'）。\n\n没有扩大到其他部位，也没有提供已通过的方案。需要结合这次检查结果另行调整，原方案仍保留。',proposal_error:Workflow.failure(e),followups:[]};return{topic:'动作方案建议',provider:'方案整理未完成',text:'这次没能完成方案解析或修改：'+e.message+'。\n\n你要的是修改后的可生成指令；当前还没有核对完成的版本，不能把原指令重发并称为已修好。上文需求仍保留。',followups:[]};}
 if(wantsDraft&&parsed.validation_error?.code==='INPUT_RANGE_LIMIT'){
  try{const repaired=Workflow.repair(parsed,original,text);if(repaired.canonical){c=repaired.canonical;changes=repaired.changes;parsed={...c.verified,input:c.request};}else if(repaired.reason)return{topic:'动作方案建议',provider:'本地修改建议',text:repaired.reason+'\n\n当前未提供声称已经通过的指令。',followups:[]};}
  catch(e){return{topic:'动作方案建议',provider:'本地修改与复检',text:'已定位到越限，但修改后的方案还有一项未通过：'+e.message+'。\n\n没有把这份方案标为可生成。需先解决该项，不能跳过检查。',proposal_error:Workflow.failure(e),followups:[]};}
 }
 if(parsed.decision!=='ready'){
  const f=parsed.validation_error,d=f?.details;let detail='';
  if(wantsDraft&&f&&/^MODEL_/.test(f.code))return{topic:'动作方案规范化',provider:'本地草案修复未完成',text:'这次还没有完成你要的规范化。问题在模型填写的方案字段或引用，不是让你去学习内部字段格式。已保留原始需求和失败草案，尚未提供可提交的指令。\n\n具体记录：'+f.message+'（'+f.code+'）。',proposal_parse:parsed,proposal_error:f,followups:[]};
  if(f?.code==='INPUT_RANGE_LIMIT'&&d)detail='\n\n真实范围检查：'+(d.stage_id||'')+' / '+(d.track_id||'')+' / '+d.id+'，请求范围['+d.min+', '+d.max+']，当前配置允许['+d.limit?.join(', ')+']。这项参数需要调整后重新核对；我不会把原参数偷偷缩小，再声称已保留原意。';
  return{topic:'动作方案建议',provider:'本地方案校验',text:(parsed.validation_error?'方案核对未通过：':'目前还不能确认这份需求可制作：')+parsed.message+(parsed.question?'\n\n'+parsed.question:'')+detail+'\n\n中文动作名、登记别名和素材编号都可使用，引用格式错误不表示必须改用英文ID。没有生成动作，也没有提供声称已验证可执行的创作指令。',followups:[],...(f?{proposal_parse:parsed,proposal_error:{code:f.code,message:f.message,details:f.details||null}}:{})};
 }
 try{if(!c){require('../backend/request-coverage.cjs').audit(original,parsed.spec);if(design)Design.audit(userOriginal,parsed.spec);auditHeadSequence(original,parsed,agent);auditRequestedParameters(parsed);c=serialise(parsed);}}catch(e){return{topic:'动作方案建议',provider:'本地方案校验',text:'没有提供创作指令：'+e.message+'\n\n尚未完成核对，不能称为已验证。',proposal_error:{code:e.code||'ADVICE_COVERAGE',message:e.message,details:e.details||null},followups:[]};}
 if(design?.requirement_contract){c.verified.requirement_contract=design.requirement_contract;c.verified.design_proposal=design;}
 let checked;try{checked=Workflow.fullCheck(c);}catch(e){checked={pass:false,failure:Workflow.failure(e)};}
 const trialHistory=[{status:checked.pass?checked.status:'REJECTED',failure:checked.failure||null}];
 if(!parameterEdit&&!locked&&!checked.pass&&changes.length){try{const next=Workflow.coupledFallback(c,checked,changes);if(next){c=next.canonical;changes=next.changes;checked=next.checked;trialHistory.push({status:checked.pass?checked.status:'REJECTED',failure:checked.failure||null});}}catch(e){checked={pass:false,failure:Workflow.failure(e)};}}
 if(!checked.pass)return{topic:'动作方案建议',provider:'本地完整曲线检查',text:'方案字段已解析，但实际曲线试算未通过：'+checked.failure.message+'\n\n检查代码：'+checked.failure.code+'。这份方案没有标为可生成；仅格式正确不足以保证生成成功。',proposal_error:checked.failure,followups:[]};
 let coverage;try{coverage=require('../backend/request-coverage.cjs').audit(original,checked.spec,{schedule:require('../backend/runtime-v03/check-spec.cjs').check(checked.spec)});if(design)require('../backend/request-coverage.cjs').audit(userOriginal,checked.spec,{schedule:require('../backend/runtime-v03/check-spec.cjs').check(checked.spec)});}catch(e){return{topic:'需求与实际曲线核对',provider:'动作覆盖与时间检查',text:e.message+'\n本次没有提供已通过的创作方案。若完整素材时长不足以持续运动，需要明确重复组数；不会把停止后的姿态保持算作继续运动。',proposal_error:{code:e.code,message:e.message,details:e.details},followups:[]};}
 const version=require('../backend/plan-version.cjs').create({requested:c.verified.spec,effective:checked.spec,parent:cached?.plan_version||null,check:{status:checked.status,motion_sha256:checked.motion_sha256},repair:checked.repair,requirements:design?.requirement_contract||null,provenance:design?.choices||null});
 if(version.changes.length){
  try{const effectiveCanonical=Workflow.render(checked.spec),recheck=Workflow.fullCheck(effectiveCanonical);if(!recheck.pass||recheck.motion_sha256!==checked.motion_sha256)throw Error('有效方案转写后曲线与试算不一致');c=effectiveCanonical;}
  catch(e){return{topic:'有效方案保存未完成',provider:'本地方案复检',text:e.message+'；没有提供可交付方案。',followups:[],proposal_error:Workflow.failure(e)};}
 }
 const summary=checked.spec.stages.map((s,i)=>'第'+(i+1)+'阶段：'+s.tracks.map(t=>{const id=t.action.source_id||t.action.pose_id,source=P.catalog.find(x=>x.id===id),pose=P.poses.find(x=>x.id===id);return names[t.part]+' '+(id?(source?.aliases?.[0]||pose?.name||id)+'（'+id+'）':'沿用保持')+(coverage.delayed_parallel?'，第'+t.start_s+'秒开始进入动作，素材主体从第'+Number((t.start_s+t.entry.duration_s).toFixed(3))+'秒开始':'');}).join('＋')).join('\n');
 const output=answer({version:2,plan_version:version,requirement_contract:design?.requirement_contract||null,design_proposal:design,edit_focus:editFocus,reference_binding:referenceBinding,original_request:original,creative_request:c.request,canonical_decision:c.decision,definition_sha256:sha(c.verified.spec),definition_status:'PASS',curve_check:checked.status,expected_duration_s:checked.duration_s,summary,changes,trial_history:trialHistory,full_check:{status:checked.status,duration_s:checked.duration_s,motion_sha256:checked.motion_sha256,engine_sha256:checked.engine_sha256,checked_at:checked.checked_at,final_standby:checked.final_standby,warning_count:checked.warnings?.length||0,hardware_validated:false}});
 if(design){output.motion_advice.original_request=userOriginal;output.text='我按你的描述设计了一版。设计选择与默认值：\n'+design.assumptions.join('\n')+'\n\n'+output.text;}return output;
}
function checkedAnswer(c,checked,{original,parent=null,changes=[]}={}){
 const version=require('../backend/plan-version.cjs').create({requested:c.verified.spec,effective:checked.spec,parent,check:{status:checked.status,motion_sha256:checked.motion_sha256},repair:checked.repair});
 if(version.changes.length)c=Workflow.render(checked.spec);
 return answer({version:2,plan_version:version,original_request:original,creative_request:c.request,canonical_decision:c.decision,definition_sha256:sha(c.verified.spec),definition_status:'PASS',curve_check:checked.status,expected_duration_s:checked.duration_s,summary:c.request,changes,full_check:{status:checked.status,duration_s:checked.duration_s,motion_sha256:checked.motion_sha256,engine_sha256:checked.engine_sha256,checked_at:checked.checked_at,final_standby:checked.final_standby,warning_count:checked.warnings?.length||0,hardware_validated:false}});
}
function handoff(text,messages){
 const reference=/^(?:请)?(?:按|按照|用|使用|照|就用)(?:刚才|上面|这个|上一条|你(?:刚才)?(?:给|提供)的)(?:的)?(?:已核对的)?(?:方案|指令)(?:来)?(?:生成|制作)(?:一个)?(?:动作)?[。！!\s]*$/.test(text);
 const state=Tasks.state(messages);if(reference&&(state.cancelled||state.awaitingNew||state.newerEdit))throw Error(state.awaitingNew?'当前正在等待新的动作需求；请发送完整需求，或明确粘贴要重新采用的旧指令。':state.cancelled?'这项任务已取消，不能继续生成旧方案。请重新明确完整需求。':'旧方案之后还有新的修改要求，尚未完成重新核对；不能把旧卡当作修改后的结果。');
 const m=reference?[...messages].reverse().find(m=>m.role==='assistant'&&m.answer?.motion_advice):[...messages].reverse().find(m=>m.role==='assistant'&&m.answer?.motion_advice?.creative_request===text);if(!m)return null;
 const working=Memory.working(messages);if(reference&&working&&working.index>messages.indexOf(m)&&working.text!==m.answer.motion_advice.creative_request)return null;
 const advice=m.answer.motion_advice;if(advice.definition_status!=='PASS'||advice.version!==2||!['PASS','PASS_WITH_WARNINGS'].includes(advice.curve_check)||!advice.full_check?.final_standby)throw Error('这条旧建议尚未完成完整曲线检查，请在对话模式重新核对后生成。');
 if(advice.full_check.engine_sha256!==require('../backend/advice-check.cjs').fingerprint())throw Error('程序或素材已更新，请重新核对这份建议。');
 const request=advice.creative_request,verified=P.validateDecision(advice.canonical_decision,request);if(sha(verified.spec)!==advice.definition_sha256)throw Error('对话建议与已核对方案不一致，请重新整理指令。');
 if(advice.plan_version){verified.spec=require('../backend/plan-version.cjs').effective(advice.plan_version);verified.schedule=P.partSchedule((verified.spec.schema_version==='0.4.0'?require('../backend/runtime-v04/compiler.cjs'):require('../backend/runtime-v03/check-spec.cjs')).check(verified.spec));}
 return{...verified,...(advice.plan_version?{plan_version:structuredClone(advice.plan_version)}:{}),input:request,...(advice.requirement_contract?{requirement_contract:structuredClone(advice.requirement_contract)}:{}),advice_parent_message_id:m.id,advice_verification:structuredClone(advice.full_check),advice_changes:structuredClone(advice.changes||[]),design_proposal:advice.design_proposal?structuredClone(advice.design_proposal):null,entry_trials:advice.entry_trials||null,parser:{provider:'本地已完成试算的对话方案'},notes:[...verified.notes,'本方案由当前对话中的完整试算结果带入，未由模型再次改写；生成时复检并核对实际曲线哈希。']};
}
module.exports={checkedAnswer,reply,handoff,serialise,feasibility,draft};
