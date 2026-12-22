'use strict';
const C=require('./runtime-v04/core.cjs'),M=C.M,K=require('../public/preview-assets/body-kinematics.js');
// Canonical parametric polynomial pieces, including the time polynomial. This
// compares the actual q(t) path under affine event retiming, not plan metadata.
const choose=(n,k)=>{let a=1;for(let i=1;i<=k;i++)a=a*(n-i+1)/i;return a;};
function compose(p,a,b){return p.map((_,k)=>p.reduce((v,c,n)=>n<k?v:v+c*choose(n,k)*a**(n-k)*b**k,0));}
function pieces(m,lo,hi){const cm=M.clipModel(m,lo,hi),duration=hi-lo;return cm.segs.filter(s=>s.t1-s.t0>1e-9).map(s=>{const t=compose(s.t,s.a,s.b-s.a);t[0]-=lo;return{t:t.map(x=>x/duration),q:compose(s.y,s.a,s.b-s.a)};});}
function shape(a,lo,hi,b,bl,bh){if(hi-lo<=1e-8||bh-bl<=1e-8)return false;const x=pieces(a,lo,hi),y=pieces(b,bl,bh);return x.length===y.length&&x.every((p,i)=>['t','q'].every(k=>Math.max(p[k].length,y[i][k].length)>=0&&Array.from({length:Math.max(p[k].length,y[i][k].length)},(_,n)=>Math.abs((p[k][n]||0)-(y[i][k][n]||0))).every(d=>d<1e-7)));}
// A conservative interval certificate in the frozen skinning model. The bound
// follows rigid-rotation operator norm <= angular displacement, translation
// distance, and the triangle inequality. If subdivision cannot certify, return
// insufficient, never a sample-only PASS. This is not a physical collision proof.
function outside(ms,d,part,region,lo,hi,inside=false){const hand=part==='left_arm'?'left_hand':'right_hand',key=(part==='left_arm'?'left_':'right_')+region,R=Math.max(...Object.values(d.tasks).map(x=>Math.hypot(...x.point_m)),...Object.values(d.regions).map(x=>Math.hypot(...x.anchor.point_m)))+2*d.controls.reduce((v,c)=>v+Math.hypot(...c.pivot)*(d.scale??d.frame.source_scale),0)+2*d.mapping.lift_travel_m,at=t=>Object.fromEntries(ms.map(m=>[m.id,M.evaluate(m,t,-1)[0]]));let cells=0,maxDepth=0,margin=Infinity,uncertain=null,violation=null;
function cell(a,b,depth){cells++;maxDepth=Math.max(depth,maxDepth);const mid=(a+b)/2,q=at(mid),s=K.state(d,q),reg=s.regions[key],obs=K.measure(s.tasks[hand],reg);if(inside?!obs.inside:obs.inside){violation={time_s:mid,measurement:obs};return false;}if(b-a<1e-9){margin=Math.min(margin,obs.region_error_m);return true;}let angle=0,lift=0;for(const m of ms){const r=M.analyzeModel(M.clipModel(m,a,b)),delta=Math.max(Math.abs(r.min-q[m.id]),Math.abs(r.max-q[m.id]));if(m.id==='ParamAngleZ2')lift=delta*d.mapping.lift_travel_m;else{const gain=d.mapping.arms[m.id]?Math.abs(d.mapping.arm_delta_per_input):m.id==='ParamAngleX'?Math.abs(d.mapping.yaw_per_input):m.id==='ParamAngleY'?Math.max(Math.abs(d.mapping.pitch_positive_gain),Math.abs(d.mapping.pitch_negative_gain)):Math.abs(d.mapping.roll_preview_gain);angle+=delta*gain*Math.PI/180;}}const bound=4*R*angle+2*lift,separation=inside?Math.min(obs.gap_m-reg.gap_min_m,reg.gap_max_m-obs.gap_m,reg.half_u_m-Math.abs(obs.u_m),reg.half_v_m-Math.abs(obs.v_m)):Math.max(reg.gap_min_m-obs.gap_m,obs.gap_m-reg.gap_max_m,Math.abs(obs.u_m)-reg.half_u_m,Math.abs(obs.v_m)-reg.half_v_m);if(separation>bound+1e-6){margin=Math.min(margin,separation-bound);return true;}if(depth>=16||cells>20000){uncertain={interval_s:[a,b],separation_m:separation,bound_m:bound};return false;}return cell(a,mid,depth+1)&&cell(mid,b,depth+1);}
const ok=cell(lo,hi,0);return{status:ok?'satisfied':violation?'violated':'insufficient',method:'conservative_FK_rotation_translation_interval_bound_1',region:key,cells,max_depth:maxDepth,certified_min_separation_m:ok?margin:null,violation,uncertain,condition:inside?'inside':'outside',scope:'Frozen software geometry only; no physical calibration/contact/collision certification'};}
// A cycle is an observed excursion from the subject-window start to a distinct
// extremum and back to that same start. Approach, final hold and return-to-idle
// are outside arrival→end, so they cannot be mistaken for body repetitions.
function roundTrips(model,lo,hi,{positionTolerance=1e-6,timeTolerance=1e-7}={}){
 if(!model||!Number.isFinite(lo)||!Number.isFinite(hi)||hi<=lo+timeTolerance)return{status:'insufficient',reason:'missing_model_or_empty_subject_window',interval_s:[lo,hi]};
 const value=t=>M.evaluate(model,t,-1)[0],base=value(lo),analysis=M.analyzeModel(M.clipModel(model,lo,hi)),excursion=analysis.max-analysis.min;
 if(excursion<=positionTolerance)return{status:'measured',count:0,interval_s:[lo,hi],baseline:base,excursion,complete_roundtrips:[],partial_return:false,method:'polynomial_return_to_subject_start_1'};
 if(Math.min(Math.abs(base-analysis.min),Math.abs(base-analysis.max))>positionTolerance)return{status:'insufficient',reason:'subject_start_not_an_observed_extremum_cycle_phase_ambiguous',interval_s:[lo,hi],baseline:base,min:analysis.min,max:analysis.max};
 const val=(p,u)=>p.reduceRight((a,n)=>a*u+n,0),unique=a=>[...new Set(a.map(x=>+x.toFixed(10)))].sort((a,b)=>a-b),critical=[lo,hi],returns=[lo];
 for(const s of model.segs){for(const t of [s.t0,s.t1,...M.roots(s.dy,s.a,s.b).map(u=>val(s.t,u))])if(t>lo+timeTolerance&&t<hi-timeTolerance)critical.push(t);const polynomial=s.y.slice();polynomial[0]-=base;for(const u of M.roots(polynomial,s.a,s.b)){const t=val(s.t,u);if(t>lo+timeTolerance&&t<hi-timeTolerance)returns.push(t);}}
 for(const t of critical)if(t>lo+timeTolerance&&Math.abs(value(t)-base)<=positionTolerance)returns.push(t);if(Math.abs(value(hi)-base)<=positionTolerance)returns.push(hi);
 const trips=[];let departure=lo;for(const t of unique(returns).filter(t=>t>lo+timeTolerance)){const turning=unique([departure,t,...critical.filter(x=>x>departure&&x<t)]).map(time_s=>({time_s,value:value(time_s)})),peak=turning.reduce((a,b)=>Math.abs(b.value-base)>Math.abs(a.value-base)?b:a),distance=Math.abs(peak.value-base);if(distance>positionTolerance&&peak.time_s>departure+timeTolerance&&peak.time_s<t-timeTolerance){trips.push({start_s:departure,turn_s:peak.time_s,end_s:t,start_value:base,turn_value:peak.value,end_value:value(t),excursion:distance,return_error:Math.abs(value(t)-base)});departure=t;}}
 const tail=hi-departure>timeTolerance?M.analyzeModel(M.clipModel(model,departure,hi)):null;
 return{status:'measured',count:trips.length,interval_s:[lo,hi],baseline:base,excursion,complete_roundtrips:trips,partial_return:!!tail&&Math.max(Math.abs(tail.min-base),Math.abs(tail.max-base))>positionTolerance,endpoint_return_error:Math.abs(value(hi)-base),thresholds:{position_tolerance:positionTolerance,time_tolerance_s:timeTolerance},method:'polynomial_return_to_subject_start_1'};
}

// A centered cycle contains one extreme on each side. Measure these from the
// actual monotone runs instead of counting plan repetitions or center crossings.
function alternatingTrips(model,lo,hi,runs){
 const baseline=M.evaluate(model,lo,-1)[0],endpoint=M.evaluate(model,hi,-1)[0],tolerance=1e-6;
 const legs=runs(model,lo,hi),moving=legs.filter(leg=>leg.sign);
 const peaks=moving.slice(0,-1).map(leg=>({time_s:leg.end,value:leg.to,side:Math.sign(leg.to-baseline)}));
 const alternating=peaks.every((peak,i)=>Math.abs(peak.value-baseline)>tolerance&&(!i||peak.side!==peaks[i-1].side));
 const count=moving.length?Math.floor(peaks.length/2):0;
 const returnError=Math.abs(endpoint-baseline);
 const pauses=legs.filter(leg=>!leg.sign).map(leg=>[leg.start,leg.end]);
 return{status:alternating?'measured':'insufficient',count:alternating?count:null,baseline,
  excursion:moving.reduce((max,l)=>Math.max(max,Math.abs(l.to-baseline),Math.abs(l.from-baseline)),0),
  partial_return:!alternating||peaks.length%2!==0||returnError>tolerance||moving.length>0&&(count===0||pauses.length>0),
  endpoint_return_error:returnError,turns:peaks,pauses_s:pauses,method:'polynomial_alternating_extrema_1'};
}
function fkMotion(ms,d,part,lo,hi,axis=null){
 const hand=part==='left_arm'?'left_hand':part==='right_arm'?'right_hand':null;if(!hand||hi<=lo)return{status:'insufficient',reason:'missing_supported_hand_or_nonempty_interval'};
 const at=t=>K.state(d,Object.fromEntries(ms.map(m=>[m.id,M.evaluate(m,t,-1)[0]]))).tasks[hand],axisIndex=axis===null?null:['x','y','z'].indexOf(axis);if(axisIndex===-1)return{status:'insufficient',reason:'unsupported_cartesian_axis',axis};
 // Endpoint/midpoint witnesses establish movement; they do not assert absence
 // of movement. A stationary certificate requires constant FK input channels.
 const times=[lo,(lo+hi)/2,hi],points=times.map(t=>({time_s:t,point_m:at(t)})),deltas=points.slice(1).map(p=>({time_s:p.time_s,delta_m:p.point_m.map((v,i)=>v-points[0].point_m[i])})),largest=deltas.reduce((n,p)=>Math.max(n,axisIndex===null?Math.hypot(...p.delta_m):Math.abs(p.delta_m[axisIndex])),0),constant=ms.filter(m=>['ParamAngleX','ParamAngleY','ParamAngleZ','ParamAngleZ2',...(part==='left_arm'?['Param46','Param50']:['Param23','Param26'])].includes(m.id)).every(m=>{const a=M.analyzeModel(M.clipModel(m,lo,hi));return a.max-a.min<=1e-7;});
 return{status:largest>1e-7?'moving':constant?'stationary':'insufficient',space:'hand_fk',frame:d.frame,unit:'metres',axis,points,largest_witness_displacement_m:largest,constant_FK_input_certificate:constant,method:'trusted_FK_displacement_witness_or_constant_input_certificate_1'};
}
module.exports={shape,pieces,outside,roundTrips,alternatingTrips,fkMotion};
