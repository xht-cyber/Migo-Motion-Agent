'use strict';

const RULE='default-visible-quick-motion-1';
const HEAD={yaw:.70,pitch:.62,roll:.52};
const ARM_PARTS=['left_arm','right_arm'];
const EYE_PARTS=['left_eye','right_eye'];
const DIRECTIONS={
 left:{x:-.6,y:0},right:{x:.6,y:0},up:{x:0,y:.6},down:{x:0,y:-.6},
 left_up:{x:-.6,y:.6},right_up:{x:.6,y:.6},left_down:{x:-.6,y:-.6},right_down:{x:.6,y:-.6},center:{x:0,y:0}
};
const GUIDE='快速新建时，未指定幅度就用清楚、舒展的动作。只要求手臂上抬或外展时可让程序按方向求解。自由单轴转头、俯仰、侧倾分别可用约 0.70、0.62、0.52 的归一化幅度，点头沿用参考曲线。轻微等幅度要求只作用在所指动作，明确的角度、位置和时序优先。';
const array=value=>Array.isArray(value)?value:[];
const names=task=>[task.id,task.name,task.group_name].filter(Boolean);
const refs=(task,row)=>array(row?.tasks).some(id=>names(task).includes(id));
const matches=(task,row,part)=>array(row?.tasks).length?refs(task,row):
 !array(row?.parts).length||row.parts.some(subject=>subject===part||
  subject==='arms'&&ARM_PARTS.includes(part)||subject==='eyes'&&part.endsWith('_eye'));

// This guard only disables a default. It never extracts a numeric target or
// overrides an explicit operation, source-bound requirement, or model angle.
function amplitudeConstrained(text=''){
 return typeof text==='string'&&/(?:轻轻|微微|轻微|小幅|微幅|稍微|少许|一点点|一丁点|幅度.{0,8}(?:小|不变|一样|照旧|保持)|别.{0,8}(?:抬|转|歪|张|摆|动)得?太|不要.{0,8}(?:幅度太大|抬太高|转太多)|仅.{0,5}(?:一点|一小)|窄幅|克制|半幅|cm\b|mm\b|(?:[\d零一二三四五六七八九十百半]|负|正)\s*(?:厘米|毫米|公分|米|度|°|%|％)|百分之|\b(?:slight(?:ly)?|subtle|tiny|small amplitude)\b)/iu.test(text);
}

function mentionedParts(clause){
 const parts=[];
 if(/头(?!发)|下巴/u.test(clause))parts.push('head');
 const namedEye=/(?:左|右)(?:侧的?)?(?:眼|眼睑)/u;
 if(/(?:双|两只|两边的|左右)眼/u.test(clause)||
    !namedEye.test(clause)&&/(?:眼睛|眼球|视线)/u.test(clause))parts.push(...EYE_PARTS);
 if(/(?:双|两(?:条|只|个)?|左右)(?:胳膊|手臂|臂|手)(?!边)/u.test(clause))parts.push(...ARM_PARTS);
 for(const [side,hint] of [['left','左'],['right','右']]){
  if(new RegExp(hint+'(?:侧的?)?(?:眼睑|眼)', 'u').test(clause))parts.push(side+'_eye');
  if(new RegExp(hint+'(?:侧的?)?(?:胳膊|手臂|臂|手(?!边|侧))','u').test(clause))parts.push(side+'_arm');
 }
 return parts;
}

// Scope only the decision to apply a default. An unassigned qualification
// keeps the conservative whole-request behavior.
function constrainedFor(part,text=''){
 if(typeof text!=='string')return false;
 return text.split(/[，,。；;！!？?\r\n]+/u).some(clause=>{
  if(!amplitudeConstrained(clause))return false;
  const subjects=mentionedParts(clause);
  return !subjects.length||subjects.includes(part);
 });
}

function armEligible(task,requirements,text,amplitude){
 return !constrainedFor(task.part,text)&&(amplitude===undefined||amplitude===1)&&
  (task.amplitude===undefined||task.amplitude===1)&&!task.round_trip&&
  !requirements.some(row=>row&&matches(task,row,task.part)&&
   ['target','arrival_target','arm_elevation','forbidden_region','in_region','amplitude_larger','amplitude_smaller'].includes(row.predicate));
}

function outwardPresentation(text=''){
 return !/(?:水平|平行地面|同一高度|高度不变|在原高度|不要(?:往上|抬|升)|别(?:往上|抬|升)|不抬高|不抬起|只.{0,5}(?:侧向|横向)|横着|横移|\bhorizontal(?:ly)?\b)/iu.test(text);
}

function broadOutward(candidates,start,axis,best){
 const eligible=candidates.filter(c=>{
  // Keep at least 90% of the strongest lateral displacement and a margin
  // inside the directional cone. The extra height is merely a free choice.
  const rise=c.hand_m[1]-start[1];
  return c.directional_delta_m>=.90*best&&rise>0&&
   c.directional_delta_m>=.34*Math.max(rise,Math.abs(c.hand_m[2]-start[2]));
 });
 return eligible.reduce((chosen,c)=>{
  const visible=Math.hypot(c.hand_m[axis]-start[axis],c.hand_m[1]-start[1]);
  return !chosen||visible>chosen.visible?{pose:c,visible}:chosen;
 },null)?.pose;
}

function expressiveArm(result,part,direction){
 const {directionProof}=require('./r15-arm-motion-review.cjs');
 const candidates=result.candidates.filter(item=>{
  const [x,y,z]=item.hand_m.map((value,i)=>value-result.start_hand_m[i]);
  return directionProof({lateral:x,vertical:y,forward:z,outward:part==='left_arm'?x:-x},direction).pass;
 });
 return candidates.find(item=>item.preference==='expressive')||candidates.find(item=>item.preference==='moderate')||candidates[0];
}

function bindHead(plan,intent,text,log){
 if(constrainedFor('head',text)||(plan.amplitude!==undefined&&plan.amplitude!==1))return;
 const tasks=array(plan.tasks).filter(t=>t?.part==='head');
 if(tasks.length!==1)return;
 const [task]=tasks;
 const field=task.tool==='oscillate'&&task.round_trip?'excursion':['move','tilt'].includes(task.tool)?'pose':null;
 const axes=Object.entries(task[field]||{});
 if(axes.length!==1||task.amplitude!==undefined&&task.amplitude!==1)return;
 const [[axis,value]]=axes;
 const minimum=field==='excursion'&&axis==='yaw'?.80:HEAD[axis];
 if(!minimum||!Number.isFinite(value)||Math.abs(value)<1e-6||Math.abs(value)>=minimum)return;
 if(array(intent.requirements).some(row=>row&&matches(task,row,'head')&&(
  ['target','amplitude_larger','amplitude_smaller','in_region','forbidden_region'].includes(row.predicate)||
  row.predicate==='arrival_target'&&!['direction','angle_direction'].includes(row.endpoint?.kind))))return;
 const before=task[field];
 task[field]={[axis]:Math.sign(value)*minimum};
 log.push({rule:RULE,part:'head',task:task.name,field,before,after:task[field]});
}

function bindEyes(plan){
 for(const eye of plan.eyes){
  if(eye.kind!=='gaze'||!Object.hasOwn(DIRECTIONS,eye.direction)||eye.direction==='center')continue;
  const sides=eye.side==='both'?['left_eye','right_eye']:[eye.side+'_eye'];
  if(sides.some(side=>constrainedFor(side,plan.original_input)||
     array(plan.semantic_context).some(turn=>constrainedFor(side,turn?.text))))continue;
  if(plan.semantic_contract.requirements.some(row=>sides.some(part=>matches(eye,row,part))&&
     ['target','amplitude_larger','amplitude_smaller','forbidden_region'].includes(row.predicate)))continue;
  eye.gaze_profile=RULE;
  plan.normalization.push({rule:RULE,eye:eye.id,direction:eye.direction,before:DIRECTIONS[eye.direction],after:gazeTarget(eye.direction,eye)});
 }
}

function gazeTarget(direction,eye){
 if(!Object.hasOwn(DIRECTIONS,direction))return undefined;
 const target=DIRECTIONS[direction];
 return eye?.gaze_profile===RULE?{x:target.x===0?0:Math.sign(target.x)*.70,y:target.y===0?0:Math.sign(target.y)*.70}:target;
}

function gazeTargets(plan,requirement,side){
 const base=gazeTarget(requirement.direction);
 if(!base)return [];
 const targeted=array(plan.eyes).filter(eye=>['gaze','hold'].includes(eye.kind)&&[side,'both'].includes(eye.side)&&
  eye.direction===requirement.direction&&(!array(requirement.tasks).length||refs(eye,requirement)));
 if(!targeted.some(eye=>eye.gaze_profile===RULE))return [base];
 const unique=new Map();
 for(const eye of targeted){
  const point=gazeTarget(requirement.direction,eye);
  unique.set(point.x+','+point.y,point);
 }
 return [...unique.values()];
}

module.exports={RULE,GUIDE,DIRECTIONS,amplitudeConstrained,constrainedFor,armEligible,outwardPresentation,broadOutward,expressiveArm,bindHead,bindEyes,gazeTarget,gazeTargets};
