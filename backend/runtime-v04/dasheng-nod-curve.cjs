'use strict';

const POLICY='dasheng-293-nod-1210';
const SMOOTH_POLICY='dasheng-293-nod-1210-mapped-1';
const EDIT_POLICY='dasheng-293-nod-phase-timing-1';
const {PITCH,pitchGain,splitAtPitchZero}=require('./continuous-curve.cjs');
const isReference=policy=>policy===POLICY||policy===SMOOTH_POLICY;
// Time handles transcribed from the approved −15 motion3 file. Each
// segment's value handles equal its endpoints, giving zero endpoint speed.
const reference=[
 [0,.10,.20,.30],
 [.30,.4167,.5333,.65],
 [.65,.7833,.9167,1.05],
 [1.05,1.1833,1.3167,1.45],
 [1.45,1.5833,1.7167,1.85]
];
const handles=reference.map(([start,a,b,end])=>[(a-start)/(end-start),(b-start)/(end-start)]);

function phase(index,length){
 if(index<2)return index;
 if(index===length-1)return 4;
 return index%2===0?2:3;
}

function segment(phase,start,end,from,to){
 const [a,b]=handles[phase],interval=end-start;
 return [1,start+interval*a,from,start+interval*b,to,end,to];
}

function mappedSegment(phase,start,end,from,to,config){
 const original=segment(phase,start,end,from,to);
 if(from*to>=0)return {pieces:original,knot:null};
 const firstGain=pitchGain(config,from),lastGain=pitchGain(config,to);
 // Interpolate the reference time handles and mapped extrema together.
 // Each side of the split is encoded back into its native parameter domain.
 const x=[start,original[1],original[3],end],y=[from*firstGain,from*firstGain,to*lastGain,to*lastGain];
 const sides=splitAtPitchZero(x,y);
 const pieces=sides.flatMap(([t,q],i)=>{
  const gain=i===0?firstGain:lastGain;
  return [1,t[1],q[1]/gain,t[2],q[2]/gain,t[3],i===0?0:to];
 });
 return {pieces,knot:sides[0][0][3]};
}

function atRest(solution,id,time,final,tolerance){
 if(!final||!final.slice(0,3).every(Number.isFinite)||Math.abs(final[1])>=tolerance)return false;
 if(Math.abs(final[2])<tolerance)return true;
 return id===PITCH&&solution?.new_intervals?.some(interval=>interval.id===id&&
  isReference(interval.kind)&&Math.abs(interval.end_s-time)<=1e-8)===true;
}

module.exports={POLICY,SMOOTH_POLICY,EDIT_POLICY,PITCH,isReference,phase,segment,mappedSegment,atRest};
