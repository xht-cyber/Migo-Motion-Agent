'use strict';
// Local constraint/phase checks on the ONE canonical plan. This is not another
// model interpretation or a second IR. Historical plans keep language policy 2–5.
const POLICY='migo-local-semantics-6',copy=structuredClone;
const rest=/静止|不动|别动|不要动|不许动|不参与|不参加|不介入|不活动|不运动|不移动|留在原处|留在原位|保持原位|保持原处/;
const hold=/保持|停住|停顿|停留|定住|定在那里|停在那里|定在|维持/;
const returned=/回位|复位|回待机|恢复待机|回到待机|回原位|收回/;
function stationary(q){if(hold.test(q)&&/[0-9一二两三四五六七八九十.]+秒/.test(q)&&!/全程|始终|从头到尾/.test(q))return false;return rest.test(q)&&(!/完成后|到位后|结束后|抬起后|移开后|随后|期间|这段/.test(q)||/全程|始终|从头到尾/.test(q));}
function augmentLedger(l,parts,{operation}={}){
 const body=['left_arm','right_arm','head'],active=l.clauses.filter(c=>!stationary(c.quote)).flatMap(c=>c.parts);
 for(let i=0;i<l.clauses.length;i++){const c=l.clauses[i];c.role=stationary(c.quote)?'stationary_constraint':'action';if(c.role==='stationary_constraint'){
   if(!c.parts.length&&/身体|全身|所有部位|其余|其他|剩下/.test(c.quote))c.parts=/其余|其他/.test(c.quote)?body.filter(x=>!active.includes(x)):body.slice();
   l.fixed.push(...c.parts);
  }else if(!c.parts.length&&hold.test(c.quote)&&c.numbers.some(n=>n.unit==='seconds')){const prior=l.clauses.slice(0,i).filter(c=>c.role==='action'&&c.parts.length).at(-1);if(prior){c.parts=prior.parts.slice();c.role='stationary_hold';c.inherited_actor={from_quote:prior.quote,rule:'adjacent-hold-actor-1'};}}
 }
 const explicitEyeOnly=/(?:只|仅)(?:做|用|制作|生成)?(?:逻辑)?(?:眼部|眼睛)|只(?:让|把)?(?:左眼|右眼|双眼)|只(?:眨|闭合)|纯(?:逻辑)?眼/.test(l.original),bodyAction=l.clauses.some(c=>c.role==='action'&&c.parts.length&&/抬|举|挥|摆|转|偏|点头|移动|伸|缩/.test(c.quote));if(operation==='create'&&explicitEyeOnly&&!bodyAction){l.fixed.push(...body);l.explicit_eye_only=true;}l.fixed=[...new Set(l.fixed)];for(const c of l.clauses){const q=c.quote,neg=/(?:不要|不许|禁止|别|不能)/.test(q),kinds=[];if(neg&&/点头|俯仰/.test(q))kinds.push('pitch');if(neg&&/侧倾|侧头|歪头/.test(q))kinds.push('roll');if(neg&&/升降|脖子.*伸缩/.test(q))kinds.push('lift');if(c.parts.includes('head')&&/只(?:向|朝)?(?:两侧|左右|左边和右边)/.test(q)&&/转|看/.test(q))kinds.push('pitch','roll','lift');for(const kind of kinds)if(!l.forbidden.some(f=>f.kind===kind&&f.quote===q))l.forbidden.push({kind,quote:q});}l.semantic_policy=POLICY;
 // Naming a participant is not an implicit ban on every other controlled part.
 l.part_scope={rule:'explicit-restrictions-only-1',fixed:l.fixed.slice(),reason:'Only explicit exclusions/fixed requirements restrict participants; model-selected observing/creative coordination remains source-bound and numerically checked'};
 if(/(?:不(?:要|必|用)?|别).{0,4}(?:收回|回到|恢复|回).*?(?:待机|原位)|保持(?:最终|最后|末)姿态|保持末态|别收回/.test(l.original))l.final_state='hold';
 else if(l.clauses.some(c=>returned.test(c.quote)&&!/(?:不要|不必|不用|别|禁止)/.test(c.quote)&&/(?:最后|最终|末尾|随后|一起|共同|双臂|双手|全身)/.test(c.quote)))l.final_state='standby';
 return l;
}
function normalize(c,changes){
 for(const [i,e]of (Array.isArray(c.eyes)?c.eyes:[]).entries())alias(e,'eyes.'+i);
 for(const [i,edit]of (Array.isArray(c.edits)?c.edits:[]).entries())for(const [j,e]of (Array.isArray(edit.eyes)?edit.eyes:[]).entries())alias(e,'edits.'+i+'.eyes.'+j);
 function alias(e,path){const at=e?.at;if(at&&typeof at.after==='string'&&typeof at.event==='string'&&!Object.hasOwn(at,'task')&&!Object.hasOwn(at,'at_s')){const value=at.after;at.task=value;delete at.after;changes.push({rule:'eye-task-reference-alias-1',from_path:path+'.at.after',to_path:path+'.at.task',value});}}
}
function finalControl(text,c,t,index,l){
 if(index!==c.tasks.length-1||t.part!=='arms'||c.end==='hold'||l.final_state==='hold')return null;
 const neutral=t.tool==='return'||t.tool==='move'&&t.pose?.upper===-.5&&(t.pose.lower??0)===0&&Object.keys(t.pose).every(k=>['upper','lower'].includes(k));
 if(!neutral||t.cycles||t.excursion||t.points||t.continues)return null;
 const matches=l.clauses.filter(c=>returned.test(c.quote)&&!/(?:不要|不必|不用|别|禁止)/.test(c.quote)&&t.quote.includes(c.quote));if(matches.length!==1)return null;const clause=matches[0];
 if(c.tasks.some(x=>x!==t&&(x.start?.after===t.name||x.continues===t.name))||(c.eyes||[]).some(x=>x.at?.task===t.name))return null;
 if(/第\s*[0-9一二两三四五六七八九十.]+秒|秒后/.test(clause.quote))return null;
 return{source:{quote:clause.quote,start:clause.start,end:clause.end},duration_s:t.duration_s,hold_s:t.hold_s||0,duration_kind:clause.numbers.some(n=>n.unit==='seconds'&&n.value===t.duration_s)?'user_explicit':'system_design'};
}
function phases(p,fail){
 for(const t of p.tasks){const referential=['migo-edit-scope-2','migo-edit-scope-3','migo-edit-scope-4','migo-edit-scope-5'].includes(p.edit_policy)&&t.quote.match(/(?:在)?(?:这|那|该)([0-9一二两三四五六七八九十半.]+)秒(?:内|里|期间)/);if(!referential&&!/(?:这段|该段|这次|这一段)?(?:保持|停留|静止)(?:期|时)间|保持期间/.test(t.quote))continue;
  const separate=['migo-edit-scope-3','migo-edit-scope-4','migo-edit-scope-5'].includes(p.edit_policy),windowLength=x=>x.tool==='hold'&&separate?x.duration_s:x.hold_s,explicit=x=>x.tool==='hold'&&separate?x.fields.duration_s:x.fields.hold_s;
  const candidates=p.tasks.filter(x=>x.id!==t.id&&windowLength(x)>0&&explicit(x)?.kind==='user_explicit'&&x.ordinal<t.ordinal&&(!referential||Math.abs(windowLength(x)-require('./r12-plan.cjs').number(referential[1]))<1e-9));if(candidates.length!==1)fail('REFERENCE','保持期间的参照动作不能唯一确定',{task:t.name,candidates:candidates.map(x=>x.name)});
  const owner=candidates[0];if(separate&&owner.tool==='hold'&&/到位后|抵达后|抬起后/.test(owner.quote)&&!p.tasks.some(x=>x.part===owner.part&&x.tool!=='hold'&&x.ordinal<owner.ordinal))fail('CONTENT','到位后保持需要实际到位运动；不能从待机直接静止冒充',{task:owner.name,from_path:'tasks.tool / tasks.start',allowed_repair:'保留原明确保持秒数，先设计同部位实际到位，再用hold_s或独立hold任务保持'});if(t.fields.start_at_s?.kind==='user_explicit')fail('TIME_CONFLICT','保持区间与本任务的明确绝对起点需要同时满足，不能自动覆盖',{task:t.name,owner:owner.name});
  if(t.fields.duration_s?.kind==='user_explicit'&&t.duration_s>windowLength(owner)+1e-9)fail('TIME_CONFLICT','明确运动时长超过指定保持区间',{task:t.name,moving_s:t.duration_s,window_s:windowLength(owner)});
  const before={start:copy(t.start||null),duration_s:t.duration_s??null};t.start={after:owner.name,event:separate&&owner.tool==='hold'?'start':'end'};if(t.fields.duration_s?.kind!=='user_explicit')t.duration_s=windowLength(owner);
  t.hold_window={owner:owner.id,duration_s:windowLength(owner),...(separate&&owner.tool==='hold'?{owner_event:'start'}:{}),rule:'source-bound-hold-window-1'};t.fields.duration_s={...(t.fields.duration_s||{}),kind:t.fields.duration_s?.kind==='user_explicit'?'user_explicit':'system_derived',value:t.duration_s,source:t.source};
  p.normalization.push({rule:'source-bound-hold-window-1',task:t.id,before,effective:{start:copy(t.start),duration_s:t.duration_s},source:t.source,owner_source:owner.source,reason:'The other part acts during the requested stationary hold, not during the approach'});
 }
}
function adjustableTimedTarget(t,p){return !/(?:幅度|角度|坐标|[0-9一二两三四五六七八九十]+度|大幅|用力|高举|高高|至少.{0,6}高)/.test(t.quote)&&t.fields?.amplitude?.kind!=='user_explicit'&&['wave','oscillate','nod','move','sequence','tilt'].includes(t.tool)&&(t.hold_window||t.fields.duration_s?.kind==='user_explicit'||p?.ledger.total_s);}
module.exports={POLICY,hold,returned,stationary,augmentLedger,normalize,finalControl,phases,adjustableTimedTarget};
