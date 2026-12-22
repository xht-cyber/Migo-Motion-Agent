'use strict';

const KIND='parent_cycle_timing';
const RULE='r15-parent-cycle-cadence-1';
const DEFAULT_RULE='r15-new-cycle-duration-1';
const TIME=1e-5;
const timeLocks=new Set(['user_explicit','contract_bound_design_time','transaction_seconds']);
const has=(r,t)=>Array.isArray(r.parts)&&r.parts.includes(t.part)&&
 (!r.tasks?.length||Array.isArray(r.tasks)&&r.tasks.some(ref=>[t.id,t.name,t.group_name].includes(ref)));
const repeatable=t=>(t.tool==='move'&&t.round_trip===true)||['oscillate','region','near_head'].includes(t.tool);
const close=(a,b)=>Math.abs(a-b)<=TIME;
const windowFor=w=>({id:w.id,part:w.part,start:w.start_s,arrival:w.arrival_s,end:w.end_s,hold_end:w.hold_end_s,
 cycle_start:w.cycle_start_s,cycle_pattern:w.cycle_pattern,cycle_end:w.cycle_end_s});

function defaults(candidate,log){
 const tasks=[...(Array.isArray(candidate.tasks)?candidate.tasks:[]),
  ...(Array.isArray(candidate.edits)?candidate.edits.filter(e=>e?.kind==='add_task').map(e=>e.task):[])];
 for(const task of tasks){
  if(!task?.round_trip||!['move','oscillate'].includes(task.tool)||task.duration_s!==undefined||
     !Number.isInteger(task.cycles)||task.cycles<1||task.cycles>12)continue;
  const requirements=candidate.intent_contract?.requirements;
  const matching=(Array.isArray(requirements)?requirements:[]).filter(r=>r?.predicate==='moving_duration'&&r.origin!=='system_design'&&
   r.tasks?.length===1&&r.tasks[0]===task.name&&(!r.scope||r.scope.kind==='all')&&Number.isFinite(r.value));
  const stated=[...new Set(matching.map(r=>r.value))];
  const period=task.tool==='move'?1.5:1.3;
  task.duration_s=stated.length===1?stated[0]:period*task.cycles;
  log.push({rule:DEFAULT_RULE,task_name:task.name,part:task.part,cycles:task.cycles,
   duration_s:task.duration_s,source:stated.length===1?'scoped_motion_duration':'default_per_cycle'});
 }
}

function periods(record){
 const channel=record?.channels.find(c=>c.id===record.dominant_channel);
 if(record?.status!=='measured'||!record.observed_cycles||!channel)return [];
 if(channel.complete_roundtrips)return channel.complete_roundtrips.map(c=>c.end_s-c.start_s);
 if(channel.turns&&Number.isFinite(channel.phase_start_s)&&Number.isFinite(channel.phase_end_s)){
  const boundary=[channel.phase_start_s];
  for(let i=1;i<channel.turns.length-1;i+=2)
   boundary.push((channel.turns[i].time_s+channel.turns[i+1].time_s)/2);
  boundary.push(channel.phase_end_s);
  return boundary.slice(1).map((t,i)=>t-boundary[i]);
 }
 return [];
}

function observedTiming(curves,windows,task){
 const F=require('./r15-facts.cjs');
 const window=windows.find(w=>w.id===task.id);
 if(!window||!repeatable(task)||!task.cycles)return null;
 const record=F.cycleEvidence(curves,[window],task.part,window.start,window.end,{
  phaseAware:true,allWindows:windows,allowClosingMove:false
 }).windows[0];
 const spans=periods(record);
 if(spans.length!==task.cycles||spans.some(span=>span<=0||!close(span,spans[0])))return null;
 return {id:task.id,cycles:task.cycles,seconds_per_cycle:spans[0],
  approach_s:Math.max(0,record.subject_interval_s[0]-window.start),...(window.cycle_end===undefined?{}:{egress_s:window.end-window.cycle_end})};
}

function view(parent){
 const tasks=parent.r12Plan.tasks.filter(t=>repeatable(t)&&t.cycles);
 if(!tasks.length)return [];
 const curves=require('./r15-facts.cjs').models(parent.motion),windows=parent.r12Body.tasks.map(windowFor);
 return tasks.map(task=>observedTiming(curves,windows,task)).filter(Boolean);
}

const pathFields=['name','part','tool','pose','region','excursion','round_trip','amplitude','start'];
const footprint=(task,keys)=>require('./plan-version.cjs').hash(keys.map(key=>task[key]??null));
function normalizeCountEdits(candidate,parent,log){
 if(!parent||candidate?.action!=='draft'||!Array.isArray(candidate.plan?.edits))return;
 for(const edit of candidate.plan.edits){
  if(edit?.kind!=='replace_task'||!edit.target?.task||!edit.task)continue;
  const selected=parent.r12Plan.tasks.filter(t=>[t.id,t.name].includes(edit.target.task));
  if(selected.length!==1)continue;
  const [prior]=selected,incoming={...edit.task,start:edit.task.start??prior.start};
  const fields=[...pathFields,'hold_s','tempo'];
  if(Object.keys(edit.task).some(key=>![...fields,'cycles','duration_s','quote','source_turn_id'].includes(key)))continue;
  if(!repeatable(prior)||!Number.isInteger(incoming.cycles)||incoming.cycles===prior.cycles||
     incoming.duration_s!==undefined&&incoming.duration_s!==prior.duration_s||
     footprint(prior,fields)!==footprint(incoming,fields))continue;
  const requirements=candidate.intent?.requirements;
  const authorized=Array.isArray(requirements)&&requirements.some(r=>r?.predicate==='cycles'&&
   r.origin==='user_explicit'&&r.value===incoming.cycles&&has(r,prior));
  if(!authorized)continue;
  log.push({rule:'r15-equivalent-cycle-count-edit-1',task:prior.id,selected_parent_duration_s:prior.duration_s,
   old_cycles:prior.cycles,new_cycles:incoming.cycles});
  Object.assign(edit,{kind:'cycles_set',value:incoming.cycles});
  delete edit.task;
 }
}

function countChange(task,changes,unified){
 if(changes.some(c=>c.field==='cycles'&&c.before!==c.after)&&
    changes.every(c=>['cycles','tempo','hold_s'].includes(c.field)))return true;
 if(!unified||changes.length!==1||changes[0].field!=='replaced')return false;
 const before=changes[0].before;
 return before.cycles!==task.cycles&&footprint(before,pathFields)===footprint(task,pathFields);
}

function bind(plan,parent,{unified=false}={}){
 const F=require('./r15-facts.cjs');
 const old=parent.r12Plan,windows=parent.r12Body.tasks.map(windowFor);
 const targets=plan.tasks.filter(task=>repeatable(task)&&task.cycles&&
  countChange(task,plan.changes.filter(c=>c.task===task.id),unified));
 if(!targets.length)return;
 const curves=F.models(parent.motion);
 for(const task of targets){
  const prior=old.tasks.find(t=>t.id===task.id);
  if(!prior||timeLocks.has(task.fields?.duration_s?.kind)||plan.semantic_contract.edit_scope.preserve_duration||
     plan.semantic_contract.requirements.some(r=>r.origin!=='system_design'&&
      ['total_duration','preserve_duration','ends_at'].includes(r.predicate)&&
      (['total_duration','preserve_duration'].includes(r.predicate)||has(r,task))))continue;
  if(unified&&task.duration_s!==prior.duration_s&&(task.tempo??1)===(prior.tempo??1)&&
     plan.semantic_contract.requirements.some(r=>r.origin==='user_explicit'&&
     ['tempo_slower','tempo_faster'].includes(r.predicate)&&has(r,task)))continue;
  let timing=observedTiming(curves,windows,prior);
  if(!timing&&unified&&task.tool==='move'&&prior.tool==='move'&&!prior.round_trip){
   const window=windows.find(w=>w.id===prior.id);
   const ids=require('./runtime-v04/generated.cjs').parts[prior.part];
   const moving=window&&F.intervals(curves,ids,window.start,window.end);
   if(moving?.length===1&&moving[0].moving)
    timing={seconds_per_cycle:2*(window.end-window.start),approach_s:0};
  }
  if(!timing)continue;
  const {seconds_per_cycle:period,approach_s:approach}=timing;
  const baseline=(prior.tempo??1)*(old.tempo??1);
  const newTempo=(task.tempo??1)*(plan.tempo??1);
  const planned=approach+period*task.cycles+(timing.egress_s||0);
  const playback=planned*baseline/newTempo;
  if(plan.semantic_contract.requirements.some(r=>has(r,task)&&r.predicate==='moving_duration'&&
     r.origin!=='system_design'&&!close(r.value,playback)))continue;
  const original=task.duration_s;
  task.duration_s=planned;
  task.fields.duration_s={kind:KIND,value:planned,parent_version_id:parent.record.plan_version.version_id,
   period_s:period,approach_s:approach,reference_tempo:baseline,...(timing.egress_s===undefined?{}:{egress_s:timing.egress_s})};
  plan.normalization.push({rule:RULE,task:task.id,part:task.part,parent_version_id:parent.record.plan_version.version_id,
   parent_cycles:prior.cycles??null,parent_shape:prior.round_trip||prior.cycles?'repeated':'single_travel',
   new_cycles:task.cycles,before_duration_s:original??null,
   parent_period_s:period,expected_period_s:period*baseline/newTempo,expected_motion_duration_s:playback});
 }
}

function check(plan,body,actualWindows,R,{verifyNew=false}={}){
 const notes=plan.normalization.filter(n=>n.rule===RULE);
 if(verifyNew){
  for(const task of plan.tasks.filter(t=>repeatable(t)&&t.cycles&&
   (plan.operation==='create'||plan.changes.some(c=>c.task===t.id&&['added','replaced','cycles'].includes(c.field))))){
   if(!notes.some(n=>n.task===task.id))notes.push({task:task.id,part:task.part,new_cycles:task.cycles});
  }
 }
 return notes.map(n=>{
  const window=actualWindows.find(w=>w.id===n.task&&w.part===n.part);
  const record=window?R(body,[window],n.part,window.start,window.end,{
   phaseAware:true,allWindows:actualWindows,allowClosingMove:false
  }).windows[0]:null;
  const measured=periods(record);
  const inherited=n.expected_period_s!==undefined;
  const status=record?.status!=='measured'?'insufficient':measured.length===n.new_cycles&&
   (!inherited||measured.every(t=>close(t,n.expected_period_s)))?
   'satisfied':'violated';
  return {requirement_id:'cycle_cadence.'+n.task,predicate:inherited?'preserve_cycle_cadence':'compiled_cycle_count',status,
   actual:{task:n.task,parent_version_id:n.parent_version_id,parent_period_s:n.parent_period_s,
    expected_period_s:n.expected_period_s,observed_periods_s:measured,expected_cycles:n.new_cycles,tolerance_s:TIME}};
 });
}

module.exports={KIND,RULE,defaults,normalizeCountEdits,view,bind,check,periods};
