'use strict';

const BODY=['left_arm','right_arm','head'];
const ARMS=BODY.slice(0,2);
const EYES=['left_eye','right_eye'];
const {isDeepStrictEqual}=require('node:util');
const directions=new Set(['direction','arrival_target','moves']);
const transferred=new Set([...directions,'hold','moving_duration']);
const timing=['close_s','closed_s','open_s','gap_s'];
const keys=(row,allowed)=>Object.keys(row||{}).every(k=>allowed.includes(k));
const exactSubject=(r,subject)=>r.parts?.length===1&&r.parts[0]===subject;
const refs=(row,ref)=>[row.id,row.name].includes(ref);
const whole=r=>!r.tasks?.length&&!r.other_tasks?.length&&(!r.scope||r.scope.kind==='all'&&keys(r.scope,['kind']));
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<1e-7;
const requirement=(predicate,part,extra={})=>({origin:'user_explicit',predicate,parts:[part],...extra});
const relativeStill=/^(?:其余|其他|剩下的)(?:所有)?(?:部位|部分|动作|身体部位)(?:都|也|全部)?(?:保持(?:不动|不变|原样|静止)|照旧|不动|不要动|别动|不变|不改|别改)$/u;
const wholeBodyReference=/(?:身体|全身|躯体|整个机身)/u;

function selected(rows,target){
 if(typeof target?.task!=='string'||!keys(target,['task']))return null;
 const found=rows.filter(row=>refs(row,target.task));
 return found.length===1?found[0]:null;
}

function armTransfer(parent,old,part){
 if(!old||!ARMS.includes(old.part)||!ARMS.includes(part)||old.part===part||
    old.tool!=='move'||old.round_trip||old.start?.after||
    parent.r12Plan.tasks.some(t=>t.id!==old.id&&[old.part,part,'arms'].includes(t.part)))return null;
 const prior=parent.r12Plan.semantic_contract.requirements.filter(r=>transferred.has(r.predicate)&&
  exactSubject(r,old.part)&&r.tasks?.length===1&&refs(old,r.tasks[0])&&!r.other_tasks?.length&&!r.scope);
 if(!prior.some(r=>directions.has(r.predicate)))return null;
 const measuredPose=parent.r12Body.adjustments?.filter(row=>row.rule==='r15-single-arm-geometry-1')
  .flatMap(row=>row.changes??[]).find(row=>row.task_id===old.id&&row.part===old.part)?.after;
 const pose=measuredPose??old.pose;
 if(!pose)return null;
 const task=Object.fromEntries(['name','tool','pose','duration_s','hold_s','cycles','amplitude','tempo','start','round_trip']
  .filter(field=>old[field]!==undefined).map(field=>[field,old[field]]));
 const requirements=prior.map(r=>{
  const {id,quote,source_turn_id,parent_version_id,origin,...condition}=r;
  return requirement(r.predicate,part,{...condition,parts:[part],tasks:[old.name]});
 });
 return {edit:{kind:'replace_task',target:{task:old.id},task:{...task,pose,part}},
  requirements:[...requirements,requirement('stationary',old.part)]};
}

function blinkTransfer(parent,old,part){
 const side=part?.split('_')[0];
 if(!old||old.kind!=='blink'||!EYES.includes(part)||!['left','right'].includes(old.side)||old.side===side||
    parent.r12Plan.eyes.some(e=>e.id!==old.id&&e.kind==='blink'&&[old.side,side,'both'].includes(e.side)))return null;
 const cycles=old.cycles??1;
 return {edit:{kind:'replace_eyes',target:{task:old.id},eyes:[{kind:'blink',name:old.name,side,cycles}]},
  requirements:[requirement('blink_count',part,{value:cycles,unit:'count'}),
   requirement('blink_count',old.side+'_eye',{value:0,unit:'count'}),
   {origin:'user_explicit',predicate:'preserve_body',parts:BODY}]};
}

function compactTransfer(raw,parent,edit){
 if(edit.kind!=='transfer_side'||!keys(edit,['kind','target','part'])||raw.intent!==undefined||
    !keys(raw.plan,['operation','edits']))return null;
 const plan=parent.r12Plan;
 const bound=ARMS.includes(edit.part)?armTransfer(parent,selected(plan.tasks,edit.target),edit.part):
  blinkTransfer(parent,selected(plan.eyes,edit.target),edit.part);
 return bound&&{...raw,intent:{requirements:bound.requirements},plan:{...raw.plan,edits:[bound.edit]}};
}

function unchangedBlinkAlias(raw,parent,edit){
 if(raw.intent!==undefined||edit.kind!=='replace_eyes'||!keys(edit,['kind','target','eyes'])||
    !keys(raw.plan,['operation','edits'])||!Array.isArray(edit.eyes)||edit.eyes.length!==1)return null;
 const old=selected(parent.r12Plan.eyes,edit.target),[event]=edit.eyes;
 if(!old||!event||!keys(event,['name','kind','side','cycles','blink_count'])||
    event.kind!==undefined&&event.kind!=='blink'||event.name!==undefined&&event.name!==old.name)return null;
 const cycles=old?.cycles??1;
 if(event.cycles!==undefined&&event.cycles!==cycles||event.blink_count!==undefined&&event.blink_count!==cycles)return null;
 const bound=blinkTransfer(parent,old,event.side+'_eye');
 return bound&&{...raw,intent:{requirements:bound.requirements},plan:{...raw.plan,edits:[bound.edit]}};
}

function unchangedArmAlias(raw,parent,edit){
 if(raw.intent!==undefined||edit.kind!=='replace_task'||!keys(edit,['kind','target','task'])||
    !keys(raw.plan,['operation','edits'])||!edit.task)return null;
 const bound=armTransfer(parent,selected(parent.r12Plan.tasks,edit.target),edit.task.part);
 if(!bound||Object.entries(edit.task).some(([key,value])=>!isDeepStrictEqual(value,bound.edit.task[key])))return null;
 return {...raw,intent:{requirements:bound.requirements},plan:{...raw.plan,edits:[bound.edit]}};
}

function stopBodyAliases(requirements){
 const lifted=[];
 for(const r of requirements){
  if(r.origin!=='user_explicit'||!['stationary','preserve_body'].includes(r.predicate)||
     !r.parts?.includes('body')||!whole(r)||r.axis||r.value!==undefined&&r.value!==true){
   lifted.push(r);continue;
  }
  const other=r.parts.filter(p=>p!=='body');
  if(r.predicate==='preserve_body'&&other.some(p=>!BODY.includes(p))){
   lifted.push(r);continue;
  }
  const {value,...rest}=r;
  lifted.push({...rest,predicate:'preserve_body',parts:BODY});
  if(r.predicate==='stationary'&&other.some(p=>!BODY.includes(p))){
   const {id,value,...unbound}=r;
   lifted.push({...unbound,parts:other.filter(p=>!BODY.includes(p))});
  }
 }
 return lifted;
}

function canonicalBlink(raw,parent,edit){
 const old=selected(parent.r12Plan.eyes,edit.target),input=Array.isArray(edit.eyes)?edit.eyes[0]:null;
 if(edit.kind!=='replace_eyes'||edit.eyes?.length!==1||!input||!old||
    !['right','left'].includes(input.side)||!blinkTransfer(parent,old,input.side+'_eye')||
    input.kind!==undefined&&input.kind!=='blink')return null;
 const cycles=input.cycles??input.blink_count;
 if(!Number.isInteger(cycles)||cycles<1||cycles>12||input.blink_count!==undefined&&input.blink_count!==cycles)return null;
 const incoming=raw.intent.requirements.some(r=>r.origin==='user_explicit'&&r.predicate==='blink_count'&&
  exactSubject(r,input.side+'_eye')&&r.value===cycles&&(!r.tasks?.length||
   r.tasks.length===1&&[input.name,old.name,old.id].includes(r.tasks[0])));
 const outgoing=raw.intent.requirements.some(r=>r.origin==='user_explicit'&&exactSubject(r,old.side+'_eye')&&
  (r.predicate==='blink_count'&&r.value===0||r.predicate==='stationary'||r.predicate==='open')&&
  !r.axis&&!r.scope&&!r.other_tasks?.length&&(!r.tasks?.length||r.predicate==='blink_count'&&r.tasks.every(ref=>refs(old,ref))))||
  raw.intent.requirements.some(r=>r.origin==='user_explicit'&&r.predicate==='stationary'&&r.parts?.includes(old.side+'_eye')&&
   !r.axis&&whole(r));
 if(!incoming||!outgoing)return null;
 const clean=stopBodyAliases(raw.intent.requirements).map(r=>{
  const singleBlink=r.origin==='user_explicit'&&r.predicate==='blink_count'&&
   (r.value===0&&exactSubject(r,old.side+'_eye')||r.value===cycles&&exactSubject(r,input.side+'_eye'));
  if(singleBlink&&!r.scope&&!r.other_tasks?.length&&r.tasks?.length===1&&
     [old.name,old.id,input.name].includes(r.tasks[0])){
   const {tasks,...plain}=r;return plain;
  }
  return r;
 });
 const {blink_count,...event}=input;
 const nested={...event.timing};
 for(const field of timing){
  if(event[field]===undefined)continue;
  if(nested[field]!==undefined&&nested[field]!==event[field])return null;
  nested[field]=event[field];delete event[field];
 }
 return {edit:{...edit,eyes:[{...event,kind:'blink',cycles,...(Object.keys(nested).length?{timing:nested}:{})}]},
  requirements:clean};
}

function canonicalHold(raw,parent,edit,actual,holdPredicateAlias){
 const old=selected(parent.r12Plan.tasks,edit.target);
 if(!old||!keys(edit,['kind','target','value']))return null;
 const typed=edit.kind==='hold_after';
 const aliased=edit.kind==='modify_task'&&keys(edit.value,['hold_s','hold_end_s']);
 if(!typed&&!aliased)return null;
 const {hold_s,hold_end_s}=typed?{hold_s:edit.value}:edit.value??{};
 if(!Number.isFinite(hold_s)||hold_s<0)return null;
 if(hold_end_s!==undefined&&!near(hold_end_s,actual?.arrival_s+hold_s))return null;
 if(raw.intent===undefined&&keys(raw.plan,['operation','edits']))
  return {edit:{kind:'hold_after',target:{task:old.id},value:hold_s},
   requirements:[requirement('hold',old.part,{value:hold_s,unit:'seconds',tasks:[old.name]})]};
 const subject=r=>r.origin==='user_explicit'&&r.value===hold_s&&exactSubject(r,old.part)&&
  (!r.tasks?.length||r.tasks.length===1&&refs(old,r.tasks[0]));
 const requirements=raw.intent?.requirements;
 const alias=holdPredicateAlias&&requirements?.find(r=>r.predicate==='hold_after_arrival'&&r.unit==='seconds'&&
  subject(r)&&!r.scope&&!r.other_tasks?.length);
 if(!alias&&!requirements?.some(r=>r.predicate==='hold'&&subject(r)))return null;
 return {edit:{kind:'hold_after',target:{task:old.id},value:hold_s},
  requirements:alias?requirements.map(r=>r===alias?{...r,predicate:'hold'}:r):requirements,alias:!!alias};
}

function selectedEye(parent,target){
 if(parent.r12Plan.tasks.some(task=>refs(task,target?.task)))return null;
 return selected(parent.r12Plan.eyes,target);
}

function eyeHold(raw,parent,edit,singleEyeEdits){
 if(edit.kind!=='hold_after'||!keys(edit,['kind','target','value'])||
    !keys(raw.plan,['operation','edits'])||!Number.isFinite(edit.value)||edit.value<0||edit.value>30)return null;
 const old=selectedEye(parent,edit.target);
 const editable=['gaze','hold','eyelid','smile'];
 if(!old||!editable.includes(old.kind)||!old.name||singleEyeEdits&&old.side==='both'||old.hold_until!==undefined||
    old.tempo!==undefined||old.retiming!==undefined)return null;
 const parts=old.side==='both'?['eyes']:[old.side+'_eye'];
 const hold={origin:'user_explicit',predicate:'hold',parts,tasks:[old.name],unit:'seconds',value:edit.value};
 const event=Object.fromEntries(['name','kind','side','direction','level','move_s','at','timing','cycles']
  .filter(field=>old[field]!==undefined).map(field=>[field,old[field]]));
 const requirements=raw.intent?.requirements;
 const matching=row=>
    row.origin==='user_explicit'&&['hold','hold_after_arrival'].includes(row.predicate)&&
    row.value===hold.value&&row.unit==='seconds'&&isDeepStrictEqual(row.parts,parts)&&
    (!row.tasks?.length||row.tasks.length===1&&refs(old,row.tasks[0]))&&!row.scope&&!row.other_tasks?.length;
 if(raw.intent!==undefined&&!requirements?.some(matching))return null;
 return {
  edit:{kind:'replace_eyes',target:{task:old.id},eyes:[{...event,hold_s:edit.value}]},
  requirements:requirements?requirements.map(row=>matching(row)?{...row,predicate:'hold',tasks:[old.name]}:row):[hold]
 };
}

function eyeCount(raw,parent,edit,singleEyeEdits){
 if(raw.intent!==undefined||!keys(edit,['kind','target','value'])||!keys(raw.plan,['operation','edits']))return null;
 const old=selectedEye(parent,edit.target);
 if(old?.kind!=='blink'||!old.name||!['both','left','right'].includes(old.side)||
    singleEyeEdits&&old.side==='both')return null;
 if(parent.r12Plan.eyes.some(eye=>eye.id!==old.id&&eye.kind==='blink'&&
    (old.side==='both'||eye.side==='both'||eye.side===old.side)))return null;
 const value=edit.value;
 const compact=edit.kind==='cycles_set';
 if(!compact&&(edit.kind!=='replace_eyes'||!value||value.side!==old.side||
    value.kind!==undefined&&value.kind!=='blink'||!keys(value,['name','kind','side','cycles','blink_count',...timing])||
    value.cycles!==undefined&&value.blink_count!==undefined&&value.cycles!==value.blink_count))return null;
 const cycles=compact?value:value.cycles??value.blink_count;
 if(!Number.isInteger(cycles)||cycles<1||cycles>12)return null;
 const authoredTiming=compact?{}:Object.fromEntries(timing.filter(field=>value[field]!==undefined)
  .map(field=>[field,value[field]]));
 const eye={name:old.name,side:old.side,kind:'blink',cycles,...(old.at?{at:old.at}:{}),
  ...(Object.keys(authoredTiming).length?{timing:authoredTiming}:{})};
 return {
  edit:{kind:'replace_eyes',target:{task:old.id},eyes:[eye]},
  requirements:[requirement('blink_count',old.side==='both'?'eyes':old.side+'_eye',{value:cycles,unit:'count'})]
 };
}

function eyeDirection(raw,parent,edit,scopedGaze){
 if(edit.kind!=='gaze'||raw.intent!==undefined||!keys(raw.plan,['operation','edits'])||
    !keys(edit,scopedGaze?['kind','target','value','side']:['kind','target','value'])||
    !keys(edit.target,scopedGaze?['task','part']:['task']))return null;
 const old=selectedEye(parent,{task:edit.target?.task});
 const direction=typeof edit.value==='string'?edit.value:
  keys(edit.value,['direction'])?edit.value?.direction:null;
 const allowed=require('./r15-execute.cjs').DIRECTIONS;
 if(old?.kind!=='gaze'||!old.name||old.direction==='center'||
    old.tempo!==undefined||old.retiming!==undefined||
    typeof direction!=='string'||direction==='center'||!Object.hasOwn(allowed,direction))return null;
 const part=edit.target.part;
 if(part!==undefined&&!EYES.includes(part)||edit.side!==undefined&&!['left','right'].includes(edit.side)||
    part&&edit.side&&part!==edit.side+'_eye')return null;
 const side=edit.side??part?.split('_')[0]??old.side;
 if(!['left','right'].includes(side)||old.side!==side&&(!scopedGaze||old.side!=='both'))return null;
 const split=old.side==='both';
 const name=split?old.name+'_'+side:old.name;
 if(split&&[...parent.r12Plan.tasks,...parent.r12Plan.eyes].some(row=>refs(row,name)))return null;
 const event=Object.fromEntries(['name','kind','side','move_s','hold_s','at','hold_until']
  .filter(field=>old[field]!==undefined).map(field=>[field,old[field]]));
 return {edit:{kind:'replace_eyes',target:{task:old.id,...(split?{part:side+'_eye'}:{})},
  eyes:[{...event,name,side,direction}]},
  requirements:[requirement('eye_direction',side+'_eye',{direction,tasks:[name]})]};
}

function neutralGazeEcho(raw,parent,edit){
 if(!edit||edit.kind!=='gaze'||raw.intent!==undefined||!keys(raw.plan,['operation','edits'])||
    !keys(edit,['kind','target','value','side'])||!keys(edit.target,['task','part']))return null;
 const direction=typeof edit.value==='string'?edit.value:keys(edit.value,['direction'])?edit.value?.direction:null;
 const old=selectedEye(parent,{task:edit.target?.task});
 if(direction!=='center'||old?.kind!=='gaze'||old.direction!==direction)return null;
 const part=edit.target?.part;
 if(part!==undefined&&!EYES.includes(part))return null;
 const side=edit.side??part?.split('_')[0]??old.side;
 if(!['left','right'].includes(side)||part&&part!==side+'_eye'||
    (old.side!==side&&old.side!=='both'))return null;
 return {edit,task:old.id,side,direction,unchanged:true};
}

function preservedGazeQuote(text,side){
 const name=side==='left'?'左眼':'右眼';
 const clauses=(text??'').split(/[，,。.!！？?；;\n]/u).map(s=>s.trim()).filter(s=>s.includes(name));
 if(clauses.length!==1)return null;
 const [clause]=clauses;
 if(!clause.startsWith(name)||/左眼.*右眼|右眼.*左眼|改为|改成|换成|换到|然后|随后|之后|回正|复位|\d/u.test(clause))return null;
 const instruction=clause.slice(name.length);
 return /^(?:(?:继续|仍然|仍旧|还是|保持|维持).*(?:原来|原先|原有|之前|上一版).*|(?:照旧|保持原样|不动|别动|不改|别改|不变))$/u.test(instruction)?clause:null;
}

function preservedGazeWithReturnReference(raw,parent,edit,changed,text){
 if(!edit||edit.kind!=='gaze'||raw.intent!==undefined||!keys(raw.plan,['operation','edits'])||
    !keys(edit,['kind','target','value','side'])||!keys(edit.target,['task','part']))return null;
 const old=selectedEye(parent,{task:edit.target?.task});
 const shared=parent.r12Plan.eyes.find(eye=>eye.id===changed.task);
 if(old?.kind!=='gaze'||old.direction!=='center'||!EYES.includes(old.side+'_eye')||
    old.side===changed.side||shared?.side!=='both'||!refs(shared,old.at?.task)||old.at?.event!=='hold_end')return null;
 if(edit.side!==undefined&&edit.side!==old.side||edit.target.part!==undefined&&edit.target.part!==old.side+'_eye')return null;
 const direction=typeof edit.value==='string'?edit.value:keys(edit.value,['direction'])?edit.value?.direction:null;
 if(direction!==shared.direction)return null;
 const quote=preservedGazeQuote(text,old.side);
 return quote?{edit,task:shared.id,side:old.side,direction,unchanged:true,authored_task:old.id,quote}:null;
}

function collapseUnchangedGazes(raw,parent,log,{allowNeutral,allowPreservedTarget,text}){
 if(raw.plan.edits.length<2)return raw;
 const pairs=raw.plan.edits.map(edit=>{
  const proposal=edit&&eyeDirection(raw,parent,edit,true);
  if(!proposal)return allowNeutral?neutralGazeEcho(raw,parent,edit):null;
  const {task}=proposal.edit.target,eye=proposal.edit.eyes[0];
  const old=parent.r12Plan.eyes.find(event=>event.id===task);
  return {edit,task,side:eye.side,direction:eye.direction,unchanged:old?.direction===eye.direction};
 });
 if(allowPreservedTarget&&pairs.length===2&&pairs.filter(Boolean).length===1){
  const known=pairs.find(Boolean),missing=pairs.findIndex(p=>!p);
  if(!known.unchanged)pairs[missing]=preservedGazeWithReturnReference(raw,parent,raw.plan.edits[missing],known,text);
 }
 if(pairs.some(p=>!p)||new Set(pairs.map(p=>p.task+':'+p.side)).size!==pairs.length)return raw;
 const changed=pairs.filter(p=>!p.unchanged);
 if(changed.length!==1)return raw;
 log.push({rule:'bailian-unchanged-gaze-echoes-1',retained:pairs.filter(p=>p.unchanged)
  .map(({task,side,direction,authored_task,quote})=>({task,side,direction,...(authored_task?{authored_task,quote}:{})})),semantic_change:false});
 return {...raw,plan:{...raw.plan,edits:[changed[0].edit]}};
}

function bodyAmplitude(raw,parent,edit){
 if(!['amplitude','pose'].includes(edit.kind)||raw.intent!==undefined||
    !keys(raw.plan,['operation','edits'])||!keys(edit,['kind','target','value']))return null;
 const old=selected(parent.r12Plan.tasks,edit.target);
 if(!old||!BODY.includes(old.part))return null;
 const limits=require('./r15-operations.cjs').definitions.amplitude;
 const prior=old.amplitude??1;
 let value=edit.value;
 if(edit.kind==='pose'){
  if(old.tool!=='move'||!value||typeof value!=='object'||Array.isArray(value))return null;
  const task={name:old.name,part:old.part,tool:old.tool,pose:value,amplitude:prior};
  value=require('./r15-direct-edits.cjs').smallerOrLarger({task},old,null,parent,
   require('./r15-facts.cjs').models(parent.motion))?.value;
 }
 if(!Number.isFinite(value)||value<limits.min||value>limits.max||value===prior)return null;
 return {edit:{kind:'amplitude',target:{task:old.id},value},
  requirements:[requirement(value<prior?'amplitude_smaller':'amplitude_larger',old.part,{tasks:[old.name]})]};
}

function bodyAmplitudes(raw,parent,log){
 const edits=raw.plan.edits;
 if(edits.length<2||!edits.every(edit=>edit?.kind==='amplitude'))return null;
 const changes=edits.map(edit=>bodyAmplitude(raw,parent,edit));
 if(changes.some(change=>!change)||new Set(changes.map(c=>c.edit.target.task)).size!==changes.length)return null;
 for(const c of changes)log.push({rule:'bailian-selected-body-amplitude-1',target:c.edit.target.task,
  before_kind:'amplitude',amplitude:c.edit.value,semantic_change:false});
 return {...raw,intent:{requirements:changes.flatMap(c=>c.requirements)},plan:{...raw.plan,edits:changes.map(c=>c.edit)}};
}

function scopeHoldProtection(parent,edit,requirements,text,log){
 if(edit.kind!=='hold_after'||typeof text!=='string'||edit.value===undefined)return requirements;
 const target=selected(parent.r12Plan.tasks,edit.target);
 if(!target||!BODY.includes(target.part)||!requirements.some(r=>r.origin==='user_explicit'&&
    r.predicate==='hold'&&r.value===edit.value&&exactSubject(r,target.part)&&
    (!r.tasks?.length||r.tasks.some(ref=>refs(target,ref)))))return requirements;
 const clauses=text.split(/[，,。.!！？?；;\n]/u).map(s=>s.trim()).filter(Boolean);
 const evidence=clauses.find(s=>relativeStill.test(s));
 if(!evidence||clauses.some(s=>!relativeStill.test(s)&&wholeBodyReference.test(s)))return requirements;
 return requirements.map(r=>{
  if(r.origin!=='user_explicit'||r.predicate!=='preserve_body'||r.parts?.length||!whole(r)||r.axis||
     r.source_turn_id!==undefined&&r.source_turn_id!=='current'||r.quote!==undefined&&!relativeStill.test(r.quote))return r;
  const narrowed={...r,predicate:'preserve_unselected',parts:[...BODY.filter(p=>p!==target.part),...EYES],quote:r.quote??evidence};
  log.push({rule:'bailian-relative-protection-scope-1',target:target.id,from:r.predicate,to:narrowed.predicate,
   protected_parts:narrowed.parts,quote:evidence,semantic_change:false});
  return narrowed;
 });
}

function normalize(raw,parent,log=[],{acceptUnchangedBlinkAlias=false,preserveSwitchedCadence=false,
 preserveArmTiming=false,relativeProtection=false,holdPredicateAlias=false,compactEyeHold=false,compactEyeCount=false,
 singleEyeEdits=false,compactGaze=false,compactAmplitude=false,multipleAmplitudes=false,unchangedGazeEchoes=false,unchangedNeutralGaze=false,
 preservedEyeTarget=false,text}={}){
 if(!parent||raw?.action!=='draft'||raw.plan?.operation!=='modify'||
    ![undefined,'continue'].includes(raw.task_relation)||!Array.isArray(raw.plan.edits))return raw;
 if(unchangedGazeEchoes)raw=collapseUnchangedGazes(raw,parent,log,{allowNeutral:unchangedNeutralGaze,allowPreservedTarget:preservedEyeTarget,text});
 if(raw.plan.edits.length!==1)return multipleAmplitudes?bodyAmplitudes(raw,parent,log)??raw:raw;
 if(!raw.plan.edits[0])return raw;
 const [edit]=raw.plan.edits;
 const compact=compactTransfer(raw,parent,edit)||
  (acceptUnchangedBlinkAlias?unchangedBlinkAlias(raw,parent,edit)||unchangedArmAlias(raw,parent,edit):null);
 if(compact){
  const eye=compact.plan.edits[0].eyes?.[0];
  log.push({rule:'bailian-selected-side-transfer-1',target:edit.target.task,
   destination:edit.part??edit.task?.part??eye.side+'_eye',
   ...(preserveArmTiming&&!eye?{preserve_arm_timing:true}:{}),
   ...(preserveSwitchedCadence&&eye?{preserve_blink_cadence:true}:{}),semantic_change:false});
  return compact;
 }
 if(raw.intent!==undefined&&(!Array.isArray(raw.intent?.requirements)||!raw.intent.requirements.every(r=>
  r&&typeof r==='object'&&!Array.isArray(r)&&(r.parts===undefined||Array.isArray(r.parts)))))return raw;
 const eyePause=compactEyeHold&&eyeHold(raw,parent,edit,singleEyeEdits);
 if(eyePause){
  log.push({rule:'bailian-selected-eye-hold-1',target:eyePause.edit.target.task,seconds:edit.value,semantic_change:false});
  return {...raw,intent:{...raw.intent,requirements:eyePause.requirements},plan:{...raw.plan,edits:[eyePause.edit]}};
 }
 const countEdit=compactEyeCount&&eyeCount(raw,parent,edit,singleEyeEdits);
 if(countEdit){
  log.push({rule:'bailian-selected-eye-count-1',target:countEdit.edit.target.task,
   cycles:countEdit.edit.eyes[0].cycles,semantic_change:false});
  return {...raw,intent:{requirements:countEdit.requirements},plan:{...raw.plan,edits:[countEdit.edit]}};
 }
 const gazeEdit=compactGaze&&eyeDirection(raw,parent,edit,compactAmplitude);
 if(gazeEdit){
  log.push({rule:'bailian-selected-eye-direction-1',target:gazeEdit.edit.target.task,
   direction:gazeEdit.edit.eyes[0].direction,
   ...(gazeEdit.edit.target.part?{split_part:gazeEdit.edit.target.part,split_name:gazeEdit.edit.eyes[0].name}:{}),
   semantic_change:false});
  return {...raw,intent:{requirements:gazeEdit.requirements},plan:{...raw.plan,edits:[gazeEdit.edit]}};
 }
 const magnitude=compactAmplitude&&bodyAmplitude(raw,parent,edit);
 if(magnitude){
  log.push({rule:'bailian-selected-body-amplitude-1',target:magnitude.edit.target.task,
   before_kind:edit.kind,amplitude:magnitude.edit.value,semantic_change:false});
  return {...raw,intent:{requirements:magnitude.requirements},plan:{...raw.plan,edits:[magnitude.edit]}};
 }
 const actual=parent.r12Body.tasks.find(row=>row.id===edit.target?.task||row.name===edit.target?.task);
 const direct=raw.intent&&canonicalBlink(raw,parent,edit)||
  ((raw.intent&&edit.kind!=='hold_after'||acceptUnchangedBlinkAlias&&(!raw.intent||relativeProtection))?
   canonicalHold(raw,parent,edit,actual,holdPredicateAlias):null);
 if(direct){
  if(direct.alias)log.push({rule:'bailian-arrival-hold-predicate-alias-1',target:edit.target.task,
   before:'hold_after_arrival',after:'hold',semantic_change:false});
  const requirements=relativeProtection?scopeHoldProtection(parent,direct.edit,direct.requirements,text,log):direct.requirements;
  if(edit.kind!=='hold_after'||!raw.intent)log.push({rule:edit.kind==='replace_eyes'?'bailian-selected-blink-shape-1':'bailian-selected-hold-shape-1',
   target:edit.target.task,semantic_change:false});
  return {...raw,intent:{...raw.intent,requirements},plan:{...raw.plan,edits:[direct.edit]}};
 }
 if(edit.kind!=='replace_task'||!raw.intent)return raw;
 const old=selected(parent.r12Plan.tasks,edit.target),expanded=armTransfer(parent,old,edit.task?.part);
 if(!expanded||!raw.intent.requirements.some(r=>r.origin==='user_explicit'&&directions.has(r.predicate)&&exactSubject(r,edit.task.part)))return raw;
 if(raw.intent.requirements.some(r=>r.origin==='user_explicit'&&r.parts?.includes(old.part)&&r.predicate!=='stationary'))return raw;
 const requirements=[...raw.intent.requirements];
 if(!requirements.some(r=>r.predicate==='stationary'&&r.origin==='user_explicit'&&exactSubject(r,old.part)&&!r.axis&&whole(r)))
  requirements.push(requirement('stationary',old.part));
 log.push({rule:'bailian-selected-arm-transfer-scope-1',target:old.id,destination:edit.task.part,semantic_change:false});
 return {...raw,intent:{...raw.intent,requirements}};
}

const ARM_TIMING_RULE='r15-transferred-arm-timing-1';

function armTiming(plan,parent){
 if(!parent)return null;
 const transfer=plan.normalization?.find(row=>row.rule==='bailian-selected-side-transfer-1'&&row.preserve_arm_timing);
 if(!transfer)return null;
 const task=parent.r12Body.tasks.find(t=>refs(t,transfer.target));
 if(!task||!plan.tasks.some(t=>t.id===task.id&&t.part===transfer.destination)||task.part===transfer.destination)return null;
 const elapsed=parent.bodyPlan.final_return?.actual_duration_s;
 return {rule:ARM_TIMING_RULE,id:task.id,part:transfer.destination,start_s:task.start_s,
  approach_s:task.arrival_s-task.start_s,hold_s:task.hold_end_s-task.arrival_s,
  return_s:plan.end==='standby'&&!plan.end_scope?.length&&Number.isFinite(elapsed)&&elapsed>=.1&&elapsed<=3?elapsed:null,
  parent_version_id:parent.record.plan_version.version_id};
}

module.exports={normalize,armTiming,ARM_TIMING_RULE};
