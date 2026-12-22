'use strict';

const {isDeepStrictEqual:equal}=require('node:util');
const RULE='draft-timing-from-named-events-1';
const GUIDE='时序只在身体 start 或眼部 at 写事件和秒数。程序从唯一的到位触发和完全相同的启动时钟补出先后与重叠检查，省略等义的 before 和 parallel。用户锁定某个启动时刻或延迟时，只补 {origin:"user_explicit",predicate:"starts_at",tasks:[任务名]}，无需重复偏移或区间。单部位的定时停留在动作写 hold_s，用户明确指定的秒数只在 requirements 写 {origin:"user_explicit",predicate:"hold",tasks:[任务名]}，秒数和到位窗口由程序补齐。若用户要求全部参与者到位后共同停固定秒数再回位，用 plan.return.hold_s 写秒数，return.at 引用最后到位任务的 hold_end；无须再给该动作写 hold_s 或另填共同 hold。期间保持、不同步的重叠或无法据此确定的要求仍保留。';
const list=value=>Array.isArray(value)?value:[];
const states=['gaze','eyelid','smile'];
const boundaries=['arrival','hold_end','motion_end','motion_start','start','end'];
const positive=value=>Number.isFinite(value)&&value>0&&value<=30;
const find=(nodes,name)=>typeof name==='string'&&nodes.filter(n=>n?.name===name).length===1?nodes.find(n=>n?.name===name):null;
const interval=name=>({kind:'interval',from:{task:name,event:'arrival'},to:{task:name,event:'hold_end'}});
const sameTasks=(a,b)=>equal([...new Set(list(a))].sort(),[...new Set(list(b))].sort());
const movingNode=node=>node&&
 (['head','left_arm','right_arm'].includes(node.part)&&!['hold','continue','return'].includes(node.tool)||
  ['left','right','both'].includes(node.side)&&[...states,'blink'].includes(node.kind));
const simpleHold=node=>node&&!node.round_trip&&
 (['head','left_arm','right_arm','arms'].includes(node.part)&&[undefined,'move','region','tilt'].includes(node.tool)||
  states.includes(node.kind)&&['left','right','both'].includes(node.side));

function bindCommonPause(plan,requirements,nodes,notes,fail,{trackReturn,sourceText}){
 const ending=plan.return;
 if(!ending||!Object.hasOwn(ending,'hold_s'))return;
 const {tasks,at,hold_s:seconds}=ending;
 const anchor=find(nodes,at?.task);
 const reject=details=>fail('FORMAT','共同停留要绑定一个最后到位的任务和唯一秒数。',{path:'plan.return.hold_s',
  allowed_fix:'Name the last-arriving participant in return.at with event hold_end and list all participants in return.tasks. Keep a single pause duration.',...details});
 if(!positive(seconds)||!Array.isArray(tasks)||tasks.length<(trackReturn?1:2)||new Set(tasks).size!==tasks.length||
    !tasks.includes(at?.task)||at.event!=='hold_end'||at.offset_s!==undefined&&at.offset_s!==0||!simpleHold(anchor)||
    tasks.some(name=>!simpleHold(find(nodes,name))))
  reject({actual:ending});
 if(anchor.hold_s!==undefined&&anchor.hold_s!==seconds)
  reject({task:anchor.name,actual:anchor.hold_s,expected:seconds});
 const echo=requirements.filter(r=>r?.predicate==='hold'&&sameTasks(r.tasks,tasks));
 if(echo.length>1||echo.some(r=>r.value!==undefined&&r.value!==seconds||r.unit!==undefined&&r.unit!=='seconds'||
   r.scope!==undefined&&!equal(r.scope,interval(anchor.name))))
  reject({actual:echo,expected_s:seconds});
 anchor.hold_s=seconds;
 const authoredSeconds=trackReturn?require('./r15-independent-acceptance.cjs').literals(sourceText)
  .filter(n=>n.unit==='seconds'&&/(?:停留|停顿|停住|停|保持|稳住|等)\s*(?:约|大约|足足)?\s*$/u.test(sourceText.slice(0,n.start))):null;
 const matchingSeconds=authoredSeconds?.some(n=>Math.abs(n.value-seconds)<1e-7);
 if(trackReturn&&echo.length===0&&!matchingSeconds&&authoredSeconds.some(n=>!requirements.some(
  r=>r?.predicate==='hold'&&r.origin==='user_explicit'&&r.value===n.value
 ))){
  reject({task:anchor.name,actual:seconds,source_seconds:authoredSeconds.map(n=>n.value)});
 }
 if(echo.length)Object.assign(echo[0],{value:seconds,unit:'seconds'});
 else if(!trackReturn||matchingSeconds)requirements.push({origin:'user_explicit',predicate:'hold',
  tasks:[...tasks],value:seconds,unit:'seconds',...(trackReturn&&tasks.length===1?{scope:interval(anchor.name)}:{})});
 delete ending.hold_s;
 notes.push({kind:'common_hold',task:anchor.name,tasks:[...tasks],hold_s:seconds});
}

function bindSinglePauses(requirements,nodes,notes,singleMove){
 for(const r of requirements){
  if(r?.predicate!=='hold'||r.origin!=='user_explicit'||r.tasks?.length!==1)continue;
  const node=find(nodes,r.tasks[0]);
  const singleTrip=singleMove&&node?.round_trip===true&&[undefined,'move','tilt'].includes(node.tool)&&
   (node.cycles??1)===1&&['head','left_arm','right_arm','arms'].includes(node.part);
  const stationaryTask=singleMove&&node?.tool==='hold'&&['head','left_arm','right_arm','arms'].includes(node.part);
  if(!simpleHold(node)&&!singleTrip&&!stationaryTask)continue;
  const seconds=stationaryTask?node.duration_s:node.hold_s;
  if(!positive(seconds))continue;
  const scope=stationaryTask?
   {kind:'interval',from:{task:node.name,event:'motion_start'},to:{task:node.name,event:'motion_end'}}:interval(node.name);
  if(singleMove){
   if(r.value!==undefined&&r.unit!==undefined||r.value!==undefined&&r.value!==seconds||
      r.unit!==undefined&&r.unit!=='seconds'||r.scope!==undefined&&!equal(r.scope,scope))continue;
  }else if(r.value!==undefined||r.unit!==undefined||r.scope!==undefined)continue;
  Object.assign(r,{value:seconds,unit:'seconds',scope});
  notes.push({kind:'single_hold',task:node.name,hold_s:seconds,
   ...(singleTrip?{phase:'turnaround_arrival'}:stationaryTask?{phase:'stationary_task'}:{})});
 }
}

function bindStarts(requirements,nodes,notes){
 const entries=nodes.filter(node=>movingNode(node)&&find(nodes,node.name)===node&&node.name).map(node=>{
  const clock=node.side?node.at:node.start;
  const ref=clock?.task??clock?.after;
  const offset=clock?.offset_s??0;
  if(typeof ref==='string'&&ref!==node.name&&movingNode(find(nodes,ref))&&boundaries.includes(clock.event)&&
     Number.isFinite(offset)&&offset>=0&&clock.at_s===undefined)
   return {node,key:[ref,clock.event,offset],clock,anchor:ref};
  if(Number.isFinite(clock?.at_s)&&clock.at_s>=0&&ref===undefined&&clock.event===undefined&&offset===0)
   return {node,key:[clock.at_s],clock};
  return null;
 }).filter(Boolean);
 for(const {node,clock,anchor} of entries){
  if(!anchor||!['arrival','hold_end','motion_end','end'].includes(clock.event)||
     requirements.some(r=>r&&(r.predicate==='before'&&list(r.other_tasks).includes(node.name)||
      ['starts_at','starts_at_event'].includes(r.predicate)&&list(r.tasks).includes(node.name))))continue;
  requirements.push({origin:'system_design',predicate:'before',tasks:[anchor],other_tasks:[node.name],
   first_event:clock.event==='end'?'motion_end':clock.event});
  notes.push({kind:'before',task:node.name,clock:structuredClone(clock)});
 }
 const used=new Set();
 for(const entry of entries){
  if(used.has(entry.node.name))continue;
  const group=entries.filter(e=>equal(e.key,entry.key)),tasks=group.map(e=>e.node.name);
  for(const name of tasks)used.add(name);
  if(tasks.length<2||requirements.some(r=>r?.predicate==='parallel'&&sameTasks([...list(r.tasks),...list(r.other_tasks)],tasks)))continue;
  requirements.push({origin:'system_design',predicate:'parallel',tasks});
  notes.push({kind:'parallel',tasks,clock:structuredClone(entry.clock)});
 }
}

function bind(raw,log,fail,{singleMove=false,trackReturn=false,text='',semanticContext=[]}={}){
 if(raw?.action!=='draft'||raw.plan?.operation!=='create'||!Array.isArray(raw.plan.tasks)||!Array.isArray(raw.plan.eyes??[])||
    !Array.isArray(raw.intent?.requirements))return raw;
 const draft=structuredClone(raw),notes=[];
 const {plan,intent:{requirements}}=draft,nodes=[...plan.tasks,...list(plan.eyes)];
 bindCommonPause(plan,requirements,nodes,notes,fail,{trackReturn,sourceText:[text,...semanticContext.map(turn=>turn.text)].join('\n')});
 bindSinglePauses(requirements,nodes,notes,singleMove);
 bindStarts(requirements,nodes,notes);
 if(!notes.length)return raw;
 log.push({rule:RULE,bindings:notes});
 return draft;
}

module.exports={RULE,GUIDE,bind};
