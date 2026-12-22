'use strict';

const Arm=require('./r15-arm-elevation.cjs');
const {definition}=require('./generated-solver.cjs');
const {M}=require('./runtime-v04/core.cjs');

const POLICY='r15-paused-arm-lift-1';
const MIDPOINT=/(?:一半|半途|中途|半路|半程)[，,\s]*(?:先|稍|略|短暂)?(?:停|顿|定|悬)/u;
const CONTINUE=/(?:再|接着|随后|继续|然后)[^，,。！？!?；;]{0,8}(?:往上|向上|更高)[^，,。！？!?；;]{0,6}(?:抬|伸|举|够)|(?:再|接着|随后|继续|然后)(?:把手)?(?:抬|伸|举)(?:得)?更高/u;
const EXPLICIT=/(?:水平|平行|垂直|齐[肩腰]|仰角|俯角|角度|[上下左右前后到至抬举][^，,。！？!?；;]{0,10}(?:度|厘米|公分|毫米)|大幅|小幅|摆幅|幅度|尽量[高低]|举过头|过头顶|头顶|摸头|头侧|够高处|抬得很高|最高点|(?:抬|举)(?:到|至)[^，,。！？!?；;]{0,10}(?:高度|肩|胸|头|腰|上方))/u;
const POSE_REQUIREMENTS=new Set(['arrival_target','arm_elevation','target','in_region','forbidden_region','amplitude_larger','amplitude_smaller']);
const refers=(r,t)=>(r.tasks||[]).some(name=>[t.id,t.name,t.group_name].includes(name));
const targetAngles=[0,7];
const limbs={left_arm:/左(?:手|臂|胳膊)/u,right_arm:/右(?:手|臂|胳膊)/u};
const bothLimbs=/(?:双|两|左右)(?:手|臂|胳膊)/u;
const staged=quote=>typeof quote==='string'&&MIDPOINT.test(quote)&&CONTINUE.test(quote);

function bind(plan){
 if(plan.operation!=='create'||plan.amplitude!==1)return;
 const reqs=plan.semantic_contract.requirements;
 for(const part of Arm.ARMS){
  const moves=plan.tasks.filter(t=>t.part===part);
  if(moves.length!==2||moves.some(t=>t.tool!=='move'||t.round_trip||(t.amplitude??1)!==1))continue;
  const second=moves.find(t=>t.start?.after&&moves.some(other=>other!==t&&
   [other.id,other.name,other.group_name].includes(t.start.after)));
  const first=second&&moves.find(t=>t!==second);
  if(!first||!(first.hold_s>0)||!(second.start.event==='hold_end'||
     ['end','motion_end','arrival'].includes(second.start.event)&&(second.start.offset_s??0)>=first.hold_s-1e-7))continue;
  const related=reqs.filter(r=>r.parts.includes(part)&&(!r.tasks?.length||moves.some(t=>refers(r,t))));
  if(related.some(r=>POSE_REQUIREMENTS.has(r.predicate)||
   r.predicate==='direction'&&r.direction!=='up'))continue;
  const own=limbs[part],other=limbs[Arm.ARMS.find(p=>p!==part)];
  const original=plan.original_input.split(/[。！？!?；;\r\n]/u);
  const witnesses=original.filter(sentence=>staged(sentence)&&
   (bothLimbs.test(sentence)||own.test(sentence)&&!other.test(sentence)));
  const quote=related.find(r=>r.origin==='user_explicit'&&r.predicate==='before'&&refers(r,first)&&
   [second.id,second.name,second.group_name].some(n=>r.other_tasks?.includes(n))&&staged(r.quote))?.quote||
   (witnesses.length===1?witnesses[0]:null);
  if(!quote||EXPLICIT.test(quote))continue;
  const context=[plan.original_input,...related.map(r=>r.quote)].join('。').split(/[。！？!?；;\r\n]/u);
  if(context.filter(sentence=>sentence.includes(quote)||own.test(sentence)||bothLimbs.test(sentence)).some(sentence=>EXPLICIT.test(sentence)))continue;
  const rig=definition(),toInput=require('./r12-compile.cjs').pose;
  const initial=toInput(part,first.pose),firstUpper=Arm.solveUpper(part,{...rig.standby,...initial},targetAngles[0],rig);
  const latter=toInput(part,second.pose);
  const secondUpper=Arm.solveUpper(part,{...rig.standby,...initial,...latter},targetAngles[1],rig);
  if(firstUpper===null||secondUpper===null)continue;
  for(const [i,[t,upper]] of [[first,firstUpper],[second,secondUpper]].entries()){
   const before=t.pose;
   t.pose={...t.pose,upper};
   plan.normalization.push({rule:POLICY,task:t.id,part,source_quote:quote,target_elevation_deg:targetAngles[i],
    before,after:t.pose,authority:'default_design_for_unspecified_waypoint'});
  }
 }
}

function verify(plan,windows,body){
 const choices=plan.normalization.filter(row=>row.rule===POLICY);
 if(!choices.length)return [];
 const rig=definition();
 return choices.map(choice=>{
  const {task,part,target_elevation_deg:target}=choice;
  const w=windows.find(row=>row.id===task&&row.part===part);
  const actual=w?Arm.angle(part,Object.fromEntries(body.map(m=>[m.id,M.evaluate(m,w.arrival,-1)[0]])),rig):null;
  const status=Number.isFinite(actual)?Math.abs(actual-target)<=3?'satisfied':'violated':'insufficient';
  return {requirement_id:'design.paused_lift.'+task,predicate:'paused_lift_elevation',status,
   actual:{task,part,arrival_s:w?.arrival,expected_elevation_deg:target,elevation_deg:actual,tolerance_deg:3}};
 });
}

const GUIDE='普通手臂分段抬起，在半程暂停后继续往上、两段都没有指定到位高度时，把两个 move 按 hold_end 衔接，并写 before 及两段向上。默认中间姿态是肩高水平，末段再略抬。明确的角度、区域、最大幅度和其他姿态要求用实际验收谓词，优先实现。';
module.exports={bind,verify,GUIDE};
