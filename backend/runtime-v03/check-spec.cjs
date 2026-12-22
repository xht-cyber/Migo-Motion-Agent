'use strict';
// MotionSpec 0.3 definition/timing checker. Does not compile or export motion curves.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const SC=require('./schema-check.cjs'),M=require('./engine/math'),G=require('./engine/generator');
const ROOT=__dirname,read=f=>JSON.parse(fs.readFileSync(path.join(ROOT,f),'utf8')),schema=read('MotionSpec.schema.json');
const parts=read('assets/parts.json'),IDS=Object.keys(parts.channel_labels),catalog=read('assets/catalog.json'),poses=read('assets/poses.json').poses,poseMap=Object.fromEntries(poses.map(p=>[p.id,p]));
const config=M.parseConfig(fs.readFileSync(path.join(ROOT,'assets/config/param_servo_map.yaml'),'utf8')),standby=read('assets/config/standby.json').values;
const resolved=G.resolve(config,{maxDuration:120,bodyOnly:true,outputPolicy:'expanded-output-v1',reviewPolicy:'reference-warnings-v1'});
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),clone=x=>structuredClone(x),round=x=>Math.round(x*1e12)/1e12;
const equal=(a,b)=>a.every((v,k)=>Number.isFinite(v)&&Number.isFinite(b[k])&&Math.abs(v-b[k])<=[1e-7,1e-5,1e-3][k]);
const flat=x=>[x,0,0],rest=a=>Math.abs(a[1])<=1e-5&&Math.abs(a[2])<=1e-3;
function fail(code,message,details=null){throw Object.assign(Error(message),{code,details});}
const ok=(condition,...args)=>{if(!condition)fail(...args);};
function verifyAssets(){for(const e of read('assets/dependencies.json').files)ok(sha(fs.readFileSync(path.join(ROOT,e.file)))===e.sha256,'ASSET_CHANGED','固定素材或配置已改变，请建立新版本',{file:e.file});}
function normalize(input){
 const errors=SC.errors(input,schema);ok(!errors.length,'INVALID_SPEC','MotionSpec 0.3字段检查失败',errors);
 const spec=clone(input),defaults=[];
 function put(o,k,v,p){if(!Object.hasOwn(o,k)){o[k]=clone(v);defaults.push({path:p+'.'+k,value:clone(v)});}}
 for(const[k,v]of Object.entries({coordinate_frame:'robot',initial_pose_id:'P_STANDBY',unassigned_parts:'hold_previous',expression_policy:'mechanical_only',duration:{mode:'derived',target_s:null,tolerance_s:.05},end_pose:{mode:'configured_standby',transition_s:.8}}))put(spec,k,v,'$');
 ok(spec.duration.mode==='derived'?spec.duration.target_s===null:spec.duration.target_s!==null,'DURATION_CONFLICT','derived的target_s必须为null；strict/advisory必须有目标秒数');
 ok(new Set(spec.stages.map(s=>s.id)).size===spec.stages.length,'DUPLICATE_STAGE','阶段ID必须唯一');
 spec.stages.forEach((s,i)=>{
  const p='$.stages['+i+']';put(s,'name',s.id,p);
  ok(!(Object.hasOwn(s,'duration_s')&&Object.hasOwn(s,'tail_hold_s')),'STAGE_DURATION_CONFLICT','duration_s与tail_hold_s不能同时声明',{stage_id:s.id});
  if(!Object.hasOwn(s,'duration_s'))put(s,'tail_hold_s',0,p);
  ok(new Set(s.tracks.map(t=>t.id)).size===s.tracks.length,'DUPLICATE_TRACK','同阶段轨道ID必须唯一',{stage_id:s.id});
  s.tracks.forEach((t,j)=>{
   const tp=p+'.tracks['+j+']';put(t,'start_s',0,tp);put(t,'entry',{duration_s:0},tp);put(t,'hold',{mode:'stage_end',settle_s:0,minimum_s:0},tp);
   if(t.hold.mode==='stage_end'){put(t.hold,'settle_s',0,tp+'.hold');put(t.hold,'minimum_s',0,tp+'.hold');}
   if(t.action.kind==='source')for(const[k,v]of Object.entries({source_range:{mode:'full'},missing_channels:{mode:'reject'},amplitude:1,amplitude_reference:'mapping_neutral',tempo:1,repeat:1,repeat_mode:'full_motion',repeat_join_s:.6,locks:{amplitude:false,source_timing:false}}))put(t.action,k,v,tp+'.action');
  });
 });
 return{spec,defaults};
}
function getSource(id){const s=catalog.sources.find(x=>x.id===id);ok(s,'UNKNOWN_SOURCE','素材ID不在本版本白名单',{source_id:id});const bytes=fs.readFileSync(path.join(ROOT,s.file));ok(sha(bytes)===s.sha256,'SOURCE_CHANGED','素材哈希不匹配',{source_id:id});return{...s,motion:JSON.parse(bytes)};}
function sourceInfo(action,channels,part,context){
 const a=action,s=getSource(a.source_id),m=s.motion,T=m.Meta.Duration;
 ok(!a.locks.amplitude||a.amplitude===1,'LOCK_CONFLICT','幅度已锁定，amplitude必须为1',{...context});
 ok(!a.locks.source_timing||(a.tempo===1&&a.source_range.mode==='full'&&a.repeat_mode==='full_motion'),'LOCK_CONFLICT','源时序已锁定，要求原节奏、完整范围及完整素材重复',{...context});
 ok(!s.approved_part||s.approved_part===part,'UNAPPROVED_SOURCE_PART','该素材只审核了指定活动臂',{...context,source_id:s.id,approved_part:s.approved_part,requested:part});
 ok(!(m.UserData?.length||m.Meta.UserDataCount),'SOURCE_EVENTS_UNSUPPORTED','部位并行首版不重排UserData事件；先明确事件作用范围',{...context,source_id:s.id});
 let range=a.source_range.mode==='full'?[0,T]:[a.source_range.start_s,a.source_range.end_s];
 const [begin,end]=range;ok(begin>=0&&end>begin&&end<=T+1e-9,'SOURCE_RANGE_LIMIT','选定范围超出原素材或顺序不合法',{...context,range,duration_s:T});
 const raw=M.prepareMotion(m,config,{mode:'raw'}).models,missing=channels.filter(id=>!raw.some(x=>x.id===id));
 ok(missing.length<channels.length,'MISSING_PART','素材未提供该部位，不能用补值凭空生成运动',{...context,source_id:s.id,channels});
 if(a.missing_channels.mode==='reject')ok(!missing.length,'MISSING_CHANNELS','所选部位缺少输入；须明确补值或缩小部位范围',{...context,missing});
 const fill=a.missing_channels.mode==='explicit'?a.missing_channels.values:{};
 ok(Object.keys(fill).sort().join('|')===missing.slice().sort().join('|'),'MISSING_VALUE_KEYS','explicit补值必须恰好覆盖所选部位缺失通道；不能改写已有通道或其他部位',{...context,expected:missing,actual:Object.keys(fill)});
 const first={},last={},bounds=[],references={};let moving=false;
 for(const id of channels){const model=raw.find(x=>x.id===id),initial=model?M.evaluate(model,begin,1).slice(0,3):flat(fill[id]),final=model?M.evaluate(model,end,-1).slice(0,3):flat(fill[id]),k=IDS.indexOf(id);
  const pivot=a.amplitude_reference==='mapping_neutral'?resolved.neutral[k]:a.amplitude_reference==='configured_standby'?standby[id]:initial[0];references[id]=pivot;
  const convert=v=>[pivot+a.amplitude*(v[0]-pivot),a.amplitude*a.tempo*v[1],a.amplitude*a.tempo*a.tempo*v[2]];
  first[id]=convert(initial);last[id]=convert(final);ok(first[id].concat(last[id]).every(Number.isFinite),'NONFINITE_ENDPOINT','选定曲线端点导数不是有限值',{...context,id});
  const stats=model?M.analyzeModel(M.clipModel(model,begin,end)):null,min=pivot+a.amplitude*((stats?.min??fill[id])-pivot),max=pivot+a.amplitude*((stats?.max??fill[id])-pivot),limit=resolved.ranges[k];
  ok(min>=limit[0]-1e-7&&max<=limit[1]+1e-7,'INPUT_RANGE_LIMIT','调幅后输入范围越限；不会自动缩幅',{...context,id,min,max,limit});bounds.push({id,min,max,range:limit});if(max-min>1e-8)moving=true;
 }
 let duration=(end-begin)/a.tempo,repeatGap=0,profile=null;
 if(a.repeat_mode==='full_motion'){
  ok(!a.repeat_section,'REPEAT_MODE_CONFLICT','repeat_section只能用于continuous',{...context});
  repeatGap=a.repeat>1&&!channels.every(id=>equal(first[id],last[id]))?a.repeat_join_s:0;
  duration=a.repeat*duration+(a.repeat-1)*repeatGap;
 }else{
  ok(a.repeat>=2,'REPEAT_MODE_CONFLICT','continuous至少重复2组',{...context});
  profile=a.repeat_section||s.continuous_repeat;
  ok(profile,'REPEAT_SECTION_REQUIRED','素材尚无连续主体标注；不能自动猜测',{...context,source_id:s.id});
  if(!a.repeat_section)ok(!profile.source_sha256||profile.source_sha256===s.sha256,'REPEAT_PROFILE_CHANGED','连续主体标注与源文件哈希不一致',{...context});
  const {start_s:b,end_s:e,seam_window_s:w}=profile;
  ok(begin<b&&b<e&&e<end&&w>0&&2*w<e-b,'INVALID_REPEAT_SECTION','主体必须在选定范围内部，两侧窗口不能重叠',{...context,range,profile});
  const active=channels.some(id=>{const mod=raw.find(x=>x.id===id);if(!mod)return false;const stat=M.analyzeModel(M.clipModel(mod,b,e));return stat.max-stat.min>1e-8;});
  ok(active,'CONTINUOUS_STATIC_BODY','所选部位在主体内仅保持不动，重复不会形成新的运动',{...context});
  duration=(end-begin+(a.repeat-1)*(e-b))/a.tempo;
 }
 return{source_id:s.id,source_sha256:s.sha256,source_file:s.file,source_range_s:range,provided_channels:channels.filter(id=>!missing.includes(id)),explicit_completion:fill,discarded_channels:m.Curves.map(x=>x.Id).filter(id=>!channels.includes(id)),amplitude:a.amplitude,amplitude_reference:a.amplitude_reference,references,tempo:a.tempo,repeat:a.repeat,repeat_mode:a.repeat_mode,repeat_join_actual_s:repeatGap,continuous_repeat:profile,source_content_duration_s:duration,first,last,bounds,moving};
}
function check(input){
 verifyAssets();const{spec,defaults}=normalize(input),initial=poseMap[spec.initial_pose_id];
 ok(initial&&IDS.every(id=>Object.hasOwn(initial.values,id)),'INVALID_INITIAL_POSE','初始姿态必须是已登记的完整8通道姿态',{pose_id:spec.initial_pose_id});
 let incoming=Object.fromEntries(IDS.map(id=>[id,flat(initial.values[id])])),global=0;const stages=[],warnings=[];
 for(const stage of spec.stages){const occupied=new Map(),tracks=[],context={stage_id:stage.id};
  for(const tr of stage.tracks){const channels=parts.groups[tr.part],ctx={...context,track_id:tr.id};
   for(const id of channels){ok(!occupied.has(id),'CHANNEL_CONFLICT','同一阶段有两个轨道控制同一通道',{...ctx,channel:id,other_track:occupied.get(id)});occupied.set(id,tr.id);}
  }
  for(const tr of stage.tracks){const channels=parts.groups[tr.part],ctx={stage_id:stage.id,track_id:tr.id},start=tr.start_s,h=tr.entry.duration_s;
   if(start>0)ok(channels.every(id=>rest(incoming[id])),'WAIT_REQUIRES_REST','延时启动前需要保持，但上一阶段末速度/加速度不为0',{...ctx});
   let first,last,source=null;
   if(tr.action.kind==='source'){source=sourceInfo(tr.action,channels,tr.part,ctx);first=source.first;last=source.last;}
   else{
    const pose=tr.action.kind==='pose'?poseMap[tr.action.pose_id]:null;
    if(tr.action.kind==='pose')ok(pose&&channels.every(id=>Object.hasOwn(pose.values,id)),'POSE_SCOPE_MISMATCH','姿态ID不存在，或不能覆盖轨道所选全部通道',{...ctx,pose_id:tr.action.pose_id,channels});
    first=Object.fromEntries(channels.map(id=>[id,flat(pose?pose.values[id]:incoming[id][0])]));last=clone(first);
   }
   if(h===0)ok(channels.every(id=>equal(incoming[id],first[id])),'ENTRY_STATE_MISMATCH','entry为0时，进入状态必须匹配q/v/a；请显式设置连接时长',{...ctx,channels:channels.filter(id=>!equal(incoming[id],first[id]))});
   const contentStart=start+h,contentEnd=contentStart+(source?.source_content_duration_s||0),settle=tr.hold.mode==='stage_end'?tr.hold.settle_s:0,ready=contentEnd+settle;
   if(tr.hold.mode==='stage_end'){
    ok(settle>0||channels.every(id=>rest(last[id])),'HOLD_REQUIRES_SETTLE','末速度/加速度未归零，不能直接变成静止保持；须明确settle_s',{...ctx,last});
    last=Object.fromEntries(channels.map(id=>[id,flat(last[id][0])]));
   }
   tracks.push({id:tr.id,part:tr.part,channels,action:clone(tr.action),global_entry_start_s:global+start,local_entry_interval_s:[start,contentStart],local_content_interval_s:[contentStart,contentEnd],local_settle_interval_s:settle?[contentEnd,ready]:null,ready_s:ready,minimum_hold_s:tr.hold.mode==='stage_end'?tr.hold.minimum_s:0,hold_mode:tr.hold.mode,incoming:Object.fromEntries(channels.map(id=>[id,clone(incoming[id])])),first,last,source});
  }
  const earliest=Math.max(...tracks.map(t=>t.ready_s+t.minimum_hold_s)),length=stage.duration_s??earliest+stage.tail_hold_s;
  ok(length>0&&length<=120,'INVALID_STAGE_DURATION','阶段时长必须大于0且不超过120秒',{stage_id:stage.id,length});
  ok(length>=earliest-1e-9,'STAGE_TOO_SHORT','阶段时长短于运动、连接、收稳和最短保持需求；不会裁断或变速',{stage_id:stage.id,minimum_s:earliest,actual_s:length});
  const outgoing=clone(incoming);
  for(const tr of tracks){
   if(tr.hold_mode==='none')ok(Math.abs(tr.ready_s-length)<=1e-9,'UNHELD_GAP','hold.none轨道必须恰好结束于阶段末，不能留下无人定义的空档',{stage_id:stage.id,track_id:tr.id,ready_s:tr.ready_s,stage_end_s:length});
   tr.local_hold_interval_s=tr.hold_mode==='stage_end'?[tr.ready_s,length]:null;tr.global_content_interval_s=tr.local_content_interval_s.map(t=>round(global+t));tr.global_hold_interval_s=tr.local_hold_interval_s?.map(t=>round(global+t))||null;
   for(const id of tr.channels)outgoing[id]=clone(tr.last[id]);
  }
  const unassigned=IDS.filter(id=>!occupied.has(id));ok(unassigned.every(id=>rest(incoming[id])),'UNASSIGNED_MOVING','未指定通道要沿用保持，但上一阶段仍在运动；请显式添加收稳轨道',{stage_id:stage.id,channels:unassigned.filter(id=>!rest(incoming[id]))});
  stages.push({id:stage.id,name:stage.name,start_s:round(global),end_s:round(global+length),duration_s:round(length),tracks,unassigned_holds:unassigned.map(id=>({id,value:incoming[id][0],global_interval_s:[round(global),round(global+length)]})),outgoing});
  incoming=outgoing;global+=length;
 }
 const returnDuration=spec.end_pose.mode==='configured_standby'&&!IDS.every(id=>equal(incoming[id],flat(standby[id])))?spec.end_pose.transition_s:0;
 const total=global+returnDuration,error=spec.duration.target_s===null?null:total-spec.duration.target_s;
 ok(total<=120+1e-9,'DURATION_LIMIT','完整动作超过120秒，不自动变速',{actual_s:total});
 ok(spec.duration.mode!=='strict'||Math.abs(error)<=spec.duration.tolerance_s+1e-9,'DURATION_MISMATCH','严格总时长与轨道计算结果冲突',{actual_s:round(total),target_s:spec.duration.target_s,error_s:round(error)});
 if(spec.duration.mode==='advisory'&&Math.abs(error)>spec.duration.tolerance_s)warnings.push({code:'DURATION_ADVISORY',actual_s:round(total),target_s:spec.duration.target_s});
 const output={schema_version:'motion-definition-check-0.3.0',status:'VALID_SPEC_PENDING_CURVES',spec_id:spec.id,definition_valid:true,curve_generation_performed:false,curve_executor_available:fs.existsSync(path.join(ROOT,'motionspec.cjs')),produced_motion:false,full_motion_checks_pass:null,hardware_validated:false,normalized_spec:spec,defaults_applied:defaults,expected_duration_s:round(total),stage_work_end_s:round(global),stages,final_return:{mode:spec.end_pose.mode,start_s:round(global),end_s:round(total),actual_duration_s:returnDuration,target:spec.end_pose.mode==='configured_standby'?standby:Object.fromEntries(IDS.map(id=>[id,incoming[id][0]]))},warnings,
 checks_completed:['JSON Schema字段与版本','素材和配置快照哈希','源范围与输入调幅范围','每阶段通道唯一归属','补值范围及姿态覆盖','入口q/v/a匹配或显式连接','重复计数与时长','保持前停稳约束','阶段及总时长','跨阶段保持数值继承'],
 required_before_motion_export:['构造并合并部位曲线','未截断颈部联动全时域范围','新增接缝输入及映射舵机q/v/a连续','新增接缝有限动态预算及全曲线参考告警','连续主体替换窗口检查','保持区间严格常量','最终姿态及导数','序列化后Meta与资源规范'],schema_sha256:sha(fs.readFileSync(path.join(ROOT,'MotionSpec.schema.json'))),catalog_sha256:sha(fs.readFileSync(path.join(ROOT,'assets/catalog.json')))};
 return output;
}
module.exports={check,normalize,schema,schemaErrors:x=>SC.errors(x,schema),sourceInfo,config,parts,standby,IDS};
if(require.main===module){const[, ,file,out]=process.argv;try{
 ok(file,'USAGE','用法：node check-spec.cjs examples/C02.spec.json checks/C02（第二个输出目录可省略）');
 const result=check(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')));
 if(out){fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,result.spec_id+'.normalized.spec.json'),JSON.stringify(result.normalized_spec,null,2)+'\n');fs.writeFileSync(path.join(out,result.spec_id+'.definition-check.json'),JSON.stringify(result,null,2)+'\n');fs.writeFileSync(path.join(out,'last-check.json'),JSON.stringify({status:result.status,current_run_produced_motion:false},null,2)+'\n');}
 console.log(JSON.stringify({status:result.status,id:result.spec_id,stages:result.stages.length,expected_duration_s:result.expected_duration_s,produced_motion:false,...(out?{output:path.resolve(out)}:{})},null,2));
 }catch(e){const r={status:'REJECTED',code:e.code||'ERROR',message:e.message,details:e.details??null,current_run_produced_motion:false};if(out){fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'last-check.json'),JSON.stringify(r,null,2)+'\n');}console.error(JSON.stringify(r,null,2));process.exitCode=1;}}
