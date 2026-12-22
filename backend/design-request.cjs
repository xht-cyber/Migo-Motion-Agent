'use strict';
// Design authority is explicit and separate from verbatim user evidence.
// The proposed instruction is checked as a proposal, never attributed to the user.
const C=require('./request-coverage.cjs');
function capability(t){if(require('./requirement-contract.cjs').localIntent(t)==='explain'&&/设计/.test(t))return true;return /能|可以|行吗/.test(t)&&/设计|帮我/.test(t)&&/(?:假如|如果|粗略|粗糙|不清楚|不知道|不懂)/.test(t)&&!C.mentions(t).length&&!/打招呼|问好|欢迎|敬礼|抱抱/.test(t);}
function requested(t){return !capability(t)&&!/(?:不要|不用|别)(?:帮我)?设计/.test(t)&&/(?:帮我|给我|请|自主|自行).{0,12}设计|设计(?:一版|一个|一段|一组)|参数.{0,8}(?:你定|默认)|按默认/.test(t);}
function rough(t){if(/指令|规范|格式/.test(t)&&!/(?:动作|机器人|欢迎|挥手|挥摆|点头|转头|歪头|M0[1-8]|W_LEFT|W_RIGHT)/.test(t))return false;return !capability(t)&&require('./requirement-contract.cjs').localIntent(t)!=='explain'&&(requested(t)||require('./requirement-contract.cjs').localIntent(t)==='new'&&!C.mentions(t).length&&/动作|回应|表现|欢迎/.test(t));}
function unresolvedHand(t){return C.mentions(t).some(m=>m.family==='wave'&&!m.id)&&!C.waveChoices(t).length&&!/双手|双臂|两只手/.test(t);}
function defaults(t){return unresolvedHand(t)?{request:t+'；用右手挥手。',assumptions:['未指定左右手，本版选机器人右手；可直接改为左手。']}:null;}
function audit(original,spec,options={}){
 const R=require('./requirement-contract.cjs'),contract=options.contract||R.create(original);
 try{R.audit(contract,spec,options);}catch(e){if(e.code==='REQUIREMENT_CONSTRAINT'&&e.details?.issues?.every(i=>i.kind==='numeric'))e.code='DESIGN_CONSTRAINT';throw e;}
 const flat=spec.stages.flatMap(s=>s.tracks).filter(t=>t.action.kind==='source');
 if(!contract.autonomy.delegated)for(const[field,word]of [['amplitude','幅度'],['tempo','节奏|速度'],['repeat','重复']])if(!new RegExp(word).test(original)&&!(field==='tempo'&&(C.durationRequests(original).length||contract.constraints.some(c=>c.kind==='total_duration')))&&flat.some(t=>t.action[field]!==1))throw Object.assign(Error('简单素材请求未指定'+field+'，保持默认值1'),{code:'DESIGN_CONSTRAINT'});
 return true;
}
function fitTotal(compiled,contract){
 const targets=contract.constraints.filter(c=>c.kind==='total_duration');if(!targets.length)return compiled;
 if(targets.some(c=>c.seconds!==targets[0].seconds))throw Object.assign(Error('同一完整动作的总时长要求冲突'),{code:'REQUIREMENT_CONSTRAINT'});
 const P=require('./parts-agent.cjs'),D=require('./runtime-v03/check-spec.cjs'),base=P.validateDecision(compiled.decision,compiled.request).spec,target=targets[0].seconds,copy=structuredClone(base);
 const unlocked=copy.stages.flatMap((st,i)=>st.tracks.filter(t=>t.action.kind==='source'&&!contract.constraints.some(c=>c.kind==='numeric'&&c.field==='tempo'&&(c.stage===null||c.stage===i)&&(!c.parts.length||c.parts.some(p=>D.parts.groups[p].some(id=>D.parts.groups[t.part].includes(id)))))));
 let actual=D.check(copy).expected_duration_s;
 if(Math.abs(actual-target)>.001){
  if(!unlocked.length)throw Object.assign(Error('总时长与已锁定节奏冲突；不能擅自更改'),{code:'REQUIREMENT_CONSTRAINT'});
  const old=unlocked.map(t=>t.action.tempo);let lo=Math.max(...old.map(n=>.25/n)),hi=Math.min(...old.map(n=>3/n));
  for(let k=0;k<36;k++){const scale=(lo+hi)/2;unlocked.forEach((t,i)=>t.action.tempo=old[i]*scale);actual=D.check(copy).expected_duration_s;if(actual>target)lo=scale;else hi=scale;}
  if(Math.abs(actual-target)>.001)throw Object.assign(Error('指定总时长在当前素材、连接及节奏范围内无法满足'),{code:'REQUIREMENT_CONSTRAINT',details:{target_s:target,actual_s:actual}});
 }
 copy.duration={mode:'strict',target_s:target,tolerance_s:.001};
 return require('../desktop/advice-workflow.cjs').render(copy);
}
function amplitudeLimits(){
 const Bounds=require('./source-bounds.cjs');
 return require('./parts-catalog.cjs').catalog.map(s=>({id:s.id,name:s.name,aliases:s.aliases,provided_parts:s.provided_parts,input_amplitude_limits:Object.fromEntries(s.provided_parts.map(part=>{
  const reference=s.amplitude_reference_default||'mapping_neutral',rows=Bounds.bounds({source_id:s.id,source_range:{mode:'full'},amplitude_reference:reference},part);
  return[part,{reference,maximum:Math.min(2,...rows.map(b=>b.max_amplitude)),scope:'input_range_only; complete coupled curve checks still required'}];
 }))}));
}
function boundedCompile(plan,contract){
 const P=require('./parts-agent.cjs'),CP=require('./catalog-proposal.cjs'),Bounds=require('./source-bounds.cjs'),groups=require('./parts-catalog.cjs').parts;
 const narrowed=require('./design-space.cjs').narrow(plan,contract),original=CP.compile(narrowed.plan),draft=P.validateDecision(original.decision,original.request,'N_DESIGN_BOUNDS',{languageOnly:true}).draft_spec,copy=structuredClone(narrowed.plan),local_adjustments=[...narrowed.changes];
 for(const [i,s]of draft.stages.entries())for(const [j,t]of s.tracks.entries()){
  if(t.action.kind!=='source')continue;
  const locked=contract.constraints.some(c=>c.kind==='numeric'&&c.field==='amplitude'&&(c.stage===null||c.stage===i)&&(!c.parts.length||c.parts.some(p=>groups[p].some(id=>groups[t.part].includes(id)))));
  // Only the designer's free choice is bounded. Never rewrite a user lock,
  // invent a pose/track, clip curve points or change timing to hide a failure.
  if(!contract.autonomy.delegated||locked)continue;
  const rows=Bounds.bounds(t.action,t.part),cap=Math.min(2,...rows.map(b=>b.max_amplitude));
  if(t.action.amplitude<=cap+1e-8||cap<.1)continue;
  copy.stages[i].tracks[j].amplitude=cap;
  local_adjustments.push({field:`stages.${i}.tracks.${j}.action.amplitude`,stage:i+1,part:t.part,source_id:t.action.source_id,before:t.action.amplitude,after:cap,reason:'用户未锁定的系统设计幅度按真实素材、当前幅度参考位及配置输入限位计算上限；完整曲线仍须复检',basis:rows.filter(b=>b.max_amplitude<t.action.amplitude),source_kind:'system_design'});
 }
 return{...(local_adjustments.length?CP.compile(copy):original),local_adjustments};
}
function planFromSpec(spec){return{stages:spec.stages.map(s=>({tracks:s.tracks.map(t=>({part:t.part,...(t.action.kind==='source'?{source_id:t.action.source_id,amplitude:t.action.amplitude,amplitude_reference:t.action.amplitude_reference,tempo:t.action.tempo,repeat:t.action.repeat}:t.action.kind==='pose'?{pose_id:t.action.pose_id}:{hold_current:true}),start_s:t.start_s,entry_s:t.entry.duration_s,settle_s:t.hold.settle_s,hold_s:t.hold.minimum_s}))}))};}
function checkedDesign(bounded,contract){
 const P=require('./parts-agent.cjs'),Workflow=require('../desktop/advice-workflow.cjs'),Check=require('./advice-check.cjs'),groups=require('./parts-catalog.cjs').parts;
 let c=fitTotal(bounded,contract),parsed=null,connectionAlternative=null,applied=bounded.local_adjustments;const adjustments=[...bounded.local_adjustments],trials=[];
 const locked=(field,si,part)=>contract.constraints.some(r=>(field==='amplitude'?r.kind==='numeric'&&r.field===field:r.kind==='timing'&&r.field==='entry.duration_s')&&(r.stage===null||r.stage===si)&&(!r.parts.length||r.parts.some(p=>groups[p].some(id=>groups[part].includes(id)))));
 for(let round=0;round<=2;round++){
  parsed=P.validateDecision(c.decision,c.request);audit(contract.original_input,parsed.spec,{contract});
  const checked=Check.verify({...parsed,input:c.request,requirement_contract:contract});
  trials.push({round,spec_sha256:require('./plan-version.cjs').hash(require('./plan-version.cjs').content(parsed.spec)),changes_from_previous:structuredClone(applied),status:checked.pass?checked.status:'REJECTED',failure:checked.failure||null});
  if(checked.pass){
   // Preserve actual connector repairs from the complete trial in the effective
   // proposal; do not throw them away and return the pre-trial draft.
   const canonical=Workflow.render(checked.spec);audit(contract.original_input,canonical.verified.spec,{contract});
   return{...canonical,local_adjustments:adjustments,design_trials:trials,offline_design_trial:{status:checked.status,motion_sha256:checked.motion_sha256,duration_s:checked.duration_s,engine_sha256:checked.engine_sha256,repair:checked.repair}};
  }
  const errors=checked.failure?.details?.errors||[],neckFailure=checked.failure?.code==='OUTPUT_CHECK_FAILED'&&errors.some(x=>/颈部|歪头输入|俯仰输入|升降输入/.test(x)),peaks=checked.failure?.details?.peaks||[];
  let next=structuredClone(parsed.spec);const changes=[];let triedAlternative=false;
  const dynamicsScore=f=>f?.code==='NEW_SEAM_DYNAMICS'&&f.details?.peaks?.length?Math.max(...f.details.peaks.map(p=>Math.max(p.max_speed/p.speed_budget,Math.sqrt(p.max_acceleration/p.acceleration_budget)))):Infinity;
  // If the measured violation improved, use the remaining retry to continue
  // that direction; do not undo progress just because it has not passed yet.
  if(connectionAlternative&&dynamicsScore(checked.failure)<connectionAlternative.violation-1e-7)connectionAlternative=null;
  if(round<2&&contract.autonomy.delegated&&connectionAlternative){
   const alternative=connectionAlternative;connectionAlternative=null;next=structuredClone(alternative.spec);triedAlternative=true;
   for(const change of alternative.changes){const keys=change.field.split('.'),last=keys.pop();let target=next,previous=parsed.spec;for(const key of keys){target=target[key];previous=previous[key];}const before=previous[last];target[last]=change.after;changes.push({...change,before,reason:'前一连接候选未通过完整检查，回到同一源方案试验相反连接方向；未放宽阈值。'+change.reason});}
  }
  if(round<2&&contract.autonomy.delegated&&!triedAlternative&&checked.failure?.code==='NEW_SEAM_DYNAMICS'&&peaks.every(p=>['entry','settle','final_return','return_standby'].includes(p.kind))){
   // A design's compiled evidence describes the proposal, not a user timing
   // lock. Use the actual original request for the existing measured connector
   // policy. Amplitude reduction is not monotonic for a bridge: scaling toward
   // its reference can increase the distance from the incoming standby pose.
   const proposed=require('./generation-repair.cjs').propose(parsed.spec,{input:contract.original_input,evidence:[]},checked.failure);
   const alternatives=[];for(const candidate of proposed.changes.length?proposed.changes:proposed.boundary_candidates||[]){let change={...candidate};
    const m=change.field.match(/^stages\.(\d+)\.tracks\.(\d+)\.(entry\.duration_s|hold\.settle_s)$/),si=m?Number(m[1]):null,ti=m?Number(m[2]):null,t=m?next.stages[si].tracks[ti]:null;
    if(t&&contract.constraints.some(r=>r.kind==='timing'&&r.field===m[3]&&(r.stage===null||r.stage===si)&&(!r.parts.length||r.parts.some(p=>groups[p].some(id=>groups[t.part].includes(id))))))continue;
    if(change.field==='end_pose.transition_s'&&contract.constraints.some(r=>r.kind==='end_transition'))continue;
    if(!m&&change.field!=='end_pose.transition_s')continue;
    // The old policy's single-channel hint may report equal pitch positions
    // while head lift traverses a different pose. Prioritize extension then,
    // but keep its original shorter candidate as a bounded alternative. Neither
    // direction is accepted until the SAME complete motion passes all checks.
    if(t&&change.direction<0){const definition=require('./runtime-v03/check-spec.cjs').check(parsed.spec).stages[si].tracks[ti],displaced=definition.channels.some(id=>{const a=m[3]==='entry.duration_s'?definition.incoming[id]:definition.source?.last[id],b=m[3]==='entry.duration_s'?definition.first[id]:definition.last[id];return a&&b&&Math.abs(a[0]-b[0])>1e-7;});if(displaced)change={...change,direction:1,after:Math.round(Math.min(3,change.before*change.factor)*1000)/1000,reason:'同轨其他通道存在姿态位移，先试验延长连接；方向不是安全证明，仍须完整复检。'};}
    if(Math.abs(change.after-change.before)<.001)continue;
    const keys=change.field.split('.'),last=keys.pop();let target=next;for(const key of keys)target=target[key];target[last]=change.after;
    const tagged={...change,stage:m?si+1:null,part:t?.part||'all',source_id:t?.action.source_id,reason:'新增连接动态峰值未通过，依据实际速度/加速度和端点状态试调未锁定连接；不缩幅、不变速，完整复检后才采用。'+change.reason,source_kind:'system_design'};changes.push(tagged);
    const opposite=Math.round(Math.min(3,Math.max(.1,change.before*(change.direction>0?1/change.factor:change.factor)))*1000)/1000;if(Math.abs(opposite-change.before)>=.001&&opposite!==change.after)alternatives.push({...tagged,after:opposite,direction:-change.direction});
   }
   if(changes.length&&alternatives.length===changes.length)connectionAlternative={spec:structuredClone(parsed.spec),changes:alternatives,violation:dynamicsScore(checked.failure)};
  }
  if(round<2&&contract.autonomy.delegated&&!triedAlternative&&(neckFailure||checked.failure?.code==='NEW_SEAM_DYNAMICS'&&peaks.length&&peaks.every(p=>p.kind==='full_repeat')))for(const[si,s]of next.stages.entries())for(const[ti,t]of s.tracks.entries()){
   if(t.action.kind!=='source'||!t.part.startsWith('head')||!neckFailure&&!peaks.some(p=>p.stage_id===s.id&&p.track_id===t.id))continue;
   if(!locked('amplitude',si,t.part)&&t.action.amplitude>.1+1e-7){const before=t.action.amplitude,after=Math.max(.1,Math.floor(before*.8*1e6)/1e6);t.action.amplitude=after;changes.push({field:`stages.${si}.tracks.${ti}.action.amplitude`,stage:si+1,part:t.part,source_id:t.action.source_id,before,after,reason:'完整曲线真实检查失败后，仅对未锁定的头部设计幅度作有界试调；不是已证明安全，须再次完整检查',source_kind:'system_design'});}
   if(neckFailure&&!locked('entry',si,t.part)&&t.entry.duration_s>.1+1e-7&&s.duration_s===undefined){const before=t.entry.duration_s,after=Math.max(.1,Math.round(before*2/3*1000)/1000);t.entry.duration_s=after;changes.push({field:`stages.${si}.tracks.${ti}.entry.duration_s`,stage:si+1,part:t.part,before,after,reason:'头部联动/过冲失败后试调未锁定的进入连接，保留素材与开始偏移，完整复检后才可采用',source_kind:'system_design'});}
  }
  if(!changes.length){const e=Object.assign(Error(checked.failure?.message||'设计完整曲线试算未通过'),{code:checked.failure?.code||'DESIGN_TRIAL_FAILED',details:{...(checked.failure?.details||{}),design_trials:trials},candidate:{plan:planFromSpec(parsed.spec),assumptions:['该候选是工具实际试算的有效参数；尚未通过，不声称可执行。']}});throw e;}
  adjustments.push(...changes);applied=changes;c=fitTotal(Workflow.render(next),contract);
 }
 throw Error('Unreachable design trial state');
}
async function prepare(original,options={}){
 if(require('./trajectory-agent.cjs').requested(original)){const p=await require('./trajectory-agent.cjs').parse(original,options);return{...p,...require('./trajectory-agent.cjs').render(p.spec,p.requirement_contract),assumptions:p.notes,origin:'controlled_trajectory_v04'};}
 const R=require('./requirement-contract.cjs'),contract=options.contract||R.create(original);try{R.preflight(contract);}catch(e){if(e.code==='REQUIREMENT_UNSUPPORTED')return {question:e.message,original_request:original,requirement_contract:contract,capability_limit:e.details};throw e;}
 const p=await prepareInternal(original,{...options,contract});if(p.question)return {...p,requirement_contract:contract};
 let out=p;
 if(p.decision){const c=fitTotal(p,contract),checked=require('./parts-agent.cjs').validateDecision(c.decision,c.request);audit(original,checked.spec,{contract});out={...p,...c,choices:R.choices(contract,checked.spec)};}
 return {...out,requirement_contract:contract,assumptions:[...(out.assumptions||[]),...(contract.constraints.some(c=>c.kind==='total_duration')?['完整总时长包含入口、运动、保持、收稳及最终回位；未锁定的节奏可据此设计并复核。']:[])]};
}
// Explanations are audit metadata, never executable fields or tool evidence.
// Keep the provider's complete text; bound only the UI summary, independently
// of the plan, contract and serialized-curve checks below.
function explanationNotes(value){
 const raw=value===undefined?[]:typeof value==='string'?[value]:value;
 if(!Array.isArray(raw)||raw.some(s=>typeof s!=='string')||raw.reduce((n,s)=>n+s.length,0)>45000)throw Object.assign(Error('设计说明须为文字列表，且不超过模型回复容量'),{code:'DESIGN_FORMAT'});
 const display=raw.slice(0,12).map(s=>s.length>300?s.slice(0,275)+'…（完整说明保留在模型原始记录）':s);
 return{model_assumptions_raw:raw,model_assumptions:display,explanation_normalization:{kind:'DISPLAY_METADATA_ONLY',applied:typeof value==='string'||raw.length>12||raw.some(s=>s.length>300),raw_count:raw.length,raw_lengths:raw.map(s=>s.length),display_count:display.length,executable_plan_changed:false}};
}
async function prepareInternal(original,{model=require('./model.cjs'),contract}={}){
 const assumptions=['未锁定参数以幅度1倍、节奏1倍、完整素材1组为起点；委托设计时可按目标选择，实际值与来源另列；连接和回位均实际检查，挥摆素材与进入姿态匹配时默认入口0秒。'];
 const d=defaults(original);if(d)return{...d,assumptions:[...d.assumptions,...assumptions],origin:'designer_defaults',original_request:original};
 const durations=C.durationRequests(original);
 if(durations.length&&C.delayed(original)&&!/(?:节奏|速度|幅度|重复|裁取|截断|组|遍)/.test(original)){
  const without=original.replace(/(?:持续|时长)\s*([一二两三四五六半零]|\d+(?:\.\d+)?)\s*秒/g,'');
  const raw=require('./parallel-request.cjs').compile(without);
  if(raw){
   const spec=require('./parts-agent.cjs').validateDecision(raw,without).spec;
   for(const duration of durations){const tracks=spec.stages[0].tracks.filter(t=>C.family(t.action.source_id)===duration.family);if(!tracks.length)throw Error('持续时长的部位无法定位');for(const tr of tracks)tr.action.tempo=require('./parts-catalog.cjs').catalog.find(s=>s.id===tr.action.source_id).duration_s/duration.seconds;}
   const c=require('../desktop/advice-workflow.cjs').render(spec);
   return{original_request:original,request:c.request,decision:c.decision,assumptions:['按你指定的运动持续时长计算节奏，保留完整素材；这是设计建议中的显式变速，并非仍使用1倍节奏。','持续时长指素材运动段；默认入口连接与最终回待机另计，延迟指进入连接的开始。'],origin:'duration_driven_design'};
  }
 }
 const R=require('./requirement-contract.cjs');
 if(!contract.constraints.some(c=>c.kind==='forbidden_motion'&&c.motion==='wave')&&/挥手|挥摆|挥挥/.test(original)&&!C.delayed(original)&&C.mentions(original).every(m=>m.family==='wave')&&!/先.+(?:再|然后)|同时|并行/.test(original)){
  const ids=C.waveChoices(original),sides=ids.length?ids.map(id=>id==='W_LEFT'?'left_arm':'right_arm'):/挥挥左手/.test(original)?['left_arm']:['right_arm'];
  const tracks=sides.map(part=>({part,source_id:part==='left_arm'?'W_LEFT':'W_RIGHT'}));
  for(const t of tracks)for(const c of contract.constraints.filter(c=>c.kind==='numeric'&&(!c.parts.length||c.parts.includes(t.part))))t[c.field]=c.value;
  const c=require('./catalog-proposal.cjs').compile({stages:[{tracks}]});return {...c,original_request:original,assumptions,origin:'registered_wave_design'};
 }
 if(C.mentions(original).length&&(!requested(original)||require('./parallel-request.cjs').compile(original))&&!/打招呼|问好|欢迎|自行选择|你选|随便|你决定/.test(original))return{request:original,assumptions,origin:'registered_motion_defaults',original_request:original};
 // A bounded catalog recipe for the common greeting brief. Extra constraints
 // are deliberately left to the model design path, not silently discarded.
 if(/打招呼|问好|欢迎/.test(original)&&C.mentions(original).every(m=>m.word==='打招呼')&&!/倍|组|次|同时|眼|声|轮|腿|跳/.test(original)){
  const R=require('./requirement-contract.cjs'),locked=R.channels(contract),groups=require('./parts-catalog.cjs').parts,forbidWave=contract.constraints.some(c=>c.kind==='forbidden_motion'&&c.motion==='wave');
  let tracks=forbidWave?[{part:'head_yaw',source_id:'M02'}]:[{part:'head',source_id:'M08'},{part:'right_arm',source_id:'M08'}];
  tracks=tracks.filter(t=>!groups[t.part].some(id=>locked.includes(id)));
  if(!tracks.length&&!locked.includes('Param23')&&!forbidWave)tracks=[{part:'right_arm',source_id:'W_RIGHT'}];
  if(tracks.length){
   for(const t of tracks)for(const c of contract.constraints.filter(c=>c.kind==='numeric'&&(!c.parts.length||c.parts.some(p=>groups[p].some(id=>groups[t.part].includes(id))))))t[c.field]=c.value;
   if(contract.autonomy.delegated&&/温柔|克制/.test(original))for(const t of tracks){if(!contract.constraints.some(c=>c.kind==='numeric'&&c.field==='amplitude'))t.amplitude=.7;}
   const c=require('./catalog-proposal.cjs').compile({stages:[{tracks}]});
   return {...c,original_request:original,assumptions:[...assumptions,'设计选择：使用登记素材中符合部位限定的头手表现；具体情绪感染力需预览与真机评价。'],origin:'registered_greeting_design'};
  }

 }
 const catalog=require('./parts-catalog.cjs');
 const system='你是机器人动作设计助手。用户授权根据粗略描述设计。只使用给定登记素材和姿态，返回JSON {"request":"完整中文制作建议，不超过900字","assumptions":["实际设计选择和默认参数"]}。保留用户明确的部位、动作、顺序、时间、幅度、节奏和次数；用户委托设计时，未锁定数值可以按风格在合法范围内选择（幅度0.1～2、节奏0.25～3、组数1～4）；默认1只是起点。明确数值必须保留。入口及回位仍按现有工具检查。不填猜测的总时长。可以选择适合情绪的登记素材、顺序或不同部位并行；并行必须同阶段，start_s为进入连接的起点。不得承诺通过、不得编造新素材、声音或眼睛控制、不得说检查已执行。若需求含工具不支持的内容，返回 {"request":"","assumptions":[],"question":"具体不支持项和可选替代"}。';
 const structured=' 优先返回结构化设计 {"plan":{"stages":[{"tracks":[{"part":"right_arm","source_id":"W_RIGHT","start_s":0},{"part":"head","source_id":"M01","start_s":2}]}]},"assumptions":["设计选择"]}。上例仅解释结构，不能照抄覆盖用户要求。每条轨道允许part、source_id或pose_id或hold_current:true、start_s、entry_s、settle_s、hold_s，以及运动轨道的amplitude、tempo、repeat。阶段只含tracks；最终回待机由工具处理。不需要填写text或evidence，程序将依据设计方案编译规范文本。双手挥手展开为W_LEFT/left_arm和W_RIGHT/right_arm两条轨道，不能选其中一只。保持姿态和持续运动要区分。同阶段通道不能冲突；不同阶段可重复使用同一部位。用户未锁定的数值可以按风格设计，也可省略取默认。设计说明必须标明系统选择，不得伪造用户原话。只返回JSON。';
 const space=require('./design-space.cjs').information(contract),payload=JSON.stringify({user_request:original,requirements:contract,sources:amplitudeLimits(),poses:catalog.poses,design_space:space});
 let r,feedback=null;
 for(let attempt=0;attempt<2;attempt++){
  r=await model.parseModel(payload,feedback,{system:system+structured+' 必须遵守design_space中实际通道归属和source_constraints。head包含四路颈部输入，不可再并列head_lift/head_pitch等子部位；修改start_s无法消除占用冲突。禁止点头时，未知是否点头的俯仰运动也不能选，用eligible_parts中的其他部位设计。'});
  if(!r.decision?.plan)break;
  try{
   const p=r.decision,explanation=explanationNotes(p.assumptions);
   const c=checkedDesign(boundedCompile(p.plan,contract),contract);
   const notes=c.local_adjustments.map(x=>x.kind==='part_selection'?`实际设计选择：第${x.stage}阶段/${x.source_id}由${x.before}限定为${x.after.join('、')}，避开其他轨道及原始禁止要求；完整曲线已重新检查。`:x.kind==='amplitude_reference'?`实际设计选择：第${x.stage}阶段/${x.part}以配置待机姿态为调幅参考；${x.reason}`:`实际设计修正：${x.stage?'第'+x.stage+'阶段/'+x.part:'最后回待机'}/${x.field.endsWith('amplitude')?'幅度':x.field.endsWith('entry.duration_s')?'进入连接秒数':x.field.endsWith('hold.settle_s')?'末端收稳秒数':'回位连接秒数'}由${x.before}调整为${x.after}；仅涉及用户未锁定数值，完整曲线已重新试算，素材、次数与开始偏移保留。`);
   return{...c,original_request:original,...explanation,assumptions:[...assumptions,...(notes.length?notes:explanation.model_assumptions)],origin:'structured_catalog_design'};
  }catch(e){if(attempt===1)throw e;feedback={protocol:'catalog_design_v1',candidate:e.candidate||r.decision,original_request:original,requirements:contract,output_schema:'catalog_design_v1',failure:{code:e.code||'DESIGN_PLAN',message:e.message,details:e.details||null,design_space:space},instruction:'保留原始需求，修复方案遗漏或冲突；不要把工具失败说成用户缺少内部字段。'};}
 }
 const p=r.decision;if(!p||typeof p.request!=='string'||p.request.length>900)throw Object.assign(Error('设计草案未完整返回，原要求保留，请重试。'),{code:'DESIGN_FORMAT'});
 const explanation=explanationNotes(p.assumptions);
 if(!p.request.trim())return{question:p.question||'当前登记素材不能覆盖这项要求，请选择头部和手臂动作。',original_request:original};
 return{request:p.request,...explanation,assumptions:explanation.model_assumptions,original_request:original,origin:'model_design_proposal'};
}
module.exports={explanationNotes,capability,requested,rough,unresolvedHand,defaults,prepare,audit,fitTotal,amplitudeLimits,boundedCompile,checkedDesign,planFromSpec};
