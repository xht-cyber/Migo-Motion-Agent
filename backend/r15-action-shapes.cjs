'use strict';

const {isDeepStrictEqual:equal}=require('node:util');
const Events=require('./r15-events.cjs');
const Comp=require('./r12-compile.cjs');
const ME=require('./r15-measurement.cjs');
const arms=Object.keys(Comp.axes).filter(p=>p.endsWith('_arm'));
const directions=Object.keys(ME.PHYSICAL).filter(d=>!['left','right'].includes(d));
const regions=['head_side','waist_side'];
const tools={
 move:{required:['pose'],forbid:['points','region','excursion','continues'],round_trip:{parameters:['round_trip','cycles'],meaning:'Move from the actual entering pose to pose, then return to the entering pose for each whole cycle.'}},
 oscillate:{required:['pose','excursion','cycles'],forbid:['points','region','continues'],round_trip:{
  required:['excursion','cycles','duration_s'],omit:['pose'],meaning:'Alternate across both extremes around the actual entering pose, cross the center in motion, then finish at the entering pose.'}},
 sequence:{required:['points'],forbid:['pose','region','excursion','cycles','continues']},
 region:{required:['region'],forbid:['pose','points','excursion','continues']},
 nod:{required:['cycles'],forbid:['points','region','excursion','continues','round_trip']},
 near_head:{required:['cycles'],forbid:['pose','points','region','excursion','continues','round_trip','amplitude']},
 hold:{required:[],forbid:['pose','points','region','excursion','cycles','continues']},
 continue:{required:['continues','start','duration_s'],forbid:['pose','points','region','excursion','cycles','hold_s']}
};
const Expression=require('./eye-expression.cjs');
const eyeEvents={
 blink:{required:[],forbid:['direction','move_s','hold_s','hold_until','state']},
 gaze:{required:['direction'],forbid:['cycles','timing','state']},
 hold:{required:[],forbid:['cycles','timing','state']}
};
const axisMap=Object.fromEntries(Object.entries(Comp.axes).map(([part,axes])=>[part,Object.keys(axes)]));
const taskEntries=c=>[
 ...list(c?.tasks).map((t,i)=>[t,'tasks.'+i]),
 ...list(c?.edits).flatMap((e,i)=>e?.task?[[e.task,'edits.'+i+'.task']]:[])
];
const eyeEntries=c=>[
 ...list(c?.eyes).map((e,i)=>[e,'eyes.'+i]),
 ...list(c?.edits).flatMap((e,i)=>list(e?.eyes).map((eye,j)=>[eye,'edits.'+i+'.eyes.'+j]))
];
const list=x=>Array.isArray(x)?x:[];
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const empty=x=>x===undefined||x===null||object(x)&&!Object.keys(x).length||Array.isArray(x)&&!x.length;
const legalAxes=p=>axisMap[p==='arms'?arms[0]:p]||[];
const bodyEvents=['start','end',...Events.KINDS.filter(e=>!['return_start','return_end','group_end'].includes(e))];
const compactMoveFields=new Set([
 'name','part','pose','duration_s','hold_s','start','round_trip','cycles',
 'amplitude','tempo','quote','source_turn_id','requirement_ids'
]);

function bindMoveWrapper(task,path,log){
 if(!object(task?.move)||task.tool!==undefined&&task.tool!=='move')return;
 const inner=Object.entries(task.move);
 if(!inner.length||!inner.every(([field,value])=>compactMoveFields.has(field)&&
    (!Object.hasOwn(task,field)||equal(task[field],value))))return;
 for(const [field,value] of inner)task[field]=value;
 delete task.move;
 task.tool='move';
 log.push({rule:'compact-move-wrapper-1',path:path+'.move',fields:inner.map(([field])=>field),semantic_change:false});
}

function bindCompactMove(task,path,log,{wrapped=false}={}){
 if(wrapped&&object(task)){
  bindMoveWrapper(task,path,log);
  if(task.part==='both_arms'&&!Object.hasOwn(task,'move')&&object(task.pose)&&
     (task.tool===undefined||task.tool==='move')){
   task.part='arms';
   log.push({rule:'compact-bilateral-part-alias-1',path:path+'.part',before:'both_arms',after:'arms',semantic_change:false});
  }
 }
 if(!object(task)||Object.hasOwn(task,'tool')||!Object.keys(task).every(key=>compactMoveFields.has(key))||
    typeof task.name!=='string'||!task.name.trim()||!Number.isFinite(task.duration_s)||task.duration_s<=0||
    !object(task.pose)||!Object.keys(task.pose).length)return;
 const axes=legalAxes(task.part);
 if(!Object.entries(task.pose).every(([axis,value])=>axes.includes(axis)&&Number.isFinite(value)))return;
 if(task.round_trip===true?!Number.isInteger(task.cycles)||task.cycles<1:task.cycles!==undefined)return;
 task.tool='move';
 log.push({rule:'compact-pose-is-move-1',path:path+'.tool',task:task.name,after:'move',semantic_change:false});
}

function bindQuickActions(plan,log){
 if(!Array.isArray(plan.tasks)||plan.eyes!==undefined&&!Array.isArray(plan.eyes))return;
 const canonical=require('./r15-contract.cjs').schema({eventPolicy:Events.POLICY,eyeExpressions:true}).properties.eyes.items.properties;
 const legacyEyes=plan.eyes||[],moved=[];
 plan.tasks=plan.tasks.filter((task,index)=>{
  if(!object(task)||!canonical.side.enum.includes(task.side))return true;
  if(task.part!==undefined&&task.part!=='eyes')return true;
  const kind=task.kind===undefined?task.tool:task.kind;
  if(!canonical.kind.enum.includes(kind)||task.tool!==undefined&&task.tool!==kind||
     !Object.keys(task).every(field=>field==='part'||field==='tool'||Object.hasOwn(canonical,field)))return true;
  const {part,tool,...eye}=task;
  eye.kind=kind;
  const sameName=legacyEyes.filter(e=>e&&typeof eye.name==='string'&&e.name===eye.name);
  if(sameName.length&&(sameName.length!==1||!equal(sameName[0],eye)))return true;
  if(!sameName.length)moved.push(eye);
  log.push({rule:'compact-eye-action-lane-1',path:'plan.tasks.'+index,name:eye.name,kind,
   after:'plan.eyes',identical_copy:!!sameName.length,semantic_change:false});
  return false;
 });
 if(moved.length)plan.eyes=[...legacyEyes,...moved];
}

function describe({defaultCycleDuration=false,nearHead=false,eyeExpressions=false}={}){
 const taskTools={...tools};
 if(!nearHead)delete taskTools.near_head;
 return {axes_by_part:{...axisMap,arms:legalAxes('arms')},physical_arm_directions:directions,
  task_parameters:defaultCycleDuration?{...taskTools,oscillate:{...tools.oscillate,round_trip:{
   ...tools.oscillate.round_trip,required:['excursion','cycles']}}}:taskTools,eye_event_parameters:eyeExpressions?{...eyeEvents,...Object.fromEntries(Expression.kinds.map(kind=>[kind,{required:['level'],forbid:['direction','cycles','timing']}]))}:eyeEvents,body_task_events:bodyEvents,
  region_targets:regions,eye_trigger_events:['start','end','motion_start','arrival','motion_end','hold_start','hold_end']};
}

function guidance({defaultCycleDuration=false}={}){
 const head=legalAxes('head').join('/'),arm=legalAxes('arms').join('/');
 return [
  '手臂 pose、excursion 和 sequence 的各点只用 '+arm+'，头部 pose 用 '+head+'。excursion 是按轴的对象。不要把头部轴混入手臂。',
  '点头或原位往返用 move 加 round_trip:true 与 cycles。每次从实际起态到模型设计的 pose 再回到起态，无额外的摆动入位和半程。头部点头的 pose 只需要俯仰轴 pitch。',
  '左右摇头、围绕起姿向两侧交替摆动用 oscillate、round_trip:true、excursion、cycles'+(defaultCycleDuration?'':'、duration_s')+'，省略 pose。摇头用 excursion.yaw；摆臂用对应手臂的 upper 或 lower。一次包含两侧极点，过中线不停顿，最后回到实际起姿。若明确要求先举臂再挥，把举臂作为前一动作，挥动以举臂到位姿态为中心。单侧伸出再收回仍用 move 的 round_trip。',
  '上抬、外展是手部实测方向。提交 direction 要求，geometry 用实际侧别和对应任务名求姿态。已知腰侧或头侧目标用 region。双臂只有相同关节目标才用 part:arms，否则各写一条。',
  '绝对启动写 start.at_s。相对启动写 start:{after,event,offset_s}。duration_s 是主体运动时长，hold_s 是到位后的定长停留。保持末态用 end:hold 和 final_state，不编造停留秒数。用 end:standby 和 return_together 表达同步开始回位。',
  '眼睑持续睁开用 open 要求。blink 是眨眼事件，用 cycles。gaze 是视线，填写 direction。实际静止期间的完整眨眼可用 blink_count 的 scope:{kind:"hold_window"} 和 tasks:[负责保持的身体任务名]；触发选实际身体 hold_start 或专门 hold 任务的 motion_start。'
 ].join('\n');
}

function normalize(candidate,log,{bilateralGeometry=false}={}){
 const note=(rule,path,before,after)=>log.push({rule,path,before,after,semantic_change:false});
 for(const [t,path] of taskEntries(candidate)){
  if(t?.tool!=='region'||!arms.includes(t.part))continue;
  const region=regions.find(r=>t.region===t.part.split('_')[0]+'_'+r);
  if(!region)continue;
  const before=t.region;
  t.region=region;
  note('r15-same-side-region-alias-1',path+'.region',before,region);
 }
 for(const [eye,path] of eyeEntries(candidate)){
  if(bilateralGeometry&&['gaze','hold'].includes(eye?.kind)&&eye.direction==='front'){
   eye.direction='center';
   note('r15-forward-eye-center-alias-1',path+'.direction','front','center');
  }
  if(eye?.kind!=='blink'||!Number.isInteger(eye.blink_count)||eye.blink_count<1||eye.blink_count>20||
     eye.cycles!==undefined&&eye.cycles!==eye.blink_count)continue;
  const before={blink_count:eye.blink_count,cycles:eye.cycles??null};
  eye.cycles=eye.blink_count;
  delete eye.blink_count;
  note('r15-blink-count-parameter-alias-1',path,before,{cycles:eye.cycles});
 }
 for(const [i,r] of list(candidate.intent_contract?.requirements).entries()){
  if(!r||r.origin==='inherited')continue;
  const path='intent_contract.requirements.'+i;
  if(bilateralGeometry&&r.predicate==='arrival_target'&&r.endpoint?.kind==='direction'&&r.endpoint.direction==='front'&&
     list(r.parts).length&&r.parts.every(part=>['head','eyes','left_eye','right_eye'].includes(part))){
   r.endpoint.direction='center';
   note('r15-forward-endpoint-center-alias-1',path+'.endpoint.direction','front','center');
  }
  if(r.predicate==='blink_count'&&Number.isInteger(r.value)&&r.value>=0&&r.unit===undefined){
   r.unit='count';note('r15-intrinsic-blink-count-unit-1',path+'.unit',null,'count');
  }
  if(!object(r.scope)||!bilateralGeometry&&!['continues_after','return_together'].includes(r.predicate))continue;
  if(r.scope.kind===undefined&&Object.keys(r.scope).every(k=>['from','to'].includes(k))&&
     (r.scope.from!==undefined&&r.scope.to!==undefined||r.predicate==='return_together'&&r.scope.from!==undefined)){
   r.scope.kind='interval';note('r15-explicit-scope-interval-alias-1',path+'.scope.kind',null,'interval');
  }
  if(r.scope.kind!=='interval')continue;
  for(const key of ['from','to'])if(Number.isFinite(r.scope[key])&&r.scope[key]>=0&&r.scope[key]<=120){
   const before=r.scope[key];
   r.scope[key]={at_s:before};note('r15-absolute-scope-endpoint-alias-1',path+'.scope.'+key,before,r.scope[key]);
  }
 }
}

function diagnose(candidate,{bilateralGeometry=false}={}){
 const issues=[];
 const add=(path,owner,message,extra)=>issues.push({path,message,code:'TOOL',task_name:owner?.name,part:owner?.part,...extra});
 const taskList=list(candidate.tasks);
 for(const [t,path] of taskEntries(candidate)){
  if(!object(t))continue;
  const spec=tools[t.tool],axes=legalAxes(t.part);
  if(!spec)continue;
  if(t.tool==='move'&&t.round_trip!==true&&t.cycles!==undefined)add(path+'.cycles',t,'普通到位只移动一次；指定完整往返用 round_trip:true。',{actual_value:t.cycles});
  if(t.round_trip===true&&(!['move','oscillate'].includes(t.tool)||!Number.isInteger(t.cycles)))add(path+'.round_trip',t,'从实际起态往返需要 move 或 oscillate，以及整数 cycles。',{actual_value:t.round_trip});
  if(t.tool==='oscillate'&&t.round_trip===true&&(t.pose!==undefined||!Number.isFinite(t.duration_s)))
   add(path+'.round_trip',t,'起态居中的交替摆动需要 duration_s 并省略 pose。');
  const required=t.tool==='continue'?spec.required:spec.required.filter(k=>k!=='pose'&&k!=='excursion');
  for(const field of required)if(empty(t[field]))add(path+'.'+field,t,'动作工具缺少有效参数。',{
   tool:t.tool,expected:[field],allowed_fix:'Supply the named parameter for this tool. Preserve the user goal and timing.'});
  for(const field of spec.forbid)if(t[field]!==undefined)add(path+'.'+field,t,'当前工具不会执行此参数。',{
   tool:t.tool,actual_value:t[field],allowed_fix:field==='region'?'Use tool:region for a supported physical region and preserve the target and timing. A numeric pose is a separate target.':'Use the tool matching the original intent. Do not silently discard an executable parameter.'});
  if(t.tool==='region'&&(!axes.length||![...arms,'arms'].includes(t.part)))add(path+'.part',t,'区域目标需要明确的手臂。',{allowed_values:arms,actual_value:t.part});
  if(t.tool==='near_head'&&!arms.includes(t.part))add(path+'.part',t,'头侧示意动作需要明确一只手。',{allowed_values:arms,actual_value:t.part});
  if(t.tool==='region'&&typeof t.region==='string'&&!regions.includes(t.region))add(path+'.region',t,'区域的侧别和动作部位冲突。',{
   actual_value:t.region,allowed_values:regions,allowed_fix:'Use the physical region on the requested arm. Do not switch the arm or discard a different explicit target.'});
  if(t.start&&Number.isFinite(t.start.at_s)&&(t.start.after||t.start.event))add(path+'.start',t,'同一个启动声明不能同时使用绝对时间和事件依赖。',{
   code:'TIME',actual_value:t.start,allowed_fix:'Choose the original supported origin: start.at_s, or start.after/event/offset_s. Preserve every explicit time lock.'});
  const poses=[['pose',t.pose],['excursion',t.excursion],...list(t.points).map((point,i)=>['points.'+i+'.pose',point?.pose])];
  for(const [field,pose] of poses)if(object(pose)&&axes.length)for(const [axis,value] of Object.entries(pose)){
   if(!axes.includes(axis))add(path+'.'+field+'.'+axis,t,'目标轴不属于所选部位。',{
    reason:'unsupported_axis',actual_value:axis,allowed_axes:axes,allowed_values:axes,
    allowed_fix:'Use the listed axes for this part. For a physical arm direction, keep the direction requirement and use geometry with this task and its real start.'});
   else if(Number.isFinite(value)&&(value<(axis==='lift'?0:-1)||value>1))add(path+'.'+field+'.'+axis,t,'单位化轴参数超出该轴的执行范围。',{
    code:'TOOL',actual_value:value,minimum:axis==='lift'?0:-1,maximum:1,allowed_fix:'Choose a legal unlocked design value, preserving the original target and timing.'});
  }
 }
 for(const [e,path] of eyeEntries(candidate)){
  if(!object(e))continue;
  const expression=Expression.isExpression(e.kind);
  const spec=expression?{required:['level'],forbid:['direction','cycles','timing']}:eyeEvents[e.kind];
  if(!spec)continue;
  if(!expression&&e.level!==undefined)add(path+'.level',e,'开度或笑眼强度必须使用对应眼部事件。',{code:'FORMAT',actual_value:e.level});
  for(const field of spec.required)if(empty(e[field]))add(path+'.'+field,e,expression?'眼睑或笑眼事件需要明确强度。':'视线需要明确方向。',{code:'FORMAT',expected:expression?'normalized level 0–1':'gaze direction'});
  for(const field of spec.forbid)if(e[field]!==undefined)add(path+'.'+field,e,'该字段不适用于当前眼部事件。',{
   code:'FORMAT',actual_value:e[field],allowed_fix:field==='state'?'Represent continuous eyelid openness with an open requirement. Keep any real gaze separately with direction, and any blink separately with cycles.':
    'Use blink for a transient closure and gaze for a directional look. Keep actual timing and preserve the other channels.'});
  for(const field of ['at','hold_until'])if(e[field]?.at_s!==undefined&&(e[field].task||e[field].event))add(path+'.'+field,e,'同一个眼部锚点不能同时声明绝对时间和事件。',{code:'TIME',actual_value:e[field]});
 }
 for(const [i,r] of list(candidate.intent_contract?.requirements).entries()){
  if(r?.scope?.kind!=='hold_window'||r.origin==='inherited')continue;
  const refs=list(r.tasks),matches=refs.map(name=>taskList.filter(t=>t?.name===name));
  const stationary=bilateralGeometry&&r.predicate==='stationary'&&list(r.parts).length&&
   r.parts.every(part=>Object.hasOwn(Comp.axes,part));
  if(candidate.operation!=='create'||!stationary&&r.predicate!=='blink_count'||r.scope.from!==undefined||r.scope.to!==undefined||!refs.length||
     matches.some(m=>m.length!==1||!Object.hasOwn(Comp.axes,m[0].part)&&m[0].part!=='arms'))
   add('intent_contract.requirements.'+i+'.scope',null,'保持窗口需要引用明确的新建身体保持任务。',{
    code:'REFERENCE',actual_value:r.scope,allowed_values:taskList.map(t=>t?.name).filter(Boolean),
    allowed_fix:`Use hold_window on ${bilateralGeometry?'blink_count or body stationary':'blink_count'} and list the actual body task names in tasks. Other timing stays in the original facts.`});
 }
 return issues;
}

module.exports={arms,directions,regions,describe,guidance,normalize,diagnose,legalAxes,bindCompactMove,bindQuickActions};
