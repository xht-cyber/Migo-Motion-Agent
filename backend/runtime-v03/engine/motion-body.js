/* Action-local generation. Playback entry from an unknown robot state belongs to ROS. */
(function(root){
'use strict';
const node=typeof module!=='undefined'&&module.exports;
const M=node?require('./math'):root.MotionMath,O=node?require('./motion-output'):root.MotionOutput,K=node?require('./keypose'):root.MotionKeyPose;
const IDS=['Param23','Param26','Param46','Param50','ParamAngleX','ParamAngleY','ParamAngleZ','ParamAngleZ2'];
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),clock=t=>Number(t.toFixed(12));
const value=(p,u)=>p.reduceRight((s,x)=>s*u+x,0);
function inspect(motion,config){
 if(motion?.Version!==3)throw Error('源动作必须使用文件夹约定的motion3 Version 3');
 const fps=motion.Meta?.Fps??30;if(!Number.isFinite(fps)||fps<=0)throw Error('源动作帧率必须大于0');
 const direct=(motion.Curves||[]).filter(c=>/^_neck_servo_/.test(c.Id));
 if(direct.length)throw Error('此素材使用显式颈部舵机曲线，当前方向幅度生成尚不支持；不能忽略颈部后当作完整素材生成');
 const prepared=M.prepareMotion(motion,config,{mode:'raw'}),models=IDS.map(id=>prepared.models.find(m=>m.id===id));
 if(!models.some(Boolean))throw Error('没有可生成的手臂或头部输入曲线');
 if(prepared.duration>120)throw Error('素材时长超过120秒');
 for(const m of models.filter(Boolean)){
  if(m.start!==0)throw Error(m.id+' 必须从文件第0秒开始');
  if((m.events||[]).some(e=>Math.abs(e.left-e.right)>2e-6))throw Error(m.id+' 存在位置跳变，不能静默改成其他动作');
 }
 return{prepared,models,fps,loop:Boolean(motion.Meta?.Loop),present:IDS.filter((_,k)=>models[k]),
  ignored:(motion.Curves||[]).filter(c=>!IDS.includes(c.Id)).map(c=>c.Id)};
}
function signedInterpolation(points){
 // Preserve pitch signs. Stop smoothly at real zero crossings instead of shifting
 // the whole motion into one branch of the asymmetric pitch-to-servo mapping.
 const out=[];let first=0;
 for(let j=1;j<points.length;j++)if(points[j].q===0||j===points.length-1){
  const part=points.slice(first,j+1);if(part.length>1){const sign=Math.sign(part.find(p=>p.q!==0)?.q||0);out.push(...K.interpolate(part,sign));}first=j;
 }
 return out;
}
function combine(a,b,wa,wb){
 const times=[...new Set([0,...a.map(p=>p.t1),...b.map(p=>p.t1)])].sort((x,y)=>x-y);let i=0,j=0;
 return times.slice(1).map((t1,k)=>{const t0=times[k],mid=(t0+t1)/2;while(i<a.length-1&&mid>a[i].t1)i++;while(j<b.length-1&&mid>b[j].t1)j++;const x=O.section(a[i],t0,t1),y=O.section(b[j],t0,t1);return{t0,t1,h:t1-t0,type:1,b:x.map((v,k)=>wa*v+wb*y[k])};});
}
function splitPitch(curve){
 const points=[];
 for(const p of curve){
  const b=p.b,polynomial=[b[0],3*(b[1]-b[0]),3*(b[0]-2*b[1]+b[2]),-b[0]+3*b[1]-3*b[2]+b[3]];
  const cuts=[0,...M.roots(polynomial),1];
  for(const u of cuts){const t=clock(p.t0+p.h*u),q=u>0&&u<1?0:value(polynomial,u);if(!points.length||t!==points.at(-1).t)points.push({t,q:Math.abs(q)<1e-10?0:q});}
 }
 // Existing C2 pieces need no rewrite unless blending introduced a sign crossing.
 if(curve.every(p=>p.b.every(q=>q>=-1e-10)||p.b.every(q=>q<=1e-10)))return curve;
 return signedInterpolation(points);
}
function build(sources,config,r,c){
 const independent=r.timingMode==='independent-hold-v1';
 const requested=[{slot:'a',name:r.source,weight:1-r.mix},{slot:'b',name:r.secondary,weight:r.mix}].filter(x=>x.weight>0);
 const names=['upper','lower','upper','lower','yaw','pitch','roll','lift'];
 let sharedDuration=null;
 const tracks=requested.map(row=>{
  const named=sources.find(s=>s.name===row.name);if(!named)throw Error('缺少源动作：'+row.name);
  const checked=inspect(named.motion,config),s=K.source(named.motion,config,IDS);
  if(sharedDuration===null)sharedDuration=s.duration/r.tempo;
  const controls=independent?r.sourceControls[row.slot]:r;
  const duration=clock(independent?s.duration/(controls.tempo*r.tempo):sharedDuration);
  const warp=controls.warp??0,inverse=w=>{if(!warp)return w;let lo=0,hi=1;for(let k=0;k<52;k++){const u=(lo+hi)/2,f=u+warp*Math.sin(2*Math.PI*u)/(2*Math.PI);if(f<w)lo=u;else hi=u;}return w===0?0:w===1?1:(lo+hi)/2;};
  const gains=names.map(k=>controls[k]??1),poses=IDS.map((id,k)=>{
   const model=checked.models[k],phases=s.keys[k].slice();
   if(k===5&&model)for(const piece of model.curve.pieces)for(const u of M.roots(piece.y))phases.push(value(piece.t,u)/s.duration);
   return [...new Set(phases)].sort((a,b)=>a-b).map(u=>{
    const original=model?M.evaluate(model,u*s.duration,1)[0]:c.neutral[k];
    const q=c.neutral[k]+gains[k]*(original-c.neutral[k]);
    return{t:clock(inverse(u)*duration),q:k===5?(Math.abs(q)<1e-9?0:q)*r.pitchSign:q};
   });
  });
  const make=(points,k)=>k===5?signedInterpolation(points):K.interpolate(points);
  return{...row,checked,s,controls,gains,duration,poses,make,curves:poses.map(make)};
 });
 // Share numerically equivalent knot times before interpolation, as in independent
 // material generation. Re-solving preserves C2; moving finished knots would not.
 const candidates=tracks.flatMap(t=>t.curves.flatMap(curve=>curve.flatMap(p=>[p.t0,p.t1]))).sort((a,b)=>a-b),times=[];
 for(const t of candidates)if(!times.length||t-times.at(-1)>1e-9)times.push(t);
 const snap=t=>{let lo=0,hi=times.length;while(lo<hi){const j=(lo+hi)>>1;if(times[j]<t)lo=j+1;else hi=j;}const a=[times[lo],times[lo-1]].filter(Number.isFinite).sort((a,b)=>Math.abs(a-t)-Math.abs(b-t))[0];return Math.abs(a-t)<=1e-9?a:clock(t);};
 for(const t of tracks){t.duration=snap(t.duration);t.curves=t.poses.map((p,k)=>t.make(p.map(p=>({...p,t:snap(p.t)})),k));}
 const coreDuration=Math.max(...tracks.map(t=>t.duration));
 for(const t of tracks)if(t.duration<coreDuration)for(const curve of t.curves){const q=curve.at(-1).b[3];curve.push({t0:t.duration,t1:coreDuration,h:coreDuration-t.duration,type:0,b:[q,q,q,q]});}
 const provided=new Set(tracks.flatMap(t=>t.checked.present));
 const core=IDS.map((id,k)=>{
  const active=tracks.filter(t=>t.checked.present.includes(id)),weight=active.reduce((s,t)=>s+t.weight,0);
  if(!active.length)return[{t0:0,t1:coreDuration,h:coreDuration,type:0,b:Array(4).fill(c.neutral[k])}];
  let curve=active[0].curves[k].map(p=>({...p,b:p.b.slice()}));
  if(active.length===2)curve=combine(active[0].curves[k],active[1].curves[k],active[0].weight/weight,active[1].weight/weight);
  return k===5?splitPitch(curve):curve;
 });
 const bridge=r.repeat>1?c.options.repeatBridgeDuration:0,T=clock(r.repeat*coreDuration+(r.repeat-1)*bridge);
 if(!(T>0)||T>c.options.maxDuration)throw Error('动作主体时长超过生成范围，请提高节奏或减少重复次数');
 const pieces=core.map((curve,k)=>{
  const result=[],first=curve[0].b[0],last=curve.at(-1).b[3];
  for(let n=0;n<r.repeat;n++){
   const start=clock(n*(coreDuration+bridge));
   if(n)result.push(...(k===5?signedInterpolation:K.interpolate)([{t:clock(start-bridge),q:last},{t:start,q:first}]));
   result.push(...curve.map(p=>({...p,t0:clock(p.t0+start),t1:clock(p.t1+start),b:p.b.slice()})));
  }return result;
 });
 // A repeated pitch bridge may cross zero: preserve signs and stop at the crossing.
 pieces[5]=splitPitch(pieces[5]);
 const desired=pieces.map(curve=>[{t:curve[0].t0,q:curve[0].b[0]},...curve.map(p=>({t:p.t1,q:p.b[3]}))]);
 const amplitude=IDS.map((id,k)=>{
  const ranges=pieces[k].map(K.extrema),lo=Math.min(...ranges.map(x=>x[0])),hi=Math.max(...ranges.map(x=>x[1]));
  const bounds=c.ranges[k].slice();if(k===4){bounds[0]=Math.max(bounds[0],c.limits[7].range[0]*c.n.input_max_yaw/c.n.yaw_limit_deg);bounds[1]=Math.min(bounds[1],c.limits[7].range[1]*c.n.input_max_yaw/c.n.yaw_limit_deg);}
  let shrink=1;
  if(lo<bounds[0]-1e-9||hi>bounds[1]+1e-9){if(hi>c.neutral[k])shrink=Math.min(shrink,(bounds[1]-c.neutral[k])*c.options.inputUsage/(hi-c.neutral[k]));if(lo<c.neutral[k])shrink=Math.min(shrink,(bounds[0]-c.neutral[k])*c.options.inputUsage/(lo-c.neutral[k]));}
  shrink=clamp(shrink,0,1);for(const p of pieces[k])p.b=p.b.map(q=>c.neutral[k]+shrink*(q-c.neutral[k]));
  return{id,requestedGain:tracks.length===1?tracks[0].gains[k]:1,rangeShrink:shrink,effectiveGain:(tracks.length===1?tracks[0].gains[k]:1)*shrink};
 });
 const beforeHead=K.motionFrom(pieces,IDS,T),aligned=O.aligned(O.parse(beforeHead,IDS));
 const n=c.n,centerAngle=(n.servo_min_deg+n.servo_max_deg)/2,center=(centerAngle-c.liftOffset)/c.liftSlope;
 let polygon=[[0,0],[1,0],[1,1],[0,1]],needsHeadCorrection=false;
 function clip(a,b,limit){const out=[];for(let i=0;i<polygon.length;i++){const p=polygon[i],q=polygon[(i+1)%polygon.length],fp=a*p[0]+b*p[1]-limit,fq=a*q[0]+b*q[1]-limit,ip=fp<=1e-10,iq=fq<=1e-10;if(ip)out.push(p);if(ip!==iq){const w=fp/(fp-fq);out.push([p[0]+w*(q[0]-p[0]),p[1]+w*(q[1]-p[1])]);}}polygon=out;}
 for(let seg=0;seg<aligned.segments;seg++)for(let j=0;j<4;j++){
  const q=aligned.polygons.map(p=>p[seg].b[j]),base=c.liftOffset+c.liftSlope*q[7],delta=centerAngle-base;
  const pitch=q[5]*(q[5]>=0?n.pitch_limit_pos_deg:n.pitch_limit_neg_deg)/n.input_max_pitch,roll=q[6]*n.roll_limit_deg/n.input_max_roll;
  for(const phi of n.azimuth_deg){const f=phi*Math.PI/180,d=n.tilt_gain*(pitch*Math.cos(f)+roll*Math.sin(f));
   if(base+d<n.servo_min_deg-1e-9||base+d>n.servo_max_deg+1e-9)needsHeadCorrection=true;
   const margin=(Math.abs(pitch)+Math.abs(roll)>1e-9)?c.options.neckMarginDeg:0;
   clip(delta,d,n.servo_max_deg-margin-base);clip(-delta,-d,base-n.servo_min_deg-margin);
  }
 }
 let head={liftBlend:0,tiltScale:1};
 if(needsHeadCorrection){
  if(!polygon.length)throw Error('头部曲线无法形成合法颈部联动');
  const highest=Math.max(...polygon.map(p=>p[1])),chosen=polygon.filter(p=>p[1]>=highest-1e-9).sort((a,b)=>a[0]-b[0])[0];head={liftBlend:clamp(chosen[0],0,1),tiltScale:clamp(chosen[1],0,1)};
  for(const k of [5,6])for(const p of pieces[k])p.b=p.b.map(q=>q*head.tiltScale);
  for(const p of pieces[7])p.b=p.b.map(q=>(1-head.liftBlend)*q+head.liftBlend*center);
  if(head.liftBlend>0)provided.add(IDS[7]);
 }
 const full=K.motionFrom(pieces,IDS,T),expectedPoses=desired.map((points,k)=>({id:IDS[k],points:points.map(p=>{
  let q=c.neutral[k]+amplitude[k].rangeShrink*(p.q-c.neutral[k]);if(k===5||k===6)q*=head.tiltScale;if(k===7)q=(1-head.liftBlend)*q+head.liftBlend*center;return[p.t,q];
 })}));
 const outIds=IDS.filter(id=>provided.has(id)),motion={...full,Meta:{...full.Meta,Fps:Math.max(...tracks.map(t=>t.checked.fps)),Loop:tracks.every(t=>t.checked.loop)},Curves:full.Curves.filter(c=>provided.has(c.Id))};
 motion.Meta.CurveCount=outIds.length;motion.Meta.TotalSegmentCount=motion.Curves.reduce((s,c)=>s+pieces[IDS.indexOf(c.Id)].length,0);motion.Meta.TotalPointCount=outIds.length+outIds.flatMap(id=>pieces[IDS.indexOf(id)]).reduce((s,p)=>s+(p.type===0?1:3),0);
 const materials=tracks.map(t=>({slot:t.slot,name:t.name,weight:t.weight,requestedTempo:independent?t.controls.tempo:1,playbackDuration:t.duration,holdDuration:coreDuration-t.duration,gains:t.gains,sourceDuration:t.s.duration}));
 return{motion,outputIds:outIds,expectedPoses:expectedPoses.filter(p=>provided.has(p.id)),amplitude,head,pitchInputShift:0,
  sourceInfo:tracks.map(t=>({name:t.name,duration:t.s.duration,weight:t.weight,selectedCurves:t.s.curveCount,selectedSegments:t.s.segments})),
  missing:IDS.filter(id=>!provided.has(id)),warnings:tracks.flatMap(t=>[...t.s.warnings,...(t.checked.ignored.length?['素材'+t.name+'中的眼睛、身体或其他非手臂/头部通道未参与生成：'+t.checked.ignored.join('、')]:[])]),
  timing:{mode:independent?'independent-hold-v1':'normalized-progress-body-v1',start:'simultaneous',completion:'hold-last-pose',coreDuration,entryDuration:0,exitDuration:0,repeatBridgeDuration:bridge,outputTempo:r.tempo,materials},
  sourceContract:{mode:'source-body-v1',sourceFrameRates:tracks.map(t=>({name:t.name,fps:t.checked.fps,loop:t.checked.loop})),outputFrameRate:motion.Meta.Fps,loopPolicy:'单素材沿用Loop；混合仅在全部素材Loop=true时循环',outputIds:outIds,addedInputs:outIds.filter(id=>!tracks.some(t=>t.checked.present.includes(id))),boundaryPolicy:'保留生成后的动作首末姿态，不添加跨动作进入或归位段',pitchPolicy:r.pitchSign===1?'保留原俯仰正负方向':'相对原俯仰方向镜像'}};
}
const api={inspect,build};root.MotionBody=api;if(node)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
