'use strict';

const K=require('../public/preview-assets/body-kinematics.js');
const {definition}=require('./generated-solver.cjs');
const {armVector,solveUpper}=require('./r15-arm-elevation.cjs');
const LEGACY_POLICY='r15-arrival-target-1';
const LOGICAL_GAZE_POLICY='r15-arrival-target-2';
const ANGLE_POLICY='r15-arrival-target-3';
const PEAK_POLICY='r15-arrival-target-4';
const POLICY='r15-arrival-target-5';
const usesPeaks=policy=>policy===PEAK_POLICY||policy===POLICY;
const usesAngles=policy=>usesPeaks(policy)||policy===ANGLE_POLICY;
const usesLogicalGaze=policy=>usesAngles(policy)||policy===LOGICAL_GAZE_POLICY;
const supports=policy=>usesLogicalGaze(policy)||policy===LEGACY_POLICY;
const ARMS=['left_arm','right_arm'],EYES=['left_eye','right_eye','eyes'];
const SUBJECTS=[...ARMS,'head',...EYES];
const PLANAR=['left','right','up','down','left_up','right_up','left_down','right_down','center'];
const ARM_DIRECTIONS=[...PLANAR.filter(d=>d!=='center'),'forward','backward','outward','inward'];
const EVENTS=['arrival','motion_end','group_end'];
const LIMITATIONS={
 wrist_orientation:'当前动作曲线没有手腕独立转向通道，无法核实手掌朝向。',
 physical_gaze_target:'当前眼部曲线能核实逻辑视线方向，缺少实物位置和眼屏标定，无法核实是否看准实物。',
 unknown_reference_frame:'缺少明确的参考位置或坐标系，无法核实这个到位目标。',
 missing_calibration:'当前软件模型缺少这个部位或目标的标定，无法实测到位。'
};
const ANGLE_TOL=3,ANGLE_MIN=1,EYE_TOL=.02;
const number={type:'number',minimum:-180,maximum:180};
const angleAxes={heading:'heading_deg',elevation:'elevation_deg',roll:'roll_deg'};
const relativeReferences=['motion_start','previous_arrival','parent_arrival'];
const variant=(kind,fields,required)=>({type:'object',additionalProperties:false,properties:{
 kind:{const:kind},event:{enum:EVENTS},...fields
},required:['kind',...required]});
const variants=[
 variant('direction',{direction:{enum:[...ARM_DIRECTIONS,'center']}},['direction']),
 variant('angles',{heading_deg:number,elevation_deg:{...number,minimum:-90,maximum:90}},[]),
 variant('region',{region:{enum:['waist_side','head_side']}},['region'])
];
const schema={oneOf:[...variants,
 variant('unverifiable',{reason:{enum:Object.keys(LIMITATIONS)}},['reason'])
]};
const logicalSchema={oneOf:[...variants,variant('logical_gaze',{},[]),
 variant('unverifiable',{reason:{enum:Object.keys(LIMITATIONS).filter(r=>r!=='physical_gaze_target')}},['reason'])
]};
const angleSchema={oneOf:[
 ...logicalSchema.oneOf.filter(item=>item.properties.kind.const!=='angles'),
 variant('angles',{heading_deg:number,elevation_deg:{...number,minimum:-90,maximum:90},roll_deg:number},[]),
 variant('angle_change',{axis:{enum:Object.keys(angleAxes)},delta_deg:number,
  range_deg:{type:'array',items:number,minItems:2,maxItems:2},reference:{enum:relativeReferences}},['axis']),
 variant('gaze_change',{direction:{enum:PLANAR.filter(d=>d!=='center')},
  reference:{enum:relativeReferences.filter(r=>r!=='parent_arrival')}},['direction'])
]};
const peakSchema={oneOf:[...angleSchema.oneOf,variant('swing_peak',{
 extremum:{enum:['upper','lower']},relation:{enum:['further','preserve']},
 region:{enum:['head_side','waist_side']},max_distance_m:{type:'number',minimum:0},
 elevation_deg:{type:'number',minimum:-90,maximum:90}
},['extremum'])]};
const directionalAnglesSchema={oneOf:[...peakSchema.oneOf,variant('angle_direction',{
 axes:{type:'object',additionalProperties:false,minProperties:1,properties:Object.fromEntries(
  Object.keys(angleAxes).map(axis=>[axis,{enum:['positive','negative','neutral']}]))},
 reference:{enum:relativeReferences}
},['axes'])]};
const schemaFor=policy=>policy===POLICY?directionalAnglesSchema:usesPeaks(policy)?peakSchema:
 usesAngles(policy)?angleSchema:usesLogicalGaze(policy)?logicalSchema:schema;
const LOGICAL_GAZE_GUIDE='眼睛看手、雪花或其他场景对象时，直接设计符合场景的逻辑视线方向和触发时机。未指定方向由你选择，无需询问实物坐标或眼屏参数，也无需警告。用户指定方向用 kind:"direction" 实测；只指定注视对象时用 kind:"logical_gaze" 核对同一视线事件的实际逻辑曲线。';
const guidance=[
 '明确到位目标使用 {predicate:"arrival_target",origin:"user_explicit",parts:["head"],tasks:["look"],endpoint:{kind:"direction",direction:"right_up"}}。程序在实际到位事件取曲线，检查机器人自身方位。经过目标、相对移动或最后回位都不能证明该次到位。相对向某方向移动仍用 direction。',
 '双臂量肩到手向量，支持上/下、前/后、左/右、内/外、斜向，腰旁和头侧用 endpoint:{kind:"region",region:"waist_side/head_side"}。明确角度用 kind:"angles" 及 elevation_deg（水平为0）；头部也支持 heading_deg（机器人左为正，正前为0）。原有 arm_elevation 仍用于先水平再稍抬，第二段以实际水平段为基准。',
 '头部的上/下、左/右、正前和斜向取头部朝向；眼部这些方向取左右眼逻辑视线。在眼部计划写一次 gaze 方向，需求另指定真正要测的到位方向和对应视线事件，同侧只有一个事件可省略 tasks。明确要求整组结束时仍处于指定方向，使用 endpoint.event:"group_end" 并省略 tasks。到位绑定唯一时不写时间。'
];
const GUIDE=[...guidance,
 '有多段同部位动作时，tasks 填真实任务名。反馈列出到位时刻、期望、实际和偏差，调整该段并保护其他部位。软件没有独立手腕姿态、实物注视点或真机眼屏标定。明确要求无法实测时，用自然语言说明限制；不得省略不能核实的目标或说已通过。若草稿包含此类要求，以 endpoint.kind:"unverifiable" 和相应 reason 标识。'
].join('\n');
const ANGLE_GUIDE=[
 '到某角度用 endpoint:{kind:"angles",elevation_deg:0}。水平是到位俯仰0°，不是向上移动，也不等于动作做到一半。左右臂可实测肩到手的方位 heading_deg 和仰角 elevation_deg；头部以面朝方向测转头和俯仰，歪头用 roll_deg。方位及歪头正值为机器人左，仰角正值为向上。',
 '再转、抬高或压低多少，用 endpoint:{kind:"angle_change",axis:"heading/elevation/roll",delta_deg:有符号度数}。只说稍微可用 range_deg:[下界,上界] 做合理设计，不宣称用户指定了度数。以本段真实起点为默认基准；若以之前的到位姿态为基准，把该任务放在 other_tasks；若说比当前版本对应姿态再高或低多少，用 reference:"parent_arrival"，并保留父版对应任务身份。各次到位要求绑定实际任务。',
 '眼睛以逻辑坐标判断。看向某方向用到位 direction，在上一眼神基础上再向右上等方向移动用 kind:"gaze_change" 及 direction，并用 other_tasks 指向上一眼神。'
];
const PEAK_GUIDE='摆动到最高或最低点的要求用 arrival_target，endpoint:{kind:"swing_peak",extremum:"upper"或"lower"}，tasks 指定实际主体摆动。头侧/腰侧只在各回合所选极点检查，在 endpoint 加 region；“接近”可按合适的软件几何容差写 max_distance_m，到达区内可省略距离。改大单侧极点另用 relation:"further"，保住另一侧极点用 relation:"preserve"，两者与绝对位置分别声明。已有的多姿态摆动可一次调用 swing_peak_pose，取返回的 edits。保留回合、交错时机和回位目标；当相连回位因新起点改变时，仍需保持原回位时间与终点。无需把每个回合重复手写。';
const guideFor=policy=>usesLogicalGaze(policy)?[...guidance,LOGICAL_GAZE_GUIDE,
 ...(usesAngles(policy)?[ANGLE_GUIDE.map(line=>policy===POLICY?
  line.replace('只说稍微可用 range_deg:[下界,上界] 做合理设计，不宣称用户指定了度数。','只有用户给出角度范围才用 range_deg。定性的稍微幅度由姿态设计表达。'):
  line).join('\n')]:[]),...(usesPeaks(policy)?[PEAK_GUIDE]:[]),
 ...(policy===POLICY?['未指定角度时，用户要求只记录方位。歪头用 angle_direction、axes:{roll:"negative"} 表示到位向右歪，positive 表示左，neutral 表示回正。头或手臂的 heading 左正右负，elevation 上正下负。明确相对上一姿态移动时加真实 reference。自行选择的角度或角度范围只放在草稿的 pose，不写成 user_explicit 验收值。明确的角度必须引用含该数值的原话。']:[]),
 '有多段同部位动作时，tasks 填实际任务名。按实测偏差调整该段并保护其他部位。缺独立手腕通道等身体能力照常说明。'
].join('\n'):GUIDE;

const isGaze=r=>r?.predicate==='arrival_target'&&r.parts?.some(p=>EYES.includes(p));
const isRelativeTarget=e=>e.kind==='angle_change'||e.kind==='gaze_change'||e.kind==='angle_direction'&&!!e.reference;
const isParentAngleChange=r=>r?.predicate==='arrival_target'&&(['angle_change','angle_direction'].includes(r.endpoint?.kind)&&r.endpoint.reference==='parent_arrival'||
 r.endpoint?.kind==='swing_peak'&&!!r.endpoint.relation);
const phase=r=>r.endpoint?.event||'arrival';
function normalizeGaze(candidate,log){
 for(const r of candidate.intent_contract?.requirements||[]){
  const before=r?.endpoint;
  if(r?.predicate!=='arrival_target'||!Array.isArray(r.parts)||!r.parts.length||
     !r.parts.every(part=>EYES.includes(part))||before?.kind!=='unverifiable'||
     before.reason!=='physical_gaze_target'||Object.keys(before).some(k=>!['kind','reason','event'].includes(k)))continue;
  r.endpoint={kind:'logical_gaze',...(before.event===undefined?{}:{event:before.event})};
  const priorLabel=r.label;
  delete r.label;
  log.push({rule:'r15-logical-gaze-target-1',requirement_id:r.id,before,after:r.endpoint,
   ...(priorLabel===undefined?{}:{replaced_model_label:priorLabel})});
 }
}
const referenceOf=r=>r.endpoint.reference||(r.other_tasks?.length?'previous_arrival':'motion_start');
function diagnostics(r,{arrivalPolicy}={}){
 if(r.predicate!=='arrival_target')return r.endpoint?[{kind:'endpoint_requires_arrival_target'}]:[];
 const e=r.endpoint,parts=r.parts||[];
 const issues=[];
 if(!e)return [{kind:'missing_arrival_target',field:'endpoint'}];
 const relative=isRelativeTarget(e);
 if(r.scope||(!relative&&r.other_tasks?.length)||['axis','value','unit','state','region','direction'].some(f=>r[f]!==undefined))
  issues.push({kind:'ambiguous_arrival_fields',allowed_fix:'Put the target only in endpoint. For motion direction or a sustained hold, give a separate requirement.'});
 if(phase(r)==='group_end'&&r.tasks?.length)issues.push({kind:'group_endpoint_has_task_references'});
 if(new Set(parts.flatMap(part=>part==='eyes'?['left_eye','right_eye']:[part])).size!==parts.reduce((n,part)=>n+(part==='eyes'?2:1),0))
  issues.push({kind:'duplicate_arrival_subjects'});
 if(e.kind==='direction')for(const part of parts){
  const directions=ARMS.includes(part)?ARM_DIRECTIONS:PLANAR;
  if(!directions.includes(e.direction))issues.push({kind:'unsupported_arrival_direction',part,actual:e.direction,allowed_directions:directions});
 }
 if(e.kind==='region'&&parts.some(p=>!ARMS.includes(p)))issues.push({kind:'region_arrival_requires_arm'});
 if(e.kind==='logical_gaze'&&(!parts.length||parts.some(p=>!EYES.includes(p))))issues.push({kind:'logical_gaze_requires_eyes'});
 if(e.kind==='angles'&&(!Object.values(angleAxes).some(k=>Number.isFinite(e[k]))||
    parts.some(p=>p!=='head'&&(!ARMS.includes(p)||e.roll_deg!==undefined||
     !usesAngles(arrivalPolicy)&&e.heading_deg!==undefined))))
  issues.push({kind:'unsupported_arrival_angles',allowed_fix:usesAngles(arrivalPolicy)?
   'Use heading/elevation for arms and heading/elevation/roll for head. Eyes use a logical direction.':
   'Use heading and/or elevation for head; only elevation for arms; logical direction for eyes.'});
 if(e.kind==='angle_direction'&&(!Object.keys(e.axes||{}).length||
    parts.some(part=>part!=='head'&&(!ARMS.includes(part)||Object.hasOwn(e.axes||{},'roll')))||
    relative&&Object.values(e.axes||{}).includes('neutral')))
  issues.push({kind:'unsupported_angular_direction',allowed_fix:'Use applicable body axes and only signed directions for a relative movement.'});
 if(relative){
  const reference=referenceOf(r);
  if(reference==='previous_arrival'?!r.other_tasks?.length:r.other_tasks?.length)
   issues.push({kind:'invalid_relative_angle_reference',reference});
  if(phase(r)==='group_end'&&reference==='parent_arrival')
   issues.push({kind:'parent_arrival_requires_paired_task'});
  if(e.kind==='angle_change'){
   if(parts.some(p=>p!=='head'&&(!ARMS.includes(p)||e.axis==='roll')))
    issues.push({kind:'unsupported_angle_change_subject',part:parts,axis:e.axis});
   const exact=Number.isFinite(e.delta_deg),range=e.range_deg;
   if(exact===(range!==undefined)||exact&&e.delta_deg===0||range&&
      (!Array.isArray(range)||range.length!==2||!range.every(Number.isFinite)||range[0]>range[1]||range[0]<=0&&range[1]>=0))
    issues.push({kind:'invalid_angle_change',allowed_fix:'Specify one signed delta_deg or a nonzero one-direction range_deg.'});
  }else if(e.kind==='gaze_change'&&(!parts.length||parts.some(p=>!EYES.includes(p))))issues.push({kind:'gaze_change_requires_eyes'});
 }
 if(e.kind==='swing_peak'&&(!parts.length||parts.some(p=>!ARMS.includes(p))||!r.tasks?.length||e.event!==undefined||
    (e.max_distance_m!==undefined&&!e.region)||e.relation&&(e.region||e.elevation_deg!==undefined)||
    !e.relation&&!e.region&&e.elevation_deg===undefined))
  issues.push({kind:'invalid_swing_peak',allowed_fix:'Select actual arm swing tasks and upper/lower. Express parent comparison and absolute target separately.'});
 return issues;
}

const deg=x=>x*180/Math.PI;
const elevation=([x,y,z])=>deg(Math.atan2(y,Math.hypot(x,z)));
const heading=([x,,z])=>deg(Math.atan2(x,z));
const angularDelta=(actual,expected)=>((actual-expected+540)%360)-180;
const matches=(e,part)=>e.part===part||e.part==='eyes'&&EYES.includes(part);
function resolveEvents(r,p,facts,part){
 const events=facts.action_timeline?.events||[];
 const event=phase(r);
 if(event==='group_end')return events.filter(e=>e.kind===event);
 return events.filter(e=>e.kind===event&&matches(e,part)&&e.task_id&&
  (!EYES.includes(part)||p.eyes.some(eye=>eye.id===e.task_id&&eye.kind!=='blink')));
}
function referenceNames(e,p){
 const task=p.tasks.find(t=>t.id===e.task_id);
 return [e.task_id,e.name,task?.group_name].filter(Boolean);
}

function measureBody(part,q,target,rig,modern){
 const state=K.state(rig,q);
 if(target.kind==='region'){
  const side=part==='left_arm'?'left':'right';
  const point=state.tasks[side+'_hand'];
  const metrics=K.measure(point,state.regions[side+'_'+target.region]);
  return {pass:metrics.inside,space:'robot_hand_region',hand_m:point,...metrics};
 }
 const head=part==='head';
 const headMatrix=head?state.mats[rig.regions.left_head_side.owner_joint]:null;
 const vector=head?K.transform(headMatrix,[0,0,1],0):armVector(part,q,rig,state);
 if(Math.hypot(...vector)<1e-8)return {pass:false,insufficient:true,reason:'到位方向向量长度不足，无法确认方向。'};
 const measured={space:head?'robot_head_forward':'robot_shoulder_to_hand',vector,
  heading_deg:heading(vector),elevation_deg:elevation(vector)};
 if(target.kind==='angles'){
  const keys=Object.values(angleAxes).filter(key=>Number.isFinite(target[key]));
  const horizontal=Math.hypot(vector[0],vector[2]);
  if(modern&&horizontal<1e-8&&keys.some(key=>key!=='elevation_deg'))
   return {...measured,pass:false,insufficient:true,reason:'朝向接近竖直，无法稳定测量水平转角或歪头角。'};
  if(keys.includes('roll_deg')){
   const [x,y,z]=vector,length=Math.hypot(...vector);
   const left=[z/horizontal,0,-x/horizontal],levelUp=[-x*y/(horizontal*length),horizontal/length,-z*y/(horizontal*length)];
   const up=K.transform(headMatrix,[0,1,0],0);
   measured.roll_deg=deg(Math.atan2(K.dot(up,left),K.dot(up,levelUp)));
  }
  const differences=Object.fromEntries(keys
   .map(key=>[key,angularDelta(measured[key],target[key])]));
  return {...measured,pass:Object.values(differences).every(d=>Math.abs(d)<=ANGLE_TOL),deviation_deg:differences,tolerance_deg:ANGLE_TOL};
 }
 if(target.direction==='center'){
  return {...measured,pass:Math.abs(measured.heading_deg)<=ANGLE_TOL&&Math.abs(measured.elevation_deg)<=ANGLE_TOL,
   deviation_deg:{heading_deg:measured.heading_deg,elevation_deg:measured.elevation_deg},tolerance_deg:ANGLE_TOL};
 }
 const physical={up:[1,1],down:[1,-1],left:[0,1],right:[0,-1],forward:[2,1],backward:[2,-1],
  outward:[0,part==='left_arm'?1:-1],inward:[0,part==='left_arm'?-1:1]};
 const length=Math.hypot(...vector);
 const tests=target.direction.split('_').map(d=>{
  const [axis,sign]=physical[d];
  const signed_deg=deg(Math.asin(Math.max(-1,Math.min(1,sign*vector[axis]/length))));
  return {direction:d,axis:['x','y','z'][axis],signed_deg,minimum_deg:ANGLE_MIN};
 });
 return {...measured,pass:tests.every(t=>t.signed_deg>=t.minimum_deg),components:tests};
}
function solveStandbyRoll(targetDegrees){
 const core=require('./runtime-v04/core.cjs');
 const config=require('./runtime-v04/generated.cjs');
 const channel='ParamAngleZ',rig=definition();
 const [minimum,maximum]=core.G.resolve(core.config,{bodyOnly:true}).ranges[config.IDS.indexOf(channel)];
 const measureAt=pose=>measureBody('head',{
  ...config.standby,[channel]:minimum+(maximum-minimum)*(pose+1)/2
 },{kind:'angles',roll_deg:targetDegrees},rig,true).roll_deg;
 const first=measureAt(-1),last=measureAt(1);
 const range=[Math.min(first,last),Math.max(first,last)];
 if(!range.every(Number.isFinite)||targetDegrees<range[0]-1e-8||targetDegrees>range[1]+1e-8)
  return {pose:null,range};
 const increasing=last>first;
 let low=-1,high=1;
 for(let i=0;i<28;i++){
  const mid=(low+high)/2;
  if((measureAt(mid)<targetDegrees)===increasing)low=mid;
  else high=mid;
 }
 return {pose:(low+high)/2,range};
}

function measureEye(part,target,event,sample,plan){
 const side=part.split('_')[0],at=event.time_s;
 const gaze=plan.eyes.find(eye=>eye.id===event.task_id&&eye.direction===target.direction);
 const expected=require('./r15-motion-amplitude.cjs').gazeTarget(target.direction,gaze);
 const x=sample('logic.'+side+'.x',at),y=sample('logic.'+side+'.y',at);
 if(!Number.isFinite(x)||!Number.isFinite(y))return {pass:false,insufficient:true,reason:'缺少这一侧的实际视线曲线。'};
 const difference={x:x-expected.x,y:y-expected.y};
 return {pass:Math.abs(difference.x)<=EYE_TOL&&Math.abs(difference.y)<=EYE_TOL,space:'logical_eye',
  xy:{x,y},expected_xy:expected,deviation_xy:difference,tolerance:EYE_TOL};
}

function logicalGaze(part,event,r,p,facts,eyeAt){
 let gaze=p.eyes.find(eye=>eye.id===event.task_id&&eye.kind!=='blink');
 if(phase(r)==='group_end'){
  const arrivals=(facts.action_timeline?.events||[]).filter(e=>e.kind==='arrival'&&matches(e,part)&&e.time_s<=event.time_s);
  const latest=Math.max(...arrivals.map(e=>e.time_s));
  const last=arrivals.filter(e=>e.time_s===latest);
  if(last.length===1)gaze=p.eyes.find(eye=>eye.id===last[0].task_id&&eye.kind!=='blink');
 }
 if(!gaze?.direction||!PLANAR.includes(gaze.direction))return {pass:false,insufficient:true,reason:'缺少这一侧实际编译的视线动作。'};
 return {...measureEye(part,{direction:gaze.direction},{...event,task_id:gaze.id},eyeAt,p),logical_direction:gaze.direction,gaze_task_id:gaze.id};
}

function elevationSuggestion(p,part,event,rig,q,desired){
 const task=p.tasks.find(t=>t.id===event.task_id&&t.part===part);
 if(!ARMS.includes(part)||task?.tool!=='move'||task.round_trip||
    (p.amplitude??1)!==1||(task.amplitude??1)!==1||Math.abs(desired)>90)return {};
 const upper=solveUpper(part,q,desired,rig);
 return upper===null?{}:{suggested_pose:{...task.pose,upper}};
}

function measureChange(r,p,part,event,facts,samples,rig,usedBaseRefs){
 const target=r.endpoint,events=facts.action_timeline?.events||[];
 const start=event.task_id&&events.find(e=>e.kind==='motion_start'&&e.task_id===event.task_id&&matches(e,part));
 const reference=referenceOf(r);
 let base;
 if(reference==='parent_arrival'){
  const prior=samples.parent?.r12Body?.tasks.find(t=>t.id===event.task_id&&t.part===part);
  if(prior)base={id:prior.id+'/arrival',time_s:prior.arrival_s,parent_run_id:samples.parent.record.run_id};
 }else if(reference==='previous_arrival'){
  const earlier=events.filter(e=>e.kind==='arrival'&&e.task_id&&matches(e,part)&&
   e.task_id!==event.task_id&&e.time_s<=(start?.time_s??event.time_s)+1e-8&&
   r.other_tasks.some(ref=>referenceNames(e,p).includes(ref)));
  if(earlier.length===1){
   [base]=earlier;
   for(const ref of r.other_tasks)if(referenceNames(base,p).includes(ref))usedBaseRefs.add(ref);
  }
 }else base=start;
 if(!base)return {pass:false,insufficient:true,reference,reason:'找不到唯一且有效的角度变化起点。'};
 const proof={reference,reference_event_id:base.id,reference_s:base.time_s,
  ...(base.parent_run_id?{parent_run_id:base.parent_run_id}:{})};
 if(target.kind==='gaze_change'){
  const side=part.split('_')[0];
  const read=t=>Object.fromEntries(['x','y'].map(axis=>[axis,samples.eyeAt('logic.'+side+'.'+axis,t)]));
  const from=read(base.time_s),to=read(event.time_s);
  if(![...Object.values(from),...Object.values(to)].every(Number.isFinite))
   return {...proof,pass:false,insufficient:true,reason:'缺少这一侧的实际视线曲线。'};
  const delta_xy={x:to.x-from.x,y:to.y-from.y};
  const axes={left:['x',-1],right:['x',1],up:['y',1],down:['y',-1]};
  const pass=target.direction.split('_').every(direction=>{
   const [axis,sign]=axes[direction];
   return delta_xy[axis]*sign>1e-6;
  });
  return {...proof,space:'logical_eye',from_xy:from,to_xy:to,delta_xy,pass};
 }
 if(target.kind==='angle_direction'){
  const before=(base.parent_run_id?samples.parentBodyAt:samples.bodyAt)(base.time_s);
  return {...proof,...measureAngularDirection(part,samples.bodyAt(event.time_s),target,rig,before)};
 }
 const axis=angleAxes[target.axis],probe={kind:'angles',[axis]:0};
 const startAngles=measureBody(part,(base.parent_run_id?samples.parentBodyAt:samples.bodyAt)(base.time_s),probe,rig,true);
 const arrivalState=samples.bodyAt(event.time_s);
 const endAngles=measureBody(part,arrivalState,probe,rig,true);
 if(startAngles.insufficient||endAngles.insufficient)
  return {...proof,pass:false,insufficient:true,reason:startAngles.reason||endAngles.reason};
 const from=startAngles[axis],to=endAngles[axis],delta=angularDelta(to,from);
 const [min,max]=target.range_deg||[-1,1].map(sign=>target.delta_deg+sign*Math.min(ANGLE_TOL,Math.abs(target.delta_deg)*.25));
 const pass=delta>=min&&delta<=max;
 const referenceTargets=reference==='previous_arrival'&&target.axis==='elevation'?
  [...new Set(p.semantic_contract.requirements.filter(req=>req.predicate==='arrival_target'&&req.parts.includes(part)&&
   req.endpoint?.kind==='angles'&&phase(req)==='arrival'&&req.tasks?.some(ref=>referenceNames(base,p).includes(ref))&&
   Number.isFinite(req.endpoint.elevation_deg)).map(req=>req.endpoint.elevation_deg))]:[];
 const suggestedBase=referenceTargets.length===1?referenceTargets[0]:from;
 return {...proof,space:endAngles.space,axis:target.axis,from_deg:from,to_deg:to,delta_deg:delta,
  allowed_delta_deg:[min,max],pass,
  ...(!pass&&target.axis==='elevation'?elevationSuggestion(p,part,event,rig,arrivalState,suggestedBase+(min+max)/2):{})};
}

function measureAngularDirection(part,q,target,rig,before=null){
 const keys=Object.keys(target.axes);
 const probe={kind:'angles',...Object.fromEntries(keys.map(axis=>[angleAxes[axis],0]))};
 const to=measureBody(part,q,probe,rig,true);
 const from=before?measureBody(part,before,probe,rig,true):null;
 if(to.insufficient||from?.insufficient)return {...to,pass:false,insufficient:true,reason:to.reason||from.reason};
 const directions=keys.map(axis=>{
  const field=angleAxes[axis],expected=target.axes[axis];
  const degrees=from?angularDelta(to[field],from[field]):to[field];
  const pass=expected==='neutral'?Math.abs(degrees)<=ANGLE_TOL:
   (expected==='positive'?degrees:-degrees)>=ANGLE_MIN;
  return {axis,expected,actual_deg:degrees,from_deg:from?.[field]??null,to_deg:to[field],pass};
 });
 const {deviation_deg,tolerance_deg,pass,...pose}=to;
 const only=directions.length===1?directions[0]:null;
 return {...pose,directions,...(only&&from?{from_deg:only.from_deg,to_deg:only.to_deg,delta_deg:only.actual_deg}:{}),
  pass:directions.every(d=>d.pass)};
}

function measureArrival(part,event,p,target,rig,bodyAt){
 const state=bodyAt(event.time_s);
 if(target.kind==='angle_direction')return measureAngularDirection(part,state,target,rig);
 const measured=measureBody(part,state,target,rig,usesAngles(p.arrival_policy));
 if(part==='head'&&target.kind==='angles'&&Number.isFinite(target.roll_deg)){
  const task=p.tasks.find(t=>t.id===event.task_id);
  const sourced=require('./r15-source-motion.cjs').boundRoll(p,task);
  if(sourced?.roll_deg===target.roll_deg&&Number.isFinite(measured.roll_deg)){
   const tolerance=.10;
   return {...measured,source_roll_tolerance_deg:tolerance,
    pass:measured.pass&&Math.abs(angularDelta(measured.roll_deg,target.roll_deg))<=tolerance};
  }
 }
 if(usesAngles(p.arrival_policy)&&target.kind==='angles'&&!measured.pass&&Number.isFinite(target.elevation_deg)&&
    target.heading_deg===undefined)return {...measured,...elevationSuggestion(p,part,event,rig,state,target.elevation_deg)};
 return measured;
}

function measure(r,p,facts,samples){
 const {bodyAt,eyeAt}=samples;
 const target=r.endpoint;
 if(target.kind==='unverifiable')return {status:'insufficient',message:LIMITATIONS[target.reason],
  actual:{target,parts:r.parts,capability_gap:true,allowed_fix:'Explain this software limitation to the user, or ask for a genuinely missing reference. Do not mark the target satisfied.'}};
 const parts=r.parts.flatMap(part=>part==='eyes'?['left_eye','right_eye']:[part]);
 const expectedRefs=r.tasks||[];
 const usedRefs=new Set(),usedBaseRefs=new Set();
 const relative=isRelativeTarget(target);
 const rig=definition();
 const observed=parts.map(part=>{
  const available=resolveEvents(r,p,facts,part);
  const candidates=available.filter(e=>{
   const matched=expectedRefs.filter(ref=>referenceNames(e,p).includes(ref));
   matched.forEach(ref=>usedRefs.add(ref));
   return !expectedRefs.length||matched.length>0;
  });
  // An implicit event must be unambiguous for each subject; never choose the
  // first or last motion merely because it happens to match the target.
  if(candidates.length!==1)return {part,pass:false,insufficient:true,reason:candidates.length?
   '同一部位有多个到位动作。':'找不到这一部位对应的实际到位事件。',
   candidates:available.map(e=>({task_id:e.task_id,name:e.name,time_s:e.time_s}))};
  const [event]=candidates;
  const measurements=relative?measureChange(r,p,part,event,facts,samples,rig,usedBaseRefs):
   target.kind==='logical_gaze'?logicalGaze(part,event,r,p,facts,eyeAt):
   EYES.includes(part)?measureEye(part,target,event,eyeAt,p):measureArrival(part,event,p,target,rig,bodyAt);
  return {part,event_id:event.id,time_s:event.time_s,task_id:event.task_id,task_name:event.name,...measurements};
 });
 const unused=expectedRefs.filter(ref=>!usedRefs.has(ref));
 const unusedBase=relative?(r.other_tasks||[]).filter(ref=>!usedBaseRefs.has(ref)):[];
 const lacksEvidence=unused.length>0||unusedBase.length>0||observed.some(row=>row.insufficient);
 const pass=!lacksEvidence&&observed.length>0&&observed.every(row=>row.pass);
 return {status:pass?'satisfied':lacksEvidence?'insufficient':'violated',
  message:pass?'':lacksEvidence?'缺少唯一或可测的到位证据。':'实际到位方位与目标不符。',
  actual:{target,observed,unmatched_tasks:unused,policy:p.arrival_policy||LEGACY_POLICY,
   ...(relative?{unmatched_reference_tasks:unusedBase}:{}),
   allowed_fix:'Use the reported event, actual position or angle and deviation to adjust the affected task or solve a new pose. Keep the required target, timing, parent and other parts.'}};
}

function preserveRepairTargets(current,failed,fail){
 const fingerprint=r=>require('./plan-version.cjs').hash({
  parts:[...new Set(r.parts.flatMap(p=>p==='eyes'?['left_eye','right_eye']:[p]))].sort(),
  endpoint:{...r.endpoint,event:phase(r)},
  ...(isRelativeTarget(r.endpoint)?{reference_tasks:r.other_tasks||[]}:{}),
 });
 const represented=new Set(current.filter(r=>r.predicate==='arrival_target'&&r.origin==='user_explicit').map(fingerprint));
 const missing=[...failed.values()].filter(r=>!represented.has(fingerprint(r)));
 if(missing.length)fail('EVIDENCE','修复草稿缺少已实测的到位目标',{checks:missing.map(r=>({
  requirement_id:r.id,quote:r.quote,predicate:r.predicate,status:'insufficient',
  message:'修复应保留要达到的方位及部位，按上次实测修改姿态或对应动作。',
  actual:{target:r.endpoint,parts:r.parts}
 }))});
}

module.exports={POLICY,SUBJECTS,ANGLE_MIN,supports,usesPeaks,usesAngles,usesLogicalGaze,schemaFor,guideFor,LOGICAL_GAZE_GUIDE,normalizeGaze,isGaze,isParentAngleChange,phase,diagnostics,measure,preserveRepairTargets,solveStandbyRoll};
