'use strict';
// MotionSpec 0.3 runtime: reuse the workbench's native extraction, affine curves,
// exact Bezier slicing, C2 connector and full coupled-neck review. No hardware I/O.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const A=require('./check-spec.cjs'),M=require('./engine/math'),G=require('./engine/generator'),R=require('./engine/curve-review'),P=require('./engine/part-composer'),N=require('./engine/part-native'),C=require('./engine/continuity');
const continuous=require('./continuous-repeat.cjs'),D=require('./continuous-repeat-check.cjs');
const ROOT=__dirname,IDS=A.IDS,cfg=A.config,opts={maxDuration:120,bodyOnly:true,outputPolicy:'expanded-output-v1',reviewPolicy:'reference-warnings-v1'},resolved=G.resolve(cfg,opts);
const clone=x=>structuredClone(x),sha=x=>crypto.createHash('sha256').update(x).digest('hex'),flat=q=>[q,0,0],near=(a,b,t=1e-8)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=t;
const same=(a,b)=>a.every((v,k)=>near(v,b[k],[1e-7,1e-5,1e-3][k]));
function fail(code,message,details=null){throw Object.assign(Error(message),{code,details});}const ok=(p,...args)=>{if(!p)fail(...args);};
const read=f=>JSON.parse(fs.readFileSync(path.join(ROOT,f),'utf8'));
function verifyRuntime(){for(const e of read('executor-dependencies.json').files)ok(sha(fs.readFileSync(path.join(ROOT,e.file)))===e.sha256,'EXECUTOR_CHANGED','封装工具依赖快照改变，须建立新版本',{file:e.file});}
function raw(m){return M.prepareMotion(m,cfg,{mode:'raw'}).models;}
function state(curve,T,t,side=1){return M.evaluate(raw({Meta:{Duration:T},Curves:[curve]})[0],t,side).slice(0,3);}
function count(m){R.recount(m);m.UserData=[];m.Meta.UserDataCount=0;m.Meta.TotalUserDataSize=0;return m;}
function records(curve,T){const a=curve.Segments,rows=[];let t=a[0],q=a[1];if(t>0)rows.push({type:0,t0:0,q0:q,t1:t,q1:q,values:[t,q]});for(let j=2;j<a.length;){const type=a[j++],values=a.slice(j,j+(type===1?6:2));j+=values.length;rows.push({type,t0:t,q0:q,t1:values.at(-2),q1:values.at(-1),values});t=values.at(-2);q=values.at(-1);}if(t<T-1e-10)rows.push({type:0,t0:t,q0:q,t1:T,q1:q,values:[T,q]});return rows;}
function slice(curve,T,a,b){const out=[0,state(curve,T,a,1)[0]];for(const row of records(curve,T)){const left=Math.max(a,row.t0),right=Math.min(b,row.t1);if(right-left<=1e-11)continue;const p=C.section(row,left,right);out.push(p.type);for(let k=0;k<p.values.length;k+=2)out.push(p.values[k]-a,p.values[k+1]);}if(out.length===2)out.push(0,b-a,out[1]);return{Target:'Parameter',Id:curve.Id,Segments:out};}
function append(out,segments,offset){for(let j=2;j<segments.length;){const type=segments[j++];out.push(type);for(let k=0;k<(type===1?3:1);k++)out.push(segments[j++]+offset,segments[j++]);}}
function constant(id,q,T){return{Target:'Parameter',Id:id,Segments:[0,q,0,T,q]};}
function connect(curve,a,b,t,h,kind,joins,connections,context={}){
 ok(h>0&&a.concat(b).every(Number.isFinite),'INVALID_CONNECTOR','连接时长或端点状态无效',{id:curve.Id,t,h,...context});
 const split=curve.Id==='ParamAngleY'&&a[0]*b[0]<0;
 if(split){curve.Segments.push(...N.bridge(a,[0,0,0],t,h/2),...N.bridge([0,0,0],b,t+h/2,h/2));for(let k=0;k<=6;k++)joins.push({id:curve.Id,time:t+h*k/6,kind,...context});}
 else{curve.Segments.push(...N.bridge(a,b,t,h));for(let k=0;k<=3;k++)joins.push({id:curve.Id,time:t+h*k/3,kind,...context});}
 connections.push({id:curve.Id,start_s:t,end_s:t+h,kind,...context});
}
function inspectSelected(original,track){
 // part-composer's arms group handles a filtered left/right arm equally; head
 // bundle is inspected through the four existing directional extractors.
 const selected=original.Curves.filter(c=>track.channels.includes(c.Id)),groups=track.part==='head'?['yaw','pitch','roll','lift']:track.part==='head_yaw'?['yaw']:track.part==='head_pitch'?['pitch']:track.part==='head_roll'?['roll']:track.part==='head_lift'?['lift']:['arms'];
 const filtered={...clone(original),Curves:selected},curves=[];
 for(const group of groups){const expected=group==='arms'?IDS.slice(0,4):[IDS[{yaw:4,pitch:5,roll:6,lift:7}[group]]];if(!selected.some(c=>expected.includes(c.Id)))continue;const item=P.inspect({id:track.source.source_id,name:track.source.source_id,motion:filtered},group,cfg,true);curves.push(...item.motion.Curves);}
 ok(new Set(curves.map(c=>c.Id)).size===curves.length,'EXTRACT_DUPLICATE','已有部位工具提取出重复通道');return curves;
}
function sourceCycle(track){
 const info=track.source,src=read(info.source_file),[a,b]=info.source_range_s,T=src.Meta.Duration;
 const extracted=inspectSelected(src,track),curves=track.channels.map(id=>extracted.find(c=>c.Id===id)||constant(id,info.explicit_completion[id],T));
 const cycle={Version:3,Meta:{Duration:(b-a)/info.tempo,Fps:src.Meta.Fps,Loop:false,AreBeziersRestricted:false},Curves:curves.map(c=>R.transform(slice(c,T,a,b),info.tempo,info.amplitude,info.references[c.Id])),UserData:[]};count(cycle);
 for(const model of raw(cycle)){const s=M.analyzeModel(model);ok(!s.positionJumps.length,'SOURCE_POSITION_JUMP','选中源曲线存在位置跳变，不能当作连续动作合成',{source_id:info.source_id,id:model.id,times:s.positionJumps});}
 return cycle;
}
function repeatSource(track){
 const cycle=sourceCycle(track),s=track.source,T=cycle.Meta.Duration,joins=[],connections=[],preserved=[],timeline=[];
 if(s.repeat_mode==='continuous'){
  const profile={...s.continuous_repeat,start_s:s.continuous_repeat.start_s-s.source_range_s[0],end_s:s.continuous_repeat.end_s-s.source_range_s[0]};
  const built=continuous(cycle,{tempo:s.tempo,repeat:s.repeat},profile,{requireOK:ok,state,connect:(curve,a,b,t,h,kind,j)=>connect(curve,a,b,t,h,kind,j,connections),appendShift:append,G});
  preserved.push(...built.details.preserved_intervals);timeline.push(...built.timeline);joins.push(...built.joins);
  ok(near(built.duration,s.source_content_duration_s),'REPEAT_TIMING','连续重复时长与说明规划不符');count(built.motion);
  return{motion:built.motion,cycle,joins,connections,preserved,timeline,repeat:built.details};
 }
 const out=clone(cycle),gap=s.repeat_join_actual_s;
 for(let n=0;n<s.repeat;n++){
  const start=n*(T+gap);timeline.push({kind:'full_source',iteration:n+1,start_s:start,end_s:start+T,source_start_s:0,source_end_s:T});preserved.push({source_start_s:0,source_end_s:T,output_start_s:start,output_end_s:start+T});
  if(n===0)continue;
  for(const c of out.Curves){const original=cycle.Curves.find(x=>x.Id===c.Id);if(gap)connect(c,state(original,T,T,-1),state(original,T,0,1),start-gap,gap,'full_repeat',joins,connections);else joins.push({id:c.Id,time:start,kind:'direct_repeat'});append(c.Segments,original.Segments,start);}
 }
 out.Meta.Duration=s.source_content_duration_s;count(out);return{motion:out,cycle,joins,connections,preserved,timeline,repeat:{mode:'full_motion',iterations:s.repeat,extra_gap_s:gap,seam_count:s.repeat-1}};
}
function affected(id){return IDS.indexOf(id)<4||id==='ParamAngleX'?[id]:['neck1','neck2','neck3'];}
function finiteBaselines(stage,cycles){
 const rows=resolved.limits.map(l=>({id:l.id,speed:0,acceleration:0,nonfinite:0}));
 const incoming=id=>stage.tracks.find(t=>t.channels.includes(id))?.incoming[id]?.[0]??stage.unassigned_holds.find(h=>h.id===id)?.value??A.standby[id];
 for(const {track,cycle}of cycles){const complete=clone(cycle);for(const id of IDS)if(!complete.Curves.some(x=>x.Id===id))complete.Curves.push(constant(id,incoming(id),cycle.Meta.Duration));count(complete);const map=new Map(D.physical(complete,M,cfg).map(m=>[m.id,D.finitePeaks(m,M)])),ids=new Set(track.channels.flatMap(affected));
  for(const r of rows)if(ids.has(r.id)){const p=map.get(r.id);r.speed+=p.speed;r.acceleration+=p.acceleration;r.nonfinite+=p.nonfinite_segments;}
 }return rows;
}
function reviewMotion(motion,joins){
 const v=R.check(motion,cfg,opts,joins),errors=v.errors.slice(),physical=D.physical(motion,M,cfg),times=[...new Set(joins.map(j=>j.time))],physicalJoins=[];
 for(const p of v.parameters)if(p.positionJumpCount)errors.push(p.id+'存在位置跳变');
 for(const t of times)for(const model of physical){const a=M.evaluate(model,t,-1).slice(0,3),b=M.evaluate(model,t,1).slice(0,3),difference=a.map((v,k)=>Math.abs(v-b[k]));const pass=difference.every((x,k)=>Number.isFinite(x)&&x<=[1e-7,1e-5,1e-3][k]);
  // Only the physical outputs affected by a new join require new C2 here.
  // Another concurrent source may have its own inherited derivative knot.
  const touched=joins.filter(j=>Math.abs(j.time-t)<1e-9).some(j=>affected(j.id).includes(model.id));
  if(touched){physicalJoins.push({id:model.id,time:t,difference,pass});if(!pass)errors.push(model.id+'新增接缝的舵机q/v/a不连续：'+t);}
 }
 return{...v,pass:!errors.length,errors:[...new Set(errors)],physicalJoins};
}
function guardConnections(motion,connections,baselines){
 const mapped=M.prepareMotion(motion,cfg).models,models=new Map(D.physical(motion,M,cfg).map(m=>[m.id,m])),unique=new Map(),mappingJoins=[];
 // The asymmetric pitch mapping can add a derivative break at an interior zero
 // even when the input bridge is C2. Inspect every mapped pitch split inside
 // a newly made pitch connector, including splits not on Bezier knots.
 const pitch=mapped.find(m=>m.id==='ParamAngleY');
 if(pitch)for(const c of connections.filter(c=>c.id==='ParamAngleY'))for(let i=1;i<pitch.segs.length;i++){
  const a=pitch.segs[i-1],b=pitch.segs[i],t=b.t0;if(t<c.start_s-1e-9||t>c.end_s+1e-9)continue;
  const left=M.atU(a,a.b,-1).slice(0,3),right=M.atU(b,b.a,1).slice(0,3),difference=left.map((x,k)=>Math.abs(x-right[k])),pass=difference.every((x,k)=>Number.isFinite(x)&&x<=[1e-7,1e-5,1e-3][k]);mappingJoins.push({time:t,stage_id:c.stage_id,track_id:c.track_id,kind:c.kind,left,right,difference,pass});
 }
 for(const c of connections)for(const id of affected(c.id)){const key=[c.stage_index,c.kind,c.start_s.toFixed(10),c.end_s.toFixed(10),id].join('|');if(!unique.has(key))unique.set(key,{...c,servo_id:id});}
 const rows=[];
 for(const c of unique.values()){
  const model=models.get(c.servo_id),limit=resolved.limits.find(l=>l.id===c.servo_id),stage=baselines[c.stage_index],prev=baselines[Math.max(0,c.stage_index-1)],a=stage.find(x=>x.id===model.id),b=prev.find(x=>x.id===model.id);
  const speedBudget=Math.max(limit.speedReference,a.speed,b.speed),accelerationBudget=Math.max(limit.accelerationReference,a.acceleration,b.acceleration),clip=M.clipModel(model,c.start_s,c.end_s),s=M.analyzeModel(clip),peaks=D.finitePeaks(clip,M);
  const finite=Number.isFinite(peaks.speed)&&Number.isFinite(peaks.acceleration)&&peaks.nonfinite_segments===0,pass=finite&&peaks.speed<=speedBudget*1.005+1e-7&&peaks.acceleration<=accelerationBudget*1.005+1e-6;
  rows.push({...c,max_speed:peaks.speed,max_acceleration:peaks.acceleration,speed_budget:speedBudget,acceleration_budget:accelerationBudget,inherited_or_mapping_velocity_breaks:s.velocityJumps,finite,pass});
 }
 return{pass:rows.every(x=>x.pass)&&mappingJoins.every(x=>x.pass),rows,mapping_internal_joins:mappingJoins,policy:'新增连接有限连续段峰值不得超过当前/前阶段原素材有限峰值与软件参考的较大者；同时叠加的头部源按导数贡献绝对峰值和保守计入。允许0.5%数值余量；原无界接点不扩大预算；不自动调幅或变速。'};
}
function holdProof(models,holds){return holds.filter(h=>h.end_s-h.start_s>1e-10).map(h=>{const m=models.find(x=>x.id===h.id),s=M.analyzeModel(M.clipModel(m,h.start_s,h.end_s)),pass=near(s.min,h.value,1e-7)&&near(s.max,h.value,1e-7)&&s.maxSpeed<=1e-5&&s.maxAcceleration<=1e-3;return{...h,min:s.min,max:s.max,max_speed:s.maxSpeed,max_acceleration:s.maxAcceleration,pass};});}
function preservedProof(models,preserved){const rows=[];for(const p of preserved){const original=read(p.source_file),rawSource=raw(original);let max=[0,0,0],samples=0;for(const id of p.channels){const src=rawSource.find(x=>x.id===id),actual=models.find(x=>x.id===id);for(let k=0;k<19;k++){const outTime=p.start_s+(p.end_s-p.start_s)*(k+.371)/19,sourceTime=p.source_start_s+(outTime-p.start_s)*p.tempo,v=src?M.evaluate(src,sourceTime,1).slice(0,3):flat(p.fill[id]),pivot=p.references[id],wanted=[pivot+p.amplitude*(v[0]-pivot),p.amplitude*p.tempo*v[1],p.amplitude*p.tempo*p.tempo*v[2]],got=M.evaluate(actual,outTime,1).slice(0,3);max=max.map((x,i)=>Math.max(x,Math.abs(got[i]-wanted[i])));samples++;}}
 const pass=max.every((x,k)=>x<=[1e-7,1e-5,1e-2][k]);rows.push({...p,samples,max_qva_error:max,pass});}return{pass:rows.every(x=>x.pass),rows,scope:'保存原段内19个非节点时刻的q/v/a独立对照；Bezier裁分/仿射变换，不用采样重建曲线'};}
function build(input){
 verifyRuntime();const definition=A.check(input),spec=definition.normalized_spec,poses=read('assets/poses.json').poses,initial=poses.find(x=>x.id===spec.initial_pose_id).values;
 const all=IDS.map(id=>({Target:'Parameter',Id:id,Segments:[0,initial[id]]})),joins=[],connections=[],holds=[],preserved=[],stageRows=[],baselines=[];
 for(let si=0;si<definition.stages.length;si++){
  const stage=definition.stages[si],stageStart=stage.start_s,stageT=stage.duration_s,byId=new Map(),cycles=[],trackRows=[];
  for(const track of stage.tracks){const content=track.source?repeatSource(track):null,context={stage_id:stage.id,stage_index:si,track_id:track.id},[start,entryEnd]=track.local_entry_interval_s,[,contentEnd]=track.local_content_interval_s;
   if(content)cycles.push({track,cycle:content.cycle});
   const tracks=[];
   for(const id of track.channels){const out={Target:'Parameter',Id:id,Segments:[0,track.incoming[id][0]]};
    if(start>0){out.Segments.push(0,start,track.incoming[id][0]);holds.push({id,start_s:stageStart,end_s:stageStart+start,value:track.incoming[id][0],kind:'before_start',...context});}
    if(entryEnd>start)connect(out,track.incoming[id],track.first[id],start,entryEnd-start,'entry',joins,connections,context);
    else joins.push({id,time:start,kind:'direct_entry',...context});
    if(content){const src=content.motion.Curves.find(c=>c.Id===id);append(out.Segments,src.Segments,entryEnd);}
    const settle=track.local_settle_interval_s;
    if(settle)connect(out,content?state(content.motion.Curves.find(c=>c.Id===id),content.motion.Meta.Duration,content.motion.Meta.Duration,-1):track.first[id],track.last[id],settle[0],settle[1]-settle[0],'settle',joins,connections,context);
    if(track.hold_mode==='stage_end'&&stageT>track.ready_s+1e-10){out.Segments.push(0,stageT,track.last[id][0]);joins.push({id,time:track.ready_s,kind:'hold_start',...context});holds.push({id,start_s:stageStart+track.ready_s,end_s:stage.end_s,value:track.last[id][0],kind:'after_motion',...context});}
    if(out.Segments.length===2)out.Segments.push(0,stageT,out.Segments[1]);
    ok(near(out.Segments.at(-2),stageT),'TRACK_TIMING','轨道未覆盖完整阶段',{...context,id,end:out.Segments.at(-2),stageT});out.Segments[out.Segments.length-2]=stageT;tracks.push(out);byId.set(id,out);
   }
   // The just-built joins use stage-local times; shift only those of this track.
   for(const j of joins.filter(j=>j.stage_index===si&&j.track_id===track.id))j.time+=stageStart;
   for(const c of connections.filter(c=>c.stage_index===si&&c.track_id===track.id)){c.start_s+=stageStart;c.end_s+=stageStart;}
   if(content){
    joins.push(...content.joins.map(j=>({...j,time:j.time+stageStart+entryEnd,...context})));
    connections.push(...content.connections.map(c=>({...c,start_s:c.start_s+stageStart+entryEnd,end_s:c.end_s+stageStart+entryEnd,...context})));
    for(const interval of content.preserved)preserved.push({source_id:track.source.source_id,source_file:track.source.source_file,source_start_s:track.source.source_range_s[0]+interval.source_start_s*track.source.tempo,start_s:stageStart+entryEnd+interval.output_start_s,end_s:stageStart+entryEnd+interval.output_end_s,channels:track.channels,amplitude:track.source.amplitude,tempo:track.source.tempo,references:track.source.references,fill:track.source.explicit_completion,...context});
   }
   trackRows.push({...track,actual_source_iterations:content?.timeline.filter(x=>x.kind==='full_source'||x.kind==='continuous_source').length||0,source_timeline:content?.timeline.map(x=>({...x,start_s:x.start_s+stageStart+entryEnd,end_s:x.end_s+stageStart+entryEnd}))||[],repeat_details:content?.repeat||null});
  }
  for(const h of stage.unassigned_holds){byId.set(h.id,constant(h.id,h.value,stageT));holds.push({id:h.id,start_s:stageStart,end_s:stage.end_s,value:h.value,kind:'unassigned',stage_id:stage.id,stage_index:si});}
  for(const out of all){const curve=byId.get(out.Id);ok(curve,'MISSING_OUTPUT_CHANNEL','阶段缺少输出通道',{id:out.Id});if(si>0)joins.push({id:out.Id,time:stageStart,kind:'stage_boundary',stage_id:stage.id,stage_index:si});append(out.Segments,curve.Segments,stageStart);}
  baselines.push(finiteBaselines(stage,cycles));stageRows.push({...stage,tracks:trackRows});
 }
 const T=definition.expected_duration_s,workEnd=definition.stage_work_end_s;
 if(definition.final_return.actual_duration_s){for(const out of all){const last=state(out,workEnd,workEnd,-1);connect(out,last,flat(A.standby[out.Id]),workEnd,definition.final_return.actual_duration_s,'final_return',joins,connections,{stage_index:definition.stages.length-1,stage_id:definition.stages.at(-1).id});}}
 for(const c of all){ok(near(c.Segments.at(-2),T),'OUTPUT_TIMING','完整曲线结束时间不匹配',{id:c.Id,T,last:c.Segments.at(-2)});c.Segments[c.Segments.length-2]=T;}
 const fps=Math.max(30,...stageRows.flatMap(s=>s.tracks.filter(t=>t.source).map(t=>read(t.source.source_file).Meta.Fps))),motion=count({Version:3,Meta:{Duration:T,Fps:fps,Loop:false,AreBeziersRestricted:false},Curves:all,UserData:[]});
 const check=reviewMotion(motion,joins);ok(check.pass,'OUTPUT_CHECK_FAILED','完整曲线范围、颈部联动或新增接缝未通过',{errors:check.errors,failed_joins:check.physicalJoins.filter(x=>!x.pass)});
 const dynamics=guardConnections(motion,connections,baselines);ok(dynamics.pass,'NEW_SEAM_DYNAMICS','新增连接的动态峰值或内部映射连续性不合格；请明确调整连接参数，不自动变速或缩幅',{peaks:dynamics.rows.filter(x=>!x.pass),mapping:dynamics.mapping_internal_joins.filter(x=>!x.pass)});
 const models=raw(motion),holdChecks=holdProof(models,holds);ok(holdChecks.every(x=>x.pass),'HOLD_DRIFT','保持区间不严格恒定',holdChecks.filter(x=>!x.pass));
 const sourcePreservation=preservedProof(models,preserved);ok(sourcePreservation.pass,'SOURCE_CHANGED_BY_COMPOSITION','素材保留区间发生未声明变化',sourcePreservation.rows.filter(x=>!x.pass));
 const final=IDS.map(id=>{const q=M.evaluate(models.find(m=>m.id===id),T,-1).slice(0,3),target=spec.end_pose.mode==='configured_standby'?flat(A.standby[id]):definition.stages.at(-1).outgoing[id];return{id,actual:q,target,pass:same(q,target)};});ok(final.every(x=>x.pass),'FINAL_POSE','最后状态与方案不匹配',final);
 const repeats=stageRows.flatMap(s=>s.tracks.filter(t=>t.source).map(t=>({stage_id:s.id,track_id:t.id,source_id:t.source.source_id,requested:t.source.repeat,actual:t.actual_source_iterations,pass:t.source.repeat===t.actual_source_iterations})));ok(repeats.every(x=>x.pass),'REPEAT_COUNT','实际重复组数不符');
 const json=JSON.stringify(motion,null,2)+'\n',profile=G.output.profile(json.trimEnd(),motion,resolved.options),saved=JSON.parse(json),savedCheck=reviewMotion(saved,joins);ok(savedCheck.pass,'SERIALIZATION_FAILED','保存后曲线检查未通过',savedCheck.errors);
 const warnings=[...savedCheck.referenceWarnings.map(x=>({kind:'dynamic_reference',...x})),...savedCheck.sourceWarnings.map(x=>({kind:'inherited_source_derivative',...x})),...definition.warnings];
 const plan={schema_version:'motion-plan-0.3.0',spec_id:spec.id,generator_version:'0.3.0',normalized_spec:spec,defaults_applied:definition.defaults_applied,expected_duration_s:T,actual_duration_s:saved.Meta.Duration,stages:stageRows,connections,joins,holds,preserved_intervals:preserved,final_return:definition.final_return,source_baselines:baselines,automatic_adjustments:[],entry_and_settle:'全部按手工方案显式填写；输出秒数不随tempo缩放',source_preservation:'已有部位工具提取；原段只作精确裁分与幅度/时间仿射变换；只在声明连接或连续主体窗口新增C2曲线',implementation_sha256:sha(fs.readFileSync(__filename)),schema_sha256:definition.schema_sha256,catalog_sha256:definition.catalog_sha256,hardware_validated:false};
 const report={schema_version:'motion-check-0.3.0',spec_id:spec.id,status:warnings.length?'PASS_WITH_WARNINGS':'PASS',offline_checks_pass:true,produced_motion:true,hardware_validated:false,output_sha256:sha(json),plan_sha256:sha(JSON.stringify(plan)),checks:{...savedCheck,new_connector_dynamics:dynamics,holds:holdChecks,source_preservation:sourcePreservation,repeat_counts:repeats,final_pose:final,requested_amplitudes_preserved:true,requested_tempos_preserved:true,no_automatic_intermediate_standby:true,exclusive_channel_ownership:true,duration:{expected_s:T,actual_s:saved.Meta.Duration,pass:near(T,saved.Meta.Duration)},serialization_roundtrip:true,output:profile},warnings,not_checked:['真实机器人进入动作前姿态','身体碰撞/自碰撞','负载、扭矩、温升、驱动跟踪误差','眼睛及声音执行','真人对情绪含义和自然度的评价']};
 return{spec,definition,plan,motion:saved,json,report};
}
function writeResult(input,out){let r;try{r=build(input);}catch(e){fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'last-run.json'),JSON.stringify({status:'REJECTED',code:e.code||'ERROR',message:e.message,details:e.details??null,current_run_produced_motion:false,previous_files_are_not_current_results:true},null,2)+'\n');throw e;}
 fs.mkdirSync(out,{recursive:true});for(const [suffix,content]of [['motion3.json',r.json],['spec.json',JSON.stringify(r.spec,null,2)+'\n'],['plan.json',JSON.stringify(r.plan,null,2)+'\n'],['check.json',JSON.stringify(r.report,null,2)+'\n']])fs.writeFileSync(path.join(out,r.spec.id+'.'+suffix),content);
 fs.writeFileSync(path.join(out,'last-run.json'),JSON.stringify({status:r.report.status,id:r.spec.id,current_run_produced_motion:true,output_sha256:r.report.output_sha256},null,2)+'\n');return r;
}
module.exports={build,writeResult,slice,sourceCycle,repeatSource,reviewMotion,guardConnections,M,R,G,P,N,config:cfg,standby:A.standby};
if(require.main===module){try{const[, ,file,out]=process.argv;ok(file&&out,'USAGE','用法：node motionspec.cjs examples/C01.spec.json results/C01');const r=writeResult(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')),out);console.log(JSON.stringify({status:r.report.status,id:r.spec.id,duration_s:r.motion.Meta.Duration,segments:r.motion.Meta.TotalSegmentCount,current_run_produced_motion:true,output:path.resolve(out)},null,2));}catch(e){console.error(JSON.stringify({status:'REJECTED',code:e.code||'ERROR',message:e.message,details:e.details??null},null,2));process.exitCode=1;}}
