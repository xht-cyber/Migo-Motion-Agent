'use strict';

const V=require('./plan-version.cjs');
const {check}=require('./execution-context.cjs');

function alternateHead(task,start){
 if(!task.region.endsWith('_head_side'))return null;
 const solver=require('./generated-solver.cjs'),q=start.parameters;
 const side=task.part==='left_arm'?1:-1;
 const candidates=[];
 // Keep pitch and lift fixed. These are choices for a new draft, not
 // changes to the current pose or evidence for the locked target.
 for(const yawDelta of [10,15,20,25])for(const rollDelta of [0,5,10]){
  check();
  const yaw=q.ParamAngleX+side*yawDelta,roll=q.ParamAngleZ+side*rollDelta;
  if(Math.abs(yaw)>30||Math.abs(roll)>30)continue;
  const trial=solver.solve(task,{incoming:{...q,ParamAngleX:yaw,ParamAngleZ:roll},headDesign:false});
  if(trial.status==='MODEL_SOLUTION_FOUND')candidates.push({
   kind:'head_pose_requires_new_design',head_pose:{yaw:yaw/30,roll:roll/30},
   changes_in_compiler_units:[yawDelta,rollDelta],measurement:trial.best.measurement
  });
 }
 return candidates.sort((a,b)=>Math.hypot(...a.changes_in_compiler_units)-Math.hypot(...b.changes_in_compiler_units))[0]||null;
}

function evidence(task,result,start,{allowHeadAlternatives=true}={}){
 const best=result.best;
 const normalized=task.part==='left_arm'?['Param46','Param50']:['Param23','Param26'];
 const proposal=best?.measurement?.gap_m>0&&task.region.endsWith('_head_side')?{
  kind:'nearby_non_contact_preview',
  pose:{upper:best.q[normalized[0]]/2,lower:best.q[normalized[1]]/2},
  hand_m:best.hand,measurement:best.measurement,validates_requested_region:false
 }:null;
 const changedHead=proposal&&allowHeadAlternatives?alternateHead(task,start):null;
 return {task,result,solve_start:start,physical_unreachable_proven:false,...(proposal?{alternative:proposal}:{}),
  ...(changedHead?{head_pose_option:changedHead}:{}),
  allowed_fix:proposal?
   'This precise target was not reached with the held head pose. Keep the head, gaze, duration and count. The nearby preview is not a solution for this region. Use near_head for a requested non-contact gesture. Ask permission before changing a precise goal.':
   'Change the relevant design given this evidence, or ask the user to choose a feasible alternative. Do not repeat the same region with the same physical state.'
 };
}

function key(error){
 const {task,result,solve_start:start}=error.details||{};
 if(error.code!=='R12_SOLVER'||!task||!result||!start?.parameters)return null;
 const q=start.parameters;
 const head=task.region.includes('head_side')?
  [q.ParamAngleX,q.ParamAngleY,q.ParamAngleZ,q.ParamAngleZ2]:[];
 const arm=task.part==='left_arm'?[q.Param46,q.Param50]:[q.Param23,q.Param26];
 return V.hash([task.part,task.region,result.identity?.model_sha256,arm,head]);
}

function record(error,failures){
 const physical=key(error);
 if(!physical)return error;
 const {task,result,alternative}=error.details;
 const path=JSON.stringify([task.part,task.region,task.id]);
 const distance=result.best?.measurement?.region_error_m??Infinity;
 const previous=failures.get(path);
 if(previous&&(previous.physical===physical||distance>=previous.distance-1e-4)){
  const arm=task.part==='left_arm'?'左手':'右手';
  const area=task.region.includes('head_side')?'头侧指定位置':'腰侧指定位置';
  const message=task.mode==='near_head'?arm+'在当前头姿下未找到可用的头侧示意动作。原头姿和视线已保留。':
   arm+'未能到达'+area+'。'+(alternative?
   '已找到靠近头侧的候选，可改成无接触的示意动作。':'可调整目标位置后继续。');
  return Object.assign(Error(message),{code:'R15_GEOMETRY_BLOCKED',stage:'geometry',
   details:{...error.details,previous_region_error_m:Number.isFinite(previous.distance)?previous.distance:null,
    why_stopped:'Same physical search or no measurable improvement on this target',
    artifact_status:'NOT_PUBLISHED'}});
 }
 failures.set(path,{physical,distance});
 return error;
}

module.exports={evidence,key,record};
