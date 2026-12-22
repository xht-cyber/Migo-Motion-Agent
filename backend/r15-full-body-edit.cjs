'use strict';

const {hash}=require('./plan-version.cjs');
const MODE='full_body';
const GUIDE='用户要求整体重新安排或优化已有动作、未指定哪些部位、事件或具体参数要改时，返回 {action:"design",operation:"modify",edit_mode:"full_body"}。例如“整体自然一点”“重新编排得更流畅”。明确指定某个部位、动作点、次数、时长或视线时，返回普通 modify，省略 edit_mode，沿用局部编辑。单纯问原因、评价或说明不制作。';

function expand(raw,parent,mode,log,fail){
 if(mode!==MODE)return raw;
 const previous=parent.r12Plan,original=raw?.plan;
 if(raw?.action!=='draft'||original?.operation!=='modify'||!Array.isArray(original.tasks)||!original.tasks.length||original.tasks.length>12)
  fail('OPERATION','整体修改需要一份完整的身体任务方案',{path:'plan.tasks',expected:'One to twelve body tasks under plan.tasks'});
 if(Object.hasOwn(original,'eyes')||Object.hasOwn(original,'edits')||Object.hasOwn(raw.intent||{},'allowed_changes'))
  fail('PROTECTION','整体身体方案只提交身体任务，眼部和修改权限由程序继承',{allowed_fix:'Return plan.tasks with the complete body design. Do not supply eyes, edits or allowed_changes.'});
 const fields=Object.keys(require('./r12-plan.cjs').schema.properties.tasks.items.properties)
  .filter(k=>!['quote','source_turn_id'].includes(k));
 const pick=task=>Object.fromEntries(fields.filter(k=>Object.hasOwn(task,k)).map(k=>[k,task[k]]));
 const names=new Set(),edits=[];
 for(const task of original.tasks){
  if(!task||typeof task.name!=='string'||!task.name.trim()||names.has(task.name))
   fail('REFERENCE','完整身体方案中的任务必须有唯一名称',{actual:task?.name});
  names.add(task.name);
  const old=previous.tasks.find(t=>t.name===task.name);
  if(old&&old.part!==task.part)fail('PROTECTION','沿用父版任务名时需保留它的部位',{task:task.name,expected:old.part,actual:task.part});
  if(!old)edits.push({kind:'add_task',task});
  else if(hash(pick(old))!==hash(pick(task))||Object.keys(task).some(k=>!fields.includes(k)&&!['quote','source_turn_id'].includes(k)))
   edits.push({kind:'replace_task',target:{task:old.id},task});
 }
 const removed=previous.tasks.filter(t=>!names.has(t.name)).map(t=>t.id);
 if(removed.length)edits.push({kind:'remove_task',target:{tasks:removed}});
 const {tasks,end,end_scope,...plan}=original;
 if(end_scope!==undefined&&end===undefined)fail('FORMAT','明确回位范围时需同时提供末态',{path:'plan.end'});
 if(end!==undefined&&(end!==previous.end||end_scope!==undefined&&hash(end_scope)!==hash(previous.end_scope)))
  edits.push({kind:'set_end',end,...(end_scope===undefined&&end===previous.end&&previous.end_scope?{end_scope:previous.end_scope}:end_scope===undefined?{}:{end_scope})});
 if(!edits.length)fail('NO_EFFECT','完整身体方案与原版相同，请给出用户授权的实际改动');
 const intent={...raw.intent,allowed_changes:{body:'design',eyes:'preserve',task_ids:[],
  fields:['add_task','replace_task','remove_task','start','end'],preserve_duration:false}};
 log.push({rule:'complete-body-to-edits-1',ordered_body_tasks:[...names],edit_kinds:edits.map(e=>e.kind),eye_scope:'preserve'});
 return{...raw,intent,plan:{...plan,edits}};
}

module.exports={MODE,GUIDE,expand};
