'use strict';
const TIME=1e-5;
const G=require('./runtime-v04/generated.cjs');
const {M}=require('./runtime-v04/core.cjs');
const F=require('./r15-facts.cjs'),O=require('./r15-observation.cjs');
const at=(model,t)=>M.evaluate(model,t,-1)[0];
const nearly=(a,b)=>Math.abs(a-b)<=TIME;

function finalReturn(parent){
 const scoped=parent.r12Body.adjustments?.find(row=>row.rule==='scoped-final-return-4');
 if(scoped)return {start_s:scoped.start_s,seconds:scoped.duration_s};
 const travel=parent.bodyPlan.final_return;
 if(travel?.actual_duration_s>TIME)return {start_s:travel.start_s,seconds:travel.actual_duration_s};
 const after=parent.r12Body.adjustments?.find(row=>row.rule==='complete-body-eye-final-state-tail-1');
 if(after&&parent.r12Plan.end==='standby'){
  const start=Math.max(0,...parent.r12Body.tasks.map(t=>t.hold_end_s));
  if(after.body_completed_s>start+TIME)return {start_s:start,seconds:after.body_completed_s-start};
 }
 return null;
}

function lastMovement(curves,end,lo=0){
 return Math.max(lo,...curves.flatMap(model=>F.runs(model,lo,end).filter(leg=>leg.sign).map(leg=>leg.end)));
}

function bind(plan,parent,edit,source,fail){
 if(edit.end!=='standby'||edit.return_s!==undefined||edit.end_scope!==undefined)
  fail('TIME','缩短收尾请单独使用，回位秒数和回位部位需用各自的编辑。',{field:'edits.set_end.trim_tail'});
 if(plan.semantic_contract.edit_scope.preserve_duration||
    plan.semantic_contract.requirements.some(r=>r.origin!=='system_design'&&
     (r.predicate==='total_duration'||r.predicate==='preserve_duration')))
  fail('TIME','缩短收尾与保留原总时长冲突。',{field:'edits.set_end.trim_tail',parent_duration_s:parent.motion.Meta.Duration});

 const end=parent.motion.Meta.Duration,body=F.models(parent.motion),eyes=F.models(parent.eyeMotion);
 if(!body.every(model=>Number.isFinite(G.standby[model.id])&&nearly(at(model,end),G.standby[model.id])))
  fail('TIME','选中版本末尾没有回到待机。需先明确回位动作。',{field:'edits.set_end.trim_tail'});
 const travel=finalReturn(parent);
 const preserveBodyUntil=Math.max(0,...parent.r12Body.tasks.map(t=>t.hold_end_s));
 const eyeEnd=Math.max(0,...parent.eyePlan.actions.filter(a=>a.id!=='neutral_eyes').map(a=>
  a.binding.time_s+a.offset_s+(a.kind==='blink'?require('./r15-blink-cadence.cjs').length(a):
   a.move_s+a.hold_s+(a.end.mode==='return_default'?a.end.transition_s:0))));
 const preservedEnd=Math.max(preserveBodyUntil,eyeEnd,lastMovement([...body,...eyes],end));
 let expected=preservedEnd,protect=preservedEnd,mode='static_suffix',seconds=travel?.seconds;
 if(end-preservedEnd<=TIME){
  if(!travel||travel.seconds<=.1+TIME)
   fail('NO_EFFECT','选中版本已经在回到待机时结束，结尾没有可缩短的停顿或独立回位。',{parent_duration_s:end});
  mode='moving_return';
  protect=travel.start_s;
  seconds=Math.max(.1,Math.min(.45,travel.seconds/2),eyeEnd-protect);
  expected=protect+seconds;
  if(expected>=end-TIME)
   fail('TIME','原眼部事件占用了末尾播放时间，无法在保留它的同时缩短收尾。',{
    parent_duration_s:end,protected_eye_end_s:eyeEnd,requested_end_s:expected});
 }
 if(seconds!==undefined)plan.final_return_design={requested_duration_s:Number(seconds.toFixed(10)),
  duration_kind:'transaction_seconds',source};
 plan.tail_edit={mode,prior_duration_s:end,expected_duration_s:expected,protected_body_until_s:protect};
}

function verify(plan,result,parent,fail){
 const edit=plan.tail_edit;
 const duration=result.body.built.motion.Meta.Duration;
 const keepBody=require('./r15-edit-evidence.cjs').scopedBody(parent,result,Object.keys(G.parts),0,
  edit.protected_body_until_s,{allowEquivalentStaticSegments:true});
 const prior=F.models(parent.eyeMotion),after=F.models(result.eye.built.motion);
 const eyes=prior.map(model=>{
  const next=after.find(c=>c.id===model.id);
  if(!next)return false;
  if(O.shape(model,0,duration,next,0,duration))return true;
  const value=at(model,0);
  return [model,next].every(c=>{
   const bounds=M.analyzeModel(M.clipModel(c,0,duration));
   return nearly(bounds.min,value)&&nearly(bounds.max,value);
  });
 });
 const body=F.models(result.body.built.motion);
 const actual={...edit,actual_duration_s:duration,before_tail_preserved:keepBody.pass,
  eye_curves_preserved:eyes.length>0&&eyes.every(Boolean),
  standby_at_end:body.every(c=>nearly(at(c,duration),G.standby[c.id])),
  last_body_motion_end_s:lastMovement(body,duration)};
 if(!nearly(duration,edit.expected_duration_s)||!keepBody.pass||!actual.eye_curves_preserved||!actual.standby_at_end)
  fail('EVIDENCE','收尾实测不符或影响了受保护的曲线。',{field:'edits.set_end.trim_tail',...actual});
 return {requirement_id:'execution.set_end.trim_tail',predicate:'trimmed_standby_tail',status:'satisfied',actual};
}

module.exports={bind,verify};
