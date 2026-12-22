'use strict';
const Core=require('./runtime-v04/core.cjs');
const Interface=require('./r15-draft-interface.cjs');
const Expr=require('./eye-expression.cjs');
const EPS=1e-7;
// A modest excess remains advisory. A large excess triggers local time dilation
// back to the reference, not merely to the trigger boundary.
const TRIGGER=1.5;
const enabled=p=>Interface.usesMotionPacing(p.draft_interface_policy);
const rule='measured-motion-pacing-1';
function factor(v,a,refV,refA){
 if(v<=refV*TRIGGER+EPS&&a<=refA*TRIGGER+EPS)return 1;
 return Math.max(v/refV,Math.sqrt(a/refA))*(1+1e-8);
}
function locked(p,t){
 if(p.ledger.total_s!=null||p.parent_playback_window||p.semantic_contract.edit_scope.preserve_duration)return true;
 if(t&&((t.fields?.duration_s&&t.fields.duration_s.kind!=='system_design')||t.retiming||t.source?.kind==='inherited'||
  t.hold_window||p.preserved_tasks?.some(x=>x.id===t.id)))return true;
 const names=t?[t.name,t.id,t.group_name].filter(Boolean):[];
 const parts=t?.part?[t.part,...(t.part.endsWith('_arm')?['arms']:[])]:t?.side?['eyes',...(t.side==='both'?['left_eye','right_eye']:[t.side+'_eye'])]:[];
 return p.semantic_contract.requirements.some(r=>{
  if(r.origin==='system_design')return false;
  if(['total_duration','preserve_duration','preserve_tempo'].includes(r.predicate))return true;
  if(!['moving_duration','ends_at','tempo_slower','tempo_faster','duration','cycle_period'].includes(r.predicate))return false;
  return !t||(r.tasks?.length?r.tasks.some(n=>names.includes(n)):!r.parts?.length||r.parts.some(n=>parts.includes(n)));
 });
}
// A blink with a sub-minimum model-designed transition is rejected by the eye
// compiler before measurements exist. Use its own normal blink profile there;
// rerun the normal eye compiler and audit afterwards, preserving explicit locks.
function prepareEyes(p,profile){
 let plan=p;const changes=[];
 for(const [i,e] of p.eyes.entries()){
  if(e.kind!=='blink'||!e.timing||locked(p,e))continue;
  for(const [key,min] of Object.entries(profile.minimum)){
   const value=e.timing[key];
   if(!Number.isFinite(value)||value<0||value>=min)continue;
   requireBoundSeconds(p);
   if(plan===p)plan=structuredClone(p);
   plan.eyes[i].timing[key]=profile.default[key];
   changes.push({event:e.id,field:key,before_s:value,after_s:profile.default[key]});
  }
 }
 return {plan,changes};
}
function sameDesign(before,after){
 const points=r=>r.body.tasks.map(t=>[t.id,t.part,t.cycles,t.points.map(p=>p.target)]).sort((a,b)=>a[0].localeCompare(b[0]));
 const eyes=r=>r.eye.plan.actions.map(e=>[e.id,e.kind,e.eyes,e.direction??null,e.level??null,e.cycles??null]);
 if(!require('node:util').isDeepStrictEqual(points(before),points(after))||
    !require('node:util').isDeepStrictEqual(eyes(before),eyes(after)))
  require('./r15-contract.cjs').fail('TIME_CONFLICT','放慢节奏会改变既定轨迹目标、次数或眼部设计，需要重新安排时间',{rule});
}
// If a candidate lost an explicit numeric clock, its duration cannot be treated
// as a free design choice. Request binding, without guessing a part or event.
function requireBoundSeconds(p){
 const values=require('./r12-plan.cjs').literals(p.original_input).filter(q=>q.unit==='seconds');
 if(!values.length)return;
 const reqs=p.semantic_contract.requirements.filter(r=>r.origin!=='system_design');
 const missing=values.filter(q=>!reqs.some(r=>r.unit==='seconds'&&Math.abs(r.value-q.value)<EPS||
  [r.scope?.from,r.scope?.to].some(ref=>ref&&[ref.at_s,ref.offset_s].some(v=>Math.abs(v-q.value)<EPS))));
 if(missing.length)require('./r15-contract.cjs').fail('TIME_CONFLICT','在调整节奏前，需要先绑定原话中的明确时间',{
  clock:missing.map(q=>q.quote),allowed_fix:'Bind the specified time to its actual task or event; keep its value. Only other unlocked movement times may be extended.'});
}
function collect(p,result){
 const scale=new Map(),lockedRows=[];
 function note(key,multiple,t){
  if(multiple<=1)return;
  if(locked(p,t)){if(!lockedRows.includes(key))lockedRows.push(key);return;}
  scale.set(key,Math.max(scale.get(key)||1,multiple));
 }
 const b=result.body,k=b.built.report.checks.new_content_dynamics;
 if(!p.eye_only)for(const row of k.rows){
  const f=factor(row.speed_upper_bound,row.acceleration_upper_bound,k.policy.speed_deg_s,k.policy.acceleration_deg_s2);
  if(f===1)continue;
  if(row.kind==='final_return'){
   if(['user_explicit','transaction_seconds'].includes(p.final_return_design?.duration_kind)||p.operation==='modify'){lockedRows.push('return');continue;}
   note('return',f);continue;
  }
  const t=b.tasks.find(t=>Core.parts[t.part]?.includes(row.id)&&row.start_s>=t.start_s-EPS&&row.end_s<=t.hold_end_s+EPS);
  const src=t&&p.tasks.find(x=>x.id===t.id);
  if(!src)continue;
  if(t.cycle_pattern==='dasheng_nod'&&!src.duration_s&&!src.tempo&&p.tempo===1)continue;
  if(t.near_head?.window_end_s!=null||Object.values(b.events).some(e=>e.continuation&&e.alias_of===t.id)){lockedRows.push(t.id);continue;}
  note(t.id,f,src);
 }
 // Usually every eye channel is already within its gentlest reference. Avoid
 // constructing a second set of polynomials on the common one-pass path.
 if(!result.eye.built.report.rows.some(r=>factor(r.max_speed,r.max_acceleration,9,144)>1))
  return {scale,lockedRows:[...new Set(lockedRows)]};
 const models=Core.M.prepareMotion(result.eye.built.motion,Core.config,{mode:'raw'}).models;
 for(const action of result.eye.plan.actions){
  const e=p.eyes.find(x=>x.id===action.id);
  if(!e)continue;
  const window=result.eye.built.schedule.find(s=>s.action_id===action.id);
  const axis=Expr.isExpression(e.kind)?[Expr.axis(e.kind)]:e.kind==='blink'?['open']:['x','y'];
  const sides=e.side==='both'?['left','right']:[e.side];
  for(const seg of window.segments){
   if(seg.end_s-seg.start_s<EPS)continue;
   // Reference normalized screen displacement per full transition. A blink is
   // naturally much quicker than a gaze/smile. These are display design values.
   const reference=e.kind==='blink'?.1:.25;
   for(const m of models.filter(m=>sides.some(s=>axis.some(a=>m.id==='logic.'+s+'.'+a)))){
    const a=Core.M.analyzeModel(Core.M.clipModel(m,seg.start_s,seg.end_s));
    note(e.id,factor(a.maxSpeed,a.maxAcceleration,2.25/reference,9/reference**2),e);
   }
  }
 }
 return {scale,lockedRows:[...new Set(lockedRows)]};
}
// Change only move intervals; map every internal event with the same piecewise
// clock, including the first arrival and the start/end of an oscillation.
function stretch(points,start,markers,ratio){
 const spans=[];let old=start,next=start;
 for(const pt of points){
  const move=pt.move_s,hold=pt.hold_s||0;
  spans.push({at:old,next,move,hold});
  pt.move_s*=ratio;old+=move+hold;next+=pt.move_s+hold;
 }
 function map(t){
  if(t==null||t<=start)return t;
  for(const s of spans){
   const elapsed=t-s.at;
   if(elapsed<=s.move+s.hold+EPS)return s.next+Math.min(s.move,elapsed)*ratio+Math.max(0,elapsed-s.move);
  }
  return next+(t-old);
 }
 return Object.fromEntries(Object.entries(markers).map(([k,v])=>[k,map(v)]));
}
function fit(p,parent,source,first,build,changes=[]){
 let result=first,plan=p;
 for(let pass=0;pass<4;pass++){
  const {scale,lockedRows}=collect(plan,result);
  if(!scale.size){
   if(changes.length||lockedRows.length)result.body.adjustments.push({rule,changes,retained_time_locks:lockedRows,trigger_multiple:TRIGGER});
   return result;
  }
  if(pass===3)break;
  requireBoundSeconds(plan);
  if(plan===p)plan=structuredClone(p);
  const factors=plan.execution_move_scales??={};
  for(const [key,amount] of scale){
   const eye=plan.eyes.find(e=>e.id===key);
   if(eye){
    const a=result.eye.plan.actions.find(a=>a.id===key);
    if(eye.kind==='blink')eye.timing={close_s:a.close_s*amount,open_s:a.open_s*amount,closed_s:a.closed_s,gap_s:a.gap_s};
    else eye.move_s=a.move_s*amount;
   }else if(key==='return'){
    const before=result.body.built.plan.final_return.actual_duration_s;
    if(before*amount>3+EPS)require('./r15-contract.cjs').fail('TIME_CONFLICT','按软件动态参考放慢回位后超出当前回位工具范围',{before_s:before,required_s:before*amount,allowed_s:3});
    plan.final_return_design={...plan.final_return_design,requested_duration_s:before*amount};
   }else factors[key]=(factors[key]||1)*amount;
   changes.push({event:key,time_factor:amount});
  }
  require('./execution-context.cjs').check();
  result=build(plan,parent,source);
  sameDesign(first,result);
 }
 require('./r15-contract.cjs').fail('TIME_CONFLICT','在保持幅度与次数的条件下仍需调整运动时间',{changes,rule});
}
module.exports={enabled,prepareEyes,fit,stretch,factor,locked,rule};
