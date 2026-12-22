'use strict';
const P=require('../backend/parts-agent.cjs'),Policy=require('../backend/parts-policy.cjs'),Bounds=require('../backend/source-bounds.cjs'),Check=require('../backend/advice-check.cjs');
const names={arms:'双臂',left_arm:'左臂',right_arm:'右臂',head:'头部',head_yaw:'左右转头部位',head_pitch:'俯仰部位',head_roll:'歪头部位',head_lift:'升降部位'};
const failure=e=>({code:e.code||'ADVICE_CHECK',message:e.message,details:e.details||null});
function findPrevious(messages,input){const matching=[...messages].reverse().filter(m=>m.role==='assistant').map(m=>({parsed:m.parsed||m.answer?.proposal_parse,request:m.request})).filter(m=>m.parsed&&(m.request===input||m.parsed.input===input));return(matching.find(m=>m.parsed.validation_error?.code==='INPUT_RANGE_LIMIT')||matching[0])?.parsed;}
async function recoverSaved(parsed,input){
 for(const attempt of [...(parsed?.parser?.attempts||[])].reverse()){
  if(attempt.decision?.decision!=='ready')continue;
  const recovered=await P.parse(input,{parser:async()=>({decision:structuredClone(attempt.decision),metadata:{provider:'本地修复已保存草案'}})});
  if(recovered.decision==='ready'||recovered.validation_error?.code==='INPUT_RANGE_LIMIT'){recovered.parser.recovered_saved_response=true;return recovered;}
 }
 return null;
}
function languageDraft(parsed,input){
 const attempts=parsed?.parser?.attempts||[],raw=parsed?.decision==='ready'?Object.fromEntries(['decision','message','question','suggestions','patch','evidence'].map(k=>[k,parsed[k]])):[...attempts].reverse().find(x=>x.decision?.decision==='ready')?.decision;
 if(!raw)return null;const prepared=Policy.prepareEvidence(raw,input),normalized=Policy.metadataEvidence(prepared.decision,input);return P.validateDecision(normalized.decision,input,'N_PROPOSAL',{languageOnly:true});
}
// New proposal text is generated from the preserved draft, never credited as
// verbatim user evidence. Its differences are shown before the user accepts it.
function render(spec){
 if(spec.schema_version==='0.4.0')return require('../backend/trajectory-agent.cjs').render(spec);
 const patch={stages:[],end_pose:{mode:'configured_standby',transition_s:spec.end_pose.transition_s}},evidence=[],texts=[];
 for(const[i,s]of spec.stages.entries()){
  const stage={text:'',tracks:[]};for(const[j,t]of s.tracks.entries()){
   const a=t.action,action={kind:a.kind},words=[names[t.part]],p=`stages.${i}.tracks.${j}`;
   if(a.kind==='source'){for(const k of ['source_id','amplitude','tempo','repeat','repeat_mode','repeat_join_s','amplitude_reference','source_range'])if(a[k]!==undefined)action[k]=structuredClone(a[k]);words.push('使用'+a.source_id,'幅度'+a.amplitude+'倍','节奏'+a.tempo+'倍',(a.repeat_mode==='continuous'?'主体连续':'完整素材')+'播放'+a.repeat+'组');if(a.repeat>1&&a.repeat_mode!=='continuous')words.push('重复接缝'+a.repeat_join_s+'秒');if(a.source_range.mode==='explicit')words.push('裁取'+a.source_range.start_s+'到'+a.source_range.end_s+'秒');if(a.amplitude_reference!=='mapping_neutral')words.push('幅度参考位'+a.amplitude_reference);}
   else if(a.kind==='pose'){action.pose_id=a.pose_id;words.push('保持'+a.pose_id);}else words.push('继续保持上一阶段末态');
   if(t.start_s)words.push('延迟'+t.start_s+'秒开始连接');words.push('入口连接'+t.entry.duration_s+'秒');if(t.hold.settle_s)words.push('收稳时长'+t.hold.settle_s+'秒');if(t.hold.minimum_s)words.push('到位后保持至少'+t.hold.minimum_s+'秒');
   const tr={text:words.join('，'),part:t.part,action,entry:{duration_s:t.entry.duration_s},...(t.start_s?{start_s:t.start_s}:{}),...((t.hold.minimum_s||t.hold.settle_s)?{hold:{mode:'stage_end',...(t.hold.minimum_s?{minimum_s:t.hold.minimum_s}:{}),...(t.hold.settle_s?{settle_s:t.hold.settle_s}:{})}}:{})};stage.tracks.push(tr);for(const k of ['part','action','entry','start_s','hold'])if(tr[k]!==undefined)evidence.push({field:p+'.'+k,quote:tr.text});
  }stage.text='第'+(i+1)+'阶段：'+stage.tracks.map(t=>t.text).join('；同时');for(const k of ['duration_s','tail_hold_s'])if(s[k]!==undefined&&s[k]>0){stage[k]=s[k];const q=k==='duration_s'?'本阶段总时长'+s[k]+'秒':'本阶段结束后停顿'+s[k]+'秒';stage.text+='；'+q;evidence.push({field:'stages.'+i+'.'+k,quote:q});}patch.stages.push(stage);texts.push(stage.text+'。');
 }
 const end='最后统一回待机，回待机连接'+spec.end_pose.transition_s+'秒';texts.push(end+'。');evidence.push({field:'end_pose',quote:end});
 if(spec.duration.mode!=='derived'){patch.duration=structuredClone(spec.duration);const q='总时长'+spec.duration.target_s+'秒，误差'+spec.duration.tolerance_s+'秒';texts.push(q+'。');evidence.push({field:'duration',quote:q});}
 const input=texts.join('\n');if(input.length>1000)throw Object.assign(Error('完整指令超过1000字，需要减少阶段或部位后再核对。'),{code:'ADVICE_LENGTH'});
 const decision={decision:'ready',message:'这是按真实检查提出并列出差异的新方案。',question:'',suggestions:[],patch,evidence};return{request:input,decision,verified:{...P.validateDecision(decision,input),input}};
}
function repair(parsed,input,question){
 if(/(?:幅度|所有参数|原参数).{0,6}(?:不变|不能改|不要改|保持原)|(?:不改|禁止调整|不要调整).{0,6}幅度/.test(question))return{blocked:true,reason:'你要求保留幅度，当前越限无法通过仅整理文字解决。需要允许调整越限部位或更换素材。'};
 if(/(?:只|仅|单独).{0,20}(?:降幅|降低|调整|修改|设为|设置)|(?:其余|其他).{0,12}(?:不变|仍|保持)/.test(question))return{blocked:true,reason:'你限定了局部修改范围，自动修复不能扩大到其他部位。请明确列出可调整的部位和最终倍数，再核对完整方案。'};
 const draft=languageDraft(parsed,input);if(!draft)return{blocked:true,reason:'没有通过文字依据检查的完整草案，无法可靠地确定要改哪个部位；需要先完成解析。'};
 const proposal=Bounds.propose(draft.draft_spec);if(!proposal.changes.length)return{blocked:true,reason:'素材输入范围没有可自动修正的越限项，不能凭空改参数。'};
 const canonical=render(proposal.spec);return{canonical,changes:proposal.changes,original_request:input,repair_basis:'真实素材范围及配置限位；只降低越限子部位幅度，其余轨道保留'};
}
function fullCheck(canonical){return Check.verify({...canonical.verified,input:canonical.request});}
function isParameterEdit(text){return require('./edit-intent.cjs').isEdit(text);}
async function reviseParameters(text,base,{parser=require('../backend/revision.cjs').parse,focus=null}={}){
 const local=require('./edit-intent.cjs').resolve(text,base,{focus});if(local?.blocked)return{blocked:true,reason:local.question,pending:local.pending,focus:local.focus||focus};const original=text;if(local)text=local.resolved;
 const R=require('../backend/revision.cjs'),decision=local?.decision||await parser(text,base);if(decision.decision!=='ready')return{blocked:true,reason:decision.question||'需要明确要修改的阶段、部位和数值。'};
 let result;try{result=R.apply(base,text,decision);}catch(e){if(/这些参数已是所要求的值/.test(e.message))return{noChange:true};throw e;}const changes=result.changes.map(c=>{const m=c.field.match(/^stages\.(\d+)\.tracks\.(\d+)\.action\.(\w+)$/);if(!m)throw Error('修改字段超出部位方案范围');return{stage:Number(m[1])+1,part:base.stages[Number(m[1])].tracks[Number(m[2])].part,parameter:m[3],before:c.before,after:c.after,reason:'本次用户明确修改'};});
 return{canonical:render(result.spec),changes,edit_focus:local?.focus||null,reference_binding:local?.binding||null};
}
function coupledFallback(canonical,checked,changes){
 if(checked.pass||!changes.length||checked.failure?.code!=='OUTPUT_CHECK_FAILED'||!checked.failure.details?.errors?.some(x=>/颈部联动角度越限/.test(x)))return null;
 const spec=structuredClone(canonical.verified.spec),extra=[];for(const[i,s]of spec.stages.entries())for(const t of s.tracks)if(t.part.startsWith('head')&&t.action.kind==='source'&&t.action.amplitude>1){extra.push({stage:i+1,part:t.part,parameter:'amplitude',before:t.action.amplitude,after:1,reason:'首次完整试算报告颈部联动越限；将该头部通道恢复原素材幅度后重新检查'});t.action.amplitude=1;}
 if(!extra.length)return null;const next=render(spec);return{canonical:next,changes:[...changes,...extra],checked:fullCheck(next)};
}
function sourceFacts(text,messages){
 if(!/最大偏移|原始.{0,10}(?:范围|幅度)|(?:安全|可用|最大).{0,4}幅度|(?:各部位|各通道).{0,10}(?:范围|偏移)/.test(text))return null;
 const input=text+' '+(require('./dialogue-memory.cjs').working(messages)?.text||''),id=input.match(/\bM0[1-8]\b/)?.[0];if(!id)return null;
 const source=P.catalog.find(x=>x.id===id),channels=[...new Set(source.provided_parts.flatMap(p=>require('../backend/parts-catalog.cjs').parts[p]))],rows=[];
 for(const part of ['right_arm','left_arm','head_yaw','head_pitch','head_roll','head_lift'])if(source.provided_parts.includes(part))for(const b of Bounds.bounds({source_id:id,source_range:{mode:'full'},amplitude_reference:'mapping_neutral'},part))if(channels.includes(b.id)&&b.provided)rows.push(b);
 const fmt=n=>Number(n.toFixed(4));return{topic:'素材实际输入范围',provider:'本地素材统计',text:id+' 的原素材范围如下，按配置参考位计算：\n\n'+rows.map(b=>b.label+'：原范围['+fmt(b.source_min)+', '+fmt(b.source_max)+']，最大偏移'+fmt(b.maximum_offset)+'；只按输入限位计算的幅度上限'+fmt(b.max_amplitude)+'倍。').join('\n')+'\n\n这些是动作输入单位，不可统一当成舵机角度；幅度上限还受0.1～2倍参数范围约束。此统计只回答输入范围，完整方案仍需检查颈部联动、连接和动态。',followups:[],source_statistics:rows};
}
module.exports={findPrevious,recoverSaved,languageDraft,render,repair,fullCheck,coupledFallback,sourceFacts,failure,isParameterEdit,reviseParameters};
