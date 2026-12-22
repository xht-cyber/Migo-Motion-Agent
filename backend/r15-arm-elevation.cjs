'use strict';

const K=require('../public/preview-assets/body-kinematics.js');
const {definition}=require('./generated-solver.cjs');
const POLICY='r15-arm-elevation-1';
const ARMS=['left_arm','right_arm'];
const DIRECTIONS=['horizontal','slightly_up'];
const LEVEL_TOLERANCE=3;
const SLIGHT_RISE=[2,12];
const GUIDE='“手臂抬到水平”是到位姿态，请用 {predicate:"arm_elevation",origin:"user_explicit",parts:[手臂],tasks:[到位任务],direction:"horizontal"}。随后再稍抬时另用 direction:"slightly_up"，tasks 指向第二段，other_tasks 指向水平段。这里的 direction 是该谓词的姿态选项；水平移动仍用方向或位移需求。按实测反馈的 suggested_pose 修正具体任务，保持原时序及其他部位。';

function armVector(part,q,rig=definition(),state=K.state(rig,q)){
 const left=part==='left_arm';
 const pivot=rig.controls.find(c=>c.key===(left?'upperL':'upperR'));
 const point=K.scale(pivot.pivot,rig.scale??rig.frame.source_scale);
 return K.sub(state.tasks[left?'left_hand':'right_hand'],K.transform(state.mats[pivot.joints[0]],point));
}

function angle(part,q,rig=definition()){
 const [x,y,z]=armVector(part,q,rig);
 return Math.atan2(y,Math.hypot(x,z))*180/Math.PI;
}

function solveUpper(part,q,target,rig){
 const id=part==='left_arm'?'Param46':'Param23';
 const motion=require('./runtime-v04/core.cjs');
 const bounds=motion.G.resolve(motion.config,{bodyOnly:true}).ranges[require('./runtime-v04/generated.cjs').IDS.indexOf(id)];
 const value=u=>bounds[0]+(u+1)*(bounds[1]-bounds[0])/2;
 const error=u=>angle(part,{...q,[id]:value(u)},rig)-target;
 const candidates=[];
 let low=-1,lowError=error(low);
 for(let step=1;step<=24;step++){
  const upper=-1+step/12,upperError=error(upper);
  if(Math.abs(lowError)<1e-8)candidates.push(low);
  if(lowError*upperError<0){
   let a=low,b=upper;
   for(let i=0;i<28;i++){
    const mid=(a+b)/2;
    if(error(mid)*lowError>0)a=mid;else b=mid;
   }
   candidates.push((a+b)/2);
  }
  if(step===24&&Math.abs(upperError)<1e-8)candidates.push(upper);
  low=upper;lowError=upperError;
 }
 candidates.sort((a,b)=>Math.abs(value(a)-q[id])-Math.abs(value(b)-q[id]));
 return candidates.length?+candidates[0].toFixed(7):null;
}

function measure(r,p,facts,sample){
 if(p.arm_elevation_policy!==POLICY)return{pass:false,insufficient:true,actual:{reason:'Missing arm elevation policy'}};
 const rig=definition();
 const match=(part,refs)=>facts.windows.filter(w=>w.part===part&&refs.some(ref=>
  [w.id,w.name,p.tasks.find(t=>t.id===w.id)?.group_name].includes(ref)));
 const rows=r.parts.map(part=>{
  const ends=match(part,r.tasks||[]),bases=match(part,r.other_tasks||[]);
  const relative=r.direction==='slightly_up';
  if(ends.length!==1||relative&&(bases.length!==1||bases[0].end>ends[0].start+1e-5))
   return{part,pass:false,insufficient:true,reason:'Bind a unique arrival and, for a slight rise, one completed earlier same-arm task'};
  const endpoint=ends[0],q=sample(endpoint.arrival),actual=angle(part,q,rig);
  const reference=relative?angle(part,sample(bases[0].arrival),rig):0;
  const bounds=relative?SLIGHT_RISE:[-LEVEL_TOLERANCE,LEVEL_TOLERANCE];
  const prior=relative&&p.semantic_contract.requirements.some(a=>a.predicate==='arm_elevation'&&a.direction==='horizontal'&&
   a.parts.includes(part)&&match(part,a.tasks||[]).some(w=>w.id===bases[0].id));
  const delta=actual-reference,pass=delta>=bounds[0]&&delta<=bounds[1]&&(!prior||Math.abs(reference)<=LEVEL_TOLERANCE);
  const task=p.tasks.find(t=>t.id===endpoint.id);
  let suggested;
  if(!pass&&task?.tool==='move'&&!task.round_trip&&(p.amplitude??1)===1&&(task.amplitude??1)===1){
   const goal=relative?(prior?0:reference)+7:0;
   const upper=solveUpper(part,q,goal,rig);
   if(upper!==null)suggested={...task.pose,upper};
  }
  return{part,task:endpoint.id,task_name:endpoint.name,arrival_s:endpoint.arrival,elevation_degrees:actual,
   reference_degrees:reference,delta_degrees:delta,allowed_delta_degrees:bounds,pass,
   ...(suggested?{suggested_pose:suggested,repair:'Use this endpoint candidate for the named task, then recheck the entire curve'}:{})};
 });
 return{pass:rows.length>0&&rows.every(r=>r.pass),insufficient:rows.some(r=>r.insufficient),actual:{coordinate:'robot_shoulder_to_hand_above_horizontal',parts:rows}};
}

// Detect a missing measurable constraint only for explicit arrival wording.
// Side, reference task and trajectory remain decisions of the model.
function checkCoverage(text,requirements,fail,{generalAngles=false}={}){
 const clauses=text.split(/[，,。！？!?；;\n]/u).map(t=>t.replace(/\s/gu,''));
 const wording=generalAngles?
  /(?:抬|举)(?:起|高|起来)?(?:到|至)(?:与地面)?(?:大致|基本|接近)?(?:水平(?:位置|姿势|高度|状态)?|和地面平行|与地面平行)(?:$|后|就|再|然|并|时|停|保持)/u:
  /(?:抬|举)(?:起|高|起来)?(?:到|至)(?:与地面)?(?:大致|基本|接近)?水平(?:位置|姿势|高度|状态)?(?:$|后|就|再|然|并|时|停|保持)/u;
 const level=clauses.findIndex(t=>!/[不别没未]|已经|如果|能否|是否/u.test(t)&&wording.test(t));
 if(level<0)return;
 const required=['horizontal'];
 if(clauses.slice(level).some(t=>!/[不别没未]/u.test(t)&&/(?:再|接着|随后|然后)(?:稍(?:微|稍)?|轻轻)(?:向上|往上|上)?(?:抬|举)/u.test(t)))required.push('slightly_up');
 const explicit=requirements.filter(r=>r.origin==='user_explicit');
 const clause=clauses[level];
 const bilateral=/双(?:臂|手)|两(?:臂|只手)/u.test(clause);
 const sides=bilateral?ARMS:ARMS.filter(part=>(part==='left_arm'?/左(?:臂|手)/u:/右(?:臂|手)/u).test(clause));
 const subjects=generalAngles&&sides.length?sides:[null];
 const applies=(r,part)=>!part||r.parts.includes(part);
 const horizontal=(r,part)=>applies(r,part)&&(r.predicate==='arm_elevation'&&r.direction==='horizontal'||
  generalAngles&&r.predicate==='arrival_target'&&r.parts.every(p=>ARMS.includes(p))&&
  r.endpoint?.kind==='angles'&&r.endpoint.elevation_deg===0);
 const slight=(r,part)=>{
  if(!applies(r,part))return false;
  if(r.predicate==='arm_elevation'&&r.direction==='slightly_up')return true;
  const e=r.endpoint;
  if(!generalAngles||r.predicate!=='arrival_target'||e?.kind!=='angle_change'||e.axis!=='elevation'||
     (e.reference&&e.reference!=='previous_arrival')||!r.other_tasks?.length||!r.parts.every(p=>ARMS.includes(p)))return false;
  const [min,max]=e.range_deg||[e.delta_deg,e.delta_deg];
  return min>=SLIGHT_RISE[0]&&max<=SLIGHT_RISE[1]&&explicit.some(previous=>
   horizontal(previous,part)&&previous.tasks?.some(task=>r.other_tasks.includes(task)));
 };
 const missing=required.filter(direction=>!subjects.every(part=>explicit.some(r=>
  direction==='horizontal'?horizontal(r,part):slight(r,part))));
 if(missing.length)fail('CONTRACT','原话中的手臂到位要求缺少实际角度验证',{path:'intent.requirements',missing,allowed_fix:GUIDE});
}

module.exports={armVector,solveUpper,POLICY,ARMS,DIRECTIONS,GUIDE,SLIGHT_RISE,angle,measure,checkCoverage};
