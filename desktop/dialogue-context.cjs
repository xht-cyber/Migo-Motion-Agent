'use strict';
// Allow-listed, bounded evidence only. Never serialize raw records, check files,
// model responses, curve arrays or credentials into the dialogue request.
const MAX_CONTEXT=24000;
function clean(value,max=1000){
 let s=String(value??'');
 s=s.replace(/Bearer\s+\S+/gi,'Bearer [隐藏]').replace(/\bsk-[a-z0-9_-]{8,}/gi,'[密钥已隐藏]')
  .replace(/((?:api[_ -]?key|access[_ -]?token|authorization|password|密钥|密码)\s*["']?\s*[:=：]\s*["']?)[^\s,，;；}"']+/gi,'$1[隐藏]')
  .replace(/(?:file:\/\/\/)?[a-z]:[\\/][^\r\n，。；;<>"']+/gi,'[本机路径已隐藏]')
  .replace(/\\\\[^\s，。；;<>"']+/g,'[网络路径已隐藏]')
  .replace(/https?:\/\/[^\s<>"']+/gi,'[网址已隐藏]')
  .replace(/\b(?:Curves|Segments|Vertices|Weights)\b\s*["']?\s*:\s*\[[\s\S]*/gi,'[曲线或模型数据未发送]')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
 return s.length>max?s.slice(0,max)+'…[已截短]':s;
}
function number(v){return Number.isFinite(v)?v:undefined;}
function pick(o,keys){const r={};for(const k of keys)if(o?.[k]!==undefined){const v=o[k];if(typeof v==='number'&&Number.isFinite(v)||typeof v==='boolean')r[k]=v;else if(typeof v==='string')r[k]=clean(v,160);}return r;}
function action(a){if(!a)return undefined;const r=pick(a,['kind','source_id','pose_id','tempo','repeat','repeat_mode','repeat_join_s','amplitude_reference']);if(typeof a.amplitude==='number')r.amplitude=number(a.amplitude);else if(a.amplitude&&typeof a.amplitude==='object')r.amplitude=pick(a.amplitude,['right_arm','left_arm','head_yaw','head_pitch','head_roll','head_lift']);if(a.source_range)r.source_range=pick(a.source_range,['mode','start_s','end_s']);return r;}
function specSummary(s){
 if(!s||typeof s!=='object')return null;
 return{schema_version:clean(s.schema_version,20),stages:(s.stages||[]).slice(0,8).map((stage,i)=>{
  const r={stage:i+1,...action(stage),...pick(stage,['duration_s','tail_hold_s'])};
  if(Array.isArray(stage.tracks))r.tracks=stage.tracks.slice(0,8).map((t,j)=>({track:j+1,...pick(t,['part','start_s']),action:action(t.action),entry:pick(t.entry,['duration_s']),settle:pick(t.settle,['duration_s']),hold:pick(t.hold,['mode','minimum_s'])}));
  return r;
 }),end_pose:pick(s.end_pose,['mode','pose_id','transition_s']),transition:pick(s.transition,['duration_s']),duration:pick(s.duration,['mode','target_s','tolerance_s'])};
}
function timeline(r){
 const rows=r?.schedule?.stages;
 if(Array.isArray(rows))return rows.slice(0,8).map((s,i)=>({stage:i+1,...pick(s,['start_s','end_s']),tracks:(s.tracks||[]).slice(0,8).map(t=>({...pick(t,['part','kind','source_id','source_name']),...Object.fromEntries(['entry','content','settle','hold'].filter(k=>Array.isArray(t[k])).map(k=>[k,t[k].slice(0,2).map(number)]))}))}));
 return(r?.sequence?.timeline||[]).slice(0,25).map(t=>pick(t,['kind','stage_index','start_s','end_s']));
}
function warning(w){return typeof w==='string'?clean(w,240):pick(w,['code','message','reason','channel','channel_id']);}
const failureCode=f=>f?.code||'';const failurePhase=c=>c==='INPUT_RANGE_LIMIT'?'source_input_range_check':/^MODEL_/.test(c)?'language_plan_validation':/SEAM_DYNAMICS|OUTPUT_CHECK_FAILED/.test(c)?'curve_generation_or_check':null;
function facts(m,id){
 const p=m.parsed||m.answer?.proposal_parse,r=m.result,failed=m.answer?.proposal_error||p?.validation_error||r?.status==='REJECTED'&&r||m.error&&{code:m.error_code,message:m.error};
 let state=failed?'FAILED':r&&['PASS','PASS_WITH_WARNINGS'].includes(r.status)?'GENERATED':p?.decision==='ready'?'PLAN_ONLY':p?.decision==='clarify'?'NEEDS_CLARIFICATION':p?.decision==='unsupported'?'UNSUPPORTED':'UNKNOWN';
 const f={id,state,request:clean(m.request,900),status:clean(r?.status||p?.decision||m.status,40),generation_performed:!!r,exported_new_motion:state==='GENERATED',hardware_verified:false};
 if(failed){f.failure_fact=require('../backend/failure-fact.cjs').fromMessage(m);f.failure={code:clean(failed.code||'UNKNOWN',80),message:clean(failed.message||p?.message,700),phase:p?.validation_error?'language_plan_validation':/^MODEL_|^UNSUPPORTED_/.test(failed.code||m.error_code||'')?'language_or_capability':r?'local_generation_or_check':'application_or_connection'};
  if(failurePhase(failureCode(failed)) )f.failure.phase=failurePhase(failureCode(failed));
  const explanation=require('./failure-explanation.cjs').explain(m);if(explanation)f.failure.program_interpretation=clean(explanation.text,1700);
  if(/^MODEL_/.test(f.failure.code))f.failure.not_established='错误码只证明模型输出或文字校验出了问题，不能推断用户缺少动作ID/幅度/节奏、没有生成stage结构、用户输入非需求、曲线超限或真机故障。素材可用中文描述，未指定参数可以使用默认值。';
 }
 if(state==='NEEDS_CLARIFICATION')f.pending_question=clean(p.question||p.message,500);
 if(Number.isFinite(r?.duration_s))f.actual_duration_s=r.duration_s;
 f.spec=specSummary(r?.spec||p?.spec);f.timeline=timeline(r||p);
 if(r?.warnings?.length)f.warnings={total:r.warnings.length,items:r.warnings.slice(0,6).map(warning),interpretation:'这里只是部分理想曲线/参考检查提示。不能从中推断真实力矩、堵转、丢步、保护停机、机械奇点、确定卡顿原因或未记载的时间范围，也不能声称这些提示不影响真机使用。'};
 if(r?.repair){const v=r.repair;f.repair={...pick(v,['outcome','summary','protected','next_step']),attempts:(v.attempts||[]).slice(0,3).map(a=>({...pick(a,['repair_round']),failure:a.failure?{code:clean(a.failure.code,80),message:clean(a.failure.message,400)}:null,changes:(a.changes_from_previous||[]).slice(0,8).map(c=>pick(c,['label','field','before','after']))}))};}
 if(r?.revision){const v=r.revision;f.revision={...pick(v,['curve_verification','before_duration_s','after_duration_s','message']),changes:(v.changes||[]).slice(0,12).map(c=>pick(c,['label','field','before','after'])),preserved_checks_count:v.preserved_checks?.length||0};}
 return f;
}
function isOperation(m){return m.role==='assistant'&&(!!m.answer?.proposal_error||m.type!=='explanation'&&m.type!=='mode_hint'&&m.context_kind!=='explain'&&!!(m.parsed||m.result||m.error));}
function build(text,messages=[],redact=s=>s){
 // This is exactly the current conversation supplied by service, never a scan of
 // other conversations or a file lookup initiated by the model.
 const valid=messages.filter(m=>m&&['user','assistant'].includes(m.role)&&m.status!=='pending');
 const operations=valid.filter(isOperation),tail=operations.slice(-2),lastSuccess=[...operations].reverse().find(m=>['PASS','PASS_WITH_WARNINGS'].includes(m.result?.status));
 if(lastSuccess&&!tail.includes(lastSuccess))tail.unshift(lastSuccess);
 const ref=m=>'R'+(operations.indexOf(m)+1);
 const selected=require('./task-state.cjs').selectedOperation(text,valid);if(selected.explicit&&selected.record&&!tail.includes(selected.record))tail.unshift(selected.record);
 if(selected.explicit){for(const record of selected.records||[selected.record])if(record&&!tail.includes(record))tail.push(record);}
 const evidence=tail.map(m=>facts(m,ref(m)));
 // Full warning wording is only needed when the user asks about warnings.
 // Otherwise keep the count and uncertainty boundary; unrelated mathematical
 // warnings must not become a speculative hardware diagnosis.
 if(!/警告|告警|warning/i.test(text))for(const f of evidence)if(f.warnings)delete f.warnings.items;
 // Keep unrelated successful runs as status references, rather than inviting a
 // warning-by-warning diagnosis of a different (failed) request.
 const newest=evidence.at(-1),failureQuestion=!selected.explicit&&newest?.state==='FAILED'&&/失败|做出来|报错|出错|我写错|怎么回事|原因/.test(text)&&!/上(?:一|次).*成功|警告|告警/.test(text);
 if(failureQuestion)for(const f of evidence)if(f!==newest){delete f.spec;delete f.timeline;delete f.warnings;delete f.repair;delete f.revision;f.scope_note='这是较早记录，仅用于说明先前状态；不是当前失败原因。';}
 const history=valid.slice(-12).map(m=>{
  if(m.role==='user')return{role:'user',text:clean(m.text,850)};
  if(isOperation(m))return{role:'assistant',kind:'operation',evidence_id:tail.includes(m)?ref(m):null,text:clean(m.error||m.parsed?.message||m.result?.status||'历史制作记录',300)};
  return{role:'assistant',kind:'dialogue',text:clean(m.answer?.text||m.notice||m.error||'',1000),authority:'先前回答仅提供话题线索；可能有误，不能替代工具事实'};
 }).filter(m=>m.text||m.evidence_id);
 const advice=[...valid].reverse().find(m=>m.answer?.motion_advice)?.answer.motion_advice;
 if(advice)evidence.push({id:'A1',state:'ADVICE_ONLY',definition_status:clean(advice.definition_status,30),curve_check:clean(advice.curve_check||'NOT_RUN',30),exported_new_motion:false,hardware_verified:false,request:clean(advice.original_request,800),summary:clean(advice.summary,900),expected_duration_s:number(advice.expected_duration_s),full_check:pick(advice.full_check,['status','duration_s','final_standby','warning_count','checked_at']),changes:(advice.changes||[]).map(c=>pick(c,['stage','part','parameter','before','after','reason'])),trial_history:(advice.trial_history||[]).slice(0,2).map(t=>({status:t.status,failure:t.failure?pick(t.failure,['code','message']):null}))});
 const context={preferences:require('./reply-style.cjs').prefs(),persistent_task:(()=>{const x=require('../backend/execution-context.cjs').current(),s=x.taskSummary?structuredClone(x.taskSummary):null;if(s&&!x.allowPreferences)delete s.preferences;return s;})(),scope:'current_conversation_only',history,evidence,memory:require('./dialogue-memory.cjs').build(text,valid,clean),task_state:require('./task-state.cjs').summary(valid,clean),selected_operation:selected.explicit?{id:selected.id,ids:selected.ids||[selected.id],missing:selected.missing||(!selected.record?[selected.id]:[]),found:selected.records?selected.records.every(Boolean):!!selected.record}:null,focus_hint:selected.explicit?'用户点名'+(selected.ids||[selected.id]).join('、')+'；只能依据该记录回答，不用最新失败替代。':failureQuestion?'优先解释最新失败记录；旧成功仅用于说明仍保留，不分析旧动作的警告或品质。':'按当前问题判断相关对象；不要把所有记录都讲一遍。',latest_operation:operations.length?'R'+operations.length:null,latest_success:lastSuccess&&tail.includes(lastSuccess)?ref(lastSuccess):null,missing:'未提供曲线控制点、整份检查文件、视频、真机反馈或其他会话；不能据此作曲线诊断或真机结论。',truncated:valid.length>12};
 while(JSON.stringify(context).length>MAX_CONTEXT&&context.history.length){context.history.shift();context.truncated=true;}
 while(JSON.stringify(context).length>MAX_CONTEXT&&context.evidence.length>1){const remove=context.evidence.findIndex(f=>!context.selected_operation?.ids.includes(f.id));if(remove<0)break;context.evidence.splice(remove,1);context.truncated=true;}
 if(JSON.stringify(context).length>MAX_CONTEXT){for(const f of context.evidence){f.timeline=[];if(f.spec)for(const s of f.spec.stages||[])if(s.tracks)s.tracks=s.tracks.map(t=>({part:t.part,action:t.action}));}context.truncated=true;}
 if(!context.evidence.some(e=>e.id===context.latest_success))context.latest_success=null;
 // Defense in depth: credential-cache redaction is applied after allow-listing.
 return JSON.parse(redact(JSON.stringify(context)));
}
function references(context,ids){return [...new Set(ids||[])].map(id=>context.evidence.find(x=>x.id===id)).filter(Boolean).map(f=>({id:f.id,state:f.state,label:(f.id==='A1'?'对话建议':'制作记录 '+f.id)+' · '+({FAILED:'未成功生成',GENERATED:'已生成',PLAN_ONLY:'仅方案',NEEDS_CLARIFICATION:'待补充',UNSUPPORTED:'不支持',ADVICE_ONLY:'仅方案建议'}[f.state]||'状态未确认'),request:f.request,summary:[f.failure?'错误 '+f.failure.code+'：'+f.failure.message:'',Number.isFinite(f.actual_duration_s)?'实际总时长 '+f.actual_duration_s+' 秒':'',f.status||f.definition_status||'',f.revision?'局部修改核验 '+f.revision.curve_verification:''].filter(Boolean).join('；')}));}
module.exports={build,clean,specSummary,references,MAX_CONTEXT};
