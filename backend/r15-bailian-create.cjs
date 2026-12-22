'use strict';

const {isDeepStrictEqual:equal}=require('node:util');
const Events=require('./r15-events.cjs');
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const own=(x,k)=>Object.hasOwn(x,k);
const eyeSide={eyes:'both',left_eye:'left',right_eye:'right'};

function unwrap(task,types,fields,typeField){
 if(!object(task))return task;
 const shapes=types.filter(type=>own(task,type)&&object(task[type]));
 if(shapes.length!==1)return task;
 const [type]=shapes;
 if(own(task,typeField)&&task[typeField]!==type)return task;
 const nested=Object.entries(task[type]);
 if(!nested.length||nested.some(([key,value])=>key===typeField||!own(fields,key)||
    own(task,key)&&!equal(task[key],value)))return task;
 const next={...task,...task[type],[typeField]:type};
 delete next[type];
 return next;
}

function eyeEvent(raw,eyeFields,{solver=false}={}){
 if(!object(raw))return null;
 if(raw.part!==undefined&&!own(eyeSide,raw.part))return null;
 const kinds=eyeFields.kind.enum;
 const kind=raw.kind===undefined?raw.tool:raw.kind;
 if(raw.tool!==undefined&&raw.tool!==kind)return null;
 const candidate=unwrap(kind===undefined?raw:{...raw,kind},kinds,eyeFields,'kind');
 const {part,tool,...event}=candidate;
 if(solver&&event.kind==='gaze'){
  if(event.direction==='forward')event.direction='center';
  if(event.duration_s!==undefined&&Number.isFinite(event.duration_s)&&
     (event.move_s===undefined||event.move_s===event.duration_s)){
   event.move_s=event.duration_s;
   delete event.duration_s;
  }
 }
 const side=part===undefined?undefined:eyeSide[part];
 if(side!==undefined&&event.side!==undefined&&event.side!==side)return null;
 if(event.side===undefined)event.side=side;
 const identifiable=event.kind==='hold'?
  raw.kind==='hold'||raw.part!==undefined||raw.side!==undefined: true;
 if(!identifiable||!kinds.includes(event.kind)||!eyeFields.side.enum.includes(event.side)||
    !Object.keys(event).every(field=>own(eyeFields,field)))return null;
 return event;
}

function bind(plan,log,options){
 if(!Array.isArray(plan.tasks)&&!Array.isArray(plan.eyes))return;
 if(plan.eyes!==undefined&&!Array.isArray(plan.eyes))return;
 const {tasks,eyes}=require('./r15-contract.cjs').schema({eventPolicy:Events.POLICY,eyeExpressions:true,nearHead:true}).properties;
 const bodyFields=tasks.items.properties,eyeFields=eyes.items.properties;
 const originalEyes=(plan.eyes||[]).map((raw,index)=>{
  const eye=eyeEvent(raw,eyeFields,options);
  if(!eye||equal(raw,eye))return raw;
  log.push({rule:'bailian-eye-fields-1',path:'plan.eyes.'+index,name:eye.name,semantic_change:false});
  return eye;
 });
 const routed=[];
 if(Array.isArray(plan.tasks))plan.tasks=plan.tasks.flatMap((raw,index)=>{
  const path='plan.tasks.'+index;
  const eye=eyeEvent(raw,eyeFields,options);
  if(eye){
   const sameName=originalEyes.filter(row=>row&&typeof eye.name==='string'&&row.name===eye.name);
   if(sameName.length&&(sameName.length!==1||!equal(sameName[0],eye)))return [raw];
   if(!sameName.length)routed.push(eye);
   log.push({rule:'bailian-eye-action-lane-1',path,name:eye.name,kind:eye.kind,identical_copy:!!sameName.length,semantic_change:false});
   return [];
  }
  const task=unwrap(raw,bodyFields.tool.enum,bodyFields,'tool');
  if(object(task)&&task.part==='both_arms'&&(bodyFields.tool.enum.includes(task.tool)||task.tool===undefined&&object(task.pose))){
   if(task===raw){
    log.push({rule:'bailian-bilateral-part-1',path:path+'.part',before:'both_arms',after:'arms',semantic_change:false});
    return [{...task,part:'arms'}];
   }
   task.part='arms';
  }
  if(task!==raw)log.push({rule:'bailian-body-tool-fields-1',path,name:task.name,tool:task.tool,semantic_change:false});
  return [task];
 });
 if(plan.eyes!==undefined||routed.length)plan.eyes=[...originalEyes,...routed];
}

const rows=value=>Array.isArray(value)?value:[];
const timeline=plan=>[
 ...rows(plan.tasks).map((task,index)=>({task,path:'plan.tasks.'+index,body:true})),
 ...rows(plan.eyes).map((task,index)=>({task,path:'plan.eyes.'+index,body:false}))
];

function bindTiming(plan,log){
 for(const {task,path,body} of timeline(plan)){
  if(!object(task))continue;
  if(body&&object(task.starts_at)){
   const start=task.starts_at;
   if(typeof start.task==='string'&&start.task.trim()&&typeof start.event==='string'&&
      Object.keys(start).every(key=>['task','event','offset_s'].includes(key))&&
      (start.offset_s===undefined||Number.isFinite(start.offset_s))){
    const canonical={after:start.task,event:start.event==='arrival_target'?'arrival':start.event,
     ...(start.offset_s===undefined?{}:{offset_s:start.offset_s})};
    if(task.start===undefined||equal(task.start,canonical)){
     task.start=canonical;
     delete task.starts_at;
     log.push({rule:'bailian-body-event-alias-1',path:path+'.start',before:structuredClone(start),after:canonical,semantic_change:false});
    }
   }
  }
  for(const field of body?['start']:['at','hold_until']){
   if(!object(task[field])||task[field].event!=='arrival_target'||typeof (task[field].after??task[field].task)!=='string')continue;
   const before=structuredClone(task[field]);
   task[field].event='arrival';
   log.push({rule:'bailian-arrival-event-alias-1',path:path+'.'+field,before,after:structuredClone(task[field]),semantic_change:false});
  }
 }
}

function diagnose(plan){
 const {legalAxes}=require('./r15-action-shapes.cjs');
 const out=[];
 for(const {task,path,body} of timeline(plan)){
  if(!object(task))continue;
  const field=body?'start':'at',trigger=task[field],name=task.name;
  if(typeof name==='string'&&name&&(trigger?.after===name||trigger?.task===name))
   out.push({path:path+'.'+field,task_name:name,actual_value:trigger,reason:'动作启动不能依赖自身事件',
    allowed_fix:'用已存在的其他动作事件，或者原话允许的绝对启动秒数。保留实际先后关系。'});
  if(!body)continue;
  const axes=legalAxes(task.part);
  if(!axes.length)continue;
  for(const [key,values] of [['pose',task.pose],['excursion',task.excursion],...rows(task.points).map((point,index)=>['points.'+index+'.pose',point?.pose])])
   if(object(values))for(const [axis,value] of Object.entries(values))
    if(!axes.includes(axis)||!Number.isFinite(value))
     out.push({path:path+'.'+key+'.'+axis,task_name:name,part:task.part,actual_value:value,allowed_axes:axes,
      reason:axes.includes(axis)?'关节值必须是数字':'此字段不是相应部位的关节轴',
      allowed_fix:'只给所列轴的数值。物理方向应写为可实测的方向要求，手部姿态不确定时调用 geometry。'});
 }
 return out;
}

const guide=[
 '新建动作的身体和眼部都可放在 plan.tasks 中，每项只写一次。身体用 part、tool、pose 或工具对应的参数；眼部用 side、kind、at。字段直接写在该项里。',
 '身体部位 head、left_arm、right_arm、arms。手臂轴 upper/lower；头轴 yaw 左正、pitch 仰负、roll 左正、lift 为 0..1。每个轴值是数字。物理方向另写需求，由程序实测；需要区域目标可走 region/geometry。两臂姿势不同时分别写任务。',
 '到位用 move 和 pose，单次或多次返回用 round_trip:true 加整数 cycles；左右交替用 oscillate 和数值 excursion。分段姿势用 sequence/points。身体起时用 start，眼部触发用 at。所有时间用秒。',
 '眼部 side 为 left/right/both。gaze 用 direction；blink 用整数 cycles；eyelid 和 smile 用 level 0..1。比如 {"name":"右眼看右下","kind":"gaze","side":"right","direction":"right_down","at":{"task":"turn","event":"arrival"}}。触发引用已定义的任务名。',
].join('\n');

const draftExample={
 action:'draft',task_relation:'new_commission',intent:{requirements:[
  {origin:'user_explicit',predicate:'arrival_target',parts:['head'],tasks:['turn'],endpoint:{kind:'angle_direction',axes:{heading:'negative'}}},
  {origin:'user_explicit',predicate:'hold',parts:['head'],tasks:['turn'],value:.5,unit:'seconds'},
  {origin:'user_explicit',predicate:'stationary',parts:['left_arm','right_arm','left_eye','right_eye']}
 ]},plan:{operation:'create',tasks:[{name:'turn',part:'head',tool:'move',pose:{yaw:-.25},duration_s:.6,hold_s:.5}],end:'standby'}
};
const firstDraftGuideFor=({solver=false}={})=>[
 '你是Migo动作助手。按用户原话自主设计未指定的细节并返回一个 JSON 对象。解释用 answer/text，缺少关键选择用 ask_user/text/reason，取消用 cancel/text。新建才能交 draft；需要几何求解或修改父版时可用 design/create 或 design/modify。',
 'intent.requirements 是对象数组。原话明确要求写 origin:"user_explicit"、predicate、parts 或绑定的 tasks，附必要的方向、数值、单位和时间关系。定性目标用 {predicate:"design_intent",label:"创作目标"}。程序绑定来源、ID；不要用字符串或条目摘要替代对象。',
 '格式示例（仅示范结构，当前动作依原话设计）：'+JSON.stringify(draftExample),
 guide,
 '方向和时序按实际轨迹验收。头部向右转 yaw 为负，左歪 roll 为正。人体方向不能充当 pose 的键。事件引用用 start/arrival/motion_end/hold_end；arrival_target 只用于验收。让具名眨眼的 motion_end 触发下一动作。'+
  (solver?'':'头、眼、臂一起回位时分别写回位动作，用同一个先前事件触发并核对实际启动。默认回待机。')
].join('\n');
const firstDraftGuide=firstDraftGuideFor();

const SEGMENT_GUIDE=[
 '方向要求的 tasks 必须引用实际动作名，由程序逐段检查。两次向外写两个明确的去程，不要把回位也纳入向外检查。手臂外开/抬高是手部物理目标，由程序根据该段真实起态求姿态，不能用更大的关节数值代表更向外。',
 '到位停留用同一 move 的 hold_s，再在需求写 hold 与秒数。先后衔接写 start:{after:"上一动作名",event:"hold_end"}；没有明确起时的同部位动作按数组顺序接续。没有 pose 的 oscillate 必须有数值 excursion，表示围绕当前姿势做完整往返。显式指定非居中的摆动用 pose。',
 '身体和眼睛一起回位时，最后一段视线用具名 gaze 和 hold_s。只提交去程及 {predicate:"return_together",origin:"user_explicit",parts:[参与的身体部位和"eyes"],scope:{kind:"interval",from:{task:"末段视线名",event:"hold_end"}}}。程序用同一个视线保持结束事件启动实际待机回位和回正，勿重复写回位或用头部到位加估算秒数。没有共同回位要求时按用户指定的时序。',
 '风格或情绪只列 design_intent/label。自选的动作细节写在任务里，勿给这些细节自造新的类型和用户要求。眼部回正用 center；最初从零秒开始可用 at:{at_s:0}。'
].join('\n');

const SOLVER_GUIDE=[
 '手臂向外、向上用手部物理方向，每个去程要求引用它自己的动作名。若没有绑定，程序只会在对应关系唯一时按动作顺序绑定。实测方向失败时，手臂按该段的真实起姿求解；不要通过反复修改关节角猜方向。',
 '同部位续接引用前一段真实结束事件。到位停留用 move 的 hold_s。眼部与身体共同回位时，只提交去程，并用 return_together 指定参与部位和末段 gaze 的 hold_end；各部位共享该事件，别再单独估秒。默认回待机。',
 '单纯的情绪或风格创作用 design_intent/label 描述目标。自选的编排写进动作项，无需声明为用户的时间、次数或同步要求。保留用户真正说过的限制。'
].join('\n');

function targetedRepair(feedback){
 const evidence=feedback.actual_evidence||{};
 const actions=[];
 if(feedback.code==='R12_TOOL_CONFLICT'){
  const conflict=require('./r15-timeline-guidance.cjs').collisionRepair(evidence);
  if(conflict)actions.push({...conflict,recommendation:'如果后一段确实应在前一段之后开始，引用前一段 hold_end；到位后停再回位用一个 move/hold_s 和默认待机。保留用户指定的时间。'});
 }
 for(const d of evidence.diagnostics||[])if(d.path)actions.push({field:d.path,actual:d.actual_value??d.actual,
  expected:d.allowed_axes??d.allowed_values??d.allowed_fields??d.expected_type,
  ...(d.fields?{conflicts:d.fields,copy_path:d.copy_path}:{}),...(d.available_sources?{valid_event_sources:d.available_sources}:{}),
  correction:d.allowed_fix??d.message??d.reason});
 for(const check of evidence.checks||[]){
  const checks=check.actual?.conjuncts?.length?check.actual.conjuncts:[check];
  for(const row of checks){
   const tasks=row.actual?.parts?.flatMap(p=>p.compiled_windows||[])||[];
   if(row.predicate==='direction'&&row.status==='insufficient'&&tasks.length)actions.push({
    requirement_id:row.requirement_id,quote:row.quote,actual:tasks,
    correction:'只绑定原话指定的去程任务；每段方向单独填写真实任务名。查各段实测方向。需要改姿态时保留计时、次数及其他部位，按真实起态用 geometry。'
   });
   else if(row.predicate==='direction'&&row.status==='violated'&&row.measurement?.space==='hand_fk')actions.push({
    requirement_id:row.requirement_id,quote:row.quote,actual:row.actual,
    correction:'按该段真实开头用 geometry。若已经接近关节容许范围内的外侧极值，重新安排前一段未锁定的幅度，给下一段留出移动空间；选择后仍须保持每段方向与明确时序。'
   });
  }
 }
 if(actions.length)feedback.repair_actions=[...(feedback.repair_actions||[]),...actions].slice(0,12);
}

module.exports={bind,bindTiming,eyeEvent,diagnose,guide,firstDraftGuide,firstDraftGuideFor,draftExample,SEGMENT_GUIDE,SOLVER_GUIDE,targetedRepair};
