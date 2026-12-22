'use strict';

const {BODY}=require('./r15-measurement.cjs');
const {RETURN_SECONDS}=require('./r15-default-ending.cjs');
const {isDeepStrictEqual:equal}=require('node:util');
const RULE='named-standby-return-1';
const GUIDE='可省略默认末态的 plan.end、end_scope 和 final_state；程序将未要求保持的部位回待机并按实测验收。明确保持到最后的部位只在 requirements 写一次 final_state/state:"hold"、目标 tasks、scope:{kind:"all"}。特殊的阶段末态仍单列。若回位有唯一共同触发，在 plan 写 return:{tasks:[最后到位任务名],at:{task:触发任务名,event:"arrival"或"hold_end"或"motion_end"},duration_s:可选回位时长}。tasks 列出每个实际要回位的轨道在回位前的最后任务，可引用身体和眼部。程序生成回位任务、共同回位实测和默认末态；不要重复填回位 move、回中眼部事件、return_together 或回位末态。需要不同回位时长、不同触发、回到非待机或触发尚不能唯一表达时，用原来的独立任务。方向、次数、具体停留、禁止项和其他明确要求继续保留。';
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const array=x=>Array.isArray(x)?x:[];
const eyeReturns={gaze:{direction:'center'},eyelid:{level:1},smile:{level:0}};
const expand=part=>part==='arms'?['left_arm','right_arm']:part==='eyes'?['left_eye','right_eye']:[part];
const eyeParts=side=>side==='both'?expand('eyes'):['left','right'].includes(side)?[side+'_eye']:[];
const makeLane=(node,eye)=>eye?eyeParts(node.side):BODY.includes(node.part)||node.part==='arms'?expand(node.part):[];
const shared=(a,b)=>a.some(value=>b.includes(value));
const named=(nodes,name)=>{
 const matches=nodes.filter(node=>node?.name===name);
 return matches.length===1?matches[0]:null;
};
const duration=(value,min,max)=>Number.isFinite(value)&&value>=min&&value<=max;

function bind(raw,log,fail,{trackReturn=false}={}){
 if(raw?.action!=='draft'||!object(raw.plan)||!Object.hasOwn(raw.plan,'return'))return raw;
 const reject=(field,message)=>fail('FORMAT',message,{path:'plan.return'+field,
  allowed_fix:'Use one unique clock and name only the last task of each returning channel. Remove the shorthand and use explicit return tasks if it is ambiguous.'});
 const {plan,intent}=raw,group=plan.return;
 if(plan.operation!=='create'||!object(group)||Object.keys(group).some(key=>!['tasks','at','duration_s'].includes(key))||
    !Array.isArray(group.tasks)||!group.tasks.length||group.tasks.some(name=>typeof name!=='string'||!name)||
    new Set(group.tasks).size!==group.tasks.length||!Array.isArray(plan.tasks)||!Array.isArray(plan.eyes??[])||
    !Array.isArray(intent?.requirements))
  reject('','共同回位需明确列出动作任务及一个触发点。');
 const {at}=group;
 const absolute=object(at)&&Object.keys(at).length===1&&duration(at.at_s,0,120);
 const relative=object(at)&&Object.keys(at).every(key=>['task','event','offset_s'].includes(key))&&typeof at.task==='string'&&
  ['arrival','hold_end','motion_end'].includes(at.event)&&(at.offset_s===undefined||duration(at.offset_s,0,120));
 const body=plan.tasks,eyes=plan.eyes??[],nodes=body.concat(eyes);
 if(!absolute&&!(relative&&named(nodes,at.task)))reject('.at','共同回位的触发须唯一指向已有事件或明确秒数。');
 const seconds=group.duration_s??RETURN_SECONDS;
 if(!duration(seconds,.1,3))reject('.duration_s','共同回位时长应在 0.1 到 3 秒。');
 const participants=group.tasks.map(name=>{
  const node=named(nodes,name);
  if(!node)reject('.tasks','共同回位引用了缺失或重复的动作名。');
  const eye=eyes.includes(node),parts=makeLane(node,eye);
  if(!parts.length||eye&&!Object.hasOwn(eyeReturns,node.kind)||!eye&&['hold','return'].includes(node.tool))
   reject('.tasks','共同回位只接受有确定目标的身体动作、视线或眼睑事件。');
  const later=(eye?eyes:body).slice((eye?eyes:body).indexOf(node)+1);
  if(later.some(next=>next&&(!eye||next.kind===node.kind)&&shared(parts,makeLane(next,eye))))
   reject('.tasks','回位前的任务后面仍有同轨动作，无法唯一确定回位位置。');
  return {node,eye,parts};
 });
 const tracks=participants.flatMap(({node,eye,parts})=>parts.map(part=>eye&&trackReturn?part+'/'+node.kind:part));
 if(new Set(tracks).size!==tracks.length)reject('.tasks','共同回位的同一运动通道重复。');
 const parts=[...new Set(participants.flatMap(p=>p.parts))];
 const held=intent.requirements.filter(r=>r?.predicate==='final_state'&&r.state==='hold'&&(!r.scope||r.scope.kind==='all'));
 for(const r of held){
  const heldTasks=array(r.tasks).map(name=>named(nodes,name)).filter(Boolean);
  if(shared(parts,array(r.parts).flatMap(expand).concat(heldTasks.flatMap(t=>makeLane(t,eyes.includes(t))))))
   reject('.tasks','要求保持到末尾的部位不能同时回位。');
 }
 const echoed=intent.requirements.flatMap((r,i)=>r?.predicate==='return_together'?[i]:[]);
 for(const i of echoed){
  const r=intent.requirements[i],refs=array(r.tasks).map(name=>named(nodes,name));
  const stated=[...new Set(array(r.parts).flatMap(expand).concat(refs.filter(Boolean).flatMap(t=>makeLane(t,eyes.includes(t)))))];
  if(parts.length<2||refs.some(t=>!t)||!equal(stated.toSorted(),parts.toSorted())||
     r.scope!==undefined&&!equal(r.scope,{kind:'interval',from:at})||echoed.length>1)
   reject('.tasks','简式回位与单列的回位参与部位或触发点不一致。');
 }
 const draft=structuredClone(raw);
 draft.plan.eyes??=[];
 delete draft.plan.return;
 let index=0;
 const names=new Set(nodes.map(n=>n?.name));
 const added=participants.map(({node,eye})=>{
  let name;
  do{name='回待机'+(++index);}while(names.has(name));
  names.add(name);
  if(eye){
   draft.plan.eyes.push({name,side:node.side,kind:node.kind,...eyeReturns[node.kind],move_s:seconds,at:structuredClone(at)});
  }else{
   const start=absolute?{at_s:at.at_s}:{after:at.task,event:at.event,...(at.offset_s===undefined?{}:{offset_s:at.offset_s})};
   const pose=node.part==='head'?{yaw:0,pitch:0,roll:0,lift:.5}:{upper:-.5,lower:0};
   draft.plan.tasks.push({name,part:node.part,tool:'move',pose,duration_s:seconds,start});
  }
  return name;
 });
 if(parts.length>1){
  const scope={kind:'interval',from:structuredClone(at)};
  if(echoed.length)Object.assign(draft.intent.requirements[echoed[0]],{parts,tasks:added,scope});
  else draft.intent.requirements.push({origin:'system_design',predicate:'return_together',parts,tasks:added,scope});
 }
 log.push({rule:RULE,at:structuredClone(at),from_tasks:[...group.tasks],added_tasks:added,parts,duration_s:seconds});
 return draft;
}

module.exports={RULE,GUIDE,bind};
