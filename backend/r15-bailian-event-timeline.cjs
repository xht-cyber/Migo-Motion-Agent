'use strict';

const {isDeepStrictEqual:equal}=require('node:util');
const Events=require('./r15-events.cjs'),Expression=require('./eye-expression.cjs');
const arms=['left_arm','right_arm'],eyes=['left_eye','right_eye'];
const bodyParts=[...arms,'head'];
const parts=value=>Array.isArray(value)?[...new Set(value.flatMap(p=>p==='arms'?arms:p==='eyes'?eyes:[p]))]:[];
const sideParts=side=>side==='both'?eyes:eyes.filter(p=>p===side+'_eye');
const participants=node=>node.part?parts([node.part]):sideParts(node.side);
const setEqual=(a,b)=>a.length===b.length&&a.every(p=>b.includes(p));
const canonicalKind=e=>e==='start'?'motion_start':e==='end'?'motion_end':e;
const sameEvent=(a,b)=>!!a&&!!b&&a.task===b.task&&a.event===b.event&&(a.offset_s??0)===(b.offset_s??0);

function reference(raw,key,defaultEvent){
 if(!raw||typeof raw[key]!=='string'||!raw[key]||Object.keys(raw).some(k=>![key,'event','offset_s'].includes(k))||
    raw.offset_s!==undefined&&(!Number.isFinite(raw.offset_s)||raw.offset_s<0))return null;
 const event=canonicalKind(raw.event??defaultEvent);
 const ref={task:raw[key],event,...(raw.offset_s?{offset_s:raw.offset_s}:{})};
 return Events.validEndpoint(ref)?ref:null;
}

const start=node=>node.part?reference(node.start,'after','motion_end'):reference(node.at,'task','motion_start');
const neutralEye=node=>node.kind==='gaze'?node.direction==='center':
 Expression.isExpression(node.kind)&&node.level===Expression.neutral(node.kind);
const eyeHasTarget=node=>node.kind==='gaze'&&typeof node.direction==='string'||Expression.isExpression(node.kind)&&Number.isFinite(node.level);

function nodeIndex(body,eye){
 const index=new Map();
 for(const node of [...body,...eye])if(typeof node.name==='string'&&node.name)
  index.set(node.name,index.has(node.name)?null:node);
 return index;
}

function knownEvent(from,index){
 const source=index.get(from?.task);
 if(!source)return false;
 if(source.kind==='blink')return ['motion_start','motion_end'].includes(from.event);
 if(from.event.startsWith('continue_'))return source.tool==='continue';
 return ['motion_start','arrival','hold_start','hold_end','motion_end'].includes(from.event);
}

function rowFor(source,node,part,anchor){
 return {...source,predicate:'starts_at_event',parts:[part],tasks:[node.name],
  scope:{kind:'interval',from:{...anchor}},value:anchor.offset_s??0,unit:'seconds'};
}

function bindStarts(requirements,index,log){
 for(const r of requirements.slice()){
  if(!['starts_at','starts_at_event'].includes(r.predicate)||r.origin==='inherited'||r.tasks?.length!==1||
     r.predicate==='starts_at'&&r.value!==undefined&&!r.scope&&!r.other_tasks)continue;
  const node=index.get(r.tasks[0]);
  if(!node)continue;
  const from=start(node),available=participants(node),subjects=parts(r.parts);
  if(!knownEvent(from,index)||from.task===node.name||!available.length)continue;
  const expectedParts=subjects.length?subjects:available;
  const stated=r.scope?.kind==='interval'&&!r.scope.to?reference(r.scope.from,'task',null):null;
  if(expectedParts.some(part=>!available.includes(part))||r.scope!==undefined&&!sameEvent(stated,from)||
     r.value!==undefined&&r.value!==(from.offset_s??0)||r.unit!==undefined&&r.unit!=='seconds'||
     r.other_tasks!==undefined&&!equal(r.other_tasks,[from.task]))
   require('./r15-contract.cjs').fail('TIME','启动要求和动作表里的部位、触发事件或延迟不一致',{
    path:'intent.requirements.starts_at_event',declared:r,expected:{task:node.name,parts:available,from,value:from.offset_s??0,unit:'seconds'}
   });
  const normalized=expectedParts.map((part,i)=>{
   const row=rowFor(r,node,part,from);
   if(i>0)delete row.id;
   return row;
  });
  if(normalized.length===1&&equal(normalized[0],r))continue;
  requirements.splice(requirements.indexOf(r),1,...normalized);
  log.push({rule:'bailian-start-from-event-table-1',before:r,after:normalized,semantic_change:false});
 }
}

function bodyReturn(part,body,standbyPose){
 const lane=body.filter(t=>participants(t).includes(part)&&t.tool!=='hold');
 const last=lane.at(-1);
 return lane.length>1&&standbyPose(last,lane)?[last]:[];
}

function eyeReturn(part,events){
 return ['gaze','eyelid','smile'].flatMap(kind=>{
  const lane=events.filter(e=>e.kind===kind&&participants(e).includes(part)&&eyeHasTarget(e));
  const last=lane.at(-1);
  return lane.length>=2&&neutralEye(last)&&lane.slice(0,-1).some(e=>!neutralEye(e))?[last]:[];
 });
}

function completeReturnTargets({draft,body,eye,index,requirements,targets,anchor,standbyFor,standbyPose,log}){
 const missing=targets.filter(entry=>!entry.nodes.length);
 const duration=draft[require('./r15-bailian-typed-target.cjs').returnDuration];
 const held=require('./r15-default-ending.cjs').requestedHolds(requirements);
 if(missing.some(entry=>held.has(entry.part)))return false;
 const reserved=new Set(index.keys());
 const allocate=label=>{
  let name=label;
  for(let i=2;reserved.has(name);i++)name=label+'_'+i;
  reserved.add(name);return name;
 };
 const proposed=[];
 for(const entry of missing){
  const {part}=entry;
  if(bodyParts.includes(part)){
   const lane=body.filter(t=>participants(t).includes(part)&&t.tool!=='hold'),last=lane.at(-1);
   if(!last||last.round_trip||standbyPose(last,lane))return false;
   proposed.push({entry,list:body,field:'tasks',node:{name:allocate('standby_'+part),part,tool:'move',
    pose:standbyFor(part),duration_s:duration??.6,start:{after:anchor.task,event:anchor.event,...(anchor.offset_s?{offset_s:anchor.offset_s}:{})}}});
  }else{
   const last=['gaze','eyelid','smile'].map(kind=>eye.findLast(e=>e.kind===kind&&participants(e).includes(part)&&eyeHasTarget(e)))
    .filter(e=>e&&!neutralEye(e));
   if(last.length!==1)return false;
   const [{kind}]=last;
   const target=kind==='gaze'?{direction:'center'}:{level:Expression.neutral(kind)};
   proposed.push({entry,list:eye,field:'eyes',node:{name:allocate('standby_'+part),kind,
    side:part==='left_eye'?'left':'right',...target,at:{...anchor},hold_s:0,...(duration===undefined?{}:{move_s:duration})}});
  }
 }
 for(const {entry,list,field,node} of proposed){
  (draft.plan[field]??=[]).push(node);list.push(node);index.set(node.name,node);entry.nodes.push(node);
  log.push({rule:'bailian-return-task-from-event-table-1',part:entry.part,anchor,task:node.name});
 }
 return true;
}

function bindSharedReturn(draft,body,eye,index,log,{standbyPose,standbyFor,clockInput,actionRegistry}){
 const requirements=draft.intent.requirements;
 const declarations=requirements.filter(r=>r.predicate==='return_together'&&r.origin!=='inherited');
 if(declarations.length!==1||draft.plan.end==='hold'||draft.plan.end_scope)return new Set();
 const [r]=declarations,subjects=parts(r.parts);
 if(subjects.length<2||subjects.some(p=>!bodyParts.includes(p)&&!eyes.includes(p))||
    Object.keys(r).some(key=>!['id','origin','predicate','parts','quote','source_turn_id','label','scope','tasks'].includes(key)))return new Set();
 const declared=r.scope?.kind==='interval'&&!r.scope.to?reference(r.scope.from,'task',null):null;
 if(clockInput&&declared&&(actionRegistry||Array.isArray(r.tasks)))for(const t of body){
  const lanes=participants(t);
  if((r.tasks!==undefined&&!r.tasks.includes(t.name))||t.tool!=='move'||!lanes.length||lanes.some(p=>!subjects.includes(p))||
     !sameEvent(start(t),declared)||!Object.keys(t.pose||{}).length||Object.values(t.pose).some(v=>v!==0)||
     requirements.some(row=>['arrival_target','target','arm_elevation'].includes(row.predicate)&&row.tasks?.includes(t.name)))continue;
  const targets=lanes.map(standbyFor);
  if(targets.every(pose=>equal(pose,targets[0]))){
   const before=t.pose;
   t.pose=targets[0];
   if(!equal(before,t.pose))log.push({rule:'bailian-explicit-standby-target-1',task:t.name,before,after:t.pose});
  }
 }
 const namedEyeTracks=log.some(note=>note.rule==='bailian-return-on-named-eye-tracks-1'&&equal(note.tasks,r.tasks))?
  new Set(r.tasks):null;
 const each=subjects.map(part=>({part,nodes:bodyParts.includes(part)?bodyReturn(part,body,standbyPose):
  eyeReturn(part,eye).filter(node=>!namedEyeTracks||namedEyeTracks.has(node.name))}));
 const legacyGaze=!clockInput&&declared?.event==='hold_end'&&index.get(declared.task)?.kind==='gaze'&&subjects.some(p=>eyes.includes(p));
 if(each.some(entry=>!entry.nodes.length)){
  if(legacyGaze||!clockInput&&r.tasks!==undefined||!knownEvent(declared,index)||each.flatMap(entry=>entry.nodes).some(t=>!sameEvent(start(t),declared)))return new Set();
  if(!completeReturnTargets({draft,body,eye,index,requirements,targets:each,anchor:declared,standbyFor,standbyPose,log}))return new Set();
 }
 const targets=each.flatMap(({part,nodes})=>nodes.map(node=>({part,node,anchor:start(node)})));
 if(targets.some(t=>index.get(t.node.name)!==t.node||!knownEvent(t.anchor,index)||t.anchor.task===t.node.name))return new Set();
 const scheduled=targets[0].anchor;
 if(r.tasks!==undefined&&(!Array.isArray(r.tasks)||!r.tasks.every(name=>targets.some(t=>t.node.name===name))))return new Set();
 if(targets.some(t=>!sameEvent(t.anchor,scheduled))||r.scope!==undefined&&!sameEvent(declared,scheduled)){
  // Preserve the existing explicit-gaze compatibility path for its already
  // accepted representation. Contradictory authored checks remain enforced there.
  if(legacyGaze)return new Set();
  require('./r15-contract.cjs').fail('TIME','各部位回位未使用同一个触发事件',{
   path:'intent.requirements.return_together',declared:r.scope,actual:targets.map(t=>({part:t.part,task:t.node.name,anchor:t.anchor}))
  });
 }
 const normalized=targets.map(({part,node},i)=>{
  const row=rowFor(r,node,part,scheduled);
  if(i>0)delete row.id;
  return row;
 });
 requirements.splice(requirements.indexOf(r),1,...normalized);
 log.push({rule:'bailian-shared-return-from-event-table-1',before:r,after:normalized,semantic_change:false});
 return new Set(targets.filter(t=>body.includes(t.node)).map(t=>t.node.name));
}

function bind(draft,body,eye,log,standby){
 for(const r of draft.intent.requirements){
  if(r.origin==='inherited'||!Array.isArray(r.parts)||!r.parts.includes('arms')||r.parts.some(part=>typeof part!=='string'))continue;
  const before=r.parts;
  r.parts=[...new Set(before.flatMap(part=>part==='arms'?arms:[part]))];
  log.push({rule:'bailian-both-arm-subjects-1',before,after:r.parts,semantic_change:false});
 }
 const index=nodeIndex(body,eye);
 const returns=bindSharedReturn(draft,body,eye,index,log,standby);
 bindStarts(draft.intent.requirements,index,log);
 return returns;
}

const GUIDE='启动、续接和共同回位在动作表里引用同一个真实事件即可：身体用 start，眼部用 at。默认待机的回位任务仍写各自轨道。写共同回位的部位时用 return_together，只有事件无法从动作表唯一确定时才补 scope.from。无需给每个部位重复填秒数。';
module.exports={bind,GUIDE};
