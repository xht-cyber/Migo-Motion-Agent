'use strict';
// Requirements from unchanged text, never from the returned candidate.
const head=/头侧|头边|挠(?:挠)?头|脑袋(?:的)?[左右]边|头部[左右]侧/,waist=/腰侧|叉腰|腰部(?:的)?[左右]侧/;
const POLICY='swap-overlay-2',swap=p=>p==='left_arm'?'right_arm':'left_arm',fields=['part','region_kind','kind','cycles'];
function unsupported(input){const out=[];for(const [pattern,reason]of [
 [/实际接触|必须接触|不要用隔空|不接受隔空/g,'当前只能检查模型内近接触，不能证明实体接触'],
 [/发出声音|说[一两]?句|说话|唱歌|播放声音|播放音乐|发声|语音/g,'当前动作工具没有声音输出'],
 [/走路|迈步|跳跃|踢腿|转动手指|握拳/g,'当前工具只控制头部和双臂，未接入该执行部位'],
 [/眨眼|眯眼|眼部|眼睛|瞪眼/g,'眼部资源仍在接入准备中，此眼部要求尚未执行'],
 [/(?:左|右)(?:手|臂)(?:不要|不许|禁止|别|不)(?:挠|靠近|接近|叉腰)|(?:不要|不许|禁止)(?:让)?(?:左|右)(?:手|臂)(?:挠|靠近|接近|叉腰)|(?:不要|不许|禁止)(?:挠头|叉腰)/g,'该手部否定要求已保留，请明确取消哪个任务或采用什么替代安排，未当作正向动作执行']
 ])for(const m of input.matchAll(pattern))out.push({quote:m[0],start:m.index,reason});return out;}
function explicit(t){return Object.fromEntries(fields.map(f=>[f,{kind:f==='cycles'&&t.cycles===null?'system_design':'current_stage_explicit',quote:t.quote,start:t.start,value:t[f]}]));}
function enrich(input,legacy,number,fixedIn,fail,{details=false}={}){
 if(!/挠(?:挠)?头|换一边|交换两边|腰部|脑袋|头部[左右]侧|另一只手|再把|再将/.test(input))return details?{...legacy,field_sources:legacy.actions.map((a,i)=>({ordinal:i+1,tasks:a.tasks.map(t=>({part:t.part,fields:explicit(t)}))}))}:legacy;
 const boundaries=[0,input.length];for(const m of input.matchAll(/[；;。]|[，,](?=\s*(?:接着|然后|随后|最后|再把|再将|第[一二三四五\d]+段))/g))boundaries.push(m.index,m.index+1);
 const b=[...new Set(boundaries)].sort((a,b)=>a-b),actions=[],sources=[];
 for(let i=0;i<b.length-1;i++){
  const start=b[i],quote=input.slice(start,b[i+1]);if(!quote||/^[，,；;。]$/.test(quote)||/结束后/.test(quote))continue;
  const switching=/换一边|交换两边/.test(quote),prior=actions.at(-1),priorSources=sources.at(-1),tasks=[],trace=new Map();
  if(switching){
   if(!prior||prior.tasks.length!==2||new Set(prior.tasks.map(t=>t.part)).size!==2)fail('BODY_GROUP_STAGE_AMBIGUOUS','“换一边”需要前一段明确的左右手任务，请说明两手分别做什么',{quote,start});
   for(const t of prior.tasks){const part=swap(t.part),inherited={...t,part,quote,start};tasks.push(inherited);trace.set(part,{part,fields:Object.fromEntries(fields.map(f=>[f,{kind:'previous_stage_inherited',value:inherited[f],quote,start,from_action:actions.length,from_part:t.part,origin:priorSources?.tasks.find(x=>x.part===t.part)?.fields[f]||explicit(t)[f]}]))});}
  }
  if(!switching&&!head.test(quote)&&!waist.test(quote))continue;
  const hands=[...quote.matchAll(/(左|右)(?:手|臂)|另一只手|另一侧手/g)],seen=new Set();
  for(let j=0;j<hands.length;j++){
   const h=hands[j],span=quote.slice(h.index,hands[j+1]?.index??quote.length),count=span.match(/([0-9一二两三四五六半]+)\s*(?:次|遍)/);
   if(head.test(span)&&waist.test(span))fail('BODY_GROUP_STAGE_AMBIGUOUS','同一只手在本段包含两个身体目标，请明确先后分段',{quote:span,start:start+h.index});if([...span.matchAll(/([0-9一二两三四五六半]+)\s*(?:次|遍)/g)].length>1)fail('BODY_GROUP_STAGE_AMBIGUOUS','同一任务出现多个次数，请明确本段最终要求',{quote:span,start:start+h.index});
   if(!head.test(span)&&!waist.test(span)&&!(switching&&count))continue;
   const side=h[1]||(tasks.length===1?(tasks[0].part==='left_arm'?'右':'左'):null);if(!side)fail('BODY_GROUP_STAGE_AMBIGUOUS','“另一只手”没有唯一指代，请明确左右手',{quote:span,start:start+h.index});
   const part=side==='左'?'left_arm':'right_arm';if(seen.has(part))fail('BODY_GROUP_STAGE_AMBIGUOUS','同段同一只手有多个要求，请明确顺序或最终设置',{part,quote,start});seen.add(part);
   const at=tasks.findIndex(t=>t.part===part),old=at>=0?tasks[at]:null,goal=head.test(span)?'head':waist.test(span)?'waist':null,kind=goal?(/来回|往返|挠/.test(span)?'oscillate_region':'near_region'):old?.kind;
   if(!goal&&!old)fail('BODY_GROUP_STAGE_AMBIGUOUS','次数没有唯一动作目标，请说明这只手做什么',{part,quote:span});
   const t={part,region_kind:goal||old.region_kind,kind,cycles:count?number(count[1]):kind==='near_region'?null:old?.cycles??null,quote:span,start:start+h.index},source=old?structuredClone(trace.get(part)):{part,fields:explicit(t)};
   for(const f of fields)if(f==='part'||goal&&['region_kind','kind'].includes(f)||count&&f==='cycles'||kind==='near_region'&&f==='cycles')source.fields[f]={kind:'current_stage_explicit',quote:span,start:t.start,value:t[f]};
   if(at<0)tasks.push(t);else tasks[at]=t;trace.set(part,source);
  }
  if(!tasks.length)fail('BODY_GROUP_STAGE_AMBIGUOUS','身体目标缺少可确定的参与手，请明确左手或右手',{quote,start});
  if(actions.length&&!/^\s*(?:接着|然后|随后|再把|再将|再让|第[一二三四五\d]+段)/.test(quote))fail('BODY_GROUP_STAGE_AMBIGUOUS','请明确新增身体任务与前一段同时进行，还是接着进行',{quote,start});
  const fixed=[...new Set([...(switching?prior.fixed_parts.map(p=>['left_arm','right_arm'].includes(p)?swap(p):p):[]),...fixedIn(quote)])],forbidden=[...new Set([...(switching?prior.forbidden:[]),...(/不要点头|禁止点头/.test(quote)?['head_pitch_motion']:[])])];
  actions.push({quote,start,tasks,fixed_parts:fixed,forbidden});sources.push({ordinal:actions.length,tasks:tasks.map(t=>trace.get(t.part)),...(switching?{inherit_from_action:actions.length-1,rule:'本段明确要求 > 前段换边继承 > 系统设计'}:{})});
 }
 const globalText=actions.reduce((text,a)=>text.replace(a.quote,''),input),raw={...legacy,actions,fixed_parts:fixedIn(globalText)};
 return details?{...raw,field_sources:sources}:raw;
}
function ledger(input){return{schema:'body-group-language-ledger-2',policy:POLICY,requirements:require('./body-group-plan.cjs').raw(input,{details:true}),precedence:['current_stage_explicit','previous_stage_inherited','system_design']};}
function validateInheritance(plan){const r=ledger(plan.original_input).requirements,actions=plan.stages.filter(s=>s.kind==='action');for(const a of r.field_sources||[])for(const t of a.tasks){const f=t.fields.cycles;if(f.kind!=='previous_stage_inherited')continue;const previous=actions[f.from_action-1]?.tasks.find(x=>x.part===f.from_part),current=actions[a.ordinal-1]?.tasks.find(x=>x.part===t.part);if(previous&&current&&current.kind==='oscillate_region'&&(current.cycles??2)!==(previous.cycles??2))require('./body-group-plan.cjs').fail('BODY_GROUP_COUNT','换边后未明确改次数，须保留前段次数',{stage:a.ordinal,part:t.part,previous:previous.cycles??2,actual:current.cycles??2});}}
function isEdit(input){return /(?:改成|改为|改到|少做|多做|减少|增加).*(?:次|秒)|第[一二三四五\d]+段.*(?:就好|照旧|不变)|(?:插入|删除|去掉).*(?:停顿|停留|保持)/.test(input);}
function requested(input){return (head.test(input)||waist.test(input)||/换一边|交换两手|交换两边/.test(input))&&!/^(?:解释|说明|为什么|取消|停止)/.test(input);}
module.exports={POLICY,enrich,ledger,validateInheritance,unsupported,isEdit,requested};
