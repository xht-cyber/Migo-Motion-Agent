'use strict';
// Shared scope and constraint semantics for the single canonical plan.
const copy=structuredClone;
function select(tasks,s={},fail){
 let list=tasks.filter(t=>(!s.part||(s.part==='arms'?/^(left|right)_arm$/.test(t.part):t.part===s.part))&&(!s.task||[t.name,t.id,t.group_name].includes(s.task))&&(!s.tasks||s.tasks.some(n=>[t.name,t.id,t.group_name].includes(n)))&&(!s.ordinal||t.ordinal===s.ordinal)&&(!s.from_ordinal||t.ordinal>=s.from_ordinal)&&(!s.to_ordinal||t.ordinal<=s.to_ordinal));
 const multiple=s.all===true||s.tasks?.length||s.from_ordinal!==undefined||s.to_ordinal!==undefined;
 if(!list.length||!multiple&&list.length!==1)fail('REFERENCE',list.length?'请说明要修改其中哪一个动作，或说明全部修改':'没有找到所选动作，原版本保持不变',{selector:s,candidates:list.map(t=>({name:t.name,part:t.part,ordinal:t.ordinal}))});
 return list;
}
// Scalar part attributes operate on that part's task collection. Content/count edits remain singular.
function attributeSelector(p,e,fail){const s=copy(e.target||{});if(!['migo-local-semantics-5','migo-local-semantics-6','migo-local-semantics-7'].includes(p.language_policy)||!['tempo','amplitude'].includes(e.kind)||!s.part||s.task||s.tasks||s.ordinal||s.from_ordinal!==undefined||s.to_ordinal!==undefined||s.all!==undefined)return s;
 const singular=/(?:其中|某)(?:一个|一段|个|段)|第[一二两三四五六七八九十0-9]+(?:个|段)|(?:这|那)(?:个|一段|段)(?:头部)?动作|选一个/.test(e.quote);
 if(singular&&p.tasks.filter(t=>s.part==='arms'?/arm$/.test(t.part):t.part===s.part).length>1)fail('REFERENCE','本次指向一个具体动作，请明确实际任务；未把单个要求扩大到整个部位',{selector:s,quote:e.quote});
 s.all=true;p.normalization.push({rule:'part-attribute-collection-1',field:e.kind,source:e.quote,effective_selector:copy(s)});return s;
}
function affirmative(text){
 return text.split(/[，,；;。\n]/).map(x=>x.trim()).filter(Boolean).filter(q=>! /^(?:请)?(?:不要|不能|不许|禁止|别|无需|不必|不需要|没有要求)/.test(q));
}
function globalFixed(q){return /不动|保持静止|始终静止|固定|不要动|别动|不许动|不得动|不能动|禁止.*动/.test(q)&&(!/完成后|到位后|结束后|抬起后|移开后|随后|这.{0,3}秒/.test(q)||/全程|始终|从头到尾/.test(q));}
function forbidden(text){
 const out=[];for(const q of text.split(/[，,；;。\n]/)){for(const [kind,re] of [['pitch',/(?:不要|不许|禁止|别)(?:再)?点头/],['wave',/(?:不要|不许|禁止|别)(?:再)?(?:挥手|摆手|招手)/]])if(re.test(q))out.push({kind,quote:q.trim()});
 if(/只(?:左右|向左右|向两侧)(?:转头|看)|只(?:做)?左右转头/.test(q))for(const kind of ['pitch','roll','lift'])out.push({kind,quote:q.trim()});}
 return out;
}
function updateFixed(previous,current,edits,fail,text,policy,facts){if(policy==='migo-local-semantics-7')return require('./r12-facts.cjs').updateFixed(previous,facts,edits,fail);
 const fixed=new Set([...(previous||[]),...(current||[])]),events=[];
 for(const e of edits||[]){if(e.kind!=='constraints')continue;
  for(const part of e.release_fixed||[]){const parts=policy==='migo-local-semantics-7'?require('./r12-facts.cjs').parts:require('./r12-plan.cjs').parts,mentioned=parts(e.quote).includes(part)||/全部|所有|全身/.test(e.quote),permission=/(?:允许|可以|解除|取消|不再|不用|不必)/.test(e.quote),newMotion=affirmative(e.quote).some(q=>parts(q).includes(part)&&!globalFixed(q)&&/点头|转头|侧头|歪头|抬|挥|摆|运动|活动|转动/.test(q));if(!text.includes(e.quote)||!mentioned||!permission&&!newMotion)fail('SOURCE','解除限制必须绑定本轮明确许可或该部位的新运动要求',{edit:e,part});fixed.delete(part);events.push({field:'fixed',part,operation:'release',source:e.quote});}
  for(const part of e.fixed||[]){if(!/(?:不动|别动|固定|禁止|不要动)/.test(e.quote))fail('SOURCE','新增固定限制缺少原话依据',{edit:e});fixed.add(part);events.push({field:'fixed',part,operation:'add',source:e.quote});}
 }
 return {fixed:[...fixed],events};
}
function semantic(p,fail){
 if(p.language_policy==='migo-local-semantics-7')require('./r12-facts.cjs').semantic(p,fail);
 if(p.operation==='create'&&p.language_policy==='migo-local-semantics-6')for(const t of p.tasks){if(t.tool==='hold')continue;const actors=require('./r12-plan.cjs').parts(t.source?.quote||t.quote||'');const genericArm=/arm$/.test(t.part)&&/(?:手|臂|胳膊)/.test(t.source?.quote||'')&&!/(?:左|右)(?:手|臂|胳膊)/.test(t.source?.quote||'');if(actors.length&&!actors.includes(t.part)&&!genericArm){const targetCoordination=t.part==='head'&&p.tasks.some(r=>r.tool==='region'&&r.region?.includes('head')&&[t.id,t.name,t.group_name].includes(r.start?.after));if(!targetCoordination)fail('CONTENT','动作部位与引用原文的明确对象不同',{task:t.name,part:t.part,source_parts:actors,source:t.source});}}

 if(p.operation==='create'&&p.language_policy!=='migo-local-semantics-7'&&!/设计|创作|编排|安排|自创/.test(p.original_input)){
  const requested=new Set(p.ledger.clauses.flatMap(c=>c.parts));if(/张望|观察(?:左右|两边|两侧)/.test(p.original_input))requested.add('head');const eyeRequest=/眼|眨/.test(p.original_input),bodyRequest=/抬|挥|摆|手|臂|头|胳膊/.test(p.original_input.replace(/眼(?:睛|部|神)?/g,''));
  for(const t of p.tasks){const coordination=t.part==='head'&&p.tasks.some(r=>r.tool==='region'&&r.region?.includes('head')&&[t.id,t.name,t.group_name].includes(r.start?.after));if((p.language_policy!=='migo-local-semantics-6'&&requested.size&&!requested.has(t.part)||!requested.size&&eyeRequest&&!bodyRequest&&(p.language_policy!=='migo-local-semantics-6'||t.tool!=='hold'))&&!coordination)fail('COVERAGE','计划增加了未要求的身体部位或运动',{task:t.name,part:t.part,requested_parts:[...requested]});}
 }
 for(const c of p.ledger.clauses){const q=c.quote;if(/不要|禁止|不必|别/.test(q))continue;
  if(/抬(?:起|高)|举起|抬手/.test(q)&&!/挥|摆|往返|来回/.test(q))for(const t of p.tasks.filter(t=>t.source?.kind!=='inherited'&&t.source?.start<c.end&&t.source?.end>c.start&&/arm$/.test(t.part))){if(['wave','oscillate','nod'].includes(t.tool))fail('CONTENT','抬起/到位要求不能被替换成重复摆动',{task:t.name,quote:q,actual:t.tool});}
 }
 for(const f of p.ledger.forbidden||[]){if(f.kind==='wave')for(const t of p.tasks)if(/arm$/.test(t.part)&&['wave','oscillate'].includes(t.tool))fail('CONTENT','计划包含原话禁止的摆动',{task:t.name,source:f.quote});}
 if(p.operation==='modify'){
  const edits=p.model_candidate.edits||[],kinds=new Set(edits.map(e=>e.kind));
  for(const [required,re] of [['tempo',/(?:整体|全组|头部动作都|全部).*?(?:慢|快)|(?:节奏|速度).*?(?:慢|快)/],['amplitude',/幅度.*(?:小|大|缩)|(?:缩小|放大).*幅度/],['remove_task',/(?:删除|去掉|删掉).*(?:动作|那段|挥手|抬手|点头)/]])if(re.test(p.original_input)&&!kinds.has(required))fail('COVERAGE','本轮修改还有实质要求未执行',{required_operation:required,request:p.original_input});
  for(const c of p.ledger.clauses)for(const [field,re]of [['tempo',/慢|快|节奏|速度/],['amplitude',/幅度|缩小|放大/]])if(/都|全部|所有|各段|那部分|整体|整组|全组/.test(c.quote)&&re.test(c.quote)){
   const before=c.quote.split(re)[0],parts=require('./r12-plan.cjs').parts(before),required=p.tasks.filter(t=>!parts.length||/整体|整组|全组/.test(before)||parts.includes(t.part)),global=p.changes.some(x=>x.kind===field&&!x.target),changed=new Set(p.changes.filter(x=>x.field===field).map(x=>x.task));
   if(!global&&required.some(t=>!changed.has(t.id)))fail('COVERAGE','集合修改没有覆盖全部指定动作',{field,source:c.quote,required:required.map(t=>t.name),actually_changed:[...changed]});
  }
 }
}
function rebind(tasks,eyes,removed,edit,fail){
 const names=new Set(removed.flatMap(t=>[t.id,t.name,t.group_name]));
 const mapped=name=>{const row=(edit.rebind||[]).find(x=>x.from===name);if(row){if(!tasks.some(t=>[t.id,t.name,t.group_name].includes(row.to)))fail('REFERENCE','替换引用的目标不存在',{reference:row});return{after:row.to,event:row.event||'hold_end'};}
 const old=removed.filter(t=>[t.id,t.name,t.group_name].includes(name));if(old.length===1&&old[0].start?.after&&!names.has(old[0].start.after))return copy(old[0].start);
 fail('REFERENCE','删除的动作仍被其他动作或眼部引用，请说明改为跟随哪个动作',{deleted:name,action:'指定新的时间参照后重试，父版本未改变'});};
 for(const t of tasks)if(names.has(t.start?.after))t.start=mapped(t.start.after);
 for(const e of eyes)if(names.has(e.at?.task)){const m=mapped(e.at.task);e.at={...e.at,task:m.after,event:m.event};}
}
module.exports={attributeSelector,select,affirmative,globalFixed,forbidden,updateFixed,semantic,rebind};
