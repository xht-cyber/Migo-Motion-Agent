'use strict';

// Reference control names and ranges are from the supplied eye parameter table.
// Normalized controls drive the existing Maya preview. The separate export
// below does not certify model binding or real screen playback.
const CHANNELS={
 'logic.left.open':{id:'ParamEyeLOpen',min:0,max:2,default:2},
 'logic.right.open':{id:'ParamEyeROpen',min:0,max:1,default:1},
 'logic.left.smile':{id:'ParamEyeLSmile',min:0,max:1,default:0},
 'logic.right.smile':{id:'ParamEyeRSmile',min:0,max:1,default:0}
};
const kinds=['eyelid','smile'];
const predicates={eyelid_level:'eyelid',smile_level:'smile'};
const isExpression=kind=>kinds.includes(kind);
const axis=kind=>kind==='eyelid'?'open':'smile';
const lane=kind=>['eyelid','blink'].includes(kind)?'lid':kind==='smile'?'smile':'gaze';
const neutral=kind=>kind==='eyelid'?1:0;
const GUIDE='眼睑开合与笑眼在 eyes 中独立安排。比如左眼半眯用 {name:"squint",kind:"eyelid",side:"left",level:0.5,move_s:0.2,hold_s:1}，并写 {origin:"user_explicit",predicate:"eyelid_level",parts:["left_eye"],tasks:["squint"],value:0.5,unit:"normalized"}。开合 level=0 闭眼，1 正常睁开。笑眼用 kind:"smile" 和独立的 smile_level 需求，level=0 无笑眼，1 最强。明确持续时长用 hold_s 加引用同名事件的 hold 需求，或用 hold_until 绑定结束事件。要闭到结束，另声明该眼 final_state:hold，tasks 引用同一个眼睑事件，只保持被指定的通道。眨眼仍用 blink；视线仍用 gaze。笑眼、开合和视线可并行，眨眼与同侧开合不能重叠。保留他侧与未要求变化的通道。';

function keepsLane(plan,side,kind,event){
 const ids=plan.terminal_hold_requirement_ids||[];
 return plan.semantic_contract.requirements.some(r=>ids.includes(r.id)&&
  r.parts.some(p=>p==='eyes'||p===side+'_eye')&&(!r.tasks?.length||
   plan.eyes.some(e=>lane(e.kind)===lane(kind)&&(!event||e.id===event.id)&&
    [side,'both'].includes(e.side)&&r.tasks.some(ref=>ref===e.id||ref===e.name))));
}

function parameterMotion(logical){
 let points=0,segments=0;
 const curves=logical.Curves.flatMap(curve=>{
  const mapping=CHANNELS[curve.Id];
  if(!mapping)return [];
  const from=curve.Segments,scale=value=>mapping.min+(mapping.max-mapping.min)*value;
  const to=[from[0],scale(from[1])];
  points++;
  for(let i=2;i<from.length;){
   const kind=from[i++],count=kind===1?3:1;
   to.push(kind);
   for(let n=0;n<count;n++)to.push(from[i++],scale(from[i++]));
   segments++;
   points+=count;
  }
  return [{Target:'Parameter',Id:mapping.id,Segments:to}];
 });
 return {Version:3,Meta:{...logical.Meta,AreBeziersRestricted:false,CurveCount:curves.length,
  TotalSegmentCount:segments,TotalPointCount:points},Curves:curves};
}

module.exports={CHANNELS,kinds,predicates,isExpression,axis,lane,neutral,GUIDE,keepsLane,parameterMotion};

