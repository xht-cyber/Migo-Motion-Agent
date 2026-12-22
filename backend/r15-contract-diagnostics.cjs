'use strict';
// Structural equivalences only. Never infer meaning from Chinese keywords.
const V=require('./plan-version.cjs');
const TIME=1e-5;
function bindBlinkHold(c,log){
 if(c.operation!=='create'||!Array.isArray(c.eyes)||!Array.isArray(c.tasks))return;
 const requirements=c.intent_contract?.requirements;
 if(!Array.isArray(requirements))return;
 const all=[...c.tasks,...c.eyes];
 for(const blink of c.eyes){
  if(blink?.kind!=='blink'||!['left','right','both'].includes(blink.side)||blink.hold_until!==undefined||
     !blink.name||all.filter(t=>t?.name===blink.name).length!==1)continue;
  const part=blink.side==='both'?'eyes':blink.side+'_eye';
  const holds=requirements.filter(r=>r?.origin!=='inherited'&&r?.predicate==='hold'&&r.tasks?.length===1&&
   r.tasks[0]===blink.name&&!r.scope&&(r.parts?.length===1&&r.parts[0]===part||
    part==='eyes'&&r.parts?.length===2&&r.parts.includes('left_eye')&&r.parts.includes('right_eye')));
  if(holds.length!==1)continue;
  const [hold]=holds,seconds=hold.value,shorthand=blink.hold_s!==undefined;
  if(hold.unit!=='seconds'||!Number.isFinite(seconds)||seconds<=0||
     shorthand&&(!Number.isFinite(blink.hold_s)||Math.abs(blink.hold_s-seconds)>TIME))continue;
  const successors=all.flatMap(task=>{
   const at=c.eyes.includes(task)?task?.at:task?.start;
   return (at?.task??at?.after)===blink.name&&task!==blink&&at.at_s===undefined?[{task,at}]:[];
  });
  if(successors.length!==1)continue;
  const [{task,at}]=successors;
  if(!task.name||all.filter(t=>t?.name===task.name).length!==1||
     !(shorthand&&at.event==='hold_end'&&(at.offset_s??0)===0||
       ['end','motion_end',undefined].includes(at.event)&&Number.isFinite(at.offset_s)&&Math.abs(at.offset_s-seconds)<=TIME))continue;
  const before={hold:structuredClone(hold),start:structuredClone(at),hold_s:blink.hold_s};
  hold.scope={kind:'interval',from:{task:blink.name,event:'motion_end'},to:{task:task.name,event:'motion_start'}};
  if(at.event==='hold_end'){
   at.event='motion_end';at.offset_s=seconds;
   for(const r of requirements)if(r?.origin!=='inherited'&&r?.predicate==='before'&&r.first_event==='hold_end'&&
      r.tasks?.length===1&&r.tasks[0]===blink.name&&r.other_tasks?.length===1&&r.other_tasks[0]===task.name)
    r.first_event='motion_end';
  }
  delete blink.hold_s;
  log.push({rule:'blink-reopening-hold-window-1',requirement_id:hold.id,before,
   after:{hold:structuredClone(hold),start:structuredClone(at)},semantic_change:false});
 }
}

function endScope(r,subjects){
 if(r?.origin==='inherited'||r?.other_tasks!==undefined)return null;
 if(r?.predicate==='final_state'){
  if(r.end_scope==='task'&&r.tasks?.length===1&&subjects.filter(t=>t?.name===r.tasks[0]).length===1)
   return !r.scope||r.scope.kind==='tasks'&&Object.keys(r.scope).length===1?{scope:{kind:'tasks'}}:null;
  if(r.end_scope==='plan'&&r.tasks===undefined&&(!r.scope||r.scope.kind==='all'&&Object.keys(r.scope).length===1))
   return {scope:{kind:'all'}};
 }
 if(r?.predicate==='eye_direction'&&r.end_scope==='plan'&&r.scope===undefined&&r.tasks===undefined&&
    r.parts?.length&&r.parts.every(part=>['eyes','left_eye','right_eye'].includes(part))&&typeof r.direction==='string')
  return {predicate:'arrival_target',endpoint:{kind:'direction',direction:r.direction,event:'group_end'}};
 return null;
}

function bindReopenedEyeHolds(c,log){
 if(c.operation!=='create'||!Array.isArray(c.eyes))return;
 const requirements=c.intent_contract?.requirements;
 if(!Array.isArray(requirements))return;
 for(const [index,eye] of c.eyes.entries()){
  if(eye?.kind!=='eyelid'||eye.level!==1||!eye.name||eye.hold_until!==undefined||
     !Number.isFinite(eye.hold_s)||eye.hold_s<=0||![0,undefined].includes(eye.move_s)||
     !['motion_end','end'].includes(eye.at?.event)||!eye.at?.task||eye.at.at_s!==undefined||
     (eye.at.offset_s??0)!==0)continue;
  const named=c.eyes.filter(other=>other?.name===eye.at.task);
  if(named.length!==1||named[0].kind!=='blink'||!(named[0].side===eye.side||named[0].side==='both')||
     c.tasks?.some?.(task=>task?.name===eye.at.task))continue;
  const hold=requirements.find(r=>r?.origin==='user_explicit'&&r.predicate==='hold'&&r.unit==='seconds'&&
   r.tasks?.length===1&&r.tasks[0]===eye.name&&Math.abs(r.value-eye.hold_s)<=TIME);
  if(!hold)continue;
  const before=eye.move_s??null;
  eye.move_s=0;
  log.push({rule:'actual-reopened-eyelid-hold-1',path:'plan.eyes.'+index+'.move_s',eye:eye.name,
   blink:named[0].name,before,after:0,seconds:eye.hold_s,semantic_change:false});
 }
}

function normalize(c,log,{boundDraft=false,groupOrigin=false,linkedStarts=false,scopedEndpoints=false,reopenedHold=false}={}){
 if(linkedStarts)bindBlinkHold(c,log);
 const record=(rule,from_path,to_path,before,after)=>log.push({rule,from_path,to_path,before:structuredClone(before),after:structuredClone(after),semantic_change:false});
 // A reference named after/task is the same event object, not a change of timing.
 // Only rename when there is one unambiguous reference; conflicting names stay invalid.
 const eyeLists=[['eyes',c.eyes],...(Array.isArray(c.edits)?c.edits:[]).map((e,i)=>[`edits.${i}.eyes`,e?.eyes])];
 for(const [base,eyes]of eyeLists)for(const [i,e]of (Array.isArray(eyes)?eyes:[]).entries())for(const field of ['at','hold_until']){
  const a=e?.[field];if(a&&typeof a.after==='string'&&a.after.trim()&&(!Object.hasOwn(a,'task')||a.task===a.after)){
   const before=structuredClone(a);a.task=a.after;delete a.after;record('equivalent-eye-event-reference-1',`${base}.${i}.${field}.after`,`${base}.${i}.${field}.task`,before,a);
  }
 }
 if(reopenedHold)bindReopenedEyeHolds(c,log);
 if(boundDraft)for(const [base,eyes]of eyeLists)for(const [i,e]of (Array.isArray(eyes)?eyes:[]).entries()){
  if(e?.kind!=='blink')continue;
  if(e.timing!==undefined&&(!e.timing||typeof e.timing!=='object'||Array.isArray(e.timing)))continue;
  if(scopedEndpoints&&e.hold_s===0&&e.hold_until===undefined){
   record('zero-blink-hold-1',base+'.'+i+'.hold_s',base+'.'+i,0,null);
   delete e.hold_s;
  }
  if(groupOrigin&&Number.isFinite(e.move_s)&&e.direction===undefined&&e.hold_s===undefined&&e.hold_until===undefined&&
     (linkedStarts||(e.closed_s!==undefined||e.timing?.closed_s!==undefined)&&(e.open_s!==undefined||e.timing?.open_s!==undefined))&&
     [e.close_s,e.timing?.close_s].every(v=>v===undefined||v===e.move_s)){
   (e.timing??={}).close_s=e.move_s;
   record('blink-close-timing-alias-1',base+'.'+i+'.move_s',base+'.'+i+'.timing.close_s',e.move_s,e.move_s);
   delete e.move_s;
  }
  for(const field of Object.keys(require('./r15-execute.cjs').EYE_PROFILE.default)){
   if(!Object.hasOwn(e,field)||Object.hasOwn(e.timing||{},field)&&e.timing[field]!==e[field])continue;
   const value=e[field];
   (e.timing??={})[field]=value;
   delete e[field];
   record('equivalent-blink-timing-field-1',base+'.'+i+'.'+field,base+'.'+i+'.timing.'+field,value,value);
  }
 }
 for(const [i,r] of (Array.isArray(c.intent_contract?.requirements)?c.intent_contract.requirements:[]).entries()){
  if(scopedEndpoints&&c.operation==='create'){
   const subjects=[...(Array.isArray(c.tasks)?c.tasks:[]),...(Array.isArray(c.eyes)?c.eyes:[])];
   const binding=endScope(r,subjects);
   if(binding){
    const before=structuredClone(r),field='intent_contract.requirements.'+i;
    delete r.end_scope;
    if(binding.endpoint)delete r.direction;
    Object.assign(r,binding);
    record('equivalent-final-evidence-scope-1',field+'.end_scope',field,before,r);
   }
  }
  if(r?.scope?.kind==='tasks'&&Array.isArray(r.scope.tasks)&&(!r.tasks||V.hash(r.tasks)===V.hash(r.scope.tasks))){const x=r.scope.tasks;r.tasks=structuredClone(x);delete r.scope.tasks;record('equivalent-task-scope-location-1',`intent_contract.requirements.${i}.scope.tasks`,`intent_contract.requirements.${i}.tasks`,x,x);}
 }
 for(const [i,e]of (Array.isArray(c.edits)?c.edits:[]).entries())if(e&&e.quote===undefined){
  const children=e.task?[e.task]:Array.isArray(e.eyes)?e.eyes:[],quotes=[...new Set(children.map(x=>x.quote))],turns=[...new Set(children.map(x=>x.source_turn_id??null))];
  if(children.length&&quotes.length===1&&typeof quotes[0]==='string'&&quotes[0].trim()&&turns.length===1){e.quote=quotes[0];if(turns[0])e.source_turn_id=turns[0];record('single-verbatim-edit-source-1',`edits.${i}.${e.task?'task':'eyes[]'}.quote`,`edits.${i}.quote`,quotes[0],quotes[0]);}
 }
}
function diagnose(c,parent,{sourcePolicy=null,eventTimingPolicy=null,boundDraft=false,groupOrigin=false,eyeEvents=false,eyeAnchors=false,groupedBody=false,deferEditedEyeStart=false}={}){const out=[],add=(path,message,extra={})=>out.push({path,message,code:'CONTRACT',...extra});
 // These envelope errors are independent of enum/type errors below. Report
 // them in the same repair so a fixed predicate does not reveal a second,
 // previously hidden transaction-interface failure on the next paid call.
 if(c?.operation==='modify')for(const field of ['tasks','eyes'])if(c[field]?.length)add(field,'修改只提交明确的编辑事务，不能在根级重新定义父版本内容。',{code:'OPERATION',from_path:field,to_path:field==='eyes'?'edits[].eyes':'edits[].task',allowed_fix:field==='eyes'?'Use plan:{operation:modify,edits:[{kind:replace_eyes,target:{all:true},eyes:[the intended events]}]}; append_eyes only adds events. Keep all user requirements and event times; inspect the actual parent window before redesigning unlocked eye timing. Do not target a body task.':'Use authorized add_task/replace_task edits; do not copy parent tasks.'});
 if(boundDraft){
  const eyeLists=[['eyes',c?.eyes],...(Array.isArray(c?.edits)?c.edits:[]).map((e,i)=>['edits.'+i+'.eyes',e?.eyes])];
  for(const [base,eyes]of eyeLists)for(const [i,e]of (Array.isArray(eyes)?eyes:[]).entries()){
   const fields=e?.kind==='blink'?['move_s','hold_s','hold_until','direction']:['timing'];
   for(const field of fields)if(e?.[field]!==undefined)add(base+'.'+i+'.'+field,
    '眼部事件包含其他类型的参数，无法保义执行。',{code:'FORMAT',actual_value:e[field],
     allowed_fix:e.kind==='blink'?'Use timing.close_s, timing.closed_s, timing.open_s and timing.gap_s for a blink. If the value belongs to a separate gaze event, keep that event distinct and preserve the original intent.':
      'Blink timing is only for blink events. Use gaze move_s and hold_s or hold_until for gaze events.'});
  }
 }
 for(const [i,e] of (Array.isArray(c?.edits)?c.edits:[]).entries())if(e?.return_s!==undefined&&(e.kind!=='set_end'||e.end!=='standby'))
  add('edits.'+i+'.return_s','回位秒数只适用于回待机。',{code:'TIME',actual_value:e.return_s,
   allowed_fix:'Use return_s (seconds) only on kind=set_end,end=standby. Use hold_after to change a stationary pause.'});
 const rs=Array.isArray(c?.intent_contract?.requirements)?c.intent_contract.requirements:[];
 if(sourcePolicy==='dialogue-user-turn-binding-3'&&c?.operation==='modify'&&Array.isArray(c.edits)&&c.edits.length){
  if(!rs.some(r=>r&&r.origin==='user_explicit'&&r.source_turn_id==='current'))add('intent_contract.requirements','本轮修改未表达当前用户请求；只重复历史眼部要求不能授权新的身体或眼部变化。',{code:'CONTRACT',allowed_fix:'Read current_input and express its actual requested change as a current user requirement. Program inherits unchanged parent requirements. Do not copy old eye requirements as the new intent or invent a restriction. No source IDs or parent metadata are needed from the model.'});
  const scope=c.intent_contract?.edit_scope;
  if(groupOrigin)for(const [i,e] of c.edits.entries()){
   if(e?.kind==='set_end'&&(e.target&&!e.end_scope||!rs.some(r=>r?.origin==='user_explicit'&&r.predicate==='final_state'&&r.state===e.end&&
      r.parts?.some?.(p=>['left_arm','right_arm','head'].includes(p)))))
    add('edits.'+i,'末态修改缺少本轮相符的明确身体要求。',{code:'PROTECTION',actual_value:e,
     allowed_fix:'For an eye-only edit, inherit all body tasks, duration and end state. Remove the proposed body change and use preserve_body. Only change a body end if the current user explicitly requests it.'});
  }
  for(const [i,e]of c.edits.entries())if(e&&scope?.body==='preserve'&&!['replace_eyes','append_eyes'].includes(e.kind)&&!(e.kind==='tempo'&&parent&&require('./r15-channel-tempo.cjs').domain(e.target,parent.r12Plan)==='eyes'))add('edits.'+i,'该身体编辑没有当前需求授权，派生范围仍为身体保留；不能从拟执行操作反向给自己授权。',{code:'PROTECTION',actual_value:e.kind,allowed_fix:'Correct the current intent from the original request first. If a body change is actually requested, express the applicable body requirement and real subjects. Otherwise remove the unauthorized body edit, not the user requirement.'});
 }
 for(const [i,r]of rs.entries()) {if(!r||typeof r!=='object')continue;const p=`intent_contract.requirements.${i}`;
  if(groupOrigin&&c.operation==='modify'&&r.origin!=='inherited'&&['open','blink_count'].includes(r.predicate)&&
     Array.isArray(r.tasks)&&r.tasks.some(ref=>!parent?.r12Plan?.eyes.some(e=>e.id===ref)))
   add(p+'.tasks','眼睑要求引用了不存在的眼部事件。',{code:'REFERENCE',actual_value:r.tasks,
    allowed_fix:'For a channel-wide blink count or open requirement use parts, and omit tasks. A scoped reference must identify an actual surviving parent eye event.'});
  const editedEyeStart=deferEditedEyeStart&&c.operation==='modify'&&['starts_at','starts_at_event'].includes(r.predicate)&&
   r.parts?.length===1&&require('./r15-measurement.cjs').EYE.includes(r.parts[0]);
  if(eventTimingPolicy&&!editedEyeStart){
   const issue=require('./r15-event-timing.cjs').diagnose(r,c,eventTimingPolicy,{eyeEvents,eyeAnchors,groupedBody});
   if(issue)add(p,issue.message,issue);
   const physical=require('./r15-measurement.cjs').PHYSICAL[r.direction];
   if(physical&&['moves','direction'].includes(r.predicate)&&Array.isArray(r.parts)&&r.parts.length&&r.parts.every(part=>['left_arm','right_arm'].includes(part))&&r.axis&&r.axis!==physical.axis)
    add(p+'.axis','手部物理方向与所填坐标轴不相符。',{code:'MEASUREMENT',actual_value:r.axis,
     allowed_values:[physical.axis],allowed_fix:'Use the original physical direction. Omit axis if the user did not specify one. If the original explicitly requires a joint axis, preserve it as a separate requirement. Do not invent normalized magnitude locks.'});
   if(c.operation==='create'&&r.predicate==='continues_after'&&r.scope===undefined&&r.value===undefined&&
    Array.isArray(r.tasks)&&Array.isArray(c.tasks)&&r.tasks.some(name=>!c.tasks.some(task=>task?.name===name)))
    add(p+'.tasks','引用无法绑定到实际运动任务。',{code:'REFERENCE',actual_value:r.tasks,
     allowed_values:c.tasks.map(task=>task?.name).filter(Boolean),allowed_fix:'If another task starts after an arrival, use starts_at for the real subject task and its start.after/event/offset_s. Use continues_after only for actual continuation of an existing movement. Do not invent a task name or drop the event and delay.'});
   if(r.predicate==='hold'&&r.value===undefined)add(p,'保持时长缺少独立秒数。',{code:'UNIT',
    allowed_fix:'Use final_state/state=hold for staying in the final pose with no hold duration, and plan end=hold or exclude the protected part from return. For a timed hold use only an explicit hold duration, not the preceding movement time.'});
   if(r.predicate==='starts_at'&&r.value===undefined)add(p,'启动时间需要一个绝对时间或一个实际事件锚点。',{code:'UNIT',
    allowed_fix:'Use starts_at with one subject task and put the actual event plus offset in task.start. For an independent measurement relative to another event, specify scope.from. The runtime computes the absolute seconds.'});
  }
  if(['cycles','cycles_delta','blink_count'].includes(r.predicate)&&(!Number.isInteger(r.value)||r.unit!=='count'))add(p,'次数要求需整数value和unit=count；次数来自真实用户要求或明确的设计来源。',{allowed_fix:'Keep the count and requirement. Supply integer value and unit=count; do not replace a count requirement with moves.'});
  if(['hold','starts_at','ends_at','moving_duration','total_duration'].includes(r.predicate)&&(r.value===undefined||r.unit!=='seconds')&&!(eventTimingPolicy&&r.value===undefined&&['hold','starts_at'].includes(r.predicate)))add(p,'定量时间要求需value和unit=seconds。未指定秒数的末态保持应由设计器表达为final_state state=hold，不得编造用户秒数。',{
   allowed_fix:r.predicate==='moving_duration'&&groupOrigin?
    'Use a numeric motion duration only if the original fixes that duration for this exact task. Keep designer-selected approach times in plan.tasks. For an ongoing motion after a trigger, keep one oscillate and one continue alias; put the seconds on that interval, not on the entire track. Preserve arrival, final state and every original timing constraint.':
    'If the original asks only to remain at the final pose with no seconds, preserve that meaning using predicate=final_state and state=hold. Otherwise supply the genuine time and unit=seconds. Do not drop the requirement.'});
  if(['direction','eye_direction'].includes(r.predicate)&&!r.direction)add(p+'.direction','缺少方向；填写语义方向枚举，不能只在summary或任务名称里描述。');
  if(r.predicate==='forbidden_region'&&!['head_side','waist_side'].includes(r.region))add(p+'.region','forbidden_region只表示身体几何区域。禁止眨眼应使用blink_count value=0 unit=count，要求始终睁开使用open；不能把blink当身体区域。',{allowed_values:['head_side','waist_side'],from_path:p+'.region',to_path:p+'.predicate'});
  if(r.predicate==='cycles'&&parent){const edits=(c.edits||[]).filter(e=>e.kind==='cycles_add'&&(r.tasks||[]).some(n=>n===e.target?.task||parent.r12Plan.tasks.some(t=>[t.id,t.name].includes(n)&&[t.id,t.name].includes(e.target?.task))));for(const e of edits){const t=parent.r12Plan.tasks.find(t=>[t.id,t.name].includes(e.target?.task));if(t&&r.value!==t.cycles+e.value)add(p+'.value','cycles表示最终总次数，不是增加量。若原话指定增量，使用cycles_delta并保留增量，实际核验会与真实父版曲线比较；也可正确填写总次数。',{parent_task:t.id,parent_design_count:t.cycles,edit_delta:e.value,expected_total:t.cycles+e.value,actual_contract_value:r.value,to_path:p+'.predicate'});}}
  if(r.scope?.kind==='tasks'&&(r.scope.from||r.scope.to)&&!(r.tasks?.length))add(p+'.scope','按任务核验必须有tasks引用；若明确指定事件区间请使用kind=interval。运动不能绑定到完成保持后的零长度区间。');
  if(r.scope?.tasks&&r.tasks&&V.hash(r.scope.tasks)!==V.hash(r.tasks))add(p+'.scope.tasks','内外任务引用冲突，必须由设计器确定真实对象，不能自动删除一份。');
 }
 return out;}
function enrich(errors){return errors.map(d=>{const x={...d,from_path:d.path,to_path:d.path};if(d.reason==='enum')x.allowed_fix='Replace the invalid value using allowed_values and the original meaning; do not remove the requirement.';if(d.reason==='unknown field')x.allowed_fix='Use the declared allowed_fields; do not discard semantic content. Conflicting event references must be resolved by the designer.';if(/\.edits\.\d+\.kind$/.test(d.path||'')&&d.reason==='missing required field'){x.allowed_values=Object.keys(require('./r15-operations.cjs').guide());x.allowed_fix='Choose the actual transaction kind from allowed_values. For eye replacement use kind=replace_eyes,target={all:true},eyes=[events]; append_eyes adds events. Eye targets are existing eye IDs or all:true, never a body task. Do not change any user requirement or event timing to repair this container.';}if(d.path?.endsWith('.scope.tasks')){x.to_path=d.path.replace('.scope.tasks','.tasks');x.allowed_fix='Keep the same task references at requirement.tasks; scope.kind=tasks selects them.';}return x;});}
function draftRepairs(errors,candidate,actionShapes){return errors.map(d=>{
 const path=d.path||'';
 const pose=actionShapes&&path.match(/^(?:plan\.)?(?:tasks\.(\d+)|edits\.(\d+)\.task)\.(pose|excursion|points\.\d+\.pose)(?:\.|$)/);
 if(pose){
  const task=pose[1]===undefined?candidate?.edits?.[pose[2]]?.task:candidate?.tasks?.[pose[1]];
  const axes=actionShapes.legalAxes(task?.part);
  if(axes.length)return {...d,task_name:task.name,part:task.part,allowed_axes:axes,
   allowed_fix:'Supply a numeric per-axis object for '+pose[3]+'. The '+task.part+
    ' axes are '+axes.join('/')+'. For a physical hand direction, use geometry on this task and preserve the measured direction, start, and duration.'};
 }

 if(/^plan\.tasks\.\d+\.pose(?:\.|$)/.test(path))return {...d,to_path:path.replace(/(\.pose).*/,'$1'),
  allowed_fix:'Supply numeric joint pose fields only, for arms upper/lower. Use geometry candidates[].pose for a physical direction. Keep that physical direction in the corresponding requirement and retain the motion duration and start event.'};
 if(/^plan\.tasks\.\d+\.final_state$/.test(path))return {...d,to_path:'plan.end',
  allowed_fix:'Task final_state is not a tool parameter. Use plan.end="hold" if the request keeps the final pose, plus final_state/state:"hold" in the requirement. Use hold_s for a stated finite pause. Preserve any differing terminal requirements per part.'};
 if(path==='plan.eyes'&&d.expected_type==='array')return {...d,to_path:'plan.eyes[]',
  allowed_fix:'This is an array of actual logical-eye events. Use [] if none are requested or planned. Head position is a body track; a head constraint does not become an eye event. Preserve actual eye requirements.'};
 return d;
 });}
module.exports={normalize,diagnose,enrich,draftRepairs};
