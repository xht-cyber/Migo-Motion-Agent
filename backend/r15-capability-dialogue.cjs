'use strict';

// Confirmed for this Migo hardware profile. Other direction measurements
// remain available for archived artifacts and ordinary curve diagnostics.
const PROFILE={
 policy:'migo-arm-depth-confirmed-1',
 arm_motion:{parts:['left_arm','right_arm'],unavailable:['forward','backward'],
  supported_examples:['up','down','outward','inward'],source:'user_confirmed_device_capability'}
};
const GUIDE='先检查 motion_capabilities 与已确认的动作要求。该机器双臂能上下抬放、向两侧展开或收拢，不能沿前后轴主动伸缩。只有用户明确需要前后位移时，返回 ask_user、choice_kind:"permission"，用自然语言指出哪一步做不到并提出一个可保留其余要求的替代。不要默默更改方向、让用户填写内部参数、尝试反复求解，或把“手放在身前”的姿势描述一律当成要求向前移动。若用户已接受替代，结合实际回复继续；若不同意，只解释或等待新的选择。程序接口错误优先自己修。有限搜索失败时说清是哪一段没找到解，确实需要改变已确认目标才向用户请求许可。';

const entries=value=>Array.isArray(value)?value:[];
const blocked=direction=>PROFILE.arm_motion.unavailable.includes(direction);
const armParts=row=>PROFILE.arm_motion.parts.filter(part=>entries(row.parts).some(p=>p===part||p==='arms'));

function intendedDepth(requirements,{text,context,requireQuote=false}){
 const hits=[];
 for(const row of entries(requirements)){
  if(!row||row.origin!=='user_explicit')continue;
  const direction=row.predicate==='arrival_target'&&row.endpoint?.kind==='direction'?row.endpoint.direction:
   ['direction','moves'].includes(row.predicate)?row.direction:undefined;
  const parts=armParts(row);
  if(!parts.length||!blocked(direction))continue;
  let source=null;
  if(typeof row.quote==='string'&&row.quote.trim()){
   try{source=require('./r15-contract.cjs').source(text,row.quote,context,row.source_turn_id);}
   catch(error){if(error.code!=='R15_QUOTE')throw error;continue;}
  }
  if(requireQuote&&!source)continue;
  hits.push({parts,direction,source,requirement_id:row.id||null});
 }
 return hits;
}

function depthQuestion(hits){
 if(!hits.length)return null;
 const arms=new Set(hits.flatMap(r=>r.parts));
 const subject=arms.size===2?'双臂':arms.has('left_arm')?'左臂':'右臂';
 const backwardOnly=hits.every(r=>r.direction==='backward');
 const suggestion=backwardOnly?'改成向内收拢':'改成先向上抬';
 return {
  decision:{action:'ask_user',choice_kind:'permission',
   reason:'确认是否接受不改变其余编排的手臂替代动作',
   text:'这台机器的'+subject+'可以上下抬放、向两侧展开或收拢，无法前后移动。可以把这一步'+suggestion+'，其余要求照原样继续吗？'},
  evidence:{policy:PROFILE.policy,issue:'arm_depth_unavailable',affected:hits}
 };
}

function regionQuestion(error){
 const {task,alternative,result}=error.details||{};
 if(error.code!=='R15_GEOMETRY_BLOCKED'||alternative?.kind!=='nearby_non_contact_preview')return null;
 const subject=task.part==='left_arm'?'左手':'右手';
 return {
  decision:{action:'ask_user',choice_kind:'permission',reason:'需要确认是否接受头侧无接触示意',
   text:'保持当前头部姿态和视线时，'+subject+'没有找到精确到头侧目标的轨迹。可以改成靠近头侧做示意，保留其余要求吗？'},
  evidence:{policy:PROFILE.policy,issue:'strict_head_target_not_reached',
   affected:[{part:task.part,region:task.region,search_status:result?.status}],suggestion:'near_head'}
 };
}

// Only a whole short reply to a pending permission question is a closed
// choice. Modified alternatives or other replies go to the dialogue model.
function shortPermissionReply(kind,text){
 if(kind!=='permission'||typeof text!=='string')return null;
 const reply=text.trim().replace(/[。！.!]+$/u,'');
 if(['可以','好','好的','行','同意','就这样','按你说的'].includes(reply))return 'accept';
 if(['不行','不同意','不接受','不可以'].includes(reply))return 'decline';
 return null;
}

module.exports={PROFILE,GUIDE,blocked,intendedDepth,depthQuestion,regionQuestion,shortPermissionReply};

