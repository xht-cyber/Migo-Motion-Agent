'use strict';

const {isDeepStrictEqual:equal}=require('node:util');
const {eyeEvent}=require('./r15-bailian-create.cjs');
const Events=require('./r15-events.cjs');
const fail=(code,message,evidence)=>require('./r15-contract.cjs').fail(code,message,evidence);
const list=value=>Array.isArray(value)?value:[];
const own=(value,key)=>Object.hasOwn(value,key);

function mergeEyeCopies(plan,log,{same,reference}){
 const tasks=list(plan.tasks),eyes=list(plan.eyes);
 if(!tasks.length||!eyes.length)return;
 const fields=require('./r15-contract.cjs').schema({eventPolicy:Events.POLICY,eyeExpressions:true,nearHead:true}).properties.eyes.items.properties;
 const routed=new Set(),problems=[];
 const canonical=raw=>eyeEvent(raw,fields,{solver:true});
 for(const [i,raw] of tasks.entries()){
  const a=canonical(raw);
  if(!a?.name)continue;
  const partners=eyes.flatMap((r,j)=>r?.name===a.name?[j]:[]);
  if(partners.length!==1||tasks.filter(t=>t?.name===a.name).length!==1)continue;
  const [j]=partners,b=canonical(eyes[j]);
  if(!b)continue;
  const merged={...a,...b};
  const shared=Object.keys(a).filter(key=>own(b,key)&&!equal(a[key],b[key]));
  for(const key of shared.slice()){
   const x=reference(a[key]),y=reference(b[key]);
   if(!['at','hold_until'].includes(key))continue;
   if(same(x,y)){
    shared.splice(shared.indexOf(key),1);
    continue;
   }
   // A self dependency has no time. Its mirror may supply a real trigger.
   // A lone self dependency is checked after the join and is kept for repair.
   if(key==='at'&&((x?.task===a.name&&y?.task&&y.task!==a.name)||(y?.task===a.name&&x?.task&&x.task!==a.name))){
    merged.at=x.task===a.name?b.at:a.at;
    shared.splice(shared.indexOf(key),1);
    log.push({rule:'bailian-self-reference-resolved-by-authored-copy-1',task:a.name,invalid:x.task===a.name?a.at:b.at,adopted:merged.at});
   }
  }
  if(shared.length){
   problems.push({path:'plan.eyes.'+j,copy_path:'plan.tasks.'+i,task_name:a.name,
    fields:shared.map(field=>({field,actual:b[field],conflicting_value:a[field]})),
    allowed_fix:'Keep one authoritative eye action with the requested side, target and trigger. Retain that action name and all downstream references.'});
   continue;
  }
  eyes[j]=merged;routed.add(i);
  log.push({rule:'bailian-one-eye-action-identity-1',task:a.name,source_paths:['plan.tasks.'+i,'plan.eyes.'+j],
   canonical:merged,semantic_change:false});
 }
 if(problems.length)fail('REFERENCE','同一眼部动作的两份定义包含冲突',{diagnostics:problems});
 if(routed.size)plan.tasks=tasks.filter((_,i)=>!routed.has(i));
}

function diagnoseReferences(plan,{table,reference}){
 const nodes=table.entries,paths=new Map([
  ...list(plan.tasks).map((t,i)=>[t,'plan.tasks.'+i]),...list(plan.eyes).map((t,i)=>[t,'plan.eyes.'+i])
 ]);
 const names=new Set(nodes.map(t=>t.name)),problems=[];
 for(const t of nodes)for(const field of ['start','at','hold_until']){
  const ref=reference(t[field]);
  if(!ref?.task||ref.task==='group'||ref.task!==t.name&&names.has(ref.task))continue;
  const reason=ref.task===t.name?'self_reference':'unknown_reference';
  problems.push({path:paths.get(t)+'.'+field,task_name:t.name,actual_value:t[field],reason,
   available_sources:nodes.filter(n=>n!==t).map(n=>({task:n.name,part:n.part??n.side})),
   allowed_fix:reason==='self_reference'?
    'Use the actual preceding action event. For an independent initial action use at_s:0 only when the original order makes it the first action. Never reference the action itself.':
    'Use the exact name of an existing preceding action. Do not rename or remove unrelated actions.'});
 }
 return problems;
}


function diagnoseRequirements(requirements,table,{reference,same,subjects,milestones=false}){
 const diagnostics=[];
 const add=(index,field,actual_value,reason,allowed_fix)=>diagnostics.push({
  path:'intent.requirements.'+index+'.'+field,actual_value,reason,allowed_fix
 });
 for(const [i,r] of requirements.entries()){
  if(milestones&&r.predicate==='arm_elevation'&&r.direction==='slightly_up'&&
     (!r.other_tasks?.length||!r.tasks?.length))add(i,'other_tasks',{parts:r.parts,tasks:r.tasks,reference:r.other_tasks},'relative_arm_elevation_has_no_horizontal_basis',
    'Use slightly_up only for an actual lift after a named horizontal pose. If the user only asked the arms to open outward, keep that outward requirement. Apply the requested slight lift to the correct body part.');
  if(r.predicate==='hold'){
   if(!r.parts?.length)add(i,'parts',r.parts??null,'missing_hold_participants',
    'List the limbs, head or eyes that actually stay at their reached positions during this hold.');
   const lo=reference(r.scope?.from),hi=reference(r.scope?.to);
   const a=table.entries.find(t=>t.name===lo?.task),b=table.entries.find(t=>t.name===hi?.task);
   if(lo?.event==='arrival'&&hi?.event==='arrival'&&a?.side&&b?.side&&
      same(reference(a.at),reference(b.at))&&Number.isFinite(a.move_s)&&Number.isFinite(b.move_s)&&Number.isFinite(r.value)){
    const available=b.move_s-a.move_s+(hi.offset_s??0)-(lo.offset_s??0);
    if(Math.abs(available-r.value)>1e-6)add(i,'scope',{from:lo,to:hi,planned_s:available,required_s:r.value},
     'arrival_gap_is_not_the_requested_hold',
     'Start the hold after all requested parts have arrived. Keep the exact hold seconds and use its end as the return trigger.');
   }
  }
  if(r.predicate==='continues_after'&&r.parts?.some?.(part=>part==='eyes'||part.endsWith('_eye'))&&Events.diagnostics(r).length)
   add(i,'scope',{parts:r.parts,tasks:r.tasks,other_tasks:r.other_tasks,value:r.value,scope:r.scope},'continuous_motion_window_not_bound',
    'For continuous motion give the actual moving subject and interval. If the original request calls for a hold and then shared return, use hold and return_together with the hold_end trigger.');
  if(r.predicate!=='direction'||r.parts?.length!==1||r.parts[0]!=='head'||!['left','right'].includes(r.direction))continue;
  if(r.axis==='roll'){
   add(i,'axis',{axis:r.axis,direction:r.direction},'head_tilt_uses_roll_arrival',
    'For a head tilt use arrival_target with angle_direction axes.roll; negative is robot-right and positive is robot-left. Keep the actual head task.');
   continue;
  }
  if(r.axis!==undefined&&r.axis!=='yaw')continue;
  const lane=table.entries.filter(t=>subjects(t).includes('head')&&t.tool==='move');
  const t=lane[0];
  if(!t||!r.tasks?.includes(t.name)||!Number.isFinite(t.pose?.yaw)||t.pose.yaw===0||
     (t.pose.yaw>0)===(r.direction==='left'))continue;
  add(i,'direction',{task_name:t.name,required:r.direction,target_yaw:t.pose.yaw},'head_yaw_aims_in_opposite_direction',
   'Keep the user direction and the timing. From configured standby, robot-left is positive yaw; robot-right is negative yaw.');
 }
 return diagnostics;
}

const GUIDE='同一眼部动作只在一个位置完整定义，可以用 plan.eyes，也可以把完整定义写在 plan.tasks，给它唯一的 name。其他动作通过这个 name 引用事件，不再复制一份。每个触发都引用另一个真实任务，第一段可从 0 秒开始。发现字段或引用错误时只修指定路径，保留已经核对的动作与要求。';

module.exports={mergeEyeCopies,diagnoseReferences,diagnoseRequirements,GUIDE};

