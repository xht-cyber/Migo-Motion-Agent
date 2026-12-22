'use strict';

const {isDeepStrictEqual:equal}=require('node:util');
const {PHYSICAL}=require('./r15-measurement.cjs');
const {legalAxes}=require('./r15-action-shapes.cjs');
const rows=value=>Array.isArray(value)?value:[];
const parts={eyes:['left_eye','right_eye'],arms:['left_arm','right_arm']};
const expand=value=>[...new Set(rows(value).flatMap(part=>parts[part]||[part]))];
const eyeSide={left_eye:'left',right_eye:'right'};
const eyePredicates={blink:'blink_count',gaze:'eye_direction',eyelid:'eyelid_level',smile:'smile_level'};
const hasName=(actions,name)=>typeof name==='string'&&name.length>0&&actions.filter(a=>a?.name===name).length===1;
const sides=side=>side==='both'?Object.values(eyeSide):Object.values(eyeSide).filter(value=>value===side);
const ARM_GOAL='bailian-creative-arm-direction-1';

function bind(draft,log,{creative=false}={}){
 const {plan,intent}=draft;
 const actions=[...rows(plan.tasks),...rows(plan.eyes)].filter(row=>row&&typeof row==='object');
 const requirements=intent.requirements.filter(Boolean);
 for(const task of rows(plan.tasks)){
  if(!task||typeof task!=='object')continue;
  const axes=legalAxes(task.part==='both_arms'?'arms':task.part);
  const poses=[['pose',task.pose],['excursion',task.excursion],...rows(task.points).map((p,i)=>['points.'+i+'.pose',p?.pose])];
  for(const [field,pose] of poses){
   if(!pose||typeof pose!=='object'||Array.isArray(pose))continue;
   for(const [axis,before] of Object.entries(pose)){
    if(!axes.includes(axis)||typeof before!=='string'||!/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(before)||!Number.isFinite(Number(before)))continue;
    pose[axis]=Number(before);
    log.push({rule:'bailian-joint-numeric-string-1',task:task.name,field:field+'.'+axis,before,after:pose[axis],semantic_change:false});
   }
  }
 }
 const eyes=actions.filter(event=>Object.hasOwn(eyePredicates,event.kind??event.tool));
 for(const eye of eyes){
  const kind=eye.kind??eye.tool;
  if(eye.side!==undefined||eye.part!==undefined||!hasName(actions,eye.name))continue;
  const typed=requirements.filter(r=>r.predicate===eyePredicates[kind]&&
   (r.tasks===undefined||equal(r.tasks,[eye.name])));
  const matching=typed.filter(r=>r.tasks?.length||eyes.filter(e=>(e.kind??e.tool)===kind).length===1);
  const choices=[...new Set(matching.map(r=>{
   const same=kind==='gaze'?r.direction===eye.direction:r.value===(kind==='blink'?(eye.cycles??1):eye.level);
   if(!same)return null;
   const p=expand(r.parts);
   return p.length===2&&p.every(part=>Object.hasOwn(eyeSide,part))?'both':p.length===1?eyeSide[p[0]]??null:null;
  }))];
  const inferred=choices.length===1&&choices[0];
  const optionalBlink=creative&&kind==='blink'&&!typed.length&&eyes.filter(e=>(e.kind??e.tool)==='blink').length===1;
  if(!inferred&&!optionalBlink)continue;
  eye.side=inferred||'both';
  log.push({rule:inferred?'bailian-eye-subject-from-requirement-1':'bailian-undirected-creative-blink-1',task:eye.name,side:eye.side});
 }
 if(!creative)return;
 for(const [index,eye] of eyes.entries()){
  if((eye.kind??eye.tool)!=='eyelid'||!eye.at||eye.hold_until||!hasName(actions,eye.name)||!sides(eye.side).length)continue;
  const sameLane=eyes.filter(event=>event!==eye&&['eyelid','blink'].includes(event.kind??event.tool)&&
   sides(event.side).some(side=>sides(eye.side).includes(side)));
  const earlier=sameLane.filter(event=>(event.kind??event.tool)==='blink'&&eyes.indexOf(event)<index&&equal(event.at,eye.at));
  if(earlier.length!==1||sameLane.some(event=>event!==earlier[0]&&equal(event.at,eye.at))||!hasName(actions,earlier[0].name))continue;
  const at={task:earlier[0].name,event:'motion_end'};
  log.push({rule:'bailian-unlocked-eyelid-after-blink-1',task:eye.name,before:eye.at,after:at});
  eye.at=at;
 }
}

function bindArmGoals(draft,body,original,log){
 const armParts=parts.arms;
 for(const task of body){
  const direction=task.pose?.upper,chosen=expand([task.part]);
  if(task.tool!=='move'||task.round_trip||!chosen.every(part=>armParts.includes(part))||
     !Object.hasOwn(PHYSICAL,direction)||Object.keys(task.pose).length!==1||!hasName([...body,...rows(draft.plan.eyes)],task.name))continue;
  const matching=original.filter(r=>['direction','moves','arm_elevation'].includes(r.predicate)&&
   (!r.tasks?.length||equal(r.tasks,[task.name]))&&expand(r.parts).some(part=>chosen.includes(part)));
  if(!matching.length||matching.some(r=>r.direction!==direction||r.scope||r.value!==undefined||r.endpoint)||
     !chosen.every(part=>matching.some(r=>expand(r.parts).includes(part)))||
     matching.some(r=>!r.tasks?.length&&body.filter(other=>other.tool==='move'&&expand([other.part]).some(part=>chosen.includes(part))).length!==1))continue;
  log.push({rule:ARM_GOAL,task:task.name,parts:chosen,direction,before:task.pose});
  delete task.pose;
  draft.intent.requirements.push({origin:'system_design',predicate:'direction',parts:chosen,tasks:[task.name],direction});
 }
}

function armGoal(plan,task,group){
 if(plan.operation!=='create'||task.tool!=='move'||task.pose!==undefined)return null;
 const legacy=require('./r15-draft-interface.cjs').usesBailianFields(plan.draft_interface_policy)&&
  plan.normalization.find(row=>row.rule===ARM_GOAL&&row.task===(group||task.group_name||task.name)&&
   expand([task.part]).every(part=>row.parts.includes(part)));
 const quick=require('./r15-publication.cjs').usesVisibleAmplitude(plan.publication_policy);
 const ordinaryOutward=plan.ordinary_outward_presentation===true&&legacy?.direction==='outward';
 if((!quick&&!ordinaryOutward)||!parts.arms.includes(task.part))return legacy||null;
 const Amplitude=require('./r15-motion-amplitude.cjs');
 const names=[group,task.id,task.group_name,task.name].filter(Boolean);
 const requirements=plan.semantic_contract.requirements;
 const text=[plan.original_input,...(plan.semantic_context||[]).map(turn=>turn.text)].join('\n');
 const applied=Amplitude.armEligible({...task,group_name:group||task.group_name},requirements,
  text,plan.amplitude);
 const emphasizeOutward=applied&&Amplitude.outwardPresentation(text);
 if(legacy)return applied&&(quick||emphasizeOutward)?{...legacy,visible:true,emphasizeOutward}:legacy;
 if(!applied)return null;
 const directions=new Set(requirements.filter(r=>['direction','moves'].includes(r.predicate)&&
  Object.hasOwn(PHYSICAL,r.direction)&&(!r.scope||['all','tasks'].includes(r.scope.kind))&&
  r.tasks?.some(name=>names.includes(name))&&(!r.parts?.length||expand(r.parts).includes(task.part))).map(r=>r.direction));
 if(directions.size!==1)return null;
 const [direction]=directions;
 if(require('./r15-capability-dialogue.cjs').blocked(direction)||task.direction!==undefined&&task.direction!==direction)return null;
 return {direction,before:null,visible:true,emphasizeOutward};
}

function solveArmGoal(plan,task,goal,incoming,start){
 const result=require('./r15-dialogue-tools.cjs').geometry({part:task.part,direction:goal.direction,task:task.id},{
  prepared:plan,start:{q:incoming,source:{kind:'compiler_incoming_state',task_id:task.id,time_s:start}},
  emphasizeOutward:goal.emphasizeOutward
 });
 const proof=require('./r15-arm-motion-review.cjs').directionProof;
 const eligible=result.candidates.filter(candidate=>{
  const [x,y,z]=candidate.hand_m.map((end,i)=>end-result.start_hand_m[i]);
  return proof({lateral:x,vertical:y,forward:z,outward:task.part==='left_arm'?x:-x},goal.direction).pass;
 });
 const chosen=(goal.visible&&require('./r15-motion-amplitude.cjs').expressiveArm({...result,candidates:eligible},task.part,goal.direction))||
  eligible.find(candidate=>candidate.preference==='moderate')||eligible[0];
 if(!chosen)require('./r15-contract.cjs').fail('SOLVER','未从这段实际起姿找到满足方向的手部姿态',{
  task:task.name,part:task.part,direction:goal.direction,start_s:start,search_status:result.status,physical_unreachable_proven:false
 });
 return {pose:chosen.pose,receipt:{rule:'r15-single-arm-geometry-1',strategy:'typed_direction_from_compiler_incoming_state',
  changes:[{task_id:task.id,task_name:task.name,part:task.part,before:goal.before,after:chosen.pose,
   direction:goal.direction,directed_m:chosen.directional_delta_m,start:result.start_state}],evaluations:result.evaluations,
   ...(goal.visible?{amplitude_default:require('./r15-motion-amplitude.cjs').RULE}:{})}};
}

module.exports={bind,bindArmGoals,armGoal,solveArmGoal};
