'use strict';

const Eye=require('./r15-local-eye-edit.cjs');
const First=require('./r15-first-draft.cjs');
const LEGACY_POLICY='r15-local-edit-1';
const PREVIOUS_POLICY='r15-local-edit-2';
const POLICY='r15-local-edit-3';
const TRANSFER_POLICY='r15-local-edit-4';
const supports=policy=>[LEGACY_POLICY,PREVIOUS_POLICY,POLICY,TRANSFER_POLICY].includes(policy);
const bodyParts=new Set(['left_arm','right_arm','head']);
const arms=new Set(['left_arm','right_arm']);
const evidenceByEdit={
 cycles_set:['cycles'],cycles_add:['cycles_delta'],hold_after:['hold'],
 amplitude:['amplitude_larger','amplitude_smaller'],tempo:['tempo_faster','tempo_slower'],set_start:['starts_at','starts_at_event'],
 replace_task:['direction','target','arrival_target','arm_elevation','moves','moving_duration','amplitude_larger','amplitude_smaller']
};
const sharedRequirements=['preserve_body','preserve_eyes','preserve_unselected','preserve_eye_relations',
 'preserve_duration','total_duration','stationary','final_state','before','parallel'];
const bodyPredicates=new Set([...Object.values(evidenceByEdit).flat(),'cycles','hold',...sharedRequirements]);
const pick=(row,keys)=>Object.fromEntries(keys.filter(key=>row[key]!==undefined).map(key=>[key,row[key]]));

function accepts(raw,parent,policy=POLICY){
 if(raw?.plan?.operation==='create')return raw.task_relation==='new_commission'&&
  First.accepts(raw,[POLICY,TRANSFER_POLICY].includes(policy)?First.POLICY:First.PREVIOUS_POLICY);
 if(Eye.accepts(raw)||[POLICY,PREVIOUS_POLICY,TRANSFER_POLICY].includes(policy)&&
    require('./r15-direct-edits.cjs').localGazePair(raw))return true;
 const edits=raw?.plan?.edits,requirements=raw?.intent?.requirements;
 if(policy===TRANSFER_POLICY&&edits?.length===1&&edits[0]?.kind==='replace_eyes'&&edits[0].eyes?.[0]?.kind==='blink'&&
    Array.isArray(requirements)){
  const destination=edits[0].eyes[0].side;
  const oldSide=destination==='left'?'right_eye':destination==='right'?'left_eye':null;
  const simple=requirements.filter(r=>r?.predicate!=='stationary'||r?.origin!=='user_explicit'||r.parts?.length!==1||
   r.parts[0]!==oldSide||r.axis||r.tasks?.length||r.other_tasks?.length||r.scope);
  if(simple.length<requirements.length&&Eye.accepts({...raw,intent:{...raw.intent,requirements:simple}}))return true;
 }
 if(raw?.action!=='draft'||raw.plan?.operation!=='modify'||![undefined,'continue'].includes(raw.task_relation)||
    !Array.isArray(edits)||!edits.length||!Array.isArray(requirements)||!requirements.length||
    !requirements.every(r=>r?.origin==='user_explicit'&&bodyPredicates.has(r.predicate)))return false;

 const tasks=parent?.tasks||[];
 return edits.every(edit=>{
  const predicates=Object.hasOwn(evidenceByEdit,edit?.kind)&&evidenceByEdit[edit.kind];
  if(!predicates)return false;
  const keys=edit.target?.task?[edit.target.task]:edit.target?.tasks;
  if(!Array.isArray(keys)||!keys.length)return false;
  return keys.every(ref=>{
   const matches=tasks.filter(t=>bodyParts.has(t.part)&&[t.id,t.name].includes(ref));
   if(matches.length!==1)return false;
   const [task]=matches;
   const part=edit.kind==='replace_task'?edit.task?.part:task.part;
   const transfer=policy===TRANSFER_POLICY&&edits.length===1&&arms.has(task.part)&&arms.has(part)&&
    edit.task?.tool==='move'&&
    requirements.some(r=>r.predicate==='stationary'&&r.parts?.includes(task.part)&&!r.axis&&!r.tasks?.length&&
     (!r.scope||r.scope.kind==='all'));
   return (edit.kind!=='replace_task'||keys.length===1&&(part===task.part||transfer))&&
    requirements.some(r=>(r.parts?.includes(part)||r.tasks?.some(id=>[task.id,task.name].includes(id)))&&
     predicates.includes(r.predicate));
  });
 });
}

function constraints(rows){
 return rows.map(row=>pick(row,['ref','rule','parts','tasks','other_tasks','axis','direction','value','unit','state',
  'space','region','scope','endpoint','first_event','second_event']));
}

function wire(planner,{keepEarlierTurns=false,policy=POLICY}={}){
 const {selected_parent:parent}=planner;
 const {clarification_context,...compact}=Eye.wire(planner);
 const tasks=new Map(parent.tasks.map(task=>[task.id,task]));
 return {...compact,local_edit_policy:policy,region_compilation_policy:planner.region_compilation_policy,
  ...(keepEarlierTurns?{clarification_context}:{}),
  selected_parent:{...compact.selected_parent,
   inherited_constraints:constraints(parent.inherited_constraints),
   tasks:compact.selected_parent.tasks.map(t=>({...t,...pick(tasks.get(t.id),['tool','cycles','duration_s','hold_s',
    'tempo','amplitude','pose','excursion','start','round_trip'])}))}};
}

const editGuide=[
 '你是Migo动作助手。结合 current_input 与真实父稿，只返回一种 JSON。解释用 {action:"answer",text}，取消用 {action:"cancel",text}，缺关键选择用 {action:"ask_user",text,reason}。设计细节自行选择。',
 '明确局部修改交 {action:"draft",intent:{requirements:[...]},plan:{operation:"modify",edits:[...]}}。操作填 {kind,target:{task:真实ID},value}，双臂分别指定ID。只改幅度，用 amplitude 和 amplitude_larger/amplitude_smaller，value 是所选任务的新倍率；不要替换整段。次数 cycles_set/cycles 或 cycles_add/cycles_delta（count）；速度 tempo/tempo_slower 或 tempo_faster；到位停留 hold_after/hold（seconds）；启动 set_start/starts_at。改次数或幅度默认沿用实际速度。明确换姿态才用 replace_task+task。',
 '眼部新增 append_eyes，替换用 replace_eyes+target.task。eyes 中写 name、side:left/right/both；gaze 用 direction（如 right_down）与 eye_direction；blink 用 cycles 与 blink_count；eyelid/smile 用 level 0–1 与 eyelid_level/smile_level。同侧看向、hold_s 停留、再次 gaze 到 center 可以一起提交；回正启动秒数省略，由实际到位和停留推导。时序 before 用 first_event:"hold_end" 和 other_tasks，省略 second_event。明确给实际启动才用 at:{at_s} 或 {task:真实ID,event:"arrival"或"end"}。',
 '明确另起常规动作，用同一 draft 结构加 task_relation:"new_commission"，plan:{operation:"create",tasks:[...],eyes:[...]}。身体填 name/part/tool，臂用 upper/lower，头用 yaw/pitch/roll/lift，按机器人自身方向。move 填 pose/duration_s；往返用 round_trip:true/cycles，交替摆动用 oscillate+excursion。start 用 at_s 或 after/event。默认回待机；明确保持末态才用 final_state:hold。',
 '每条明确要求写 {origin:"user_explicit",predicate,parts,tasks} 与方向、值和单位。身体照旧用 preserve_body，其他都照旧用 preserve_unselected，明确锁整组才用 preserve_duration/total_duration。沿用未改动作和原有事件关系，别复制文件、锁住派生时间或擦掉已锁要求。整组重排或需工具时返回 {action:"design",operation:"create"或"modify"}，整体身体重排附 edit_mode:"full_body"。'
];
const prompt=editGuide.join('\n');
// This hint only selects a shorter prompt and provider history. The model still
// receives the selected version and decides create/modify through the same gate.
function standaloneLead(text){
 return /^(?:请\s*)?(?:另起|另做|另外做|重新新建|新建|从零开始)(?:一[个组段套])?(?:独立的?)?(?:新)?动作\s*[。！：:,，\n]/u.test(text)&&
  !/上[一次个版]|之前|前面|原[来版]|照旧|沿用|刚才|基础上|参考|继续|保留|依然|还是|同样|那[个只边]|它|第.{0,4}版/u.test(text);
}
const creationPrompt='你是Migo动作助手。阅读本轮请求。独立新建须填 task_relation:"new_commission"。需要沿用历史时返回 {action:"design",operation:"modify"}，有关键歧义再追问；聊天可直接 answer。\n'+First.createGuide;
const currentPrompt=prompt;
const transferGuide=[
 '只把父稿里唯一的一次单臂动作或一侧的眨眼挪到另一侧，其他都照旧时，直接用 {"action":"draft","plan":{"operation":"modify","edits":[{"kind":"transfer_side","target":{"task":"父稿实际任务ID"},"part":"right_eye"}]}}。part 用目标侧的 left_eye/right_eye/left_arm/right_arm。眼睑和视线是不同动作，transfer_side 的眼部对象限 blink。这个操作不重写 intent、角度、节奏、停留或末态。',
 '换边同时改次数、方向、时机或其他条件时，用下方普通编辑结构。修改到位后的停留，只交 hold_after 和新的秒数，禁止输出 modify_task 或派生的结束时间。眼部事件的种类必填 kind，身体不动直接用 preserve_body，parts 省略或者列 left_arm/right_arm/head，勿写 body。'
].join('\n');

const leanPrompt=[
 editGuide[0],
 '本轮只改一个已存在事件的单项值时，用下面的短格式。只填用户要改的值，不输出 intent 或 requirements；父稿中的时点、未改部位等自动继承。即使用户特意重申不改某项，也不用重抄它。',
 '{"action":"draft","plan":{"operation":"modify","edits":[{"kind":"gaze","target":{"task":"父版真实任务ID"},"value":"left_up"}]}}',
 '短格式的 kind 可用 gaze（只换单眼视线）、hold_after（只改到位后停留，秒）、cycles_set（只改一条单眼眨眼次数，整数）、transfer_side（换一条单臂动作或眨眼的侧别，移除 value 并填 part）。选中的事件必须唯一。双眼共享事件、多个改动或需要改变眼部触发时，用完整编辑。方向用 left/right/up/down/left_up/right_up/left_down/right_down，按机器人自身，各值不加 robot_。',
 '其余局部修改用以下完整格式。只写本轮改变和完整编辑实际需要的条件，父稿保持项目从真实版本读取。',
 ...editGuide.slice(1)
].join('\n');

module.exports={POLICY,PREVIOUS_POLICY,TRANSFER_POLICY,supports,accepts,wire,constraints,prompt,currentPrompt,creationPrompt,standaloneLead,transferGuide,leanPrompt};
