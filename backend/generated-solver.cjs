'use strict';
const fs=require('fs'),path=require('path'),K=require('../public/preview-assets/body-kinematics.js'),B=require('./evaluation-baseline.cjs');
const FILE=path.join(__dirname,'../public/preview-assets/body-model-v1.json'),definition=()=>JSON.parse(fs.readFileSync(FILE)),identity=()=>({version:'body-region-generated-search-1',model_sha256:B.sha(fs.readFileSync(FILE)),implementation_sha256:B.sha(fs.readFileSync(__filename)),kinematics_sha256:B.sha(fs.readFileSync(require.resolve('../public/preview-assets/body-kinematics.js')))});
function neckAllowed(q){const n=require('./runtime-v04/core.cjs').config.neck_platform,p=q.ParamAngleY*(q.ParamAngleY>=0?n.pitch_limit_pos_deg:n.pitch_limit_neg_deg)/30,r=q.ParamAngleZ*n.roll_limit_deg/30,base=n.lift_min_deg+q.ParamAngleZ2*(n.lift_max_deg-n.lift_min_deg);return n.azimuth_deg.every(a=>{const x=base+n.tilt_gain*(p*Math.cos(a*Math.PI/180)+r*Math.sin(a*Math.PI/180));return x>=n.servo_min_deg+1e-7&&x<=n.servo_max_deg-1e-7;});}
function separationProof(d,task){const r=d.regions[task.region];if(r.owner!=='torso')return null;const side=task.part==='left_arm'?'L':'R',upper=d.controls.find(c=>c.key==='upper'+side),lower=d.controls.find(c=>c.key==='lower'+side),u=K.scale(upper.pivot,d.frame.source_scale),l=K.scale(lower.pivot,d.frame.source_scale),p=d.tasks[task.hand],bounds=[0,1,2].map(()=>[0,0]);for(let j=0;j<p.joints.length;j++){const w=p.weights[j],bone=p.joints[j];if(!w)continue;const radius=upper.joints.includes(bone)?lower.joints.includes(bone)?Math.hypot(...K.sub(l,u))+Math.hypot(...K.sub(p.point_m,l)):Math.hypot(...K.sub(p.point_m,u)):0,center=radius?u:p.point_m;for(let k=0;k<3;k++){bounds[k][0]+=w*(center[k]-radius);bounds[k][1]+=w*(center[k]+radius);}}
 const box=[0,1,2].map(k=>{const x=[];for(const g of [r.gap_min_m,r.gap_max_m])for(const a of [-r.half_u_m,r.half_u_m])for(const b of [-r.half_v_m,r.half_v_m])x.push(r.anchor.point_m[k]+g*r.normal[k]+a*r.tangent_u[k]+b*r.tangent_v[k]);return[Math.min(...x),Math.max(...x)];}),axis=bounds.findIndex((b,k)=>b[1]<box[k][0]-1e-6||b[0]>box[k][1]+1e-6);return axis<0?null:{method:'Conservative weighted full-rotation arm radius AABB versus rigid torso region AABB; joint ranges only reduce this envelope',axis,arm_envelope_m:bounds,target_region_m:box,scope:'Current frozen model only; not a physical calibration or collision proof'};}
function grid([low,high]){
 const values=[];
 for(let value=low;value<high-1e-7;value+=.4)values.push(value);
 values.push(high);
 return values;
}
function armRanges(part,profile,draftPolicy){
 const hardware=require('./r15-dasheng-293.cjs');
 if(profile!==hardware.PROFILE||!require('./r15-draft-interface.cjs').usesCodexDirectedReach(draftPolicy))return null;
 const {G,config,parts}=require('./runtime-v04/core.cjs');
 const ranges=hardware.bounds(G.IDS,G.resolve(config,{bodyOnly:true}).ranges);
 return Object.fromEntries(parts[part].map(id=>[id,ranges[G.IDS.indexOf(id)]]));
}
function solve(task,{incoming=null,headDesign=false,maxEvaluations=24000,aim=null,rangeById=null}={}){const d=definition(),q={...(incoming||d.standby)},ids=task.part==='left_arm'?['Param46','Param50']:task.part==='right_arm'?['Param23','Param26']:null;if(!ids||!d.tasks[task.hand]||!d.regions[task.region])return{status:'MISSING_MODEL_DATA',reason:'Unknown task point, atomic arm or frozen region',task};if(!Number.isInteger(maxEvaluations)||maxEvaluations<1||maxEvaluations>d.numerical_policy.max_solver_evaluations)return{status:'INVALID_SEARCH_BUDGET'};
 const ranges=rangeById?Object.fromEntries(Object.entries(d.ranges).map(([id,[lo,hi]])=>{
  const bound=rangeById[id];
  return [id,bound?[Math.max(lo,bound[0]),Math.min(hi,bound[1])]:[lo,hi]];
 })):d.ranges;
 if(Object.entries(ranges).some(([id,[lo,hi]])=>!Number.isFinite(q[id])||q[id]<lo||q[id]>hi))return{status:'INVALID_INITIAL_STATE',reason:'A complete finite in-range input parameter state is required'};
 const proof=separationProof(d,task);if(proof)return{status:'PROVEN_MODEL_UNREACHABLE',proof,task,identity:identity(),physical_reachability_proven:false,evaluations:0};let n=0,best=null;function evaluate(p){if(n>=maxEvaluations)return null;n++;if(!neckAllowed(p))return null;const state=K.state(d,p),r=state.regions[task.region],hand=state.tasks[task.hand],m=K.measure(hand,r),a=aim||{u:0,v:0},objective=Math.hypot(m.gap_m-r.design_gap_m,m.u_m-a.u,m.v_m-a.v),score=m.region_error_m*10+objective;if(!best||score<best.score)best={q:{...p},hand,measurement:m,score,objective};return m;}
 const heads=headDesign?[-30,-15,0,15,30].flatMap(y=>[-30,0,30].flatMap(r=>[0,.5,1].flatMap(l=>[-15,0,15].map(p=>({ParamAngleX:y,ParamAngleZ:r,ParamAngleZ2:l,ParamAngleY:p}))))):[{}];
 if(rangeById){
  for(const h of heads){
   if(Object.entries(h).some(([id,value])=>value<ranges[id][0]||value>ranges[id][1]))continue;
   for(const a of grid(ranges[ids[0]]))for(const b of grid(ranges[ids[1]]))
    evaluate({...q,...h,[ids[0]]:a,[ids[1]]:b});
  }
 }else for(const h of heads)for(let a=-2;a<=2.00001;a+=.4)for(let b=-2;b<=2.00001;b+=.4)evaluate({...q,...h,[ids[0]]:Math.min(a,2),[ids[1]]:Math.min(b,2)});
 if(best)for(const step of [.2,.1,.05,.02,.01,.005,.002])for(let sweep=0;sweep<4;sweep++){const start=best.score;for(const id of [...ids,...(headDesign?['ParamAngleX','ParamAngleZ','ParamAngleZ2','ParamAngleY']:[])])for(const sign of [-1,1]){const value=best.q[id]+sign*step*(id.startsWith('ParamAngle')&&id!=='ParamAngleZ2'?15:1),[lo,hi]=ranges[id];if(value>=lo&&value<=hi)evaluate({...best.q,[id]:value});}if(Math.abs(best.score-start)<1e-12)break;}
 return{status:best?.measurement.inside?'MODEL_SOLUTION_FOUND':n>=maxEvaluations?'SEARCH_BUDGET_EXHAUSTED':'NO_SOLUTION_WITHIN_SEARCH',task,best,evaluations:n,max_evaluations:maxEvaluations,method:'Deterministic bounded joint/head grid followed by coordinate refinement; absence of a result is not proof of physical unreachability',identity:identity(),physical_reachability_proven:false};
}
module.exports={definition,identity,solve,armRanges};
