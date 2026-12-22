'use strict';

const LEGACY_POLICY='r15-local-eye-edit-1';
const POLICY='r15-local-eye-edit-2';
const supports=policy=>[LEGACY_POLICY,POLICY].includes(policy);
const legacyPredicates=['blink_count','starts_at','preserve_body','preserve_eyes','preserve_duration','preserve_unselected','eye_direction'];
const predicates=new Set([...legacyPredicates,'hold','total_duration','starts_at_event','final_state',
 'open','preserve_eye_relations','eyelid_level','smile_level']);
const editKinds=new Map([['blink','blink_count'],['gaze','eye_direction'],['eyelid','eyelid_level'],['smile','smile_level']]);
const pick=(row,keys)=>Object.fromEntries(keys.filter(key=>row?.[key]!==undefined).map(key=>[key,row[key]]));

function repeatForSelected(conversation,turnId,selected,work,clarification){
 const run=selected?.record.run_id;
 const question=clarification?.question||work?.pending_question;
 if(!run||!question)return null;
 const rows=conversation.messages||[];
 const index=rows.findIndex(row=>row.id===turnId&&row.role==='user');
 const text=rows[index]?.text;
 if(!text||require('./r15-capability-dialogue.cjs').shortPermissionReply('permission',text)||
    require('./r15-interpretation.cjs').sideFromResolution({question,answer:{id:turnId,text}}))return null;
 const match=rows.slice(0,index).findLastIndex((row,i)=>
  row.role==='user'&&row.text===text&&rows[i+1]?.role==='assistant'&&
  rows[i+1].operation_context?.selected_run_id===run&&!rows[i+1].result&&
  ['error','clarify'].includes(rows[i+1].error_code?'error':rows[i+1].parsed?.r12_plan?.operation||rows[i+1].status));
 return match<0?null:{previous_user_turn_id:rows[match].id,previous_assistant_turn_id:rows[match+1].id,selected_run_id:run};
}

function offer({selected,successful,latestRun=successful.at(-1)?.result.run_id,work,fork,clarification,repeat=null}){
 const run=selected?.record.run_id;
 return !!run&&!fork&&latestRun===run&&
  (repeat?.selected_run_id===run||!clarification?.question&&!work?.pending_question&&work?.published_run_id===run);
}

function accepts(raw,policy=POLICY){
 const legacy=policy===LEGACY_POLICY;
 const edits=raw?.plan?.edits,requirements=raw?.intent?.requirements;
 if(!supports(policy)||raw?.action!=='draft'||raw.plan?.operation!=='modify'||![undefined,'continue'].includes(raw.task_relation)||
    !Array.isArray(edits)||edits.length!==1||!Array.isArray(requirements)||!requirements.length||
    !requirements.every(r=>r&&r.origin==='user_explicit'&&(legacy?legacyPredicates.includes(r.predicate):predicates.has(r.predicate))))return false;
 const [edit]=edits;
 const [eye]=Array.isArray(edit?.eyes)?edit.eyes:[];
 const predicate=editKinds.get(eye?.kind);
 return ['append_eyes','replace_eyes'].includes(edit?.kind)&&edit.eyes?.length===1&&
  (legacy?['left','right']:['left','right','both']).includes(eye?.side)&&!!predicate&&
  (!legacy||['blink','gaze'].includes(eye.kind))&&
  requirements.some(r=>covers(r.parts,eye.side)&&(r.predicate===predicate||
   !legacy&&r.predicate==='hold'&&eye.kind!=='blink'&&edit.kind==='replace_eyes'&&typeof edit.target?.task==='string'));
}

function covers(parts,side){
 if(!Array.isArray(parts))return false;
 return side==='both'?parts.length===1&&parts[0]==='eyes'||
  parts.length===2&&parts.includes('left_eye')&&parts.includes('right_eye'):
  parts.length===1&&parts[0]===side+'_eye';
}

function parentConstraints(rows){
 return rows.filter(r=>['total_duration','preserve_duration','preserve_body','preserve_unselected'].includes(r.rule)||
  r.parts?.some(part=>['left_eye','right_eye','eyes'].includes(part)))
  .map(row=>pick(row,['ref','rule','parts','tasks','other_tasks','direction','value','unit','state','scope','endpoint']));
}

function wire(planner){
 const parent=planner.selected_parent;
 const timing=new Map(parent.actual_eye_timing.map(row=>[row.id,row]));
 const tasks=new Map(parent.actual_timeline.map(row=>[row.id,row]));
 return {...pick(planner,['protocol','role','dialogue_protocol','source_binding_policy','stage','main_agent_policy',
  'local_eye_edit_policy','current_input','repeated_selected_request','wire_context_policy','request_view_policy',
  'delta_edit_policy','publication_policy','head_direction_policy','track_assembly_policy','arm_elevation_policy',
  'arrival_policy','event_policy','direction_window_policy','continuation_window_policy','waist_target_policy',
  'return_start_policy','cycle_provenance_policy','event_timing_policy','draft_interface_policy','software_dynamics_policy']),
  ...(planner.clarification_context?.user_turns?.length?{
   clarification_context:{user_turns:planner.clarification_context.user_turns}
  }:{}),
  selected_parent:{...pick(parent,['run_id','version_id','body_sha256','duration_s','original_input']),
   eyes:parent.eyes.map(row=>({...pick(row,['id','name','kind','side','direction','level','cycles','at','hold_until']),
    ...pick(timing.get(row.id),['at_s','move_s','hold_s','close_s','closed_s','open_s','gap_s'])})),
   tasks:parent.tasks.map(row=>({...pick(row,['id','name','part']),
    ...pick(tasks.get(row.id),['start_s','arrival_s','end_s','hold_end_s'])})),
   inherited_constraints:parentConstraints(parent.inherited_constraints)}};
}

const guide=[
 '新增用 {kind:"append_eyes",eyes:[事件]}。仅改已有事件用 {kind:"replace_eyes",target:{task:"父稿中真实眼部事件ID"},eyes:[事件]}，原触发点和眨眼节奏照旧时省略 at 和 timing。明确何时开始才填 at:{at_s:秒数} 或 at:{task:"真实任务ID",event:"arrival"或"end"}，并声明 starts_at 或 starts_at_event。',
 '事件填 name、side:left/right/both。gaze 填 direction（如 right_down），需求用 eye_direction；blink 填 cycles，需求用 blink_count、value、unit:"count"；eyelid 或 smile 填 0–1 的 level，需求用 eyelid_level 或 smile_level、value、unit:"normalized"。双眼用 parts:["eyes"]，单眼用 left_eye/right_eye。每个明确需求写 origin:"user_explicit"。',
 '到位后停指定秒数，在事件写 hold_s，并加 {origin:"user_explicit",predicate:"hold",parts:[对应眼别],tasks:[事件name],value:秒数,unit:"seconds"}。只改原停留时，保留事件名、原方向或程度、原 move_s 和触发点。只有明确结束时仍保持才写 final_state/state:"hold"，引用事件名。',
 '只保护身体用 preserve_body，其他都照旧用 preserve_unselected（已含身体，不再重复写 preserve_body）。固定总时长才写 preserve_duration 或 total_duration。保留本轮所有明确条件。程序绑定来源和父稿；不用重复引用或派生时间。'
].join('\n');

const prompt=[
 '你是Migo动作助手。读 current_input 和真实成功父稿。只返回一个 JSON。聊天或解释用 {action:"answer",text}，取消用 {action:"cancel",text}。只有必须由用户决定对象或范围才用 {action:"ask_user",text,reason,choice_kind:"subject"}。',
 '明确增改一个眼部事件，直接交 {action:"draft",intent:{requirements:[...]},plan:{operation:"modify",edits:[一个编辑]}}。未给普通设计参数时自行选择。选错版本、需要多事件或身体编辑时用 {action:"design",operation:"modify"}；明确另起动作用 operation:"create"，需要另起委托加 task_relation:"new_commission"。',
 guide
].join('\n');

module.exports={POLICY,supports,offer,accepts,prompt,repeatForSelected,wire,parentConstraints};
