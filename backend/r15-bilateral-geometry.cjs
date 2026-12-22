'use strict';

const X=require('./execution-context.cjs'),V=require('./plan-version.cjs');
const {adjustable}=require('./r15-feasibility.cjs'),{PHYSICAL}=require('./r15-measurement.cjs');
const PARTS=['left_arm','right_arm'];
const RULE='r15-bilateral-geometry-1',TRIAL_LIMIT=8;
const GUIDE='双臂朝同一物理方向移动时，可在同一个方向要求下绑定两条 move 或一个双臂任务，并一次提交完整草稿。程序用两侧实际起态联合求解和实测，保留时序。若主动调用 geometry 并指定任务，提供完整草稿，以确定真实起态。parallel 可直接列出参与的 tasks。检查身体共同停住时可用 stationary 和 hold_window，引用实际保持任务。';
const fastCreate=plan=>plan.operation==='create'&&require('./r15-draft-interface.cjs').usesFastCreate(plan.draft_interface_policy);
const refs=t=>[t.id,t.name,t.group_name];
const quantize=value=>Math.round(value*1e9)/1e9;
const directed=r=>!!r&&['direction','moves'].includes(r.predicate)&&!!PHYSICAL[r.direction]&&r.tasks?.length;
const tasksFor=(plan,r,part)=>plan.tasks.filter(t=>t.part===part&&r.tasks.some(ref=>refs(t).includes(ref)));
const isMove=matches=>matches.length===1&&matches[0].tool==='move'&&!matches[0].round_trip;
const shared=(left,right)=>!!left.group_name&&left.group_name===right.group_name;
const pairKey=pair=>pair.tasks.map(t=>t.id).join('|');

function group(plan,requirement,requestedTask,{allowSingle=false}={}){
 if(!directed(requirement))return null;
 const [left,right]=PARTS.map(part=>requirement.parts?.includes(part)?tasksFor(plan,requirement,part):[]);
 let tasks,requirements;
 if(isMove(left)&&isMove(right)){
  tasks=[left[0],right[0]];
  if(!shared(...tasks)&&!tasks.every(t=>requirement.tasks.some(ref=>[t.id,t.name].includes(ref))))return null;
  requirements=[requirement];
 }else if(requirement.parts?.length===1){
  const part=requirement.parts[0],side=part===PARTS[0]?left:right;
  if(!PARTS.includes(part)||!isMove(side))return null;
  const otherPart=PARTS.find(p=>p!==part),peers=[];
  for(const r of plan.semantic_contract.requirements){
   if(!directed(r)||r.direction!==requirement.direction||r.parts?.length!==1||r.parts[0]!==otherPart)continue;
   const other=tasksFor(plan,r,otherPart);
   if(!isMove(other))continue;
   const linked=shared(side[0],other[0])||plan.semantic_contract.requirements.some(rel=>{
    if(rel.predicate!=='parallel'&&!(fastCreate(plan)&&['return_together','hold'].includes(rel.predicate)))return false;
    const links=[...(rel.tasks||[]),...(rel.other_tasks||[])];
    return [side[0],other[0]].every(t=>links.some(n=>refs(t).includes(n)));
   });
   if(linked)peers.push({task:other[0],requirement:r});
  }
  if(!peers.length&&allowSingle&&fastCreate(plan)&&(!requestedTask||requestedTask.id===side[0].id))
   return {requirements:[requirement],tasks:side,direction:requirement.direction};
  if(peers.length!==1)return null;
  tasks=PARTS.map(p=>p===part?side[0]:peers[0].task);
  requirements=[requirement,peers[0].requirement];
 }else return null;
 if(requestedTask&&!tasks.some(t=>t.id===requestedTask.id))return null;
 return {requirements,tasks,direction:requirement.direction};
}

function fromFailure(plan,error){
 if(error?.code!=='R15_EVIDENCE'||error.details?.stage!=='actual-curve-semantic-check')return [];
 const groups=new Map();
 const segmented=require('./r15-draft-interface.cjs').usesBailianSegments(plan.draft_interface_policy);
 const byDirection=row=>segmented&&row.predicate==='moves'?row.actual?.conjuncts?.filter(c=>c.predicate==='direction')||[]:[row];
 const rows=error.details.checks.flatMap(byDirection).filter(row=>row.status==='violated'&&row.measurement?.space==='hand_fk'&&row.actual?.parts?.length);
 for(const row of rows){
  const pair=group(plan,plan.semantic_contract.requirements.find(r=>r.id===row.requirement_id),null,{allowSingle:true});
  if(pair)groups.set(pairKey(pair),{...pair,rows:error.compiledCandidate.checks.rows.flatMap(byDirection)
   .filter(check=>pair.requirements.some(r=>r.id===check.requirement_id))});
 }
 return [...groups.values()];
}

function canSet(plan,t){
 return adjustable(plan,t,'pose')&&!plan.preserved_tasks?.some(row=>row.id===t.id);
}
function withPose(task,pose){
 return {...task,pose,...(task.fields?.pose?{fields:{...task.fields,pose:{...task.fields.pose,value:pose}}}:{})};
}

function performedTasks(parent){
 const poses=new Map((parent.r12Body?.adjustments||[]).filter(row=>[RULE,'r15-single-arm-geometry-1'].includes(row.rule))
  .flatMap(row=>row.changes.map(change=>[change.task_id,change.after])));
 return parent.r12Plan.tasks.map(task=>poses.has(task.id)?withPose(task,poses.get(task.id)):task);
}
function measuredChoice(pair,part){
 const partRow=pair.rows.flatMap(row=>row.actual?.parts||[]).find(r=>r.part===part);
 return partRow?{pass:partRow.pass===true,directed_m:(partRow.end-partRow.start)*partRow.expected_sign}:null;
}

function options(plan,parent,baseline,pair,secondaryDirection){
 const Tools=require('./r15-dialogue-tools.cjs');
 const sides=[],requested=[];
 const failed=fastCreate(plan)?require('./r15-arm-motion-review.cjs').declaredFailures(plan,baseline.facts):[];
 for(const task of pair.tasks){
  const existing=measuredChoice(pair,task.part);
  if(existing&&failed.some(f=>f.requirement_id==='arm_motion/'+task.id&&f.expected.direction===pair.direction))existing.pass=false;
  if(!canSet(plan,task)){
   if(!existing?.pass)return [];
   sides.push([{task,pose:task.pose,distance:0,directed_m:existing.directed_m}]);
   continue;
  }
  let result;
  try{
   result=Tools.geometry({part:task.part,task:task.id,direction:pair.direction,
    ...(secondaryDirection?{secondary_direction:secondaryDirection}:{})},{prepared:plan,parent,compiled:baseline});
  }catch(error){
   if(error.code!=='R15_TOOL')throw error;
   return [];
  }
  const list=result.candidates.map(c=>({task,pose:c.pose,directed_m:c.directional_delta_m,
   distance:Math.abs(c.pose.upper-(task.pose?.upper??0))+Math.abs(c.pose.lower-(task.pose?.lower??0)),
   start:result.start_state}));
  if(existing?.pass)list.unshift({task,pose:task.pose,directed_m:existing.directed_m,distance:0,start:result.start_state});
  if(!list.length)return [];
  const axes=require('./r12-compile.cjs').axes[task.part];
  const chosen=Object.entries(task.pose||{}).filter(([axis])=>axes[axis]);
  requested.push(Math.hypot(...chosen.map(([axis,goal])=>goal-result.start_parameters[axes[axis]]/2)));
  sides.push(list);
 }
 const visibleCorrection=plan.hardware_profile===require('./r15-dasheng-293.cjs').PROFILE&&pair.direction==='outward'&&
  requested.length===sides.length&&requested.every(travel=>travel>=.45)&&
  pair.tasks.some(task=>measuredChoice(pair,task.part)?.pass!==true);
 const visibleReach=visibleCorrection ? .6*Math.min(...sides.map(side=>Math.max(...side.map(c=>c.directed_m)))) : 0;
 if(sides.length===1){
  const [side]=sides;
  if(visibleCorrection)side.sort((a,b)=>Math.abs(a.directed_m-visibleReach)-Math.abs(b.directed_m-visibleReach));
  return side.map(candidate=>[candidate]).slice(0,TRIAL_LIMIT);
 }
 const mirror=shared(...pair.tasks);
 const wanted=Math.max(.01,visibleReach,...pair.tasks.map(t=>Math.abs(measuredChoice(pair,t.part)?.directed_m||0)));
 const combinations=sides[0].flatMap(left=>sides[1].map(right=>[left,right]));
 const score=([left,right])=>{
  const strength=pair.rows.length?Math.abs(wanted-left.directed_m)+Math.abs(wanted-right.directed_m):-(left.directed_m+right.directed_m);
  const balance=mirror?Math.abs(left.directed_m-right.directed_m)+.005*
   (Math.abs((left.pose?.upper??0)-(right.pose?.upper??0))+Math.abs((left.pose?.lower??0)-(right.pose?.lower??0))):0;
  return strength+balance+.004*(left.distance+right.distance);
 };
 return combinations.sort((a,b)=>quantize(score(a))-quantize(score(b))).slice(0,TRIAL_LIMIT);
}

function timing(body,protectedArms=[]){ 
 const tasks=body.tasks.map(t=>[t.id,t.start_s,t.arrival_s,t.end_s,t.hold_end_s]);
 const end=body.built.plan.final_return;
 const {parts}=require('./runtime-v04/core.cjs');
 const protectedIds=['head',...protectedArms].flatMap(part=>parts[part]);
 const head=body.built.motion.Curves.filter(c=>protectedIds.includes(c.Id));
 return {tasks,duration_s:body.built.motion.Meta.Duration,
  final_return:end?[end.start_s,end.end_s,end.actual_duration_s]:null,head};
}

function search(plan,parent,{groups,baseline,compile,maxTrials=TRIAL_LIMIT,secondaryDirection,accept}){
 const subjects=groups.flatMap(g=>g.tasks);
 if(fastCreate(plan)&&new Set(subjects.map(t=>t.id)).size!==subjects.length)return null;
 const protectedArms=fastCreate(plan)?PARTS.filter(part=>!subjects.some(task=>task.part===part)):[];
 const choices=groups.map(pair=>options(plan,parent,baseline,pair,secondaryDirection));
 if(!choices.length||choices.some(list=>!list.length))return null;
 let joint=[[]];
 for(const list of choices)joint=joint.flatMap(existing=>list.map(pair=>[...existing,...pair])).slice(0,TRIAL_LIMIT);
 const originalTiming=V.hash(timing(baseline.body,protectedArms));
 const attempts=[],seen=new Set();
 for(const selection of joint.slice(0,maxTrials)){
  X.check();
  const changes=selection.map(c=>({task_id:c.task.id,task_name:c.task.name,part:c.task.part,
   field:'pose',before:c.task.pose??null,after:c.pose??null,directed_m:quantize(c.directed_m),start:c.start||null}));
  const changed=changes.filter(c=>V.hash(c.before)!==V.hash(c.after));
  const key=V.hash(changed);
  if(!changed.length||seen.has(key))continue;
  seen.add(key);
  const draft=structuredClone(plan);
  const poses=new Map(changed.map(change=>[change.task_id,change.after]));
  draft.tasks=draft.tasks.map(task=>poses.has(task.id)?withPose(task,poses.get(task.id)):task);
  draft.sha256=V.hash(V.content(draft));
  try{
   const result=compile(draft,parent);
   if(accept&&!accept(result)){attempts.push({code:'BILATERAL_DIRECTION'});continue;}
   // Numeric pose repair is authorized only inside this transaction.
   // Exact body timing, head motion and the full eye overlay stay fixed.
   if(V.hash(timing(result.body,protectedArms))!==originalTiming||baseline.eye?.built.json!==undefined&&baseline.eye.built.json!==result.eye.built.json){
    attempts.push({code:'BILATERAL_TIMING_OR_PROTECTION'});continue;
   }
  const ids=[...new Set(groups.flatMap(g=>g.requirements.map(r=>r.id)))];
   const actual=result.audit.rows.filter(row=>ids.includes(row.requirement_id));
   if(!ids.every(id=>actual.some(row=>row.requirement_id===id&&row.status==='satisfied')))continue;
   return {result,receipt:{rule:groups.every(g=>g.tasks.length===1)?'r15-single-arm-geometry-1':RULE,source_plan_sha256:plan.sha256,changes,attempts:attempts.length+1,
    requirement_ids:ids,actual,timing_unchanged:true,eye_curves_unchanged:!!baseline.eye}};
  }catch(e){
   if(['CANCELLED','JOB_TIMEOUT'].includes(e.code))throw e;
   attempts.push({code:e.code||'INTERNAL_ERROR'});
  }
 }
 return null;
}

function searchSequence(plan,parent,{groups,baseline,compile,buildBody,accept}){
 if(!groups.length||groups.some(g=>g.tasks.length!==1))return null;
 const part=groups[0].tasks[0].part;
 if(!groups.every(g=>g.tasks[0].part===part))return null;
 const authored=plan.semantic_contract.requirements.map(r=>group(plan,r,null,{allowSingle:true})).filter(g=>
  g?.tasks.length===1&&g.tasks[0].part===part);
 const unique=new Map();
 for(const entry of authored){
  const id=entry.tasks[0].id,previous=unique.get(id);
  if(previous&&previous.direction!==entry.direction)return null;
  if(!previous)unique.set(id,entry);
 }
 const clock=new Map(baseline.body.tasks.map(t=>[t.id,t]));
 const lane=[...unique.values()].sort((a,b)=>clock.get(a.tasks[0].id)?.start_s-clock.get(b.tasks[0].id)?.start_s);
 if(lane.length<2||lane.length>5||lane.some((g,i)=>{
  const t=g.tasks[0],actual=clock.get(t.id);
  return !actual||!canSet(plan,t)||i>0&&actual.start_s<clock.get(lane[i-1].tasks[0].id).hold_end_s-1e-8;
 }))return null;
 const Tools=require('./r15-dialogue-tools.cjs');
 const originalTiming=V.hash(timing(baseline.body,PARTS.filter(p=>p!==part)));
 const reqIds=[...new Set(authored.flatMap(g=>g.requirements.map(r=>r.id)))];
 const checkPose=(draft,id,pose)=>{
  const next=structuredClone(draft);
  next.tasks=next.tasks.map(t=>t.id===id?withPose(t,pose):t);
  next.sha256=V.hash(V.content(next));
  return next;
 };
 let searches=0,attempts=0;
 const visit=(draft,compiled,changes,index)=>{
  X.check();
  if(index===lane.length){
   attempts++;
   const result=compile(draft,parent);
   if(accept&&!accept(result)||V.hash(timing(result.body,PARTS.filter(p=>p!==part)))!==originalTiming||
      baseline.eye?.built.json!==undefined&&baseline.eye.built.json!==result.eye.built.json)return null;
   const actual=result.audit.rows.filter(r=>reqIds.includes(r.requirement_id));
   if(!reqIds.every(id=>actual.some(r=>r.requirement_id===id&&r.status==='satisfied')))return null;
   return {result,receipt:{rule:'r15-single-arm-geometry-1',strategy:'ordered_segments_from_actual_incoming_curves',
    source_plan_sha256:plan.sha256,changes,attempts,searches,requirement_ids:reqIds,actual,timing_unchanged:true,
    eye_curves_unchanged:!!baseline.eye}};
  }
  if(searches>=24||attempts>=12)return null;
  const {tasks:[task],direction}=lane[index];
  const geometry=Tools.geometry({part,task:task.id,direction},{prepared:draft,parent,compiled});
  const choices=[...geometry.candidates];
  if(index<lane.length-1)choices.sort((a,b)=>a.directional_delta_m-b.directional_delta_m);
  for(const choice of choices){
   if(searches>=24||attempts>=12)return null;
   searches++;
   const proposed=checkPose(draft,task.id,choice.pose);
   const change={task_id:task.id,task_name:task.name,part,field:'pose',before:task.pose??null,after:choice.pose,
    directed_m:quantize(choice.directional_delta_m),start:geometry.start_state};
   try{
    const body=index===lane.length-1?null:buildBody(proposed,parent);
    const checked=visit(proposed,{body},[...changes,change],index+1);
    if(checked)return checked;
   }catch(error){if(['CANCELLED','JOB_TIMEOUT'].includes(error.code))throw error;}
  }
  return null;
 };
 try{return visit(plan,baseline,[],0);}
 catch(error){
  if(['CANCELLED','JOB_TIMEOUT'].includes(error.code))throw error;
  return null;
 }
}

function checkTool(plan,parent,pair,{secondaryDirection}={}){
 const {compileExact}=require('./r15-execute.cjs');
 let baseline,rows=[];
 try{
  baseline=compileExact(plan,parent);
  rows=baseline.audit.rows.filter(c=>pair.requirements.some(r=>r.id===c.requirement_id));
 }catch(error){
  if(!error.compiledCandidate)throw error;
  baseline=error.compiledCandidate;
  rows=baseline.checks.rows.filter(c=>pair.requirements.some(r=>r.id===c.requirement_id));
 }
 const checked=search(plan,parent,{groups:[{...pair,rows}],baseline,secondaryDirection,
  compile:(draft,artifact)=>compileExact(draft,artifact,plan)});
 if(!checked)return {status:'NO_CHECKED_BILATERAL_GEOMETRY',changes:[],failed_measurements:rows,
  allowed_action:'Revise the unlocked approach pose or other design inputs; preserve user direction, timing and protected tracks.'};
 const {receipt,result}=checked;
 return {status:'CHECKED_BILATERAL_GEOMETRY',stage:'compiled_unpublished',changes:receipt.changes,
  actual:receipt.actual,trial_count:receipt.attempts,timing_unchanged:true,eye_curves_unchanged:receipt.eye_curves_unchanged,
  body_sha256:result.facts.body_sha256,eye_sha256:result.facts.eye_sha256,
  allowed_action:'Use the paired poses together in this draft. Preserve the existing events, timing and other parts.'};
}

module.exports={RULE,GUIDE,group,fromFailure,search,searchSequence,checkTool,performedTasks};

