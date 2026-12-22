'use strict';
// Deterministic facts on the existing canonical ledger; not a second model IR.
// Older stored plans retain their original language-policy implementations.
const POLICY='migo-local-semantics-7',BODY=['left_arm','right_arm','head'];
const EYE_DIRECTIONS={left:{x:-.6,y:0},right:{x:.6,y:0},up:{x:0,y:.6},down:{x:0,y:-.6},left_up:{x:-.6,y:.6},right_up:{x:.6,y:.6},left_down:{x:-.6,y:-.6},right_down:{x:.6,y:-.6},center:{x:0,y:0}};
const rest=/(?:不|别|勿|禁止|不能|不许|不得)(?:要)?(?:再)?(?:运动|移动|动|活动|参与|参加|介入)|保持(?:原样)?(?:不动|静止|原位)|固定|锁住|全程静止|留在原(?:处|位)/;
const hold=/保持|停住|停顿|停留|定住|定在那里|停在那里|维持|静止|不运动|不动/;
const negative=/不要|不许|禁止|不能|不得|(?<!分|区|个|告)别(?=再|动|挥|摆|点|转|侧|歪|升|抬|举|回|收|运|移)/;
const motion=/挥|摆|招手|招呼|抬|举|转头|点头|歪头|侧倾|侧头|移动|运动|伸|缩|展开|收拢|观察|张望|看/;
const actorRE=/左右(?:手臂|臂|手|胳膊)|两(?:条|只)?(?:手臂|臂|手|胳膊)|双(?:手臂|臂|手)|一边|另一边|左(?:边|侧)?(?:的)?(?:那只|这只|一只)?(?:手臂|手|臂|胳膊)|右(?:边|侧)?(?:的)?(?:那只|这只|一只)?(?:手臂|手|臂|胳膊)|头(?:部)?(?!到尾)|脑袋|脑壳|脖子|颈部|身体|全身/g;
function literals(text,legacy){const values=legacy(text),matches=[...text.matchAll(/([0-9]+(?:\.[0-9]+)?|[一二两三四五六七八九十半]+)\s*(次|回|下|遍|趟|秒|s)(?![a-z])/g)];if(values.length!==matches.length)throw Error('Quantity lexer versions disagree');return matches.map((m,i)=>({...values[i],quote:m[0],start:m.index,end:m.index+m[0].length}));}
function parts(q){
 const out=[];for(const m of q.replace(/头(?:部)?(?:的)?(?:旁边|侧面|旁|顶|边)|头侧(?!倾|向|转|摆|动|着|了)/g,'').matchAll(actorRE)){
  const s=m[0];if(/^(?:左右|两|双)/.test(s))out.push('left_arm','right_arm');else if(/^左/.test(s))out.push('left_arm');else if(/^右/.test(s))out.push('right_arm');else if(/身体|全身/.test(s))out.push(...BODY);else if(!/一边/.test(s))out.push('head');
 }if(!out.some(x=>/arm$/.test(x))&&/手臂|胳膊/.test(q))out.push('left_arm','right_arm');return [...new Set(out)];
}
function stationary(q){if(/(?:不必|不用|无需|不再|解除|取消).{0,8}固定|固定.{0,8}(?:解除|取消)/.test(q))return false;if(/[0-9一二两三四五六七八九十半.]+秒/.test(q)&&!/全程|始终|从头到尾/.test(q))return false;return rest.test(q)&&(!/完成后|到位后|结束后|抬起后|随后|期间|这段/.test(q)||/全程|始终|从头到尾/.test(q));}
function positive(q){return q.split(/(?:但是|但|同时|又|并且|而且)/).filter(s=>!rest.test(s)&&!negative.test(s)).join('，');}
function owner(q,n,actors=parts(q)){
 const before=q.slice(0,n.start),tokens=[...before.matchAll(/左右(?:手臂|臂|手|胳膊)|两(?:条|只)?(?:手臂|臂|手|胳膊)|双(?:手臂|臂|手)|左眼|右眼|双眼|两眼|两只眼睛|眼睛|眼部|左(?:手臂|手|臂|胳膊)|右(?:手臂|手|臂|胳膊)|头部/g)],last=tokens.at(-1)?.[0];
 if(last&&/眼/.test(last)||!last&&/眨/.test(before)){const target=last||q.slice(n.end).match(/左眼|右眼/)?.[0];return{eye:true,side:target==='左眼'?'left':target==='右眼'?'right':'both'};}
 return{eye:false,parts:last?parts(last):actors};
}
function timeRole(q,n,contextRevision=false){
 if(contextRevision&&/整套(?:动作)?(?:总共|共|用时|持续)/.test(q)&&n.unit==='seconds')return'total_duration';
 if(n.unit==='count')return'count';const prefix=q.slice(0,n.start),before=prefix.slice(Math.max(prefix.lastIndexOf('，'),prefix.lastIndexOf(','),prefix.lastIndexOf('；'),prefix.lastIndexOf('。'))+1),after=q.slice(n.end);
 if(/第\s*$/.test(before)||/^后/.test(after))return'start_offset';
 if(/^\s*(?:的)?(?:停顿|停留|静止|保持|不动)/.test(after))return'stationary_hold';
 const rules=[['total_duration',/总时长|完整时长|完整动作|整组(?:动作)?(?:总共|用时|持续|限制)/g],['stationary_hold',new RegExp(hold.source,'g')],['moving_duration',/运动|挥动|摆动|持续|抬起|举起|移动|转动|转头|点头|往返/g]],matches=rules.map(([role,re])=>({role,index:[...before.matchAll(re)].at(-1)?.index??-1})).sort((a,b)=>b.index-a.index);
 return matches[0].index<0?'moving_duration':matches[0].role;
}
function ledger(text,P,{operation,contextRevision=false}={}){
 const chunks=[];for(const m of text.matchAll(/[^，,；;。\n]+/g)){const cuts=[0,...[...m[0].matchAll(/(?:同时|但是|但|并且|而且|而)(?=身体|头|左|右|眼|双|两)|另(?:外)?一边/g)].map(x=>x.index),m[0].length];for(let i=1;i<cuts.length;i++)if(cuts[i]>cuts[i-1])chunks.push({quote:m[0].slice(cuts[i-1],cuts[i]),start:m.index+cuts[i-1],end:m.index+cuts[i]});}
 const clauses=chunks.map(c=>({...c,parts:parts(c.quote),numbers:literals(c.quote,P.literals)}));
 for(let i=0;i<clauses.length;i++){
  const c=clauses[i];if(!c.parts.some(x=>/arm$/.test(x))&&/另一边|另(?:外)?(?:一只|一个|一条)?(?:手|胳膊|手臂)/.test(c.quote)){
   const prev=clauses.slice(0,i).flatMap(x=>x.parts).filter(x=>/arm$/.test(x)).at(-1);if(prev){c.parts.push(prev==='left_arm'?'right_arm':'left_arm');c.inherited_actor={rule:'unique-opposite-actor-1',part:prev};}
  }
  if(!c.parts.some(x=>/arm$/.test(x))&&/(?<!左|右|双|两)手(?:移|抬|挥|举|放|收)/.test(c.quote)){const previous=[...new Set(clauses.slice(0,i).flatMap(x=>x.parts).filter(x=>/arm$/.test(x)))];if(previous.length===1){c.parts.push(previous[0]);c.inherited_actor={rule:'unique-previous-hand-1',part:previous[0]};}}
  if(/一边/.test(c.quote)&&!/左(?:手|臂|胳膊)|右(?:手|臂|胳膊)/.test(c.quote)&&!c.parts.includes('head')&&/手|臂|胳膊|招呼|挥|摆/.test(c.quote)){const opposite=/另(?:外)?一边/.test(c.quote);c.relative_actor={rule:opposite?'opposite_previous_arm':'model_designed_first_arm',...(opposite&&c.parts.length===1?{resolved_part:c.parts[0]}:{})};if(!c.relative_actor.resolved_part)c.parts=[];}
  c.role=contextRevision&&releasePermission(c.quote)?'constraint_release':/(?:解除|取消).*(?:限制|固定)|(?:限制|固定).*(?:解除|取消)|(?:允许|可以).*(?:动|活动|加入)/.test(c.quote)?'constraint_release':stationary(c.quote)?'stationary_constraint':/眼|眨/.test(c.quote)&&!c.parts.length?'eye_action':negative.test(c.quote)?'prohibition':hold.test(c.quote)&&c.numbers.some(n=>n.unit==='seconds')&&!motion.test(positive(c.quote))?'stationary_hold':'action';
  if(c.role==='stationary_hold'&&!c.parts.length){const prev=clauses.slice(0,i).filter(c=>c.role==='action'&&c.parts.length).at(-1);if(prev){c.parts=prev.parts.slice();c.inherited_actor={rule:'adjacent-hold-actor-1',from_quote:prev.quote};}}
  c.quantities=c.numbers.map(n=>({...n,owner:owner(c.quote,n,c.parts),role:timeRole(c.quote,n,contextRevision)}));
 }
 const fixed=clauses.filter(c=>c.role==='stationary_constraint').flatMap(c=>c.parts),active=clauses.filter(c=>c.role==='action').flatMap(c=>c.parts);
 for(const c of clauses)if(c.role==='stationary_constraint'&&!c.parts.length&&/其他|其余|剩下/.test(c.quote))fixed.push(...BODY.filter(p=>!active.includes(p)));
 for(const c of clauses){if(/只(?:动|用|让).*左(?:手臂|手|臂)/.test(c.quote))fixed.push('right_arm','head');if(/只(?:动|用|让).*右(?:手臂|手|臂)/.test(c.quote))fixed.push('left_arm','head');}
 const forbidden=[];for(const c of clauses){const q=c.quote,neg=negative.test(q);for(const [kind,re] of [['pitch',/点头|俯仰/],['roll',/歪头|侧倾/],['lift',/升降|脖子.*伸缩/],['wave',/挥手|摆手|招手|招呼/]])if(neg&&re.test(q))forbidden.push({kind,quote:q,parts:c.parts.length?c.parts:kind==='wave'?['left_arm','right_arm']:['head']});if(/只(?:向|朝)?(?:两侧|左右|左边和右边)/.test(q)&&/转|看/.test(q))for(const kind of ['pitch','roll','lift'])forbidden.push({kind,quote:q,parts:['head']});}
 const totalText=contextRevision?text.replace(/整套(?:动作)?(?:总共|共|用时|持续)/g,'整组动作总共'):text;const total=totalText.match(new RegExp('(?:总时长|完整时长|完整动作|整组(?:动作)?(?:总共|用时|持续|限制))[^，,；;。]*?([0-9]+(?:\\.[0-9]+)?|[一二两三四五六七八九十半]+)秒'));
 const final_state=/不(?:要|必|用)?(?:回位|回待机|恢复待机)|保持(?:最终|最后|末)姿态|保持末态|停在(?:那里|原处)|别收回/.test(text)?'hold':/(?:最后|最终|一起|共同|一块).{0,10}(?:回位|回待机|恢复待机|复位|收回)/.test(text)?'standby':null;
 const explicit_eye_only=/(?:只有|只|仅)(?:做|用|让|把|制作|生成)?(?:逻辑)?(?:眼|左眼|右眼|双眼)|纯(?:逻辑)?眼/.test(text)&&!clauses.some(c=>c.role==='action'&&c.parts.length&&motion.test(positive(c.quote)));
 if(operation==='create'&&explicit_eye_only)fixed.push(...BODY);
 return{...(contextRevision?{constraint_policy:'migo-constraint-lifecycle-2'}:{}),original:text,clauses,fixed:[...new Set(fixed)],forbidden,total_s:total?P.number(total[1]):null,final_state,numbers:literals(text,P.literals),semantic_policy:POLICY,explicit_eye_only,part_scope:{rule:'explicit-restrictions-only-1',effective_fixed_path:'ledger.fixed'}};
}
function preflight(l,fail){
 for(const c of l.clauses){const q=positive(c.quote);if(/抓起|拿起.*(?:杯|物)|真实接触|碰撞检测|走路|跳起来/.test(q))fail('CAPABILITY','当前工具不能验证物体抓取、真实接触或行走；没有生成替代动作',{source:c,stage:'request-capability'});
  if(c.role==='action'&&motion.test(q)&&c.parts.some(p=>l.fixed.includes(p))&&!/眼|眨/.test(q)&&!/完成后|结束后|到位后/.test(q))fail('FIXED','同一部位要求全程静止且运动',{source:c,conflicting_parts:c.parts.filter(p=>l.fixed.includes(p)),stage:'request-consistency'});
  if(stationary(c.quote)&&motion.test(q)&&parts(q).some(p=>c.parts.includes(p)))fail('FIXED','同一原文子句中静止与运动冲突',{source:c,stage:'request-consistency'});
 }
}
function normalizeConstraints(text,c,changes,l,fail){
 if(c.constraints===undefined)return;
 const x=c.constraints;if(!x||typeof x!=='object'||Array.isArray(x))fail('FORMAT','constraints必须是可核对来源的约束对象',{from_path:'constraints',allowed:['forbidden_axes','fixed_parts']});
 const diagnostics=[];for(const k of Object.keys(x))if(!['forbidden_axes','fixed_parts','forbidden'].includes(k))diagnostics.push({path:'constraints.'+k,message:'未知限制字段，不能静默删除'});
 for(const [key,values]of Object.entries(x)){
  if(!Array.isArray(values)){diagnostics.push({path:'constraints.'+key,message:'应为数组'});continue;}
  for(const v of values){const effective=v==='arms'?['left_arm','right_arm']:[v],fact=key==='fixed_parts'?l.clauses.find(a=>a.role==='stationary_constraint'&&effective.every(p=>a.parts.includes(p))):l.forbidden.find(f=>f.kind===v);if(!fact)diagnostics.push({path:'constraints.'+key,value:v,message:'限制没有原话依据或与要求冲突，不得添加；修改只能使用edits.constraints'});else changes.push({rule:'source-checked-constraint-alias-1',from_path:'constraints.'+key,to_path:key==='fixed_parts'?'ledger.fixed':'ledger.forbidden',value:v,source:fact.quote});}
 }
 if(c.operation!=='create')diagnostics.push({path:'constraints',message:'修改约束请用edits中的constraints事务，保护父版本'});
 if(diagnostics.length)fail('SOURCE','约束提案需要定向修复',{diagnostics,actual_constraints:x,effective_user_constraints:{fixed:l.fixed,forbidden:l.forbidden}});
 delete c.constraints;
}
function updateFixed(previous,l,edits,fail){
 const fixed=new Set([...(previous||[]),...l.fixed]),events=[];
 for(const e of edits||[]){if(e.kind!=='constraints')continue;
  for(const part of (e.fixed||[]).flatMap(p=>p==='arms'?['left_arm','right_arm']:[p])){if(!l.clauses.some(c=>c.role==='stationary_constraint'&&c.parts.includes(part)&&e.quote.includes(c.quote)))fail('SOURCE','新增固定必须引用对应部位的静止要求',{from_path:'edits.fixed',part,quote:e.quote});fixed.add(part);events.push({operation:'add',part,source:e.quote});}
  for(const part of (e.release_fixed||[]).flatMap(p=>p==='arms'?['left_arm','right_arm']:[p])){const actor=parts(e.quote),permission=l.constraint_policy==='migo-constraint-lifecycle-2'?releasePermission(e.quote):/(?:允许|可以)|(?:解除|取消).*(?:限制|固定)|(?:限制|固定).*(?:解除|取消)|(?:不再|不用|不必).*(?:固定|静止|不动)/.test(e.quote),newMotion=parts(positive(e.quote)).includes(part)&&motion.test(positive(e.quote));if(!l.original.includes(e.quote)||!actor.includes(part)&&!/所有|全部|全身/.test(e.quote)||!permission&&!newMotion||stationary(e.quote)&&!permission)fail('SOURCE','解除限制必须绑定本轮对应部位的明确许可',{from_path:'edits.release_fixed',part,quote:e.quote,allowed_repair:'仅解除本轮原话明确授权的对应部位；未获授权的固定仍保留，其他动作与眼部沿用父版'});fixed.delete(part);events.push({operation:'release',part,source:e.quote});}
 }return{fixed:[...fixed],events};
}
function explicitFor(text,t,field,value,P){
 const nums=literals(t.quote,P.literals),expectedRole=field==='cycles'?'count':field==='hold_s'||t.tool==='hold'&&field==='duration_s'?'stationary_hold':'moving_duration',quantity=nums.find(n=>n.value===value&&(field==='cycles'?n.unit==='count':n.unit==='seconds')&&timeRole(t.quote,n,P.contextRevision)===expectedRole);
 let role=field==='cycles'?'count':field==='hold_s'||t.tool==='hold'&&field==='duration_s'?'stationary_hold':'moving_duration';
 let explicit=!!quantity&&['cycles','hold_s','duration_s'].includes(field);
 if(quantity&&field==='duration_s'){
  const before=t.quote.slice(0,quantity.start),after=t.quote.slice(quantity.end),local=before.slice(Math.max(before.lastIndexOf('，'),before.lastIndexOf(','))+1);
  explicit=timeRole(t.quote,quantity,P.contextRevision)===(t.tool==='hold'?'stationary_hold':'moving_duration');
 }
 if(quantity&&field==='hold_s')explicit=hold.test(t.quote.slice(0,quantity.start));
 return{kind:explicit?'user_explicit':'system_design',source:P.span(text,t.quote),value,quantity_type:role};
}
function auditTimes(p,result,rows,fail){
 for(const c of p.ledger.clauses)for(const n of c.quantities||[]){
  if(n.owner.eye||n.role==='count'||n.role==='total_duration'||/继续|保持运动|再摆动/.test(c.quote))continue;
  const parts=n.owner.parts||c.parts,ts=result.tasks.filter(t=>parts.includes(t.part)&&overlaps(t.source,c));if(!ts.length)continue;if(n.role==='moving_duration'&&ts.every(t=>t.tool==='hold'))fail('CONTENT','主体运动时长不能用静止保持冒充',{source:c.quote,quantity_type:n.role,actual_tools:ts.map(t=>t.tool)});
  const actual=t=>n.role==='start_offset'?t.start_s:n.role==='stationary_hold'?(t.tool==='hold'?t.end_s-t.start_s:t.hold_s):t.end_s-t.start_s;
  if(!ts.some(t=>Math.abs(actual(t)-n.value)<1e-8))fail('TIME','保存曲线未满足相应类型的明确时间要求',{source:c.quote,quantity_type:n.role,expected_s:n.value,actual:ts.map(t=>({task:t.name,value_s:actual(t)})),from_path:n.role==='start_offset'?'tasks.start':n.role==='stationary_hold'?'tasks.hold_s / hold.duration_s':'tasks.duration_s'});
  rows.push({source:c.quote,quantity_type:n.role,expected_s:n.value,pass:true});
 }
}
function auditHead(p,result,models,rows,fail){
 const Core=require('./runtime-v04/core.cjs'),M=Core.M,ids=require('./r12-compile.cjs').axes.head;
 for(const c of p.ledger.clauses){if(['migo-edit-scope-3','migo-edit-scope-4','migo-edit-scope-5'].includes(p.edit_policy)&&!c.parts.includes('head'))continue;if(['stationary_constraint','prohibition','constraint_release'].includes(c.role))continue;const tasks=result.tasks.filter(t=>t.part==='head'&&overlaps(t.source,c));if(!tasks.length)continue;const q=positive(c.quote),lo=Math.min(...tasks.map(t=>t.start_s)),hi=Math.max(...tasks.map(t=>t.end_s)),range=axis=>M.analyzeModel(M.clipModel(models.find(m=>m.id===ids[axis]),lo,hi)),yaw=range('yaw'),roll=range('roll');
  if(/头.*运动|点头|转头|歪|侧倾|侧头|朝.*看|向.*看/.test(q)&&Object.keys(ids).every(a=>{const r=range(a);return r.max-r.min<1e-7;}))fail('NO_EFFECT','用户要求头部运动，但保存曲线为静止',{source:q,actual_tools:tasks.map(t=>t.tool)});
  if(/歪|侧倾/.test(q)&&roll.max-roll.min<1e-7)fail('CONTENT','歪头或侧倾没有实际roll运动',{source:q,from_path:'tasks.pose / tasks.points',actual_roll_range:roll.max-roll.min});
  if(/侧头/.test(q)&&Math.max(yaw.max-yaw.min,roll.max-roll.min)<1e-7)fail('CONTENT','侧头设计应有水平侧转或侧倾，不能用俯仰或升降冒充',{source:q,allowed_axes:['yaw','roll']});
  const center=Core.standby[ids.yaw],both=/左右|两边|两侧/.test(q)&&/转|看|张望/.test(q),goals=both?[]:[...q.matchAll(['migo-edit-scope-3','migo-edit-scope-4','migo-edit-scope-5'].includes(p.edit_policy)?/(?:向|朝|往|看)(左|右)|(?:左|右)(?:边|侧)?(?:转|看)/g:/(?:向|朝|往)(左|右)|(?:左|右)(?:边|侧)?(?:转|看)/g)].map(m=>(m[1]||m[0][0])==='左'?-1:1);
  if(both||new Set(goals).size===2){if(yaw.min>=center-1e-7||yaw.max<=center+1e-7)fail('CONTENT','左右观察缺少某一侧的实际头部轨迹',{source:q,actual_range:[yaw.min,yaw.max]});}
  if(goals.length){const arrivals=tasks.flatMap(t=>{let at=t.start_s;return t.points.map(point=>{at+=point.move_s;const row={at_s:at,value:M.evaluate(models.find(m=>m.id===ids.yaw),at,-1)[0]};at+=point.hold_s;return row;});}).sort((a,b)=>a.at_s-b.at_s),first=sign=>arrivals.find(x=>(x.value-center)*sign>1e-7)?.at_s;
   if(goals.length>1&&goals[0]!==goals[1]&&!(first(goals[0])<first(goals[1])))fail('CONTENT','保存曲线的头部左右先后与原话不符',{source:q,from_path:'tasks.pose / tasks.points / tasks.excursion',expected_order:goals.map(s=>s<0?'left':'right'),actual_arrivals:arrivals,allowed_repair:'保留用户顺序；设计相应左右目标或多姿态，不使用起向相反的往返模板'});
   const last=goals.at(-1),returns=/回正|摆正|回.*(?:中间|正前方)|回原位/.test(q),value=returns?(last>0?yaw.max:yaw.min):M.evaluate(models.find(m=>m.id===ids.yaw),hi,-1)[0];if((value-center)*last<=1e-7)fail('CONTENT','头部实际朝向或到达目标与原话不符',{source:q,expected:last<0?'left':'right',actual:value});
   rows.push({kind:'head_goal',source:q,expected_order:goals,actual_arrivals:arrivals,pass:true});
  }
 }
}
const overlaps=(a,b)=>a.start<b.end&&a.end>b.start;
function matching(p,c,part){return p.tasks.filter(t=>t.part===part&&t.source?.kind!=='inherited'&&overlaps(t.source,c));}
function resolveRelative(p,fail){
 for(let i=0;i<p.ledger.clauses.length;i++){const c=p.ledger.clauses[i],r=c.relative_actor;if(!r)continue;const actual=[...new Set(p.tasks.filter(t=>/arm$/.test(t.part)&&overlaps(t.source,c)).map(t=>t.part))];let selected=r.resolved_part;
  if(!selected&&r.rule==='model_designed_first_arm'){if(actual.length===1)selected=actual[0];else if(!actual.length){const next=p.ledger.clauses[i+1],choices=next&&[...new Set(p.tasks.filter(t=>/arm$/.test(t.part)&&overlaps(t.source,next)).map(t=>t.part))];if(choices?.length===1)selected=choices[0]==='left_arm'?'right_arm':'left_arm';}}
  if(!selected&&r.rule==='opposite_previous_arm'){const prev=p.ledger.clauses.slice(0,i).reverse().find(c=>c.parts.filter(p=>/arm$/.test(p)).length===1),part=prev?.parts.find(p=>/arm$/.test(p));if(part)selected=part==='left_arm'?'right_arm':'left_arm';}
  if(!selected)fail('REFERENCE','相对两侧要求需要对应到两个不同手臂',{source:c.quote,actual_parts:actual,from_path:'tasks.part / tasks.quote',allowed_repair:'由系统选择一侧并用局部原文引用绑定任务，另一侧使用相反手臂；不要把同一个任务重复绑定两侧'});
  c.parts=[selected];c.actor_resolution={kind:'system_design_with_user_relative_relation',part:selected,rule:r.rule};for(const n of c.quantities)if(!n.owner.eye)n.owner.parts=[selected];if(c.role==='stationary_constraint'&&!p.ledger.fixed.includes(selected))p.ledger.fixed.push(selected);
 }
}
function coverage(p,fail){
 resolveRelative(p,fail);
 const requirements=[];
 for(const c of p.ledger.clauses){
  if(['stationary_constraint','prohibition','constraint_release'].includes(c.role))continue;
  const q=c.quote,ts=p.tasks.filter(t=>overlaps(t.source,c)),es=p.eyes.filter(e=>overlaps(e.source,c));
  const cites=[...(p.model_candidate.covers||[]),...ts.map(t=>t.quote),...es.map(e=>e.quote)];
  if(!cites.some(s=>s.includes(q))&&!ts.length&&!es.length)fail('COVERAGE','原话中还有未承接的要求',{quote:q,role:c.role});
  if(c.parts.length&&motion.test(positive(q))&&!/回位|复位|待机/.test(q))for(const part of c.parts.filter(x=>!p.ledger.fixed.includes(x)))if(!matching(p,c,part).length)fail('COVERAGE','遗漏指定部位的实际任务',{quote:q,part});
  for(const n of c.quantities.filter(n=>n.role==='count'&&!n.owner.eye))for(const part of n.owner.parts){
   const tasks=matching(p,c,part).filter(t=>!['hold','continue'].includes(t.tool)),actual=tasks.reduce((v,t)=>v+(t.cycles??(['wave','oscillate','nod'].includes(t.tool)?2:1)),0);
   if(actual!==n.value)fail('COUNT','需求到任务组的实际次数不符',{quote:q,part,expected:n.value,actual,tasks:tasks.map(t=>({name:t.name,cycles:t.cycles||2}))});
   requirements.push({id:'requirement_'+(requirements.length+1),kind:'count',part,expected:n.value,task_ids:tasks.map(t=>t.id),source:{quote:q,start:c.start,end:c.end},continuous:/连续|不停|接连/.test(q)});
  }
 }
 p.requirement_bindings=requirements;
}
function semantic(p,fail){
 if(p.operation==='create')coverage(p,fail);
 else if(p.requirement_bindings)for(const g of p.requirement_bindings){const tasks=p.tasks.filter(t=>g.task_ids.includes(t.id));if(tasks.length!==g.task_ids.length||p.changes.some(x=>g.task_ids.includes(x.task)&&['cycles','removed','replaced'].includes(x.field))){g.derivation={rule:'explicit-edit-updates-count-group-1',previous_expected:g.expected};g.task_ids=tasks.filter(t=>['wave','oscillate','nod','region'].includes(t.tool)).map(t=>t.id);g.expected=tasks.reduce((n,t)=>n+(t.cycles||0),0);}}
 for(const t of p.tasks){if(p.ledger.fixed.includes(t.part)&&t.tool!=='hold')fail('FIXED','任务移动了有效静止限制的部位',{task:t.name,part:t.part});if(t.source?.kind==='inherited')continue;let actors=parts(t.quote);if(/(?<!左|右|双|两)手(?:移|抬|挥|举|放|收)/.test(t.quote))actors=[...new Set([...actors,...p.ledger.clauses.filter(c=>overlaps(c,t.source)&&c.inherited_actor).flatMap(c=>c.parts)])];if(actors.length&&!actors.includes(t.part)&&t.tool!=='hold')fail('CONTENT','任务部位与原话对象不符',{task:t.name,part:t.part,source_parts:actors,source:t.source});if(t.tool==='hold'&&!actors.length&&/眼|眨/.test(t.quote))fail('CONTENT','眼部时间锚点不能伪造身体hold任务',{task:t.name,from_path:'tasks',repair:'使用真实已有任务事件或at.at_s；纯眼部用tasks:[]'});}
 for(const f of p.ledger.forbidden)if(f.kind==='wave')for(const t of p.tasks)if((f.parts||BODY).includes(t.part)&&['wave','oscillate'].includes(t.tool))fail('CONTENT','计划违反用户禁止的往返运动',{task:t.name,source:f.quote});
 if(p.operation==='create')for(const c of p.ledger.clauses.filter(c=>c.role==='action')){
  const q=positive(c.quote);for(const t of p.tasks.filter(t=>overlaps(t.source,c)&&c.parts.includes(t.part))){
   if(/挥|摆手|招手|招呼|来回|往返/.test(q)&&!['wave','oscillate','region','continue'].includes(t.tool))fail('CONTENT','摆动要求没有绑定可重复的实际运动',{task:t.name,source:q,actual_tool:t.tool});
   if(/抬|举/.test(q)&&!/挥|摆|招手|招呼|往返|来回/.test(q)&&['wave','oscillate','nod'].includes(t.tool))fail('CONTENT','到位要求不能替换成重复动作',{task:t.name,source:q});
  }
 }
}
function auditGroups(p,result,rows,fail){
 for(const g of p.requirement_bindings||[]){const tasks=g.task_ids.map(id=>result.tasks.find(t=>t.id===id));if(tasks.some(x=>!x))fail('COUNT','需求绑定任务未实际生成',{requirement:g});const curveRows=rows.filter(r=>r.kind==='oscillation'&&g.task_ids.includes(r.task)),count=curveRows.reduce((n,r)=>n+r.cycles_observed,0)+tasks.filter(t=>!t.cycles&&t.tool!=='hold').length;if(count!==g.expected)fail('COUNT','曲线实测次数不满足任务组需求',{requirement:g,actual:count});
  const ordered=tasks.slice().sort((a,b)=>a.start_s-b.start_s);for(let i=1;i<ordered.length;i++)if(ordered[i].start_s<ordered[i-1].hold_end_s-1e-8||g.continuous&&Math.abs(ordered[i].start_s-ordered[i-1].hold_end_s)>1e-8)fail('CONTINUITY','同部位计数任务组的连接或连续性不满足要求',{requirement:g,from_path:'tasks.start.offset_s',intervals:ordered.map(t=>[t.start_s,t.hold_end_s]),allowed_repair:'保留次数、部位和原话；连续任务去掉未指定间隔或合并成一次重复任务，不能用静止填充'});rows.push({requirement:g.id,part:g.part,cycles_observed:count,task_ids:g.task_ids,pass:true});
 }
 for(let i=0;i<p.ledger.clauses.length;i++){
  const c=p.ledger.clauses[i],ts=result.tasks.filter(t=>overlaps(t.source,c)),firstByPart=[...new Set(ts.map(t=>t.part))].map(part=>ts.filter(t=>t.part===part).sort((a,b)=>a.start_s-b.start_s)[0]);
  if(/同时|并行/.test(c.quote)||/一边.+一边/.test(c.quote)&&!/另一边/.test(c.quote)){
   let peers=firstByPart;if(peers.length===1){const prior=p.ledger.clauses.slice(0,i).reverse().find(x=>x.role==='action'&&x.parts.some(part=>part!==peers[0].part));const previous=prior&&result.tasks.filter(t=>overlaps(t.source,prior)&&t.part!==peers[0].part).sort((a,b)=>a.start_s-b.start_s)[0];if(previous)peers=[...peers,previous];}
   if(peers.length>1&&peers.some(t=>Math.abs(t.start_s-peers[0].start_s)>1e-8))fail('TIME','并行要求没有落实到实际任务起点',{source:c.quote,field:'tasks.start',actual:peers.map(t=>({task:t.name,start_s:t.start_s})),allowed_repair:'同时开始相应部位的首个任务；后续同部位任务保持其顺序'});
  }
  if(/先/.test(c.quote)&&/再|然后|接着/.test(c.quote))for(const part of c.parts){const same=ts.filter(t=>t.part===part).sort((a,b)=>p.tasks.findIndex(x=>x.id===a.id)-p.tasks.findIndex(x=>x.id===b.id));for(let j=1;j<same.length;j++)if(same[j].start_s<same[j-1].end_s-1e-8)fail('TIME','先后要求未落实',{source:c.quote,previous:same[j-1].name,next:same[j].name,actual_start_s:same[j].start_s,required_after_s:same[j-1].end_s});}
 }
}
function releasePermission(q){
 if(/不能|不许|不要|不得|不允许|不可以|并非|不是/.test(q))return false;
 return /(?:允许|可以).*(?:动|活动|加入|点头|转头)|(?:解除|取消|撤销).*(?:限制|固定|静止|不动)|(?:限制|固定|静止要求|不动要求).*(?:解除|取消|撤销)|(?:不再|不用|不必|无需).*(?:固定|静止|不动)/.test(q);
}
function editProfile(l){
 const allowed=new Set(),rows=[];let substantive=0,other=false;
 for(const c of l.clauses){const q=c.quote;
  if(/替换|换成|改成|增加|加上|新增|追加|删除|去掉|恢复|回到|解除|取消|撤销|顺序/.test(q)){other=true;continue;}
  const fields=[];if(/幅度|缩小|放大|做得.{0,4}(?:小|大)|动作.*(?:小一点|大一点)/.test(q))fields.push('amplitude');
  if(/节奏|速度|放慢|加快|慢一些|快一些|慢一点|快一点/.test(q))fields.push('tempo');
  if(fields.length){substantive++;fields.forEach(k=>allowed.add(k));rows.push({source:{quote:q,start:c.start,end:c.end},fields,parts:c.parts});}
  else if(!/沿用|照旧|保留|不变|保持/.test(q))other=true;
 }
 return {policy:'migo-edit-intent-1',pure_attributes:substantive>0&&!other,...(substantive>0&&!other?{allowed_kinds:[...allowed]}:{}),rows};
}
function checkEdits(l,edits,fail){const profile=editProfile(l);if(profile.allowed_kinds)for(const [i,e]of (edits||[]).entries())if(!profile.allowed_kinds.includes(e.kind))fail('OPERATION','本轮只调整参数，不能额外重建、替换或删除动作',{from_path:'edits.'+i+'.kind',actual:e.kind,allowed_kinds:profile.allowed_kinds,source:l.original,allowed_repair:'只保留原话要求的参数编辑，父版内容、结构和其他部位自动继承；不要复制只读任务描述字段'});}
function auditRelations(p,result,models,rows,fail){
 const Core=require('./runtime-v04/generated.cjs'),M=require('./runtime-v04/core.cjs').M,ids=require('./r12-compile.cjs').axes;
 for(const c of p.ledger.clauses)if(c.parts.includes('left_arm')&&c.parts.includes('right_arm')&&/一高一低|一边高.*另一边低|一边低.*另一边高/.test(c.quote)){
  const a=result.tasks.filter(t=>t.part==='left_arm'&&t.source?.kind!=='inherited'),b=result.tasks.filter(t=>t.part==='right_arm'&&t.source?.kind!=='inherited');if(!a.length||!b.length)fail('COVERAGE','双臂高低关系没有对应两侧实际任务',{source:c.quote});
  const at=Math.max(...[...a,...b].map(t=>t.end_s)),v=part=>{const id=ids[part].upper,r=require('./runtime-v04/core.cjs').G.resolve(Core.config,{bodyOnly:true}).ranges[Core.IDS.indexOf(id)];return(M.evaluate(models.find(m=>m.id===id),at,-1)[0]-r[0])/(r[1]-r[0]);},left=v('left_arm'),right=v('right_arm');
  if(Math.abs(left-right)<1e-6)fail('CONTENT','一高一低要求没有落实到实际双臂目标，不能用同一arms姿态冒充不对称设计',{source:c.quote,from_path:'tasks.part / tasks.pose',actual:{left_upper:left,right_upper:right},allowed_repair:'分别设计左臂和右臂的不同合法高低目标，保留头部、眼部和末态要求'});rows.push({kind:'bilateral_height_relation',source:c.quote,left_normalized:left,right_normalized:right,pass:true});
 }
}
function eyeRequirements(l){
 const result=[];let previousEye=false;for(const c of l.clauses){const eye=/眼神|视线|眼睛|眼部/.test(c.quote),pathWords=/看|移|朝|转|回/.test(c.quote);if(!pathWords||!eye&&!(previousEye&&!c.parts.length))continue;
  const names=[...c.quote.matchAll(/左下(?:方)?|右下(?:方)?|左上(?:方)?|右上(?:方)?|正前(?:方)?|中央|中间|中心|左(?:边|侧)|右(?:边|侧)|向左|向右/g)].map(m=>/左下/.test(m[0])?'left_down':/右下/.test(m[0])?'right_down':/左上/.test(m[0])?'left_up':/右上/.test(m[0])?'right_up':/正前|中央|中间|中心/.test(m[0])?'center':/左/.test(m[0])?'left':'right');
  if(names.length){result.push({source:c.quote,goals:names,after_previous:previousEye&&/^(?:再|然后|接着|随后|回)/.test(c.quote)});previousEye=true;}
 }return result;
}
function auditEyes(p,eye,fail){
 const M=require('./runtime-v04/core.cjs').M,models=M.prepareMotion(eye.built.motion,require('./runtime-v04/core.cjs').config,{mode:'raw'}).models;
 const arrivals=eye.plan.actions.filter(a=>a.target).map(a=>({at:a.binding.time_s+a.offset_s+a.move_s,sides:a.eyes==='both'?['left','right']:[a.eyes]})).sort((a,b)=>a.at-b.at);
 let lastArrival=-Infinity;for(const r of eyeRequirements(p.ledger)){let previous=r.after_previous?lastArrival:-Infinity;for(const goal of r.goals){const target=EYE_DIRECTIONS[goal],hit=arrivals.find(a=>a.at>previous+1e-8&&a.sides.every(side=>['x','y'].every(axis=>Math.abs(M.evaluate(models.find(m=>m.id==='logic.'+side+'.'+axis),a.at,-1)[0]-target[axis])<1e-7)));if(!hit)fail('EYE_CONTENT','保存的逻辑视线没有依次到达原话指定方向',{source:r.source,expected_goals:r.goals,missing_goal:goal,from_path:'eyes.direction / eyes.at',actual_arrivals:arrivals,allowed_repair:'保留身体和其他眼部要求，为每个明确方向设计实际到达事件并按原话顺序安排；单个center标签不能表示先看其他方向再回正'});previous=hit.at;}lastArrival=previous;}
}
function retainsEyes(text){return !/(?:不要|不必|不再|取消).{0,6}(?:保留|沿用|继续用)/.test(text)&&/(?:保留|沿用|继续用|仍用).*(?:眼部|眼睛)|眼(?:部|睛).*?(?:保留|沿用|不变)/.test(text);}
function bindTaskCounts(p,fail){
 const P=require('./r12-plan.cjs');for(const c of p.ledger.clauses)for(const n of c.quantities||[]){if(n.role!=='count'||n.owner.eye)continue;for(const part of n.owner.parts||c.parts){const tasks=p.tasks.filter(t=>t.part===part&&t.source?.kind!=='inherited'&&overlaps(t.source,c)&&['wave','oscillate','nod','region'].includes(t.tool));if(!tasks.length)continue;
  if(tasks.length===1&&tasks[0].cycles===undefined){const t=tasks[0];t.cycles=n.value;t.fields.cycles={kind:'user_explicit',value:n.value,source:{quote:c.quote,start:c.start,end:c.end},derivation:{rule:'unique-explicit-task-count-1',clause:c.quote}};p.normalization.push({rule:'unique-explicit-task-count-1',task:t.id,from_path:'user_quantity',to_path:'tasks.cycles',value:n.value,source:P.span(p.original_input,c.quote),reason:'One unambiguously bound task inherits the explicit count before applying any tool default'});}
  const total=tasks.reduce((v,t)=>v+(t.cycles??2),0);if(total!==n.value)fail('COUNT','新增或替换任务的实际次数与本轮原话不一致',{source:c.quote,part,expected:n.value,actual:total,from_path:'edits.task.cycles',tasks:tasks.map(t=>({name:t.name,cycles:t.cycles??2}))});
 }}
}
module.exports={bindTaskCounts,retainsEyes,releasePermission,editProfile,checkEdits,auditRelations,eyeRequirements,auditEyes,POLICY,BODY,EYE_DIRECTIONS,literals,rest,hold,motion,parts,stationary,positive,owner,timeRole,ledger,preflight,normalizeConstraints,updateFixed,explicitFor,coverage,semantic,auditGroups,auditTimes,auditHead};
