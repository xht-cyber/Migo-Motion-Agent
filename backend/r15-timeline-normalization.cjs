'use strict';

const Events=require('./r15-events.cjs');
const TOL=1e-7;
const same=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=TOL;
const unique=xs=>xs.length===1?xs[0]:null;
const keys=(value,allowed)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>allowed.includes(k));
const arms=['left_arm','right_arm'];
const armPair=parts=>Array.isArray(parts)&&parts.length===2&&arms.every(p=>parts.includes(p));
const mentions=(r,name)=>[...(Array.isArray(r?.tasks)?r.tasks:[]),...(Array.isArray(r?.other_tasks)?r.other_tasks:[]),r?.scope?.from?.task,r?.scope?.to?.task].includes(name);
const matchesTask=(r,t)=>Array.isArray(r?.parts)&&r.parts.includes(t.part)&&
 (r.tasks===undefined||Array.isArray(r.tasks)&&(!r.tasks.length||r.tasks.includes(t.name)));
const positive=v=>Number.isFinite(v)&&v>0;
const absentOrZero=v=>v===undefined||v===0;

function at(endpoint){
 if(!keys(endpoint,['at_s','offset_s'])||!Number.isFinite(endpoint.at_s)||endpoint.at_s<0||
    endpoint.offset_s!==undefined&&(!Number.isFinite(endpoint.offset_s)||endpoint.offset_s<0))return null;
 return endpoint.at_s+(endpoint.offset_s??0);
}

const clause=/[^，,；;。！？!?\r\n]+/gu;
const groupOriginPattern=/^\s*(?:(?:从|在)?(?:整组|全组|整套|这组)(?:动作)?(?:的)?(?:一开始|开始|起点)|(?:从|在)?(?:动作)?一开始|刚开始|从起点)(?:时|起)?/u;
const subjectWords={
 left_arm:/左(?:臂|手)|(?:两|双|左右)(?:臂|手)/u,
 right_arm:/右(?:臂|手)|(?:两|双|左右)(?:臂|手)/u,
 head:/头/u,
 left_eye:/左眼|(?:两|双|左右)眼/u,
 right_eye:/右眼|(?:两|双|左右)眼/u
};
function hasGroupStart(quote,part){
 return [...quote.matchAll(clause)].some(m=>{
  const head=groupOriginPattern.exec(m[0]);
  return head&&(!part||subjectWords[part]?.test(m[0]))&&
   !/^[\s、]*(?:(?:左臂|右臂|左手|右手|头部?|双臂|两臂)\s*)?(?:就|先)?\s*(?:之后|以后|过|等|\d|不|别|停|保持|静止)/u.test(m[0].slice(head[0].length));
 });
}

function normalizeStarts(requirements,tasks,notes,issues,groupOrigin){
 for(const [i,r] of requirements.entries()){
  const scope=r?.scope;
  if(r?.origin==='inherited'||r?.predicate!=='starts_at')continue;
  const absoluteScope=scope&&(scope.kind==='interval'||groupOrigin&&scope.kind===undefined)&&Object.hasOwn(scope.from||{},'at_s');
  const origin=groupOrigin&&r.origin==='user_explicit'&&r.parts?.length===1&&
   hasGroupStart(r.quote||'',r.parts[0])&&(r.value===undefined||r.value===0)&&(!scope||at(scope.from)===0);
  if(!absoluteScope&&!(origin&&scope===undefined))continue;
  const t=unique(tasks.filter(t=>t&&matchesTask(r,t)));
  const declared=absoluteScope?at(scope.from):0;
  const planned=origin&&t&&t.start===undefined?0:at(t?.start);
  if(t&&(!scope||keys(scope,['kind','from']))&&same(planned,declared)&&
     (r.tasks===undefined||Array.isArray(r.tasks)&&r.tasks.length===1&&r.tasks[0]===t.name)&&
     (r.value===undefined||same(r.value,declared))&&(r.unit===undefined||r.unit==='seconds')&&r.other_tasks===undefined){
   const before=structuredClone(r);
   Object.assign(r,{tasks:[t.name],value:declared,unit:'seconds'});
   delete r.scope;
   if(origin&&t.start===undefined)t.start={at_s:0};
   notes.push({rule:'equivalent-absolute-start-1',requirement_id:r.id,task:t.name,before,after:structuredClone(r),
    ...(origin?{time_anchor:'group_start'}:{}),semantic_change:false});
   continue;
  }
  issues.push({code:'UNIT',path:'intent_contract.requirements.'+i,requirement_id:r.id,
   message:'绝对启动的两份声明不能唯一合并。',actual_value:scope?.from??r.value,
   expected:t?.start,allowed_fix:'Resolve the exact absolute start and subject against the original instruction. Keep matching task.start.at_s and the start requirement; preserve both constraints when they are not equivalent.'});
 }
}

function sameContinuationWitness(requirement,continuation,{text,context}){
 if(requirement.origin!=='user_explicit'||continuation.origin!=='user_explicit'||requirement.source_turn_id!==continuation.source_turn_id||
    !same(requirement.value,continuation.value)||requirement.unit!=='seconds'||requirement.scope!==undefined||
    requirement.other_tasks!==undefined)return false;
 const quote=continuation.source_turn_id==='current'?text:context.find(t=>t.id===continuation.source_turn_id)?.text;
 if(typeof quote!=='string'||!requirement.quote||!continuation.quote)return false;
 const literals=require('./r15-independent-acceptance.cjs').literals(quote).filter(n=>n.unit==='seconds'&&same(n.value,continuation.value));
 const witness=unique(literals);
 if(!witness)return false;
 const cites=node=>{
  const from=quote.indexOf(node.quote);
  return from>=0&&quote.lastIndexOf(node.quote)===from&&witness.start>=from&&witness.end<=from+node.quote.length;
 };
 const span=[...quote.matchAll(clause)].find(m=>m.index<=witness.start&&m.index+m[0].length>=witness.end);
 return cites(requirement)&&cites(continuation)&&!!span&&
  /(?:继续|接着|仍(?:然|旧)?|再)[^，,；;。！？!?\d]{0,12}(?:摆|挥|运动|动作|来回|往返)[^，,；;。！？!?\d]{0,10}$/u
   .test(quote.slice(span.index,witness.start));
}

function terminalReturn(task,track,join,alias,requested,requirements,eyes,groupOrigin){
 if(task?.part!=='arms'||typeof task.name!=='string'||!task.name.trim()||
    !keys(task.start,['after','event','offset_s'])||!absentOrZero(task.start.offset_s)||
    requirements.some(r=>r&&mentions(r,task.name))||eyes?.some?.(e=>[e?.at?.task,e?.hold_until?.task].includes(task.name)))return null;
 const standbyRequested=requested.origin==='user_explicit'&&/(?:回|收)[^，,；;。！？!?]{0,12}待机/u.test(requested.quote||'');
 const groupLocks=requirements.some(r=>r&&['target','ends_at','hold','moving_duration'].includes(r.predicate)&&
  (r.parts?.includes?.('arms')||armPair(r.parts))&&!r.tasks?.length);
 const otherEnd=requirements.some(r=>r?.predicate==='final_state'&&r.state!=='standby'&&r.parts?.some?.(p=>arms.includes(p)||p==='arms'));
 // A group continue has no trajectory of its own and cannot continue a
 // single-side track on both sides. If the source and the unique graph already
 // require one continuation and one standby, replace only this unreferenced,
 // non-executable placeholder. Its guessed duration is not a return time.
 if(task.tool==='continue')return groupOrigin&&standbyRequested&&!groupLocks&&!otherEnd&&
  keys(task,['part','tool','name','quote','source_turn_id','start','duration_s','continues'])&&
  task.continues===track.name&&task.start.after===join.name&&['start','motion_start'].includes(task.start.event)&&
  (task.duration_s===undefined||positive(task.duration_s))?
  {rule:'split-group-continuation-and-standby-1'}:null;
 if(task.tool!=='sequence'||!keys(task,['part','tool','name','quote','source_turn_id','start','duration_s','points']))return null;
 const onJoinArrival=task.start.after===join.name&&task.start.event==='arrival';
 const onContinuationEnd=alias&&task.start.after===alias.name&&['motion_end','continue_end','end'].includes(task.start.event);
 const empty=task.points===undefined||Array.isArray(task.points)&&!task.points.length;
 if(!onJoinArrival&&!(groupOrigin&&onContinuationEnd))return null;
 if(empty)return task.duration_s===undefined||positive(task.duration_s)&&task.duration_s>=.1&&task.duration_s<=3?
  {duration:task.duration_s,rule:'empty-sequence-standby-equivalence-1'}:null;
 // There is no authored intermediate point. The all-zero pose is an
 // unbound neutral proposal; use the rig's standby only when the user's
 // terminal target is explicit and this point has no other meaning.
 if(!groupOrigin||!Array.isArray(task.points)||task.points.length!==1||!standbyRequested)return null;
 const [point]=task.points;
 const pose=point?.pose;
 if(!keys(point,['pose','move_s','hold_s'])||!absentOrZero(point.hold_s)||
    !keys(pose,['upper','lower'])||!['upper','lower'].every(axis=>Number.isFinite(pose[axis])&&Math.abs(pose[axis])<=1))return null;
 const {pose:mapPose}=require('./r12-compile.cjs'),{standby}=require('./runtime-v04/generated.cjs');
 if(!Object.values(pose).every(v=>v===0)&&!arms.every(part=>Object.entries(mapPose(part,pose)).every(([id,v])=>same(v,standby[id]))))return null;
 if(groupLocks||otherEnd)return null;
 const duration=task.duration_s??point.move_s;
 if(task.duration_s!==undefined&&point.move_s!==undefined&&!same(task.duration_s,point.move_s))return null;
 return duration===undefined||positive(duration)&&duration>=.1&&duration<=3?
  {duration,rule:'terminal-standby-design-binding-1'}:null;
}

function normalizeNeutralEyes(c,requirements,notes){
 if(!Array.isArray(c.eyes))return;
 c.eyes=c.eyes.filter((e,i,all)=>{
  if(e?.kind!=='hold'||!['left','right'].includes(e.side)||
     !keys(e,['kind','side','hold_s','quote','source_turn_id'])||
     e.hold_s!==undefined&&(!Number.isFinite(e.hold_s)||e.hold_s<0||e.hold_s>30)||
     all.some(other=>other!==e&&[e.side,'both'].includes(other?.side)))return true;
  const part=e.side+'_eye';
  const requests=requirements.filter(r=>r?.parts?.some?.(p=>p==='eyes'||p===part));
  if(!requests.length||requests.some(r=>r.predicate!=='open'||r.scope&&r.scope.kind!=='all'||r.tasks?.length))return true;
  notes.push({rule:'redundant-neutral-eye-hold-1',side:e.side,before:structuredClone(e),
   after:'default neutral gaze; independent eyelid-open checks retained',requirement_ids:requests.map(r=>r.id),semantic_change:false});
  return false;
 });
}

function inferContinuation(c,requirements,tasks,notes,issues,options){
 const {groupOrigin,actionShapes}=options;
 if(c.end!=='standby'||c.end_scope?.length)return null;
 const r=unique(requirements.filter(r=>r?.predicate==='continues_after'&&r.origin!=='inherited'));
 const returns=unique(requirements.filter(r=>r?.predicate==='return_together'&&armPair(r.parts)&&r.origin!=='inherited'));
 if(!r||!returns||!positive(r.value)||r.unit!=='seconds'||r.parts?.length!==1||!arms.includes(r.parts[0])||
    tasks.some(t=>!t||!groupOrigin&&t.tool==='continue'))return null;
 const track=unique(tasks.filter(t=>t.part===r.parts[0]&&t.tool==='oscillate'&&matchesTask(r,t)));
 if(!track?.name||!track.pose||!track.excursion||!Number.isInteger(track.cycles))return null;
 const aliases=tasks.filter(t=>t.tool==='continue'&&t.part===track.part&&t.continues===track.name);
 const alias=unique(aliases);
 const joiners=tasks.filter(t=>arms.includes(t.part)&&t.part!==r.parts[0]&&
  (actionShapes?['move','region','oscillate','sequence'].includes(t.tool):t.tool==='region'&&t.region==='waist_side'));
 const triggerRefs=[alias?.start?.after,...(actionShapes?[r.scope?.from?.task,r.other_tasks?.length===1?r.other_tasks[0]:null]:[])]
  .filter(name=>name&&name!==alias?.name);
 const join=unique(joiners.filter(t=>!triggerRefs.length||triggerRefs.every(name=>t.name===name)));
 if(!join?.name)return null;
 const start=track.start===undefined?0:at(track.start),trigger=at(join.start);
 const joining=unique(requirements.filter(r=>r?.predicate==='starts_at'&&r.origin==='user_explicit'&&matchesTask(r,join)&&r.unit==='seconds'&&same(r.value,trigger)));
 if(!joining||!Number.isFinite(start)||trigger<=start+TOL)return null;
 if(new Set(tasks.map(t=>t.name)).size!==tasks.length)return null;
 const others=tasks.filter(t=>t!==track&&t!==join&&t!==alias);
 const placeholder=unique(others);
 const terminal=terminalReturn(placeholder,track,join,alias,returns,requirements,c.eyes,groupOrigin);
 if(!groupOrigin&&others.length!==(terminal?1:0))return null;
 const scope=r.scope,from=scope?.from,to=scope?.to;
 const fromMatches=!from||same(at(from),trigger)||keys(from,['task','event','offset_s'])&&
  (from.task===join.name&&['start','motion_start'].includes(from.event)||alias&&from.task===alias.name&&from.event==='continue_start')&&absentOrZero(from.offset_s);
 const end=trigger+r.value;
 const toMatches=!to||same(at(to),end)||keys(to,['task','event','offset_s'])&&
  (to.task===undefined&&to.event==='return_start'||alias&&to.task===alias.name&&to.event==='continue_end')&&absentOrZero(to.offset_s);
 const joinFits=!join.hold_s&&(join.duration_s===undefined||same(join.duration_s,r.value));
 const returnScope=returns.scope;
 const sameReturnStart=actionShapes&&returnScope?.kind==='interval'&&keys(returnScope,['kind','from'])&&
  (same(at(returnScope.from),end)||alias&&returnScope.from?.task===alias.name&&
    returnScope.from.event==='continue_end'&&absentOrZero(returnScope.from.offset_s)&&
    keys(returnScope.from,['task','event','offset_s']));
 const trackFits=!actionShapes||track.duration_s===undefined||same(track.duration_s,end-start)||
  alias&&same(track.duration_s,trigger-start);
 const consistentAlias=aliases.length===0||alias&&keys(alias.start,['after','event','offset_s'])&&alias.start.after===join.name&&
  ['start','motion_start'].includes(alias.start.event)&&absentOrZero(alias.start.offset_s)&&same(alias.duration_s,r.value);
 const duplicateDurations=groupOrigin?requirements.filter(q=>q?.predicate==='moving_duration'&&q.parts?.length===1&&
  (matchesTask(q,track)||alias&&matchesTask(q,alias))&&sameContinuationWitness(q,r,options)):[];
 const locked=track.hold_s||requirements.some(q=>q&&['moving_duration','ends_at','hold'].includes(q.predicate)&&
  (matchesTask(q,track)||matchesTask(q,join))&&!duplicateDurations.includes(q)&&
  !(groupOrigin&&q.predicate==='moving_duration'&&q.scope===undefined&&q.unit==='seconds'&&
    (matchesTask(q,track)&&same(q.value,end-start)||matchesTask(q,join)&&same(q.value,r.value))));
 if(groupOrigin&&others.length&&!(others.length===1&&terminal)){
  for(const extra of others.filter(t=>t.part==='arms'||arms.includes(t.part)))issues.push({code:'TIME',
   path:'tasks.'+tasks.indexOf(extra),message:'独立动作不能和同一续摆结束后的统一回位合并。',
   actual_value:extra,expected:{return_start_s:end,lead_part:track.part,trigger_task:join.name,continue_s:r.value,end:'standby'},
   allowed_fix:extra.tool==='continue'&&extra.part==='arms'?
    'A continue task only extends its original single-part track. Do not create a group continue for a return. If no independent step is requested, express standby with end=standby and use the original oscillate with the exact user continuation duration after the joining task starts.' :
    'Keep user-authored steps and targets. Resolve which tasks belong before or after the synchronized standby return; use one group terminal return when the extra step has no separate intent.'});
 }
 if(scope&&!keys(scope,['kind','from','to'])||scope&&scope.kind!=='interval'||!fromMatches||!toMatches||
    r.other_tasks!==undefined&&(!Array.isArray(r.other_tasks)||r.other_tasks.length!==1||r.other_tasks[0]!==join.name)||!joinFits||locked||!consistentAlias||
    returnScope!==undefined&&!sameReturnStart||!trackFits||returns.tasks?.length||returns.other_tasks?.length){
  issues.push({code:'TIME',path:'intent_contract.requirements.'+requirements.indexOf(r),requirement_id:r.id,
   message:'续摆窗口与显式起止、保持或共同回位关系有冲突，不能自动绑定。',
   actual_value:{scope,planned_approach_s:join.duration_s,continuation_tasks:aliases.map(t=>t.name),...(actionShapes?{track_duration_s:track.duration_s,return_scope:returnScope}:{})},
   expected:{trigger_task:join.name,trigger_s:trigger,finish_s:end},
   allowed_fix:'Bind the ongoing oscillate to the actual joining motion start and the requested continuation duration. Preserve every explicit start, hold, and duration. Resolve conflicting endpoint constraints and provide one coordinated return.'});
  return null;
 }
 if(groupOrigin&&others.length&&!(others.length===1&&terminal))return null;
 if(track.duration_s!==undefined&&!positive(track.duration_s))return null;
 let name=alias?.name||'bound_continuation';
 if(!alias)for(let i=2;tasks.some(t=>t.name===name);i++)name='bound_continuation_'+i;
 const compiledAlias=alias||{name,part:track.part,tool:'continue',continues:track.name,
  start:{after:join.name,event:'motion_start'},duration_s:r.value,quote:r.quote,source_turn_id:r.source_turn_id};
 const previousScope=r.scope??null;
 r.scope={kind:'interval',from:{task:name,event:'continue_start'},to:{task:name,event:'continue_end'}};
 // other_tasks identifies the trigger, not a second trajectory to measure.
 const triggerReference=r.other_tasks;
 delete r.other_tasks;
 const oldDuration=track.duration_s??null;
 if(!groupOrigin||!same(track.duration_s,end-start))delete track.duration_s;
 c.tasks=tasks.filter(t=>!terminal||t!==placeholder);
 if(!alias)c.tasks.push(compiledAlias);
 for(const redundant of duplicateDurations){
  // Keep the original ID and verify the seconds against the real alias
  // window rather than locking the length of the underlying track.
  const before=structuredClone(redundant);
  redundant.tasks=[name];
  redundant.scope=structuredClone(r.scope);
  notes.push({rule:'same-source-continuation-duration-1',requirement_id:redundant.id,continuation_requirement_id:r.id,
   before,after:structuredClone(redundant),semantic_change:false});
 }
 notes.push({rule:'unique-partner-continuation-1',requirement_id:r.id,return_requirement_id:returns.id,
  before:{scope:previousScope,track_duration_s:oldDuration,trigger_reference:triggerReference},after:structuredClone(r.scope),
  track:track.name,trigger:join.name,derived_end_s:end,alias:structuredClone(compiledAlias),
  reason:'The declared joining start and explicit continuation duration determine the existing track end.'});
 if(!terminal)return null;
 const {duration,rule}=terminal;
 notes.push({rule,requirement_id:returns.id,before:structuredClone(placeholder),
  after:{mode:'standby',at:'common_return_start',requested_duration_s:duration??null},
  semantic_change:false,design_target_rebound:rule==='terminal-standby-design-binding-1',
  ...(rule==='split-group-continuation-and-standby-1'?{ignored_design_duration_s:placeholder.duration_s??null,
   reason:'The requirement fixes continuation. A group-level continue cannot be a separate trajectory or set the terminal return duration.'}:{})});
 return duration===undefined?null:{requested_duration_s:duration,duration_kind:'system_design'};
}

function normalize(candidate,notes,options={}){
 const requirements=candidate.intent_contract?.requirements,tasks=candidate.tasks;
 const issues=[];
 if(candidate.operation!=='create'||!Array.isArray(tasks)||!Array.isArray(requirements))return {issues,returnDesign:null};
 if(options.actionShapes)for(const t of tasks.filter(t=>t?.tool==='continue'&&!Object.hasOwn(t,'continues')&&arms.includes(t.part))){
  const originals=tasks.filter(r=>r?.tool==='oscillate'&&r.part===t.part&&r.name);
  const original=unique(originals);
  if(!original||!t.name||!t.start||!positive(t.duration_s)||
     !requirements.some(r=>r?.predicate==='continues_after'&&r.origin!=='inherited'&&r.parts?.length===1&&
      r.parts[0]===t.part&&r.unit==='seconds'&&same(r.value,t.duration_s)&&
      (!r.tasks?.length||r.tasks.every(n=>n===original.name||n===t.name))))continue;
  t.continues=original.name;
  notes.push({rule:'r15-unique-same-part-continuation-source-1',task:t.name,before:null,after:original.name,semantic_change:false});
 }
 normalizeStarts(requirements,tasks,notes,issues,options.groupOrigin);
 const returnDesign=inferContinuation(candidate,requirements,tasks,notes,issues,options);
 normalizeNeutralEyes(candidate,requirements,notes);
 if(candidate.tasks.every(t=>t&&typeof t.name==='string')&&requirements.every(r=>
    r&&Array.isArray(r.parts)&&(r.tasks===undefined||Array.isArray(r.tasks)))){
  Events.bindContinuationWindows(requirements,candidate.tasks,notes);
 }
 for(const [i,r] of requirements.entries()){
  if(r?.predicate!=='continues_after'||r.origin==='inherited'||
     r.scope?.kind==='interval'&&Events.validEndpoint(r.scope.from)&&Events.validEndpoint(r.scope.to))continue;
  if(issues.some(d=>d.requirement_id===r.id))continue;
  issues.push({code:'MEASUREMENT',path:'intent_contract.requirements.'+i,requirement_id:r.id,
   message:'续摆缺少唯一实际触发事件或结束事件。',actual_value:{scope:r.scope,parts:r.parts,value:r.value},
   allowed_fix:'Use a single ongoing oscillate with a continue alias after the actual partner motion_start, or supply the unambiguous real start and end event interval. Mirror the user-stated timing and keep the continuation as uninterrupted movement.'});
 }
 for(const [i,t] of candidate.tasks.entries())if(t?.tool==='sequence'&&(!Array.isArray(t.points)||!t.points.length))
  issues.push({code:'TOOL',path:'tasks.'+i+'.points',message:'多姿态任务没有实际姿态点。',actual_value:t.points,
   allowed_fix:'Provide actual points for a real sequence. For coordinated standby use the group return. Keep any explicit return timing and motion intent.'});
 return {issues,returnDesign};
}

module.exports={normalize,hasGroupStart};
