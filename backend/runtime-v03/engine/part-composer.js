/* Disjoint body-channel composition. No hardware state, geometry or collision model. */
(function(root){
'use strict';
const node=typeof module!=='undefined'&&module.exports,M=node?require('./math'):root.MotionMath,G=node?require('./generator'):root.ExcitedGenerator;
const GROUPS=[{key:'arms',label:'手臂配合',ids:G.IDS.slice(0,4)},{key:'yaw',label:'左右转头',ids:[G.IDS[4]]},{key:'pitch',label:'俯仰',ids:[G.IDS[5]]},{key:'roll',label:'歪头',ids:[G.IDS[6]]},{key:'lift',label:'头部升降',ids:[G.IDS[7]]}];
const E=node?require('./eye-motion'):root.MigoEyes,CURRENT_GROUPS=[...GROUPS,E.GROUP];
const clone=x=>JSON.parse(JSON.stringify(x)),assert=(ok,msg)=>{if(!ok)throw Error(msg);},round=x=>Number(x.toFixed(12));
function countMeta(motion){let segments=0,points=0;for(const curve of motion.Curves){points++;for(let j=2;j<curve.Segments.length;){const type=curve.Segments[j];assert([0,1,2,3].includes(type),'未知曲线段类型');segments++;points+=type===1?3:1;j+=type===1?7:3;}}Object.assign(motion.Meta,{CurveCount:motion.Curves.length,TotalSegmentCount:segments,TotalPointCount:points});}
function inspect(source,group,config,preserve=false){
 if(group==='eyes')return E.inspect(source,config);
 const g=GROUPS.find(g=>g.key===group);assert(g,'未知部位类别');const m=source.motion;
 assert(m?.Version===3&&Array.isArray(m.Curves),'只支持motion3 Version 3动作');
 assert(Number.isFinite(m.Meta?.Fps)&&m.Meta.Fps>0,'源动作缺少有效帧率');
 if(group!=='arms')assert(!m.Curves.some(c=>/^_neck_servo_/.test(c.Id)),'头部含显式颈部舵机覆盖，暂不能可靠拆为方向素材');
 const curves=m.Curves.filter(c=>(!c.Target||c.Target==='Parameter')&&g.ids.includes(c.Id));assert(curves.length,'没有此类输入');
 assert(new Set(curves.map(c=>c.Id)).size===curves.length,'同一输入存在重复曲线');
 // The complete source establishes its actual duration, including other channels.
 const duration=M.prepareMotion(m,config,{mode:'raw'}).duration;assert(duration>0&&duration<=120,'源动作实际时长应在0至120秒内');
 const extracted={Version:3,Meta:{...m.Meta,Duration:duration,Loop:false},Curves:clone(curves)};
 countMeta(extracted);const checked=preserve?{...M.prepareMotion(extracted,config,{mode:'raw'}),fps:m.Meta.Fps}:G.inspectSource(extracted,config),c=G.resolve(config);
 const channels=checked.models.filter(Boolean).map(model=>{
  const s=M.analyzeModel(model),i=G.IDS.indexOf(model.id);let lo=s.min,hi=s.max,unit='°';
  if(i<4){lo*=c.arm[i].gain;hi*=c.arm[i].gain;}
  else if(i===4){lo*=c.n.yaw_limit_deg/c.n.input_max_yaw;hi*=c.n.yaw_limit_deg/c.n.input_max_yaw;}
  else if(i===5){const map=q=>q*(q>=0?c.n.pitch_limit_pos_deg:c.n.pitch_limit_neg_deg)/c.n.input_max_pitch;lo=map(lo);hi=map(hi);}
  else if(i===6){lo*=c.n.roll_limit_deg/c.n.input_max_roll;hi*=c.n.roll_limit_deg/c.n.input_max_roll;}
  else unit='比例';
  return{id:model.id,span:Math.abs(hi-lo),unit,moving:s.max-s.min>(c.ranges[i][1]-c.ranges[i][0])*1e-6};
 });
 const needsRepeatBridge=checked.models.filter(Boolean).some(model=>{const a=M.evaluate(model,0,1),b=M.evaluate(model,duration,-1);return preserve?a.slice(0,3).some((x,k)=>!Number.isFinite(x)||!Number.isFinite(b[k])||Math.abs(x-b[k])>[1e-8,1e-6,1e-4][k]):Math.abs(a[0]-b[0])>1e-8;});
 const needsHoldBridge=preserve&&checked.models.filter(Boolean).some(model=>M.evaluate(model,duration,-1).slice(1,3).some(x=>!Number.isFinite(x)||Math.abs(x)>1e-7));
 return{sourceId:source.id,name:source.name,group:g.key,label:g.label,duration,fps:checked.fps,ids:curves.map(c=>c.Id),missing:g.ids.filter(id=>!curves.some(c=>c.Id===id)),channels,moving:channels.some(c=>c.moving),span:Math.max(...channels.map(c=>c.span)),unit:channels[0].unit,needsRepeatBridge,...(preserve?{needsHoldBridge}:{}),motion:extracted};
}
function catalog(sources,config,preserve=false,includeEyes=false){
 const groups=(includeEyes?CURRENT_GROUPS:GROUPS).map(g=>({...g,items:[]})),excluded=[];
 for(const source of sources)for(const group of groups){try{const item=inspect(source,group.key,config,preserve);const {motion,...summary}=item;group.items.push(summary);}catch(error){excluded.push({sourceId:source.id,name:source.name,group:group.key,label:group.label,reason:error.message});}}
 return{groups,excluded,sourceCount:sources.length,threshold:'有运动：原始摆幅大于该输入全量程的百万分之一；否则标为静止姿态，不视作运动样本'};
}
function validate(payload){
 assert(payload?.schema===1&&payload.kind==='migo-parts-plan'&&['parts-compose-1','parts-compose-2','parts-compose-3','parts-compose-4','parts-compose-5','parts-compose-6'].includes(payload.algorithm),'不支持的部位组合方案版本');
 const sequence=payload.algorithm==='parts-compose-6',current=payload.algorithm!=='parts-compose-1',withEyes=sequence||payload.algorithm==='parts-compose-5',groups=withEyes?CURRENT_GROUPS:GROUPS;
 assert(Array.isArray(payload.sources)&&payload.sources.length>0&&payload.sources.length<=(sequence?12:withEyes?6:5),'组合方案源动作快照数量无效');
 assert(payload.sources.every(s=>typeof s.id==='string'&&s.id&&typeof s.name==='string'&&s.motion)&&new Set(payload.sources.map(s=>s.id)).size===payload.sources.length,'源动作快照标识缺失或重复');
 const p=payload.plan;assert(p&&typeof p.name==='string'&&p.name.trim()&&p.name.length<=80,'请填写1至80字的组合名称');
 assert(p.timing===(sequence?'independent-sequence-hold-v3':current?'independent-repeat-hold-v2':'independent-hold-v1')&&p.headCompletion==='explicit-center-v1','不支持的时间或头部补齐规则');
 if(current)assert(p.speedPolicy===(['parts-compose-4','parts-compose-5','parts-compose-6'].includes(payload.algorithm)?'reference-warnings-v1':payload.algorithm==='parts-compose-3'?'shrink-amplitude-if-allowed-v1':'reject-over-limit-v1'),'缺少明确的超限处理规则');
 assert(typeof p.allowPoseAdjustment==='boolean','缺少明确的姿态修正许可');
 assert(Array.isArray(p.parts)&&p.parts.length>0&&p.parts.length<=(withEyes?6:5),'请至少选择一个部位素材');
 assert(new Set(p.parts.map(p=>p.group)).size===p.parts.length,'同一部位只能选择一个素材，不能重复覆盖');
 for(const part of p.parts){
  assert(groups.some(g=>g.key===part.group),'未知部位类别');
  if(sequence){assert(Array.isArray(part.clips)&&part.clips.length>=1&&part.clips.length<=2,'每个部位应选择1至2段动作');assert(Number.isFinite(part.joinDuration)&&part.joinDuration>=.1&&part.joinDuration<=5,'拼接过渡应在0.1至5秒之间');}
  for(const clip of sequence?part.clips:[part]){assert(payload.sources.some(s=>s.id===clip.sourceId),'缺少所选部位的源动作快照');if(part.group==='eyes')assert(Number.isFinite(clip.amplitude)&&clip.amplitude>=0&&clip.amplitude<=1,'眼睛变化幅度应在0至1之间');else assert(Number.isFinite(clip.amplitude)&&clip.amplitude>=.05&&clip.amplitude<=3,'部位幅度应在0.05至3之间');assert(Number.isFinite(clip.tempo)&&clip.tempo>=.2&&clip.tempo<=5,'部位节奏应在0.2至5之间');if(current)assert(Number.isInteger(clip.repeat)&&clip.repeat>=1&&clip.repeat<=4,'每个动作重复次数应为1至4的整数');else assert(clip.repeat===undefined||clip.repeat===1,'旧组合方案不支持部位重复，请使用新版规则');}
 }
 G.resolve(payload.config,payload.options);return p;
}
function transformed(curve,tempo,amplitude,neutral,T){
 const s=curve.Segments,out=[0,neutral+amplitude*(s[1]-neutral)];
 for(let j=2;j<s.length;){const type=s[j++];out.push(type);const count=type===1?3:1;for(let k=0;k<count;k++){out.push(round(s[j++]/tempo));out.push(neutral+amplitude*(s[j++]-neutral));}}
 const lastTime=out.at(-2),last=out.at(-1);assert(lastTime<=T+1e-9,'部位曲线超过共同时间轴');if(lastTime<T-1e-10)out.push(0,T,last);else out[out.length-2]=T;
 return{Target:'Parameter',Id:curve.Id,Segments:out};
}
function timing(item,part,repeatBridgeDuration=.6){
 const repeat=part.repeat,tempo=part.tempo;assert(Number.isInteger(repeat)&&repeat>=1&&repeat<=4,'每个部位重复次数应为1至4的整数');assert(Number.isFinite(tempo)&&tempo>=.2&&tempo<=5,'部位节奏应在0.2至5之间');
 assert(Number.isFinite(repeatBridgeDuration)&&repeatBridgeDuration>0,'重复连接时长应为正数');
 const cycleDuration=item.duration/tempo,bridge=repeat>1&&item.needsRepeatBridge?repeatBridgeDuration/tempo:0;
 return{repeat,cycleDuration,repeatBridgeDuration:bridge,repeatBridgeTotal:(repeat-1)*bridge,playbackDuration:round(repeat*cycleDuration+(repeat-1)*bridge)};
}
function repeated(curve,part,neutral,track,T){
 const cycle=transformed(curve,part.tempo,part.amplitude,neutral,track.cycleDuration).Segments,out=cycle.slice(),first=cycle[1];
 for(let n=1;n<track.repeat;n++){
  const offset=round(n*(track.cycleDuration+track.repeatBridgeDuration));
  if(track.repeatBridgeDuration>0)out.push(0,offset,first);
  for(let j=2;j<cycle.length;){const type=cycle[j++];out.push(type);for(let k=0;k<(type===1?3:1);k++){out.push(round(cycle[j++]+offset),cycle[j++]);}}
 }
 if(out.at(-2)<T-1e-10)out.push(0,T,out.at(-1));else out[out.length-2]=T;
 return{Target:'Parameter',Id:curve.Id,Segments:out};
}
function assemble(payload){
 const p=validate(payload),c=G.resolve(payload.config,payload.options),current=payload.algorithm!=='parts-compose-1',parts=p.parts.map(part=>{const item=inspect(payload.sources.find(s=>s.id===part.sourceId),part.group,payload.config);return{...part,item,track:current?timing(item,part,c.options.repeatBridgeDuration):null};});
 const T=round(Math.max(...parts.map(p=>current?p.track.playbackDuration:p.item.duration/p.tempo)));assert(T>0&&T<=c.options.maxDuration,'组合主体超过时长上限，请提高节奏或减少重复次数');
 const curves=[],origins=[];
 for(const part of parts){
  for(const curve of part.item.motion.Curves){const i=G.IDS.indexOf(curve.Id);curves.push(current?repeated(curve,part,c.neutral[i],part.track,T):transformed(curve,part.tempo,part.amplitude,c.neutral[i],T));}
  const playback=current?part.track.playbackDuration:part.item.duration/part.tempo;
  origins.push({group:part.group,label:part.item.label,sourceId:part.sourceId,sourceName:part.item.name,ids:part.item.ids,missing:part.item.missing,amplitude:part.amplitude,tempo:part.tempo,sourceDuration:part.item.duration,...(current?part.track:{}),playbackDuration:playback,holdDuration:T-playback,static:!part.item.moving});
 }
 // Explicit head closure prevents checking against an unknown omitted head input.
 // The lift support is the center of the configured reachable servo interval,
 // not an invented claim that this is the robot's resting reference position.
 const added=[];
 if(parts.some(p=>p.group!=='arms')){
  const lift=Math.max(c.ranges[7][0],Math.min(c.ranges[7][1],((c.n.servo_min_deg+c.n.servo_max_deg)/2-c.liftOffset)/c.liftSlope));
  for(const [i,id] of G.IDS.entries())if(i>=4&&!curves.some(x=>x.Id===id)){const q=i===7?lift:0;curves.push({Target:'Parameter',Id:id,Segments:[0,q,0,T,q]});added.push({id,value:q,reason:i===7?'未选升降素材：配置可达舵机区间中点的固定支撑高度':'未选头部方向：固定零方向输入'});}
 }
 const motion={Version:3,Meta:{Duration:T,Fps:Math.max(...parts.map(p=>p.item.fps)),Loop:false,AreBeziersRestricted:false,UserDataCount:0,TotalUserDataSize:0},Curves:curves.sort((a,b)=>G.IDS.indexOf(a.Id)-G.IDS.indexOf(b.Id)),UserData:[]};countMeta(motion);
 return{motion,origins,added,duration:T};
}
function run(payload){
 if(['parts-compose-4','parts-compose-5','parts-compose-6'].includes(payload.algorithm)){validate(payload);return(node?require('./part-native'):root.MigoPartNative).run(payload,{inspect,GROUPS,timing});}
 const current=payload.algorithm!=='parts-compose-1',repair=payload.algorithm==='parts-compose-3'&&payload.plan.allowPoseAdjustment,assembled=assemble(payload),sourceName='部位组合_共同时间轴.motion3.json',result=G.generate([{name:sourceName,motion:assembled.motion}],payload.config,{name:payload.plan.name.trim(),source:sourceName,bodyMode:'source-body-v1',tempo:1,upper:1,lower:1,yaw:1,pitch:1,roll:1,lift:1,repeat:1,warp:0,mix:0,pitchSign:1,...(current?{tempoPolicy:'preserve-requested-v1'}:{}),...(repair?{dynamicPolicy:'shrink-amplitude-v1'}:{})},payload.options);
 const v=result.provenance,changes=[];
 for(const a of v.amplitude)if(a.rangeShrink<1-1e-6)changes.push((G.LABELS[G.IDS.indexOf(a.id)]||a.id)+'幅度保留'+(a.rangeShrink*100).toFixed(2)+'%');
 if(v.headRetargeting.tiltScale<1-1e-6)changes.push('头部倾斜保留'+(v.headRetargeting.tiltScale*100).toFixed(2)+'%');
 if(v.headRetargeting.liftBlend>1e-6)changes.push('升降支撑混入'+(v.headRetargeting.liftBlend*100).toFixed(2)+'%');
 for(const input of v.dynamicRetargeting?.inputs||[])if(input.provided&&input.scale<1-1e-7)changes.push((G.LABELS[G.IDS.indexOf(input.id)]||input.id)+'动态缩幅保留'+(input.scale*100).toFixed(2)+'%');
 assert(payload.plan.allowPoseAdjustment||!changes.length,'该组合需要姿态修正，严格模式已阻止输出：'+changes.join('；')+'。请降低对应幅度、换升降素材，或明确允许姿态修正后重试');
 const inputIds=assembled.motion.Curves.map(c=>c.Id),addedByCheck=result.motion.Curves.filter(c=>!inputIds.includes(c.Id)).map(c=>c.Id);
 if(current)assert(Math.abs(result.validation.duration-assembled.duration)<=1e-8&&v.retimeFactor===1,'检查后时长与请求不一致，拒绝输出');
 const composition={algorithm:payload.algorithm,mode:'各部位通道同时开始，不同部位直接分工，不做同通道加权混合',timing:current?'各部位独立重复，首尾不同时加入随节奏缩放的内部连接；结束后保持末姿态；超速拒绝输出，不自动延时':'短素材结束后保持末姿态；整段超速时统一放慢',...(current?{requestedDuration:assembled.duration,actualDuration:result.validation.duration,speedPolicy:payload.plan.speedPolicy}:{}),reconstruction:'提取通道原曲线后，通过现有稀疏关键姿态进行C2重建；不是逐点原样复制',plan:clone(payload.plan),parts:assembled.origins.map(p=>({...p,actualPlaybackDuration:p.playbackDuration*v.retimeFactor,actualHoldDuration:p.holdDuration*v.retimeFactor,actualTempo:p.tempo/v.retimeFactor})),explicitHeadCompletion:assembled.added,addedByCheck,poseChanges:changes,loopPolicy:'新组合默认不循环，不推断首尾循环接缝',limits:'沿用当前映射、软件速度参考80%和加速度参考60%；未声称为硬件实测承受值',notChecked:['身体碰撞/自碰撞：未提供完整几何碰撞模型','真实负载、扭矩与跟踪误差：未包含真机反馈','进入动作前的机器人当前姿态：属于播放器衔接']};
 if(payload.algorithm==='parts-compose-3'){composition.timing='各部位独立重复并保持请求时长；超速时，仅经许可才缩小相应幅度，修正后重新完整检查；不自动延时';composition.dynamicRepairAllowed=payload.plan.allowPoseAdjustment;composition.parts=composition.parts.map(part=>({...part,dynamicScales:part.ids.map(id=>({id,scale:v.dynamicRetargeting?.inputs.find(x=>x.id===id)?.scale??1}))}));}
 result.recipe.composition=clone(payload.plan);result.provenance.composition=composition;
 result.validation.composition={pass:true,exclusiveChannelOwnership:true,explicitHeadCompletion:true,sourcePositionJumpsRejected:true,allServoCouplingRechecked:true,geometryCollisionChecked:false,realHardwareValidated:false,poseAdjustmentAllowed:payload.plan.allowPoseAdjustment,...(current?{requestedDurationPreserved:true,independentRepeatChecked:true}: {})};
 return{result,assembled:assembled.motion,payload:clone(payload)};
}
const api={GROUPS,CURRENT_GROUPS,inspect,catalog,timing,validate,assemble,run};root.MigoParts=api;if(node)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
