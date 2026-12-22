'use strict';
const V=require('./plan-version.cjs'),P=require('./r15-contract.cjs');
const actions=['ask_user','answer','cancel','draft','tool'];
function terminal(raw,text,context=[]){const original=raw;if(!raw?.action&&['clarify','explain','cancel'].includes(raw?.operation)){if(['tasks','eyes','edits'].some(k=>raw[k]?.length))P.fail('FORMAT','对话行为不能夹带实际动作');raw={action:{clarify:'ask_user',explain:'answer',cancel:'cancel'}[raw.operation],text:raw.question||raw.summary,reason:raw.intent_contract?.issues?.map(x=>x.message).join('；')||raw.question};}if(!['ask_user','answer','cancel'].includes(raw?.action))return null;
 for(const k of Object.keys(raw))if(!['action','text','reason','task_relation'].includes(k)&&!(k==='choice_kind'&&raw.action==='ask_user'))P.fail('FORMAT','对话响应不能夹带动作或修改',{field:k});
 if(typeof raw.text!=='string'||!raw.text.trim()||raw.text.length>1200)P.fail('FORMAT','对话需要简短、完整的用户可读内容');
 if(raw.action==='ask_user'&&(typeof raw.reason!=='string'||!raw.reason.trim()))P.fail('FORMAT','提问需说明缺少哪个影响动作含义的选择');
 const operation={ask_user:'clarify',answer:'explain',cancel:'cancel'}[raw.action];
 const p={schema:'migo-plan-3',model_contract:'migo-dialogue-1',operation,original_input:text,question:raw.text,semantic_context:context,model_candidate:structuredClone(original),normalization:original===raw?[]:[{rule:'terminal-dialogue-without-publication-contract-1',no_motion:true}],ledger:{clauses:[],fixed:[],forbidden:[],total_s:null}};p.sha256=V.hash(V.content(p));return p;
}
function verifyTerminal(review){if(!review||!['appropriate','revise'].includes(review.verdict)||typeof review.reason!=='string')P.fail('REVIEW_FORMAT','对话核对需要verdict和reason');if(review.verdict!=='appropriate')P.fail('DIALOGUE','当前回答或问题需要修正',{review});return review;}
const PROMPT=`你是Migo动作助手，使用同一个对话入口。根据原话、真实选中版本和工作任务决定下一步。明确需求直接设计；未指定普通幅度、次数、节奏可以自主选择。真正对象歧义才问一个简短问题，不能猜“那只手”，但“任意一只手”允许你设计。单字短答结合待回答问题；新委托可替换旧工作任务。解释只回答，不修改动作。面向普通人用自然语言说明，不让用户处理内部字段、任务ID或错误码；尚未发布的草稿应明确仍是草稿，不声称动作已生成。
返回一个JSON行为：
1. {action:"ask_user",text:"你指左手还是右手？",reason:"对象无法唯一确定"}。
2. {action:"answer",text:"回答"} 或 {action:"cancel",text:"已取消"}。
3. {action:"draft",task_relation:"new/continue",intent:{requirements:[原子要求],allowed_changes:{body:"preserve/selected/design",eyes:"preserve/selected/design",task_ids:[],fields:[],preserve_duration:false},design_freedom:{time_scaling:false,extend_final_hold:false}},plan:{operation:"create/modify",tasks:[]或edits:[],eyes:[],end:"hold/standby"}}。
4. {action:"tool",name:"geometry",arguments:{part:"left_arm",direction:"outward"}} 或 name:"capabilities"；compile_draft工具接收{draft:上述草稿}，只检查不发布。
提问/回答/取消不要填写动作契约。draft只在需要动作时提供。真实父版ID、内部契约版本、来源位置由程序绑定。要求必须忠实于原话，未指定设计值不可冒充用户锁值。quote必须逐字来自current_input或工作任务user_turns，不拼造引用。视线保持到某事件使用hold_until:{task:"group",event:"end"}，程序扣除移动和复位时间计算保持，不同时填hold_s。不眨眼不创建blink=0任务，使用open要求和空眨眼列表。几何不确定先调用geometry取候选，再设计轨迹；工具候选不是动作模板。工具失败可修改设计，不能删除用户要求或越权。发布前将检查实际曲线并独立复核。`;
function adapt(raw,parent){if(raw?.action!=='draft')return raw;for(const key of Object.keys(raw))if(!['action','intent','plan','task_relation'].includes(key))P.fail('FORMAT','草稿有未定义字段，不能静默丢弃',{field:key});const {intent,plan}=raw;if(!intent||!plan)P.fail('FORMAT','动作草稿需要intent和plan');for(const key of Object.keys(intent))if(!['requirements','allowed_changes','design_freedom','issues','superseded_requirements'].includes(key))P.fail('FORMAT','意图字段尚未接入',{field:key});if(raw.task_relation!==undefined&&!['new','continue'].includes(raw.task_relation))P.fail('FORMAT','task_relation只能为new或continue');const operation=plan.operation;return{...structuredClone(plan),intent_contract:{schema:P.VERSION,operation,...(operation==='modify'&&parent?{parent_version_id:parent.record.plan_version.version_id}:{}),requirements:intent.requirements,edit_scope:intent.allowed_changes,design_freedom:intent.design_freedom||{time_scaling:false,extend_final_hold:false},issues:intent.issues||[],...(intent.superseded_requirements?{superseded_requirements:intent.superseded_requirements}:{})}};}
function guide(){return{requirement:{required:['id','quote','origin','predicate','parts'],origin:['user_explicit','inherited','system_design'],predicates:P.contractSchema.properties.requirements.items.properties.predicate.enum,values:'cycles/cycles_delta/blink_count require integer value + unit=count. hold/starts_at/ends_at/moving_duration/total_duration require numeric value + unit=seconds. Unspecified final holding is final_state + state=hold, never hold without seconds.',optional:'tasks, other_tasks, value, unit(count/seconds/normalized/none), state(hold/standby), direction, scope, source_turn_id. Scope=all/tasks/interval(from,to).'},task:{required:['name','part','tool','quote'],part:['left_arm','right_arm','head'],tool:['move','hold','oscillate','sequence','region','continue'],pose:'upper/lower for arms; yaw/pitch/roll/lift for head. Normalized -1..1, lift 0..1.',timing:'duration_s is movement; hold_s is post-arrival rest. start={at_s} or {after:taskName,event:start/arrival/end/hold_end,offset_s}.',oscillate:'pose=center, excursion=half swing vector, cycles=integer total 1..12'},eyes:'kind=blink/gaze/hold; side=left/right/both; quote; blink cycles>=1; gaze direction=center/left/right/up/down/left_up/right_up/left_down/right_down, move_s and hold_s OR hold_until anchor; at={task,event,offset_s} or {at_s}; task is the exact body task name or group. This differs from body start.after.',examples:{count_requirement:{id:'repeat',quote:'来回三次',origin:'user_explicit',predicate:'cycles',parts:['left_arm'],tasks:['greeting'],value:3,unit:'count'},final_holding:{id:'finish',quote:'最后停住',origin:'user_explicit',predicate:'final_state',parts:['left_arm'],state:'hold'},eye_event:{kind:'blink',side:'left',cycles:1,quote:'左眼眨一下',at:{task:'greeting',event:'end',offset_s:0}}},editing:require('./r15-operations.cjs').definitions,edit_target:'Use target:{task:actualID} or {part:left_arm|right_arm|head|arms|left_eye|right_eye|eyes,all:true}. tempo supports body and eye targets, dispatched to their real collections; omitted tempo target preserves legacy body-only meaning. replace_eyes is for changing eye content, not required for a speed edit. Eye IDs/side selectors never select body tasks.',note:'Call describe_draft for full typed schema when needed; do not invent internal fields. No blank parent IDs. User explicit times stay fixed; redesign unlocked cycles/amplitude when dynamics fail.'};}
// New generation uses a small behaviour envelope. Internal IDs, parent identity,
// and operation permissions are bound by code; they are not dialogue chores.
const DELIVERY_PROMPT=`你是Migo动作助手。通过自然对话理解和设计动作，返回一个JSON行为。明确需求直接设计；未指定的普通次数、幅度和节奏由你合理选择。实质指代不唯一才ask_user问一个简短问题；结合真实待答问题理解“左”“右”“好”等短答。解释用answer，不创建或修改动作。真正新委托用task_relation:new_commission；创建第一个动作文件但继续原委托用continue。失败草稿不是成功父版。
行为：{action:"ask_user",text:"必要问题",reason:"缺少的选择"}；{action:"answer",text:"解释"}；{action:"cancel",text:"已取消"}；{action:"tool",name:"geometry/feasibility/compile_draft/capabilities",arguments:{...}}；或{action:"draft",intent:{requirements:[少量明确要求],design_freedom:{time_scaling:false,extend_final_hold:false}},plan:{operation:"create/modify",tasks:[]或edits:[],eyes:[],end:"hold/standby"}}。
不要填写父版本ID、字段授权表、字符位置或重复继承元数据。程序绑定真实选中父版，保护未修改部分。requirements只表达用户实际要求：id、quote、origin:user_explicit/system_design、predicate、parts及需要的tasks/value/unit/scope；引用逐字原话，不造引用。未知普通设计值是system_design。没有秒数的末态保持用final_state/state:hold，不编造保持秒数。不眨不创建blink=0。
可调用工具取得真实候选和检查。工具反馈来自实际求解而不是成功承诺。几何工具取真实起态；不要猜from_pose。物理方向用direction或带direction的moves，禁区用forbidden_region对实际部位和区间表达。geometry可以带draft，让工具从初步move和真实约束搜索并检查整段曲线；只有端点的建议还要编译验证。已验证建议可采用，或保留另一份满足原话的可行草稿。普通角度、幅度、次数、节奏和未锁定的时间应先尝试设计；有限搜索失败可继续改变自由度，不代表机械不可达。编译工具自动补齐draft外壳，接受{intent,plan}。所有草稿均须满足independent_requirements中的原话验收清单，工具结果会报告expected与actual。明确目标区域使用region求解。不可通过删掉验收要求、改事件或放宽锁定实现通过。编译工具报告真实轨迹结果，不发布。依据结果修改设计；失败不能靠删用户要求或放宽限制通过。
move给pose，oscillate给pose、excursion和1～12整数cycles；duration_s是运动时间，hold_s是完成后静止；单条持续运动由一个oscillate表示，或用continue延长已有同侧轨道。continue提供continues:真实任务名、start:{after:加入任务,event:start}、duration_s:继续秒数，不创建重叠的第二条oscillate。推导运动终点不是用户完整时长；统一回位用end:standby。
geometry 的 direction 和 region 二选一。区域任务用 tool:region、region:waist_side 或 head_side，不填 pose。有草稿时用 geometry 的 {part,region,task,draft} 检查全轨迹，再提交草稿走独立审核。只有同一草稿、任务和父版的 compiled_region 候选才可作为 compile_draft 的 candidate_id，端点结果只供设计参考。
修改只输出edits及本轮要求，不重抄父tasks或在根级填写eyes/end。眼部替换使用{kind:"replace_eyes",target:{all:true},eyes:[眼部事件]}；保留睁开用open要求，不造gaze_hold任务。字段映射、父版及未改内容继承由程序管理。身体局部保护/明确时间/次数仍必须实现。内部出错先用工具或重新设计；真实冲突才简短说明。只输出JSON，不让用户处理内部错误。`;
function deliveryGuide(eventPolicy){const g=guide(),schema=P.schema({eventPolicy}),req=schema.properties.intent_contract.properties.requirements.items,eye=schema.properties.eyes.items;
 return{task:g.task,eyes:eye,edit_target:g.edit_target,editing:require('./r15-operations.cjs').guide(),measurement:require('./r15-measurement.cjs').guide(),
 requirements:{parameters:req,meaning:'Express only current goals and constraints. Program binds sources/parent and inherits unchanged requirements. blink_count needs integer value and unit=count; open means eyelid openness, not gaze direction, and needs no state or numeric value. final_state/state:hold concerns the final pose, not full-time stillness.'},
 plans:{create:'{operation:create,tasks:[...],eyes:[...],end:hold|standby}',modify:'{operation:modify,edits:[{kind:...,target:...,value|eyes|task:...}]}. Do not put tasks, eyes or end at the root of a modify plan. Omitted body edits preserve the actual body.'},
 examples:{...g.examples,eye_only_edit:{plan:{operation:'modify',edits:[{kind:'replace_eyes',target:{all:true},eyes:[{kind:'blink',side:'left',cycles:1,at:{task:'group',event:'start',offset_s:0}}]}]}},eye_requirements:[{predicate:'blink_count',parts:['left_eye'],origin:'user_explicit',value:1,unit:'count'},{predicate:'open',parts:['right_eye'],origin:'user_explicit'}]},
 eye_timing:'Examples describe API structure, not a prescribed design. Check the real parent duration. Default one blink takes 0.26s; starting at group.end leaves no window in a body-preserving edit. Pick an unlocked earlier event/time. An open requirement needs no extra gaze/hold event; gaze is logical x/y and does not control eyelid openness. Use compile_draft to check the whole candidate.'};}

const transactionOnly=new Set(['preserve_body','preserve_eyes','preserve_eye_relations','preserve_duration','preserve_unselected','tempo_slower','tempo_faster','amplitude_smaller','amplitude_larger','cycles_delta']);
function normalizeDraftPresentation(candidate,intent,log){
 const plan=candidate.plan;
 const textLabel=value=>typeof value==='string'&&!!value.trim()&&value.length<=1200;
 const record=(path,before,label)=>{
  if(plan.title==null)plan.title=label;
  log.push({rule:'draft-presentation-label-1',path,before,after:{title:plan.title},semantic_change:false});
 };
 if(plan?.operation!=='create')return;
 const description=intent.design_intent;
 if(description&&Object.keys(description).length===1&&textLabel(description.label)){
  record('intent.design_intent',description,description.label);
  delete intent.design_intent;
 }
 intent.requirements=intent.requirements.filter((row,index)=>{
  if(row?.origin!=='design_intent')return true;
  const titleOnly=(row.predicate===undefined||row.predicate==='label')&&
   Object.keys(row).every(key=>['origin','predicate','label','value','parts'].includes(key))&&
   !(row.label!==undefined&&row.value!==undefined);
  const label=row.label??row.value;
  if(!titleOnly||!textLabel(label))return true;
  record('intent.requirements.'+index,row,label);
  return false;
 });
}
function bindEyeDirectionValues(requirements,log){
 const directions=require('./r15-execute.cjs').DIRECTIONS;
 for(const [index,row] of requirements.entries()){
  if(row.predicate!=='eye_direction'||typeof row.value!=='string'||!Object.hasOwn(directions,row.value))continue;
  const path='intent.requirements.'+index;
  if(row.direction!==undefined&&row.direction!==row.value){
   P.fail('FORMAT','同一视线要求的两个方向值冲突',{path,direction:row.direction,value:row.value});
  }
  log.push({rule:'eye-direction-value-alias-1',path,before:{value:row.value,direction:row.direction??null},after:{direction:row.value},semantic_change:false});
  row.direction=row.value;
  delete row.value;
 }
}
function bindDraftGazeAndDesign(intent,text,log){
 intent.requirements=intent.requirements.flatMap((row,index)=>{
  const path='intent.requirements.'+index;
  if(row.predicate==='design_intent'&&row.origin===undefined&&typeof row.label==='string'&&row.label.trim()&&
   Object.keys(row).every(key=>['predicate','label','parts','quote','source_turn_id'].includes(key))){
   row.origin=typeof text==='string'&&text.includes(row.label)?'user_explicit':'system_design';
   log.push({rule:'derived-design-label-origin-1',path:path+'.origin',after:row.origin,semantic_change:false});
  }
  if(row.predicate!=='stationary'||row.origin==='inherited'||row.id!==undefined||row.axis!==undefined||
   row.space!==undefined||!Array.isArray(row.parts)||!row.parts.includes('gaze')||
   row.parts.some(part=>!['gaze','head','left_arm','right_arm','eyes','left_eye','right_eye'].includes(part)))return [row];
  const remaining=row.parts.filter(part=>part!=='gaze');
  const bound=remaining.length?[{...row,parts:remaining}]:[];
  if(!remaining.includes('eyes')&&!(remaining.includes('left_eye')&&remaining.includes('right_eye')))
   for(const axis of ['x','y'])bound.push({...row,parts:['eyes'],axis});
  log.push({rule:'labelled-gaze-stationarity-1',path,before:row,after:bound,semantic_change:false});
  return bound;
 });
}
function bindEyeSubjects(requirements,log){
 const eyes=new Set(['eye_direction','blink_count','open','eyelid_level','smile_level']);
 const subjects={left:'left_eye',right:'right_eye',both:'eyes'};
 for(const [index,row] of requirements.entries()){
  if(!eyes.has(row.predicate))continue;
  const path='intent.requirements.'+index;
  if(Array.isArray(row.parts)&&row.parts.length===1&&Object.hasOwn(subjects,row.parts[0])){
   const alias=row.parts[0];
   row.parts=[subjects[alias]];
   log.push({rule:'typed-eye-parts-alias-1',path:path+'.parts',before:[alias],after:row.parts,semantic_change:false});
  }
  if(!Object.hasOwn(subjects,row.side))continue;
  const part=subjects[row.side];
  const equivalent=row.parts===undefined||Array.isArray(row.parts)&&
   (row.parts.length===1&&row.parts[0]===part||part==='eyes'&&row.parts.length===2&&row.parts.includes('left_eye')&&row.parts.includes('right_eye'));
  if(!equivalent)P.fail('FORMAT','同一眼部要求的对象声明冲突',{path,side:row.side,parts:row.parts});
  log.push({rule:'typed-eye-side-subject-1',path,before:{side:row.side,parts:row.parts??null},after:[part],semantic_change:false});
  row.parts=[part];
  delete row.side;
 }
}
function bindZeroTravelHolds(plan,intent,log){
 if(plan?.operation!=='create'||!Array.isArray(plan.tasks))return;
 for(const [index,task] of plan.tasks.entries()){
  if(!task||task.duration_s!==0||!(task.hold_s>0)||task.tool!==undefined&&task.tool!=='move'||
   !task.name||task.start?.event!=='motion_end'||(task.start.offset_s??0)!==0||
   task.points||task.excursion||task.region||task.round_trip||task.cycles)continue;
  const previous=plan.tasks.filter(t=>t?.name===task.start.after&&t.part===task.part);
  if(previous.length!==1||!(previous[0].tool==='nod'||previous[0].round_trip===true)||previous[0].start?.after||
   (previous[0].start?.at_s??0)!==0||(previous[0].start?.offset_s??0)!==0)continue;
  if(!intent.requirements.some(row=>row.predicate==='hold'&&row.origin==='user_explicit'&&
   row.unit==='seconds'&&row.value===task.hold_s&&row.tasks?.length===1&&row.tasks[0]===task.name))continue;
  const pose=task.pose;
  if(!pose||typeof pose!=='object'||Array.isArray(pose)||!Object.keys(pose).length)continue;
  const compiler=require('./r12-compile.cjs');
  const allowed=compiler.axes[task.part]||{};
  if(!Object.entries(pose).every(([axis,v])=>Object.hasOwn(allowed,axis)&&Number.isFinite(v)&&v>=-1&&v<=1&&
   (axis!=='lift'||v>=0)))continue;
  const standby=require('./runtime-v04/generated.cjs').standby;
  const actual=compiler.pose(task.part,pose);
  if(!Object.entries(actual).every(([id,target])=>Math.abs(target-standby[id])<=1e-8))continue;
  const before=structuredClone(task);
  task.tool='hold';
  task.duration_s=before.hold_s;
  delete task.hold_s;
  delete task.pose;
  log.push({rule:'zero-travel-hold-at-verified-start-1',path:'plan.tasks.'+index,before,after:structuredClone(task),semantic_change:false});
 }
}
function bindPostMotionPause(plan,intent,log){
 if(plan?.operation!=='create'||!Array.isArray(plan.tasks))return;
 for(const [index,row] of intent.requirements.entries()){
  if(row.predicate!=='hold'||row.origin==='inherited'||row.scope||row.unit!=='seconds'||
   !(row.value>0)||row.tasks?.length!==1)continue;
  const path='intent.requirements.'+index;
  const events=[row.event,row.first_event].filter(event=>event!==undefined);
  if(events.length>1&&events[0]!==events[1])P.fail('FORMAT','停留的开始事件声明冲突',{path,events});
  if(events.length&&events[0]!=='motion_end')continue;
  const subjects=plan.tasks.filter(task=>task?.name===row.tasks[0]);
  if(!subjects.length&&!(plan.eyes||[]).some(eye=>eye?.name===row.tasks[0])){
   const named=name=>plan.tasks.filter(task=>task?.name===name);
   const matches=plan.tasks.filter(next=>{
    const trigger=next?.start;
    if(!next?.name||!trigger?.after||trigger.event!=='motion_end'||trigger.offset_s!==row.value||named(next.name).length!==1)return false;
    const prior=named(trigger.after);
    if(prior.length!==1||prior[0].part!==next.part||prior[0].hold_s!==undefined||
     !(prior[0].tool==='nod'||prior[0].round_trip===true)||
     !(next.tool==='nod'||next.round_trip===true))return false;
    if(row.parts!==undefined&&(!Array.isArray(row.parts)||row.parts.length!==1||row.parts[0]!==next.part))return false;
    return intent.requirements.some(req=>req.predicate==='before'&&req.origin==='user_explicit'&&req.first_event==='motion_end'&&
     req.tasks?.length===1&&req.tasks[0]===trigger.after&&req.other_tasks?.length===1&&req.other_tasks[0]===next.name);
   });
   if(matches.length===1){
    const next=matches[0],before=structuredClone(row);
    row.parts=[next.part];
    row.tasks=[next.start.after];
    row.scope={kind:'interval',from:{task:next.start.after,event:'motion_end'},to:{task:next.name,event:'motion_start'}};
    delete row.event;
    delete row.first_event;
    log.push({rule:'bind-unique-authored-pause-1',path,before,after:structuredClone(row),semantic_change:false});
    continue;
   }
  }
  if(subjects.length!==1)continue;
  const first=subjects[0];
  if(row.parts!==undefined&&(!Array.isArray(row.parts)||row.parts.length!==1||row.parts[0]!==first.part))continue;
  if(!events.length&&(first.hold_s!==undefined||!(first.tool==='nod'||first.round_trip===true)||
   !intent.requirements.some(req=>req.origin==='user_explicit'&&req.predicate==='final_state'&&
    req.state==='standby'&&req.tasks?.length===1&&req.tasks[0]===first.name)))continue;
  const later=plan.tasks.filter(task=>task?.part===first.part&&task.name!==first.name&&
   task.start?.after===first.name&&task.start.event==='motion_end'&&task.start.offset_s===row.value);
  if(later.length!==1||plan.tasks.filter(task=>task?.name===later[0].name).length!==1)continue;
  const before=structuredClone(row);
  row.scope={kind:'interval',from:{task:first.name,event:'motion_end'},to:{task:later[0].name,event:'motion_start'}};
  delete row.event;
  delete row.first_event;
  log.push({rule:'actual-post-motion-pause-1',path,before,after:structuredClone(row),semantic_change:false});
 }
}
function bindDraftTaskStarts(plan,intent,log){
 if(plan?.operation!=='create'||!Array.isArray(plan.tasks))return;
 intent.requirements=intent.requirements.flatMap((row,index)=>{
  if(row.predicate!=='starts_at'||row.origin==='inherited'||!Array.isArray(row.tasks)||row.tasks.length<2||
   new Set(row.tasks).size!==row.tasks.length||!Object.keys(row).every(key=>['origin','predicate','tasks','parts','quote','source_turn_id'].includes(key)))return [row];
  const selections=row.tasks.map(name=>plan.tasks.filter(task=>task?.name===name));
  if(selections.some(matches=>matches.length!==1))return [row];
  const subjects=selections.flat();
  if(subjects.some(task=>!task.part||task.part==='arms'||
   !(typeof task.start?.after==='string'||Number.isFinite(task.start?.at_s))))return [row];
  if(row.parts!==undefined&&(!Array.isArray(row.parts)||row.parts.some(part=>!subjects.some(task=>task.part===part))||
   subjects.some(task=>!row.parts.includes(task.part))))return [row];
  const bound=subjects.map(task=>({...row,tasks:[task.name],parts:[task.part]}));
  log.push({rule:'separate-event-bound-starts-1',path:'intent.requirements.'+index,before:row,after:bound,semantic_change:false});
  return bound;
 });
}
function standbyBeforeEyeArrival(plan,task){
 const start=task.start;
 if(!start?.after||start.event!=='arrival'||start.at_s!==undefined||
    !Number.isFinite(start.offset_s??0)||(start.offset_s??0)<0||
    plan.tasks.some(other=>other!==task&&(other?.start?.after!==task.name||other?.part!==task.part)))return null;
 const matches=(plan.eyes||[]).filter(eye=>eye?.name===start.after);
 if(matches.length!==1||plan.tasks.some(body=>body?.name===start.after))return null;
 const [eye]=matches;
 if(eye.kind!=='gaze'||eye.at?.task||!Number.isFinite(eye.at?.at_s)||eye.at.at_s<0||
    !Number.isFinite(eye.move_s)||eye.move_s<=0)return null;
 return {kind:'configured_standby_until_eye_arrival',task_name:task.name,eye_event:eye.name,
  time_s:eye.at.at_s+eye.move_s+(start.offset_s??0)};
}
function armStandbyBeforeUnrelatedTask(plan,task){
 const start=task.start;
 if(!start?.after||start.at_s!==undefined||
    !['motion_end','arrival','hold_end'].includes(start.event)||
    !Number.isFinite(start.offset_s??0)||(start.offset_s??0)<0)return null;
 const anchors=plan.tasks.filter(other=>other?.name===start.after&&other.part==='head');
 if(anchors.length!==1||(plan.eyes||[]).some(eye=>eye?.name===start.after))return null;
 if(plan.tasks.some(other=>other!==task&&['arms',task.part].includes(other.part)&&
   (other.start?.after!==task.name||!['motion_end','arrival','hold_end'].includes(other.start.event)||(other.start.offset_s??0)<0)))return null;
 return {kind:'configured_arm_standby_until_head_event',task_name:task.name,anchor:{...start}};
}
function solveInitialDirectedMoves(plan,intent,log,{codexLinkedCreate=false,codexCommonClock=false,codexHoldWindow=false,
 codexDirectedReach=false,visibleAmplitude=false,ordinaryOutward=false,draftInterfacePolicy=null,text='',amplitudeText=text}={}){
 if(plan?.operation!=='create'||!Array.isArray(plan.tasks))return;
 if(codexDirectedReach)require('./r15-codex-linked-create.cjs').bindDirectedReach(plan,intent,log,text);
 const Amplitude=require('./r15-motion-amplitude.cjs');
 const allowed=require('./r15-action-shapes.cjs').directions;
 const axes=require('./r12-compile.cjs').axes;
 for(const [index,task] of plan.tasks.entries()){
  if(task?.tool!=='move'||!['left_arm','right_arm'].includes(task.part)||task.pose!==undefined||
   typeof task.name!=='string'||
   plan.tasks.filter(t=>t?.name===task.name).length!==1)continue;
  const atStart=!task.start?.after&&!task.start?.event&&(task.start?.at_s??0)===0&&(task.start?.offset_s??0)===0;
  const source=atStart?{kind:'configured_compiler_initial_state',task_name:task.name,time_s:0}:
   standbyBeforeEyeArrival(plan,task)||(codexLinkedCreate?armStandbyBeforeUnrelatedTask(plan,task):null)||
   (codexCommonClock?require('./r15-codex-linked-create.cjs').armStandbyAcrossEvents(plan,task,intent.requirements,
    {simultaneousStarts:codexHoldWindow}):null);
  if(!source)continue;
  if(!Object.keys(task).every(key=>['name','part','tool','direction','duration_s','hold_s','start','quote','source_turn_id','requirement_ids'].includes(key)))continue;
  const directed=intent.requirements.filter(row=>Array.isArray(row.tasks)&&row.tasks.includes(task.name)&&
   ['direction','moves'].includes(row.predicate)&&row.direction!==undefined);
  const direction=directed[0]?.direction;
  if(!allowed.includes(direction)||require('./r15-capability-dialogue.cjs').blocked(direction)||
   task.direction!==undefined&&task.direction!==direction||
   directed.some(row=>row.direction!==direction||row.parts!==undefined&&
    (!Array.isArray(row.parts)||row.parts.some(part=>part!==task.part))))continue;
  if(intent.requirements.some(row=>Array.isArray(row.tasks)&&row.tasks.includes(task.name)&&
   ['target','arrival_target','arm_elevation','forbidden_region','in_region'].includes(row.predicate)))continue;
  const standby=require('./runtime-v04/generated.cjs').standby;
  const emphasizeOutward=Amplitude.outwardPresentation(amplitudeText);
  const visible=(visibleAmplitude||ordinaryOutward&&direction==='outward'&&emphasizeOutward)&&
   Amplitude.armEligible(task,intent.requirements,amplitudeText,plan.amplitude);
  const result=require('./r15-dialogue-tools.cjs').geometry({part:task.part,direction,task:task.name},{
   start:{q:{...standby},source},
   ...(visible?{draftInterfacePolicy,hardwareProfile:require('./r15-dasheng-293.cjs').PROFILE,emphasizeOutward}:{})
  });
  const eligible=result.candidates.filter(({pose})=>Object.keys(pose).every(axis=>Object.hasOwn(axes[task.part],axis)));
  const endpoint=(visible?Amplitude.expressiveArm({...result,candidates:eligible},task.part,direction):null)||eligible[0];
  if(!endpoint)continue;
  task.pose=endpoint.pose;
  log.push({rule:'initial-directed-move-geometry-1',path:'plan.tasks.'+index,direction,
   start_state:result.start_state,endpoint,checked_at_compile:true,semantic_change:false,
   ...(visible?{amplitude_default:Amplitude.RULE}:{})});
  delete task.direction;
 }
}
function deliveryAdapt(raw,parent,eyePolicy=null,metadata=null){
 if(raw?.action!=='draft')return adapt(raw,parent);
 const c=structuredClone(raw),intent=c.intent||{};
 if(!Array.isArray(intent.requirements))P.fail('FORMAT','草稿需要表达本轮的动作目标',{path:'intent.requirements'});
 const invalidRequirements=intent.requirements.flatMap((row,index)=>row&&typeof row==='object'&&!Array.isArray(row)?[]:[{
  path:'intent.requirements.'+index,expected_type:'object',received_type:row===null?'null':Array.isArray(row)?'array':typeof row,
  actual_value:row,reason:'动作要求必须是包含 predicate 的结构化对象',
  allowed_fix:'按本轮原话将每项写成 {origin:"user_explicit",predicate,parts 或 tasks,以及必要参数}；定性创作目标用 {predicate:"design_intent",label:"创作目标"}。保留全部明确要求。'
 }]);
 const planDiagnostics=metadata?.bailianPreflight&&c.plan?.operation==='create'?require('./r15-bailian-create.cjs').diagnose(c.plan):[];
 const diagnostics=[...invalidRequirements,...planDiagnostics];
 if(diagnostics.length)P.fail('FORMAT','动作草稿的要求或参数需要修正',{stage:'semantic-contract',diagnostics});
 if(metadata){
  normalizeDraftPresentation(c,intent,metadata.normalization);
  bindEyeDirectionValues(intent.requirements,metadata.normalization);
  bindDraftGazeAndDesign(intent,metadata.text,metadata.normalization);
  bindEyeSubjects(intent.requirements,metadata.normalization);
  bindZeroTravelHolds(c.plan,intent,metadata.normalization);
  bindPostMotionPause(c.plan,intent,metadata.normalization);
  bindDraftTaskStarts(c.plan,intent,metadata.normalization);
  solveInitialDirectedMoves(c.plan,intent,metadata.normalization,metadata);
  if(metadata.visibleAmplitude&&c.plan?.operation==='create')
   require('./r15-motion-amplitude.cjs').bindHead(c.plan,intent,metadata.amplitudeText,metadata.normalization);
 }
 if(metadata?.programRequirements)metadata.transaction.resolveEchoes(intent,c.plan?.operation==='modify'?parent:null,metadata.normalization);
 if(metadata?.scopedEyeEdits&&c.plan?.operation==='modify')
  eyePolicy.normalizePreservation(intent.requirements,c.plan.edits||[],metadata.normalization);
 const declared=metadata?metadata.transaction.canonicalize(intent,metadata.normalization,
  {defaultParts:metadata.requirementParts}):[],requirements=intent.requirements;
 const before=metadata?structuredClone(intent.superseded_requirements||[]):null;
 for(const [i,r]of requirements.entries())if(!r.id)r.id='request_'+(i+1);
 const previous=parent?.r12Plan;
 if(!metadata?.programRequirements)for(const r of requirements)if(r.origin!=='inherited'&&previous?.semantic_contract?.requirements.some(o=>o.id===r.id&&V.hash(o)!==V.hash(r)))r.id='current_'+V.hash({quote:r.quote,predicate:r.predicate,parts:r.parts}).slice(0,12);
 const modify=c.plan?.operation==='modify',old=previous?.semantic_contract?.requirements||[],superseded=structuredClone(intent.superseded_requirements||[]);
 if(modify&&metadata?.roundTripEdits)require('./r15-count-transaction.cjs').bindAbsoluteTaskRefs(c.plan,requirements,parent,metadata.normalization);
 // A typed, explicitly requested edit replaces its corresponding old numeric
 // requirement. Other locks and all untouched requirements remain inherited.
 if(modify&&!metadata?.requirementRevision)for(const e of c.plan.edits||[]){if(!['cycles_add','cycles_set','hold_after','tempo','amplitude'].includes(e.kind))continue;if(e.kind==='tempo'&&require('./r15-channel-tempo.cjs').domain(e.target,previous)==='eyes')continue;const ts=e.target?P.select(previous.tasks,e.target):previous.tasks,ids=ts.flatMap(t=>[t.id,t.name,t.group_name]),replacement={cycles_add:['cycles','cycles_delta'],cycles_set:['cycles','cycles'],hold_after:['hold','hold'],tempo:['tempo_slower','tempo_faster'],amplitude:['amplitude_smaller','amplitude_larger']}[e.kind];if(!replacement)continue;for(const r of old){if(!(r.tasks||[]).some(id=>ids.includes(id)))continue;const relevant=e.kind==='cycles_add'||e.kind==='cycles_set'?r.predicate==='cycles':e.kind==='hold_after'?r.predicate==='hold':e.kind==='tempo'?['tempo_slower','tempo_faster'].includes(r.predicate):['amplitude_smaller','amplitude_larger'].includes(r.predicate);if(relevant&&requirements.some(n=>n.origin!=='system_design'&&replacement.includes(n.predicate)&&(n.tasks||[]).some(id=>ids.includes(id))))if(!superseded.some(x=>x.id===r.id))superseded.push({id:r.id,quote:e.quote,reason:'Confirmed typed edit replaces this prior value; all other parent requirements remain.'});}}
 if(modify&&metadata?.relativeTransactions){
  const relative=require('./r15-count-transaction.cjs');
  relative.bind(c.plan,requirements,parent,metadata.text,metadata.normalization,superseded,{modelIntent:metadata.modelIntent});
  if(c.plan.edits?.some(e=>e.kind==='cycles_add'))relative.removeExactEyeEchoes(c.plan,requirements,parent,metadata.normalization);
 }
 if(modify&&metadata?.timedEyeEdits)require('./r15-draft-bindings.cjs').bindEditedEvents(c.plan,requirements,previous,metadata.normalization,
  {delta:metadata.eyeEditDelta,allowMixed:metadata.mixedEyeEdits,bindAbsolute:metadata.scopedEyeEdits,
   measureSlot:metadata.eyeMeasureSlot,distinctEvents:metadata.directEdits,implicitStart:metadata.bindImplicitEyeStart,
   normalizeDirection:metadata.normalizeEditedEyeDirection});
 if(modify&&metadata?.blinkReassignment)eyePolicy.reassignBlink(c.plan,requirements,previous,metadata.text,superseded,metadata.normalization);
 if(modify&&eyePolicy)eyePolicy.inherit(requirements,old,superseded,c.plan.edits||[],metadata?.eyeEditDelta?metadata.normalization:[],
  {compactEyeDraft:metadata?.compactEyeDraft});
 else if(modify&&c.plan.edits?.some(e=>e.kind==='replace_eyes'))for(const r of old){if(!r.parts?.some(p=>p.includes('eye'))||!['blink_count','open','eye_direction','final_state'].includes(r.predicate))continue;const replacement=requirements.find(n=>n.origin!=='inherited'&&n.origin!=='system_design'&&n.parts?.some(p=>r.parts.includes(p)||p==='eyes'||r.parts.includes('eyes'))&&['blink_count','open','eye_direction'].includes(n.predicate));if(replacement&&!superseded.some(x=>x.id===r.id))superseded.push({id:r.id,quote:replacement.quote,reason:'The current explicit logical-eye replacement supersedes this prior eye requirement; body requirements are unchanged.'});}
 if(modify&&metadata?.unifiedBindings&&!metadata.requirementRevision)
  metadata.transaction.terminalReplacements(requirements,old,superseded,c.plan.edits||[],previous);
 const edits=c.plan.edits||[];
 const eyeOnly=metadata?.eyeTail&&modify&&edits.length>0&&edits.every(e=>
  ['replace_eyes','append_eyes'].includes(e.kind)||e.kind==='tempo'&&require('./r15-channel-tempo.cjs').domain(e.target,previous)==='eyes');
 const authorizedMotion=modify&&metadata?.scopedMotionEdits?
  metadata.transaction.authorizedMotionEdits(requirements,edits,previous,metadata.text):new Set();
 const armReassignment=modify&&metadata?.armReassignment&&metadata.transaction.reassignArm(requirements,edits,previous,metadata.text,superseded,metadata.normalization,
  {typedDirection:metadata.armReassignmentDirection});
 if(armReassignment)authorizedMotion.add(armReassignment);
 const changedBody=new Set([...authorizedMotion].map(e=>e.task.part));
 const retainedParts=modify&&metadata?.scopedEyeEdits?
  eyePolicy.narrowStationary(requirements,old,superseded,edits,metadata.text,metadata.normalization,changedBody):new Map();
 const retainedScopes=modify&&parent&&metadata?.requirementRevision?
  require('./r15-requirement-revisions.cjs').revise(c.plan,requirements,parent,metadata.text,superseded,metadata.normalization,
   {eyeHoldEdits:metadata.eyeHoldEdits}):new Map();
 if(metadata)metadata.transaction.finish({before,derived:superseded,declared,previous:old,text:metadata.text,log:metadata.normalization});
 if(modify){const removed=new Set(superseded.map(x=>x.id));for(const r of old)if(!transactionOnly.has(r.predicate)&&!require('./r15-arrival-target.cjs').isParentAngleChange(r)&&!removed.has(r.id)&&(metadata?.programRequirements||!requirements.some(n=>n.id===r.id)))requirements.push({...structuredClone(r),...(retainedParts.has(r.id)?{parts:retainedParts.get(r.id)}:{}),...retainedScopes.get(r.id),origin:'inherited',parent_version_id:parent.record.plan_version.version_id});}
 if(!intent.allowed_changes){
  const explicit=requirements.filter(r=>r.origin!=='inherited'&&r.origin!=='system_design'),bodyParts=new Set(explicit.flatMap(r=>r.parts||[]).filter(p=>['left_arm','right_arm','head'].includes(p))),eye=explicit.some(r=>(r.parts||[]).some(p=>p.includes('eye'))),fields=new Set();
  const mapping={tempo_slower:['tempo'],tempo_faster:['tempo'],amplitude_smaller:['amplitude'],amplitude_larger:['amplitude'],cycles:['cycles'],cycles_delta:['cycles'],hold:['hold_s'],starts_at:['start'],before:['start'],parallel:['start'],final_state:['end'],moves:['replace_task'],direction:['replace_task'],target:['replace_task'],arm_elevation:['replace_task','add_task'],arrival_target:['replace_task','add_task'],design_intent:['add_task','remove_task','replace_task','start']};
  if(metadata?.requirementRevision)mapping.moving_duration=['replace_task'];
  for(const r of explicit)for(const f of mapping[r.predicate]||[])fields.add(f);
  const additions=edits.filter(e=>e.kind==='add_task');
  if(additions.length&&additions.every(e=>authorizedMotion.has(e)))fields.add('add_task');
  if(metadata?.nearHead&&explicit.some(r=>['cycles','moves'].includes(r.predicate)&&
   c.plan.edits?.some(e=>e.kind==='add_task'&&e.task?.tool==='near_head'&&r.parts?.includes(e.task.part)&&
    (!r.tasks?.length||r.tasks.includes(e.task.name)))))fields.add('add_task');
  const bodyProtected=explicit.some(r=>r.predicate==='preserve_body'&&['left_arm','right_arm','head'].every(p=>r.parts.includes(p))),eyeProtected=eyePolicy?eyePolicy.protectedSides(explicit).length===2:explicit.some(r=>r.predicate==='preserve_eyes'),taskIds=modify?previous.tasks.filter(t=>bodyParts.has(t.part)&&!explicit.some(r=>r.predicate==='preserve_body'&&r.parts.includes(t.part))).map(t=>t.id):[];
  intent.allowed_changes={body:!modify?'design':bodyProtected||!bodyParts.size?'preserve':'selected',eyes:!modify?'design':eyeProtected||!eye?'preserve':'selected',task_ids:taskIds,fields:[...fields],preserve_duration:modify&&(!metadata?.linkedPreservation&&bodyProtected&&!eyeOnly||explicit.some(r=>r.predicate==='preserve_duration'))};
 }
 if((eyeOnly||modify&&metadata?.linkedPreservation)&&intent.allowed_changes.preserve_duration&&!requirements.some(r=>r.origin!=='system_design'&&['preserve_duration','total_duration'].includes(r.predicate))){
  metadata.normalization.push({rule:metadata.linkedPreservation?'r15-explicit-playback-lock-1':'r15-eye-static-tail-1',
   field:'edit_scope.preserve_duration',before:true,after:false,
   reason:metadata.linkedPreservation?'Motion preservation and explicit duration protection are separate.':'Body preservation and explicit duration protection are separate.'});
  intent.allowed_changes.preserve_duration=false;
 }
 if(metadata&&modify&&requirements.some(r=>r.origin==='user_explicit'&&r.predicate==='preserve_duration'))intent.allowed_changes.preserve_duration=true;
 intent.superseded_requirements=superseded;c.intent=intent;if(c.task_relation==='new_commission')c.task_relation='new';return adapt(c,parent);
}
module.exports={transactionOnly,actions,terminal,verifyTerminal,PROMPT,DELIVERY_PROMPT,adapt,deliveryAdapt,guide,deliveryGuide};
