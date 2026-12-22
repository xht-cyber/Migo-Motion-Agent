'use strict';
// Independent raw-turn ledger. Never infer requirements from returned operations.
const P=require('./body-group-plan.cjs'),V=require('./plan-version.cjs');
const N='([0-9.一二两三四五六七八九十半]+)',O='第([一二三四五\\d]+)段';
function extract(input,plan=null){
 const changes=[],protections=[],unsupported=[];let consumed=Array(input.length).fill(false);
 const mark=(start,quote)=>{for(let i=start;i<start+quote.length;i++)consumed[i]=true;return{kind:'user_explicit',quote,start};};
 const add=(kind,m,data)=>changes.push({id:'edit_'+(changes.length+1),kind,...data,source:mark(m.index,m[0])});
 const insert=new RegExp('在?'+O+'结束后[、，,\\s]*'+O+'开始前[，,\\s]*(?:增加|插入)\\s*'+N+'\\s*秒(?:停顿|停留|保持)','g');
 for(const m of input.matchAll(insert))add('insert_hold',m,{ordinal:P.number(m[1]),next_ordinal:P.number(m[2]),value:P.number(m[3])});
 for(const m of input.matchAll(new RegExp('(?:把|将)?'+O+'[的\\s]*(左|右)(?:手|臂)(?:的)?(?:挠(?:挠)?头|头侧来回|头侧往返)?(?:'+N+'次)?(?:往返|次数)?(?:改成|改为)\\s*'+N+'\\s*次','g')))add('set_cycles',m,{ordinal:P.number(m[1]),part:m[2]==='左'?'left_arm':'right_arm',value:P.number(m[4])});
 for(const m of input.matchAll(new RegExp('(?:把|将)?'+O+'结束后(?:的)?(?:停留|停顿|保持)(?:时间)?(?:改成|改为)\\s*'+N+'\\s*秒','g')))add('set_dwell',m,{ordinal:P.number(m[1]),value:P.number(m[2])});
 for(const m of input.matchAll(new RegExp('(?:删除|去掉|取消)'+O+'结束后(?:的)?(?:停留|停顿|保持)','g')))add('delete_hold',m,{ordinal:P.number(m[1])});
 for(const m of input.matchAll(new RegExp(O+'(?:保持不变|不变|照旧)','g')))protections.push({ordinal:P.number(m[1]),source:mark(m.index,m[0])});
 for(const m of input.matchAll(/其他不变|两段动作内容不变|两段动作内容保持不变/g))protections.push({all_except_changes:true,source:mark(m.index,m[0])});
 for(const m of input.matchAll(new RegExp(O+'[的\\s]*(左|右)(?:手|臂)(?:来回|往返)\\s*'+N+'\\s*次(?:就好|即可)','g')))add('set_cycles',m,{ordinal:P.number(m[1]),part:m[2]==='左'?'left_arm':'right_arm',value:P.number(m[3])});
 for(const m of input.matchAll(new RegExp('(左|右)(?:手|臂)(?:那一段|的那段|这一段)\\s*(少做|多做)\\s*'+N+'\\s*次','g'))){
  const part=m[1]==='左'?'left_arm':'right_arm',actions=plan?.stages.filter(s=>s.kind==='action')||[],matches=actions.flatMap((s,i)=>s.tasks.filter(t=>t.part===part&&t.kind==='oscillate_region').map(t=>({t,ordinal:i+1})));
  if(matches.length===1)add('set_cycles',m,{ordinal:matches[0].ordinal,part,value:(matches[0].t.cycles??2)+(m[2]==='少做'?-1:1)*P.number(m[3]),relative:{before:matches[0].t.cycles??2,delta:(m[2]==='少做'?-1:1)*P.number(m[3]),rule:'unique_oscillating_task_in_selected_version'}});
  else {mark(m.index,m[0]);unsupported.push({text:m[0],reason:plan?'这只手有多个或没有往返动作段，请明确第几段':'需要先选择成功版本，才能确定相对次数'});}
 }
 for(const m of input.matchAll(/(?:基于|使用|选中|以)?第[一二三四五六七八九十\d]+(?:个)?版|(?:基于)?R\d+/g))mark(m.index,m[0]);
 const remainder=[...input].map((c,i)=>consumed[i]?' ':c).join('').replace(/[，,。；;、\s]/g,'').replace(/并且|并|以及|请|帮我|一下/g,'');
 if(remainder)unsupported.push({text:remainder,reason:'本轮有限修改尚不能可靠绑定的附加要求；未忽略后交付'});
 return{schema:'body-group-edit-raw-contract-1',original_input:input,changes,protections,unsupported,sha256:V.hash({input,changes,protections,unsupported})};
}
function coverage(plan,request,patch){const raw=extract(request,plan),actions=plan.stages.filter(s=>s.kind==='action'),rows=[];
 if(raw.unsupported.length||!raw.changes.length)P.fail('BODY_GROUP_EDIT_UNSUPPORTED','修改中有未支持或无法确定的要求，原成功版本保留',raw);
 const matched=new Set();for(const [index,op]of patch.operations.entries()){
  P.evidence(op.source,request);if(op.source.kind!=='user_explicit')P.fail('BODY_GROUP_EDIT_EVIDENCE','每项修改须来自本轮原话');
  const candidates=raw.changes.filter(r=>op.source.start<=r.source.start&&op.source.start+op.source.quote.length>=r.source.start+r.source.quote.length);
  // A single operation may quote surrounding protection, but never bind several changes.
  if(candidates.length!==1||candidates[0].kind!==op.kind)P.fail('BODY_GROUP_EDIT_BINDING','每项操作须唯一定位自己的原话修改片段',{index,candidates});const r=candidates[0],s=actions[r.ordinal-1];
  if(matched.has(r.id)||!s)P.fail('BODY_GROUP_EDIT_TARGET','修改对象不存在或重复',{requirement:r});
  if(raw.protections.some(p=>p.ordinal===r.ordinal))P.fail('BODY_GROUP_EDIT_CONFLICT','同一动作段同时要求修改和不变',r);
  if(op.value!==r.value&&r.kind!=='delete_hold')P.fail('BODY_GROUP_EDIT_VALUE','操作未保留本轮明确数值',r);
  if(r.kind==='set_cycles'){const t=s.tasks.find(t=>t.id===op.task_id);if(op.stage_id!==s.id||!t||t.part!==r.part||t.kind!=='oscillate_region'||!Number.isInteger(r.value)||r.value<1||r.value>6)P.fail('BODY_GROUP_EDIT_TARGET','次数修改对象与原话不符',r);}
  else if(r.kind==='insert_hold'){if(op.after_stage!==s.id||r.next_ordinal!==r.ordinal+1||!actions[r.next_ordinal-1])P.fail('BODY_GROUP_EDIT_TARGET','插入保持须位于原话指定的相邻动作段之间',r);}
  else{const h=plan.stages.find(s=>s.id===op.hold_id&&s.kind==='hold');if(!h||h.after_stage!==s.id)P.fail('BODY_GROUP_EDIT_TARGET','停留修改对象与原话不符',r);}
  matched.add(r.id);rows.push({requirement_id:r.id,operation:index,source:r.source,stage_id:s.id,status:'BOUND'});
 }
 const missing=raw.changes.filter(r=>!matched.has(r.id));if(missing.length)P.fail('BODY_GROUP_EDIT_INCOMPLETE','模型遗漏了本轮明确修改要求，未生成新版本',{raw,missing,rows});return{schema:'body-group-edit-coverage-1',raw,rows,complete:true};
}
module.exports={extract,coverage};
