'use strict';

const Core=require('./runtime-v04/core.cjs');
const Flow=require('./runtime-v04/continuous-curve.cjs');
const {ANGLE_MIN}=require('./r15-arrival-target.cjs');
const {n,liftOffset,liftSlope}=Core.G.resolve(Core.config,{bodyOnly:true});
const axes=['pitch','roll','lift'];
const ids=[n.param_pitch||Flow.PITCH,n.param_roll||'ParamAngleZ',n.param_lift||'ParamAngleZ2'];
const EPS=1e-8;
const RULE='r15-nearest-neck-pose-1';
const rollGain=n.roll_limit_deg/n.input_max_roll;
const limits=n.azimuth_deg.map(deg=>{
 const angle=deg*Math.PI/180;
 return [n.tilt_gain*Math.cos(angle),n.tilt_gain*Math.sin(angle),1];
});
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
const invert=a=>a.map(x=>-x);
const distance=(a,b)=>a.reduce((sum,x,i)=>sum+(x-b[i])**2,0);
const pitchGain=v=>Flow.pitchGain(Core.config,Math.sign(v));
const toMapped=([pitch,roll,lift])=>[pitch*pitchGain(pitch),roll*rollGain,liftOffset+liftSlope*lift];
const toInput=([pitch,roll,lift])=>[pitch/pitchGain(pitch),roll/rollGain,(lift-liftOffset)/liftSlope];

function protectedTargets(plan,task,index){
 const names=new Set([task.id,task.name,task.group_name]);
 const locks=new Set();
 const directions={};
 for(const r of plan.semantic_contract.requirements){
  if(r.origin==='system_design'||r.tasks?.length&&!r.tasks.some(id=>names.has(id)))continue;
  if(r.predicate==='preserve_body'){
   axes.forEach(axis=>locks.add(axis));
   continue;
  }
  if(!r.parts?.includes('head'))continue;
  if(r.predicate==='stationary'||r.predicate==='target'){
   if(r.axis)locks.add(r.axis);
   else if(r.predicate==='stationary')axes.forEach(axis=>locks.add(axis));
  }
  if(r.predicate!=='arrival_target')continue;
  if(r.endpoint?.kind==='angles'){
   if(Number.isFinite(r.endpoint.elevation_deg))locks.add('pitch');
   if(Number.isFinite(r.endpoint.roll_deg))locks.add('roll');
  }
  if(r.endpoint?.kind==='angle_change')locks.add(r.endpoint.axis==='elevation'?'pitch':r.endpoint.axis);
  if(index!==0||r.endpoint?.kind!=='angle_direction'||r.endpoint.reference||r.other_tasks?.length||
     ![undefined,'arrival'].includes(r.endpoint.event)||(!r.tasks?.length&&plan.tasks?.filter(t=>t.part==='head').length>1))continue;
  for(const [axis,positive]of Object.entries({pitch:'negative',roll:'positive'})){
   const wanted=r.endpoint.axes[axis];
   if(!['positive','negative'].includes(wanted))continue;
   (directions[axis]??=new Set()).add(wanted===positive?1:-1);
  }
 }
 return {locks,directions};
}

// The closest point of a convex polytope is the projection on an active
// face. In three dimensions, independent subsets of at most three planes
// cover faces, edges and vertices. Rank-deficient subsets can be skipped.
function project(point,planes){
 let best=null,bestDistance=Infinity;
 const feasible=x=>planes.every(({normal,max})=>dot(normal,x)<=max+EPS);
 function test(active){
  const m=active.map(({normal,max})=>[...active.map(p=>dot(normal,p.normal)),dot(normal,point)-max]);
  for(let i=0;i<m.length;i++){
   let pivot=i;
   for(let j=i+1;j<m.length;j++)if(Math.abs(m[j][i])>Math.abs(m[pivot][i]))pivot=j;
   if(Math.abs(m[pivot][i])<EPS)return;
   [m[i],m[pivot]]=[m[pivot],m[i]];
   const scale=m[i][i];
   m[i]=m[i].map(v=>v/scale);
   for(let j=0;j<m.length;j++)if(j!==i){
    const factor=m[j][i];
    m[j]=m[j].map((v,k)=>v-factor*m[i][k]);
   }
  }
  const pointOnFace=point.map((v,i)=>v-active.reduce((sum,p,j)=>sum+p.normal[i]*m[j].at(-1),0));
  const cost=distance(pointOnFace,point);
  if(cost<bestDistance&&feasible(pointOnFace)){best=pointOnFace;bestDistance=cost;}
 }
 function visit(first,active){
  test(active);
  if(active.length===axes.length)return;
  for(let i=first;i<planes.length;i++)visit(i+1,[...active,planes[i]]);
 }
 visit(0,[]);
 return best;
}

function fix(plan,task,target,incoming,index,log){
 const current=toMapped(ids.map(id=>incoming[id]));
 const requested=toMapped(ids.map(id=>target[id]??incoming[id]));
 const servoBefore=limits.map(normal=>dot(normal,requested));
 if(servoBefore.every(value=>value>=n.servo_min_deg-EPS&&value<=n.servo_max_deg+EPS))return target;
 const {locks,directions}=protectedTargets(plan,task,index);
 // A small margin on the software bounds is used for new moving targets;
 // the original full-curve checker remains the final authority.
 const edge=1e-6;
 const planes=limits.flatMap(normal=>[
  {normal,max:n.servo_max_deg-edge},{normal:invert(normal),max:-n.servo_min_deg-edge}
 ]);
 const outputRanges=[[-n.pitch_limit_neg_deg,n.pitch_limit_pos_deg],[-n.roll_limit_deg,n.roll_limit_deg],[n.lift_min_deg,n.lift_max_deg]];
 for(const [i,axis]of axes.entries()){
  const normal=axes.map((_,j)=>i===j?1:0);
  const q=requested[i],from=current[i],delta=q-from;
  let [min,max]=outputRanges[i];
  if(!Object.hasOwn(target,ids[i])||locks.has(axis)||Math.abs(delta)<EPS||(i<2&&Math.abs(q)<EPS))min=max=q;
  else{
   const movement=Math.min(Math.abs(delta)*.1,.02);
   if(delta>0)min=Math.max(min,from+movement);else max=Math.min(max,from-movement);
   if(i<2&&q>0)min=Math.max(min,Math.min(.02,q));
   if(i<2&&q<0)max=Math.min(max,Math.max(-.02,q));
  }
  const minimum=ANGLE_MIN*1.1;
  if(directions[axis]?.has(1))min=Math.max(min,minimum);
  if(directions[axis]?.has(-1))max=Math.min(max,-minimum);
  planes.push({normal,max},{normal:invert(normal),max:-min});
 }
 const solution=project(requested,planes);
 const evidence={task:task.id,task_name:task.name,part:'head',waypoint_index:index,
  axes,requested_deg:requested,servo_before_deg:servoBefore,software_servo_range_deg:[n.servo_min_deg,n.servo_max_deg],
  locked_axes:[...locks],unit:'mapped_degrees'};
 if(!solution)throw Object.assign(Error('头部组合姿态越限，保留指定角度及方向时未找到可行调整'),{
  code:'TARGET_RANGE',stage:'target-range',details:{...evidence,allowed_change:'Adjust only the unlocked axes of this waypoint. Keep user-specified angles, direction, timing and other tracks.'}
 });
 const values=toInput(solution);
 log.push({rule:RULE,...evidence,applied_deg:solution,servo_after_deg:limits.map(normal=>dot(normal,solution)),
  distance_deg:Math.sqrt(distance(solution,requested))});
 return {...target,...Object.fromEntries(ids.flatMap((id,i)=>Object.hasOwn(target,id)&&Math.abs(solution[i]-requested[i])>EPS?
  [[id,values[i]]]:[]))};
}

module.exports={RULE,fix};
