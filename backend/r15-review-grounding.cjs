'use strict';

const F=require('./r15-facts.cjs'),{M}=require('./runtime-v04/core.cjs');
const {JOINT_AXES}=require('./r15-measurement.cjs');
const TIME=1e-5,EPS=1e-7;
const names={头:'head',头部:'head',左臂:'left_arm',左手臂:'left_arm',右臂:'right_arm',右手臂:'right_arm',
 双臂:'arms',两臂:'arms',双眼:'eyes',两眼:'eyes',眼睛:'eyes',眼部:'eyes',视线:'eyes',目光:'eyes',左眼:'left_eye',右眼:'right_eye'};
const parts=values=>[...new Set((values??[]).flatMap(part=>part==='arms'?['left_arm','right_arm']:
 part==='eyes'?['left_eye','right_eye']:[part]))].sort();
const equalParts=(a,b)=>JSON.stringify(parts(a))===JSON.stringify(parts(b));
const eyeParts=value=>parts([names[value]]).filter(part=>part?.endsWith('_eye'));
const eyeLabel='双眼|两眼|眼睛|眼部|视线|目光|左眼|右眼';
const motionLabel='头部?|左手?臂|右手?臂';
const directionPattern='右上|左上|右下|左下|左|右|上|下|正前|正中';
const directions={右上:'right_up',左上:'left_up',右下:'right_down',左下:'left_down',左:'left',右:'right',上:'up',下:'down',正前:'center',正中:'center'};
const gazePattern=new RegExp('^(?:让)?('+eyeLabel+')(?:先|再|然后|也|同时|一起)?(?:看向|望向|转向|瞄向|朝向|看|望|瞄|转到)(?:(?:机器人|角色|它)(?:自己|自身)(?:的)?|(?:自己|自身)(?:的)?)?('+directionPattern+')(?:方|侧|边)?$','u');
const holdPattern=new RegExp('^(?:在)?('+motionLabel+')(?:向(?:自己(?:的)?)?[左右](?:边|侧)?)?(?:转动|转头|右转|左转|转|外展|展开|抬起|抬升|摆动|运动)(?:的)?(?:过程中|期间|的时候|时|中)(?:，|,)?(?:让)?(?:保持)?(?:('+eyeLabel+'))?(?:的)?(?:视线|目光)?(?:始终|一直|还)?(?:保持原方向|保持不变|不改变|不变|保持不动|不动|照旧|继续看同一方向)$','u');
const returnPattern=/^(?:(?:最后|随后|接着|然后))?(.+?)(?:一起|一同|同时|同步)开始(?:回正|回位|回到(?:待机(?:位|姿势)?|初始姿势|正中|正前方)|恢复待机|收回待机)$/u;
const separateReturnLock=/(?:一起|一同|同时|同步).{0,5}(?:结束|完成|到达)|(?:回正|回位|回待机).{0,8}(?:同一时长|相同时长|同时结束|同步结束|同时完成|同步完成)/u;
const worldTarget=/(?:世界坐标|空间坐标|空间稳定|现实中的|物理目标|固定(?:空间|现实|实物|注视点)|盯住同|盯着同|补偿|一直盯|始终盯|视轴)/u;
const near=(a,b,tolerance=TIME)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=tolerance;
const unique=rows=>rows.length===1?rows[0]:null;
const event=(facts,part,phase)=>unique((facts.action_timeline?.events??[]).filter(e=>e.part===part&&e.kind===phase));

function range(model,from,to){
 if(!model||!Number.isFinite(from)||!Number.isFinite(to)||from<0||to-from<=TIME)return null;
 const {min,max}=M.analyzeModel(M.clipModel(model,from,to));
 return Number.isFinite(min)&&Number.isFinite(max)?{min,max}:null;
}

function requests(plan){
 const clauses=plan.original_input.split(/[，,。；;！？!?\n]/u).map(text=>text.trim()).filter(Boolean);
 const holds=worldTarget.test(plan.original_input)?[]:clauses.flatMap((quote,i)=>{
  const joined=quote+(clauses[i+1]?'，'+clauses[i+1]:'');
  const direct=holdPattern.exec(quote),match=direct??holdPattern.exec(joined);
  if(!match)return [];
  return [{quote:direct?quote:joined,body:names[match[1]],parts:eyeParts(match[2]??'视线')}];
 });
 const gaze=clauses.flatMap(quote=>{
  const m=gazePattern.exec(quote);
  return m?[{quote,parts:eyeParts(m[1]),direction:directions[m[2]]}]:[];
 });
 const returns=separateReturnLock.test(plan.original_input)?[]:clauses.flatMap(quote=>{
  const m=returnPattern.exec(quote);
  if(!m)return [];
  const terms=m[1].split(/(?:和|及|与|、|跟|以及)/u);
  if(terms.length<2||terms.some(term=>!Object.hasOwn(names,term)))return [];
  const lanes=parts(terms.map(term=>names[term]));
  return lanes.some(part=>Object.hasOwn(JOINT_AXES,part))&&lanes.some(part=>part.endsWith('_eye'))?[{quote,parts:lanes}]:[];
 });
 return {gaze,holds,returns};
}

function logicalDirection(plan,executed,requested){
 const matching=plan.semantic_contract.requirements.filter(row=>row.origin==='user_explicit'&&
  row.predicate==='eye_direction'&&equalParts(row.parts,requested.parts)&&
  row.quote.includes(requested.quote));
 const row=unique(matching);
 if(!row)return null;
 const measured=unique(executed.audit.rows.filter(r=>r.requirement_id===row.id&&r.predicate==='eye_direction'));
 if(!measured?.actual?.sides?.length)return null;
 return {...requested,kind:'logical_eye_direction',requirement_ids:[row.id],actual:measured.actual.sides,
  status:measured.status==='satisfied'&&row.direction===requested.direction?'satisfied':'violated',
  scope:'logical_robot_relative_gaze',refs:['measurement/'+row.id,...requested.parts.map(part=>'eyes/'+part.split('_')[0])]};
}

function gazeStability(executed,requested){
 const {facts}=executed;
 const body=F.models(executed.body.built.motion),eyes=F.models(executed.eye.built.motion);
 const returning=event(facts,requested.body,'return_start');
 const window=unique(facts.windows.filter(w=>w.part===requested.body&&!w.continuation&&
  (!returning||w.arrival<=returning.time_s+TIME)&&
  Object.values(JOINT_AXES[requested.body]).some(id=>{
   const r=range(body.find(model=>model.id===id),w.start,w.arrival);
   return r&&r.max-r.min>EPS;
  })));
 if(!window||!Number.isFinite(window.start)||window.arrival-window.start<=TIME)return null;
 const interval_s=[window.start,window.arrival];
 const channels=requested.parts.flatMap(part=>['x','y'].map(axis=>{
  const id='logic.'+part.split('_')[0]+'.'+axis;
  const r=range(eyes.find(model=>model.id===id),...interval_s);
  return r?{id,...r}:null;
 }));
 if(channels.some(r=>!r))return null;
 const yaw=body.find(model=>model.id===JOINT_AXES.head.yaw);
 const yaw_delta=requested.body==='head'&&yaw?M.evaluate(yaw,window.arrival,-1)[0]-M.evaluate(yaw,window.start,1)[0]:null;
 return {...requested,kind:'logical_gaze_stability',status:channels.every(r=>r.max-r.min<=EPS)?'satisfied':'violated',
  interval_s,channels,yaw_delta,scope:'logical_gaze_only_during_measured_motion',
  refs:['time/window/'+window.id,...requested.parts.map(part=>'eyes/'+part.split('_')[0])]};
}

function returnStart(executed,requested){
 const events=requested.parts.map(part=>({part,start:event(executed.facts,part,'return_start'),end:event(executed.facts,part,'return_end')}));
 if(events.some(row=>!Number.isFinite(row.start?.time_s)||!Number.isFinite(row.end?.time_s)||
    row.end.time_s-row.start.time_s<=TIME))return null;
 const actual=events.map(row=>({part:row.part,start_s:row.start.time_s,end_s:row.end.time_s}));
 return {...requested,kind:'shared_return_start',status:actual.every(row=>near(row.start_s,actual[0].start_s))?'satisfied':'violated',
  actual,scope:'same_start_only',refs:events.flatMap(row=>['event/'+row.start.id,'event/'+row.end.id])};
}

function evidence(plan,executed){
 if(!plan?.active_interpretation||executed?.audit?.pass!==true||executed.audit.mechanical?.pass!==true)return [];
 const {gaze,holds,returns}=requests(plan);
 return [...gaze.map(row=>logicalDirection(plan,executed,row)),...holds.map(row=>gazeStability(executed,row)),
  ...returns.map(row=>returnStart(executed,row))].filter(Boolean).map((claim,i)=>({...claim,ref:'source-motion/'+i}));
}

function normalize(raw,claims,currentInput){
 const observations=[];
 if(!Array.isArray(raw?.measurements)||raw.measurements.length>20)return {raw,observations};
 const allowed=['predicate','parts','quote','reason','direction','space','requirement_ids'];
 const canBind=(m,claim)=>{
  if(claim.status!=='satisfied'||!(m.quote.includes(claim.quote)||claim.quote.includes(m.quote))||
     (m.requirement_ids??[]).some(id=>!claim.requirement_ids?.includes(id)))return false;
  switch(claim.kind){
   case 'logical_eye_direction':
    return m.predicate==='eye_direction'&&equalParts(m.parts,claim.parts)&&(!m.direction||m.direction===claim.direction)&&
     (!m.space||m.space==='logical_eye');
   case 'logical_gaze_stability':
    return (m.predicate==='head_motion_during_eye_hold'&&claim.body==='head'||m.predicate==='gaze_stability_during_motion')&&
     (equalParts(m.parts,claim.parts)||equalParts(m.parts,[claim.body,...claim.parts]))&&
     (!m.space||m.space==='logical_eye')&&(!m.direction||
      m.direction==='yaw_right'&&claim.yaw_delta< -EPS||m.direction==='yaw_left'&&claim.yaw_delta>EPS);
   case 'shared_return_start':
    return ['coordinated_return','return_together'].includes(m.predicate)&&equalParts(m.parts,claim.parts)&&
     (!m.direction||m.direction==='neutral')&&!m.space;
   default:return false;
  }
 };
 const measurements=raw.measurements.filter((m,i)=>{
  if(!m||typeof m.quote!=='string'||!m.quote||!currentInput.includes(m.quote)||
     typeof m.reason!=='string'||!m.reason.trim()||m.reason.length>1200||m.quote.length>1200||!Array.isArray(m.parts)||m.requirement_ids!==undefined&&!Array.isArray(m.requirement_ids)||
     Object.keys(m).some(key=>!allowed.includes(key)))return true;
  const claim=unique(claims.filter(claim=>canBind(m,claim)));
  if(!claim)return true;
  observations.push({path:'measurements.'+i,reported:m,reviewed_fact:claim});
  return false;
 });
 return {raw:observations.length?{...raw,measurements}:raw,observations};
}

module.exports={evidence,normalize};
