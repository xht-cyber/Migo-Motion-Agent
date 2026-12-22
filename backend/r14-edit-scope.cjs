'use strict';
// Local scope conversion on the existing plan. Original parent bytes are read-only.
const V=require('./plan-version.cjs');
const POLICY='migo-edit-scope-5',copy=structuredClone;
function actions(tasks){
 const counts={};return tasks.flatMap(t=>(t.tool==='sequence'?t.points:[null]).map((point,i)=>({task:t.name,task_id:t.id,part:t.part,part_action_ordinal:counts[t.part]=(counts[t.part]||0)+1,...(point?{point_ordinal:i+1,pose:copy(point.pose)}:{})})));
}
function scopedTarget(p,e,api){
 if(![POLICY,'migo-edit-scope-4','migo-edit-scope-3','migo-edit-scope-2','migo-edit-scope-1'].includes(p.edit_policy))return null;
 const pattern=p.edit_policy!=='migo-edit-scope-1'?/第([一二两三四五六七八九十\d]+)(?:个|段)(?:的)?(头部|头|左臂|左手|右臂|右手)(?:动作|运动)?/:/第([一二两三四五六七八九十\d]+)(?:个|段)(?:的)?(头部|头|左臂|左手|右臂|右手)(?:动作|运动)/;const m=e.quote.match(pattern),reverse=[POLICY,'migo-edit-scope-4','migo-edit-scope-3'].includes(p.edit_policy)&&e.quote.match(/(头部|头|左臂|左手|右臂|右手)(?:的)?第([一二两三四五六七八九十\d]+)(?:个|段)(?:动作|运动)?/),point=e.target?.point_ordinal;
 if(!m&&!reverse&&point===undefined)return null;
 let row;
 if(m||reverse){const part=api.parts(m?m[2]:reverse[1])[0],n=require('./r12-plan.cjs').number(m?m[1]:reverse[2]);row=actions(p.tasks).find(x=>x.part===part&&x.part_action_ordinal===n);}
 else row=actions(p.tasks).find(x=>[x.task,x.task_id].includes(e.target?.task)&&x.point_ordinal===point);
 if(!row)api.fail('REFERENCE','没有找到原话指定的部位内动作段',{selector:e.target,source:e.quote,available_actions:actions(p.tasks)});
 if(e.target?.task&&![row.task,row.task_id,p.tasks.find(t=>t.id===row.task_id).group_name].includes(e.target.task)||point!==undefined&&point!==row.point_ordinal)api.fail('REFERENCE','候选目标与原话指定的动作段不同',{selector:e.target,expected:row});
 return row;
}
function replacePoint(p,e,row,api){
 const t=p.tasks.find(t=>t.id===row.task_id),raw=e.task,index=row.point_ordinal-1;
 if(!raw||raw.part!==t.part||!['move','tilt','sequence'].includes(raw.tool))api.fail('REFERENCE','段内替换需要同部位的到位或多姿态设计，不能替换整个父任务',{target:row,allowed_tools:['move','tilt','sequence']});
 if(require('./r12-plan.cjs').literals(e.quote).some(n=>n.unit==='seconds')||t.duration_s!==undefined)api.fail('TIME_CONFLICT','该段内替换含显式或整段时长；需要先明确各段时间分配，原版本保留',{target:row});
 const before=copy(t.points),source=api.span(p.original_input,e.quote),amplitude=raw.amplitude||1,prior=Object.assign({},...before.slice(0,index).map(pt=>pt.pose));
 let pts=raw.tool==='sequence'?copy(raw.points):[{pose:copy(raw.pose||(raw.part==='head'?{roll:.12}:{upper:-.15,lower:.1})),move_s:raw.duration_s||before[index].move_s||1.2,hold_s:raw.hold_s||0}];
 if([POLICY,'migo-edit-scope-4','migo-edit-scope-3'].includes(p.edit_policy)&&raw.tool==='sequence'&&pts?.length===before.length&&before.length>1){
  const protectedIndexes=before.map((_,i)=>i).filter(i=>i!==index),same=(a,b)=>V.hash(a.pose)===V.hash(b.pose)&&Math.abs((a.move_s||1.2)-(b.move_s||1.2))<1e-9&&Math.abs((a.hold_s||0)-(b.hold_s||0))<1e-9;
  if(!protectedIndexes.every(i=>same(pts[i],before[i])))api.fail('PROTECTION','整序列候选改动了未选中的动作段',{from_path:'edits.task.points',point_ordinal:index+1,protected_points:protectedIndexes.map(i=>i+1)});
  p.normalization.push({rule:'whole-sequence-to-selected-point-1',source,from_path:'edits.task.points',selected_index:index,preserved_points:protectedIndexes,reason:'Only the uniquely selected point changes; all other model points exactly match the read-only parent design'});pts=[pts[index]];
 }
 if(!pts?.length)api.fail('FORMAT','段内替换缺少实际目标');
 for(const pt of pts){for(const axis of Object.keys(pt.pose))pt.pose[axis]=(prior[axis]??(axis==='lift'?.5:0))+amplitude*(pt.pose[axis]-(prior[axis]??(axis==='lift'?.5:0)));pt.move_s=(pt.move_s||1.2)*(t.tempo||1)/(raw.tempo||t.tempo||1);Object.assign(prior,pt.pose);}
 t.points.splice(index,1,...pts);
 p.normalization.push({rule:p.edit_policy,source,model_target:copy(e.target),effective:{task:t.name,point_ordinal:row.point_ordinal},model_start:raw.start||null,temporal_relation:'Retain earlier points and insert the replacement at this point; no restart of the enclosing task'});
 p.changes.push({task:t.id,field:'points',before,after:copy(t.points),source,partial_replace:{point_index:index,new_points:pts.length,protected_prefix:index,protected_suffix:before.length-index-1,requested_tool:raw.tool}});
 return true;
}
function preserve(p,parent,before,after,oldModels,newModels,Core,fail){
 const c=p.changes.find(c=>c.task===before.id&&c.partial_replace);if(!c)return null;
 const d=c.partial_replace,a=c.before,z=p.tasks.find(t=>t.id===before.id).points;
 if(V.hash(a.slice(0,d.point_index))!==V.hash(z.slice(0,d.point_index))||V.hash(a.slice(d.point_index+1))!==V.hash(z.slice(d.point_index+d.new_points)))fail('PROTECTION','未要求替换的序列目标或时间被改写');
 const old=parent.r12Body.tasks.find(t=>t.id===before.id),now=after,M=Core.M;
 let oldEnd=old.start_s,newEnd=now.start_s;for(let i=0;i<d.protected_prefix;i++){oldEnd+=old.points[i].move_s+old.points[i].hold_s;newEnd+=now.points[i].move_s+now.points[i].hold_s;}
 if(Math.abs(oldEnd-old.start_s-(newEnd-now.start_s))>1e-8)fail('PROTECTION','未修改的前段实际时长变化');
 for(const id of Core.parts[before.part])for(let i=0;i<=40;i++){const dt=(oldEnd-old.start_s)*i/40,x=M.evaluate(oldModels.find(m=>m.id===id),old.start_s+dt,-1),y=M.evaluate(newModels.find(m=>m.id===id),now.start_s+dt,-1);if(x.some((v,k)=>Math.abs(v-y[k])>1e-7))fail('PROTECTION','未修改的前段实际曲线变化',{task:before.name,id,at_s:dt});}
 return{task:before.id,partial_sequence_replace:true,protected_prefix_points:d.protected_prefix,protected_suffix_targets:d.protected_suffix,actual_prefix_curve_preserved:true};
}
function audit(p,result,models,fail){
 const Core=require('./runtime-v04/core.cjs'),M=Core.M,axes=require('./r12-compile.cjs').axes;
 for(const n of p.normalization.filter(n=>n.rule==='append-after-complete-parent-timeline-2')){const t=result.tasks.find(t=>t.id===n.task);if(!t||t.start_s<n.parent_duration_s-1e-8)fail('TIME','新增动作早于原有完整时间轴结束',{task:n.task,expected_not_before_s:n.parent_duration_s,actual_s:t?.start_s,source:n.source});}
 for(const c of p.changes.filter(c=>c.partial_replace)){
  const t=result.tasks.find(t=>t.id===c.task),d=c.partial_replace,lo=t.start_s+t.points.slice(0,d.point_index).reduce((n,x)=>n+x.move_s+x.hold_s,0),hi=lo+t.points.slice(d.point_index,d.point_index+d.new_points).reduce((n,x)=>n+x.move_s+x.hold_s,0);
  const partial={...t,start_s:lo,end_s:hi,points:t.points.slice(d.point_index,d.point_index+d.new_points),source:c.source};
  if(t.part==='head')require('./r12-facts.cjs').auditHead(p,{tasks:[partial]},models,[],fail);
  if(/arm$/.test(t.part)&&/抬起|抬高|举起|抬手/.test(c.source.quote)&&!/挥|摆|往返|来回/.test(c.source.quote)){const m=models.find(m=>m.id===axes[t.part].upper);if(M.evaluate(m,hi,-1)[0]<=M.evaluate(m,lo,-1)[0]+1e-7)fail('CONTENT','指定替换段的实际终点没有抬高',{source:c.source,interval_s:[lo,hi]});}
 }
}
function adjustPoint(p,e,row,api){
 const t=p.tasks.find(t=>t.id===row.task_id),from=row.point_ordinal-1,range=p.changes.find(c=>c.task===t.id&&c.partial_replace?.point_index===from)?.partial_replace,newCount=range?.new_points||1;
 const before=copy(t.points);for(const pt of t.points.slice(from,from+newCount)){
  if(e.kind==='tempo')pt.move_s=(pt.move_s||1.2)*(t.tempo||1)/e.value;
  else {const previous=Object.assign({},...t.points.slice(0,from).map(x=>x.pose));for(const axis of Object.keys(pt.pose))pt.pose[axis]=(previous[axis]??(axis==='lift'?.5:0))+e.value*(pt.pose[axis]-(previous[axis]??(axis==='lift'?.5:0)));}
 }
 p.normalization.push({rule:p.edit_policy,from_path:'edits.target',model_target:copy(e.target),effective:{task:t.name,point_ordinal:row.point_ordinal},field:e.kind,source:api.span(p.original_input,e.quote)});
 p.changes.push({task:t.id,field:'points',before,after:copy(t.points),source:api.span(p.original_input,e.quote),scoped_parameter:{kind:e.kind,value:e.value,point_index:from,count:newCount}});
}
function freezeProtected(p,parent){
 if([POLICY,'migo-edit-scope-4'].includes(p.edit_policy))freezeStructural(p,parent);if(![POLICY,'migo-edit-scope-4','migo-edit-scope-3','migo-edit-scope-2'].includes(p.edit_policy)||!p.changes.some(c=>c.partial_replace))return;
 if(p.tempo!==parent.r12Plan.tempo||p.amplitude!==parent.r12Plan.amplitude||p.changes.some(c=>c.task&&['tempo','amplitude'].includes(c.field)&&p.changes.some(d=>d.task===c.task&&d.partial_replace)))require('./r12-plan.cjs').fail('OPERATION','局部替换不能同时扩大参数作用范围并改动受保护前段',{from_path:'edits.target',allowed_repair:'将该参数绑定到实际选中的point_ordinal，或澄清是否允许修改前段；不隐式改变其他段'});
 for(const c of p.changes.filter(c=>c.partial_replace)){
  const t=p.tasks.find(t=>t.id===c.task),d=c.partial_replace,old=parent.r12Body.tasks.find(t=>t.id===c.task);
  if(V.hash(c.before.slice(0,d.point_index))!==V.hash(t.points.slice(0,d.point_index)))require('./r12-plan.cjs').fail('PROTECTION','未要求修改的前段设计发生变化');
  t.preserved_points=[];for(let i=0;i<old.points.length;i++)if(i<d.point_index||i>d.point_index)t.preserved_points.push({index:i<d.point_index?i:i+d.new_points-1,actual:copy(old.points[i])});
 }
 const changedParts=new Set(p.tasks.filter(t=>p.changes.some(c=>c.task===t.id&&c.field)).map(t=>t.part));p.preserved_tasks=parent.r12Body.tasks.filter(t=>!changedParts.has(t.part)&&t.tool!=='region'&&!p.tasks.find(x=>x.id===t.id)?.start?.after).map(x=>copy(x));
}
function freezeStructural(p,parent){
 const structural=p.changes.filter(c=>['added','removed','replaced'].includes(c.field));if(!structural.length||p.tempo!==parent.r12Plan.tempo||p.amplitude!==parent.r12Plan.amplitude)return;
 const changed=new Set(p.changes.filter(c=>c.task&&c.field).map(c=>c.task));let progress=true;while(progress){progress=false;for(const t of p.tasks)if(!changed.has(t.id)&&p.tasks.some(x=>changed.has(x.id)&&[x.id,x.name,x.group_name].includes(t.start?.after))){changed.add(t.id);progress=true;}}
 p.preserved_tasks=parent.r12Body.tasks.filter(t=>p.tasks.some(x=>x.id===t.id)&&!changed.has(t.id)).map(t=>{const row=copy(t),sum=row.points.reduce((n,x)=>n+x.move_s+x.hold_s,0),padding=sum-(row.hold_end_s-row.start_s);if(padding>1e-8){if(padding>row.points.at(-1).hold_s+1e-7)require('./r12-plan.cjs').fail('PROTECTION','历史保持区间无法与末尾自动填充分离',{task:t.id});row.points.at(-1).hold_s=Math.max(0,row.points.at(-1).hold_s-padding);}return row;});
 if(p.edit_policy===POLICY)bindCompleteParent(p,parent,structural);
 else for(const c of structural.filter(c=>c.field==='added')){const t=p.tasks.find(t=>t.id===c.task);if(!t||!/(?:全部|所有|原有|整组).*(?:动作|运动).*(?:结束|完成)后/.test(c.source.quote)||!['prior_tasks','group'].includes(t.start?.after))continue;const last=Math.max(0,...parent.r12Body.tasks.map(t=>t.hold_end_s)),tail=Math.max(0,parent.motion.Meta.Duration-last);if(tail>1e-8){const before=copy(t.start);t.start.offset_s=(t.start.offset_s||0)+tail;p.normalization.push({rule:'append-after-complete-parent-timeline-1',source:c.source,parent_version_id:parent.record.plan_version.version_id,parent_duration_s:parent.motion.Meta.Duration,before,effective:copy(t.start),reason:'All prior actions includes the already verified eye tail; keep the old body/eye timing and append after the full parent finishes'});}}
 p.normalization.push({rule:'preserve-unchanged-structural-edit-tracks-1',tasks:p.preserved_tasks.map(t=>t.id),parent_version_id:parent.record.plan_version.version_id,reason:'Unchanged tasks keep their actual curves and times; only runtime tail padding is re-derived for the new total duration'});
}
function bindCompleteParent(p,parent,structural){
 // Source spans belong to the immutable request. A relation can be in the
 // immediately preceding clause even when the model quotes only the action.
 const clauses=p.ledger.clauses,completion=/(?:全部|所有|原有|整组)[^，,；;。]*(?:动作|运动)[^，,；;。]*(?:结束|完成)后/;
 const completes=q=>completion.test(q)&&!/(?:不必|无需|不用|不要|别)(?:再)?等/.test(q);
 for(const c of structural.filter(c=>c.field==='added')){
  const t=p.tasks.find(t=>t.id===c.task),index=clauses.findIndex(x=>c.source.start<x.end&&x.start<c.source.end);
  if(!t||index<0)continue;
  const local=clauses[index],prior=clauses[index-1],relation=completes(local.quote)?local:prior&&completes(prior.quote)?prior:null;
  if(!relation)continue;
  const dep=t.start?.after,oldDependency=parent.r12Plan.tasks.some(x=>[x.id,x.name,x.group_name].includes(dep));
  // A dependency on a newly added task keeps its own sequential relation.
  // Its ancestor is anchored separately. Never replace a locked clock value.
  if(dep&&!oldDependency&&!['prior_tasks','group'].includes(dep))continue;
  if(t.start?.at_s!==undefined||t.start?.offset_s>0)require('./r12-plan.cjs').fail('TIME','完整结束后的追加与候选显式时刻需要定向确认',{task:t.id,start:t.start,source:relation});
  const before=copy(t.start||{});t.start={at_s:parent.motion.Meta.Duration};
  p.normalization.push({rule:'append-after-complete-parent-timeline-2',task:t.id,source:copy(relation),action_source:c.source,parent_version_id:parent.record.plan_version.version_id,parent_duration_s:parent.motion.Meta.Duration,before,effective:copy(t.start),reason:'The request explicitly places this addition after all original actions. Use the verified complete parent timeline, including its logical eye tail, regardless of the model local quote or last-body dependency.'});
 }
}
module.exports={POLICY,actions,scopedTarget,replacePoint,adjustPoint,freezeProtected,preserve,audit};
