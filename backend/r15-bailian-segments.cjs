'use strict';

const {isDeepStrictEqual:equal}=require('node:util');
const bodyParts=['left_arm','right_arm','head'];
const eyeParts=['left_eye','right_eye'];
const partsOf=parts=>Array.isArray(parts)?[...new Set(parts.flatMap(part=>part==='eyes'?eyeParts:part==='arms'?bodyParts.slice(0,2):[part]))]:[];
const sidesOf=eye=>eye.side==='both'?eyeParts:eyeParts.filter(part=>part===eye.side+'_eye');
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const named=(all,name)=>typeof name==='string'&&all.filter(t=>t.name===name).length===1;
const directionRow=r=>['direction','moves'].includes(r.predicate)&&typeof r.direction==='string';
const eventKind=event=>({start:'motion_start',end:'motion_end'}[event]||event);
const standbyFor=part=>{
 const {IDS,G,config,standby}=require('./runtime-v04/core.cjs');
 const ranges=G.resolve(config,{bodyOnly:true}).ranges;
 return Object.fromEntries(Object.entries(require('./r12-compile.cjs').axes[part]).map(([axis,id])=>{
  const [lo,hi]=ranges[IDS.indexOf(id)],fraction=(standby[id]-lo)/(hi-lo);
  return [axis,axis==='lift'?fraction:2*fraction-1];
 }));
};

function standbyPose(task,lanes){
 if(!task||task.tool!=='move'||task.round_trip||!object(task.pose))return false;
 const axes=new Set(lanes.flatMap(t=>Object.keys(t.pose||{})));
 const parts=task.part==='arms'?bodyParts.slice(0,2):[task.part];
 return axes.size>0&&parts.every(part=>{
  const neutral=standbyFor(part);
  return [...axes].every(axis=>Math.abs(task.pose[axis]-neutral[axis])<1e-8);
 });
}

function sequence(draft,body,eyes,log){
 const all=[...body,...eyes];
 const absoluteLock=draft.intent.requirements.some(r=>['starts_at','starts_at_event','ends_at','total_duration'].includes(r.predicate));
 for(const task of body){
  if(task.tool!=='oscillate'||task.pose!==undefined||task.round_trip!==undefined||
     !object(task.excursion)||!Object.keys(task.excursion).length||!Object.values(task.excursion).every(Number.isFinite))continue;
  task.round_trip=true;
  log.push({rule:'bailian-oscillate-about-incoming-pose-1',task:task.name,cycles:task.cycles??null,
   excursion:structuredClone(task.excursion),semantic_change:false});
 }
 if(absoluteLock)return;
 for(const part of [...bodyParts,'arms']){
  const lane=body.filter(t=>t.part===part);
  if(lane.length<2||lane.some((t,i)=>!['move','hold','oscillate','sequence'].includes(t.tool)||
     !named(all,t.name)||(i>0&&Object.hasOwn(t,'start')))||
     (part==='arms'?body.some(t=>['left_arm','right_arm'].includes(t.part)):part.endsWith('_arm')&&body.some(t=>t.part==='arms')))continue;
  for(let i=1;i<lane.length;i++){
   lane[i].start={after:lane[i-1].name,event:'hold_end'};
   log.push({rule:'bailian-ordered-unanchored-lane-1',part,task:lane[i].name,start:lane[i].start,semantic_change:false});
  }
 }
}

function bindSingleHeadDeparture(requirements,body,eyes,log){
 const lane=body.filter(t=>t.part==='head'&&t.tool!=='hold');
 if(lane.length!==2||!standbyPose(lane[1],lane)||!named([...body,...eyes],lane[0].name))return;
 const [out,back]=lane;
 if(back.start?.after!==out.name&&!body.some(t=>t.part==='head'&&t.tool==='hold'&&
    t.name===back.start?.after&&t.start?.after===out.name))return;
 const directed=requirements.filter(r=>directionRow(r)&&equal(r.parts,['head']));
 if(directed.length!==1||directed[0].tasks?.length||directed[0].scope)return;
 directed[0].tasks=[out.name];
 log.push({rule:'bailian-single-departure-before-standby-1',part:'head',task:out.name,return_task:back.name,semantic_change:false});
}

function freeCommission(text,context,requirements,{fields=false}={}){
 const earlier=context.map(t=>t.text),approval=/^(?:开始生成|直接生成|生成动作)(?:吧)?[。！!]?$/u;
 const substantive=[...new Set([...earlier,text].filter(t=>typeof t==='string'&&!approval.test(t)))];
 if(substantive.length!==1)return false;
 const goal=substantive[0].trim().match(/^(?:(?:请|帮我)\s*)?(?:生成|设计|创作|新建|另做|另起)(?:一个|一组|一段|一套)(.+?)的?动作[。！!]?$/u)?.[1];
 // Only a model-designated scene covering the complete commission qualifies.
 // Any apparent explicit motion or timing cue keeps the full contract.
 const scene=value=>fields?value.replace(/有一点儿?|有点儿?/gu,''):value;
 return !!goal&&!/[。；！？：.;!?:\d０-９]|[零一二两三四五六七八九十]+(?:下|次|拍|秒|度|回合|遍)|手|臂|肩|头|眼|视线|左|右|身体|脚|腿|腰|回位|回正|回到|原位|复位|同时|同步|一起|依次|到位|保持|停住|停止|停顿|放下|抬|举|挥|眨|闭|睁|歪|转向|转身|随后|之后|然后|先|不要|别动|不动|不能|只用|必须|越快|幅度|速度|节奏/u.test(goal)&&
  requirements.some(r=>r?.predicate==='design_intent'&&typeof r.label==='string'&&
   [goal,goal.replace(/的$/u,'')].map(scene).includes(scene(r.label.trim().replace(/[。！!]$/u,''))));
}

function canonicalCreative(draft,body,eyes,log,text,context,fields){
 const rs=draft.intent.requirements;
 if(!freeCommission(text,context,rs,{fields}))return;
 const design=rs.filter(r=>r.predicate==='design_intent'),unlocked=rs.filter(r=>r.predicate!=='design_intent');
 if(unlocked.length){
  draft.intent.requirements=design;
  log.push({rule:'bailian-open-commission-design-freedom-1',unlocked,remaining:design.map(r=>r.label),
   reason:'The model identified the complete user request as a scene, without separate motion or timing constraints.'});
 }
 if(fields)require('./r15-bailian-fields.cjs').bindArmGoals(draft,body,unlocked,log);
 for(const eye of eyes){
  if(!['smile','eyelid'].includes(eye.kind)||eye.side!==undefined)continue;
  const typed=unlocked.filter(r=>r.predicate===(eye.kind==='smile'?'smile_level':'eyelid_level')&&
   r.value===eye.level&&(!r.tasks?.length||r.tasks.includes(eye.name)));
  const sides=[...new Set(typed.map(r=>{
   const parts=partsOf(r.parts);
   return parts.length===2&&eyeParts.every(p=>parts.includes(p))?'both':
    parts.length===1&&eyeParts.includes(parts[0])?parts[0].split('_')[0]:null;
  }).filter(Boolean))];
  if(sides.length===1){
   eye.side=sides[0];
   log.push({rule:'bailian-eye-side-from-design-1',task:eye.name,side:eye.side,semantic_change:false});
  }
 }
 for(const task of body){
  const start=task.start;
  if(!start?.after||!['arrival','motion_end'].includes(eventKind(start.event))||(start.offset_s??0)!==0||
     !named(body,start.after))continue;
  const prior=body.find(row=>row.name===start.after);
  if(prior.part!==task.part||!(prior.hold_s>0))continue;
  log.push({rule:'bailian-unlocked-sequence-after-hold-1',task:task.name,before:structuredClone(start),
   after:{after:start.after,event:'hold_end'}});
  task.start={after:start.after,event:'hold_end'};
 }
}

function after(all,later,earlier){
 const visited=new Set();
 for(let step=later;step&&!visited.has(step.name);){
  visited.add(step.name);
  const ref=step.start?.after??step.at?.task??step.at?.after;
  if(ref===earlier.name)return true;
  if(!named(all,ref))return false;
  step=all.find(t=>t.name===ref);
 }
 return false;
}

function bindDepartures(requirements,body,eyes,returns,log){
 const all=[...body,...eyes];
 for(const part of [...bodyParts,'arms',...eyeParts,'eyes']){
  const parts=partsOf([part]),gaze=parts.every(p=>eyeParts.includes(p));
  const relevant=requirements.filter(r=>(directionRow(r)||gaze&&r.predicate==='eye_direction'&&typeof r.direction==='string')&&
   (!gaze||r.direction!=='center')&&r.origin!=='inherited'&&
   equal(partsOf(r.parts).sort(),parts.slice().sort()));
  if(!relevant.length||relevant.some(r=>r.scope)||relevant.every(r=>r.tasks?.length))continue;
  const lane=gaze?eyes.filter(e=>e.kind==='gaze'&&e.direction!=='center'&&sidesOf(e).some(p=>parts.includes(p))):
   body.filter(task=>task.part===part&&task.tool!=='hold'&&!returns.has(task.name));
  if(lane.length!==relevant.length||lane.some((t,i)=>!named(all,t.name)||
     (gaze?!equal(sidesOf(t),parts):t.tool!=='move'||t.round_trip)||
     i>0&&!after(all,t,lane[i-1])||relevant[i].tasks?.length&&!equal(relevant[i].tasks,[t.name]))||
     !gaze&&part.endsWith('_arm')&&body.some(t=>t.part==='arms'))continue;
  // Use declared phase order, never whichever compiled move already matches
  // the expected direction. Conflicting or ambiguous references stay explicit.
  for(const [index,row] of relevant.entries()){
   if(row.tasks?.length)continue;
   row.tasks=[lane[index].name];
   log.push({rule:'bailian-ordered-direction-subject-1',part,task:lane[index].name,direction:row.direction,
    ordered_lane:lane.map(t=>t.name),semantic_change:false});
  }
 }
}

function scheduledReturnGroup(draft,body,eyes){
 if(draft.plan.end==='hold'||draft.plan.end_scope)return null;
 const all=[...body,...eyes];
 const centers=eyes.filter(eye=>eye.kind==='gaze'&&eye.direction==='center'&&eye.at?.event==='hold_end'&&
  named(all,eye.name)&&named(all,eye.at.task)&&(eye.at.offset_s??0)===0&&eye.at.at_s===undefined);
 if(centers.length!==1)return null;
 const [center]=centers,look=eyes.find(e=>e.name===center.at.task),eyeSubjects=sidesOf(center);
 if(!look||look.kind!=='gaze'||look.direction==='center'||!eyeSubjects.length||!equal(eyeSubjects,sidesOf(look)))return null;
 const anchor={task:look.name,event:'hold_end'};
 const moves=bodyParts.flatMap(part=>{
  const lane=body.filter(t=>t.part===part||t.part==='arms'&&part.endsWith('_arm'));
  const last=lane.at(-1);
  return lane.length>1&&last.part===part&&named(all,last.name)&&standbyPose(last,lane)&&
   last.start?.after===anchor.task&&last.start.event===anchor.event&&(last.start.offset_s??0)===0&&last.start.at_s===undefined?[last]:[];
 });
 return moves.length?{center,look,anchor,moves,eyeSubjects}:null;
}

const equivalentTrigger=(a,b)=>object(a)&&object(b)&&a.task===b.task&&a.event===b.event&&
 (a.offset_s??0)===(b.offset_s??0)&&[a,b].every(ref=>(ref.offset_s===undefined||Number.isFinite(ref.offset_s))&&
  Object.keys(ref).every(key=>['task','event','offset_s'].includes(key)));
const sameParts=(a,b)=>equal(partsOf(a).sort(),partsOf(b).sort());

function bindReturnForms(draft,body,eyes,log){
 const intent=draft.intent.requirements;
 for(const r of intent){
  if(!['hold','holds','hold_s'].includes(r.predicate)||!Number.isFinite(r.hold_s)||r.hold_s<0||
     r.value!==undefined&&r.value!==r.hold_s||r.unit!==undefined&&r.unit!=='seconds')continue;
  const before=structuredClone(r);
  r.predicate='hold';r.value=r.hold_s;r.unit='seconds';delete r.hold_s;
  log.push({rule:'bailian-hold-seconds-alias-1',before,after:structuredClone(r),semantic_change:false});
 }
 const returns=intent.filter(r=>r.predicate==='return_together'&&partsOf(r.parts).some(p=>eyeParts.includes(p)));
 if(returns.length!==1)return;
 const [r]=returns;
 const group=scheduledReturnGroup(draft,body,eyes);
 if(r.scope===undefined&&r.tasks===undefined&&group&&sameParts(r.parts,[...group.moves.map(t=>t.part),...group.eyeSubjects])){
  r.scope={kind:'interval',from:group.anchor};
  log.push({rule:'bailian-shared-return-scope-from-tracks-1',participants:partsOf(r.parts),anchor:group.anchor,semantic_change:false});
 }
 const anchor=r.scope?.kind==='interval'&&!r.scope.to?r.scope.from:null;
 if(!anchor||anchor.event!=='hold_end'||(anchor.offset_s??0)!==0)return;
 const mirror=draft.plan.return;
 if(object(mirror)&&Array.isArray(mirror.parts)&&object(mirror.start_at_event)&&
    Object.keys(mirror).every(key=>['operation','parts','start_at_event'].includes(key))&&
    (mirror.operation===undefined||mirror.operation==='return_together')){
  if(!sameParts(mirror.parts,r.parts)||!equivalentTrigger(mirror.start_at_event,anchor))
   require('./r15-contract.cjs').fail('TIME','两处共同回位声明的部位或触发事件冲突',{
    path:'plan.return',declared:mirror,expected:{parts:r.parts,start_at_event:anchor}
   });
  delete draft.plan.return;
  log.push({rule:'bailian-equivalent-return-declaration-1',before:mirror,anchor,semantic_change:false});
 }
 const look=eyes.find(e=>e.name===anchor.task);
 if(!group||group.look!==look||!(look.hold_s>0)||!equivalentTrigger(group.anchor,anchor)||
    !sameParts(r.parts,[...group.moves.map(t=>t.part),...group.eyeSubjects]))return;
 for(const hold of intent.slice()){
  if(!['hold','holds'].includes(hold.predicate)||hold===r||!sameParts(hold.parts,r.parts)||
     Object.keys(hold).some(key=>!['id','origin','predicate','parts','quote','source_turn_id'].includes(key)))continue;
  const measured=partsOf(hold.parts).map((part,i)=>{
   const row={...hold,predicate:'stationary',parts:[part],scope:{kind:'interval',
    from:{task:look.name,event:'arrival'},to:{task:look.name,event:'hold_end'}}};
   if(i>0)delete row.id;
   return row;
  });
  intent.splice(intent.indexOf(hold),1,...measured);
  log.push({rule:'bailian-shared-gaze-hold-window-1',before:hold,after:measured,semantic_change:false});
 }
}

function authoredReturns(draft,body,eyes,log){
 const intent=draft.intent.requirements,all=[...body,...eyes];
 const explicit=intent.filter(r=>r.predicate==='return_together');
 for(const requirement of explicit)for(const name of Array.isArray(requirement.tasks)?requirement.tasks:[]){
  const candidates=all.filter(task=>task.name===name);
  if(candidates.length>1)require('./r15-contract.cjs').fail('REFERENCE','共同回位重复使用了一个任务名称',{
   field:'intent.requirements.return_together.tasks',name,candidates:candidates.map(t=>({part:t.part??t.side,trigger:t.start??t.at})),
   allowed_change:'Name each return task uniquely, or identify the common trigger once with return_together.scope.from. Preserve the participants and actual return start.'
  });
 }
 const group=explicit.length?null:scheduledReturnGroup(draft,body,eyes);
 if(!group)return new Set();
 const {anchor,center,moves,eyeSubjects}=group;
 const byTask=new Map([[center.name,eyeSubjects],...moves.map(t=>[t.name,[t.part]])]);
 const witnessed=new Set();
 const proof=(source,task,part)=>({...source,parts:[part],tasks:[task],
  scope:{kind:'interval',from:{...anchor}},value:0,unit:'seconds'});
 for(const r of intent.slice()){
  if(r.origin==='inherited'||r.predicate!=='starts_at_event'||r.tasks?.length!==1||!byTask.has(r.tasks[0]))continue;
  const [task]=r.tasks,requested=partsOf(r.parts),subjects=requested.length?requested:byTask.get(task);
  if(subjects.some(part=>!byTask.get(task).includes(part))||r.value!==undefined&&r.value!==0||
     r.unit!==undefined&&r.unit!=='seconds'||r.other_tasks!==undefined&&!equal(r.other_tasks,[anchor.task])||
     r.scope!==undefined&&(r.scope?.kind!=='interval'||!equivalentTrigger(r.scope.from,anchor)||r.scope.to))
   require('./r15-contract.cjs').fail('TIME','回位要求写的触发点与计划中的共同事件不一致',{
    path:'intent.requirements.starts_at_event',task,declared:r,planned_anchor:anchor,offset_s:0
   });
  const normalized=subjects.map((part,index)=>{
   const row=proof(r,task,part);
   if(index>0)delete row.id;
   witnessed.add(task+'\0'+part);
   return row;
  });
  if(normalized.length!==1||!equal(normalized[0],r)){
   intent.splice(intent.indexOf(r),1,...normalized);
   log.push({rule:'bailian-scheduled-return-start-proof-1',task,before:r,after:normalized,semantic_change:false});
  }
 }
 for(const [task,subjects] of byTask)for(const part of subjects){
  if(witnessed.has(task+'\0'+part))continue;
  const row=proof({origin:'system_design',predicate:'starts_at_event'},task,part);
  log.push({rule:'bailian-observe-authored-return-1',task,measurement:row,source:'named_plan_events',semantic_change:false});
 }
 return new Set(moves.map(t=>t.name));
}

function mixedReturns(draft,body,eyes,log,{solver=false}={}){
 const intent=draft.intent.requirements;
 const mixed=intent.filter(r=>r.predicate==='return_together'&&partsOf(r.parts).some(p=>eyeParts.includes(p)));
 if(!mixed.length)return new Set();
 const fail=(message,details)=>require('./r15-contract.cjs').fail('TIME',message,details);
 const r=mixed[0],parts=partsOf(r.parts),bodyScope=parts.filter(p=>bodyParts.includes(p)),eyeScope=parts.filter(p=>eyeParts.includes(p));
 const anchor=r.scope?.from,look=eyes.find(e=>e.name===anchor?.task),all=[...body,...eyes];
 const failDetails={path:'intent.requirements.return_together',requirement:r,
  allowed_fix:'Use one named final noncenter gaze with hold_s. Put {kind:"interval",from:{task:gazeName,event:"hold_end"}} on return_together. Omit separate return moves for these parts. Keep the requested parts, gaze, hold and explicit timing.'};
 const sameEvent=ref=>!!ref&&!!look&&ref.task===look.name&&ref.event==='hold_end'&&(ref.offset_s??0)===0&&ref.at_s===undefined;
 const companion=eyes.filter(e=>e!==look&&e.kind==='gaze'&&sidesOf(e).some(p=>eyeScope.includes(p)));
 const explicitEye=solver&&companion.length===1&&companion[0].direction==='center'&&sameEvent(companion[0].at)&&
  equal(sidesOf(companion[0]).sort(),eyeScope.slice().sort())?companion[0]:null;
 if(mixed.length!==1||!bodyScope.length||parts.length!==bodyScope.length+eyeScope.length||
    draft.plan.end==='hold'||draft.plan.end_scope||
    Object.keys(r).some(key=>!['id','origin','predicate','parts','quote','source_turn_id','label','scope'].includes(key))||
    r.scope?.kind!=='interval'||r.scope.to||
    anchor?.event!=='hold_end'||(anchor.offset_s??0)!==0||!look||look.kind!=='gaze'||look.direction==='center'||
    Object.keys(anchor).some(key=>!['task','event','offset_s'].includes(key))||
    !named(all,look.name)||!equal(sidesOf(look).sort(),eyeScope.sort())||
    (companion.length>0&&!explicitEye))
  fail('身体和眼睛缺少唯一的共同回位起点',failDetails);
 const names=new Set(all.map(t=>t.name));
 const nameFor=label=>{
  let name=label;
  for(let n=2;names.has(name);n++)name=label+'_'+n;
  names.add(name);
  return name;
 };
 const moves=[],created=[],endpoints=bodyScope.map(part=>{
  const lane=body.filter(t=>t.part===part||t.part==='arms'&&part.endsWith('_arm'));
  const last=lane.filter(t=>t.tool!=='hold').at(-1);
  return {part,last,neutral:standbyPose(last,lane)};
 });
 const canonicalStart={after:look.name,event:'hold_end'};
 const sameStart=start=>start?.after===look.name&&start.event==='hold_end'&&(start.offset_s??0)===0&&start.at_s===undefined;
 for(const {part,last,neutral} of endpoints){
  if(!last||!solver&&neutral)fail('共同回位与已有身体回位段冲突',{...failDetails,part,task:last?.name??null});
  const duplicate=solver&&(neutral||sameStart(last.start)||last.start?.after&&endpoints.some(e=>e.neutral&&equal(e.last.start,last.start))&&
   last.start.after===look.at?.task&&eventKind(last.start.event)===eventKind(look.at?.event)&&
   (last.start.offset_s??0)===(look.at?.offset_s??0)+(look.hold_s??0));
  if(duplicate){
   const timingLocks=['starts_at','starts_at_event','ends_at','before','parallel','moving_duration'];
   const ownRequirements=intent.filter(row=>row!==r&&(row.tasks?.includes(last.name)||
    !row.tasks?.length&&timingLocks.includes(row.predicate)&&partsOf(row.parts).includes(part)));
   if(last.part!==part||last.tool!=='move'||last.round_trip||!named(all,last.name)||
      ownRequirements.some(row=>['arrival_target','target','arm_elevation'].includes(row.predicate)||
       (!sameStart(last.start)&&timingLocks.includes(row.predicate))))
    fail('共同回位与该段已明确的姿态或时序冲突',{...failDetails,part,task:last.name});
   const before={start:last.start,pose:last.pose};
   last.start=structuredClone(canonicalStart);
   last.pose=standbyFor(part);
   moves.push(last);
   log.push({rule:'bailian-reuse-authored-return-1',part,task:last.name,before,after:{start:last.start,pose:last.pose}});
   continue;
  }
  // Use actual product standby, including arms whose standby isn't normalized zero.
  const move={name:nameFor('shared_return_'+part),part,tool:'move',pose:standbyFor(part),
   duration_s:.6,start:structuredClone(canonicalStart)};
  moves.push(move);created.push(move);
 }
 const back=explicitEye||{name:nameFor('shared_return_gaze'),side:look.side,kind:'gaze',direction:'center',
  at:{task:look.name,event:'hold_end'},hold_s:0};
 draft.plan.tasks.push(...created);body.push(...created);
 if(!explicitEye){draft.plan.eyes??=[];draft.plan.eyes.push(back);eyes.push(back);}
 const {id,parts:oldParts,tasks,other_tasks,scope,predicate,...source}=r;
 const expanded=[...moves.map(t=>({part:t.part,task:t.name})),...eyeScope.map(part=>({part,task:back.name}))].map(({part,task},i)=>({
  ...source,...(i===0&&id?{id}:{}),predicate:'starts_at_event',parts:[part],tasks:[task],
  scope:{kind:'interval',from:{task:look.name,event:'hold_end'}},value:0,unit:'seconds'
 }));
 intent.splice(intent.indexOf(r),1,...expanded);
 log.push({rule:'bailian-shared-return-at-gaze-hold-end-1',before:r,after:expanded,body_returns:moves.map(t=>t.name),
  eye_return:back.name,semantic_change:false});
 return new Set(moves.map(t=>t.name));
}

function bind(draft,body,eyes,log,{solver=false,fields=false,returnEvents=false,returnForms=false,eventTimeline=false,clockInput=false,actionRegistry=false,motionProtocol=false,text,semanticContext=[]}={}){
 const requirements=draft.intent.requirements;
 if(![...requirements,...body,...eyes].every(object))return;
 for(const r of requirements){
  if(['hold_s','holds'].includes(r.predicate)&&typeof r.value==='number'&&r.unit==='seconds'&&r.state===undefined){
   log.push({rule:'bailian-hold-predicate-1',before:r.predicate,after:'hold',semantic_change:false});
   r.predicate='hold';
  }
 }
 for(const e of eyes){
  if(e.kind==='gaze'&&e.direction==='forward'){
   e.direction='center';
   log.push({rule:'bailian-logical-forward-center-1',task:e.name,semantic_change:false});
  }
 }
 if(solver)canonicalCreative(draft,body,eyes,log,text,semanticContext,fields);
 sequence(draft,body,eyes,log);
 bindSingleHeadDeparture(requirements,body,eyes,log);
 if(clockInput)require('./r15-bailian-clock-input.cjs').holdInput(draft,body,eyes,log,{actionRegistry,motionProtocol});
 if(returnForms&&!clockInput)bindReturnForms(draft,body,eyes,log);
 const shared=eventTimeline?require('./r15-bailian-event-timeline.cjs').bind(draft,body,eyes,log,{standbyFor,standbyPose,clockInput,actionRegistry}):new Set();
 const scheduled=returnEvents?authoredReturns(draft,body,eyes,log):new Set();
 if(clockInput&&requirements.some(r=>r.predicate==='return_together'))require('./r15-bailian-clock-input.cjs').checkUnbound(draft);
 const legacy=clockInput?[]:mixedReturns(draft,body,eyes,log,{solver});
 const returns=new Set([...shared,...scheduled,...legacy]);
 if(solver)bindDepartures(draft.intent.requirements,body,eyes,returns,log);
}

module.exports={bind,freeCommission,standbyFor};
