/* Offline baseline generator. No network, evaluation of input code, or hardware IO. */
(function (root) {
'use strict';
const M=typeof module!=='undefined'&&module.exports?require('./math.js'):root.MotionMath;
const O=typeof module!=='undefined'&&module.exports?require('./motion-output.js'):root.MotionOutput;
const K=typeof module!=='undefined'&&module.exports?require('./keypose.js'):root.MotionKeyPose;
const B=typeof module!=='undefined'&&module.exports?require('./motion-body.js'):root.MotionBody;
const IDS=['Param23','Param26','Param46','Param50','ParamAngleX','ParamAngleY','ParamAngleZ','ParamAngleZ2'];
const SERVO_IDS=['Param23','Param26','Param46','Param50','neck1','neck2','neck3','ParamAngleX'];
const LABELS=['右上臂','右下臂','左上臂','左下臂','左右转头','俯仰输入','歪头输入','升降输入'];
const SLABELS=['右上臂舵机','右下臂舵机','左上臂舵机','左下臂舵机','颈部1号舵机','颈部2号舵机','颈部3号舵机','颈部4号舵机'];
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
function fail(ok,msg){if(!ok)throw Error(msg);}
function positive(x,msg){fail(Number.isFinite(x)&&x>0,msg);return x;}
function clone(x){return JSON.parse(JSON.stringify(x));}
function resolve(config,options={}){
  M.validateConfig(config);const n=config.neck_platform;
  const configured=[n.param_yaw||IDS[4],n.param_pitch||IDS[5],n.param_roll||IDS[6],n.param_lift||IDS[7]];
  fail(configured.every((x,i)=>x===IDS[4+i]),'此基线只支持指定的8个参数名，请先确认头部映射名称。');
  const maps=IDS.slice(0,4).map(id=>{const hits=config.mappings.filter(m=>m.param===id);fail(hits.length===1,id+' 必须有且只有一条手臂映射');fail(hits[0].bus_group==='arm'&&Number.isInteger(hits[0].servo_id),id+' 缺少有效的手臂总线/舵机编号');return hits[0];});
  fail(Array.isArray(n.servo_ids)&&n.servo_ids.length===3&&n.servo_ids.every(Number.isInteger)&&new Set([...n.servo_ids,n.yaw_servo_id]).size===4&&Number.isInteger(n.yaw_servo_id),'颈部必须配置互不重复的3个联动舵机和1个偏航舵机编号');
  const arm=maps.map(m=>{let gain=(m.range_out[1]-m.range_out[0])/(m.range_in[1]-m.range_in[0]);if(m.invert)gain=-gain;const offset=(m.invert?m.range_out[1]:m.range_out[0])-gain*m.range_in[0];fail(Number.isFinite(m.neutral),'手臂配置缺少 neutral');const neutral=(m.neutral-offset)/gain;fail(neutral>=m.range_in[0]&&neutral<=m.range_in[1],'手臂参考位超出输入范围');return{gain,offset,neutral};});
  positive(n.lift_max_deg-n.lift_min_deg,'升降角度范围必须大于0');
  positive(n.pitch_limit_pos_deg,'正俯仰增益必须大于0');positive(n.pitch_limit_neg_deg,'负俯仰增益必须大于0');
  positive(n.roll_limit_deg,'歪头增益必须大于0');positive(n.yaw_limit_deg,'转头增益必须大于0');
  fail(Number.isFinite(n.servo_neutral_deg),'缺少颈部参考位 servo_neutral_deg');
  const liftSlope=(n.lift_max_deg-n.lift_min_deg)/(n.input_max_lift-n.input_min_lift)*(n.lift_invert?-1:1);
  const liftOffset=(n.lift_invert?n.lift_max_deg:n.lift_min_deg)-liftSlope*n.input_min_lift;
  const neutralLift=(n.servo_neutral_deg-liftOffset)/liftSlope;
  fail(neutralLift>=n.input_min_lift-1e-9&&neutralLift<=n.input_max_lift+1e-9,'颈部参考位无法由升降输入到达');
  fail(n.servo_neutral_deg>=n.servo_min_deg&&n.servo_neutral_deg<=n.servo_max_deg,'颈部参考位越限');
  const ranges=[...maps.map(m=>m.range_in),[-n.input_max_yaw,n.input_max_yaw],[-n.input_max_pitch,n.input_max_pitch],[-n.input_max_roll,n.input_max_roll],[n.input_min_lift,n.input_max_lift]];
  const neutral=[...arm.map(a=>a.neutral),0,0,0,neutralLift];
  const yawMin=n.yaw_servo_min_deg??-n.yaw_limit_deg,yawMax=n.yaw_servo_max_deg??n.yaw_limit_deg;
  fail(Number.isFinite(yawMin)&&Number.isFinite(yawMax)&&yawMin<yawMax&&yawMin<=0&&yawMax>=0,'偏航舵机角度范围无效');
  const servoRanges=[...maps.map(m=>m.range_out),...[0,1,2].map(()=>[n.servo_min_deg,n.servo_max_deg]),[yawMin,yawMax]];
  fail(options.outputPolicy===undefined||Object.hasOwn(O.OUTPUT_POLICIES,options.outputPolicy),'不支持的导出容量规则');
  const o={transitionDuration:1.2,repeatBridgeDuration:.6,inputUsage:.94,neckMarginDeg:1,maxDuration:60,speedReference:300,accelerationReference:2209.8,speedUsage:.8,accelerationUsage:.6,outputMaxLines:1500,outputMaxSegments:180,outputSourceExtraSegments:64,outputMaxBytes:262144,perServo:{},...(O.OUTPUT_POLICIES[options.outputPolicy]||{}),...clone(options)};
  if(o.reviewPolicy==='reference-warnings-v1'){o.speedUsage=1;o.accelerationUsage=1;}
  ['transitionDuration','repeatBridgeDuration','maxDuration','speedReference','accelerationReference','speedUsage','accelerationUsage','inputUsage'].forEach(k=>positive(o[k],k+' 必须是正数'));
  fail(o.inputUsage<=1&&o.speedUsage<=1&&o.accelerationUsage<=1,'使用比例必须大于0且不超过1');
  for(const key of ['outputMaxLines','outputMaxSegments','outputSourceExtraSegments','outputMaxBytes'])fail(Number.isSafeInteger(o[key])&&o[key]>0,key+' 必须为正整数');
  fail(Number.isFinite(o.neckMarginDeg)&&o.neckMarginDeg>=0,'颈部角度余量无效');
  const baseLo=Math.max(n.servo_min_deg+o.neckMarginDeg,n.lift_min_deg),baseHi=Math.min(n.servo_max_deg-o.neckMarginDeg,n.lift_max_deg);
  fail(baseLo<baseHi,'颈部余量过大，或升降范围与舵机范围不相容');
  fail(o.perServo&&typeof o.perServo==='object'&&!Array.isArray(o.perServo),'perServo 配置无效');
  for(const key of Object.keys(o.perServo))fail(SERVO_IDS.includes(key),'未知舵机阈值键：'+key);
  const hardware=[...maps.map(m=>({busGroup:m.bus_group,handleId:m.handle_id??null,servoId:m.servo_id})),...n.servo_ids.map(id=>({busGroup:'neck',servoId:id})),{busGroup:'neck',servoId:n.yaw_servo_id}];
  fail(new Set(hardware.map(h=>[h.busGroup,h.handleId??'',h.servoId].join(':'))).size===8,'8个参数映射到了重复的舵机通道');
  const limits=SERVO_IDS.map((id,i)=>{const p=o.perServo[id]||{},speed=p.speedReference??o.speedReference,acc=p.accelerationReference??o.accelerationReference;positive(speed,id+' 速度参考值无效');positive(acc,id+' 加速度参考值无效');return{id,label:SLABELS[i],hardware:hardware[i],range:servoRanges[i],speedReference:speed,accelerationReference:acc,speedDesign:speed*o.speedUsage,accelerationDesign:acc*o.accelerationUsage};});
  return{n,maps,arm,ranges,neutral,liftSlope,liftOffset,options:o,limits,baseLo,baseHi};
}
// This is the JSON playback mapping before its per-leg clipping, not live-head IK.
function servoValues(q,c){
  const n=c.n,pitch=q[5]*(q[5]>=0?n.pitch_limit_pos_deg:n.pitch_limit_neg_deg)/n.input_max_pitch,roll=q[6]*n.roll_limit_deg/n.input_max_roll,base=c.liftOffset+c.liftSlope*q[7];
  return[...c.arm.map((a,i)=>a.offset+a.gain*q[i]),...n.azimuth_deg.map(phi=>base+n.tilt_gain*(pitch*Math.cos(phi*Math.PI/180)+roll*Math.sin(phi*Math.PI/180))),q[4]*n.yaw_limit_deg/n.input_max_yaw];
}
function poly(b){return[b[0],3*(b[1]-b[0]),3*(b[0]-2*b[1]+b[2]),-b[0]+3*b[1]-3*b[2]+b[3]];}
const at=(p,u)=>p.reduceRight((s,x)=>s*u+x,0);
const derivative=p=>p.slice(1).map((x,i)=>x*(i+1));
function extrema(b,h){const p=poly(b),v=derivative(p).map(x=>x/h),a=derivative(v).map(x=>x/h);const pos=[0,1,...M.roots(derivative(p))].map(u=>at(p,u)),speeds=[0,1,...M.roots(derivative(v))].map(u=>Math.abs(at(v,u)));return{min:Math.min(...pos),max:Math.max(...pos),maxSpeed:Math.max(...speeds),maxAcceleration:Math.max(Math.abs(at(a,0)),Math.abs(at(a,1))),first:[b[0],at(v,0),at(a,0)],last:[b[3],at(v,1),at(a,1)]};}
function parseGenerated(motion){
  const parsed=O.parse(motion,IDS);return{...O.aligned(parsed),segmentCounts:parsed.segmentCounts,actualSegments:parsed.totalSegments,actualPoints:parsed.totalPoints};
}
function completeForValidation(motion,c){
 const present=motion.Curves.map(x=>x.Id);fail(present.length>0&&new Set(present).size===present.length&&present.every(id=>IDS.includes(id)),'动作主体参数缺失、重复或不受支持');
 const out={...motion,Meta:{...motion.Meta},Curves:IDS.map((id,k)=>motion.Curves.find(x=>x.Id===id)||{Target:'Parameter',Id:id,Segments:[0,c.neutral[k],0,motion.Meta.Duration,c.neutral[k]]})};
 let segments=0,points=0;for(const c of out.Curves){points++;for(let j=2;j<c.Segments.length;){const bez=c.Segments[j]===1;segments++;points+=bez?3:1;j+=bez?7:3;}}
 Object.assign(out.Meta,{CurveCount:8,TotalSegmentCount:segments,TotalPointCount:points});return out;
}
function check(motion,config,options={},viewerCheck=true){
  const c=resolve(config,options),bodyOnly=Boolean(c.options.bodyOnly),external=bodyOnly?O.parse(motion,motion.Curves.map(c=>c.Id)):null,checkedMotion=bodyOnly?completeForValidation(motion,c):motion,{polygons,segments,T,times}=parseGenerated(checkedMotion),{segmentCounts,actualSegments,actualPoints}=external?{segmentCounts:Object.fromEntries(motion.Curves.map((c,k)=>[c.Id,external.polygons[k].length])),actualSegments:external.totalSegments,actualPoints:external.totalPoints}:parseGenerated(motion),errors=[];
  const init=(id,label,range)=>({id,label,range,min:Infinity,max:-Infinity,maxSpeed:0,maxAcceleration:0,maxPositionJump:0,maxVelocityJump:0,maxAccelerationJump:0,start:null,end:null});
  const parameters=IDS.map((id,i)=>init(id,LABELS[i],c.ranges[i])),servos=c.limits.map(l=>({...init(l.id,l.label,l.range),speedLimit:l.speedDesign,accelerationLimit:l.accelerationDesign}));
  function update(row,b,h){const e=extrema(b,h);row.min=Math.min(row.min,e.min);row.max=Math.max(row.max,e.max);row.maxSpeed=Math.max(row.maxSpeed,e.maxSpeed);row.maxAcceleration=Math.max(row.maxAcceleration,e.maxAcceleration);if(row.end){row.maxPositionJump=Math.max(row.maxPositionJump,Math.abs(e.first[0]-row.end[0]));row.maxVelocityJump=Math.max(row.maxVelocityJump,Math.abs(e.first[1]-row.end[1]));row.maxAccelerationJump=Math.max(row.maxAccelerationJump,Math.abs(e.first[2]-row.end[2]));}if(!row.start)row.start=e.first;row.end=e.last;}
  for(let s=0;s<segments;s++){
    const b=polygons.map(p=>p[s].b),h=polygons[0][s].h;
    // A sign change inside the pitch polynomial makes the asymmetric mapping non-affine.
    const py=extrema(b[5],h);if(py.min< -1e-9&&py.max>1e-9)errors.push('俯仰跨越正负增益分支');
    const sign=py.min< -1e-9?-1:1;
    const sv=Array.from({length:4},(_,i)=>{const q=b.map(a=>a[i]);const v=servoValues(q,c);const pitchGain=(sign<0?c.n.pitch_limit_neg_deg:c.n.pitch_limit_pos_deg)/c.n.input_max_pitch;const base=c.liftOffset+c.liftSlope*q[7],roll=q[6]*c.n.roll_limit_deg/c.n.input_max_roll;for(let j=0;j<3;j++){const phi=c.n.azimuth_deg[j]*Math.PI/180;v[4+j]=base+c.n.tilt_gain*(q[5]*pitchGain*Math.cos(phi)+roll*Math.sin(phi));}return v;});
    b.forEach((x,i)=>update(parameters[i],x,h));servos.forEach((r,i)=>update(r,sv.map(v=>v[i]),h));
  }
  [...parameters,...servos].forEach(r=>{if(r.min<r.range[0]-1e-7||r.max>r.range[1]+1e-7)errors.push(r.label+' 角度或输入越限');if(r.maxPositionJump>1e-7||r.maxVelocityJump>1e-5||r.maxAccelerationJump>1e-3)errors.push(r.label+' 不满足C2连续');if(!bodyOnly&&Math.max(...r.start.slice(1).map(Math.abs),...r.end.slice(1).map(Math.abs))>1e-4)errors.push(r.label+' 起止速度或加速度不为0');});
  const expected=servoValues(c.neutral,c);
  parameters.forEach((r,i)=>{r.provided=motion.Curves.some(curve=>curve.Id===r.id);if(!bodyOnly&&(Math.abs(r.start[0]-c.neutral[i])>1e-7||Math.abs(r.end[0]-c.neutral[i])>1e-7))errors.push(r.label+' 起止参考位不匹配');});
  const advisory=c.options.reviewPolicy==='reference-warnings-v1',referenceWarnings=[];
  servos.forEach((r,i)=>{if(r.maxSpeed>r.speedLimit*(1+1e-7)||r.maxAcceleration>r.accelerationLimit*(1+1e-7)){if(advisory){for(const [metric,value,reference]of[['speed',r.maxSpeed,r.speedLimit],['acceleration',r.maxAcceleration,r.accelerationLimit]])if(value>reference*(1+1e-7))referenceWarnings.push({id:r.id,label:r.label,metric,value,reference,message:r.label+(metric==='speed'?'理想峰值速度超软件参考':'理想峰值加速度超暂定参考')});}else errors.push(r.label+' 超过生成器设计阈值');}if(!bodyOnly&&(Math.abs(r.start[0]-expected[i])>1e-7||Math.abs(r.end[0]-expected[i])>1e-7))errors.push(r.label+' 起止参考位不匹配');});
  if(T>c.options.maxDuration)errors.push('输出超过时长上限');
  let viewer=null;
  if(viewerCheck){
    const models=M.prepareMotion(checkedMotion,config).models;
    viewer=servos.map(r=>{const model=models.find(m=>m.id===r.id);fail(model,'查看器缺少目标舵机：'+r.id);const a=M.analyzeModel(model);if(!Number.isFinite(a.maxSpeed)||!Number.isFinite(a.maxAcceleration)||a.positionJumps.length||a.velocityJumps.length||a.saturationTime>1e-7)errors.push(r.label+' 查看器检测到突变或限位截断');if(Math.abs(a.maxSpeed-r.maxSpeed)>1e-3||Math.abs(a.maxAcceleration-r.maxAcceleration)>1e-2)errors.push(r.label+' 与查看器速度/加速度计算不一致');return{id:r.id,min:a.min,max:a.max,maxSpeed:a.maxSpeed,maxAcceleration:a.maxAcceleration,speedP95:a.speedP95,saturationTime:a.saturationTime,positionJumpCount:a.positionJumps.length,velocityJumpCount:a.velocityJumps.length};});
  }
  return{pass:errors.length===0,errors:[...new Set(errors)],duration:T,segmentCounts,actualSegments,actualPoints,validationIntervals:times,parameters,servos,viewer,...(advisory?{referenceWarnings,reviewPolicy:c.options.reviewPolicy}:{}),checks:{actualMetaCounts:true,analyticExtrema:true,unclippedNeck:true,C2Continuity:!errors.some(e=>e.includes('C2')),zeroEndpointDerivatives:!bodyOnly?!errors.some(e=>e.includes('不为0')):null,sourceBoundaryPolicy:bodyOnly?'保留动作自身首末姿态':'统一参考位',viewerParity:viewerCheck}};
}
function repairDynamicAmplitude(built,c,initial){
  // With fixed time, both velocity and acceleration scale linearly with gain.
  // Arms and yaw are independent; the three coupled neck legs share one gain.
  const gain=row=>{fail(Number.isFinite(row.maxSpeed)&&Number.isFinite(row.maxAcceleration),'动态检查出现非有限值，不能通过缩幅隐藏异常');const s=Math.min(1,row.speedLimit/row.maxSpeed,row.accelerationLimit/row.maxAcceleration);return s<1-1e-7?s*(1-1e-6):1;};
  const head=Math.min(...initial.servos.slice(4,7).map(gain)),scales=[...initial.servos.slice(0,4).map(gain),gain(initial.servos[7]),head,head,head],reference=c.neutral.slice();
  if(built.motion.Curves.some(curve=>curve.Id===IDS[7]))reference[7]=clamp(((c.n.servo_min_deg+c.n.servo_max_deg)/2-c.liftOffset)/c.liftSlope,...c.ranges[7]);
  fail(scales.every(s=>Number.isFinite(s)&&s>0),'所需动态缩幅无效，拒绝输出');
  for(const curve of built.motion.Curves){const k=IDS.indexOf(curve.Id),s=scales[k],q=reference[k],a=curve.Segments;if(s===1)continue;a[1]=q+s*(a[1]-q);for(let j=2;j<a.length;){const type=a[j++];for(let n=0;n<(type===1?3:1);n++){j++;a[j]=q+s*(a[j]-q);j++;}}}
  built.expectedPoses=built.expectedPoses.map(row=>{const k=IDS.indexOf(row.id),s=scales[k],q=reference[k];return{...row,points:row.points.map(([t,v])=>[t,q+s*(v-q)])};});
  built.amplitude=built.amplitude.map((row,k)=>({...row,dynamicShrink:scales[k],effectiveGain:row.effectiveGain*scales[k]}));
  return{method:'固定时长下仿射缩幅；速度和加速度均按幅度比例缩放；三路联动颈部共享缩幅比例',applied:scales.some(s=>s<1-1e-7),inputs:IDS.map((id,k)=>({id,reference:reference[k],scale:scales[k],provided:built.motion.Curves.some(curve=>curve.Id===id)})),before:initial.servos.map(s=>({id:s.id,label:s.label,maxSpeed:s.maxSpeed,maxAcceleration:s.maxAcceleration,speedLimit:s.speedLimit,accelerationLimit:s.accelerationLimit})),thresholdsChanged:false,timeChanged:false};
}
function generate(sources,config,recipe,options={}){
  const c=resolve(config,recipe.reviewPolicy==='reference-warnings-v1'?{...options,reviewPolicy:recipe.reviewPolicy}:options),r={name:'兴奋变体',tempo:1,upper:1,lower:1,yaw:1,pitch:1,roll:1,lift:1,repeat:1,warp:0,pitchSign:1,mix:0,...clone(recipe)};
  fail(r.reviewPolicy===undefined||r.reviewPolicy==='reference-warnings-v1','未知检查规则');
  fail(r.expressionPolicy===undefined||r.expressionPolicy==='eye-curves-v1','不支持的眼睛输出规则');
  ['tempo','upper','lower','yaw','pitch','roll','lift'].forEach(k=>positive(r[k],k+' 必须为正数'));
  fail(r.tempo>=.2&&r.tempo<=5,'节奏倍数应在0.2至5之间');fail(Number.isInteger(r.repeat)&&r.repeat>=1&&r.repeat<=4,'重复次数应为1至4');
  fail(Number.isFinite(r.warp)&&Math.abs(r.warp)<.9,'节奏变化强度必须小于0.9');fail(r.pitchSign===1||r.pitchSign===-1,'pitchSign 应为1或-1');fail(Number.isFinite(r.mix)&&r.mix>=0&&r.mix<=1,'混合权重应在0至1之间');
  if(r.timingMode!==undefined){
    fail(r.timingMode==='independent-hold-v1','不支持的素材时间规则');
    fail(r.sourceControls&&typeof r.sourceControls==='object'&&!Array.isArray(r.sourceControls),'缺少素材独立参数');
    const normalized={};
    for(const slot of ['a','b']){
      if(slot==='a'&&r.mix===1||slot==='b'&&r.mix===0)continue;
      const input=r.sourceControls[slot];fail(input&&typeof input==='object'&&!Array.isArray(input),'缺少素材'+slot.toUpperCase()+'的参数');
      const v={tempo:1,upper:1,lower:1,yaw:1,pitch:1,roll:1,lift:1,warp:0,...input};
      fail(Number.isFinite(v.tempo)&&v.tempo>=.2&&v.tempo<=5,'素材'+slot.toUpperCase()+'节奏倍数应在0.2至5之间');
      for(const k of ['upper','lower','yaw','pitch','roll','lift'])fail(Number.isFinite(v[k])&&v[k]>=.05&&v[k]<=3,'素材'+slot.toUpperCase()+'的'+k+'幅度应在0.05至3之间');
      fail(Number.isFinite(v.warp)&&Math.abs(v.warp)<=.8,'素材'+slot.toUpperCase()+'节奏变化应在-0.8至0.8之间');normalized[slot]=v;
    }
    r.sourceControls=normalized;
  }else fail(r.sourceControls===undefined,'素材独立参数缺少时间规则标识');
  fail(r.bodyMode===undefined||r.bodyMode==='source-body-v1','不支持的动作主体生成规则');if(r.bodyMode==='source-body-v1')c.options.bodyOnly=true;
  fail(r.tempoPolicy===undefined||r.tempoPolicy==='preserve-requested-v1','不支持的节奏约束规则');
  fail(r.dynamicPolicy===undefined||r.dynamicPolicy==='shrink-amplitude-v1'&&r.bodyMode==='source-body-v1'&&r.tempoPolicy==='preserve-requested-v1','动态缩幅需要动作主体和固定时长规则');
  const built=r.bodyMode==='source-body-v1'?B.build(sources,config,r,c):K.build(sources,config,r,c,IDS);let initial=check(built.motion,config,c.options,false),dynamicRetargeting=null;
  fail(!initial.errors.some(e=>!e.includes('超过生成器设计阈值')),'关键姿态重建检查失败：'+initial.errors.join('；'));
  if(r.dynamicPolicy==='shrink-amplitude-v1'&&r.reviewPolicy!=='reference-warnings-v1'){dynamicRetargeting=repairDynamicAmplitude(built,c,initial);initial=check(built.motion,config,c.options,false);fail(initial.pass,'动态缩幅后仍未通过检查：'+initial.errors.join('；'));}
  if(r.tempoPolicy==='preserve-requested-v1'&&r.reviewPolicy!=='reference-warnings-v1'){
    const over=initial.servos.filter(s=>s.maxSpeed>s.speedLimit*(1+1e-7)||s.maxAcceleration>s.accelerationLimit*(1+1e-7));
    fail(!over.length,'按所设节奏无法通过速度/加速度检查：'+over.map(s=>s.label+'（速度 '+s.maxSpeed.toFixed(2)+' / '+s.speedLimit.toFixed(2)+' °/秒，加速度 '+s.maxAcceleration.toFixed(2)+' / '+s.accelerationLimit.toFixed(2)+' °/秒²）').join('；')+'。请降低对应部位的节奏倍数或幅度；本次不输出，也不自动增加时长');
  }
  const retime=Math.max(1,...initial.servos.flatMap(row=>[row.maxSpeed/row.speedLimit,Math.sqrt(row.maxAcceleration/row.accelerationLimit)]));
  const dilation=r.reviewPolicy==='reference-warnings-v1'||r.tempoPolicy==='preserve-requested-v1'?1:retime>1?retime*(1+1e-6):1,unreduced=K.scaleTime(built.motion,dilation),outputIds=built.outputIds||IDS,reduction=O.reduce(unreduced,outputIds);
  const json=O.format(reduction.motion,outputIds,c.options),saved=JSON.parse(json),equivalence=O.compare(c.options.bodyOnly?completeForValidation(unreduced,c):unreduced,c.options.bodyOnly?completeForValidation(saved,c):saved,IDS,c),output=O.profile(json,saved,c.options);
  fail(equivalence.pass,'冗余段精简误差超过数值等价要求，拒绝导出');
  const raw=M.prepareMotion(saved,config,{mode:'raw'}).models;
  const keyPoses=built.expectedPoses.map(row=>{const m=raw.find(m=>m.id===row.id),points=row.points.map(([t,q])=>({time:t*dilation,expected:q,actual:M.evaluate(m,t*dilation)[0]})),error=Math.max(...points.map(p=>Math.abs(p.actual-p.expected)));return{id:row.id,points,maxRawError:error,pass:error<=1e-7};});
  fail(keyPoses.every(row=>row.pass),'写出文件的关键姿态插值误差超限');
  const sourceSegments=built.sourceInfo.reduce((sum,s)=>sum+s.selectedSegments,0),sourceBudget=sourceSegments*r.repeat+c.options.outputSourceExtraSegments;
  fail(saved.Meta.TotalSegmentCount<=sourceBudget,'生成段数超过源动作及平滑过渡的结构预算，拒绝导出');
  const validation=check(saved,config,c.options,true);validation.equivalence=equivalence;validation.output=output;validation.keyPoses=keyPoses;
  validation.complexity={pass:true,sourceSegments,repeat:r.repeat,sourceSegmentsWithRepeat:sourceSegments*r.repeat,extraSegmentAllowance:c.options.outputSourceExtraSegments,sourceBudget,actualSegments:saved.Meta.TotalSegmentCount,actualPoints:saved.Meta.TotalPointCount,numericValues:saved.Curves.reduce((sum,curve)=>sum+curve.Segments.length,0)};
  fail(validation.pass,'生成检查失败：'+validation.errors.join('；'));
  if(dynamicRetargeting){dynamicRetargeting.after=validation.servos.map(s=>({id:s.id,label:s.label,maxSpeed:s.maxSpeed,maxAcceleration:s.maxAcceleration,speedLimit:s.speedLimit,accelerationLimit:s.accelerationLimit}));validation.dynamicAmplitudeRepair={pass:true,originalDuration:built.motion.Meta.Duration,finalDuration:validation.duration,thresholdsUnchanged:true,timePreserved:Math.abs(built.motion.Meta.Duration-validation.duration)<1e-8};}
  const timing=built.timing?{...built.timing,actualCoreDuration:built.timing.coreDuration*dilation,materials:built.timing.materials.map(m=>({...m,actualTempo:m.requestedTempo*r.tempo/dilation,actualPlaybackDuration:m.playbackDuration*dilation,actualHoldDuration:m.holdDuration*dilation}))}:null;
  const result={fileName:r.name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')+'.motion3.json',motion:saved,json,recipe:r,validation,provenance:{method:c.options.bodyOnly?'仅生成动作主体；保留首末姿态与俯仰符号；C2重建后混合':timing?'素材独立时钟与幅度；C2重建后混合；短素材末姿态保持':'源动作关键姿态C2插值；无固定频率重采样',sources:built.sourceInfo,sourceMissing:built.missing,warnings:built.warnings,amplitude:built.amplitude,...(dynamicRetargeting?{dynamicRetargeting}:{}),reduction:{...reduction,motion:undefined},pitchBranch:c.options.bodyOnly?(r.pitchSign>0?'保持原俯仰方向':'镜像原俯仰方向'):(r.pitchSign>0?'正向俯仰分支':'负向俯仰分支'),pitchInputShift:built.pitchInputShift,headRetargeting:built.head,requestedTempo:r.tempo,retimeFactor:dilation,actualCoreTempo:r.tempo/dilation,actualEntryTransition:(c.options.bodyOnly?0:c.options.transitionDuration)*dilation,actualExitTransition:(c.options.bodyOnly?0:c.options.transitionDuration)*dilation,...(c.options.bodyOnly?{startInput:validation.parameters.map(p=>p.start[0]),endInput:validation.parameters.map(p=>p.end[0]),startServo:validation.servos.map(p=>p.start[0]),endServo:validation.servos.map(p=>p.end[0])}:{startEndInput:c.neutral,startEndServo:servoValues(c.neutral,c)}),options:clone(c.options),...(built.sourceContract?{sourceContract:built.sourceContract}:{}),...(timing?{timing}:{})}};
  return r.expressionPolicy==='eye-curves-v1'?(typeof module!=='undefined'&&module.exports?require('./eye-motion'):root.MigoEyes).attach(result,sources,config,r):result;
}
const api={IDS,SERVO_IDS,LABELS,SLABELS,resolve,servoValues,extrema,check,generate,completeForValidation,inspectSource:B.inspect,output:O};root.ExcitedGenerator=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
