/* Preserve source segments, adding C2 connectors only where a new join requires it. */
(function(root){
'use strict';
const node=typeof module!=='undefined'&&module.exports,M=node?require('./math'):root.MotionMath,G=node?require('./generator'):root.ExcitedGenerator,R=node?require('./curve-review'):root.MigoCurveReview,E=node?require('./eye-motion'):root.MigoEyes;
const clone=x=>JSON.parse(JSON.stringify(x)),assert=(ok,msg)=>{if(!ok)throw Error(msg);};
function bridge(a,b,t,h){assert(a.concat(b).every(Number.isFinite),'接缝端点导数无有限值，不能构造平滑连接');const d=h/3,A=a[0]+a[1]*d/3,B=a[0]+2*a[1]*d/3+a[2]*d*d/6,D=b[0]-b[1]*d/3,C=b[0]-2*b[1]*d/3+b[2]*d*d/6,x=(7*B-2*A-D+2*C)/6,y=2*x+(C-4*B+A)/2,bs=[[a[0],A,B,x],[x,2*x-B,4*x-4*B+A,y],[y,C,D,b[0]]],out=[];for(let i=0;i<3;i++){const t0=t+i*d,t1=i===2?t+h:t+(i+1)*d;out.push(1,t0+(t1-t0)/3,bs[i][1],t0+2*(t1-t0)/3,bs[i][2],t1,bs[i][3]);}return out;}
function layout(rows,c){let T=Math.max(...rows.map(r=>r.track.playbackDuration));for(let pass=0;pass<=rows.length;pass++){let changed=false;for(const row of rows)if(row.item.needsHoldBridge&&!row.holdBridge&&row.track.playbackDuration<T-1e-9){row.holdBridge=c.options.repeatBridgeDuration/(row.finalTempo??row.tempo);changed=true;}const next=Math.max(...rows.map(r=>r.track.playbackDuration+(r.holdBridge||0)));if(!changed&&Math.abs(next-T)<1e-10)break;T=next;}return T;}
// New plans assemble complete per-part tracks first. Legacy plans keep their original path.
function appendSegments(out,segments,offset){for(let j=2;j<segments.length;){const type=segments[j++];out.push(type);for(let n=0;n<(type===1?3:1);n++)out.push(segments[j++]+offset,segments[j++]);}}
function connect(out,id,a,b,t,h,kind,joins,eye=false){
 if(eye){out.push(0,t+h,b[0]);for(const time of[t,t+h])joins.push({id,time,kind,continuity:'C0'});return;}
 if(id==='ParamAngleY'&&a[0]*b[0]<0){out.push(...bridge(a,[0,0,0],t,h/2),...bridge([0,0,0],b,t+h/2,h/2));for(let n=0;n<=6;n++)joins.push({id,time:t+h*n/6,kind});}
 else{out.push(...bridge(a,b,t,h));for(let n=0;n<=3;n++)joins.push({id,time:t+h*n/3,kind});}
}
function endpoints(curve,T,config){const model=M.prepareMotion({Meta:{Duration:T},Curves:[curve]},config,{mode:'raw'}).models[0];return{first:M.evaluate(model,0,1).slice(0,3),last:M.evaluate(model,T,-1).slice(0,3)};}
function clipTrack(item,clip,c,config,P){
 const track=P.timing(item,clip,c.options.repeatBridgeDuration),joins=[],curves=[];
 if(item.group==='eyes'){const built=E.build(item,clip,track.playbackDuration,track);return{...built,track};}
 for(const original of item.motion.Curves){const curve=R.transform(original,clip.tempo,clip.amplitude,c.neutral[G.IDS.indexOf(original.Id)]),s=curve.Segments;
  if(s[0]>0)s.unshift(0,s[1],0);if(s.at(-2)<track.cycleDuration-1e-10)s.push(0,track.cycleDuration,s.at(-1));
  const {first,last}=endpoints(curve,track.cycleDuration,config),out=s.slice();
  for(let n=1;n<track.repeat;n++){const offset=n*(track.cycleDuration+track.repeatBridgeDuration);if(track.repeatBridgeDuration)connect(out,curve.Id,last,first,offset-track.repeatBridgeDuration,track.repeatBridgeDuration,'repeat',joins);else joins.push({id:curve.Id,time:offset,kind:'direct-repeat'});appendSegments(out,s,offset);}
  curves.push({Target:'Parameter',Id:curve.Id,Segments:out});
 }return{curves,joins,track};
}
function sequenceRows(payload,P,c){return payload.plan.parts.map(part=>{
 const clips=part.clips.map((clip,index)=>{const item=P.inspect(payload.sources.find(s=>s.id===clip.sourceId),part.group,payload.config,true),built=clipTrack(item,clip,c,payload.config,P);return{...clip,index,item,...built};});
 const curves=clone(clips[0].curves),joins=clone(clips[0].joins),timeline=[],sequenceConnections=[];let T=clips[0].track.playbackDuration;
 timeline.push({order:1,sourceId:clips[0].sourceId,sourceName:clips[0].item.name,ids:clips[0].item.ids,amplitude:clips[0].amplitude,tempo:clips[0].tempo,...clips[0].track,sourceDuration:clips[0].item.duration,startTime:0,endTime:T});
 for(let i=1;i<clips.length;i++){
  const next=clips[i],ids=curves.map(x=>x.Id).sort(),other=next.curves.map(x=>x.Id).sort();assert(JSON.stringify(ids)===JSON.stringify(other),clips[0].item.label+'的两段素材必须提供相同通道，避免未提供的通道被猜测补齐；请改选通道一致的素材');
  const states=curves.map(curve=>({curve,a:endpoints(curve,T,payload.config).last,b:endpoints(next.curves.find(x=>x.Id===curve.Id),next.track.playbackDuration,payload.config).first})),eye=part.group==='eyes';
  assert(states.every(s=>(eye?[s.a[0],s.b[0]]:[...s.a,...s.b]).every(Number.isFinite)),clips[0].item.label+'拼接端点含非有限位置或导数，不能安全连接');
  const direct=states.every(s=>s.a.every((v,k)=>eye&&k>0||Math.abs(v-s.b[k])<=[1e-8,1e-6,1e-4][k])),h=direct?0:part.joinDuration,start=T+h;
  for(const state of states){const {curve,a,b}=state;if(h)connect(curve.Segments,curve.Id,a,b,T,h,'sequence',joins,eye);else joins.push({id:curve.Id,time:T,kind:'direct-sequence',...(eye?{continuity:'C0'}:{})});appendSegments(curve.Segments,next.curves.find(x=>x.Id===curve.Id).Segments,start);}
  joins.push(...next.joins.map(j=>({...j,time:j.time+start})));sequenceConnections.push({from:i,to:i+1,startTime:T,endTime:start,duration:h,requestedDuration:part.joinDuration,continuity:eye?'C0':'C2',direct,reason:direct?'端点连续，直接衔接':'端点状态不同，插入平滑连接'});
  T=start+next.track.playbackDuration;timeline.push({order:i+1,sourceId:next.sourceId,sourceName:next.item.name,ids:next.item.ids,amplitude:next.amplitude,tempo:next.tempo,...next.track,sourceDuration:next.item.duration,startTime:start,endTime:T});
 }
 const motion=R.recount({Version:3,Meta:{Duration:T,Fps:Math.max(...clips.map(x=>x.item.fps)),Loop:false},Curves:curves}),item=P.inspect({id:'sequence:'+part.group,name:clips.map(x=>x.item.name).join(' → '),motion},part.group,payload.config,true);
 return{group:part.group,sourceId:item.sourceId,item,amplitude:1,tempo:1,repeat:1,track:{repeat:1,cycleDuration:T,repeatBridgeDuration:0,repeatBridgeTotal:0,playbackDuration:T},holdBridge:0,clips:timeline,materials:clips.map(x=>x.item),sequenceJoins:joins,sequenceConnections,finalTempo:clips.at(-1).tempo};
});}
function preview(payload,P){const c=G.resolve(payload.config,payload.options),rows=sequenceRows(payload,P,c),duration=layout(rows,c);assert(duration<=c.options.maxDuration,'组合主体超过时长上限，请减少重复或提高节奏');return{duration,rows};}
function run(payload,P){const sequence=payload.algorithm==='parts-compose-6',withEyes=sequence||payload.algorithm==='parts-compose-5',c=G.resolve(payload.config,{...payload.options,bodyOnly:true,reviewPolicy:'reference-warnings-v1',speedUsage:1,accelerationUsage:1}),rows=sequence?sequenceRows(payload,P,c):payload.plan.parts.map(p=>{const item=P.inspect(payload.sources.find(s=>s.id===p.sourceId),p.group,payload.config,true);return{...p,item,track:P.timing(item,p,c.options.repeatBridgeDuration),holdBridge:0};}),T=layout(rows,c);assert(T<=c.options.maxDuration,'组合主体超过时长上限，请减少重复或提高节奏');const curves=[],joins=rows.flatMap(r=>r.sequenceJoins||[]),origins=[],added=[];if(withEyes){c.options.expressionPolicy='eye-curves-v1';c.options.eyeEnvelopes={};}
 for(const row of rows){const {item,track}=row;if(row.group==='eyes'){const eye=E.build(item,row,T,track);curves.push(...eye.curves);joins.push(...eye.joins);Object.assign(c.options.eyeEnvelopes,eye.envelopes);}else for(const original of item.motion.Curves){const k=G.IDS.indexOf(original.Id),cycle=R.transform(original,row.tempo,row.amplitude,c.neutral[k]),s=cycle.Segments;
   if(s[0]>0)s.unshift(0,s[1],0); // Preserve the source's implicit initial hold.
   if(s.at(-2)<track.cycleDuration-1e-10)s.push(0,track.cycleDuration,s.at(-1));
   const raw=M.prepareMotion({Meta:{Duration:track.cycleDuration},Curves:[cycle]},payload.config,{mode:'raw'}).models[0],first=M.evaluate(raw,0,1).slice(0,3),last=M.evaluate(raw,track.cycleDuration,-1).slice(0,3),out=s.slice();
   const connect=(a,b,t,h,kind)=>{if(original.Id==='ParamAngleY'&&a[0]*b[0]<0){out.push(...bridge(a,[0,0,0],t,h/2),...bridge([0,0,0],b,t+h/2,h/2));for(let i=0;i<=6;i++)joins.push({id:original.Id,time:t+h*i/6,kind});}else{out.push(...bridge(a,b,t,h));for(let i=0;i<=3;i++)joins.push({id:original.Id,time:t+h*i/3,kind});}};
   for(let n=1;n<track.repeat;n++){const offset=n*(track.cycleDuration+track.repeatBridgeDuration),prev=offset-track.repeatBridgeDuration;if(track.repeatBridgeDuration)connect(last,first,prev,track.repeatBridgeDuration,'repeat');else joins.push({id:original.Id,time:offset,kind:'direct-repeat'});for(let j=2;j<s.length;){const type=s[j++];out.push(type);for(let v=0;v<(type===1?3:1);v++){out.push(s[j++]+offset,s[j++]);}}}
   if(row.holdBridge)connect(last,[last[0],0,0],track.playbackDuration,row.holdBridge,'hold');const end=track.playbackDuration+row.holdBridge;if(end<T-1e-10){out.push(0,T,out.at(-1));joins.push({id:original.Id,time:end,kind:'hold-end'});}
   curves.push({Target:'Parameter',Id:original.Id,Segments:out});
  }
  origins.push({group:row.group,label:item.label,sourceId:row.sourceId,sourceName:item.name,ids:item.ids,missing:item.missing,amplitude:row.amplitude,tempo:row.tempo,sourceDuration:item.duration,...track,holdBridgeDuration:row.holdBridge,playbackDuration:track.playbackDuration+row.holdBridge,actualPlaybackDuration:track.playbackDuration+row.holdBridge,holdDuration:T-track.playbackDuration-row.holdBridge,actualHoldDuration:T-track.playbackDuration-row.holdBridge,actualTempo:row.tempo,static:!item.moving});
 }
 if(sequence)for(const [i,row] of rows.entries())Object.assign(origins[i],{clips:clone(row.clips),sequenceConnections:clone(row.sequenceConnections),sequenceBridgeTotal:row.sequenceConnections.reduce((s,j)=>s+j.duration,0)});
 if(rows.some(r=>['yaw','pitch','roll','lift'].includes(r.group))){const lift=Math.max(c.ranges[7][0],Math.min(c.ranges[7][1],((c.n.servo_min_deg+c.n.servo_max_deg)/2-c.liftOffset)/c.liftSlope));for(let k=4;k<8;k++)if(!curves.some(x=>x.Id===G.IDS[k])){const value=k===7?lift:0;curves.push({Target:'Parameter',Id:G.IDS[k],Segments:[0,value,0,T,value]});added.push({id:G.IDS[k],value,reason:k===7?'配置可达区间中点固定支撑':'未选方向固定为零'});}}
 const motion=R.recount({Version:3,Meta:{Duration:T,Fps:Math.max(...rows.map(r=>r.item.fps)),Loop:false,AreBeziersRestricted:false,UserDataCount:0,TotalUserDataSize:0},Curves:curves.sort((a,b)=>(G.IDS.includes(a.Id)?G.IDS.indexOf(a.Id):8+E.IDS.indexOf(a.Id))-(G.IDS.includes(b.Id)?G.IDS.indexOf(b.Id):8+E.IDS.indexOf(b.Id))),UserData:[]}),assembled=clone(motion),changes=[];
 let validation=R.check(motion,payload.config,c.options,joins),scales=G.IDS.map(()=>1);
 // Only angular repairs are authorized by this checkbox. Dynamics never drive repair.
 if(!validation.pass&&payload.plan.allowPoseAdjustment&&validation.errors.every(e=>e.includes('越限')||e.includes('包络'))){const baseline=clone(motion),refs=c.neutral.slice();refs[7]=Math.max(c.ranges[7][0],Math.min(c.ranges[7][1],((c.n.servo_min_deg+c.n.servo_max_deg)/2-c.liftOffset)/c.liftSlope));
  const apply=(ids,scale)=>{motion.Curves=baseline.Curves.map(x=>E.IDS.includes(x.Id)?clone(x):R.transform(x,1,ids.includes(x.Id)?scale:scales[G.IDS.indexOf(x.Id)],refs[G.IDS.indexOf(x.Id)]));R.recount(motion);};
  // Shrink only the angularly invalid group, never individual neck legs.
  const groups=[...G.IDS.slice(0,5).map(id=>[id]),G.IDS.slice(5)];
  for(const ids of groups){const relevant=()=>R.check(motion,payload.config,c.options,joins).errors.filter(e=>ids.includes(G.IDS[5])?e.includes('颈部')||ids.some(id=>e.includes(G.LABELS[G.IDS.indexOf(id)])):ids.some(id=>e.includes(G.LABELS[G.IDS.indexOf(id)])));if(!relevant().length)continue;let lo=0,hi=1;apply(ids,0);assert(!relevant().length,'缩幅至参考姿态仍不能满足角度范围');for(let n=0;n<28;n++){const mid=(lo+hi)/2;apply(ids,mid);if(relevant().length)hi=mid;else lo=mid;}const scale=lo*(1-1e-6);ids.forEach(id=>scales[G.IDS.indexOf(id)]=scale);apply([],1);changes.push(ids.map(id=>G.LABELS[G.IDS.indexOf(id)]).join('/')+'因角度范围缩幅保留'+(scale*100).toFixed(2)+'%');}
  validation=R.check(motion,payload.config,c.options,joins);
 }
 assert(validation.pass,'角度/新接缝检查失败：'+validation.errors.join('；')+'。可降低对应幅度，或明确允许角度修正');
 const json=R.format(motion,{config:payload.config,options:c.options}),saved=JSON.parse(json);validation=R.check(saved,payload.config,c.options,joins);assert(validation.pass,'保存后检查失败');validation.output=G.output.profile(json,saved,c.options);
 const composition={algorithm:payload.algorithm,mode:'各部位同时开始、独立幅度节奏及重复；不同通道分工',timing:'首尾位置或导数不匹配才加入内部C2连接；短部位必要时平滑停稳，再保持末姿态',requestedDuration:T,actualDuration:T,speedPolicy:'reference-warnings-v1',reconstruction:'素材原段直接作幅度/时间仿射变换；幅度1、节奏1时保留原段；仅新增接缝使用三段C2连接',plan:clone(payload.plan),parts:origins,explicitHeadCompletion:added,addedByCheck:[],poseChanges:changes,limits:'输入与未截断舵机角度范围为强检查；速度300、加速度2209.8等为可编辑参考，不套用80%/60%，不自动缩幅或延时',newJoins:joins,notChecked:['身体碰撞/自碰撞','真实负载、扭矩、跟踪误差及硬件动态限值','进入动作前的当前机器人姿态']};
 const result={fileName:payload.plan.name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')+'.motion3.json',json,motion:saved,recipe:{name:payload.plan.name,source:'部位组合_共同时间轴.motion3.json',bodyMode:'source-body-v1',reviewPolicy:'reference-warnings-v1',composition:clone(payload.plan)},validation,provenance:{method:composition.reconstruction,reviewPolicy:'reference-warnings-v1',sourcePreservation:true,composition,sources:rows.map(r=>({name:r.item.name,duration:r.item.duration,selectedCurves:r.item.ids.length})),sourceMissing:G.IDS.filter(id=>!rows.some(r=>r.item.ids.includes(id))),warnings:validation.sourceWarnings.map(w=>w.message),amplitude:G.IDS.map((id,k)=>({id,requestedGain:1,effectiveGain:scales[k],rangeShrink:scales[k]})),headRetargeting:{tiltScale:scales[5],liftBlend:0},requestedTempo:1,actualCoreTempo:1,retimeFactor:1,actualEntryTransition:0,actualExitTransition:0,options:c.options,sourceContract:{mode:'preserve-source-segments-v1',wholeMotionC2Required:false,newJoinsC2Required:true}}};
 if(withEyes){const eye=rows.find(r=>r.group==='eyes');result.provenance.eyeMotion={policy:'eye-curves-v1',mode:'part',sourceName:eye?.item.name||'',ids:eye?.item.ids||[],amplitude:eye?.amplitude,tempo:eye?.tempo,repeat:eye?.repeat,envelopes:c.options.eyeEnvelopes,alignment:'各部位独立时钟，同时开始；短者保持末值',joinPolicy:'眼睛连接检查C0，不套用舵机角度及动态参考',status:eye?'已输出眼睛曲线':'未选择眼睛素材，未补写',...(sequence&&eye?{clips:clone(eye.clips)}:{})};}
 if(withEyes){composition.reconstruction+='；眼睛保留原参数，重复间使用有界线性C0连接';composition.timing+='；眼睛只检查新增连接的位置连续';result.provenance.sourceContract.newJoinsC2Required='肢体连接C2，眼睛连接C0';}
 if(sequence){composition.mode='不同部位同时开始；同一部位依次执行动作1、动作2，各段独立幅度、节奏与重复';composition.timing='前段播完直接进入后段；端点不连续时才插入所设时长的平滑拼接；短部位必要时停稳后保持末姿态';result.provenance.sources=rows.flatMap(r=>r.materials.map(m=>({name:m.name,duration:m.duration,selectedCurves:m.ids.length})));result.provenance.method=composition.reconstruction;}
 validation.composition={pass:true,requestedDurationPreserved:true,sourceCurvesPreserved:!changes.length,dynamicsAreAdvisory:true,newJoinsC2:true,...(withEyes?{newEyeJoinsC0:true}:{}),...(sequence?{sequentialClips:true}:{}),realHardwareValidated:false};return{result,assembled,payload:clone(payload)};
}
root.MigoPartNative={run,bridge,layout,preview};if(node)module.exports=root.MigoPartNative;
})(typeof globalThis!=='undefined'?globalThis:this);
