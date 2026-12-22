'use strict';

const HEAD_ROLL='r15-typed-head-roll-direction-1';
const EVENT_SUBJECTS='r15-linked-event-subjects-1';
const arms=['left_arm','right_arm'];
const eyes=['left_eye','right_eye'];
const list=value=>Array.isArray(value)?value:[];

function bodySubjects(task){
 return task?.part==='arms'?arms:['head',...arms].includes(task?.part)?[task.part]:[];
}
function eyeSubjects(event){
 return event?.side==='both'?eyes:event?.side==='left'?eyes.slice(0,1):event?.side==='right'?eyes.slice(1):[];
}

function supersedesEye(edit,event){
 if(edit?.kind!=='replace_eyes'||!edit.target)return false;
 const t=edit.target;
 const inSide=!t.part||t.part==='eyes'||t.part===event.side+'_eye';
 return inSide&&(t.all===true||[t.task,...list(t.tasks)].some(ref=>ref&&(ref===event.id||ref===event.name)));
}

function bind(candidate,parent,log,{effectiveEyeReferences=false,parallelParticipants=false}={}){
 const requirements=candidate.intent_contract?.requirements;
 if(!Array.isArray(requirements))return;
 const references=new Map();
 function add(subjects,names){
  if(!subjects.length)return;
  for(const name of new Set(names.filter(name=>typeof name==='string'&&name))){
   const matches=references.get(name)||[];
   matches.push(subjects);
   references.set(name,matches);
  }
 }
 const edits=list(candidate.edits);
 for(const task of [...list(candidate.tasks),...edits.flatMap(e=>e?.task?[e.task]:[])])
  add(bodySubjects(task),[task?.name]);
 for(const event of [...list(candidate.eyes),...edits.flatMap(e=>list(e?.eyes))]){
  const bound=effectiveEyeReferences&&log.find(row=>row.rule==='r15-bound-edited-eye-event-1'&&
   row.name===event?.name);
  add(eyeSubjects(event),[event?.name,event?.id,bound?.previous_eye_id,bound?.model_alias]);
 }
 if(candidate.operation==='modify'&&parent){
  const tasks=parent.r12Plan.tasks.filter(t=>!edits.some(e=>
   ['replace_task','remove_task'].includes(e?.kind)&&[t.id,t.name,t.group_name].includes(e.target?.task)));
  const expandedNames=new Map();
  for(const task of tasks){
   add(bodySubjects(task),[task.id,task.name]);
   if(task.group_name&&task.group_name!==task.name){
    const group=expandedNames.get(task.group_name)||[];
    group.push(...bodySubjects(task));
    expandedNames.set(task.group_name,group);
   }
  }
  for(const [name,parts] of expandedNames)add([...new Set(parts)],[name]);
  for(const event of parent.r12Plan.eyes){
   if(effectiveEyeReferences&&edits.some(edit=>supersedesEye(edit,event)))continue;
   add(eyeSubjects(event),[event.id,event.name]);
  }
 }
 for(const r of requirements){
  if(!r||r.origin==='inherited')continue;
  if(r.predicate==='direction'&&r.parts?.length===1&&r.parts[0]==='head'&&
     r.axis==='roll'&&['left','right'].includes(r.direction)&&(!r.space||r.space==='joint_scalar')){
   const before=r.direction;
   r.direction=before==='left'?'increase':'decrease';
   log.push({rule:HEAD_ROLL,requirement_id:r.id,before,after:r.direction,semantic_change:false});
  }
  if(!['before','parallel'].includes(r.predicate)||r.parts!==undefined||!list(r.tasks).length)continue;
  const other=list(r.other_tasks);
  if(!other.length&&!(parallelParticipants&&r.predicate==='parallel'&&r.other_tasks===undefined&&new Set(r.tasks).size>=2))continue;
  const links=[...r.tasks,...other];
  const matches=links.map(name=>references.get(name));
  if(!matches.every(row=>row?.length===1))continue;
  r.parts=[...new Set(matches.flat(2))];
  log.push({rule:EVENT_SUBJECTS,requirement_id:r.id,references:links,parts:r.parts,semantic_change:false});
 }
}

module.exports={bind,HEAD_ROLL,EVENT_SUBJECTS};
