'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const legacy=require('./sequence-agent.cjs'),model=require('./model.cjs'),D=require('./runtime-v03/check-spec.cjs'),tool=require('./runtime-v03/tools/compose-parts.cjs');
const {catalog,poses,parts}=require('./parts-catalog.cjs'),SYSTEM=require('./parts-prompt.cjs');
const MAX_STAGES=8,MAX_TRACKS=8,VERSION='0.3.0',fields=['decision','message','question','suggestions','patch','evidence'];
const fail=(code,message,details=null)=>{throw Object.assign(Error(message),{code,details});};
const guard=(value,...args)=>{if(!value)fail(...args);};
const close=(a,b)=>Math.abs(a-b)<1e-8;
function shape(o,keys,label){const unknown=o&&typeof o==='object'&&!Array.isArray(o)?Object.keys(o).filter(k=>!keys.includes(k)):[];guard(o&&typeof o==='object'&&!Array.isArray(o)&&!unknown.length,'MODEL_CONTRACT',label+'字段格式不合法'+(unknown.length?'：不支持 '+unknown.join(', '):'')+'。',{allowed:keys,unknown});}
function leaves(o,p=''){return Object.entries(o).flatMap(([k,v])=>{const f=p?p+'.'+k:k;return v&&typeof v==='object'&&!Array.isArray(v)?leaves(v,f):[{field:f,value:v}];});}
function partSchedule(plan){if(plan.normalized_spec?.schema_version==='0.4.0')return require('./trajectory-agent.cjs').schedule(plan);return{version:VERSION,duration_s:plan.expected_duration_s??plan.final_return.end_s,stages:plan.stages.map(s=>({id:s.id,name:s.name,start_s:s.start_s,end_s:s.end_s,duration_s:s.duration_s,tracks:s.tracks.map(t=>({id:t.id,part:t.part,kind:t.action.kind,source_id:t.action.source_id||null,pose_id:t.action.pose_id||null,source_name:catalog.find(x=>x.id===t.action.source_id)?.name||poses.find(x=>x.id===t.action.pose_id)?.name||(t.action.kind==='hold_current'?'沿用上一姿态':''),amplitude:t.source?.amplitude??null,tempo:t.source?.tempo??null,repeat:t.source?.repeat??null,repeat_mode:t.source?.repeat_mode??null,wait:[s.start_s,t.global_entry_start_s],entry:t.local_entry_interval_s.map(x=>x+s.start_s),content:t.global_content_interval_s,settle:t.local_settle_interval_s?.map(x=>x+s.start_s)||null,hold:t.global_hold_interval_s,minimum_hold_s:t.minimum_hold_s})),unassigned:s.unassigned_holds.map(x=>({channel:x.id,interval:x.global_interval_s}))})),final_return:plan.final_return};}
function validateDecision(raw,text,id='N_PREVIEW',{languageOnly=false}={}){
 if(raw?.protocol==='motionspec-0.4')return require('./trajectory-agent.cjs').prepared(raw.spec,text); 
 shape(raw,fields,'解析结果');guard(['ready','clarify','unsupported'].includes(raw.decision)&&typeof raw.message==='string'&&raw.message.length<=1500&&typeof raw.question==='string'&&raw.question.length<=1000&&Array.isArray(raw.suggestions)&&raw.suggestions.length<=5&&raw.suggestions.every(x=>typeof x==='string'&&x.length<=1000)&&Array.isArray(raw.evidence)&&raw.evidence.length<=250,'MODEL_CONTRACT','部位解析结果格式不合法。');
 shape(raw.patch,['stages','duration','end_pose'],'方案');
 if(raw.decision!=='ready'){guard(!Object.keys(raw.patch).length,'MODEL_CONTRACT','待澄清方案不得携带执行参数。');return{...raw,spec:null,stages:[],notes:[],defaults_applied:[]};}
 const patch=structuredClone(raw.patch);guard(Array.isArray(patch.stages)&&patch.stages.length>=1&&patch.stages.length<=MAX_STAGES,'MODEL_CONTRACT','需要1～8个顺序阶段。');
 const ev=raw.evidence;for(const e of ev){shape(e,['field','quote'],'字段依据');guard(typeof e.field==='string'&&typeof e.quote==='string'&&e.quote.trim()&&text.includes(e.quote),'MODEL_EVIDENCE','字段依据必须逐字来自原话。',{field:e.field,quote:typeof e.quote==='string'?e.quote.slice(0,200):null,reason:'QUOTE_NOT_FOUND'});guard(/^(stages\.\d+\.(tracks\.\d+\.(part|start_s|action(?:\..+)?|entry(?:\..+)?|hold(?:\..+)?)|duration_s|tail_hold_s)|duration(?:\..+)?|end_pose(?:\..+)?)$/.test(e.field),'MODEL_EVIDENCE','字段依据路径无效：'+e.field);}
 const evidence=f=>ev.filter(e=>e.field===f||f.startsWith(e.field+'.'));
 const timed=(field,value)=>{const quotes=evidence(field),explicit=quotes.some(e=>[...e.quote.matchAll(/([一二两三四五六半]|\d+(?:\.\d+)?)\s*秒/g)].some(m=>close(num(m[1]),value)));if(explicit)return;
  const implicit=quotes.some(e=>!/(?:毫秒|分钟|小时|ms\b|min\b)/i.test(e.quote)&&[...e.quote.matchAll(/(?:连接时长|入口连接|连接|过渡|时长)\s*(?:为)?\s*(\d+(?:\.\d+)?)(?![\d.])/g)].some(m=>close(Number(m[1]),value)));
  guard(implicit,'MODEL_PARAMETERS','时间数值必须来自原话，不能从目录推测：'+field);applied.push({field,value,reason:'原话给出了时间参数与数字但未写单位，按本工具秒单位解释；规范指令明确标秒'});
 };
 const notes=[],applied=[];let cursor=0;
 const put=(o,k,v,p)=>{if(!Object.hasOwn(o,k)){o[k]=v;applied.push({field:p+'.'+k,value:v,reason:'本地制作默认值'});}};
 const spec={schema_version:VERSION,id,name:'自然语言部位编排',intent:text,stages:[]};
 for(const [i,s]of patch.stages.entries()){
  shape(s,['text','tracks','duration_s','tail_hold_s'],'阶段');guard(typeof s.text==='string'&&s.text.trim(),'MODEL_ORDER','阶段缺少原话。');const pos=text.indexOf(s.text,cursor);guard(pos>=0,'MODEL_ORDER','阶段原话未按输入顺序排列。');cursor=pos+s.text.length;
  guard(Array.isArray(s.tracks)&&s.tracks.length>=1&&s.tracks.length<=MAX_TRACKS,'MODEL_CONTRACT','每阶段需要1～8个部位轨道。');
  const stage={id:'stage_'+(i+1),name:'阶段'+(i+1),tracks:[]};
  for(const [j,t]of s.tracks.entries()){
   const p='stages.'+i+'.tracks.'+j;
   shape(t,['text','part','start_s','action','entry','hold'],'轨道');guard(typeof t.text==='string'&&t.text.trim()&&s.text.includes(t.text),'MODEL_SCOPE','轨道原话必须属于本阶段。');guard(parts[t.part],'MODEL_CONTRACT','未知部位：'+t.part);
   for(const e of ev.filter(e=>e.field.startsWith(p+'.')))guard(s.text.includes(e.quote)||/(?:每个|所有|全部|各)(?:阶段|动作|轨道|部位)/.test(e.quote),'MODEL_SCOPE','部位参数引用了其他阶段的原话。');
   guard(evidence(p+'.part').length,'MODEL_EVIDENCE','缺少部位选择依据：'+p);
   const partQuote=evidence(p+'.part').map(e=>e.quote).join(' ');
   const sharedHead=/头部|head|转头|俯仰|歪头|升降/.test(partQuote)&&t.part.startsWith('head');
   if(!sharedHead&&/左(?:手|臂)/.test(partQuote)&&!/右(?:手|臂)|双手|双臂/.test(partQuote))guard(t.part==='left_arm','MODEL_SIDE','左手必须映射到机器人左臂。');
   if(!sharedHead&&/右(?:手|臂)/.test(partQuote)&&!/左(?:手|臂)|双手|双臂/.test(partQuote))guard(t.part==='right_arm','MODEL_SIDE','右手必须映射到机器人右臂。');
   const a=structuredClone(t.action);shape(a,['kind','source_id','pose_id','amplitude','tempo','repeat','repeat_mode','repeat_join_s','amplitude_reference','source_range'],'轨道动作');
   guard(evidence(p+'.action.kind').length,'MODEL_EVIDENCE','缺少轨道动作依据：'+p);
   const sourceDefaults=catalog.find(c=>c.id===a.source_id),fallback={amplitude:1,tempo:1,repeat:1,repeat_mode:'full_motion',repeat_join_s:.6,amplitude_reference:sourceDefaults?.amplitude_reference_default||'mapping_neutral',source_range:{mode:'full'}};
   for(const l of leaves(a)){const key=p+'.action.'+l.field;if(!['kind','source_id','pose_id'].includes(l.field)&&JSON.stringify(l.value)===JSON.stringify(l.field.split('.').reduce((o,k)=>o?.[k],fallback)))continue;guard(evidence(key).length,'MODEL_EVIDENCE','缺少参数原话依据：'+key);}
   if(a.kind==='source'){
    const source=catalog.find(c=>c.id===a.source_id);guard(source&&source.provided_parts.includes(t.part),'MODEL_SOURCE','素材不支持所选部位：'+a.source_id+' / '+t.part);
    const quote=evidence(p+'.action.source_id').map(e=>e.quote).join(' ');guard([source.id,source.name,...source.aliases].some(x=>quote.includes(x))||(/^W_(LEFT|RIGHT)$/.test(source.id)&&require('./request-coverage.cjs').waveChoices(quote).includes(source.id)),'MODEL_SOURCE','素材选择与原话依据不一致：'+a.source_id);
    for(const[k,v]of Object.entries(fallback))put(a,k,structuredClone(v),p+'.action');
    guard(a.repeat_mode!=='continuous'||source.continuous,'REPEAT_SECTION_REQUIRED',source.name+'尚无已审核连续主体，请使用完整素材重复。');
    const missing=parts[t.part].filter(c=>!source.provided_channels.includes(c));a.missing_channels=missing.length?{mode:'explicit',values:Object.fromEntries(missing.map(c=>[c,D.standby[c]]))}:{mode:'reject'};a.locks={amplitude:false,source_timing:false};
    if(missing.length)applied.push({field:p+'.action.missing_channels',value:a.missing_channels,reason:'缺失头部方向沿用登记待机值，未凭空生成该方向运动'});
    auditNumbers(t.text,a);
   }else if(a.kind==='pose'){
    const pose=poses.find(x=>x.id===a.pose_id);guard(pose&&pose.parts.includes(t.part),'MODEL_POSE','姿态不能覆盖所选部位。');
    guard(evidence(p+'.action.pose_id').some(e=>e.quote.includes(pose.name)||e.quote.includes(pose.id)),'MODEL_POSE','姿态选择与原话不一致。');
   }else if(a.kind==='hold_current')guard(evidence(p+'.action.kind').some(e=>/保持|沿用|仍|继续|不动/.test(e.quote)),'MODEL_HOLD','沿用姿态须有明确保持依据。');
   else fail('MODEL_CONTRACT','不支持的轨道动作类型。');
   const tr={id:'track_'+(j+1),part:t.part,action:a};
   for(const k of ['start_s','entry','hold'])if(Object.hasOwn(t,k))tr[k]=structuredClone(t[k]);
   put(tr,'start_s',0,p);put(tr,'entry',{duration_s:a.kind==='hold_current'?0:.6},p);put(tr,'hold',{mode:'stage_end',minimum_s:0},p);
   shape(tr.entry,['duration_s'],'入口');shape(tr.hold,['mode','minimum_s','settle_s'],'保持规则');guard(tr.hold.mode==='stage_end','MODEL_HOLD','自然语言首版要求各轨道完成后保持到阶段末。');
   let settle=0;if(a.kind==='source'&&!languageOnly){const info=D.sourceInfo(a,parts[t.part],t.part,{stage_id:stage.id,track_id:tr.id});if(Object.values(info.last).some(x=>Math.abs(x[1])>1e-5||Math.abs(x[2])>1e-3))settle=.6;}
   tr.hold.settle_s=t.hold?.settle_s??settle;put(tr.hold,'minimum_s',0,p+'.hold');if(settle)applied.push({field:p+'.hold.settle_s',value:settle,reason:'源末端仍有速度或加速度，先收稳后保持'});
   for(const l of leaves(t)){if(['text','part','action'].includes(l.field.split('.')[0]))continue;const defaultValue=l.field==='start_s'?0:l.field==='entry.duration_s'?(a.kind==='hold_current'?0:.6):l.field==='hold.mode'?'stage_end':l.field==='hold.minimum_s'?0:l.field==='hold.settle_s'?settle:undefined;if(JSON.stringify(l.value)!==JSON.stringify(defaultValue))guard(evidence(p+'.'+l.field).length,'MODEL_EVIDENCE','缺少时间参数原话依据：'+p+'.'+l.field);}
   for(const l of leaves(t))if(['start_s','entry.duration_s','hold.minimum_s','hold.settle_s'].includes(l.field)&&typeof l.value==='number'&&evidence(p+'.'+l.field).length)timed(p+'.'+l.field,l.value);
   auditTimes(t.text,tr);
   stage.tracks.push(tr);
  }
  for(const k of ['duration_s','tail_hold_s'])if(Object.hasOwn(s,k)){guard(evidence('stages.'+i+'.'+k).length,'MODEL_EVIDENCE','缺少阶段时长依据。');timed('stages.'+i+'.'+k,s[k]);stage[k]=s[k];}
  // Explicit source IDs in a stage must not disappear while splitting its tracks.
  for(const m of s.text.matchAll(/\b(M0[1-8]|W_LEFT|W_RIGHT)\b/g)){
   const heldReference=s.tracks.some(t=>t.action?.kind==='hold_current'&&/末态|末帧|结束(?:时|后)?(?:的)?姿态|上一阶段/.test(t.text)&&(()=>{let at=-1;while((at=s.text.indexOf(t.text,at+1))>=0)if(m.index>=at&&m.index+m[0].length<=at+t.text.length)return true;return false;})());
   const timingReference=/(?:时长|长度).{0,30}(?:max|min|计算|取)/.test(s.text.slice(0,m.index).split(/[；;。\n]/).at(-1));
   guard(heldReference||timingReference||stage.tracks.some(t=>t.action.source_id===m[1]),'MODEL_SOURCE','原话指定素材没有进入轨道：'+m[1]);
  }
  spec.stages.push(stage);
 }
 if(/同时|一边.+一边/.test(text))guard(spec.stages.some(s=>s.tracks.length>=2),'MODEL_ORDER','同时执行不能转换成单轨顺序方案。');
 require('./request-coverage.cjs').audit(text,spec);
 for(const k of ['duration','end_pose'])if(patch[k]){shape(patch[k],k==='duration'?['mode','target_s','tolerance_s']:['mode','transition_s'],k);for(const l of leaves(patch[k])){if(k==='duration'&&l.field==='tolerance_s'&&l.value===.05)continue;guard(evidence(k+'.'+l.field).length,'MODEL_EVIDENCE','缺少全局参数原话依据：'+k+'.'+l.field);if(typeof l.value==='number')timed(k+'.'+l.field,l.value);}spec[k]=patch[k];}
 spec.end_pose=spec.end_pose||{mode:'configured_standby',transition_s:.8};guard(spec.end_pose.mode==='configured_standby','MODEL_HOLD','当前Agent要求最终统一回待机。');
 // Reject extra evidence paths instead of accepting a plausible quote for a nonexistent field.
 for(const e of ev)guard(e.field.split('.').reduce((o,k)=>o?.[k],patch)!==undefined,'MODEL_EVIDENCE','字段依据引用了不存在的方案参数：'+e.field);
 // Drafts are only for a reviewable repair proposal. They must never be ready
 // or carry spec, so none of the execution paths can accidentally run them.
 if(languageOnly){const normalized=D.normalize(spec);return{decision:'draft',spec:null,draft_spec:normalized.spec,draft_raw:structuredClone(raw),input:text,evidence:structuredClone(ev),defaults_applied:applied};}
 let plan=D.check(spec);
 // A standby-anchored wave needs no artificial entry hold when the incoming
 // position AND its two derivatives match. Explicit user timing is untouched.
 let skipped=false;for(const [i,s]of plan.stages.entries())for(const [j,t]of s.tracks.entries()){
  if(patch.stages[i].tracks[j].entry!==undefined||!catalog.find(c=>c.id===t.action.source_id)?.endpoint_profile)continue;
  if(t.channels.every(id=>t.incoming[id].every((v,k)=>Math.abs(v-t.first[id][k])<=[1e-7,1e-5,1e-3][k]))){spec.stages[i].tracks[j].entry.duration_s=0;skipped=true;const field=`stages.${i}.tracks.${j}.entry`;const d=applied.find(d=>d.field===field);if(d){d.value={duration_s:0};d.reason='挥摆素材与进入姿态q/v/a匹配，省略多余入口等待；用户明确设置的连接不改';}}
 }
 if(skipped)plan=D.check(spec);
 const schedule=partSchedule(plan);require('./request-coverage.cjs').audit(text,plan.normalized_spec,{schedule:plan});
 notes.push('左右以机器人自身为准；同阶段各部位并行，各阶段按顺序执行。','时间安排由本地工具根据素材、节奏、重复及连接计算；不是模型猜测。','未写入口时，一般运动或登记姿态连接默认0.6秒；W_LEFT/W_RIGHT若与进入姿态q/v/a匹配则入口0秒；沿用姿态入口0秒。必要收稳默认0.6秒，最后回待机默认0.8秒。','保持到阶段末表示：到位或运动完成后维持末姿态，直到本阶段所有轨道完成；未指定部位沿用上一姿态。','不会为了通过检查自动缩幅或放慢；方案通过不代表完整曲线已检查或真机已验证。');
 notes.push('未明确指定的连接、收稳及最终回位时间可按真实工具反馈最多试调两轮；结果会列出变更与复检，素材幅度、节奏、重复和保持要求不改。');
 return{...structuredClone(raw),spec:plan.normalized_spec,schedule,stages:schedule.stages,defaults_applied:[...applied,...plan.defaults_applied.map(d=>({field:d.path,value:d.value,reason:'MotionSpec默认值'}))],notes};
}
const numbers={'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'半':.5};
const num=x=>numbers[x]??Number(x);
function auditNumbers(text,a){
 for(const m of text.matchAll(/节奏(?:倍数)?\s*(?:放慢到|加快到|调到|调整到|为|是|设为)?\s*(\d+(?:\.\d+)?)(?![\d.])\s*(?:倍)?/g))guard(close(a.tempo,Number(m[1])),'MODEL_PARAMETERS','轨道节奏与原话不一致。');
 for(const m of text.matchAll(/(?:重复|播放|做)\s*(?:总共|完整|连续)?\s*([一二两三四]|\d+)(?![\d.])\s*(?:组|遍)?/g))guard(a.repeat===num(m[1]),'MODEL_PARAMETERS','轨道总组数与原话不一致。');
 if(/主体连续|连续重复|中间不归位/.test(text)&&a.repeat>1)guard(a.repeat_mode==='continuous','MODEL_PARAMETERS','不能把主体连续重复改为完整素材重复。');
 for(const m of text.matchAll(/幅度\s*(调到|调整到|设为|缩小到|减小到|放大到|增大到|变为原来的|变为|为|缩小|减小|增大|放大|提高|降低)?\s*(\d+(?:\.\d+)?)(?![\d.])\s*(%|％|倍)?/g)){let v=Number(m[2])/(['%','％'].includes(m[3])?100:1);if(/^(缩小|减小|降低)$/.test(m[1]))v=1-v;else if(/^(增大|放大|提高)$/.test(m[1]))v=1+v;guard(close(a.amplitude,v),'MODEL_PARAMETERS','轨道幅度与原话不一致。');}
 if(a.source_range?.mode==='explicit'){const m=text.match(/(\d+(?:\.\d+)?)\s*(?:到|至|～|~|-)\s*(\d+(?:\.\d+)?)\s*秒/);guard(m&&close(a.source_range.start_s,Number(m[1]))&&close(a.source_range.end_s,Number(m[2])),'MODEL_PARAMETERS','裁取范围必须来自轨道原话，不能猜测。');}
}
function auditTimes(text,tr){
 for(const m of text.matchAll(/(?:延迟|入口从|连接从)\s*([一二两三四五六半]|\d+(?:\.\d+)?)\s*秒/g))guard(close(tr.start_s,num(m[1])),'MODEL_PARAMETERS','轨道入口时间与原话不一致。');
 for(const m of text.matchAll(/保持(?:至少)?\s*([一二两三四五六半]|\d+(?:\.\d+)?)\s*秒/g))guard(close(tr.hold.minimum_s,num(m[1])),'MODEL_PARAMETERS','到位后保持时长与原话不一致。');
 for(const m of text.matchAll(/(?:进入连接|入口连接|入口过渡|连接时长)(?:为)?\s*(\d+(?:\.\d+)?)\s*秒/g))guard(close(tr.entry.duration_s,Number(m[1])),'MODEL_PARAMETERS','入口连接时长与原话不一致。');
}
async function parse(text,{parser=(t,r)=>model.parseModel(t,r,{system:SYSTEM})}={}){
 if(/\b(?:head|arms|left_arm|right_arm)\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+\d+\b/.test(text)&&!/幅度|节奏|重复/.test(text))return{decision:'clarify',message:'素材ID和部位代码可以使用；这条极简写法的问题是多个数字没有参数名称，不能可靠确定含义。先前若称这种格式“已验证”，该说法没有依据。',question:'请用幅度、节奏、重复组数、连接秒数标明这些数字，或在对话模式说“帮我修正上面的完整指令”，从原需求恢复经过检查的方案。',suggestions:[],patch:{},evidence:[],spec:null,stages:[],notes:[],defaults_applied:[],input:text,agent_version:VERSION};
 const unsupported=require('./parts-policy.cjs').preflight(text);if(unsupported)return{...unsupported,agent_version:VERSION,parser:{provider:'本地能力检查'}};
 if(typeof text==='string'&&/直到.{0,30}(?:收到|听到|触摸|触碰|语音|声音|命令|指令|按钮|按键)/.test(text))return{decision:'clarify',message:'当前动作文件按固定时间执行，不能等待外部事件。',question:'请改为保持到本阶段动作结束，或说明到位后至少保持几秒。',suggestions:[],patch:{},evidence:[],spec:null,stages:[],notes:[],defaults_applied:[],input:text,agent_version:VERSION};
 const blocked=legacy.preflight(text);if(blocked)return{...validateDecision(blocked,text),input:text,agent_version:VERSION,parser:{provider:'本地语义检查'}};
 if(arguments[1]?.parser===undefined){const explicit=require('./instruction-reader.cjs').compile(text),raw=explicit||require('./parallel-request.cjs').compile(text);if(raw){try{return{...validateDecision(raw,text),input:text,agent_version:VERSION,parser:{provider:explicit?'明确动作指令读取工具':'登记素材错时并行工具',call_count:0},timing_note:'延后秒数按进入动作的连接开始计；完整素材主体在入口连接之后开始。'};}catch(e){return{decision:'clarify',message:e.message,question:'',suggestions:[],patch:{},evidence:[],spec:null,stages:[],notes:[],defaults_applied:[],input:text,validation_error:{code:e.code||'PARTS_VALIDATION',message:e.message,details:e.details},failure_kind:'plan_validation'};}}}
 const attempts=[];let repair=null;
 for(let i=0;i<2;i++){
  const r=await parser(text,repair);attempts.push({decision:r.decision,metadata:r.metadata});
  try{const policy=require('./parts-policy.cjs'),prepared=policy.prepareEvidence(r.decision,text),normalized=policy.metadataEvidence(prepared.decision,text);policy.checkCapabilityClaim(normalized.decision);if(normalized.decision.decision==='ready')validateDecision(normalized.decision,text,'N_LANGUAGE',{languageOnly:true});return{...validateDecision(normalized.decision,text),input:text,agent_version:VERSION,parser:{...r.metadata,call_count:attempts.length,attempts,ignored_metadata_evidence:normalized.ignored,evidence_adjustments:prepared.adjustments}};}
  catch(e){const failure={code:e.code||'PARTS_VALIDATION',message:model.redact(e.message),details:e.details};attempts.at(-1).validation_error=failure;if(i||e.code==='INPUT_RANGE_LIMIT')return{decision:'clarify',message:'本次部位方案未通过校验，没有生成动作：'+failure.message,question:'',suggestions:[],patch:{},evidence:[],spec:null,stages:[],notes:['这是解析或方案校验失败，不表示正在等待用户补充参数；可在对话模式询问具体原因。'],defaults_applied:[],input:text,agent_version:VERSION,failure_kind:'plan_validation',validation_error:failure,parser:{call_count:attempts.length,attempts}};repair={decision:r.decision,failure};}
 }
}
function generateInternal(parsed,{outputRoot=path.join(__dirname,'results')}={},prepared=null){
 if(parsed.advice_verification)guard(parsed.advice_verification.engine_sha256===require('./advice-check.cjs').fingerprint(),'ADVICE_STALE','程序或素材版本已变化，请重新核对对话建议。');
 guard(parsed.decision==='ready'&&parsed.spec,'NOT_READY','请先明确部位方案。');const id='N_'+new Date().toISOString().replace(/[-:TZ.]/g,'')+'_'+crypto.randomBytes(3).toString('hex');
 if(parsed.plan_version){const effective=require('./plan-version.cjs').effective(parsed.plan_version),plan=D.check(effective);prepared={...parsed,spec:plan.normalized_spec,schedule:partSchedule(plan)};}
 const verified=prepared?{...structuredClone(prepared),spec:{...structuredClone(prepared.spec),id}}:validateDecision(Object.fromEntries(fields.map(k=>[k,parsed[k]])),parsed.input,id),dir=path.join(outputRoot,id);fs.mkdirSync(dir,{recursive:true});
 const save=(f,v)=>fs.writeFileSync(path.join(dir,f),JSON.stringify(v,null,2)+'\n');
 const record={...parsed,...verified,run_id:id,created_at:new Date().toISOString(),agent_version:VERSION,status:'GENERATING',hardware_validated:false};save(id+'.spec.json',verified.spec);
 try{
  const execution=require('./generation-repair.cjs').run({spec:verified.spec,parsed:{...verified,input:parsed.input},dir,execute:(spec,out)=>tool.execute({spec,output_dir:out})});
  record.repair=execution.repair;record.requested_spec=verified.spec;verified.spec=execution.spec;record.spec=execution.spec;
  save(id+'.spec.json',execution.spec);const receipt=execution.receipt;save('tool-result.json',receipt);
  if(!receipt.current_run_produced_motion)throw Object.assign(Error(receipt.message),{code:receipt.code,details:receipt.details});
  for(const a of Object.values(receipt.artifacts))fs.copyFileSync(a.path,path.join(dir,path.basename(a.path)));
  const read=f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8')),motion=read(id+'.motion3.json'),plan=read(id+'.plan.json'),check=read(id+'.check.json'),schedule=partSchedule(plan);
  const sequence={timeline:[...plan.stages.map(s=>({kind:'stage',stage_id:s.id,start_s:s.start_s,end_s:s.end_s,duration_s:s.duration_s})),...(plan.final_return.actual_duration_s?[{kind:'return_standby',start_s:plan.final_return.start_s,end_s:plan.final_return.end_s,duration_s:plan.final_return.actual_duration_s}]:[])],final_return_added_s:plan.final_return.actual_duration_s,final_standby_reached:check.checks.final_pose.every(x=>x.pass)};
  if(crypto.createHash('sha256').update(fs.readFileSync(path.join(dir,id+'.motion3.json'))).digest('hex')!==check.output_sha256)throw Object.assign(Error('输出动作哈希不一致'),{code:'ARTIFACT_HASH'});
  record.design_proposal=parsed.design_proposal||null;record.requirement_contract=parsed.requirement_contract||null;
  if(record.requirement_contract){const R=require('./requirement-contract.cjs');record.requirement_audit=R.audit(record.requirement_contract,record.spec,{phase:'final_artifact',motion,plan});record.parameter_provenance=R.choices(record.requirement_contract,record.spec);save('requirement-audit.json',record.requirement_audit);}
 record.entry_trials=parsed.entry_trials||null;
  if(parsed.advice_verification){const actual=require('./advice-check.cjs').motionHash(motion);guard(actual===parsed.advice_verification.motion_sha256,'ADVICE_RECHECK_MISMATCH','实际生成曲线与对话中检查过的版本不一致，停止交付并请重新核对。');record.advice_consistency={status:'PASS',motion_sha256:actual,checked_at:parsed.advice_verification.checked_at};}
  record.repair.original_duration_s=verified.schedule.duration_s;record.repair.final_duration_s=motion.Meta.Duration;save('repair-record.json',record.repair);
  const preview={generated:legacy.sample(motion),sequence};save('preview.json',preview);
  const files=[id+'.motion3.json',id+'.spec.json',id+'.plan.json',id+'.check.json','tool-result.json','agent-record.json'];
  if(record.requirement_contract)files.push('requirement-audit.json');
  if(record.repair.outcome!=='not_needed')files.push('repair-record.json');
  Object.assign(record,{status:check.status,actual_duration_s:motion.Meta.Duration,output_sha256:check.output_sha256,schedule,sequence,generated_files:files});record.plan_version=require('./plan-version.cjs').create({requested:record.requested_spec,effective:record.spec,parent:parsed.plan_version||null,check:{status:check.status,motion_sha256:require('./advice-check.cjs').motionHash(motion)},repair:record.repair,requirements:record.requirement_contract,provenance:[...(record.parameter_provenance||[]),...(record.repair.parameter_changes||[]).map(c=>({...c,source:{kind:'compiler_repair'}}))]});files.push(require('./plan-version.cjs').save(dir,record.plan_version));save('agent-record.json',record);
  return{plan_version:record.plan_version,run_id:id,status:check.status,duration_s:motion.Meta.Duration,spec:verified.spec,repair:record.repair,schedule,sequence,preview,notes:verified.notes,warnings:check.warnings,files,hardware_validated:false,...(record.advice_consistency?{advice_consistency:record.advice_consistency,advice_changes:parsed.advice_changes||[]}: {})};
 }catch(e){if(e.code==='ADVICE_RECHECK_MISMATCH')fs.rmSync(path.join(dir,id+'.motion3.json'),{force:true});const failure={code:e.code||'GENERATION_FAILED',message:model.redact(e.message),details:e.details||null};Object.assign(record,{status:'REJECTED',failure,generated_files:[id+'.spec.json','agent-record.json','last-run.json']});if(record.repair)record.generated_files.push('repair-record.json');save('agent-record.json',record);save('last-run.json',{status:'REJECTED',...failure,current_run_produced_motion:false});return{run_id:id,status:'REJECTED',...failure,repair:record.repair,files:record.generated_files,spec:verified.spec,hardware_validated:false};}
}
function generate(parsed,options={},prepared=null){if(parsed.spec?.schema_version==='0.4.0')return require('./trajectory-agent.cjs').generate(parsed,options);if(options.stagingOnly)return generateInternal(parsed,options,prepared);const root=options.outputRoot||path.join(__dirname,'results');return require('./artifact-store.cjs').transaction(root,outputRoot=>generateInternal(parsed,{...options,outputRoot},prepared),options);}
module.exports={MAX_STAGES,MAX_TRACKS,generatePrepared:(p,o)=>generate(p,o,p),parse,validateDecision,generate,partSchedule,catalog,poses,VERSION,SYSTEM,auditNumbers};
