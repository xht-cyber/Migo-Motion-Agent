'use strict';

const LEGACY_POLICY='r15-first-draft-1';
const PREVIOUS_POLICY='r15-first-draft-2';
const POLICY='r15-first-draft-3';
const RESOLVED_POLICY='r15-first-draft-4';
const supports=policy=>[LEGACY_POLICY,PREVIOUS_POLICY,POLICY,RESOLVED_POLICY].includes(policy);
const parts=new Set(['head','left_arm','right_arm']);
const tools=new Set(['move','oscillate']);
const requirements=new Set(['moves','direction','arrival_target','cycles','stationary','final_state','design_intent','before']);

function offer({selected,explicit,clarification,work,conversation,allowContextual=false}){
 return !selected&&!explicit&&!clarification&&!work?.draft&&!work?.pending_question&&
  (allowContextual||(conversation?.messages||[]).filter(m=>m.role==='user').length===1);
}

function acceptsLegacy(raw){
 const {plan,intent}=raw||{};
 const tasks=plan?.tasks;
 const first=tasks?.[0];
 const sequence=Array.isArray(tasks)&&tasks.length>1;
 const names=new Set(Array.isArray(tasks)?tasks.map(t=>t?.name):[]);
 return raw?.action==='draft'&&plan?.operation==='create'&&
  (raw.task_relation===undefined||raw.task_relation==='new_commission')&&
  Array.isArray(tasks)&&tasks.length>=1&&tasks.length<=4&&parts.has(first?.part)&&tools.has(first.tool)&&
  (first.start===undefined||first.start?.at_s===0&&Object.keys(first.start).length===1)&&plan.end_scope===undefined&&
  (!sequence||names.size===tasks.length&&tasks.every((task,i)=>task?.part===first.part&&task.tool==='move'&&
   typeof task.name==='string'&&(!i||task.start?.after===tasks[i-1].name&&
    ['arrival','motion_end','end','hold_end'].includes(task.start.event)&&!(task.start.offset_s<0))))&&
  (plan.eyes===undefined||Array.isArray(plan.eyes)&&!plan.eyes.length)&&
  Array.isArray(intent?.requirements)&&intent.requirements.length>0&&intent.requirements.length<=(sequence?12:6)&&
  intent.requirements.every(r=>requirements.has(r?.predicate)&&r.scope===undefined&&
   (r.predicate==='before'?sequence&&[r.tasks,r.other_tasks].every(refs=>
    Array.isArray(refs)&&refs.length&&refs.every(ref=>names.has(ref))):
    r.predicate==='stationary'||r.parts?.length===1&&r.parts[0]===first.part));
}

function accepts(raw,policy=POLICY,draftInterfacePolicy=null){
 if(policy===LEGACY_POLICY)return acceptsLegacy(raw);
 if(!supports(policy))return false;
 if(policy===RESOLVED_POLICY){
  if(raw?.task_relation!=='continue'||!require('./r15-bailian-staged-draft.cjs').hasStages(raw)||
     !Array.isArray(raw.plan.stages))return false;
  const arms=new Set();
  for(const stage of raw.plan.stages)for(const row of Array.isArray(stage?.do)?stage.do:[]){
   if(row?.part==='arms')return false;
   if(['left_arm','right_arm'].includes(row?.part))arms.add(row.part);
  }
  // A verified short answer selects one arm. A longer mixed-side design
  // may still proceed through the complete conversation and design path.
  return arms.size===1;
 }
 const {plan,intent}=raw||{};
 if(raw?.action!=='draft'||plan?.operation!=='create'||
    ![undefined,'new_commission'].includes(raw.task_relation))return false;
 if(policy===POLICY&&require('./r15-draft-interface.cjs').usesBailianStages(draftInterfacePolicy)&&
    require('./r15-bailian-staged-draft.cjs').hasStages(raw))return true;
 const tasks=plan.tasks??[],eyes=plan.eyes??[],reqs=intent?.requirements;
 // On the current interface the compiler owns task kinds, sizes and parameters.
 // Route the actual candidate and return its specific diagnostic on failure.
 if(policy===POLICY)return Array.isArray(tasks)&&Array.isArray(eyes)&&tasks.length+eyes.length>0&&
  Array.isArray(reqs)&&reqs.length>0;
 // This gate decides whether to use the submitted first draft. The normal
 // contract compiler derives the scope, checks references and tests curves.
 return Array.isArray(tasks)&&Array.isArray(eyes)&&tasks.length+eyes.length>0&&
  tasks.length<=8&&eyes.length<=6&&tasks.every(t=>t&&
   ['arms',...parts].includes(t.part)&&['move','oscillate','sequence','hold','region','near_head'].includes(t.tool))&&
  eyes.every(e=>e&&['left','right','both'].includes(e.side)&&['gaze','blink','hold','eyelid','smile'].includes(e.kind))&&
  Array.isArray(reqs)&&reqs.length>0&&reqs.length<=16;
}

const prompt=[
 '你是Migo动作助手。阅读本轮用户原话，只输出一个 JSON 对象。聊天或询问用 {action:"answer",text}，取消用 {action:"cancel",text}，确实不清楚对象或关键选择时用 {action:"ask_user",text,reason}。',
 '用户明确要新建、只动头部或单臂时可直接给草稿，支持单段或最多四段同部位依次移动。需要眼部动作、多部位运动、复杂时序、区域求解，或短草稿无法完整表达需求时，返回 {action:"design",operation:"create"} 进入完整设计。修改历史需要真实选中父版。保留原话所有条件。',
 '草稿为 {action:"draft",intent:{requirements:[...]},plan:{operation:"create",tasks:[...],end:"standby"或"hold"}}。每段以 name 标识，part 为 head/left_arm/right_arm。move 用 pose、duration_s，后续段用 start:{after:上一任务名,event:"arrival"}，若等上一段停留结束则用 "hold_end"。单段 oscillate 用 pose、excursion、cycles、duration_s。头用 yaw/pitch/roll/lift，臂用 upper/lower，都是归一化值。用户未锁定的细节自行设计。',
 '只写有依据的条件。可用 moves、direction、cycles、stationary、final_state、design_intent、before。原话指定次数时写 value 和 unit:"count"。动哪部位用 parts，任务用 tasks。before 用 tasks 指先做的任务，other_tasks 指后做的任务，部位可从真实任务推导。来源、父版及计算后的时序由程序绑定。',
 '歪头用 arrival_target，向右用 endpoint:{kind:"angle_direction",axes:{roll:"negative"}}，向左用 positive。用户给出角度才填具体角度并引用带数字的原话。自选角度、节奏和次数只写动作任务。',
 '新动作默认结束回到初始待机姿势，用 end:"standby" 或省略。只有用户明确要求结束保持某个部位的姿势时，才为该部位写 user_explicit 的 final_state/state:hold。短暂停留后仍回位，用 hold_s。',
 '普通抬手、挥手用清楚舒展的幅度，慢动作可以加时长，幅度按具体部位的大小要求选择。轻微、微微或小幅的动作保持小幅。',
 '例如用户说“头轻轻往左转，然后保持”，可返回 {"action":"draft","intent":{"requirements":[{"origin":"user_explicit","predicate":"direction","parts":["head"],"direction":"left"},{"origin":"user_explicit","predicate":"final_state","parts":["head"],"state":"hold"}]},"plan":{"operation":"create","tasks":[{"name":"turn","part":"head","tool":"move","pose":{"yaw":-0.3},"duration_s":0.6}],"end":"hold"}}。程序仍会独立核对用户原话和实际曲线。'
].join('\n');

const compactPrompt=[
 '你是Migo动作助手。阅读本轮原话，只返回一种 JSON。聊天、解释或只讨论方案用 {action:"answer",text}；需要确定对象或关键选择时用 {action:"ask_user",text,reason}；取消用 {action:"cancel",text}。只在明确要求生成时写动作草稿。',
 '常规新建直接交 {action:"draft",intent:{requirements:[...]},plan:{operation:"create",tasks:[...],eyes:[...]}}。双臂、头部和眼部都能组合。只提交一套完整草稿。需要几何辅助工具、复杂的持续运动或难以完整表达时，返回 {action:"design",operation:"create"} 进入详细设计。保留原话要求。',
 '身体任务填 name、part、tool。part 用 left_arm/right_arm/head，同目标双臂用 arms。move 填 pose 和 duration_s；手臂 pose 用 upper/lower，头用 yaw/pitch/roll/lift，归一化 -1..1，lift 为 0..1。手到腰侧或头侧用 region（waist_side/head_side）。',
 '都以机器人自身为基准，头部 yaw 正左负右、pitch 负仰正低、roll 正左歪负右歪。点头或单方向往返用 move、round_trip:true、pose、cycles；交替摇头或摆臂用 oscillate、round_trip:true、excursion、cycles。duration_s 表示总运动时间。未指定的幅度和节奏自行设计，通常清楚舒展，明确的轻微动作要收敛。',
 '用 start:{at_s:秒数} 或 {after:任务名,event:"arrival",offset_s:秒数} 指定开始，两种不要同时填。要等上一段停留结束用 hold_end。到位后的明确停留用 hold_s。连续动作默认衔接。新动作默认回待机，可省略 end；明确要求最终保持才用 final_state/state:hold 及 end:hold 或局部 end_scope。',
 '眼部用 {kind:"gaze",side:"both",direction:"left_up",at:{task:"任务名",event:"arrival"}}；side 可用 left/right/both，direction 为 left/right/up/down、left_up/right_up/left_down/right_down 或 center。也可用 at:{at_s:秒数}。眨眼用 kind:blink、cycles；全程睁眼只写 open 要求。直接设计符合场景的逻辑视线方向和触发时机。',
 'requirements 只表达原话中的明确条件和创作目标。常用 {origin:"user_explicit",predicate,parts,tasks}，自主创作目标可用 system_design 的 design_intent。指定次数用 cycles 或 blink_count、value、unit:"count"；指定时间用 seconds。要求保持不动用 stationary。时序 before/parallel 用 tasks 和 other_tasks 引用真实任务或眼部事件名，双方都能确定时可省略 parts。先到位再跟随用 before、first_event:arrival、second_event:motion_start。',
 '向上或向外运动用 direction；到某方向用 arrival_target 的 endpoint:{kind:"direction",direction:"right_up"}，歪头用 {kind:"angle_direction",axes:{roll:"positive"}}，负向用 negative。明确指定的角度用 kind:angles，带 elevation_deg、heading_deg 或 roll_deg，quote 引用原话中的实际数值。自选数值只写进动作计划。',
 '例如“只让右眼眨一下，身体不动”可以输出 {"action":"draft","intent":{"requirements":[{"origin":"user_explicit","predicate":"blink_count","parts":["right_eye"],"value":1,"unit":"count"},{"origin":"user_explicit","predicate":"stationary","parts":["left_arm","right_arm","head"]}]},"plan":{"operation":"create","eyes":[{"kind":"blink","side":"right","cycles":1,"at":{"at_s":0}}]}}。程序会检查实际曲线。'
].join('\n');

const createGuide=[
 '新建直接提交 {action:"draft",intent:{requirements:[...]},plan:{operation:"create",tasks:[...],eyes:[...]}}。单部位、头眼联动、双臂及跨部位时序共用这个格式。草稿一次表达完整。需要实际工具协助再选 design/create。',
 '每个身体任务填 name、part(head/left_arm/right_arm/arms)、tool。move 用 pose、duration_s；单侧往返加 round_trip:true、cycles；双向交替用 oscillate、excursion、round_trip:true、cycles。腰侧用 region/waist_side。头侧示意可用 near_head、cycles，精确接触需另确认。双臂同向可一起求解。',
 'pose 用归一化关节值：臂 upper/lower，头 yaw 左正右负、pitch 仰负低正、roll 左正右负、lift 0..1。以机器人自身为准。方向验收用 direction 或 arrival_target；头的 angle_direction.axes 用 heading（左正）、elevation（上正）、roll（左正），值 positive/negative/neutral。',
 'start 用 {at_s} 或 {after:任务名,event:"arrival"或"hold_end",offset_s}；到位停留用 hold_s；续摆用 continue、continues、start、duration_s。默认最后回待机，明确要求保留的末态用 final_state、state:"hold" 和对应 end_scope。',
 '眼部事件填 name、side:left/right/both、kind。gaze 用 direction 如 right_up 或 center；blink 用 cycles；eyelid/smile 用 level 0..1。at 用 {at_s} 或 {task,event}。直接设计符合场景的逻辑视线方向和触发时机。',
 'requirements 记录明确要求及创作目标。条目含 origin:user_explicit、predicate、parts 或真实 tasks；次数用 cycles/blink_count、value、unit:"count"，时间用 seconds。先后用 before、tasks 和 other_tasks，重叠用 parallel 引用全部参与任务。未指定的幅度、节奏自行设计。'
].join('\n');
const directPrompt='你是Migo动作助手。按本轮原话返回一个简洁 JSON。回答或解释用 {action:"answer",text}，取消用 cancel，关键选择不明确用 ask_user、text、reason。动作超出 motion_capabilities 时提供可行替代，请用户选择。\n'+createGuide;
module.exports={POLICY,PREVIOUS_POLICY,LEGACY_POLICY,RESOLVED_POLICY,supports,offer,accepts,prompt,compactPrompt,createGuide,directPrompt};
