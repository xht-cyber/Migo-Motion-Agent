'use strict';

// A local replacement changes the motion in a selected slot. The slot's
// reference names, group and incoming timing remain usable by the parent.
function bindNames(draft,previous,select,fail,log){
 const edits=draft.edits||[],aliases=new Map();
 const occupied=new Set([...previous.tasks,...previous.eyes,
  ...edits.flatMap(edit=>[edit.kind==='add_task'?edit.task:null,...edit.eyes||[]].filter(Boolean))]
  .flatMap(task=>[task.id,task.name,task.group_name]));
 for(const edit of edits.filter(edit=>edit.kind==='replace_task'&&edit.task)){
  let found;
  try{found=select(previous.tasks,edit.target);}catch(error){
   if(error.code!=='R15_SELECTOR')throw error;
   continue; // The normal edit dispatcher still validates the final selector.
  }
  if(found.length!==1)continue;
  const [old]=found,name=edit.task.name;
  if(name===old.name)continue;
  // These tokens already mean the selected slot or its entire existing group.
  // Leave their established meanings unchanged in the rest of the draft.
  if(name!==old.id&&name!==old.group_name){
   if(occupied.has(name)||aliases.has(name)&&aliases.get(name)!==old.id)
    fail('REFERENCE','替换草稿的任务别名与现有动作冲突',{
     task:old.id,alias:name,allowed_fix:'Keep the selected task ID or its existing name. Do not reuse another task or group name.'
    });
   aliases.set(name,old.id);
  }
  edit.task.name=old.name;
  log.push({rule:'r15-replacement-slot-name-1',task_id:old.id,before:name,after:old.name,semantic_change:false});
 }
 if(!aliases.size)return;
 const field=(object,key)=>{if(aliases.has(object?.[key]))object[key]=aliases.get(object[key]);};
 const list=(object,key)=>{if(Array.isArray(object?.[key]))object[key]=object[key].map(ref=>aliases.get(ref)??ref);};
 for(const edit of edits){
  field(edit.target,'task');list(edit.target,'tasks');list(edit,'order');
  field(edit.start,'after');field(edit.task?.start,'after');field(edit.task,'continues');
  for(const eye of edit.eyes||[]){field(eye.at,'task');field(eye.hold_until,'task');}
 }
 for(const r of draft.intent_contract.requirements.filter(r=>r.origin!=='inherited')){
  list(r,'tasks');list(r,'other_tasks');field(r.scope?.from,'task');field(r.scope?.to,'task');
 }
}

module.exports={bindNames};
