'use strict';
// Independent raw requirements. A model proposes design values; it never authors this ledger.
const L=require('./eye-plan-v1.cjs'),P=require('./eye-protocol.cjs'),E=require('./eye-events.cjs'),V=require('./plan-version.cjs'),Cfg=require('./eye-config.cjs');
const number=require('./motion-semantics.cjs').number,N='[一二两三四五六七八九十零半\\d.]+';
const fail=L.fail,src=m=>({kind:'user_explicit',quote:m[0],start:m.index});
function event(s){return /结束(?:以)?后|结束时|完成(?:以)?后/.test(s)?'end':/到位后|到达后/.test(s)?'arrival':/开始挠头|主体开始|开始来回/.test(s)?'body_start':/回位开始|回待机时/.test(s)?'final_return_start':'start';}
const eventExplicit=s=>/开始|结束|到位|到达|完成|回位|回待机时/.test(s);
function direction(s){return /右上/.test(s)?'right_up':/左上/.test(s)?'left_up':/右/.test(s)?'right':/左/.test(s)?'left':/上/.test(s)?'up':/下/.test(s)?'down':/正前|回正|居中/.test(s)?'center':null;}
function extract(input,previous=null){
 const legacy=L.extract(input,previous),r={...legacy,schema:'eye-requirements-2',requirements:[],forbidden:[],preserve:[],coverage:[]};
 r.unsupported=legacy.unsupported.filter(x=>!x.startsWith('当前没有定位')&&!x.startsWith('请明确眨眼要改'));
 const preserve=/(?:其他|其它).{0,3}(?:不变|照旧|保留)|照旧|保持原样|保留/.test(input);
 r.mode=previous&&(/改|换成|快|慢|少一次|增加一次|少做|照旧|其他不变|其它不变|保留/.test(input)||preserve)?'modify':'create';
 r.preserve_other=!!previous&&r.mode==='modify';
 let lastOrdinal=null;
 for(const m of input.matchAll(/[^，,；;。]+/g)){
  const s=m[0],source=src(m),ord=s.match(new RegExp('第('+N+')(?:段|阶段)')),ordinal=ord?number(ord[1]):lastOrdinal;
  if(ord)lastOrdinal=ordinal;
  const eyeExplicit=/左眼|右眼|双眼|两只眼|两眼|单眼/.test(s),eyes=/只.{0,3}左眼|左眼/.test(s)?'left':/只.{0,3}右眼|右眼/.test(s)?'right':'both';
  const denied=/(?:不要|禁止|不许|别|不能|不得)|不(?:看向|望向|注视)/.test(s),noBlink=/(?:不要|禁止|不许|别|不能|不得).{0,4}眨|(?:右眼|左眼|双眼|眼睛).{0,3}不眨/.test(s);
  const gaze=/看向|望向|视线|注视/.test(s),dir=gaze?direction(s.split(/看向|望向|注视|视线(?:改成|改为|改到)?/).at(-1)):null;
  if(noBlink)r.forbidden.push({kind:'blink',stage_ordinal:ordinal||null,eyes,source});
  if(gaze&&denied){if(!dir)r.unsupported.push('禁止视线要求尚不能确定方向，请明确方向');else r.forbidden.push({kind:'gaze_direction',stage_ordinal:ordinal||null,eyes,direction:dir,source});}
  if(/眨/.test(s)&&!noBlink){const count=s.match(new RegExp('('+N+')次')),cycles=count?number(count[1]):2;
   if(r.mode==='create')r.requirements.push({kind:'blink',stage_ordinal:ordinal||1,event:event(s),event_locked:eventExplicit(s),eyes,cycles,cycles_locked:!!count,source});
   else{if(count)r.requirements.push({kind:'set_cycles',target_kind:'blink',stage_ordinal:ordinal,value:cycles,source});if(eyeExplicit)r.requirements.push({kind:'set_eyes',target_kind:'blink',stage_ordinal:ordinal,value:eyes,source});if(eventExplicit(s))r.requirements.push({kind:'set_event',target_kind:'blink',stage_ordinal:ordinal,value:event(s),source});}
  }
  if(gaze&&!denied){if(!dir&&!/视线保持/.test(s))r.unsupported.push('请明确视线方向，例如左上、右上或正前方');else if(dir){
   if(r.mode==='create')r.requirements.push({kind:/保持视线|视线保持/.test(s)?'gaze_hold':'gaze_to',stage_ordinal:ordinal||1,event:event(s),event_locked:eventExplicit(s),eyes,direction:dir,source});
   else{r.requirements.push({kind:'set_direction',target_kind:'gaze_to',stage_ordinal:ordinal,value:dir,source});if(eventExplicit(s))r.requirements.push({kind:'set_event',target_kind:'gaze_to',stage_ordinal:ordinal,value:event(s),source});if(eyeExplicit)r.requirements.push({kind:'set_eyes',target_kind:'gaze_to',stage_ordinal:ordinal,value:eyes,source});}
  }}
  if(/照旧|不变|保留/.test(s))r.preserve.push({stage_ordinal:ordinal||null,source});
 }
 if(r.mode==='modify'&&/快|慢/.test(input)){const m=input.match(/(?:稍微)?(?:快|慢)(?:一点|一些)?/);r.requirements.push({kind:'scale_tempo',target_kind:'blink',stage_ordinal:null,value:/快/.test(m[0])?1.25:.8,source:src(m),value_kind:'system_design'});}
 for(const q of r.requirements){const m=q.source.quote.match(new RegExp('(?:延迟|开始后)('+N+')秒'));if(m)q.offset_s=number(m[1]);if(['blink','set_cycles'].includes(q.kind)){const n=q.value??q.cycles;if(!Number.isInteger(n)||n<1||n>20)r.unsupported.push('眨眼次数支持1～20次');}}
 if(!r.requirements.length)r.unsupported.push('当前没有定位到可执行的眼部新增或修改要求；禁止项已保留但不会凭空添加动作');
 // Reject substantial additions that the bounded grammar cannot bind. Do not turn them into defaults.
 if(/交替|轮流|随机|追踪|跟踪|闭眼不睁|持续闭眼|旋转视线|画圈|变红|变蓝|颜色|瞳孔|眯眼|发光/.test(input))r.unsupported.push('本轮尚未支持该眼部时序或追踪要求');
 if(previous&&r.preserve_other)for(const f of previous.requirements.forbidden||[])if(typeof f==='object'&&!r.forbidden.some(x=>V.hash(x)===V.hash(f)))r.forbidden.push({...f,inherited_from_plan:V.hash(previous)});return r;
}
function locate(previous,q){const xs=previous?.actions.filter(a=>(q.target_kind==='gaze_to'?a.kind.startsWith('gaze'):a.kind===q.target_kind)&&(!q.stage_ordinal||a.stage_ordinal===q.stage_ordinal))||[];if(xs.length!==1)fail('眼部修改对象不能唯一确定，请指定动作段',{request:q,candidates:xs.map(a=>a.id)});return xs[0];}
function proposal(r,previous){if(r.unsupported.length)fail('眼部要求暂未执行：'+r.unsupported.join('；'),r);if(r.mode==='modify')return{kind:'modify',operations:r.requirements.map(q=>({kind:q.kind,action_id:locate(previous,q).id,value:q.value}))};return{kind:'create',actions:r.requirements.map(q=>({kind:q.kind,stage_ordinal:q.stage_ordinal,event:q.event,eyes:q.eyes,...(q.offset_s===undefined?{}:{offset_s:q.offset_s}),...(r.tempo&&q.kind==='blink'?{tempo:r.tempo.value}:{}),...(q.kind==='blink'?{cycles:q.cycles}:{direction:q.direction}),...Object.fromEntries(Object.entries(r.timing).filter(([k])=>q.kind==='blink'?!['hold_s','move_s'].includes(k):['hold_s','move_s'].includes(k)).map(([k,v])=>[k,v.value])),end:r.end}))};}
function prepare(input,selected,answer){
 const body=selected.bodyItem||selected,previous=selected.eyePlan||null,r=extract(input,previous),changes=[],coverage=[],adjustments=[];
 if(r.unsupported.length)fail('眼部要求暂未执行：'+r.unsupported.join('；'),r);P.validate(answer);if(answer.kind!==r.mode)fail('眼部创建/修改类型与原话或所选版本不符',{expected:r.mode,actual:answer.kind});
 // Reuse unchanged body-side full-curve/complete-duration guards without deriving user requirements from the candidate.
 for(const condition of r.body_conditions){const interval=condition.stage_ordinal?E.events(body).find(e=>e.ordinal===condition.stage_ordinal):{start:0,end:body.motion.Meta.Duration};if(!interval)fail('身体限制指向不存在的语义动作段',condition);const M=require('./runtime-v03/engine/math'),models=M.prepareMotion(body.motion,require('./runtime-v03/check-spec.cjs').config,{mode:'raw'}).models;for(const id of condition.channels){const model=models.find(m=>m.id===id);if(!model)fail('身体缺少受约束通道',{id});const bound=M.analyzeModel(M.clipModel(model,interval.start,interval.end));if(bound.max-bound.min>1e-7)fail('所选身体版本不满足新增固定/禁止要求；眼部编辑不会改写身体',{condition,id});}}
 if(r.total_s&&Math.abs(r.total_s.value-body.motion.Meta.Duration)>.001)fail('眼部编辑不能改变身体完整时长',{requested:r.total_s,actual:body.motion.Meta.Duration});
 let actions;
 if(answer.kind==='modify'){
  actions=structuredClone(previous.actions);const required=r.requirements.map(q=>({...q,action_id:locate(previous,q).id})),seen=new Set();
  for(const op of answer.operations){const index=required.findIndex((q,i)=>!seen.has(i)&&q.kind===op.kind&&q.action_id===op.action_id&&(q.value_kind==='system_design'?(typeof op.value==='number'&&(q.value>1?op.value>1&&op.value<=2:op.value<1&&op.value>=.5)):V.hash(q.value)===V.hash(op.value)));
   if(index<0)fail('修改操作遗漏、新增或改变了本轮明确要求',{operation:op,requirements:required});seen.add(index);const a=actions.find(a=>a.id===op.action_id),before=structuredClone(a);
   if(op.kind==='set_cycles'){if(!Number.isInteger(op.value)||op.value<1||op.value>20)fail('眨眼次数不合法');a.cycles=op.value;a.locks=[...new Set([...a.locks,'cycles'])];}
   else if(op.kind==='set_eyes'){if(!['both','left','right'].includes(op.value))fail('未知目标眼');a.eyes=op.value;}
   else if(op.kind==='set_direction'){if(!L.directions[op.value])fail('未知视线方向');a.direction=op.value;a.target=structuredClone(L.directions[op.value]);}
   else if(op.kind==='set_event')a.binding=E.binding(body,a.stage_ordinal,op.value);
   else if(op.kind==='scale_tempo'){for(const k of ['close_s','closed_s','open_s','gap_s']){if(a.locks.includes(k))fail('节奏修改与此前锁定时间冲突',{field:k,action_id:a.id});a[k]/=op.value;}}
   else if(op.kind==='set_end')a.end.mode=op.value;
   changes.push({operation:op,before,after:structuredClone(a)});coverage.push({requirement:required[index],action_id:a.id,operation:op,covered:true});
  }
  for(const [i,q]of required.entries())if(!seen.has(i)){const a=actions.find(a=>a.id===q.action_id),value={set_cycles:a.cycles,set_eyes:a.eyes,set_direction:a.direction,set_event:a.binding.event,set_end:a.end.mode}[q.kind];if(value!==undefined&&V.hash(value)===V.hash(q.value)){seen.add(i);coverage.push({requirement:q,action_id:a.id,covered:true,method:'already_satisfied_by_unchanged_action'});}}if(seen.size!==required.length)fail('修改操作遗漏了本轮明确要求',{missing:required.filter((q,i)=>!seen.has(i))});
 }else{
  if(answer.actions.length!==r.requirements.length)fail('眼部原话要求被遗漏或新增',{requirements:r.requirements,actual:answer});const used=new Set();
  actions=answer.actions.map((q,i)=>{const index=r.requirements.findIndex((w,n)=>!used.has(n)&&q.kind===w.kind&&q.stage_ordinal===w.stage_ordinal&&q.eyes===w.eyes);if(index<0)fail('眼部候选不满足原话部位或动作段',{actual:q,requirements:r.requirements});const w=r.requirements[index];used.add(index);
   for(const k of ['event','direction','offset_s'])if(w[k]!==undefined&&(k!=='event'||w.event_locked)&&q[k]!==w[k]&&!(k==='offset_s'&&w[k]===0&&q[k]===undefined))fail('眼部候选不满足原话字段',{field:k,expected:w[k],actual:q[k],source:w.source});if(w.cycles_locked&&q.cycles!==w.cycles)fail('眼部候选不满足原话次数',{expected:w.cycles,actual:q.cycles});if(r.tempo&&q.tempo!==r.tempo.value)fail('眼部明确节奏被改写');if(r.end_explicit&&q.end!==r.end)fail('眼部明确结束策略被改写');
   const a={id:q.id||q.kind+'_'+q.stage_ordinal+'_'+(i+1),kind:q.kind,stage_ordinal:q.stage_ordinal,eyes:q.eyes,binding:E.binding(body,q.stage_ordinal,q.event),offset_s:q.offset_s??0,end:{mode:q.end||r.end,transition_s:q.return_s??.3},locks:[],source:w.source};
   if(q.kind==='blink')Object.assign(a,{cycles:q.cycles??w.cycles,close_s:(q.close_s??.12)/(q.tempo??1),closed_s:(q.closed_s??.06)/(q.tempo??1),open_s:(q.open_s??.18)/(q.tempo??1),gap_s:(q.gap_s??.15)/(q.tempo??1),locks:w.cycles_locked?['cycles']:[]});else Object.assign(a,{direction:q.direction,target:structuredClone(L.directions[q.direction]),move_s:q.kind==='gaze_hold'?0:q.move_s??.35,hold_s:q.hold_s??Math.max(0,a.binding.stage_end_s-a.binding.time_s-(q.move_s??.35)-(a.end.mode==='return_default'?a.end.transition_s:0))});if(!a.target&&q.kind!=='blink')fail('视线候选缺少合法方向');if(r.tempo)a.locks.push('tempo','close_s','closed_s','open_s','gap_s');
   for(const[k,x]of Object.entries(r.timing))if((q.kind==='blink')===(!['hold_s','move_s'].includes(k))){if(a[k]!==x.value)fail('眼部明确时间被候选改写',{field:k,expected:x.value,actual:a[k]});a.locks.push(k);}coverage.push({requirement:w,action_id:a.id,covered:true});return a;
  });
 }
 if(new Set(actions.map(a=>a.id)).size!==actions.length)fail('重复眼部动作ID');
 // The original bounded fitter adjusts only unlocked timings; no body extension.
 for(const a of actions){if(V.hash(a.binding)!==V.hash(E.binding(body,a.stage_ordinal,a.binding.event)))fail('眼部事件与实际身体版本不符');fit(a,adjustments);}
 const plan={schema_version:'eye-plan-2',original_input:input,seed_input:previous?.seed_input||input,body:E.bodyIdentity(body),configuration:Cfg.identity(),actions,requirements:r,changes,coverage,design_adjustments:adjustments,preservation:previous?{parent_plan_sha256:V.hash(previous),untouched_actions:previous.actions.filter(a=>!changes.some(c=>c.operation.action_id===a.id)).map(a=>({id:a.id,sha256:V.hash(a)}))}:null,provenance:{scope:'eye_only_body_immutable',user:r.requirements.map(q=>q.source),system_design:'Logical target magnitudes and unlocked timings are software design values',history:previous?[...(previous.provenance.history||[]),{input:previous.original_input,plan_sha256:V.hash(previous)}]:[]}};
 for(const f of r.forbidden)for(const a of actions)if((!f.stage_ordinal||a.stage_ordinal===f.stage_ordinal)&&(f.eyes==='both'||a.eyes==='both'||a.eyes===f.eyes)&&((f.kind==='blink'&&a.kind==='blink')||(f.kind==='gaze_direction'&&a.kind.startsWith('gaze')&&a.direction===f.direction)))fail('候选违反原话眼部禁止要求',{forbidden:f,action_id:a.id});
 plan.stage_windows=E.events(body);return plan;
}
function fit(a,adjustments){const available=a.binding.stage_end_s-a.binding.time_s-a.offset_s,need=a.kind==='blink'?a.cycles*(a.close_s+a.closed_s+a.open_s)+(a.cycles-1)*a.gap_s:a.move_s+a.hold_s+(a.end.mode==='return_default'?a.end.transition_s:0);if(available<=0)fail('所选事件之后没有可用眼部时域');if(need<=available+1e-9)return;if(a.kind!=='blink')fail('视线锁定要求放不下，身体时长不会延长');const weights={close_s:a.cycles,closed_s:a.cycles,open_s:a.cycles,gap_s:a.cycles-1},fields=Object.keys(weights),locked=fields.filter(k=>a.locks.includes(k)).reduce((n,k)=>n+a[k]*weights[k],0),factor=(available-locked)/(need-locked);if(!Number.isFinite(factor)||factor<=0||fields.some(k=>!a.locks.includes(k)&&a[k]*factor<(k==='open_s'||k==='close_s'?.03:0)-1e-10))fail('用户锁定的眼部次数/时间与身体时域冲突');for(const k of fields)if(!a.locks.includes(k)){const before=a[k];a[k]*=factor;adjustments.push({action_id:a.id,field:k,before,after:a[k],kind:'system_design_adjustment',reason:'Fit unlocked eye timings only; body and user locks unchanged'});}}
module.exports={requested:text=>L.requested(text)||/(?:双眼|两眼).{0,4}眨|眨.{0,4}(?:左|右|双|两)眼/.test(text),extract,proposal,prepare,prepareHistorical:L.prepare,fail,directions:L.directions,event,locate};
