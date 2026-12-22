/* Sparse generation from source key poses. No fixed-rate resampling. */
(function(root){
'use strict';
const M=typeof module!=='undefined'&&module.exports?require('./math.js'):root.MotionMath;
const O=typeof module!=='undefined'&&module.exports?require('./motion-output.js'):root.MotionOutput;
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x)),value=(p,u)=>p.reduceRight((s,x)=>s*u+x,0);
const time=t=>Number(t.toFixed(12));
function basis(U,t){let n=U.slice(0,-1).map((x,i)=>t>=x&&t<U[i+1]?1:0),d=n.map(()=>0),dd=d.slice();if(t===U.at(-1)){n.fill(0);for(let i=U.length-2;i>=0;i--)if(U[i]<t){n[i]=1;break;}}for(let p=1;p<=3;p++){const nn=[],nd=[],na=[];for(let i=0;i<n.length-1;i++){const l=U[i+p]-U[i],r=U[i+p+1]-U[i+1];nn.push((l?(t-U[i])/l*n[i]:0)+(r?(U[i+p+1]-t)/r*n[i+1]:0));nd.push((l?p/l*n[i]:0)-(r?p/r*n[i+1]:0));na.push((l?p/l*d[i]:0)-(r?p/r*d[i+1]:0));}n=nn;d=nd;dd=na;}return[n,d,dd];}
function solve(A,b){const n=b.length;if(!n)return[];A=A.map((r,i)=>[...r,b[i]]);for(let j=0;j<n;j++){let best=j;for(let i=j+1;i<n;i++)if(Math.abs(A[i][j])>Math.abs(A[best][j]))best=i;[A[j],A[best]]=[A[best],A[j]];if(Math.abs(A[j][j])<1e-13)throw Error('关键姿态过密，无法稳定插值');for(let i=j+1;i<n;i++){const r=A[i][j]/A[j][j];for(let k=j;k<=n;k++)A[i][k]-=r*A[j][k];}}const out=Array(n);for(let i=n-1;i>=0;i--){let s=A[i][n];for(let j=i+1;j<n;j++)s-=A[i][j]*out[j];out[i]=s/A[i][i];}return out;}
function run(poses,branch=0,clock=time){
  const start=poses[0],end=poses.at(-1),knots=poses.map(p=>p.t);if(poses.length===2)knots.push(clock(start.t+(end.t-start.t)/3),clock(start.t+2*(end.t-start.t)/3));else knots.push(clock((poses[0].t+poses[1].t)/2),clock((poses.at(-2).t+end.t)/2));knots.sort((a,b)=>a-b);
  const U=[...Array(4).fill(start.t),...knots.slice(1,-1),...Array(4).fill(end.t)],count=U.length-4,A=[],rhs=[];
  for(const p of poses.slice(1,-1)){const b=basis(U,p.t)[0];A.push(b.slice(3,count-3));rhs.push(p.q-b.slice(0,3).reduce((s,x)=>s+x*start.q,0)-b.slice(count-3).reduce((s,x)=>s+x*end.q,0));}
  const x=solve(A,rhs),controls=Array.from({length:count},(_,i)=>i<3?start.q:i>=count-3?end.q:x[i-3]);
  // A pitch branch crossing creates a gain discontinuity. Use a monotone C2 transition fallback.
  if(branch&&controls.some(q=>q*branch< -1e-10)&&poses.length>2)return poses.slice(1).flatMap((p,i)=>run([poses[i],p],branch,clock));
  const at=t=>{const B=basis(U,t);return B.map(b=>b.reduce((s,v,i)=>s+v*controls[i],0));};
  return knots.slice(1).map((t1,i)=>{const t0=knots[i],h=t1-t0,a=at(t0),b=at(t1),v=[a[0],a[0]+a[1]*h/3,b[0]-b[1]*h/3,b[0]];if(branch)for(let j=0;j<4;j++)if(Math.abs(v[j])<1e-11)v[j]=0;return{t0,t1,h,b:v,type:1};});
}
function interpolate(poses,branch=0,clock=time){
  // Remove only interior points of truly flat runs. Their start/end times remain.
  const p=[];for(const q of poses){if(p.length&&Math.abs(q.t-p.at(-1).t)<1e-10){if(Math.abs(q.q-p.at(-1).q)>1e-8)throw Error('关键姿态时刻过近且数值不同，无法安全合并');p[p.length-1]=q;continue;}p.push(q);while(p.length>=3&&Math.abs(p.at(-3).q-p.at(-2).q)<1e-12&&Math.abs(p.at(-2).q-p.at(-1).q)<1e-12)p.splice(p.length-2,1);}
  const out=[];let i=0;while(i<p.length-1){if(Math.abs(p[i+1].q-p[i].q)<1e-12){const a=p[i],b=p[i+1];out.push({t0:a.t,t1:b.t,h:b.t-a.t,b:Array(4).fill(a.q),type:0});i++;continue;}
    let j=i+1;while(j<p.length-1&&Math.abs(p[j+1].q-p[j].q)>=1e-12&&!(branch&&Math.abs(p[j].q)<1e-12))j++;out.push(...run(p.slice(i,j+1),branch,clock));i=j;
  }return out;
}
function source(motion,config,ids){const p=M.prepareMotion(motion,config,{mode:'raw'}),models=ids.map(id=>p.models.find(m=>m.id===id));if(!models.some(Boolean))throw Error('源动作没有指定8参数中的任何一个');return{duration:p.duration,missing:ids.filter((_,k)=>!models[k]),warnings:p.warnings,keys:models.map(m=>{if(!m)return[0,1];const times=[0,p.duration,m.start,m.end];for(const s of m.curve.pieces){times.push(s.t0,s.t1);for(const u of M.roots(s.dy))times.push(value(s.t,u));}return[...new Set(times.map(t=>clamp(t/p.duration,0,1)))].sort((a,b)=>a-b);}),at(u,neutral){return models.map((m,k)=>m?M.evaluate(m,clamp(u,0,1)*p.duration,1)[0]:neutral[k]);},segments:models.reduce((s,m)=>s+(m?.curve.pieces.length||0),0),curveCount:models.filter(Boolean).length};}
function motionFrom(pieces,ids,T){const Curves=ids.map((Id,k)=>{const a=[0,pieces[k][0].b[0]];for(const p of pieces[k])if(p.type===0)a.push(0,p.t1,p.b[3]);else a.push(1,p.t0+p.h/3,p.b[1],p.t0+2*p.h/3,p.b[2],p.t1,p.b[3]);return{Target:'Parameter',Id,Segments:a};}),segments=pieces.reduce((s,p)=>s+p.length,0),points=ids.length+pieces.flat().reduce((s,p)=>s+(p.type===0?1:3),0);return{Version:3,Meta:{Duration:T,Fps:30,Loop:false,AreBeziersRestricted:true,CurveCount:ids.length,TotalSegmentCount:segments,TotalPointCount:points,UserDataCount:0,TotalUserDataSize:0},Curves,UserData:[]};}
function extrema(p){const b=p.b,y=[b[0],3*(b[1]-b[0]),3*(b[0]-2*b[1]+b[2]),-b[0]+3*b[1]-3*b[2]+b[3]],dy=y.slice(1).map((x,i)=>x*(i+1)),a=[0,1,...M.roots(dy)].map(u=>value(y,u));return[Math.min(...a),Math.max(...a)];}
function combine(a,b,wa,wb){const times=[...new Set([0,...a.map(p=>p.t1),...b.map(p=>p.t1)])].sort((a,b)=>a-b);let i=0,j=0;return times.slice(1).map((t1,k)=>{const t0=times[k],mid=(t0+t1)/2;while(i<a.length-1&&mid>a[i].t1)i++;while(j<b.length-1&&mid>b[j].t1)j++;const x=O.section(a[i],t0,t1),y=O.section(b[j],t0,t1);return{t0,t1,h:t1-t0,b:x.map((v,z)=>wa*v+wb*y[z]),type:1};});}
function prepareLegacy(sources,config,r,c,ids){
  const named=sources.find(s=>s.name===r.source);if(!named)throw Error('缺少源动作：'+r.source);const a=source(named.motion,config,ids),other=r.mix>0?sources.find(s=>s.name===r.secondary):null;if(r.mix>0&&!other)throw Error('缺少混合源动作：'+r.secondary);const b=other?source(other.motion,config,ids):null;
  const warp=u=>u+r.warp*Math.sin(2*Math.PI*u)/(2*Math.PI),inverse=w=>{let lo=0,hi=1;for(let i=0;i<52;i++){const m=(lo+hi)/2;if(warp(m)<w)lo=m;else hi=m;}return w===0?0:w===1?1:(lo+hi)/2;},at=u=>{const q=a.at(warp(u),c.neutral);if(b){const z=b.at(warp(u),c.neutral);q.forEach((v,k)=>q[k]=(1-r.mix)*v+r.mix*z[k]);}return q;};
  const phases=ids.map((_,k)=>[...new Set([...a.keys[k],...(b?.keys[k]||[]),0,1].map(inverse))].sort((a,b)=>a-b)),pitchMin=Math.min(0,...phases[5].map(u=>at(u)[5])),gains=[r.upper,r.lower,r.upper,r.lower,r.yaw,r.pitch,r.roll,r.lift],coreDuration=a.duration/r.tempo,entry=time(c.options.transitionDuration),bridge=c.options.repeatBridgeDuration,T=time(2*entry+r.repeat*coreDuration+(r.repeat-1)*bridge),desired=[];
  const pieces=ids.map((id,k)=>{const poses=[{t:0,q:c.neutral[k]}];for(let repeat=0;repeat<r.repeat;repeat++){const start=entry+repeat*(coreDuration+bridge);for(const u of phases[k]){const q=at(u)[k],v=k===5?r.pitchSign*(q-pitchMin)*gains[k]:c.neutral[k]+(q-c.neutral[k])*gains[k];poses.push({t:time(start+u*coreDuration),q:v});}}poses.push({t:T,q:c.neutral[k]});desired.push(poses);return interpolate(poses,k===5?r.pitchSign:0);});
  return{pieces,desired,T,entry,pitchMin,gains,sourceInfo:[{name:r.source,duration:a.duration,weight:b?1-r.mix:1,selectedCurves:a.curveCount,selectedSegments:a.segments},...(b?[{name:r.secondary,duration:b.duration,weight:r.mix,selectedCurves:b.curveCount,selectedSegments:b.segments}]:[])],missing:[...new Set([...a.missing,...(b?.missing||[])])],warnings:[...a.warnings,...(b?.warnings||[])]};
}
// Each material keeps its own clock. Reconstruct C2 curves before blending so
// the completed material really stays constant while the other still moves.
function prepareIndependent(sources,config,r,c,ids){
  const requested=[{slot:'a',name:r.source,weight:1-r.mix},{slot:'b',name:r.secondary,weight:r.mix}].filter(x=>x.weight>0);
  const tracks=requested.map(row=>{
    const named=sources.find(s=>s.name===row.name);if(!named)throw Error('缺少源动作：'+row.name);
    const s=source(named.motion,config,ids),controls=r.sourceControls[row.slot],duration=s.duration/(controls.tempo*r.tempo);
    if(!Number.isFinite(duration)||duration<=0)throw Error('素材播放时长无效');
    const warp=u=>u+controls.warp*Math.sin(2*Math.PI*u)/(2*Math.PI),inverse=w=>{let lo=0,hi=1;for(let i=0;i<52;i++){const m=(lo+hi)/2;if(warp(m)<w)lo=m;else hi=m;}return w===0?0:w===1?1:(lo+hi)/2;};
    const gains=[controls.upper,controls.lower,controls.upper,controls.lower,controls.yaw,controls.pitch,controls.roll,controls.lift];
    const poses=ids.map((_,k)=>s.keys[k].map(u=>({t:time(inverse(u)*duration),q:c.neutral[k]+gains[k]*(s.at(u,c.neutral)[k]-c.neutral[k])})));
    const curves=poses.map(points=>interpolate(points));
    return{...row,s,controls,gains,duration:time(duration),poses,curves};
  });
  // Algebraically identical half/third knots can differ by 1e-12 after independent
  // clocks. Share their clock values and solve the splines again; do not stretch
  // already-built segments, which would disturb derivative continuity.
  const candidates=tracks.flatMap(t=>t.curves.flatMap(curve=>curve.flatMap(p=>[p.t0,p.t1]))).sort((a,b)=>a-b),canonical=[];
  for(const t of candidates)if(!canonical.length||t-canonical.at(-1)>1e-9)canonical.push(t);
  const clock=t=>{let lo=0,hi=canonical.length;while(lo<hi){const mid=(lo+hi)>>1;if(canonical[mid]<t)lo=mid+1;else hi=mid;}const near=[canonical[lo],canonical[lo-1]].filter(Number.isFinite).sort((a,b)=>Math.abs(a-t)-Math.abs(b-t))[0];return Math.abs(near-t)<=1e-9?near:time(t);};
  for(const track of tracks){track.clockSnapSeconds=0;const snap=t=>{const q=clock(t);track.clockSnapSeconds=Math.max(track.clockSnapSeconds,Math.abs(q-t));return q;};track.duration=snap(track.duration);track.curves=track.poses.map(points=>interpolate(points.map(p=>({...p,t:snap(p.t)})),0,clock));}
  const coreDuration=Math.max(...tracks.map(t=>t.duration)),entry=time(c.options.transitionDuration),bridge=c.options.repeatBridgeDuration;
  const T=time(2*entry+r.repeat*coreDuration+(r.repeat-1)*bridge);
  if(!Number.isFinite(T)||T<=0||T>c.options.maxDuration)throw Error('按素材独立节奏计算的时长超过生成范围，请提高节奏倍数或减少重复次数');
  for(const track of tracks)if(coreDuration-track.duration>1e-10)track.curves.forEach(curve=>{const q=curve.at(-1).b[3];curve.push({t0:track.duration,t1:coreDuration,h:coreDuration-track.duration,b:Array(4).fill(q),type:0});});
  const core=ids.map((_,k)=>tracks.length===1?tracks[0].curves[k].map(p=>({...p,b:p.b.slice()})):combine(tracks[0].curves[k],tracks[1].curves[k],tracks[0].weight,tracks[1].weight));
  // Keep one output pitch branch; this also keeps the unequal positive/negative
  // servo gains from introducing a derivative jump at a branch crossing.
  const pitchMin=Math.min(0,...core[5].flatMap(p=>p.b));
  const gains=[r.upper,r.lower,r.upper,r.lower,r.yaw,r.pitch,r.roll,r.lift];
  core.forEach((curve,k)=>curve.forEach(p=>{p.b=p.b.map(q=>k===5?r.pitchSign*(q-pitchMin)*gains[k]:c.neutral[k]+gains[k]*(q-c.neutral[k]));}));
  const pieces=ids.map((_,k)=>{
    const first=core[k][0].b[0],last=core[k].at(-1).b[3],branch=k===5?r.pitchSign:0;
    const result=interpolate([{t:0,q:c.neutral[k]},{t:entry,q:first}],branch);
    for(let n=0;n<r.repeat;n++){
      const start=time(entry+n*(coreDuration+bridge));
      if(n){if(bridge>0)result.push(...interpolate([{t:time(start-bridge),q:last},{t:start,q:first}],branch));else if(Math.abs(last-first)>1e-8)throw Error('重复动作需要非零连接过渡');}
      result.push(...core[k].map(p=>({...p,t0:time(p.t0+start),t1:time(p.t1+start),b:p.b.slice()})));
    }
    result.push(...interpolate([{t:time(T-entry),q:last},{t:T,q:c.neutral[k]}],branch));return result;
  });
  const desired=pieces.map(curve=>[{t:curve[0].t0,q:curve[0].b[0]},...curve.map(p=>({t:p.t1,q:p.b[3]}))]);
  const materials=tracks.map(t=>({slot:t.slot,name:t.name,weight:t.weight,sourceDuration:t.s.duration,requestedTempo:t.controls.tempo,playbackDuration:t.duration,holdDuration:time(coreDuration-t.duration),gains:t.gains,warp:t.controls.warp,clockSnapSeconds:t.clockSnapSeconds}));
  return{pieces,desired,T,entry,pitchMin,gains,timing:{mode:'independent-hold-v1',start:'simultaneous',completion:'hold-last-pose',outputTempo:r.tempo,coreDuration,materials},sourceInfo:tracks.map(t=>({name:t.name,slot:t.slot,duration:t.s.duration,weight:t.weight,selectedCurves:t.s.curveCount,selectedSegments:t.s.segments})),missing:[...new Set(tracks.flatMap(t=>t.s.missing))],warnings:tracks.flatMap(t=>t.s.warnings)};
}
function build(sources,config,r,c,ids){
  const state=r.timingMode==='independent-hold-v1'?prepareIndependent(sources,config,r,c,ids):prepareLegacy(sources,config,r,c,ids);
  const {pieces,desired,T,entry,pitchMin,gains}=state;
  const amplitude=ids.map((id,k)=>{const range=pieces[k].map(extrema),lo=Math.min(...range.map(x=>x[0])),hi=Math.max(...range.map(x=>x[1])),neutral=c.neutral[k],bounds=c.ranges[k].slice();if(k===4){bounds[0]=Math.max(bounds[0],c.limits[7].range[0]*c.n.input_max_yaw/c.n.yaw_limit_deg);bounds[1]=Math.min(bounds[1],c.limits[7].range[1]*c.n.input_max_yaw/c.n.yaw_limit_deg);}let shrink=1;if(hi>neutral)shrink=Math.min(shrink,(bounds[1]-neutral)*c.options.inputUsage/(hi-neutral));if(lo<neutral)shrink=Math.min(shrink,(bounds[0]-neutral)*c.options.inputUsage/(lo-neutral));shrink=clamp(shrink,0,1);pieces[k].forEach(p=>p.b=p.b.map(q=>neutral+shrink*(q-neutral)));return{id,requestedGain:gains[k],rangeShrink:shrink,effectiveGain:gains[k]*shrink};});
  // Ensure the independent lift spline stays in range without changing its rest derivatives.
  const lift=c.n.input_min_lift,centerAngle=clamp((c.n.servo_min_deg+c.n.servo_max_deg)/2,c.n.lift_min_deg,c.n.lift_max_deg),center=(centerAngle-c.liftOffset)/c.liftSlope;
  const env=interpolate([{t:0,q:0},{t:entry,q:1},{t:time(T-entry),q:1},{t:T,q:0}]),liftEnv=env.map(p=>({...p,b:p.b.map(e=>c.neutral[7]+(center-c.neutral[7])*e)}));
  // Select one global tilt scale and lift blend, preserving C2 and sparse direction curves.
  const aligned=O.aligned(O.parse(motionFrom(pieces,ids,T),ids));let polygon=[[0,0],[1,0],[1,1],[0,1]],ep=0;
  function clip(a,b,limit){const out=[];for(let i=0;i<polygon.length;i++){const p=polygon[i],q=polygon[(i+1)%polygon.length],fp=a*p[0]+b*p[1]-limit,fq=a*q[0]+b*q[1]-limit,insideP=fp<=1e-10,insideQ=fq<=1e-10;if(insideP)out.push(p);if(insideP!==insideQ){const r=fp/(fp-fq);out.push([p[0]+r*(q[0]-p[0]),p[1]+r*(q[1]-p[1])]);}}polygon=out;}
  for(let j=0;j<aligned.segments;j++){const t0=aligned.times[j],t1=aligned.times[j+1],mid=(t0+t1)/2;while(ep<env.length-1&&mid>env[ep].t1)ep++;const e=O.section(env[ep],t0,t1);for(let z=0;z<4;z++){const q=aligned.polygons.map(p=>p[j].b[z]),base=c.liftOffset+c.liftSlope*q[7],envBase=c.liftOffset+c.liftSlope*(c.neutral[7]+(center-c.neutral[7])*e[z]),delta=envBase-base,pitch=q[5]*(r.pitchSign>0?c.n.pitch_limit_pos_deg:c.n.pitch_limit_neg_deg)/c.n.input_max_pitch,roll=q[6]*c.n.roll_limit_deg/c.n.input_max_roll,margin=c.options.neckMarginDeg*e[z];for(const phi of c.n.azimuth_deg){const f=phi*Math.PI/180,d=c.n.tilt_gain*(pitch*Math.cos(f)+roll*Math.sin(f));clip(delta,d,c.n.servo_max_deg-margin-base);clip(-delta,-d,base-c.n.servo_min_deg-margin);}}}
  if(!polygon.length)throw Error('头部关键姿态无法形成合法颈部联动');const highest=Math.max(...polygon.map(p=>p[1])),chosen=polygon.filter(p=>p[1]>=highest-1e-9).sort((a,b)=>a[0]-b[0])[0],best={beta:clamp(chosen[0],0,1),scale:clamp(chosen[1],0,1)};
  for(const k of [5,6])pieces[k].forEach(p=>p.b=p.b.map(q=>q*best.scale));pieces[7]=combine(pieces[7],liftEnv,1-best.beta,best.beta);
  const motion=motionFrom(pieces,ids,T),models=M.prepareMotion(motion,config,{mode:'raw'}).models;
  const expectedPoses=[];
  const poseErrors=ids.map((id,k)=>{const model=models.find(m=>m.id===id);let error=0;const points=[];for(const p of desired[k]){let expected=c.neutral[k]+amplitude[k].rangeShrink*(p.q-c.neutral[k]);if(k===5||k===6)expected*=best.scale;if(k===7){const t=p.t;let h=env.find(e=>t>=e.t0-1e-10&&t<=e.t1+1e-10);const u=clamp((t-h.t0)/h.h,0,1),e=(1-u)**3*h.b[0]+3*(1-u)**2*u*h.b[1]+3*(1-u)*u*u*h.b[2]+u**3*h.b[3];expected=(1-best.beta)*expected+best.beta*(c.neutral[7]+(center-c.neutral[7])*e);}error=Math.max(error,Math.abs(M.evaluate(model,p.t)[0]-expected));points.push([p.t,expected]);}expectedPoses.push({id,points});return{id,keyPoseCount:desired[k].length,maxRawPoseError:error};});
  return{motion,amplitude,sourceInfo:state.sourceInfo,missing:state.missing,warnings:state.warnings,...(state.timing?{timing:state.timing}:{}),pitchInputShift:-pitchMin,head:{liftBlend:best.beta,tiltScale:best.scale},poseErrors,expectedPoses};
}
function scaleTime(motion,factor){const out={...motion,Meta:{...motion.Meta,Duration:motion.Meta.Duration*factor},Curves:motion.Curves.map(curve=>{const a=curve.Segments,b=[0,a[1]];let previous=0;for(let j=2;j<a.length;){const type=a[j],end=a[j+(type===1?5:1)]*factor;if(type===1)b.push(1,previous+(end-previous)/3,a[j+2],previous+2*(end-previous)/3,a[j+4],end,a[j+6]);else b.push(0,end,a[j+2]);previous=end;j+=type===1?7:3;}return{...curve,Segments:b};})};return out;}
const api={basis,interpolate,source,motionFrom,extrema,build,scaleTime};root.MotionKeyPose=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
