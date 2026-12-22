'use strict';
const C=require('./eye-config.cjs'),P=require('./eye-protocol.cjs'),V=require('./plan-version.cjs'),M=require('./runtime-v03/engine/math'),Native=require('./runtime-v03/engine/part-native'),config=require('./runtime-v04/core.cjs').config;
const Expression=require('./eye-expression.cjs');
const fail=(message,details)=>{throw Object.assign(Error(message),{code:'EYE_CURVE_CHECK',details});};
function check(motion,c=C.logical,{continuity='C2'}={}){C.validate(c);const T=motion.Meta?.Duration;if(!Number.isFinite(T)||T<=0||T>P.policy.maximum_duration_s||motion.Meta.Loop!==false)fail('眼部时域或循环策略不合法');if(!Array.isArray(motion.Curves)||!motion.Curves.length||motion.Curves.length>Object.keys(c.channels).length)fail('眼部通道数量不合法');const seen=new Set();let segments=0;
 for(const curve of motion.Curves){if(curve.Target!=='Parameter'||!c.channels[curve.Id]||seen.has(curve.Id))fail('未知、重复或非眼部通道',{id:curve.Id});seen.add(curve.Id);if(!curve.Segments.every(Number.isFinite))fail('曲线存在非有限值');M.parseCurve(curve);if(Math.abs(curve.Segments[0])>1e-10||Math.abs(curve.Segments.at(-2)-T)>1e-8)fail('每条眼部曲线须覆盖身体完整时域');for(let j=2,t=0;j<curve.Segments.length;){const kind=curve.Segments[j++];if(![0,1].includes(kind))fail('不支持的眼部曲线段类型');for(let n=0;n<(kind===1?3:1);n++){const next=curve.Segments[j++];j++;if(next<=t+1e-12||next>T+1e-8)fail('眼部时间必须严格递增且在身体时域内',{id:curve.Id,kind,index:j-2,previous_s:t,next_s:next,duration_s:T});t=next;}segments++;}}
 if(segments>P.policy.maximum_segments||Buffer.byteLength(JSON.stringify(motion))>P.policy.maximum_bytes)fail('眼部输出超过有限上限');
 const rows=M.prepareMotion(motion,config,{mode:'raw'}).models.map(model=>{const a=M.analyzeModel(model),p=c.channels[model.id];if(a.min<p.min-1e-7||a.max>p.max+1e-7||a.positionJumps.length||continuity==='C2'&&a.velocityJumps.length)fail('眼部实际曲线越限或连接不连续',{id:model.id,min:a.min,max:a.max,range:[p.min,p.max]});let accelerationJump=0;for(const s of model.segs.slice(1)){const l=M.evaluate(model,s.t0,-1),r=M.evaluate(model,s.t0,1);accelerationJump=Math.max(accelerationJump,Math.abs(l[2]-r[2]));}if(continuity==='C2'&&accelerationJump>1e-4)fail('新生成眼部连接加速度不连续',{id:model.id,accelerationJump});return{id:model.id,min:a.min,max:a.max,max_speed:a.maxSpeed,max_acceleration:a.maxAcceleration,acceleration_jump:accelerationJump,unit:p.unit,range:[p.min,p.max],continuity};});
 return{pass:true,method:'Analytic polynomial extrema and all segment q/v/a joins, not finite sampling alone',rows,segments,duration_s:T,loop:false,hardware_limits_applied:false};
}
function compile(plan,c=C.logical,expressions=false){C.validate(c);if(plan?.schema_version!=='eye-plan-1'||!Array.isArray(plan.actions)||!plan.actions.length||plan.actions.length>16||!plan.body||!plan.configuration)fail('眼部计划结构或数量不合法');for(const a of plan.actions)if(!['blink','gaze_to','gaze_hold',...(expressions?Expression.kinds:[])].includes(a.kind)||!['both','left','right'].includes(a.eyes)||!a.binding||!Array.isArray(a.locks)||!a.end)fail('眼部动作字段不合法',{action:a.id});if(c.kind!=='logical_demo')fail('本轮正式映射适配器未验收，不能把逻辑值当成正式目标参数');if(V.hash(c)!==plan.configuration.sha256)fail('配置身份不一致');const T=plan.body.duration_s,tracks=new Map((expressions?Object.keys(c.channels):C.IDS).map(id=>[id,[]])),schedule=[];
 for(const a of plan.actions){require('./execution-context.cjs').check();const start=a.binding.time_s+a.offset_s;if(!Number.isFinite(start)||start<0||start>T)fail('眼部事件偏移超出身体时域',{action:a.id,start,T});const sides=a.eyes==='both'?['left','right']:[a.eyes],pieces=[];let t=start;const add=(seconds,targets,kind)=>{if(!Number.isFinite(seconds)||seconds<0)fail('非法眼部时长');if(seconds===0)return;pieces.push({start_s:t,end_s:t+seconds,targets,kind});t+=seconds;};
 if(a.kind==='blink'){if(!Number.isInteger(a.cycles)||a.cycles<1||a.cycles>20)fail('眨眼次数应在1～20次');for(let n=0;n<a.cycles;n++){add(a.close_s,Object.fromEntries(sides.map(s=>['logic.'+s+'.open',0])),'close');add(a.closed_s,Object.fromEntries(sides.map(s=>['logic.'+s+'.open',0])),'closed');add(a.open_s,Object.fromEntries(sides.map(s=>['logic.'+s+'.open',1])),'open');if(n<a.cycles-1)add(a.gap_s,Object.fromEntries(sides.map(s=>['logic.'+s+'.open',1])),'gap');}}
 else if(Expression.isExpression(a.kind)){
  if(!Number.isFinite(a.level)||a.level<0||a.level>1)fail('眼部表现强度越限',{action:a.id,actual:a.level});
  const axis=Expression.axis(a.kind);
  const target=Object.fromEntries(sides.map(side=>['logic.'+side+'.'+axis,a.level]));
  add(a.move_s,target,'expression_to');
  add(a.hold_s,target,'expression_hold');
  if(a.end.mode==='return_default')add(a.end.transition_s,Object.fromEntries(Object.keys(target)
   .filter(id=>!a.end.sides||a.end.sides.includes(id.split('.')[1]))
   .map(id=>[id,c.channels[id].default])),'return_default');
 }
 else{if(![a.target.x,a.target.y].every(v=>Number.isFinite(v)&&Math.abs(v)<=1))fail('逻辑视线目标越限');const target=Object.fromEntries(sides.flatMap(s=>[['logic.'+s+'.x',a.target.x],['logic.'+s+'.y',a.target.y]]));add(a.move_s,target,'gaze_to');add(a.hold_s,target,'gaze_hold');if(a.end.mode==='return_default')add(a.end.transition_s,Object.fromEntries(Object.keys(target).filter(id=>!a.end.sides||a.end.sides.includes(id.split('.')[1])).map(id=>[id,c.channels[id].default])),'return_default');}
 if(t>T+1e-8||t>a.binding.stage_end_s+1e-8)fail('眼部内容放不下，身体时长不会被延长',{action:a.id,start_s:start,end_s:t,stage_end_s:a.binding.stage_end_s,body_duration_s:T,locked:a.locks,adjustable:'Only explicitly unlocked design timings may be adjusted before compiling'});
 for(const p of pieces)for(const [id,value]of Object.entries(p.targets)){tracks.get(id).push({...p,value,action_id:a.id});}
 schedule.push({action_id:a.id,kind:a.kind,eyes:a.eyes,binding:a.binding,start_s:start,end_s:t,cycles:a.cycles||0,end_policy:a.end,segments:pieces.map(p=>({start_s:p.start_s,end_s:p.end_s,kind:p.kind}))});
 }
 const curves=[];for(const [id,pieces]of tracks){let time=0,value=c.channels[id].default,out=[0,value];const sorted=pieces.sort((a,b)=>a.start_s-b.start_s);for(const p of sorted){if(p.start_s<time-1e-8)fail('同一眼部通道存在重叠动作',{id,action:p.action_id});if(p.start_s>time+1e-10){out.push(0,p.start_s,value);time=p.start_s;}const seconds=p.end_s-p.start_s;if(['gaze_hold','expression_hold'].includes(p.kind)&&Math.abs(value-p.value)>1e-7)fail('眼部尚未到达目标，不能把移动记作保持',{id,action:p.action_id,actual:value,target:p.value});if(Math.abs(value-p.value)<1e-12){
  // A derived hold can be roundoff against the preceding bridge endpoint.
  // Elide only a zero-width constant; actual movement remains checked.
  if(p.end_s>out.at(-2)+1e-12)out.push(0,p.end_s,p.value);
 }else out.push(...Native.bridge([value,0,0],[p.value,0,0],p.start_s,seconds));time=p.end_s;value=p.value;}if(time<T-1e-10)out.push(0,T,value);curves.push({Target:'Parameter',Id:id,Segments:out});}
 const motion={format:'logical-eye-curves-1',Version:3,Meta:{Duration:T,Fps:30,Loop:false},Curves:curves},report=check(motion,c),json=JSON.stringify(motion,null,2)+'\n';
 const built={motion,json,schedule,report:{...report,semantic_curve_audit:null,compiler:'eye-compiler-1',generation:'direct_parameter_computation_no_source_id',configuration:plan.configuration,output_sha256:require('./evaluation-baseline.cjs').sha(Buffer.from(json))}};
 try{built.report.semantic_curve_audit=audit(plan,motion,schedule);}
 catch(error){
  Object.defineProperty(error,'previewEye',{value:built});
  throw error;
 }
 return built;
}
function audit(plan,motion,schedule){const models=M.prepareMotion(motion,config,{mode:'raw'}).models,rows=[];for(const a of plan.actions){const window=schedule.find(s=>s.action_id===a.id),sides=a.eyes==='both'?['left','right']:[a.eyes];for(const side of sides){if(a.kind==='blink'){const model=models.find(m=>m.id==='logic.'+side+'.open'),legs=[];for(const seg of M.clipModel(model,window.start_s,window.end_s).segs){const v0=M.evaluate(model,seg.t0,1)[0],v1=M.evaluate(model,seg.t1,-1)[0],sign=Math.sign(v1-v0);if(Math.abs(v1-v0)<1e-8)continue;if(legs.at(-1)?.sign===sign)Object.assign(legs.at(-1),{end_s:seg.t1,end_value:v1});else legs.push({sign,start_s:seg.t0,end_s:seg.t1,end_value:v1});}const closed=legs.filter(l=>l.sign<0&&Math.abs(l.end_value)<1e-7).length,opened=legs.filter(l=>l.sign>0&&Math.abs(l.end_value-1)<1e-7).length;if(closed!==a.cycles||opened!==a.cycles)fail('保存曲线的实际眨眼次数不符',{action:a.id,side,closed,opened,expected:a.cycles});rows.push({action_id:a.id,side,cycles_observed:closed,cycles_expected:a.cycles,method:'Monotone polynomial movement blocks with actual full-close/open endpoints'});}else if(Expression.isExpression(a.kind)){
 const axis=Expression.axis(a.kind);
 const model=models.find(m=>m.id==='logic.'+side+'.'+axis);
 const arrival=window.segments.find(s=>s.kind==='expression_to')?.end_s??window.start_s;
 const holdEnd=window.segments.find(s=>s.kind==='return_default')?.start_s??window.end_s;
 const at=M.evaluate(model,arrival,-1)[0];
 const observed=holdEnd>arrival+1e-10?M.analyzeModel(M.clipModel(model,arrival,holdEnd)):{min:at,max:at};
 if(Math.abs(observed.min-a.level)>1e-7||Math.abs(observed.max-a.level)>1e-7)
  fail('眼睑开度或笑眼的实际曲线未达到目标',{action:a.id,side,axis,expected:a.level,observed});
 rows.push({action_id:a.id,side,axis,level:a.level,arrival_s:arrival,hold_end_s:holdEnd,holding_s:holdEnd-arrival,
  observed:{min:observed.min,max:observed.max}});
 }else{const arrival=window.segments.find(s=>s.kind==='gaze_to')?.end_s??window.start_s,holdEnd=window.segments.find(s=>s.kind==='return_default')?.start_s??window.end_s;for(const axis of['x','y']){const model=models.find(m=>m.id==='logic.'+side+'.'+axis),bound=holdEnd-arrival>1e-10?M.analyzeModel(M.clipModel(model,arrival,holdEnd)):{min:M.evaluate(model,arrival,1)[0],max:M.evaluate(model,arrival,1)[0]};if(Math.abs(bound.min-a.target[axis])>1e-7||Math.abs(bound.max-a.target[axis])>1e-7)fail('保存曲线未满足视线目标/保持',{action:a.id,side,axis});}rows.push({action_id:a.id,side,target:a.target,arrival_s:arrival,hold_end_s:holdEnd,holding_s:holdEnd-arrival,method:'Full polynomial hold interval extrema'});}}}const fixed=[];for(const side of plan.requirements.fixed_sides||[])for(const suffix of['open','x','y']){const model=models.find(m=>m.id==='logic.'+side+'.'+suffix),range=M.analyzeModel(model);if(range.max-range.min>1e-7)fail('用户固定的逻辑眼部发生运动',{side,suffix});fixed.push({side,suffix,pass:true});}return{pass:true,rows,fixed_eye_checks:fixed};}
function inspectSource(motion,c,requested=null){C.validate(c);if(c.kind!=='formal_target')fail('素材提取需要已确认的正式眼部映射，不能把ParamEye猜成逻辑通道');const ids=new Set(),excluded=[],curves=[];for(const x of motion.Curves||[]){if(ids.has(x.Id))fail('混合素材包含重复ID',{id:x.Id});ids.add(x.Id);if(x.Target==='Parameter'&&c.channels[x.Id]&&(!requested||requested.includes(x.Id)))curves.push(structuredClone(x));else excluded.push(x.Id);}if(requested?.some(id=>!c.channels[id]||!curves.some(c=>c.Id===id)))fail('请求了未知或未确认的眼部素材通道',{requested});if(!curves.length)fail('没有经确认的眼部通道');const filtered={...structuredClone(motion),Meta:{...motion.Meta,Loop:false},Curves:curves};return{motion:filtered,excluded,check:check(filtered,c,{continuity:'C0'}),source_kind:'confirmed_source_filter_not_generated'};}
const compileLegacy=compile;
function checkForbidden(plan,built){
 const models=M.prepareMotion(built.motion,config,{mode:'raw'}).models,rows=[];
 for(const f of plan.requirements.forbidden||[]){let lo=0,hi=plan.body.duration_s;if(f.stage_ordinal){const w=plan.stage_windows?.find(w=>w.ordinal===f.stage_ordinal);if(!w)fail('禁止要求无法绑定实际动作段',{forbidden:f});lo=w.start;hi=w.end;}for(const side of f.eyes==='both'?['left','right']:[f.eyes]){
  if(f.kind==='blink'){const m=models.find(m=>m.id==='logic.'+side+'.open'),b=M.analyzeModel(M.clipModel(m,lo,hi));if(b.min<1-1e-7)fail('保存曲线违反禁止眨眼要求',{forbidden:f,side,range:[b.min,b.max]});}
  else{const d=require('./eye-plan.cjs').directions[f.direction],x=M.analyzeModel(M.clipModel(models.find(m=>m.id==='logic.'+side+'.x'),lo,hi)),y=M.analyzeModel(M.clipModel(models.find(m=>m.id==='logic.'+side+'.y'),lo,hi)),hit=(d.x>0?x.max>1e-7:d.x<0?x.min< -1e-7:true)&&(d.y>0?y.max>1e-7:d.y<0?y.min< -1e-7:true);if(hit)fail('保存曲线不能证明满足禁止视线方向要求',{forbidden:f,side,x:[x.min,x.max],y:[y.min,y.max],method:'Conservative full polynomial interval bounds'});}
  rows.push({forbidden:f,side,interval_s:[lo,hi],pass:true});
 }}
 return rows;
}
function compileVersioned(plan,c=plan?.schema_version==='eye-plan-3'?C.expression:C.logical){
 if(plan?.schema_version==='eye-plan-1')return compileLegacy(plan,c);
 const expressions=plan?.schema_version==='eye-plan-3';
 if(!expressions&&plan?.schema_version!=='eye-plan-2')fail('未知眼部计划版本');
 if(expressions&&V.hash(c)!==V.hash(C.expression))fail('眼部表现配置与编译器不一致');
 const built=compileLegacy({...plan,schema_version:'eye-plan-1'},c,expressions);
 try{
  const rows=checkForbidden(plan,built);
  built.report={...built.report,compiler:expressions?'eye-compiler-3':'eye-compiler-2',raw_requirement_curve_checks:rows};
 }catch(error){
  Object.defineProperty(error,'previewEye',{value:built});
  throw error;
 }
 return built;
}
module.exports={compile:compileVersioned,check,inspectSource,audit};
