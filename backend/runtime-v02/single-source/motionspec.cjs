'use strict';
// MotionSpec 0.1: deterministic single-source authoring; no model or hardware IO.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const M=require('./engine/math'),G=require('./engine/generator'),R=require('./engine/curve-review'),N=require('./engine/part-native');
const continuousRepeat=require('./continuous-repeat.cjs');
const continuousCheck=require('./continuous-repeat-check.cjs');
const ROOT=__dirname,clone=x=>structuredClone(x),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(path.join(ROOT,f),'utf8'));
const schema=read('MotionSpec.schema.json'),catalog=read('catalog.json'),policy=read('config/policy.json'),standby=read('config/standby.json');
const config=M.parseConfig(fs.readFileSync(path.join(ROOT,'config/param_servo_map.yaml'),'utf8'));
const options={maxDuration:policy.max_duration_s,outputPolicy:'expanded-output-v1',reviewPolicy:'reference-warnings-v1'},resolved=G.resolve(config,options);
const GROUPS={right_arm:['Param23','Param26'],left_arm:['Param46','Param50'],head_yaw:['ParamAngleX'],head_pitch:['ParamAngleY'],head_roll:['ParamAngleZ'],head_lift:['ParamAngleZ2']};
function fail(code,message,details){const e=Error(message);e.code=code;e.details=details;throw e;}
const requireOK=(ok,code,message,details)=>{if(!ok)fail(code,message,details);};
// Validator for the exact JSON Schema keyword subset used in the delivered schema.
// The tests also cross-check this schema and accepted examples with Ajv draft-07.
function schemaErrors(value,s=schema,p='$'){
 const errors=[],err=t=>errors.push(p+': '+t),types=Array.isArray(s.type)?s.type:s.type?[s.type]:[];
 const isType=t=>t==='null'?value===null:t==='array'?Array.isArray(value):t==='object'?value!==null&&typeof value==='object'&&!Array.isArray(value):t==='integer'?Number.isSafeInteger(value):t==='number'?typeof value==='number'&&Number.isFinite(value):typeof value===t;
 if(types.length&&!types.some(isType)){err('类型应为 '+types.join('/'));return errors;}
 if(Object.hasOwn(s,'const')&&value!==s.const)err('必须等于 '+s.const);
 if(s.enum&&!s.enum.includes(value))err('不在允许值中');
 if(typeof value==='number'){if(!Number.isFinite(value))err('必须是有限数');if(s.minimum!==undefined&&value<s.minimum)err('小于最小值 '+s.minimum);if(s.maximum!==undefined&&value>s.maximum)err('大于最大值 '+s.maximum);if(s.exclusiveMinimum!==undefined&&value<=s.exclusiveMinimum)err('必须大于 '+s.exclusiveMinimum);}
 if(typeof value==='string'){if(s.minLength!==undefined&&[...value].length<s.minLength)err('文字太短');if(s.maxLength!==undefined&&[...value].length>s.maxLength)err('文字太长');if(s.pattern&&!new RegExp(s.pattern).test(value))err('格式不匹配');}
 if(Array.isArray(value)){if(s.maxItems!==undefined&&value.length>s.maxItems)err('项目过多');if(s.uniqueItems&&new Set(value.map(x=>JSON.stringify(x))).size!==value.length)err('存在重复项');if(s.items)value.forEach((v,i)=>errors.push(...schemaErrors(v,s.items,p+'['+i+']')));}
 if(value!==null&&typeof value==='object'&&!Array.isArray(value)&&s.properties){for(const key of s.required||[])if(!Object.hasOwn(value,key))err('缺少 '+key);for(const[key,v]of Object.entries(value)){if(!Object.hasOwn(s.properties,key)){if(s.additionalProperties===false)err('未知字段 '+key);}else errors.push(...schemaErrors(v,s.properties[key],p+'.'+key));}}
 return errors;
}
function normalize(input){
 const errors=schemaErrors(input);requireOK(!errors.length,'INVALID_SPEC','MotionSpec字段校验失败',errors);
 const defaults={coordinate_frame:'robot',amplitude_reference:'mapping_neutral',amplitude:Object.fromEntries(Object.keys(GROUPS).map(p=>[p,1])),tempo:1,repeat:1,repeat_join_s:.6,repeat_mode:'full_motion',duration:{mode:'derived',target_s:null,tolerance_s:.05},end_pose:{mode:'configured_standby',transition_s:.8},locks:{amplitude_parts:[],source_timing:false}};
 const spec={...defaults,...clone(input),amplitude:{...defaults.amplitude,...input.amplitude}};
 requireOK(spec.duration.mode==='derived'?spec.duration.target_s===null:spec.duration.target_s!==null,'DURATION_CONFLICT','derived要求target_s为null；strict/advisory必须填写目标秒数');
 requireOK(!spec.locks.source_timing||spec.tempo===1,'LOCK_CONFLICT','锁定源动作时序时，tempo必须为1');
 requireOK(!spec.repeat_section||spec.repeat_mode==='continuous','REPEAT_MODE_CONFLICT','repeat_section仅用于continuous连续主体重复');
 if(spec.repeat_mode==='continuous'){requireOK(spec.repeat>=2,'REPEAT_MODE_CONFLICT','连续主体重复要求repeat至少为2；单次请使用full_motion');requireOK(!spec.locks.source_timing,'LOCK_CONFLICT','连续重复会裁掉中间进入/退出段并替换接缝，不能同时锁定完整源时序');}
 for(const p of spec.locks.amplitude_parts)requireOK(spec.amplitude[p]===1,'LOCK_CONFLICT','已锁定部位不能调幅：'+p);
 const defaultsApplied=Object.keys(defaults).filter(k=>!Object.hasOwn(input,k)).map(field=>({field,value:clone(spec[field])}));
 for(const p of Object.keys(GROUPS))if(input.amplitude&&!Object.hasOwn(input.amplitude,p))defaultsApplied.push({field:'amplitude.'+p,value:1});
 return{spec,defaultsApplied};
}
function verifyDependencies(){for(const entry of [...read('dependencies.json').engine_files,...read('dependencies.json').config_files])requireOK(sha(fs.readFileSync(path.join(ROOT,entry.file)))===entry.sha256,'DEPENDENCY_CHANGED','工具或配置已改变，请建立新版本并更新记录：'+entry.file);}
function sourceFor(id){const entry=catalog.sources.find(x=>x.id===id);requireOK(entry,'UNKNOWN_SOURCE','动作目录中不存在 '+id);const bytes=fs.readFileSync(path.join(ROOT,entry.file));requireOK(sha(bytes)===entry.sha256,'SOURCE_CHANGED','源文件哈希不匹配：'+entry.file);return{entry,motion:JSON.parse(bytes)};}
function rawModel(curve,T){return M.prepareMotion({Meta:{Duration:T},Curves:[curve]},config,{mode:'raw'}).models[0];}
function state(curve,T,t,side){const parsed=M.parseCurve(curve);if(t<parsed.start-1e-9)return[parsed.first,0,0];if(t>parsed.end+1e-9)return[parsed.last,0,0];return M.evaluate(rawModel(curve,T),t,side).slice(0,3);}
function normalizeCurve(curve,T){const out=clone(curve),p=M.parseCurve(out);requireOK(p.start>=0&&p.end<=T+1e-8,'SOURCE_TIME','曲线超出源动作时长：'+curve.Id);if(p.start>0)out.Segments.unshift(0,p.first,0);if(p.end<T-1e-9)out.Segments.push(0,T,p.last);if(out.Segments.length===2)out.Segments.push(0,T,p.last);return out;}
function completeSource(original){
 requireOK(original.Version===3&&Number.isFinite(original.Meta?.Duration)&&original.Meta.Duration>0&&original.Meta.Duration<=120,'SOURCE_FORMAT','不支持的源动作版本或时长');
 requireOK(Number.isFinite(original.Meta.Fps)&&original.Meta.Fps>0,'SOURCE_FORMAT','源动作帧率无效');
 requireOK(Array.isArray(original.Curves)&&original.Curves.length>0&&new Set(original.Curves.map(c=>c.Id)).size===original.Curves.length,'SOURCE_FORMAT','源动作曲线为空或ID重复');
 const m=clone(original),T=m.Meta.Duration,added=[];
 for(const c of m.Curves){requireOK(c.Target==='Parameter'&&typeof c.Id==='string','SOURCE_FORMAT','首版只接受Parameter曲线');requireOK(!c.Id.startsWith('_neck_servo_'),'UNSUPPORTED_DIRECT_NECK','首版拒绝显式颈部覆盖通道，不能把通道忽略后继续生成');const mapping=config.mappings.find(x=>x.param===c.Id);requireOK(!mapping||['arm','neck','mock'].includes(mapping.bus_group),'UNSUPPORTED_CHANNEL','首版不处理轮、腿或尾部指令：'+c.Id);}
 const hadHead=m.Curves.some(c=>G.IDS.slice(4).includes(c.Id));
 for(const id of G.IDS)if(!m.Curves.some(c=>c.Id===id)){const value=id==='ParamAngleZ2'&&hadHead?config.neck_platform.input_min_lift:standby.values[id];m.Curves.push({Target:'Parameter',Id:id,Segments:[0,value,0,T,value]});added.push({id,value,reason:id==='ParamAngleZ2'&&hadHead?'保持原播放器缺省升降0；不得擅自改成0.5':'未提供通道明确固定到统一待机值'});}
 m.Curves=m.Curves.map(c=>normalizeCurve(c,T));m.UserData=m.UserData||[];requireOK(Array.isArray(m.UserData),'SOURCE_FORMAT','UserData格式无效');
 for(const e of m.UserData)requireOK(Number.isFinite(e.Time)&&e.Time>=0&&e.Time<=T&&typeof e.Value==='string','SOURCE_FORMAT','UserData事件时间或文本无效');
 return{motion:R.recount(m),added};
}
function review(motion,joins=[]){
 const body=clone(motion);body.Curves=body.Curves.filter(c=>G.IDS.includes(c.Id));R.recount(body);
 const v=R.check(body,config,options,joins),errors=v.errors.slice();
 for(const r of v.parameters)if(r.positionJumpCount)errors.push(r.id+'存在位置跳变');
 // Compare C2 joins in both raw input and physical servo coordinates. Pitch has
 // asymmetric positive/negative gains, so raw C2 alone is insufficient at zero.
 const mapped=M.prepareMotion(body,config).models.filter(m=>m.group==='手臂'||m.group==='颈部舵机'||m.id==='ParamAngleX');
 const times=[...new Set(joins.map(x=>x.time))],physicalJoins=[];
 for(const t of times)for(const model of mapped){const a=M.evaluate(model,t,-1).slice(0,3),b=M.evaluate(model,t,1).slice(0,3),difference=a.map((x,i)=>Math.abs(x-b[i])),pass=difference.every((x,i)=>Number.isFinite(x)&&x<=[1e-7,1e-5,1e-3][i]);physicalJoins.push({id:model.id,time:t,difference,pass});if(!pass)errors.push(model.id+'新增连接的舵机导数不连续：'+t);}
 const checks={...v.checks};delete checks.sourceCurvesPreserved;
 return{...v,checks,pass:!errors.length,errors:[...new Set(errors)],physicalJoins};
}
function equalState(a,b){return a.every((x,i)=>Number.isFinite(x)&&Number.isFinite(b[i])&&Math.abs(x-b[i])<=[1e-8,1e-6,1e-4][i]);}
function appendShift(out,segments,offset){for(let j=2;j<segments.length;){const type=segments[j++];out.push(type);for(let k=0;k<(type===1?3:1);k++)out.push(segments[j++]+offset,segments[j++]);}}
function connect(curve,a,b,t,h,kind,joins){
 requireOK(a.concat(b).every(Number.isFinite),'INVALID_ENDPOINT','无法在非有限端点导数上构造连接：'+curve.Id);
 const pitchBranch=curve.Id==='ParamAngleY'&&a[0]*b[0]<0;
 if(pitchBranch){curve.Segments.push(...N.bridge(a,[0,0,0],t,h/2),...N.bridge([0,0,0],b,t+h/2,h/2));for(let k=0;k<=6;k++)joins.push({id:curve.Id,time:t+h*k/6,kind});}
 else{curve.Segments.push(...N.bridge(a,b,t,h));for(let k=0;k<=3;k++)joins.push({id:curve.Id,time:t+h*k/3,kind});}
}
function countAll(m){R.recount(m);m.Meta.UserDataCount=m.UserData.length;m.Meta.TotalUserDataSize=m.UserData.reduce((n,e)=>n+Buffer.byteLength(e.Value,'utf8'),0);return m;}
function build(input,preparedSource=null){
 verifyDependencies();const{spec,defaultsApplied}=normalize(input),{entry,motion:original}=preparedSource||sourceFor(spec.source_id),{motion:source,added}=completeSource(original),sourceCheck=review(source);
 requireOK(sourceCheck.pass,'SOURCE_CHECK_FAILED','源动作不满足首版输入/未截断舵机角度与位置连续约束',sourceCheck.errors);
 for(const[part,ids]of Object.entries(GROUPS))if(spec.amplitude[part]!==1)requireOK(ids.some(id=>original.Curves.some(c=>c.Id===id)),'MISSING_PART','源动作没有该部位，不能通过调幅凭空生成：'+part);
 const T=source.Meta.Duration/spec.tempo,gains={},references={};
 for(const[part,ids]of Object.entries(GROUPS))for(const id of ids){gains[id]=spec.amplitude[part];references[id]=spec.amplitude_reference==='mapping_neutral'?resolved.neutral[G.IDS.indexOf(id)]:spec.amplitude_reference==='configured_standby'?standby.values[id]:source.Curves.find(c=>c.Id===id).Segments[1];}
 const cycle=clone(source);cycle.Meta.Duration=T;cycle.Curves=cycle.Curves.map(c=>R.transform(c,spec.tempo,gains[c.Id]??1,references[c.Id]??0));
 const first=Object.fromEntries(cycle.Curves.map(c=>[c.Id,state(c,T,0,1)])),last=Object.fromEntries(cycle.Curves.map(c=>[c.Id,state(c,T,T,-1)]));
 // A shared gap preserves coordination: all channels share one complete clip.
 const needGap=G.IDS.some(id=>!equalState(last[id],first[id]))||cycle.Curves.some(c=>!G.IDS.includes(c.Id)&&Math.abs(last[c.Id][0]-first[c.Id][0])>1e-8);
 let gap=needGap&&spec.repeat>1?spec.repeat_join_s:0,m=clone(cycle),joins=[],timeline=[{kind:'source',iteration:1,start_s:0,end_s:T}],visualJoins=[],repeatDetails=null;
 for(let i=1;spec.repeat_mode==='full_motion'&&i<spec.repeat;i++){const start=i*(T+gap),previous=start-gap;
  for(const curve of m.Curves){const sourceCurve=cycle.Curves.find(c=>c.Id===curve.Id);if(gap){if(G.IDS.includes(curve.Id))connect(curve,last[curve.Id],first[curve.Id],previous,gap,'repeat',joins);else{curve.Segments.push(0,start,first[curve.Id][0]);visualJoins.push({id:curve.Id,start_s:previous,end_s:start,continuity:'C0',policy:'原表达值之间线性连接，不推断视觉或声音含义'});}}else if(G.IDS.includes(curve.Id))joins.push({id:curve.Id,time:start,kind:'direct-repeat'});appendShift(curve.Segments,sourceCurve.Segments,start);}
  if(gap)timeline.push({kind:'repeat_join',start_s:previous,end_s:start});timeline.push({kind:'source',iteration:i+1,start_s:start,end_s:start+T});
 }
 let duration=spec.repeat*T+(spec.repeat-1)*gap,returnDuration=0;
 if(spec.repeat_mode==='continuous'){
  const profile=spec.repeat_section?{...spec.repeat_section,basis:'MotionSpec显式标注的源时间区间'}:entry.continuous_repeat;
  requireOK(profile,'REPEAT_SECTION_REQUIRED','该素材尚无连续主体标注，请填写repeat_section；不会自动猜测或删除源动作');
  requireOK(!profile.source_sha256||profile.source_sha256===entry.sha256,'REPEAT_PROFILE_SOURCE_CHANGED','连续主体标注与素材哈希不一致，请重新审核');
  const built=continuousRepeat(cycle,spec,profile,{requireOK,state,connect,appendShift,G});
  m=built.motion;joins=built.joins;timeline=built.timeline;visualJoins=built.visualJoins;duration=built.duration;repeatDetails=built.details;gap=0;
 }
 if(spec.end_pose.mode==='configured_standby'&&G.IDS.some(id=>!equalState(last[id],[standby.values[id],0,0]))){returnDuration=spec.end_pose.transition_s;for(const curve of m.Curves){if(G.IDS.includes(curve.Id))connect(curve,last[curve.Id],[standby.values[curve.Id],0,0],duration,returnDuration,'return-standby',joins);else curve.Segments.push(0,duration+returnDuration,last[curve.Id][0]);}timeline.push({kind:'return_standby',start_s:duration,end_s:duration+returnDuration});duration+=returnDuration;}
 m.Meta.Duration=duration;m.Meta.Loop=false;m.Meta.AreBeziersRestricted=false;
 m.UserData=spec.repeat_mode==='continuous'?[]:Array.from({length:spec.repeat},(_,i)=>source.UserData.map(e=>({...e,Time:e.Time/spec.tempo+i*(T+gap)}))).flat();countAll(m);
 requireOK(duration<=policy.max_duration_s,'DURATION_LIMIT','输出超过120秒，不自动加速或截断');
 const durationError=spec.duration.target_s===null?null:duration-spec.duration.target_s;
 requireOK(spec.duration.mode!=='strict'||Math.abs(durationError)<=spec.duration.tolerance_s+1e-9,'DURATION_MISMATCH','严格目标时长与参数计算结果冲突，不自动改tempo',{actual_s:duration,target_s:spec.duration.target_s,error_s:durationError,tolerance_s:spec.duration.tolerance_s});
 const checks=review(m,joins);requireOK(checks.pass,'OUTPUT_CHECK_FAILED','输出角度或新增连接检查未通过；本次不输出动作',checks.errors);
 const seamReview=repeatDetails?continuousCheck.check(cycle,m,timeline,{M,config,limits:resolved.limits}):null;
 if(seamReview)requireOK(seamReview.pass,'CONTINUOUS_SEAM_DYNAMICS','连续重复新增接缝引入过大的动态峰值；保留请求参数，本次不输出动作',seamReview.rows.filter(x=>!x.pass));
 const endErrors=G.IDS.map(id=>{const q=state(m.Curves.find(c=>c.Id===id),duration,duration,-1),target=spec.end_pose.mode==='configured_standby'?[standby.values[id],0,0]:last[id];return{id,actual:q,target,max_error:Math.max(...q.map((x,k)=>Math.abs(x-target[k]))),pass:equalState(q,target)};});
 requireOK(endErrors.every(x=>x.pass),'END_POSE_FAILED','结束姿态或导数不满足需求',endErrors);
 const json=JSON.stringify(m,null,2)+'\n',profile=G.output.profile(json.trimEnd(),m,resolved.options.outputPolicy?resolved.options:G.resolve(config,options).options);
 const saved=JSON.parse(json),savedCheck=review(saved,joins);requireOK(savedCheck.pass,'SERIALIZATION_FAILED','保存后的动作检查失败',savedCheck.errors);
 const warnings=[...checks.referenceWarnings.map(x=>({kind:'dynamic_reference',...x})),...checks.sourceWarnings.map(x=>({kind:'inherited_curve',...x}))];
 if(spec.duration.mode==='advisory'&&Math.abs(durationError)>spec.duration.tolerance_s)warnings.push({kind:'duration_target',message:'近似目标时长未满足，保留明确要求的幅度、节奏和重复',actual_s:duration,error_s:durationError});
 const extras=m.Curves.filter(c=>!G.IDS.includes(c.Id)).map(c=>c.Id);if(extras.length)warnings.push({kind:'non_mechanical',message:'原眼睛/其他表达通道同步变速和重复，仅保留数值语义；本次未验证试播台是否执行这些通道。',ids:extras});
 const parameters=Object.entries(GROUPS).flatMap(([part,ids])=>ids.map(id=>({part,id,requested_amplitude:gains[id],actual_amplitude:gains[id],pivot:references[id],pivot_unit:id==='ParamAngleZ2'?'ratio':'input_parameter',requested_tempo:spec.tempo,actual_tempo:spec.tempo})));
 const plan={schema_version:'motion-plan-0.1.0',spec_id:spec.id,implementation_sha256:sha(fs.readFileSync(__filename)),schema_sha256:sha(fs.readFileSync(path.join(ROOT,'MotionSpec.schema.json'))),source:{id:entry.id,file:entry.file,sha256:entry.sha256},normalized_spec:spec,defaults_applied:defaultsApplied,parameters,source_duration_s:source.Meta.Duration,cycle_duration_s:T,repeat_join_requested_s:spec.repeat_join_s,repeat_join_actual_s:gap,return_requested_s:spec.end_pose.transition_s,return_actual_s:returnDuration,actual_duration_s:duration,timeline,added_channels:added,preserved_non_mechanical_channels:extras,visual_joins:visualJoins,end_pose_profile:standby.id,automatic_adjustments:[],entry_transition_s:0,output_loop:false};
 Object.assign(plan,{generator_version:'0.1.2',catalog_version:catalog.version,catalog_sha256:sha(fs.readFileSync(path.join(ROOT,'catalog.json'))),repeat_mode:spec.repeat_mode,continuous_repeat:repeatDetails,repeat_implementation_sha256:sha(fs.readFileSync(path.join(ROOT,'continuous-repeat.cjs'))),repeat_check_sha256:sha(fs.readFileSync(path.join(ROOT,'continuous-repeat-check.cjs')))});
 const report={schema_version:'motion-check-0.1.0',spec_id:spec.id,status:warnings.length?'PASS_WITH_WARNINGS':'PASS',offline_checks_pass:true,hardware_validated:false,source_sha256:entry.sha256,output_sha256:sha(json),plan_sha256:sha(JSON.stringify(plan)),checks:{...savedCheck,end_pose:endErrors,serialization_roundtrip:true,output:profile,requested_tempo_preserved:true,requested_amplitudes_preserved:true,duration:{...spec.duration,actual_s:duration,error_s:durationError}},warnings,source_check:sourceCheck,verification_scope:'配置输入范围、未截断联动角度、位置连续、输入及舵机新增接缝C2、时长、结束姿态、Meta、资源上限；速度/加速度为软件参考，不代表硬件验收',not_checked:['真实负载/扭矩/温升','身体碰撞与自碰撞','实际机器人进入动作前的姿态','真人对行为含义/情绪/自然度的评分','眼睛及声音服务执行情况'],dependency_manifest:read('dependencies.json')};
 report.checks.continuous_seams=seamReview;
 return{spec,plan,motion:saved,json,report};
}
function writeResult(input,outDir){
 let r;try{r=build(input);}catch(e){fs.mkdirSync(outDir,{recursive:true});fs.writeFileSync(path.join(outDir,'last-run.json'),JSON.stringify({status:'REJECTED',code:e.code||'ENGINE_ERROR',message:e.message,details:e.details??null,current_run_produced_motion:false,previous_files_are_not_current_results:true},null,2)+'\n');throw e;}
 fs.mkdirSync(outDir,{recursive:true});for(const[file,content]of [[r.spec.id+'.motion3.json',r.json],[r.spec.id+'.plan.json',JSON.stringify(r.plan,null,2)+'\n'],[r.spec.id+'.check.json',JSON.stringify(r.report,null,2)+'\n']])fs.writeFileSync(path.join(outDir,file),content);
 fs.writeFileSync(path.join(outDir,'last-run.json'),JSON.stringify({status:r.report.status,current_run_produced_motion:true,id:r.spec.id,output_sha256:r.report.output_sha256},null,2)+'\n');return r;
}
module.exports={build,writeResult,normalize,schemaErrors,review,completeSource,sourceFor,rawModel,state,GROUPS,config,standby,policy,sha,M,R,G};
if(require.main===module){try{const[, ,specFile,outDir]=process.argv;requireOK(specFile&&outDir,'USAGE','用法：node motionspec.cjs 输入.spec.json 输出目录');const r=writeResult(JSON.parse(fs.readFileSync(specFile,'utf8')),outDir);console.log(JSON.stringify({id:r.spec.id,status:r.report.status,duration_s:r.plan.actual_duration_s,warnings:r.report.warnings.length,output:path.resolve(outDir)},null,2));}catch(e){console.error(JSON.stringify({status:'REJECTED',code:e.code||'ENGINE_ERROR',message:e.message,details:e.details||null},null,2));process.exitCode=1;}}
