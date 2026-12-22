'use strict';
// MotionSpec 0.2: deterministic sequential stage compiler. No LLM or hardware I/O.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const L=require('./single-source/motionspec.cjs'),C=require('./single-source/engine/continuity'),N=require('./single-source/engine/part-native'),D=require('./single-source/continuous-repeat-check.cjs');
const {M,R,G,config,standby,policy,GROUPS}=L,ROOT=__dirname,VERSION='0.2.0',clone=x=>structuredClone(x),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(path.join(ROOT,f),'utf8')),schema=read('MotionSpec.schema.json'),catalog=read('single-source/catalog.json'),resolved=G.resolve(config,{maxDuration:120,bodyOnly:true,outputPolicy:'expanded-output-v1'});
function fail(code,message,details=null){throw Object.assign(Error(message),{code,details});}
const ok=(condition,...args)=>{if(!condition)fail(...args);};
function verifyVendor(){for(const f of read('vendor-manifest.json').files)ok(sha(fs.readFileSync(path.join(ROOT,f.file)))===f.sha256,'DEPENDENCY_CHANGED','工具或配置快照改变，请建立新版本：'+f.file);}
function schemaErrors(input){const errors=L.schemaErrors(input,schema);if(Array.isArray(input?.stages)&&input.stages.length<1)errors.push('$.stages: 至少一个阶段');return errors;}
function normalize(input){
 const errors=schemaErrors(input);
 ok(!errors.length,'INVALID_SPEC','MotionSpec 0.2字段校验失败',errors);
 const topDefaults={coordinate_frame:'robot',transition:{mode:'auto_c2',duration_s:.6},duration:{mode:'derived',target_s:null,tolerance_s:.05},end_pose:{mode:'configured_standby',transition_s:.8}};
 const spec={...clone(topDefaults),...clone(input)},defaults=Object.keys(topDefaults).filter(k=>!Object.hasOwn(input,k)).map(field=>({field,value:clone(spec[field])}));
 ok(new Set(input.stages.map(x=>x.id)).size===input.stages.length,'DUPLICATE_STAGE','阶段id必须唯一');
 ok(spec.duration.mode==='derived'?spec.duration.target_s===null:spec.duration.target_s!==null,'DURATION_CONFLICT','derived要求target_s为null；strict/advisory要求填写目标秒数');
 spec.stages=input.stages.map((stage,i)=>{
  const params=Object.fromEntries(Object.entries(stage).filter(([key])=>['source_id','amplitude_reference','amplitude','tempo','repeat','repeat_mode','repeat_join_s','repeat_section','locks'].includes(key)));
  const normalized=L.normalize({schema_version:'0.1.0',id:'S'+(i+1),name:stage.name||stage.id,intent:input.intent,...params,end_pose:{mode:'transformed_source_end',transition_s:.8}});
  const keys=['source_id','amplitude_reference','amplitude','tempo','repeat','repeat_mode','repeat_join_s','locks'];if(normalized.spec.repeat_section)keys.push('repeat_section');
  const result={id:stage.id,...(stage.name?{name:stage.name}:{}),...Object.fromEntries(keys.map(k=>[k,clone(normalized.spec[k])])),source_range:{mode:'full',start_s:null,end_s:null,...stage.source_range},missing_channels:'source_defaults',...(stage.transition?{transition:clone(stage.transition)}:{})};
  ok(i!==0||!stage.transition,'FIRST_STAGE_TRANSITION','第一阶段没有前一阶段，不能设置transition；本版不猜测机器人当前姿态');
  const range=result.source_range;
  ok(range.mode==='full'?range.start_s===null&&range.end_s===null:Number.isFinite(range.start_s)&&Number.isFinite(range.end_s)&&range.start_s<range.end_s,'SOURCE_RANGE_CONFLICT','full范围必须为null；explicit必须给出递增的start_s/end_s',{stage_id:stage.id});
  ok(!result.locks.source_timing||range.mode==='full','LOCK_CONFLICT','锁定完整源时序时不能裁剪素材',{stage_id:stage.id});
  for(const key of keys)if(!Object.hasOwn(stage,key))defaults.push({field:'stages['+i+'].'+key,value:clone(result[key])});
  for(const key of['source_range','missing_channels'])if(!Object.hasOwn(stage,key))defaults.push({field:'stages['+i+'].'+key,value:clone(result[key])});
  if(stage.amplitude)for(const key of Object.keys(GROUPS))if(!Object.hasOwn(stage.amplitude,key))defaults.push({field:'stages['+i+'].amplitude.'+key,value:1});
  return result;
 });
 return{spec,defaultsApplied:defaults};
}
function records(curve){let t=curve.Segments[0],q=curve.Segments[1],rows=[];for(let i=2;i<curve.Segments.length;){const type=curve.Segments[i++],values=curve.Segments.slice(i,i+(type===1?6:2));i+=values.length;rows.push({type,t0:t,q0:q,t1:values.at(-2),q1:values.at(-1),values});t=values.at(-2);q=values.at(-1);}return rows;}
function slice(curve,T,a,b){
 const end=b-a,out=[0,L.state(curve,T,a,1)[0]];
 for(const segment of records(curve)){const left=Math.max(a,segment.t0),right=Math.min(b,segment.t1);if(right-left<=1e-12)continue;const part=C.section(segment,left,right);out.push(part.type);for(let k=0;k<part.values.length;k+=2){let t=part.values[k]-a;if(Math.abs(t-end)<1e-9)t=end;out.push(t,part.values[k+1]);}}
 ok(out.length>=5,'EMPTY_RANGE','素材范围未包含有效曲线段：'+curve.Id);return{...clone(curve),Segments:out};
}
function count(m){R.recount(m);m.Meta.UserDataCount=m.UserData.length;m.Meta.TotalUserDataSize=m.UserData.reduce((sum,e)=>sum+Buffer.byteLength(e.Value,'utf8'),0);return m;}
function prepareSource(stage){
 const original=L.sourceFor(stage.source_id),entry=clone(original.entry),T=original.motion.Meta.Duration;
 if(stage.source_range.mode==='full')return{...original,range:[0,T],original_sha256:entry.sha256};
 const {start_s:a,end_s:b}=stage.source_range;ok(a>=0&&b<=T+1e-9,'SOURCE_RANGE_LIMIT','素材范围超出原文件时长',{stage_id:stage.id,requested:[a,b],source_duration_s:T});
 const completed=L.completeSource(original.motion).motion,provided=new Set(original.motion.Curves.map(c=>c.Id));
 const m=clone(original.motion);m.Curves=completed.Curves.filter(c=>provided.has(c.Id)).map(c=>slice(c,T,a,b));m.Meta.Duration=b-a;m.Meta.Loop=false;
 m.UserData=(original.motion.UserData||[]).filter(e=>e.Time>=a&&(e.Time<b||b===T&&e.Time===b)).map(e=>({...e,Time:e.Time-a}));count(m);
 const originalHash=entry.sha256;entry.sha256=sha(JSON.stringify(m));entry.file=entry.file+'#source_range='+a+':'+b;
 if(entry.continuous_repeat){const p=entry.continuous_repeat;entry.continuous_repeat={...p,start_s:p.start_s-a,end_s:p.end_s-a,source_sha256:entry.sha256};}
 return{entry,motion:m,range:[a,b],original_sha256:originalHash};
}
function compileStage(stage,index,intent){
 try{
  const prepared=prepareSource(stage),local={schema_version:'0.1.0',id:'S'+(index+1),name:stage.name||stage.id,intent,source_id:stage.source_id,end_pose:{mode:'transformed_source_end',transition_s:.8}};
  for(const key of['amplitude_reference','amplitude','tempo','repeat','repeat_mode','repeat_join_s','locks'])local[key]=clone(stage[key]);
  if(stage.repeat_section){local.repeat_section=clone(stage.repeat_section);for(const k of['start_s','end_s'])local.repeat_section[k]-=prepared.range[0];}
  const result=L.build(local,stage.source_range.mode==='full'?null:prepared);
  ok(result.plan.return_actual_s===0,'INTERNAL_RETURN','中间阶段不得附加统一待机归位');
  return{stage,prepared,result,source_id:stage.source_id,id:stage.id};
 }catch(error){error.details={stage_index:index+1,stage_id:stage.id,source_id:stage.source_id,cause_details:error.details??null};throw error;}
}
const equal=(a,b)=>a.every((x,i)=>Number.isFinite(x)&&Number.isFinite(b[i])&&Math.abs(x-b[i])<=[1e-8,1e-6,1e-4][i]);
function append(out,source,offset){for(let j=2;j<source.length;){const k=source[j++];out.push(k);for(let n=0;n<(k===1?3:1);n++)out.push(source[j++]+offset,source[j++]);}}
function connect(curve,a,b,t,h,kind,joins){
 ok(a.concat(b).every(Number.isFinite),'INVALID_ENDPOINT','接缝端点导数不是有限值：'+curve.Id);
 if(curve.Id==='ParamAngleY'&&a[0]*b[0]<0){curve.Segments.push(...N.bridge(a,[0,0,0],t,h/2),...N.bridge([0,0,0],b,t+h/2,h/2));for(let k=0;k<=6;k++)joins.push({id:curve.Id,time:t+h*k/6,kind});}
 else{curve.Segments.push(...N.bridge(a,b,t,h));for(let k=0;k<=3;k++)joins.push({id:curve.Id,time:t+h*k/3,kind});}
}
function unifyChannels(stages){
 const extras=[...new Set(stages.flatMap(s=>s.result.motion.Curves.map(c=>c.Id).filter(id=>!G.IDS.includes(id))))],fill=[];
 for(const id of extras){let previous=null;const initial=stages.find(s=>s.result.motion.Curves.some(c=>c.Id===id)).result.motion.Curves.find(c=>c.Id===id).Segments[1];
  for(const s of stages){const m=s.result.motion,T=m.Meta.Duration,c=m.Curves.find(c=>c.Id===id);if(c)previous=L.state(c,T,T,-1)[0];else{const value=previous??initial;m.Curves.push({Target:'Parameter',Id:id,Segments:[0,value,0,T,value]});fill.push({stage_id:s.id,id,value,basis:previous===null?'首次提供该通道的素材首值，数值保持，不推断眼睛/声音含义':'上一阶段末值保持'});previous=value;}}
 }
 return{ids:[...G.IDS,...extras],extras,fill};
}
function guardSeams(motion,connections,stages){
 const mapped=D.physical(motion,M,config),baselines=stages.map(s=>new Map(D.physical(s.result.motion,M,config).map(m=>[m.id,D.finitePeaks(m,M)]))),rows=[];
 for(const connection of connections.filter(c=>c.duration_s>0))for(const model of mapped){
  const from=baselines[connection.from_index].get(model.id),to=connection.to_index===null?null:baselines[connection.to_index].get(model.id),reference=resolved.limits.find(x=>x.id===model.id),speedBudget=Math.max(reference.speedReference,from.speed,to?.speed||0),accelerationBudget=Math.max(reference.accelerationReference,from.acceleration,to?.acceleration||0);
  const p=M.analyzeModel(M.clipModel(model,connection.start_s,connection.end_s)),finite=Number.isFinite(p.maxSpeed)&&Number.isFinite(p.maxAcceleration),pass=finite&&p.maxSpeed<=speedBudget*1.005+1e-7&&p.maxAcceleration<=accelerationBudget*1.005+1e-6;
  rows.push({kind:connection.kind,from:connection.from,to:connection.to,id:model.id,start_s:connection.start_s,end_s:connection.end_s,source_finite_speed:from.speed,next_finite_speed:to?.speed??null,source_finite_acceleration:from.acceleration,next_finite_acceleration:to?.acceleration??null,speed_budget:speedBudget,acceleration_budget:accelerationBudget,max_speed:Number.isFinite(p.maxSpeed)?p.maxSpeed:null,max_acceleration:Number.isFinite(p.maxAcceleration)?p.maxAcceleration:null,position_jumps:p.positionJumps,velocity_jumps:p.velocityJumps,finite,pass});
 }
 return{pass:rows.every(x=>x.pass),rows,scope:'新增阶段连接、完整素材重复连接和最后归位；连续主体接缝另有逐段检查；原段动态仅作参考提示',policy:'峰值不超过相邻已变换阶段有限连续段峰值与软件参考的较大值，允许0.5%数值余量；无界原接点不扩大预算；不自动改幅度或节奏',peak_method:'直线/Bezier导数及根搜索；非线性颈部联动分段根搜索估计，非硬件测量',hardware_validated:false};
}
function build(input){
 verifyVendor();const {spec,defaultsApplied}=normalize(input),stages=spec.stages.map((s,i)=>compileStage(s,i,spec.intent)),union=unifyChannels(stages),joins=[],timeline=[],connections=[],visualJoins=[];
 let m=clone(stages[0].result.motion),t=m.Meta.Duration;
 const addStageJoins=(s,offset)=>joins.push(...s.result.report.checks.newJoins.map(j=>({id:j.id,time:j.time+offset,kind:'stage:'+s.id+':'+j.kind})));
 const stageTimeline=(s,index,start)=>({kind:'stage',stage_index:index+1,stage_id:s.id,source_id:s.source_id,start_s:start,end_s:start+s.result.motion.Meta.Duration,duration_s:s.result.motion.Meta.Duration,source_range_s:s.prepared.range,source_sha256:s.prepared.original_sha256,tempo:s.stage.tempo,amplitude:clone(s.stage.amplitude),repeat:s.stage.repeat,repeat_mode:s.stage.repeat_mode,internal_timeline:s.result.plan.timeline.map(p=>({...clone(p),start_s:p.start_s+start,end_s:p.end_s+start}))});
 timeline.push(stageTimeline(stages[0],0,0));addStageJoins(stages[0],0);
 for(let i=1;i<stages.length;i++){
  const next=stages[i],Tnext=next.result.motion.Meta.Duration,states=union.ids.map(id=>({id,a:L.state(m.Curves.find(c=>c.Id===id),t,t,-1),b:L.state(next.result.motion.Curves.find(c=>c.Id===id),Tnext,0,1)}));
  const direct=states.every(s=>G.IDS.includes(s.id)?equal(s.a,s.b):Math.abs(s.a[0]-s.b[0])<=1e-8),requested=next.stage.transition||spec.transition,h=direct?0:requested.duration_s,start=t+h;
  const connection={kind:'stage_join',from_index:i-1,to_index:i,from:stages[i-1].id,to:next.id,start_s:t,end_s:start,duration_s:h,requested_duration_s:requested.duration_s,direct,reason:direct?'机械q/v/a和表达值匹配，直接衔接':'状态不匹配，插入共同时间轴C2连接；表达通道有界线性C0连接'};
  for(const s of states){const curve=m.Curves.find(c=>c.Id===s.id),src=next.result.motion.Curves.find(c=>c.Id===s.id);if(h){if(G.IDS.includes(s.id))connect(curve,s.a,s.b,t,h,'stage-transition',joins);else{curve.Segments.push(0,start,s.b[0]);visualJoins.push({id:s.id,start_s:t,end_s:start,from:connection.from,to:connection.to,continuity:'C0'});}}else if(G.IDS.includes(s.id))joins.push({id:s.id,time:t,kind:'direct-stage-transition'});append(curve.Segments,src.Segments,start);}
  m.UserData.push(...next.result.motion.UserData.map(e=>({...e,Time:e.Time+start})));connections.push(connection);if(h)timeline.push(connection);timeline.push(stageTimeline(next,i,start));addStageJoins(next,start);t=start+Tnext;
 }
 const lastSourceEnd=Object.fromEntries(G.IDS.map(id=>[id,L.state(m.Curves.find(c=>c.Id===id),t,t,-1)]));let returnDuration=0;
 if(spec.end_pose.mode==='configured_standby'&&G.IDS.some(id=>!equal(lastSourceEnd[id],[standby.values[id],0,0]))){
  returnDuration=spec.end_pose.transition_s;const end=t+returnDuration;
  for(const c of m.Curves){const a=L.state(c,t,t,-1);if(G.IDS.includes(c.Id))connect(c,a,[standby.values[c.Id],0,0],t,returnDuration,'final-return-standby',joins);else c.Segments.push(0,end,a[0]);}
  const row={kind:'return_standby',from_index:stages.length-1,to_index:null,from:stages.at(-1).id,to:'configured_standby',start_s:t,end_s:end,duration_s:returnDuration};connections.push(row);timeline.push(row);t=end;
 }
 ok(t<=policy.max_duration_s,'DURATION_LIMIT','完整动作超过120秒，不自动变速或裁剪',{actual_s:t});
 m.Meta.Duration=t;m.Meta.Fps=Math.max(...stages.map(s=>s.result.motion.Meta.Fps));m.Meta.Loop=false;m.Meta.AreBeziersRestricted=false;
 m.Curves.sort((a,b)=>union.ids.indexOf(a.Id)-union.ids.indexOf(b.Id));count(m);
 const durationError=spec.duration.target_s===null?null:t-spec.duration.target_s;
 ok(spec.duration.mode!=='strict'||Math.abs(durationError)<=spec.duration.tolerance_s+1e-9,'DURATION_MISMATCH','严格总时长与各段及衔接计算结果冲突；不会自动改变参数',{actual_s:t,target_s:spec.duration.target_s,error_s:durationError});
 const checks=L.review(m,joins);ok(checks.pass,'OUTPUT_CHECK_FAILED','完整动作角度或新接缝检查失败，本次不输出动作',checks.errors);
 const internalConnections=timeline.filter(x=>x.kind==='stage').flatMap(x=>x.internal_timeline.filter(p=>p.kind==='repeat_join').map(p=>({...p,kind:'stage_full_repeat_join',from_index:x.stage_index-1,to_index:x.stage_index-1,from:x.stage_id,to:x.stage_id,duration_s:p.end_s-p.start_s})));
 const seams=guardSeams(m,connections.concat(internalConnections),stages);ok(seams.pass,'STAGE_SEAM_DYNAMICS','新增连接的动态峰值过大；请调整对应连接时长或明确修改素材参数。端点带速度/加速度时，单纯延长也可能增大过冲；没有自动改动幅度或节奏',seams.rows.filter(x=>!x.pass));
 const endChecks=G.IDS.map(id=>{const actual=L.state(m.Curves.find(c=>c.Id===id),t,t,-1),target=spec.end_pose.mode==='configured_standby'?[standby.values[id],0,0]:lastSourceEnd[id];return{id,actual,target,pass:equal(actual,target)};});ok(endChecks.every(x=>x.pass),'END_POSE_FAILED','整体结束姿态检查失败',endChecks);
 const json=JSON.stringify(m,null,2)+'\n',profile=G.output.profile(json.trimEnd(),m,resolved.options),saved=JSON.parse(json),savedReview=L.review(saved,joins);ok(savedReview.pass,'SERIALIZATION_FAILED','序列化后检查失败',savedReview.errors);
 const warnings=stages.flatMap(s=>s.result.report.warnings.map(w=>({...clone(w),stage_id:s.id})));for(const w of checks.referenceWarnings)warnings.push({kind:'whole_motion_dynamic_reference',...w});
 if(union.extras.length)warnings.push({kind:'non_mechanical_stage_alignment',message:'原表达数值同步拼接；缺失阶段保持上一末值，首段缺失使用该通道首次提供素材的首值。只保证数值C0，不承诺真机眼睛/声音执行。',ids:union.extras});
 if(spec.duration.mode==='advisory'&&Math.abs(durationError)>spec.duration.tolerance_s)warnings.push({kind:'duration_target',actual_s:t,error_s:durationError,message:'保留各段明确参数，近似总时长未满足'});
 const manifests=stages.map(s=>({stage_id:s.id,source_id:s.source_id,source_sha256:s.prepared.original_sha256,selected_source_sha256:s.prepared.entry.sha256,source_range_s:s.prepared.range,provided_channels:s.prepared.motion.Curves.map(c=>c.Id),parameters:s.result.plan.parameters,added_channels:s.result.plan.added_channels,continuous_repeat:s.result.plan.continuous_repeat,stage_duration_s:s.result.motion.Meta.Duration,standalone_stage_sha256:s.result.report.output_sha256,aligned_stage_sha256:sha(JSON.stringify(count(clone(s.result.motion)),null,2)+'\n'),stage_plan:s.result.plan}));
 const plan={schema_version:'motion-plan-0.2.0',generator_version:VERSION,spec_id:spec.id,normalized_spec:spec,defaults_applied:defaultsApplied,implementation_sha256:sha(fs.readFileSync(__filename)),schema_sha256:sha(fs.readFileSync(path.join(ROOT,'MotionSpec.schema.json'))),vendor_manifest_sha256:sha(fs.readFileSync(path.join(ROOT,'vendor-manifest.json'))),catalog_version:catalog.version,catalog_sha256:sha(fs.readFileSync(path.join(ROOT,'single-source/catalog.json'))),actual_duration_s:t,timeline,stages:manifests,connections,non_mechanical_fill:union.fill,visual_joins:visualJoins,return_actual_s:returnDuration,entry_transition_s:0,automatic_adjustments:[],output_loop:false,end_pose_profile:standby.id,missing_channel_policy:'机械缺失通道沿用单源source_defaults；不继承前段机械末态。各阶段的added_channels逐项列明。',source_preservation:'选定范围内的源曲线只做幅度/时间仿射变换及已声明重复；阶段衔接在各段之外新增，不替换原段；完整素材中的原有归位不会自行删除'};
 const report={schema_version:'motion-check-0.2.0',spec_id:spec.id,status:warnings.length?'PASS_WITH_WARNINGS':'PASS',offline_checks_pass:true,hardware_validated:false,output_sha256:sha(json),plan_sha256:sha(JSON.stringify(plan)),checks:{...savedReview,stage_count:stages.length,stage_checks:stages.map(s=>({stage_id:s.id,source_id:s.source_id,...s.result.report})),stage_seams:seams,end_pose:endChecks,duration:{...spec.duration,actual_s:t,error_s:durationError},serialization_roundtrip:true,output:profile,requested_amplitudes_preserved:true,requested_tempos_preserved:true,no_automatic_intermediate_standby:true},warnings,verification_scope:'逐段沿用0.1检查，整体验证输入/未截断舵机角度、位置连续、新增接缝输入及舵机C2、接缝有限动态预算、最终姿态、时长、Meta、文件资源；原接点动态仍为参考提示',not_checked:['机器人实际进入姿态','硬件负载、扭矩、温升、驱动跟踪','身体碰撞与自碰撞','眼睛及声音服务执行','情绪含义、自然度和真人评分']};
 return{spec,plan,motion:saved,json,report};
}
function writeResult(input,outDir){
 let r;try{r=build(input);}catch(e){fs.mkdirSync(outDir,{recursive:true});fs.writeFileSync(path.join(outDir,'last-run.json'),JSON.stringify({status:'REJECTED',code:e.code||'ENGINE_ERROR',message:e.message,details:e.details??null,current_run_produced_motion:false,previous_files_are_not_current_results:true},null,2)+'\n');throw e;}
 fs.mkdirSync(outDir,{recursive:true});const contents=[[r.spec.id+'.motion3.json',r.json],[r.spec.id+'.spec.json',JSON.stringify(r.spec,null,2)+'\n'],[r.spec.id+'.plan.json',JSON.stringify(r.plan,null,2)+'\n'],[r.spec.id+'.check.json',JSON.stringify(r.report,null,2)+'\n']];for(const[f,content]of contents)fs.writeFileSync(path.join(outDir,f),content);
 fs.writeFileSync(path.join(outDir,'last-run.json'),JSON.stringify({status:r.report.status,id:r.spec.id,current_run_produced_motion:true,stage_count:r.spec.stages.length,output_sha256:r.report.output_sha256},null,2)+'\n');return r;
}
module.exports={VERSION,build,writeResult,normalize,schema,schemaErrors,prepareSource,compileStage,slice,records,guardSeams,config,standby,policy,GROUPS,M,R,G,L};
if(require.main===module){try{const[, ,file,out]=process.argv;ok(file&&out,'USAGE','用法：node motionspec.cjs 输入.spec.json 输出目录');const r=writeResult(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')),out);console.log(JSON.stringify({id:r.spec.id,status:r.report.status,stage_count:r.spec.stages.length,duration_s:r.motion.Meta.Duration,output:path.resolve(out)},null,2));}catch(e){console.error(JSON.stringify({status:'REJECTED',code:e.code||'ENGINE_ERROR',message:e.message,details:e.details??null},null,2));process.exitCode=1;}}
