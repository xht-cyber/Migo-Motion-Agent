'use strict';
const V=require('./plan-version.cjs'),E=require('./eye-events.cjs'),C=require('./eye-compiler.cjs'),Compare=require('./revision-proof.cjs').compare,P=require('./eye-plan.cjs');
const ids=a=>(a.eyes==='both'?['left','right']:[a.eyes]).flatMap(s=>(a.kind==='blink'?['open']:['x','y']).map(k=>'logic.'+s+'.'+k));
function rebind(previous,body){
 if(!previous)return{plan:null,proof:{pass:true,new_eye_plan:true}};const T=body.motion.Meta.Duration;
 if(previous.requirements.total_s&&Math.abs(previous.requirements.total_s.value-T)>.001)P.fail('身体变化与原眼部锁定完整时长冲突',{locked:previous.requirements.total_s.value,actual:T});
 const p=structuredClone(previous),events=E.events(body),changes=[];p.body=E.bodyIdentity(body);p.stage_windows=events;
 for(const a of p.actions){const old=structuredClone(a),event=events.find(e=>e.stage_id===a.binding.stage_id);if(!event)P.fail('身体变化后不能唯一定位原眼部语义事件，未沿用旧绝对秒数',{action:a.id,stage:a.binding.stage_id});a.stage_ordinal=event.ordinal;a.binding=E.binding(body,event.ordinal,a.binding.event);if(a.kind!=='blink'&&!a.locks.includes('hold_s'))a.hold_s=Math.max(0,a.binding.stage_end_s-a.binding.time_s-a.offset_s-a.move_s-(a.end.mode==='return_default'?a.end.transition_s:0));changes.push({action_id:a.id,old_binding:old.binding,new_binding:a.binding,shift_s:a.binding.time_s-old.binding.time_s,hold_before_s:old.hold_s??null,hold_after_s:a.hold_s??null,reason:'Stable semantic stage/event rebound to the new checked body; only unlocked design hold covers new window'});}
 for(const lock of previous.requirements.body_conditions||[]){const w=lock.stage_ordinal?events.find(e=>e.ordinal===lock.stage_ordinal):{start:0,end:T};if(!w)P.fail('原身体固定要求的动作段不存在');const M=require('./runtime-v03/engine/math'),models=M.prepareMotion(body.motion,require('./runtime-v03/check-spec.cjs').config,{mode:'raw'}).models;for(const id of lock.channels){const m=models.find(m=>m.id===id);if(!m)P.fail('缺少原锁定身体通道',{id});const r=M.analyzeModel(M.clipModel(m,w.start,w.end));if(r.max-r.min>1e-7)P.fail('身体修改违反原眼部请求中保留的身体固定要求',{lock,id});}}
 const before=C.compile(previous),after=C.compile(p),rows=[];
 for(const a of previous.actions){const b=p.actions.find(b=>b.id===a.id),x=before.schedule.find(w=>w.action_id===a.id),y=after.schedule.find(w=>w.action_id===a.id);if(a.kind==='blink')rows.push({action_id:a.id,scope:'complete blink shape and cycles',...Compare(before.motion,after.motion,[x.start_s,x.end_s],[y.start_s,y.end_s],ids(a))});else{
  for(const k of ['gaze_to','return_default']){const u=x.segments.find(s=>s.kind===k),v=y.segments.find(s=>s.kind===k);if(u||v){if(!u||!v)P.fail('重绑定丢失眼部移动或回默认');rows.push({action_id:a.id,scope:k,...Compare(before.motion,after.motion,[u.start_s,u.end_s],[v.start_s,v.end_s],ids(a))});}}
  if(a.direction!==b.direction||a.eyes!==b.eyes||V.hash(a.target)!==V.hash(b.target)||a.locks.includes('hold_s')&&a.hold_s!==b.hold_s)P.fail('重绑定改变了受保护的眼部语义');
 }}
 if(rows.some(r=>!r.pass))P.fail('眼部事件重绑定改变了受保护曲线形状',rows);
 return{plan:p,proof:{schema:'eye-event-rebind-1',pass:true,previous_plan_sha256:V.hash(previous),effective_plan_sha256:V.hash(p),changes,rows,explicit_locks_preserved:true}};
}
module.exports={rebind};
