'use strict';

const PITCH='ParamAngleY';
const POLICY='continuous-physical-waypoints-1';
const KNOT='pitch_calibration_knot';
const EPS=1e-9;
const sign=x=>Math.abs(x)>EPS?Math.sign(x):0;

function pitchGain(config,polarity){
 const n=config.neck_platform;
 return (polarity<0?n.pitch_limit_neg_deg:n.pitch_limit_pos_deg)/n.input_max_pitch;
}

function motionPosition(id,q,config){
 return id===PITCH?q*pitchGain(config,sign(q)):q;
}

// Velocities are in the same space used for interpolation: physical degrees
// for mapped pitch, input units for linearly mapped axes.
function states(track,frozen,config){
 const points=track.generated.points;
 const flow=points.map((_,i)=>frozen?.[i]?structuredClone(frozen[i]):{continuous:true,from:{},to:{}});
 const velocity=(point,state,id)=>point[state]?.[id]??0;
 for(let i=0;i+1<points.length;i++){
  const a=points[i],b=points[i+1],left=flow[i],right=flow[i+1];
  if(a.hold_s>EPS)continue;
  for(const id of track.channels){
   if(!left.continuous&&!right.continuous)continue;
   const measured=point=>motionPosition(id,point,config);
   const x=measured(a.from[id][0]),y=measured(a.full_target[id][0]),z=measured(b.full_target[id][0]);
   const sameDirection=sign(y-x)&&sign(y-x)===sign(z-y);
   const v=frozen?.[i]?velocity(left,'to',id):frozen?.[i+1]?velocity(right,'from',id):sameDirection?
    sign(y-x)*.6*Math.min(Math.abs(y-x)/a.move_s,Math.abs(z-y)/b.move_s):0;
   if(!frozen?.[i]&&v)left.to[id]=v;
   if(!frozen?.[i+1]&&v)right.from[id]=v;
  }
 }
 return flow;
}

function split(controls,u){
 const p=controls.slice(),left=[p[0]],right=[p[3]];
 for(let n=3;n>0;n--){
  for(let k=0;k<n;k++)p[k]+=(p[k+1]-p[k])*u;
  left.push(p[0]);
  right.unshift(p[n-1]);
 }
 return [left,right];
}

function root(y){
 let lo=0,hi=1;
 for(let i=0;i<53;i++){
  const u=(lo+hi)/2,value=split(y,u)[0][3];
  if(value===0)return u;
  if(Math.sign(value)===Math.sign(y[0]))lo=u;else hi=u;
 }
 return (lo+hi)/2;
}

function splitAtPitchZero(x,y){
 const u=root(y),[xl,xr]=split(x,u),[yl,yr]=split(y,u);
 yl[3]=yr[0]=0;
 return [[xl,yl],[xr,yr]];
}

function encode(id,start,target,moveStart,seconds,fromSpeed,toSpeed,{N,config}){
 const from=[motionPosition(id,start,config),fromSpeed,0];
 const to=[motionPosition(id,target,config),toSpeed,0];
 const source=N.bridge(from,to,moveStart,seconds);
 const pieces=[],knots=[];
 const direction=sign(to[0]-from[0]);
 const controlTolerance=1e-8*Math.max(1,Math.abs(from[0]),Math.abs(to[0]));
 function add(x,y){
  const side=sign(y[0])||sign(y[3])||1;
  const gain=id===PITCH?pitchGain(config,side):1;
  pieces.push(1,x[1],y[1]/gain,x[2],y[2]/gain,x[3],y[3]/gain);
 }
 let x0=moveStart,y0=from[0];
 for(let i=0;i<source.length;i+=7){
  const x=[x0,source[i+1],source[i+3],source[i+5]],y=[y0,source[i+2],source[i+4],source[i+6]];
  if(!direction&&y.some(v=>Math.abs(v-y[0])>controlTolerance)||
     direction&&y.slice(1).some((v,j)=>direction*(v-y[j])< -controlTolerance))return null;
  if(id===PITCH&&y[0]*y[3]<0){
   const [[xl,yl],[xr,yr]]=splitAtPitchZero(x,y);
   add(xl,yl);add(xr,yr);knots.push(xl[3]);
  }else{
   if(id===PITCH&&i>0&&y[0]===0&&from[0]*to[0]<0)knots.push(x0);
   add(x,y);
  }
  x0=x[3];y0=y[3];
 }
 return {pieces,knots};
}

// This is a permitted change of input derivative only at the existing
// piecewise-linear calibration knot. The mapped position and derivatives
// must agree from both sides; arbitrary input discontinuities still fail.
function isCompensatedPitchKnot(left,right,config){
 const [ql,vl,al]=left,[qr,vr,ar]=right;
 const direction=sign(vl);
 if(Math.abs(ql)>1e-7||Math.abs(qr)>1e-7||!direction||direction!==sign(vr))return false;
 const gl=pitchGain(config,-direction),gr=pitchGain(config,direction);
 return Math.abs(vl*gl-vr*gr)<=1e-5&&Math.abs(al*gl-ar*gr)<=1e-3;
}

module.exports={PITCH,POLICY,KNOT,pitchGain,splitAtPitchZero,states,encode,isCompensatedPitchKnot};
