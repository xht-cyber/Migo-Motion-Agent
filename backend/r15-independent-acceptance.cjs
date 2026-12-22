'use strict';
// Independent requirements are bound before the designer proposes any motion.
// The same frozen list is measured for drafts, publication and artifact replay.
const D=require('./schema-validation.cjs'),V=require('./plan-version.cjs'),F=require('./r15-facts.cjs');
const ME=require('./r15-measurement.cjs'),G=require('./runtime-v04/generated.cjs');
const C=require('./runtime-v04/core.cjs'),K=require('../public/preview-assets/body-kinematics.js');
const PREVIOUS_POLICY='r15-independent-acceptance-1',POLICY='r15-independent-acceptance-2',TOL=1e-5;
const predicates=[...Object.keys(ME.DEFINITIONS),'continuous_motion','return_together','unsupported'];
const objectives=predicates.filter(p=>!['design_intent','unsupported'].includes(p));
const obj=(properties,required=[])=>({type:'object',additionalProperties:false,properties,required});
const en=(...values)=>({type:'string',enum:values});
const part=en(...ME.BODY,...ME.EYE),time={type:'number',minimum:0,maximum:120};
const event=obj({at_s:time,part,event:en('start','arrival','motion_end','return_start','end')});
const rowSchema=obj({quote:{type:'string',minLength:1,maxLength:1200},predicate:en(...predicates),
 parts:{type:'array',maxItems:6,uniqueItems:true,items:part},value:{type:'number'},unit:en('count','seconds','normalized','none'),
 direction:en('up','down','left','right','outward','inward','forward','backward','increase','decrease','left_up','right_up','left_down','right_down','center'),
 axis:en('upper','lower','yaw','pitch','roll','lift','x','y','z','open'),
 region:en('head_side','waist_side'),state:en('hold','standby'),window:obj({from:event,to:event},['from','to']),
 reason:{type:'string',minLength:1,maxLength:500}},['quote','predicate','parts']);
const envelope=items=>obj({requirements:{type:'array',minItems:1,maxItems:32,items}},['requirements']);
const legacySchema=envelope(rowSchema);
const symbols=['continuous_motion','continues_after','oscillates','return_together','before','parallel','unsupported'];
const schema=envelope(obj({...rowSchema.properties,
 predicate:en(...predicates,'continues_after','oscillates'),
 label:{type:'string',minLength:1,maxLength:180}
},rowSchema.required));
const fail=(message,details)=>{throw Object.assign(Error(message),{code:'R15_ACCEPTANCE_REQUIREMENTS',details});};

const PROMPT=`你是独立的Migo语义验收角色。从用户原话、实际澄清和所选版本独立提取验收项。只返回 JSON {"requirements":[...]}。每项包括逐字 quote、predicate、parts，以及该谓词需要的字段。未知角度、次数、时长让设计器决定，不编造锁值、位置、方向或父版本。短答接续原任务。
新建动作按要求区分参与部位与表现风格。身体和逻辑眼部需要动作时列 moves。新创作的“小幅、明快、配合”没有父版本可比较，用 design_intent 记录定性目标，仅可选填 label；“比原版更小”才用 amplitude_smaller。允许自主设计的表述无需生成 preserve_* 约束。
把开始、到达、持续、回位分开记录。明确起动时刻用 starts_at + value:数字 + unit:"seconds"；引文含该秒数。到达区域用 in_region + region，默认在本部位到达时测；这行不代替开始时刻。禁止进入区域用 forbidden_region。
从一个事件起继续另一部位已经开始的运动，用 continues_after + value:继续秒数 + unit:"seconds"。window.from 指触发继续的事件或绝对时刻，禁止把已经在运动的部位从零开始算作继续；window.to 指实际后续事件。原地连续运行且无触发关系用 continuous_motion。摆动、往返列 oscillates，明确次数另用 cycles 或 blink_count。共同回待机用 return_together，列参与部位，回位耗时无需编造。
每个明确秒数及次数须由独立测量项覆盖。锚点写 {at_s:数字}、{part:"left_arm",event:"start/arrival/motion_end"} 或整组 {event:"return_start/end"}。选用消息中的允许字段。修复时逐项处理全部诊断并返回完整清单。`;
const examples={
 style:{quote:'轻快',predicate:'design_intent',parts:['head'],label:'轻快'},
 start:{quote:'第3秒右手开始抬',predicate:'starts_at',parts:['right_arm'],value:3,unit:'seconds'},
 carry:{quote:'左手接着再摆两秒',predicate:'continues_after',parts:['left_arm'],value:2,unit:'seconds',window:{from:{part:'right_arm',event:'start'},to:{event:'return_start'}}},
 target:{quote:'抬到头旁',predicate:'in_region',parts:['right_arm'],region:'head_side'}
};

function literals(text,{spokenCounts=false}={}){
 const number=require('./r12-plan.cjs').number;
 const numeric=s=>{
  if(s.includes('点')){const [a,b]=s.split('点');return numeric(a)+Number('0.'+[...b].map(number).join(''));}
  if(s.includes('百')){const [a,b]=s.split('百');return (a?number(a):1)*100+(b?number(b.replace(/^零/,'')):0);}
  return number(s);
 };
 const pattern=spokenCounts
  ?/([0-9]+(?:\.[0-9]+)?|[零一二两三四五六七八九十百半]+(?:点[零一二三四五六七八九]+)?)\s*(秒钟|秒|次|遍|回|趟|下|轮)(?![a-zA-Z])/g
  :/([0-9]+(?:\.[0-9]+)?|[零一二两三四五六七八九十百半]+(?:点[零一二三四五六七八九]+)?)\s*(秒钟|秒|次|遍|回|趟)(?![a-zA-Z])/g;
 return [...text.matchAll(pattern)].filter(m=>{
  if(!spokenCounts||m[2].startsWith('秒'))return true;
  const before=text.slice(0,m.index),after=text.slice(m.index+m[0].length);
  return Number.isInteger(numeric(m[1]))&&
   !/(?:第|约|大概|大约|将近|至少|至多|最多|最少)\s*$|[\d零一二两三四五六七八九十百]\s*(?:到|至|[-–—~～])\s*$/.test(before)&&
   !/^\s*(?:左右|上下|多|以上|以下|以内)/.test(after);
 })
  .map(m=>({text:m[0],start:m.index,end:m.index+m[0].length,value:numeric(m[1]),unit:m[2].startsWith('秒')?'seconds':'count'}))
  .filter(n=>Number.isFinite(n.value));
}
function normalize(raw,input,context=[],policy=POLICY,{hasParent=false}={}){
 const modern=policy===POLICY;
 if(!modern&&policy!==PREVIOUS_POLICY)fail('验收清单版本未获支持。',{policy});
 const envelope=modern?structuredClone(raw):raw,changes=[];
 if(modern&&Array.isArray(envelope?.requirements))envelope.requirements.forEach((r,i)=>{
  if(!r||typeof r!=='object')return;
  const directions={upward:'up',downward:'down',leftward:'left',rightward:'right',forwards:'forward',backwards:'backward'};
  if(Object.hasOwn(directions,r.direction)){
   changes.push({row:i,rule:'direction_spelling',before:r.direction,after:directions[r.direction]});r.direction=directions[r.direction];
  }
  if(r.predicate==='design_intent'&&typeof r.value==='string'&&r.label===undefined&&(r.unit===undefined||r.unit==='none')){
   changes.push({row:i,rule:'qualitative_label',before:{value:r.value,unit:r.unit??null},after:{label:r.value}});r.label=r.value;delete r.value;delete r.unit;
  }
 });
 const errors=D.diagnose(envelope,modern?schema:legacySchema,'acceptance');
 if(modern&&Array.isArray(envelope?.requirements))for(const [index,r] of envelope.requirements.entries()){
  if(!r||typeof r!=='object')continue;
  const params=ME.DEFINITIONS[r.predicate]?.parameters;
  const allowed=new Set(['quote','predicate','parts','reason','window',...(params||[]),...(params?.includes('value')?['unit']:[])]);
  if(['continuous_motion','continues_after'].includes(r.predicate))for(const key of ['value','unit'])allowed.add(key);
  if(r.predicate==='return_together')allowed.add('state');
  if(r.predicate==='design_intent')allowed.add('label');
  for(const key of Object.keys(r))if(Object.hasOwn(schema.properties.requirements.items.properties,key)&&!allowed.has(key))errors.push({path:'acceptance.requirements.'+index+'.'+key,reason:'field_not_applicable',predicate:r.predicate,actual_value:r[key],allowed_fields:[...allowed]});
  if(!hasParent&&(ME.DEFINITIONS[r.predicate]?.spaces?.includes('artifact_difference')||['cycles_delta','tempo_slower','tempo_faster','amplitude_smaller','amplitude_larger'].includes(r.predicate))){
   errors.push({path:'acceptance.requirements.'+index+'.predicate',reason:'requires_actual_parent',actual_value:r.predicate,allowed_fix:'For a new design, measure body and eye participation directly. Qualitative design targets use design_intent; do not describe them as changes from an existing version.'});
  }
  if(!symbols.includes(r.predicate)&&Object.hasOwn(ME.DEFINITIONS,r.predicate)&&Array.isArray(r.parts)&&r.parts.every(p=>typeof p==='string')){
   for(const issue of ME.resolve(r).issues)errors.push({path:'acceptance.requirements.'+index+(issue.field?'.'+issue.field:''),reason:issue.kind,...issue});
  }
 }
 if(errors.length)fail('用户需求验收清单结构不完整，尚未开始设计。',{diagnostics:errors});
 const turns=[{id:'current',text:input},...context].filter((t,i,all)=>typeof t.text==='string'&&all.findIndex(x=>x.text===t.text)===i);
 const rows=envelope.requirements.map((r,i)=>{
  const sources=turns.flatMap(t=>{const start=t.text.indexOf(r.quote);return start<0?[]:[{turn_id:t.id,start,end:start+r.quote.length,quote:r.quote}];});
  if(!sources.length)fail('验收条件缺少真实用户原话。',{row:i,quote:r.quote,expected:'verbatim current input or confirmed clarification turn'});
  if(r.predicate==='unsupported'&&!r.reason)fail('无法核验的要求须说明证据或能力边界。',{row:i,quote:r.quote});
  if(['continuous_motion','continues_after'].includes(r.predicate)&&(!r.window||r.unit!=='seconds'||!(r.value>0)))fail('连续运动需要明确时窗与正时长。',{row:i,quote:r.quote});
  if(!(modern?symbols:['continuous_motion','return_together','before','parallel','unsupported']).includes(r.predicate)){
   const binding=ME.resolve(r);
   if(!binding.supported)fail('验收条件需要适用的数值、目标或测量参数。',{row:i,quote:r.quote,issues:binding.issues});
  }
  if(['before','parallel','return_together'].includes(r.predicate)&&r.parts.length<2)fail('相互关系必须绑定实际部位。',{row:i,quote:r.quote});
  if(modern&&['oscillates','continuous_motion','continues_after','return_together','before','parallel'].includes(r.predicate)&&(!r.parts.length||r.parts.some(p=>!ME.BODY.includes(p))))fail('此动作时间关系只支持实际身体部位。',{row:i,quote:r.quote,parts:r.parts});
  if(r.predicate==='continues_after'&&(r.window.from.at_s===0||r.window.from.event==='start'&&r.parts.includes(r.window.from.part)))fail('继续运动须从后续触发事件开始。',{row:i,quote:r.quote,observed_anchor:r.window.from,expected:'Use the actual trigger or later absolute time, separate from the continuing part’s initial start.'});
  for(const a of r.window?[r.window.from,r.window.to]:[]){
   if(!a.event&&a.at_s===undefined||a.event&&a.at_s!==undefined)fail('每个时窗端点只能是时间或实际事件。',{row:i,anchor:a});
   if(['start','arrival','motion_end'].includes(a.event)&&!ME.BODY.includes(a.part))fail('动作事件需要一个已支持的身体部位。',{row:i,anchor:a});
  }
  return {...r,id:'user_requirement_'+(i+1),source:sources[0]};
 });
 // A neutral literal inventory is a completeness check, not a language planner.
 // It must not coerce minutes, design defaults or the meaning of an event.
 const measuredTime=['hold','starts_at','ends_at','moving_duration','total_duration','continuous_motion','continues_after'];
 const measuredCount=['cycles','cycles_delta','blink_count'];
 const missing=turns.flatMap(t=>literals(t.text).filter(l=>!rows.some(r=>{
  const covers=r.source.turn_id===t.id&&l.start>=r.source.start&&l.end<=r.source.end;
  if(!covers)return false;
  if(r.predicate==='unsupported')return true;
  return r.unit===l.unit&&Math.abs((r.value??Infinity)-l.value)<TOL&&(l.unit==='seconds'?measuredTime:measuredCount).includes(r.predicate);
 })).map(l=>({...l,turn_id:t.id})));
 if(missing.length)fail('验收清单遗漏了用户明确给出的数值。',{missing,allowed_action:'Add objective requirements with exact quotes, values and units from the actual user turns. Do not rewrite user limits.'});
 const regionNames={waist_side:/腰[旁侧边]/g,head_side:/头[旁侧边]/g};
 const missingRegions=turns.flatMap(t=>Object.entries(regionNames).flatMap(([region,name])=>[...t.text.matchAll(name)].filter(m=>!rows.some(r=>
  r.source.turn_id===t.id&&m.index>=r.source.start&&m.index+m[0].length<=r.source.end&&
  (r.predicate==='unsupported'||['in_region','forbidden_region'].includes(r.predicate)&&r.region===region)
 )).map(m=>({turn_id:t.id,quote:m[0],region}))));
 if(missingRegions.length)fail('验收清单遗漏了原话中已知的目标区域。',{missing:missingRegions,allowed_action:'Use the source to decide target versus exclusion. Keep the region and its original polarity.'});
 if(!rows.some(r=>objectives.includes(r.predicate)||['continues_after','oscillates','unsupported'].includes(r.predicate)))
  fail('动作要求缺少可独立核对的结果。',{expected:'At least one objective outcome or a stated unsupported requirement'});
 return {policy,requirements:rows,sha256:V.hash(rows),...(changes.length?{normalization:changes}:{})};
}

function verify(intent,p,result,parent){
 const facts=result.facts,T=facts.duration_s,body=F.models(result.body.built.motion);
 const compiled=result.body.built.plan.final_return;
 const scopedReturn=result.body.adjustments?.find(x=>x.rule==='scoped-final-return-4')?.start_s;
 const returnStart=Number.isFinite(scopedReturn)?scopedReturn:Number.isFinite(compiled?.start_s)&&compiled.actual_duration_s>0?compiled.start_s:null;
 const windows=part=>facts.windows.filter(w=>w.part===part&&!w.continuation);
 const motion=(p,lo,hi)=>G.parts[p]?F.intervals(body,G.parts[p],lo,hi).filter(i=>i.moving):[];
 const anchor=a=>{
  if(a.at_s!==undefined)return a.at_s;
  if(a.event==='end')return T;
  if(a.event==='return_start')return returnStart;
  if(a.event==='start')return motion(a.part,0,T)[0]?.start;
  const w=windows(a.part);
  if(w.length!==1)return null;
  return a.event==='arrival'?w[0].arrival:w[0].end;
 };
 const rows=intent.requirements.map(r=>{
  const out=(status,actual,reason)=>({requirement_id:r.id,quote:r.quote,source:r.source,predicate:r.predicate,parts:r.parts,status,expected:{...(r.value!==undefined?{value:r.value,unit:r.unit}:{}),...(r.direction?{direction:r.direction}:{}),...(r.region?{region:r.region}:{}),...(r.state?{state:r.state}:{}),...(r.window?{window:r.window}:{})},actual,...(reason?{reason}:{})});
  if(r.predicate==='unsupported')return out('UNSUPPORTED',null,r.reason);
  if(r.predicate==='design_intent')return out('PENDING_SUBJECTIVE_REVIEW',r.label?{label:r.label}:null,'Independent evaluator checks style from actual curves.');
  let lo=0,hi=T;
  if(r.window){lo=anchor(r.window.from);hi=anchor(r.window.to);}
  else if(r.predicate==='in_region'){
   const x=r.parts.flatMap(windows);
   if(x.length===1)lo=hi=x[0].arrival;else return out('INSUFFICIENT_EVIDENCE',null,'No unique arrival event. Use a verified window.');
  }else if(r.predicate==='hold'){
   const tasks=r.parts.flatMap(windows);
   if(tasks.length===1){lo=tasks[0].end;hi=tasks[0].hold_end;}
  }else if(['ends_at','direction'].includes(r.predicate)&&returnStart!==null)hi=returnStart;
  if(!Number.isFinite(lo)||!Number.isFinite(hi)||lo<0||hi>T+TOL||hi<lo)return out('INSUFFICIENT_EVIDENCE',{interval_s:[lo??null,hi??null]},'Required observation event or interval is unavailable.');
  if(['continuous_motion','continues_after'].includes(r.predicate)){
   const measurements=r.parts.map(part=>{
    const spans=motion(part,lo,hi),window={part,moving_seconds:spans.reduce((n,i)=>n+i.end-i.start,0),spans};
    if(r.predicate==='continues_after')window.motion_entering_trigger=motion(part,0,lo).some(i=>i.start<lo-TOL&&Math.abs(i.end-lo)<TOL);
    return window;
   });
   const pass=hi>lo&&Math.abs(hi-lo-r.value)<TOL&&measurements.length>0&&measurements.every(m=>Math.abs(m.moving_seconds-r.value)<TOL&&m.motion_entering_trigger!==false);
   return out(pass?'SATISFIED':'VIOLATED',{from_s:lo,to_s:hi,window_seconds:hi-lo,measurements});
  }
  if(r.predicate==='oscillates'){
   const parts=r.parts.map(part=>({part,channels:G.parts[part].map(id=>{
    const subject=windows(part),model=body.find(m=>m.id===id);
    const reversals=subject.map(w=>{
     const start=Math.max(lo,w.arrival),end=Math.min(hi,w.end);
     if(!model||end-start<=TOL)return false;
     const legs=F.runs(model,start,end).filter(x=>x.sign);
     return legs.some((leg,i)=>i>0&&leg.sign!==legs[i-1].sign);
    });
    return {id,reversed_during_subject:reversals.includes(true)};
   })}));
   return out(parts.every(x=>x.channels.some(c=>c.reversed_during_subject))?'SATISFIED':'VIOLATED',{parts,excludes_approach_and_return:true});
  }
  if(r.predicate==='return_together'){
   const arrivals=r.parts.map(part=>({part,start_s:returnStart===null?null:motion(part,returnStart,T)[0]?.start??null}));
   const final=F.verify({...p,semantic_contract:{...p.semantic_contract,requirements:[{id:r.id,predicate:'final_state',parts:r.parts,state:'standby'}]}},result,parent,facts);
   if(returnStart===null)return out('VIOLATED',{return_start_s:null,parts:arrivals,standby:final.pass});
   return out(final.pass&&arrivals.every(a=>a.start_s!==null&&Math.abs(a.start_s-returnStart)<TOL)?'SATISFIED':'VIOLATED',{return_start_s:returnStart,parts:arrivals,standby:final.pass});
  }
  if(['before','parallel'].includes(r.predicate)){
   const end=returnStart??hi,tracks=r.parts.map(part=>motion(part,lo,end));
   if(tracks.some(w=>!w.length))return out('INSUFFICIENT_EVIDENCE',{tracks});
   const pass=r.predicate==='before'?tracks.every((t,i)=>i===0||tracks[i-1][0].start<t[0].start-TOL):
    tracks[0].some(a=>tracks[1].some(b=>Math.min(a.end,b.end)-Math.max(a.start,b.start)>TOL));
   return out(pass?'SATISFIED':'VIOLATED',{tracks});
  }
  if(r.predicate==='direction'&&['outward','inward'].includes(r.direction)&&r.parts.every(part=>part.endsWith('_arm'))){
   if(hi-lo<=TOL)return out('INSUFFICIENT_EVIDENCE',{interval_s:[lo,hi]});
   const d=require('./body-solver.cjs').definition(),n=Math.ceil((hi-lo)/.025);
   const times=Array.from({length:n+1},(_,i)=>lo+(hi-lo)*i/n);
   const positions=times.map(t=>K.state(d,Object.fromEntries(body.map(m=>[m.id,C.M.evaluate(m,t,-1)[0]]))).tasks);
   const paths=r.parts.map(part=>{
    const left=part==='left_arm',hand=left?'left_hand':'right_hand',sign=(left?1:-1)*(r.direction==='outward'?1:-1);
    const start=positions[0][hand][0],progress=positions.map(x=>(x[hand][0]-start)*sign);
    return{part,start_hand_m:positions[0][hand],end_hand_m:positions.at(-1)[hand],net_direction_m:progress.at(-1),most_opposite_to_start_m:Math.min(...progress)};
   });
   const pass=paths.length&&paths.every(p=>p.net_direction_m>TOL&&p.most_opposite_to_start_m>=-.002);
   return out(pass?'SATISFIED':'VIOLATED',{interval_s:[lo,hi],method:'FK sampled from actual polynomial motion at <=25ms; 2mm opposite-direction tolerance',samples:times.length,paths});
  }
  const {window,source,reason,...predicate}=r;
  const target={...predicate,...(r.window||lo!==0||hi!==T?{scope:{kind:'interval',from:{at_s:lo},to:{at_s:hi}}}:{})};
  const exact=F.verify({...p,semantic_contract:{...p.semantic_contract,requirements:[target]}},result,parent,facts).rows.find(x=>x.requirement_id===r.id);
  return out(exact?.status==='satisfied'?'SATISFIED':exact?.status==='violated'?'VIOLATED':'INSUFFICIENT_EVIDENCE',exact?.actual??null,exact?.message);
 });
 return {policy:intent.policy,requirements_sha256:intent.sha256,body_sha256:facts.body_sha256,eye_sha256:facts.eye_sha256,pass:rows.every(r=>['SATISFIED','PENDING_SUBJECTIVE_REVIEW'].includes(r.status)),rows};
}
function guard(intent,p,result,parent){
 const checks=verify(intent,p,result,parent);
 if(!checks.pass)throw Object.assign(Error('实际动作还有原话明确要求未满足，已保留草稿等待修正。'),{code:'R15_ACCEPTANCE_MEASURE',details:{checks:checks.rows.filter(r=>!['SATISFIED','PENDING_SUBJECTIVE_REVIEW'].includes(r.status)),allowed_action:'Use expected and actual measurements. Adjust unlocked design values only. Preserve every independently bound user requirement.'}});
 return checks;
}
module.exports={POLICY,PREVIOUS_POLICY,PROMPT,schema,examples,normalize,verify,guard,literals};
