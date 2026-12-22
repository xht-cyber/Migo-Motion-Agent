'use strict';

const {isDeepStrictEqual:equal}=require('node:util');
const {BODY,PHYSICAL,HEAD_DIRECTIONS}=require('./r15-measurement.cjs');
const headCenter={kind:'angle_direction',axes:{heading:'neutral',elevation:'neutral',roll:'neutral'}};
const gazeDirections=new Set([...Object.keys(HEAD_DIRECTIONS),'center']);

function bind(draft,body,eyes,log,{fastCreate=false,trackReturn=false}={}){
 const byName=new Map();
 function register(name,parts){
  if(typeof name!=='string'||!name)return;
  byName.set(name,byName.has(name)?null:parts);
 }
 for(const task of body)register(task.name,task.part==='arms'?['left_arm','right_arm']:BODY.includes(task.part)?[task.part]:null);
 for(const eye of eyes)register(eye.name,eye.side==='both'?['left_eye','right_eye']:
  ['left','right'].includes(eye.side)?[eye.side+'_eye']:null);
 const requirements=draft.intent.requirements;
 for(const [index,r] of requirements.entries()){
  if(!r||typeof r!=='object'||Array.isArray(r))continue;
  if([r.parts,r.tasks,r.other_tasks].some(v=>v!==undefined&&(!Array.isArray(v)||v.some(n=>typeof n!=='string'))))continue;
  const before=structuredClone(r);
  const refs=[r.tasks,r.other_tasks].filter(v=>v!==undefined);
  if(r.parts===undefined&&refs.length&&refs.every(v=>Array.isArray(v)&&v.length&&v.every(n=>byName.get(n))))
   r.parts=[...new Set(refs.flat(1).flatMap(n=>byName.get(n)))];
  if(r.predicate==='final_state'&&r.state==='standby'&&r.parts===undefined&&!refs.length&&r.scope===undefined&&
     r.axis===undefined&&r.origin!=='inherited'&&
     (draft.plan?.end==='standby'||trackReturn&&draft.plan?.end===undefined)&&
     (draft.plan.end_scope===undefined||Array.isArray(draft.plan.end_scope)&&!draft.plan.end_scope.length))
   r.parts=[...BODY,'eyes'];
  // When both spellings are present a conflict must reach the strict validator.
  const moveField=(from,to,ok)=>{if(ok&&Object.hasOwn(r,from)&&(!Object.hasOwn(r,to)||equal(r[from],r[to]))){
   r[to]=r[from];delete r[from];return true;
  }return false;};
  if(fastCreate&&r.predicate==='start_at')r.predicate='starts_at';
  if(['hold','starts_at','ends_at','moving_duration','total_duration'].includes(r.predicate)&&
     moveField('seconds','value',Number.isFinite(r.seconds)&&(r.unit===undefined||r.unit==='seconds')))r.unit='seconds';
  if(r.predicate==='before')moveField('event','first_event',['arrival','hold_end','motion_end'].includes(r.event));
  if(r.predicate==='remain_still')r.predicate='stationary';
  if(r.predicate==='scene'&&moveField('value','label',typeof r.value==='string'))r.predicate='design_intent';
  if(r.predicate==='design_intent'){
   moveField('value','label',typeof r.value==='string');
   moveField('description','label',typeof r.description==='string');
  }
  if(r.predicate==='direction'&&r.parts?.length&&r.parts.every(p=>['eyes','left_eye','right_eye'].includes(p))){
   moveField('value','direction',gazeDirections.has(r.value));
   r.predicate='eye_direction';
  }
  if(r.predicate==='direction'&&r.parts?.length&&r.parts.every(p=>p==='left_arm'||p==='right_arm')&&
     typeof r.value==='string'&&Object.hasOwn(PHYSICAL,r.value)&&(r.unit===undefined||r.unit==='none'))
   moveField('value','direction',true);
  if(r.predicate==='angle_direction'&&r.axes&&r.endpoint===undefined){
   r.endpoint={kind:'angle_direction',axes:r.axes};delete r.axes;r.predicate='arrival_target';
  }
  const look=typeof r.predicate==='string'&&r.predicate.startsWith('look_')?r.predicate.slice(5):null;
  if(gazeDirections.has(look)&&r.endpoint===undefined&&r.parts?.every(p=>['eyes','left_eye','right_eye','head'].includes(p))){
   r.predicate='arrival_target';r.endpoint={kind:'direction',direction:look};
  }
  if(['return_to_neutral','return_to_center'].includes(r.predicate)&&r.tasks?.length&&r.endpoint===undefined&&
     (!r.id||r.tasks.length===1)&&r.tasks.every(n=>byName.get(n)?.every(p=>p==='head'||p.endsWith('_eye')))&&
     r.parts?.length&&equal([...new Set(r.tasks.flatMap(n=>byName.get(n)))].sort(),[...r.parts].sort())&&
     (r.predicate!=='return_to_neutral'||r.parts.every(p=>p==='head')&&body.every(t=>t.part!=='head'||t.pose?.lift===undefined&&t.tool==='move'))){
   const bound=r.tasks.map(n=>({...r,predicate:'arrival_target',tasks:[n],parts:byName.get(n),
    endpoint:byName.get(n).includes('head')?structuredClone(headCenter):{kind:'direction',direction:'center'}}));
   Object.assign(r,bound[0]);
   requirements.push(...bound.slice(1));
   if(bound.length>1)log.push({rule:'per-task-return-targets',requirement_index:index,before,after:structuredClone(bound),semantic_change:false});
  }
  if(!equal(before,r))log.push({rule:'typed-create-requirement',requirement_index:index,before,after:structuredClone(r),semantic_change:false});
 }
 for(const t of body){
  if(t.tool==='move'&&!t.round_trip&&byName.get(t.name)&&typeof t.direction==='string'){
   const matching=requirements.find(r=>r?.origin==='user_explicit'&&r.predicate==='direction'&&
    r.direction===t.direction&&!r.scope&&Array.isArray(r.tasks)&&r.tasks.includes(t.name)&&
    byName.get(t.name).every(part=>r.parts?.includes(part)));
   if(matching){
    log.push({rule:'task-direction-measured-by-requirement',task:t.name,before:t.direction,
     after:structuredClone(matching),semantic_change:false});
    delete t.direction;
   }
  }
  if(t.tool!=='move'||!byName.get(t.name)||!t.arrival_target)continue;
  const r={origin:'system_design',predicate:'arrival_target',tasks:[t.name],parts:byName.get(t.name),endpoint:t.arrival_target};
  requirements.push(r);delete t.arrival_target;
  log.push({rule:'measure-declared-task-arrival',task:t.name,after:structuredClone(r),semantic_change:false});
 }
}

const guide=[
 '新建交 {action:"draft",intent:{requirements:[...]},plan:{operation:"create",tasks:[],eyes:[]}}。已有会话另起动作加 task_relation:"new_commission"；需工具可 design/create。未指定的幅度、节奏自行设计。',
 '身体填 name、part(head/left_arm/right_arm/arms)、tool。move 用 pose、duration_s、hold_s；实际往返加 round_trip:true、cycles；交替用 oscillate+excursion。腰侧用 region/waist_side，头侧可用 near_head。start 用 {at_s} 或 {after:任务名,event:"arrival"或"hold_end",offset_s}；持续续摆用 continue+continues。默认组末回待机，明确保持用 final_state、state:"hold" 和 end_scope。',
 '机器人自身臂轴 upper/lower；头 yaw 左正、pitch 仰负、roll 左正、lift 0..1。手臂外展在要求写 direction:"outward"，绑定左右任务；一次打开停住再回待机用 move+hold_s，return_together 核对一起回位。头部到位用 arrival_target、endpoint:{kind:"angle_direction",axes:{heading:"positive"}}，heading 左正、elevation 仰正、roll 左正。',
 '眼部填 name、side:left/right/both、kind。gaze 用 direction 如 left_down/center，blink 用 cycles，eyelid 用 level(0闭、0.5半睁、1睁开)，smile 用 level(0无、1最强)。at 用 {at_s} 或 {task,event}。眼部验收用 eye_direction、blink_count、eyelid_level/smile_level(value,unit:"normalized") 或 open。',
 '明确要求写 origin:"user_explicit"、predicate、parts 或唯一任务名 tasks。停留用 hold、value、unit:"seconds"；次数用 cycles/blink_count、value、unit:"count"；先后用 before、tasks、first_event:"arrival"或"hold_end"、other_tasks；重叠用 parallel。不动用 stationary，固定视线可分别检查眼轴 x/y。场景用 design_intent、label。'
].join('\n');
const firstGuideFor=({implicitMove=false}={})=>[
 '答复 {action:"answer",text}，取消 cancel，缺关键选择 ask_user(text,reason)。常规新建直接给 {action:"draft",intent:{requirements:[]},plan:{operation:"create",tasks:[],eyes:[]}}；已有会话另起加 task_relation:"new_commission"。需工具用 design/create，需沿用旧版可 design/modify。自定未指定细节。',
 '身体 name/part(head,left_arm,right_arm,arms)/tool。move 用 pose,duration_s,hold_s；往返 round_trip:true,cycles；'+
 (implicitMove?'有明确数值 pose 的 move 可省略 tool，其他工具要写明。':'')+
 '交替 oscillate+excursion；续摆 continue+continues。臂 upper/lower；region 用 waist_side/near_head。头 yaw左正/pitch仰负/roll左正/lift 0..1。默认回待机；明确保持末态用 final_state,state:"hold",end_scope。',
 '启动 start:{at_s} 或 {after:名字,event,offset_s}。眼部 name,side(left/right/both),kind；at:{at_s}或{task,event}。事件 arrival 到位、hold_end 停完、motion_end 运动完。gaze 用 direction(left_down/center 等)；blink 用 cycles；eyelid/smile 用 level 0..1。从默认姿势开始，只给有变化的轨道；明确不动仍列验收。半睁直接 level:0.5，睁开 1；move_s 过渡，hold_s 停留。',
 '明确要求用 origin:"user_explicit",predicate,parts 或 tasks:[名字]。手臂 direction/outward，绑定每侧 move；程序按真实起态求解。头到位 arrival_target、endpoint:{kind:"angle_direction",axes:{heading:"positive"}}（heading 左正/elevation 仰正/roll 左正）。眼用 eye_direction、blink_count、eyelid_level/smile_level(value,unit:"normalized")、open。时间 starts_at、hold(value,unit:"seconds")；次数 cycles 或 blink_count(value,unit:"count")；before(tasks,first_event,other_tasks)、parallel、return_together、stationary。自主风格 design_intent/label。'
].join('\n');
const firstGuide=firstGuideFor();
module.exports={bind,guide,firstGuide,firstGuideFor};
