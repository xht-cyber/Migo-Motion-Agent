'use strict';
const DESIGN_CLAMP='r15-normalized-pose-limit-1';
const WAYPOINT_CLAMP='r15-compiled-waypoint-limit-1';
const limit=(value,low,high)=>Math.max(low,Math.min(high,value));

function normalizePoses(candidate,axes,log){
 const tasks=[...(Array.isArray(candidate.tasks)?candidate.tasks.map((t,i)=>[t,'tasks.'+i]):[]),
  ...(Array.isArray(candidate.edits)?candidate.edits.flatMap((edit,i)=>
   edit?.task?[[edit.task,'edits.'+i+'.task']]:[]):[])];
 for(const [task,path] of tasks){
  const fields=axes[task?.part==='arms'?'left_arm':task?.part];
  if(!fields)continue;
  const points=Array.isArray(task.points)?task.points.map((pt,i)=>[pt?.pose,path+'.points.'+i+'.pose']):[];
  for(const [pose,location] of [[task.pose,path+'.pose'],...points]){
   if(!pose||typeof pose!=='object'||Array.isArray(pose))continue;
   for(const [axis,value] of Object.entries(pose)){
    if(!Object.hasOwn(fields,axis)||!Number.isFinite(value))continue;
    const low=axis==='lift'?0:-1,high=1,effective=limit(value,low,high);
    if(effective===value)continue;
    pose[axis]=effective;
    log.push({rule:DESIGN_CLAMP,task_name:task.name,part:task.part,path:location+'.'+axis,
     axis,id:fields[axis],before:value,after:effective,allowed_range:[low,high],unit:'normalized'});
   }
  }
 }
}

function boundWaypoint(task,target,incoming,axes,ids,ranges,index,log){
 const adjusted={...target},changes=[];
 for(const [axis,id] of Object.entries(axes[task.part])){
  const value=target[id];
  if(!Number.isFinite(value))continue;
  const [low,high]=ranges[ids.indexOf(id)],effective=limit(value,low,high);
  if(effective===value)continue;
  adjusted[id]=effective;
  changes.push({rule:WAYPOINT_CLAMP,task:task.id,task_name:task.name,group_name:task.group_name,
   part:task.part,axis,id,waypoint_index:index,before:value,after:effective,allowed_range:[low,high],
   unit:'compiler_input_units'});
 }
 if(!changes.length)return target;
 const stationary=Object.entries(adjusted).every(([id,value])=>Math.abs(value-incoming[id])<=1e-9);
 log.push(...changes.map(row=>({...row,...(stationary?{stationary_at_limit:true}:{})})));
 return adjusted;
}

function exhausted(changes){
 const [first]=changes;
 throw Object.assign(Error('当前姿态已到关节限位，这一段没有剩余活动空间。'),{code:'TARGET_RANGE',stage:'target-range',
  details:{id:first.id,value:first.before,range:first.allowed_range,
   diagnostics:changes.map(row=>({...row,actual:row.before,path:'tasks.'+row.task+'.pose.'+row.axis,
    allowed_fix:'The task becomes stationary at the current joint limit. Select a feasible movement that preserves the requested directions, protected parts and timing, or explain the remaining limitation.'}))}});
}

function inspect(plan,rows,axes,ids,ranges,standby){
 const diagnostics=[];
 for(const row of rows){
  const task=plan.tasks.find(t=>t.id===row.id);
  if(!task)continue;
  for(const [axis,id] of Object.entries(axes[row.part])){
   const range=ranges[ids.indexOf(id)],low=range[0],high=range[1];
   const overflow=value=>Math.max(low-value,value-high,0);
   const outside=row.points.flatMap((point,index)=>{
    const value=point.target[id];
    return value!==undefined&&(!Number.isFinite(value)||overflow(value)>0)?[{index,value}]:[];
   });
   if(!outside.length)continue;
   const worst=outside.reduce((a,b)=>overflow(b.value)>overflow(a.value)?b:a);
   const swing=task.tool==='oscillate';
   const centered=swing&&task.round_trip===true;
   const extrema=row.points.map(p=>p.target[id]).filter(Number.isFinite);
   const center=centered?row.points.at(-1).target[id]:
    swing?(Math.min(...extrema)+Math.max(...extrema))/2:standby[id];
   const halfRange=(high-low)/2,excursion=Math.abs(task.excursion?.[axis]||0);
   const room=Number.isFinite(center)?Math.min(center-low,high-center):null;
   const cap=swing&&excursion>0&&room!==null?Math.floor(1000*room/
    (halfRange*excursion*(plan.amplitude??1)))/1000:null;
   const safeExcursion=swing&&excursion>0&&room>0?Math.floor(1000*room/
    (halfRange*(task.amplitude??1)*(plan.amplitude??1)))/1000:null;
   diagnostics.push({task_id:task.id,task_name:task.name,group_name:task.group_name,part:row.part,axis,id,
    path:centered?'tasks.'+task.id+'.amplitude':swing?'tasks.'+task.id+'.excursion.'+axis:
     'tasks.'+task.id+'.points.'+worst.index+'.target.'+axis,
    actual:worst.value,allowed_range:range,unit:'compiler_input_units',waypoint_index:worst.index,
    affected_points:outside.length,...(swing?{center,requested_local_amplitude:task.amplitude??1,
     ...(cap>=.01?{maximum_local_amplitude_with_current_excursion:cap}:{}),
     ...(safeExcursion>0?{maximum_excursion_with_current_pose_and_amplitude:safeExcursion}:{}),
     editable_fields:['amplitude','excursion']}:{}),
    allowed_fix:swing?
     'Use the reported maximum factor for this axis or redesign the unlocked excursion. To raise only one turning point, use a peak-specific edit instead of symmetric scaling. Keep count, timing, selected parent and protected parts.':
     'Change only the reported waypoint pose or its contributing scale within the allowed range. Keep the direction, fixed times and other tracks.'});
  }
 }
 if(!diagnostics.length)return;
 const first=diagnostics[0];
 throw Object.assign(Error('动作候选的关节目标越限，需要调整所报告的参数'),{code:'TARGET_RANGE',stage:'target-range',details:{
  id:first.id,value:first.actual,range:first.allowed_range,diagnostics,
  allowed_change:'Adjust only the listed target parameters. Recompile without changing software limits or other protected requirements.'
 }});
}
module.exports={inspect,normalizePoses,boundWaypoint,exhausted,DESIGN_CLAMP,WAYPOINT_CLAMP};
