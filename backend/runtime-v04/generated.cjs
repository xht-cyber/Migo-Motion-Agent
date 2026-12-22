'use strict';
// v0.4: deterministic targets -> native cubic segments. No provider or hardware I/O.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),A=require('./core.cjs'),Old=A,SC=require('../runtime-v03/schema-check.cjs');
const REFERENCE_ONLY_DYNAMICS='r15-dynamics-reference-only-1';
const Flow=require('./continuous-curve.cjs');
const ReferenceNod=require('./dasheng-nod-curve.cjs');
const LEGACY_IMPLEMENTATION='14a72d0bcd94f851523951ccb2341780768c529716ffebd6494c33d0bd08dab6';
const {M,R,G,N,config}=Old,IDS=A.IDS,parts=A.parts,policy=require('./design-policy.json'),schema=require('./GeneratedSpec.schema.json'),resolved=G.resolve(config,{maxDuration:120,bodyOnly:true,reviewPolicy:'reference-warnings-v1'}),clone=structuredClone,flat=q=>[q,0,0],sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function fail(code,message,details=null){throw Object.assign(Error(message),{code,details,suggested_adjustments:['调整未锁定的运动时间或合法目标后重新完整检查；本版不会自动改变用户锁定值']});}const ok=(p,...a)=>{if(!p)fail(...a);};const same=(a,b)=>a.every((v,k)=>Number.isFinite(v)&&Math.abs(v-b[k])<=[1e-7,1e-5,1e-3][k]);
function identity(continuous=false){return{compiler_version:continuous?'target-trajectory-generated-0.4.2':'target-trajectory-generated-0.4.1',implementation_sha256:continuous?sha(fs.readFileSync(__filename)):LEGACY_IMPLEMENTATION,...(continuous?{continuous_curve_sha256:sha(fs.readFileSync(require.resolve('./continuous-curve.cjs')))}:{}),schema_sha256:sha(fs.readFileSync(path.join(__dirname,'GeneratedSpec.schema.json'))),policy_sha256:sha(fs.readFileSync(path.join(__dirname,'design-policy.json'))),core_dependencies_sha256:sha(fs.readFileSync(path.join(__dirname,'core-dependencies.json'))),old_motion_library_required:false};}
function points(a){return a.kind==='move_to'?[{target:a.target,move_s:a.move_s,hold_s:a.hold_s??0}]:a.kind==='waypoints'?a.points:[];}
function normalize(input){
 const errors=SC.errors(input,schema);ok(!errors.length,'INVALID_SPEC_V04','规范轨迹字段不合法',errors);const spec=clone(input);let count=0;
 Object.assign(spec,{coordinate_frame:spec.coordinate_frame||'robot',initial_pose_id:spec.initial_pose_id||'P_STANDBY',unassigned_parts:spec.unassigned_parts||'hold_previous',expression_policy:spec.expression_policy||'mechanical_only',duration:spec.duration||{mode:'derived',target_s:null,tolerance_s:.001},end_pose:spec.end_pose||{mode:'configured_standby',transition_s:3}});
 ok(new Set(spec.stages.map(s=>s.id)).size===spec.stages.length,'DUPLICATE_STAGE','阶段ID重复');
 for(const s of spec.stages){s.name=s.name||s.id;if(s.duration_s===undefined)s.tail_hold_s=s.tail_hold_s||0;ok(new Set(s.tracks.map(t=>t.id)).size===s.tracks.length,'DUPLICATE_TRACK','轨道ID重复');
 for(const t of s.tracks){ok(['move_to','waypoints','hold_current'].includes(t.action.kind),'OPTIONAL_SOURCE_MODE','默认生成模式不接受素材或登记姿态动作');t.start_s=t.start_s||0;t.entry=t.entry||{duration_s:0};t.hold={mode:'stage_end',settle_s:0,minimum_s:0,...t.hold};ok(t.entry.duration_s===0&&!t.hold.settle_s,'PRIMITIVE_TIMING','生成原语包含完整进入运动');
 for(const p of points(t.action)){count++;const keys=Object.keys(p.target);ok(keys.length&&keys.every(id=>parts[t.part].includes(id)),'TARGET_SCOPE','目标不属于本部位',{part:t.part,keys});for(const id of keys){const range=resolved.ranges[IDS.indexOf(id)],v=p.target[id];ok(Number.isFinite(v)&&v>=range[0]&&v<=range[1],'TARGET_RANGE','目标输入越限',{id,value:v,range});}p.hold_s=p.hold_s||0;}}
 }
 ok(count<=policy.max_total_points,'POINT_LIMIT','关键点超有限上限');const initial=input.initial_state?.values||A.standby;ok(IDS.every(id=>Number.isFinite(initial[id])),'INITIAL_STATE','必须提供完整有效初态');spec.initial_state={values:Object.fromEntries(IDS.map(id=>[id,initial[id]])),at_rest:true};for(const id of IDS){const [lo,hi]=resolved.ranges[IDS.indexOf(id)];ok(initial[id]>=lo&&initial[id]<=hi,'INITIAL_RANGE','初态越限',{id});}return spec;
}
function defaults(input,normalized){const rows=[];function visit(a,b,p){if(b&&typeof b==='object'){for(const [k,v]of Object.entries(b))visit(a?.[k],v,p?p+'.'+k:k);}else if(a===undefined)rows.push({field:p,value:b,source:p.startsWith('initial_state')?'configuration_default':'compiler_default'});}visit(input,normalized,'');return rows;}
function check(input){
 A.verify();
 const spec=normalize(input),stages=[];let incoming=Object.fromEntries(IDS.map(id=>[id,flat(spec.initial_state.values[id])])),global=0;
 for(const s of spec.stages){const occupied=new Map(),tracks=[];for(const t of s.tracks)for(const id of parts[t.part]){ok(!occupied.has(id),'CHANNEL_CONFLICT','同阶段通道重复占用',{stage:s.id,channel:id,tracks:[occupied.get(id),t.id]});occupied.set(id,t.id);}
  for(const t of s.tracks){const channels=parts[t.part],a=t.action,h=t.entry.duration_s,start=t.start_s;ok(channels.every(id=>same(incoming[id],flat(incoming[id][0]))),'INITIAL_NOT_REST','0.4首版要求每阶段传入状态停稳',{stage:s.id,track:t.id});let first,last,source=null,generated=null,contentDuration=0;
   if(['move_to','waypoints'].includes(a.kind)){
    first=Object.fromEntries(channels.map(id=>[id,clone(incoming[id])]));last=clone(first);const states=[],bounds=Object.fromEntries(channels.map(id=>[id,[last[id][0],last[id][0]]]));let at=start;
    for(const [index,p]of points(a).entries()){const from=clone(last);for(const [id,v]of Object.entries(p.target))last[id]=flat(v);for(const id of channels){bounds[id][0]=Math.min(bounds[id][0],last[id][0]);bounds[id][1]=Math.max(bounds[id][1],last[id][0]);}states.push({index,move_start_s:at,arrival_s:at+p.move_s,hold_end_s:at+p.move_s+p.hold_s,target:clone(p.target),full_target:clone(last),from,move_s:p.move_s,hold_s:p.hold_s});at+=p.move_s+p.hold_s;}contentDuration=at-start;generated={primitive:a.kind,points:states,bounds:channels.map(id=>({id,min:bounds[id][0],max:bounds[id][1]}))};
   }else if(a.kind==='source'){source=A.sourceInfo(a,channels,t.part,{stage_id:s.id,track_id:t.id});first=source.first;last=source.last;contentDuration=source.source_content_duration_s;}
   else{const pose=a.kind==='pose'?require('../runtime-v03/assets/poses.json').poses.find(p=>p.id===a.pose_id):null;ok(a.kind==='hold_current'||pose&&channels.every(id=>Object.hasOwn(pose.values,id)),'POSE_SCOPE_MISMATCH','登记姿态不能覆盖此轨道');first=Object.fromEntries(channels.map(id=>[id,flat(pose?pose.values[id]:incoming[id][0])]));last=clone(first);}
   if(h===0)ok(channels.every(id=>same(incoming[id],first[id])),'ENTRY_STATE_MISMATCH','零入口连接的q/v/a须一致',{stage:s.id,track:t.id});
   const contentStart=start+h,contentEnd=contentStart+contentDuration,settle=t.hold.settle_s,ready=contentEnd+settle;
   ok(t.hold.mode==='stage_end','HOLD_REQUIRED','0.4首版各轨道结束后必须停稳保持到阶段末');ok(settle>0||channels.every(id=>same(last[id],flat(last[id][0]))),'HOLD_REQUIRES_SETTLE','源末导数非零，须明确收稳时间');last=Object.fromEntries(channels.map(id=>[id,flat(last[id][0])]));
   tracks.push({id:t.id,part:t.part,channels,action:clone(a),source,generated,incoming:Object.fromEntries(channels.map(id=>[id,clone(incoming[id])])),first,last,ready_s:ready,minimum_hold_s:t.hold.minimum_s,hold_mode:'stage_end',global_entry_start_s:global+start,local_entry_interval_s:[start,contentStart],local_content_interval_s:[contentStart,contentEnd],global_content_interval_s:[global+contentStart,global+contentEnd],local_settle_interval_s:settle?[contentEnd,ready]:null});
  }
  const earliest=Math.max(...tracks.map(t=>t.ready_s+t.minimum_hold_s)),length=s.duration_s??earliest+(s.tail_hold_s||0);ok(length>0&&length>=earliest-1e-9&&length<=120,'STAGE_TOO_SHORT','阶段时长必须覆盖运动、每点保持及收稳，不会截断或变速',{stage:s.id,minimum_s:earliest,actual_s:length});const outgoing=clone(incoming);
  for(const t of tracks){t.local_hold_interval_s=[t.ready_s,length];t.global_hold_interval_s=[global+t.ready_s,global+length];for(const id of t.channels)outgoing[id]=clone(t.last[id]);}
  stages.push({id:s.id,name:s.name,start_s:global,end_s:global+length,duration_s:length,tracks,unassigned_holds:IDS.filter(id=>!occupied.has(id)).map(id=>({id,value:incoming[id][0],global_interval_s:[global,global+length]})),outgoing});incoming=outgoing;global+=length;
 }
 const returnDuration=spec.end_pose.mode==='configured_standby'&&IDS.some(id=>!same(incoming[id],flat(A.standby[id])))?spec.end_pose.transition_s:0,total=global+returnDuration;ok(total<=120,'DURATION_LIMIT','完整时长超120秒');if(spec.duration.mode==='strict')ok(Math.abs(total-spec.duration.target_s)<=spec.duration.tolerance_s,'DURATION_MISMATCH','完整时长与锁定总时长冲突',{actual_s:total,target_s:spec.duration.target_s});
 return{schema_version:'motion-definition-check-0.4.0',normalized_spec:spec,stages,expected_duration_s:total,stage_work_end_s:global,defaults_applied:defaults(input,spec),final_return:{mode:spec.end_pose.mode,start_s:global,end_s:total,actual_duration_s:returnDuration,target:spec.end_pose.mode==='configured_standby'?A.standby:Object.fromEntries(IDS.map(id=>[id,incoming[id][0]]))}};
}
function append(out,s,offset){for(let i=2;i<s.length;){const type=s[i++];out.push(type);for(let k=0;k<(type===1?3:1);k++)out.push(s[i++]+offset,s[i++]);}}
function raw(m){return M.prepareMotion(m,config,{mode:'raw'}).models;}
function affected(id){return ['ParamAngleY','ParamAngleZ','ParamAngleZ2'].includes(id)?['neck1','neck2','neck3']:[id];}
function connect(c,a,b,t,h,kind,joins,intervals,context){ok(h>0,'INVALID_TIME','运动时间须大于0');const split=c.Id==='ParamAngleY'&&a[0]*b[0]<0;if(split)c.Segments.push(...N.bridge(a,flat(0),t,h/2),...N.bridge(flat(0),b,t+h/2,h/2));else c.Segments.push(...N.bridge(a,b,t,h));for(let k=0;k<=(split?6:3);k++)joins.push({id:c.Id,time:t+h*k/(split?6:3),kind,...context});intervals.push({id:c.Id,start_s:t,end_s:t+h,kind,...context});}
function connectContinuous(c,a,b,t,h,fromSpeed,toSpeed,kind,joins,intervals,context){
 ok(h>0,'INVALID_TIME','运动时间须大于0');
 const flow=Flow.encode(c.Id,a,b,t,h,fromSpeed,toSpeed,{N,config});
 ok(flow,'FLOW_GEOMETRY','该关键点与相邻动作的连续速度无法同时保持方向及目标',{id:c.Id,start_s:t,end_s:t+h,from:a,target:b,from_speed:fromSpeed,to_speed:toSpeed,...context});
 c.Segments.push(...flow.pieces);
 const add=(time,knot)=>joins.push({id:c.Id,time,kind:knot?Flow.KNOT:kind,...context});
 add(t,c.Id===Flow.PITCH&&a===0&&fromSpeed!==0);
 for(let i=5;i<flow.pieces.length;i+=7){
  const time=flow.pieces[i],final=i+2===flow.pieces.length;
  add(time,flow.knots.includes(time)||(final&&c.Id===Flow.PITCH&&b===0&&toSpeed!==0));
 }
 intervals.push({id:c.Id,start_s:t,end_s:t+h,kind,...context});
}
function reviewSerialized(motion,plan,{dynamicsPolicy}={}){
 const advisory=dynamicsPolicy===REFERENCE_ONLY_DYNAMICS;
 const saved=JSON.parse(JSON.stringify(motion)),T=saved.Meta.Duration,joins=plan.joins;ok(Number.isFinite(T)&&Math.abs(T-plan.expected_duration_s)<=1e-9,'DURATION_MISMATCH','序列化完整时长与方案不符',{expected_s:plan.expected_duration_s,actual_s:T});ok(saved.Curves.length===IDS.length&&IDS.every(id=>saved.Curves.filter(c=>c.Id===id).length===1),'OUTPUT_CHANNELS','序列化动作必须恰好覆盖8个机械通道');for(const c of saved.Curves){const parsed=M.parseCurve(c);ok(Math.abs(parsed.start)<=1e-9&&Math.abs(parsed.end-T)<=1e-9,'OUTPUT_TIMING','每条序列化曲线须显式覆盖完整时域，不能用元数据延长隐式保持',{id:c.Id,start:parsed.start,end:parsed.end,T});}
 const models=raw(saved),calibrationJoins=[];
 const nodIntervals=plan.new_intervals.filter(row=>row.id===ReferenceNod.PITCH&&ReferenceNod.isReference(row.kind));
 const legacyNods=nodIntervals.filter(row=>row.kind===ReferenceNod.POLICY);
 const nodEnds=nodIntervals.flatMap(row=>[row.start_s,row.end_s]);
 const atNodEnd=t=>nodEnds.some(end=>Math.abs(t-end)<=1e-9);
 const pitchModel=models.find(m=>m.id===ReferenceNod.PITCH);
 const atNodZero=t=>legacyNods.some(row=>t>row.start_s+1e-9&&t<row.end_s-1e-9)&&
  Math.abs(M.evaluate(pitchModel,t,1)[0])<=1e-7;
 for(const join of joins.filter(j=>j.kind===Flow.KNOT)){
  const pitch=models.find(m=>m.id===Flow.PITCH);
  const left=M.evaluate(pitch,join.time,-1),right=M.evaluate(pitch,join.time,1);
  ok(join.id===Flow.PITCH&&plan.provenance?.waypoint_policy===Flow.POLICY&&Flow.isCompensatedPitchKnot(left,right,config),
   'MAPPED_CONTINUITY','俯仰标定分界两侧的物理速度或加速度不连续',{join,left,right});
  if(!calibrationJoins.some(t=>Math.abs(t-join.time)<=1e-9))calibrationJoins.push(join.time);
 }
 const isCalibrationJoin=(id,t)=>id===Flow.PITCH&&calibrationJoins.some(time=>Math.abs(time-t)<=1e-9);
 // A reference nod has C1 joins at its extrema. Its interior calibration
 // knots still require mapped position, speed and acceleration continuity.
 const base=Old.reviewMotion(saved,joins.filter(j=>!isCalibrationJoin(j.id,j.time)&&
  !(atNodEnd(j.time)&&affected(j.id)[0]==='neck1')));
 ok(base.pass,'OUTPUT_CHECK_FAILED','范围、未截断颈部包络或新增接缝检查失败',{errors:base.errors});
 if(calibrationJoins.length){
  const pitch=models.find(m=>m.id===Flow.PITCH),stats=M.analyzeModel(pitch);
  const accelerationJumps=pitch.segs.slice(1).filter((seg,i)=>{
   const previous=pitch.segs[i];
   return Math.abs(M.atU(previous,previous.b,-1)[2]-M.atU(seg,seg.a,1)[2])>1e-3;
  }).map(seg=>seg.t0);
  if(!stats.positionJumps.length&&[...stats.velocityJumps,...accelerationJumps].every(t=>isCalibrationJoin(Flow.PITCH,t)))
   base.sourceWarnings=base.sourceWarnings.filter(w=>w.id!==Flow.PITCH);
 }
 const mapped=M.prepareMotion(saved,config).models,tolerance=[1e-7,1e-5,1e-3],continuity=[],dynamics=[];
 // All introduced intervals are checked analytically in scalar space. Neck
 // outputs are linear combinations of mapped scalar derivatives: sum of maxima
 // is a conservative upper bound, with no saturated output or sampling premise.
 const n=config.neck_platform,liftGain=(n.lift_max_deg-n.lift_min_deg)*(n.lift_invert?-1:1),head=['ParamAngleY','ParamAngleZ','ParamAngleZ2'].map(id=>mapped.find(m=>m.id===id));
 const evaluation=(id,t,side)=>id.startsWith('neck')?(()=>{const j=Number(id.slice(4))-1,phi=n.azimuth_deg[j]*Math.PI/180,coef=[n.tilt_gain*Math.cos(phi),n.tilt_gain*Math.sin(phi),liftGain],base=n.lift_invert?n.lift_max_deg:n.lift_min_deg;return[0,1,2].map(d=>head.reduce((v,m,k)=>v+coef[k]*M.evaluate(m,t,side)[d],d===0?base:0));})():M.evaluate(mapped.find(m=>m.id===id),t,side).slice(0,3);
 for(const p of plan.new_intervals){
  const model=models.find(m=>m.id===p.id),stats=M.analyzeModel(M.clipModel(model,p.start_s,p.end_s));ok(!stats.positionJumps.length&&stats.velocityJumps.every(t=>isCalibrationJoin(p.id,t)),'NEW_CURVE_CONTINUITY','新增曲线内部位置或速度跳变',{interval:p,velocity_jumps:stats.velocityJumps});
  const times=[p.start_s,p.end_s,...model.segs.flatMap(s=>[s.t0,s.t1]).filter(t=>t>p.start_s&&t<p.end_s)];
  for(const t of times){const a=M.evaluate(model,t,-1).slice(0,3),b=M.evaluate(model,t,1).slice(0,3),diff=a.map((v,k)=>Math.abs(v-b[k]));
   const count=p.id===ReferenceNod.PITCH&&atNodEnd(t)?2:3;
   ok(isCalibrationJoin(p.id,t)||diff.slice(0,count).every((v,k)=>v<=tolerance[k]),'NEW_CURVE_CONTINUITY','新增输入曲线不连续',{id:p.id,time:t,difference:diff,checked_derivatives:count-1});}
  for(const id of affected(p.id)){
   const limit=resolved.limits.find(l=>l.id===id);let speed,acceleration;
   if(id.startsWith('neck')){
    const j=Number(id.slice(4))-1,phi=n.azimuth_deg[j]*Math.PI/180,coef=[n.tilt_gain*Math.cos(phi),n.tilt_gain*Math.sin(phi),liftGain];
    const s=head.map(m=>{
     const clipped=M.clipModel(m,p.start_s,p.end_s),stats=M.analyzeModel(clipped);
     // The legacy software pitch map has unequal gains across zero. Measure
     // finite rates on its two sides when the calibrated input itself is smooth.
     if(m.id!==ReferenceNod.PITCH||!stats.velocityJumps.length||!stats.velocityJumps.every(atNodZero))return stats;
     const pieces=clipped.segs.map(seg=>M.analyzeModel({...clipped,segs:[seg],events:[]}));
     return {...stats,maxAcceleration:Math.max(...pieces.map(piece=>piece.maxAcceleration))};
    });
    speed=s.reduce((v,x,k)=>v+Math.abs(coef[k])*x.maxSpeed,0);acceleration=s.reduce((v,x,k)=>v+Math.abs(coef[k])*x.maxAcceleration,0);
   }
   else{const s=M.analyzeModel(M.clipModel(mapped.find(m=>m.id===id),p.start_s,p.end_s));speed=s.maxSpeed;acceleration=s.maxAcceleration;}
   const finite=Number.isFinite(speed)&&Number.isFinite(acceleration);
   const withinReference=finite&&speed<=policy.speed_deg_s+1e-6&&acceleration<=policy.acceleration_deg_s2+1e-5;
   const pass=finite&&(advisory||withinReference);
   dynamics.push({...p,servo_id:id,speed_upper_bound:speed,acceleration_upper_bound:acceleration,pass,
    ...(advisory?{within_reference:withinReference}:{})});
   ok(pass,advisory?'OUTPUT_CHECK_FAILED':'TRAJECTORY_DESIGN_DYNAMICS',
    advisory?'序列化曲线出现无法计算的速度或加速度':'新增内容未满足固定的软件设计动态约束；不是已验证的硬件上限',
    {interval:p,servo:id,speed_upper_bound:speed,acceleration_upper_bound:acceleration,policy});
   const cuts=[p.start_s,p.end_s,...(id.startsWith('neck')?head.flatMap(m=>m.segs.flatMap(s=>[s.t0,s.t1])):mapped.find(m=>m.id===id).segs.flatMap(s=>[s.t0,s.t1]))].filter(t=>t>=p.start_s-1e-9&&t<=p.end_s+1e-9);
   for(const t of new Set(cuts)){
    const a=evaluation(id,t,-1),b=evaluation(id,t,1),diff=a.map((v,k)=>Math.abs(v-b[k]));
    const count=id.startsWith('neck')?(atNodEnd(t)?2:atNodZero(t)?1:3):3;
    const pass=diff.every(Number.isFinite)&&diff.slice(0,count).every((v,k)=>v<=tolerance[k]);
    continuity.push({id,time:t,difference:diff,pass,...(count<3?{checked_derivatives:count-1,reference_profile:ReferenceNod.POLICY}:{})});
    ok(pass,'MAPPED_CONTINUITY','新增内容的未截断物理输出不连续',{id,time:t,difference:diff});
   }
  }
 }
 const holds=plan.holds.map(h=>{const s=M.analyzeModel(M.clipModel(models.find(m=>m.id===h.id),h.start_s,h.end_s)),pass=Math.abs(s.min-h.value)<=1e-7&&Math.abs(s.max-h.value)<=1e-7&&s.maxSpeed<=1e-5&&s.maxAcceleration<=1e-3;ok(pass,'HOLD_DRIFT','保持段并非全时域常数',{hold:h});return{...h,pass,min:s.min,max:s.max};});
 const targets=plan.target_arrivals.flatMap(p=>Object.entries(p.values).map(([id,q])=>{
  const actual=M.evaluate(models.find(m=>m.id===id),p.time,-1).slice(0,3);
  const gain=id===Flow.PITCH?Flow.pitchGain(config,Math.sign(q)||-Math.sign(p.speed)):1;
  const pass=id===ReferenceNod.PITCH&&atNodEnd(p.time)?Math.abs(actual[0]-q)<=1e-7&&Math.abs(actual[1])<=1e-5:
   p.moving?same([actual[0],actual[1]*gain,actual[2]*gain],[q,p.speed,0]):same(actual,flat(q));
  ok(pass,'TARGET_NOT_REACHED','关键姿态或衔接速度不符',{id,time:p.time,target:q,actual});
  return{id,time:p.time,target:q,actual,pass,...(p.moving?{moving:true}:{})};
 }));
 const endpointPass=(id,t,actual,target)=>id===ReferenceNod.PITCH&&atNodEnd(t)?
  Math.abs(actual[0]-target[0])<=1e-7&&Math.abs(actual[1])<=1e-5&&Number.isFinite(actual[2]):same(actual,target);
 const initial=IDS.map(id=>{const actual=M.evaluate(models.find(m=>m.id===id),0,1).slice(0,3),target=flat(plan.normalized_spec.initial_state.values[id]),pass=endpointPass(id,0,actual,target);ok(pass,'INITIAL_POSE','序列化初态未满足方案',{id,actual,target});return{id,actual,target,pass};});
 const final=IDS.map(id=>{const actual=M.evaluate(models.find(m=>m.id===id),T,-1).slice(0,3),target=flat(plan.final_return.target[id]),pass=endpointPass(id,T,actual,target);ok(pass,'FINAL_POSE','末态未满足方案',{id,actual,target});return{id,actual,target,pass};});
 return{...base,pass:true,...(nodIntervals.length?{reference_nod:{policy:nodIntervals.some(row=>row.kind===ReferenceNod.SMOOTH_POLICY)?ReferenceNod.SMOOTH_POLICY:ReferenceNod.POLICY,segments:nodIntervals.length}}:{}),...(calibrationJoins.length?{pitch_calibration_joins_s:calibrationJoins}:{}),new_content_dynamics:{policy,method:'Scalar polynomial extrema and conservative triangle bounds of unclipped neck linear combinations',
  ...(advisory?{enforcement:REFERENCE_ONLY_DYNAMICS}:{}),rows:dynamics},new_content_continuity:continuity,holds,target_arrivals:targets,initial_pose:initial,final_pose:final,duration:{expected_s:plan.expected_duration_s,actual_s:T,pass:Math.abs(T-plan.expected_duration_s)<=1e-9},serialization_roundtrip:true};
}
function build(input,{dynamicsPolicy,flowTracks}={}){
 const definition=check(input),spec=definition.normalized_spec,all=IDS.map(id=>({Target:'Parameter',Id:id,Segments:[0,spec.initial_state.values[id]]})),joins=[],new_intervals=[],holds=[],target_arrivals=[],source_records=[];
 const continuous=flowTracks!==undefined,compiler=identity(continuous);
 const hold=(c,t,q,kind,ctx)=>{const start=c.Segments.at(-2);if(t>start+1e-10){c.Segments.push(0,t,q);holds.push({id:c.Id,start_s:start,end_s:t,value:q,kind,...ctx});}};
 for(const [si,s]of definition.stages.entries()){
  const byId=new Map();for(const t of s.tracks){const ctx={stage_id:s.id,track_id:t.id},src=t.source?Old.repeatSource(t):null;if(src)source_records.push({stage_id:s.id,track_id:t.id,...t.source});
   if(continuous&&t.generated){
    const flow=Flow.states(t,flowTracks[t.id],config);
    for(const p of t.generated.points)p.flow=flow[p.index];
   }
   for(const id of t.channels){const c={Target:'Parameter',Id:id,Segments:[s.start_s,t.incoming[id][0]]},start=s.start_s+t.local_entry_interval_s[0],entryEnd=s.start_s+t.local_entry_interval_s[1];hold(c,start,c.Segments.at(-1),'before_start',ctx);
    if(t.generated){for(const p of t.generated.points){
     const a=s.start_s+p.move_start_s,b=s.start_s+p.arrival_s,from=p.from[id],to=p.full_target[id],speed=p.flow?.to?.[id]||0;
     if(id===ReferenceNod.PITCH&&Number.isInteger(p.flow?.nod_phase)){
      const phase=p.flow.nod_phase,profile=p.flow.nod_policy??ReferenceNod.POLICY;
      if(profile===ReferenceNod.SMOOTH_POLICY){
       const {pieces,knot}=ReferenceNod.mappedSegment(phase,a,b,from[0],to[0],config);
       c.Segments.push(...pieces);
       if(knot!==null)joins.push({id,time:knot,kind:Flow.KNOT,...ctx});
      }else c.Segments.push(...ReferenceNod.segment(phase,a,b,from[0],to[0]));
      new_intervals.push({id,start_s:a,end_s:b,kind:profile,...ctx});
     }
     else if(p.flow?.continuous)connectContinuous(c,from[0],to[0],a,b-a,p.flow.from[id]||0,speed,'generated',joins,new_intervals,ctx);
     else connect(c,from,to,a,b-a,'generated',joins,new_intervals,ctx);
     target_arrivals.push({time:b,values:{[id]:to[0]},...ctx,point:p.index,...(speed?{moving:true,speed}:{})});
     hold(c,s.start_s+p.hold_end_s,to[0],'waypoint_hold',ctx);
    }}
    else{if(entryEnd>start)connect(c,t.incoming[id],t.first[id],start,entryEnd-start,'entry',joins,new_intervals,ctx);if(src){append(c.Segments,src.motion.Curves.find(x=>x.Id===id).Segments,entryEnd);for(const j of src.joins.filter(x=>x.id===id))joins.push({...j,time:j.time+entryEnd,...ctx});for(const interval of src.connections.filter(x=>x.id===id))new_intervals.push({...interval,start_s:interval.start_s+entryEnd,end_s:interval.end_s+entryEnd,...ctx});}if(t.local_settle_interval_s){const [a,b]=t.local_settle_interval_s;connect(c,t.source?t.source.last[id]:t.first[id],t.last[id],s.start_s+a,b-a,'settle',joins,new_intervals,ctx);}}
    hold(c,s.end_s,t.last[id][0],'stage_end',ctx);byId.set(id,c);
   }
  }
  for(const h of s.unassigned_holds){const c={Target:'Parameter',Id:h.id,Segments:[s.start_s,h.value]};hold(c,s.end_s,h.value,'unassigned',{stage_id:s.id});byId.set(h.id,c);}
  for(const c of all){if(si)joins.push({id:c.Id,time:s.start_s,kind:'stage_boundary'});append(c.Segments,byId.get(c.Id).Segments,0);}
 }
 const T=definition.expected_duration_s,workEnd=definition.stage_work_end_s;
 if(definition.final_return.actual_duration_s)for(const c of all){
  if(continuous)connectContinuous(c,c.Segments.at(-1),A.standby[c.Id],workEnd,T-workEnd,0,0,'final_return',joins,new_intervals,{});
  else connect(c,flat(c.Segments.at(-1)),flat(A.standby[c.Id]),workEnd,T-workEnd,'final_return',joins,new_intervals,{});
 }
 const motion=R.recount({Version:3,Meta:{Duration:T,Fps:30,Loop:false,AreBeziersRestricted:false,UserDataCount:0,TotalUserDataSize:0},Curves:all,UserData:[]});ok(motion.Meta.TotalSegmentCount<=policy.max_segments,'OUTPUT_SIZE','段数超过8192');const json=JSON.stringify(motion,null,2)+'\n';ok(Buffer.byteLength(json)<=policy.max_output_bytes,'OUTPUT_SIZE','动作输出超过2MiB');
 const plan={schema_version:'motion-plan-0.4.0',spec_id:spec.id,normalized_spec:spec,defaults_applied:definition.defaults_applied,expected_duration_s:T,actual_duration_s:T,stages:definition.stages,final_return:definition.final_return,joins,new_intervals,holds,target_arrivals,source_records,automatic_adjustments:[],provenance:{...compiler,parameter_units:'Existing mapped input parameter units, not servo angles or Cartesian positions',method:continuous?'C2 scalar waypoints with motion through same-direction joins and pitch calibration in physical space':'Native three cubic C2 bridge; key poses at rest; no source curves in generated intervals',...(continuous?{waypoint_policy:Flow.POLICY}:{}),pure_generated:source_records.length===0&&definition.stages.some(s=>s.tracks.some(t=>t.generated)),generated_primitives:definition.stages.flatMap(s=>s.tracks.filter(t=>t.generated).map(t=>({stage:s.id,track:t.id,kind:t.action.kind,points:points(t.action)})))},hardware_validated:false};
 ok(Buffer.byteLength(JSON.stringify(plan))<=policy.max_plan_bytes,'OUTPUT_SIZE','生成配方超出4MiB上限');
 const saved=JSON.parse(json),checks=reviewSerialized(saved,plan,{dynamicsPolicy}),warnings=[...checks.referenceWarnings.map(x=>({kind:'dynamic_reference',...x})),...checks.sourceWarnings.map(x=>({kind:'inherited_source_derivative',...x}))];const report={schema_version:'motion-check-0.4.0',spec_id:spec.id,status:warnings.length?'PASS_WITH_WARNINGS':'PASS',offline_checks_pass:true,produced_motion:true,output_sha256:sha(json),curve_content_sha256:sha(JSON.stringify({Meta:saved.Meta,Curves:saved.Curves})),plan_sha256:sha(JSON.stringify(plan)),compiler,checks,warnings,not_checked:['Real incoming hardware pose/velocity','Collision, load, torque, tracking and measured hardware dynamics','Emotion quality','Human judgement and physical robot safety'],hardware_validated:false};ok(Buffer.byteLength(JSON.stringify(report))<=policy.max_check_bytes,'OUTPUT_SIZE','检查报告超出8MiB上限');return{spec,definition,plan,motion:saved,json,report};
}
function writeResult(input,out){const r=build(input);fs.mkdirSync(out,{recursive:true});for(const [suffix,value]of [['motion3.json',r.json],['spec.json',r.spec],['plan.json',r.plan],['check.json',r.report]])fs.writeFileSync(path.join(out,r.spec.id+'.'+suffix),typeof value==='string'?value:JSON.stringify(value,null,2)+'\n');return r;}
module.exports={normalize,check,build,reviewSerialized,writeResult,identity,points,policy,IDS,parts,config,standby:A.standby,REFERENCE_ONLY_DYNAMICS};
if(require.main===module)try{const r=writeResult(JSON.parse(fs.readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,'')),process.argv[3]);console.log(JSON.stringify({status:r.report.status,duration_s:r.motion.Meta.Duration,output_sha256:r.report.output_sha256,pure_generated:r.plan.provenance.pure_generated,hardware_validated:false}));}catch(e){console.error(JSON.stringify({status:'REJECTED',code:e.code||'ERROR',message:e.message,details:e.details}));process.exitCode=1;}
