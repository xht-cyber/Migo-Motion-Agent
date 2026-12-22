'use strict';

const Core=require('./runtime-v04/core.cjs');
const K=require('../public/preview-assets/body-kinematics.js');
const {definition,identity}=require('./generated-solver.cjs');
const {check}=require('./execution-context.cjs');

const TOOL='near_head';
const PROFILE=Object.freeze({
 id:'migo-near-head-preview-1',minimum_side_gap_m:.004,maximum_side_gap_m:.032,
 maximum_region_distance_m:.044,minimum_lift_m:.009,minimum_approach_m:.005,
 maximum_travel_m:.037,minimum_leg_s:.12
});
const EPS=1e-7;
const GUIDE='只要求把手靠近头侧做挠头、轻擦等示意时，用 tool:"near_head"，part:left_arm/right_arm，cycles 写完整次数，start 可引用已到位的头部任务。它从实际保持的头姿求解手臂，包含举手、各次示意和收手。duration_s 若填写表示三段合计，未指定可省略。不要给 pose、region 或 round_trip。保留指定的头姿、视线和保持窗口。明确要求接触或精确落点时不得用该工具作等价替代。';
const sideOf=part=>part.replace('_arm','');
const level=(a,b,t)=>a.map((x,i)=>x+(b[i]-x)*t);

function at(rig,q,side){
 const state=K.state(rig,q),region=state.regions[side+'_head_side'],hand=state.tasks[side+'_hand'];
 return {hand,...K.measure(hand,region)};
}
function near(point){
 return point.gap_m>=PROFILE.minimum_side_gap_m-EPS&&point.gap_m<=PROFILE.maximum_side_gap_m+EPS&&
  point.region_error_m<=PROFILE.maximum_region_distance_m+EPS;
}
function gesture(start,peak){
 const distance=Math.hypot(...K.sub(peak.hand,start.hand)),lift=peak.u_m-start.u_m;
 const approach=start.gap_m-peak.gap_m;
 return {distance,lift,approach,pass:lift>=PROFILE.minimum_lift_m-EPS&&
  approach>=PROFILE.minimum_approach_m-EPS&&distance<=PROFILE.maximum_travel_m+EPS};
}

function solve(incoming,part){
 const rig=definition(),side=sideOf(part),ids=Core.parts[part];
 let evaluations=0;
 const pose=pair=>Object.fromEntries(ids.map((id,i)=>[id,pair[i]]));
 const measure=pair=>{evaluations++;return at(rig,{...incoming,...pose(pair)},side);};
 for(const steps of [40,80]){
  const ranges=ids.map(id=>rig.ranges[id]),grid=(axis,i)=>ranges[axis][0]+(ranges[axis][1]-ranges[axis][0])*i/steps;
  const points=[];
  for(let i=0;i<=steps;i++){
   check();
   for(let j=0;j<=steps;j++){
    const pair=[grid(0,i),grid(1,j)],observed=measure(pair);
    if(near(observed))points.push({pair,...observed});
   }
  }
  const pairs=[];
  for(const start of points)for(const peak of points){
   const shape=gesture(start,peak);
   if(!shape.pass)continue;
   const score=shape.lift+shape.approach*.45-(peak.region_error_m+start.region_error_m)*.13;
   pairs.push({start,peak,score});
  }
  pairs.sort((a,b)=>b.score-a.score);
  for(const {start,peak} of pairs.slice(0,40)){
   check();
   const route=Array.from({length:23},(_,i)=>measure(level(start.pair,peak.pair,i/22)));
   if(!route.every(near))continue;
   return {status:'NEAR_HEAD_PREVIEW_FOUND',ready:pose(start.pair),peak:pose(peak.pair),evaluations,profile:PROFILE,
    measurement:{ready:start,peak},identity:identity()};
  }
 }
 return {status:'NO_NEAR_HEAD_PREVIEW_IN_BOUNDED_SEARCH',evaluations,profile:PROFILE,identity:identity()};
}

const headChannels={yaw:'ParamAngleX',pitch:'ParamAngleY',roll:'ParamAngleZ',lift:'ParamAngleZ2'};
const jointAxis={heading:'yaw',elevation:'pitch',roll:'roll'};
function requestedHeadAxes(plan,anchor){
 const names=[anchor.id,anchor.name,plan.tasks.find(t=>t.id===anchor.id)?.group_name];
 const required=new Set();
 const direction=value=>{
  if(!value)return;
  if(/left|right|center/.test(value))required.add('yaw');
  if(/up|down|center/.test(value))required.add('pitch');
 };
 for(const r of plan.semantic_contract.requirements){
  if(r.origin!=='user_explicit'||!r.parts.includes('head')||r.tasks?.length&&!r.tasks.some(ref=>names.includes(ref)))continue;
  if(['direction','moves','target','amplitude_larger','amplitude_smaller'].includes(r.predicate)){
   if(Object.hasOwn(headChannels,r.axis))required.add(r.axis);
   else if(['direction','moves'].includes(r.predicate))direction(r.direction);
  }
  if(r.predicate!=='arrival_target')continue;
  const e=r.endpoint;
  if(e.kind==='angle_direction')for(const axis of Object.keys(e.axes))required.add(jointAxis[axis]);
  if(e.kind==='angle_change')required.add(jointAxis[e.axis]);
  if(e.kind==='angles')for(const [field,axis]of Object.entries({heading_deg:'yaw',elevation_deg:'pitch',roll_deg:'roll'}))
   if(e[field]!==undefined)required.add(axis);
  if(e.kind==='direction')direction(e.direction);
 }
 return required;
}

function protectOtherHeadAxes(plan,parent,result,task,models){
 const source=result.solverCalls.find(s=>s.task===task.id)?.solve_start.head_witness?.task;
 const anchor=result.tasks.find(t=>t.id===source);
 if(!anchor)return [];
 const allowed=requestedHeadAxes(plan,anchor);
 if(!allowed.size)return [];
 const prior=parent?.r12Body.tasks.find(t=>t.id===anchor.id);
 const previous=prior?Core.M.prepareMotion(parent.motion,Core.config,{mode:'raw'}).models:null;
 return Object.entries(headChannels).filter(([axis])=>!allowed.has(axis)).flatMap(([axis,id])=>{
  const at=(curves,a,b)=>Core.M.analyzeModel(Core.M.clipModel(curves.find(m=>m.id===id),a,b));
  const baseline=previous?at(previous,prior.start_s,prior.hold_end_s):{min:Core.standby[id],max:Core.standby[id]};
  if(baseline.max-baseline.min>EPS)return [];
  const actual=at(models,anchor.start_s,anchor.hold_end_s);
  return [{axis,expected:baseline.min,interval_s:[anchor.start_s,anchor.hold_end_s],
   actual:[actual.min,actual.max],pass:Math.abs(actual.min-baseline.min)<=EPS&&Math.abs(actual.max-baseline.max)<=EPS}];
 });
}

function inspect(plan,parent,result,task){
 const rig=definition(),models=Core.M.prepareMotion(result.built.motion,Core.config,{mode:'raw'}).models;
 const measure=t=>at(rig,Object.fromEntries(models.map(m=>[m.id,Core.M.evaluate(m,t,-1)[0]])),sideOf(task.part));
 const head=Core.parts.head.map(id=>{
  const model=models.find(m=>m.id===id);
  const actual=Core.M.analyzeModel(Core.M.clipModel(model,task.start_s,task.end_s));
  return {id,min:actual.min,max:actual.max,pass:actual.max-actual.min<=EPS};
 });
 const inWindow=Number.isFinite(task.near_head?.window_end_s)?
  task.end_s<=task.near_head.window_end_s+EPS:true;
 const {runs}=require('./r15-facts.cjs');
 const start=task.cycle_start_s,end=task.cycle_end_s;
 const channel=models.find(m=>m.id===Core.parts[task.part][0]);
 // A different selected pair can primarily use the second arm channel.
 const candidates=[channel,models.find(m=>m.id===Core.parts[task.part][1])].map(m=>
  runs(m,start,end).filter(leg=>leg.sign));
 const strokes=candidates.find(legs=>legs.length===2*task.cycles&&
  legs.every((leg,i)=>i===0||leg.sign===-legs[i-1].sign))||[];
 const cycles=[];
 for(let i=0;i<strokes.length;i+=2){
  const peak=strokes[i],retract=strokes[i+1];
  const from=measure(peak.start),top=measure(peak.end),to=measure(retract.end);
  const travel=gesture(from,top);
  cycles.push({interval_s:[peak.start,retract.end],peak_s:peak.end,hand_travel_m:travel.distance,
   vertical_travel_m:travel.lift,approach_m:travel.approach,
   pass:travel.pass&&Math.hypot(...K.sub(from.hand,to.hand))<=EPS});
 }
 const count=Math.max(1,Math.ceil((end-start)*60));
 const samples=Array.from({length:count+1},(_,i)=>measure(start+(end-start)*i/count));
 const proximity={samples:samples.length,maximum_region_distance_m:Math.max(...samples.map(p=>p.region_error_m)),
  minimum_reference_plane_gap_m:Math.min(...samples.map(p=>p.gap_m)),pass:samples.every(near)};
 const protectedAxes=protectOtherHeadAxes(plan,parent,result,task,models);
 const pass=inWindow&&head.every(a=>a.pass)&&protectedAxes.every(a=>a.pass)&&proximity.pass&&cycles.length===task.cycles&&cycles.every(c=>c.pass);
 return {pass,profile:PROFILE.id,head,cycles,proximity,protected_axes:protectedAxes,in_window:inWindow,start_s:task.start_s,end_s:task.end_s,
  cycle_interval_s:[start,end],software_preview_only:true};
}

function verify(plan,parent,result,fail){
 return result.tasks.filter(task=>task.tool===TOOL).map(task=>{
  const actual=inspect(plan,parent,result,task);
  if(!actual.pass)fail('NEAR_HEAD','实测头侧动作未满足已指定的头姿、窗口或往返曲线',{
   task:task.id,part:task.part,actual,allowed_change:'Keep the specified head pose, gaze and count. Adjust only the arm path or an unlocked timing anchor.'
  });
  return {requirement_id:'execution.near_head.'+task.id,predicate:TOOL,status:'satisfied',actual};
 });
}

module.exports={TOOL,PROFILE,GUIDE,solve,inspect,verify};
