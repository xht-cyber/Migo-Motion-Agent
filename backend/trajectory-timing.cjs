'use strict';
// One bounded allocation: use an existing, unlocked return to satisfy a user total.
// Strict duration does not pad the curve; the unchanged compiler remains the judge.
const C=require('./runtime-v04/compiler.cjs');
const VERSION='remaining-return-allocation-1';
function derived(spec){return{...spec,duration:{mode:'derived',target_s:null,tolerance_s:.001}};}
function diagnostic(spec,contract){const locks=contract.constraints.filter(c=>['total_duration','end_transition','timing','trajectory_waypoint','motion_event'].includes(c.kind));let plan;try{plan=C.check(derived(spec));}catch(e){return{version:VERSION,locks,executable:false,error:{code:e.code,message:e.message,details:e.details},rule:'Invalid structure is not an executable timing candidate; strict never pads movement.'};}
 const total=locks.find(c=>c.kind==='total_duration');return{version:VERSION,locks,executable:true,stage_work_end_s:plan.stage_work_end_s,return_s:plan.final_return.actual_duration_s,actual_total_s:plan.expected_duration_s,locked_total_s:total?.seconds??null,difference_s:total?total.seconds-plan.expected_duration_s:null,adjustable_fields:locks.some(c=>c.kind==='end_transition'||c.kind==='timing')?[]:plan.final_return.actual_duration_s>0?['end_pose.transition_s']:[],rule:'strict is a constraint, not padding. Only proven, unlocked existing return time may be allocated; preserve exact arrival dwell and all targets.'};
}
function allocate(input,contract,request){const spec=structuredClone(input),total=contract?.constraints.find(c=>c.kind==='total_duration'),changes=[];
 if(!total||contract.constraints.some(c=>['end_transition','timing','trajectory_waypoint'].includes(c.kind))||/move_s|hold_s|transition_s|duration_s|end_pose|入口|回位用时|回待机用时/.test(request))return{spec,changes,diagnostic:contract?diagnostic(spec,contract):null};
 let plan;try{plan=C.check(derived(spec));}catch{return{spec,changes,diagnostic:diagnostic(spec,contract)};}
 if(Math.abs(plan.expected_duration_s-total.seconds)<=total.tolerance_s)return{spec,changes,diagnostic:diagnostic(spec,contract)};
 let fields=[],remaining,prefixEnd;
 if(plan.final_return.actual_duration_s>0){if(!spec.end_pose){spec.end_pose=structuredClone(plan.normalized_spec.end_pose);changes.push({path:'end_pose',before:null,after:structuredClone(spec.end_pose),source:'compiler_default',reason:'Materialize the existing normalized default return before allocating its unlocked time; not a user-explicit return object.'});}prefixEnd=plan.stage_work_end_s;remaining=total.seconds-prefixEnd;fields=[{object:spec.end_pose,key:'transition_s',path:'end_pose.transition_s'}];}
 else{const last=plan.stages.at(-1),raw=spec.stages.at(-1);const ok=last&&raw.duration_s===undefined&&!(raw.tail_hold_s>0)&&last.tracks.some(t=>t.action.kind==='pose')&&last.tracks.every(t=>['pose','hold_current'].includes(t.action.kind)&&(!t.action.pose_id||t.action.pose_id==='P_STANDBY')&&t.local_entry_interval_s[0]===0&&t.minimum_hold_s===0)&&C.IDS.every(id=>Math.abs(last.outgoing[id][0]-C.standby[id])<1e-8);
  if(ok){prefixEnd=last.start_s;remaining=total.seconds-prefixEnd;fields=raw.tracks.flatMap((t,i)=>t.action.kind==='pose'?[{object:t.entry||(t.entry={}),key:'duration_s',path:'stages.'+(spec.stages.length-1)+'.tracks.'+i+'.entry.duration_s'}]:[]);}
 }
 if(!fields.length||!Number.isFinite(remaining)||remaining<.1||remaining>30)return{spec:input,changes,diagnostic:diagnostic(input,contract)};
 for(const f of fields){changes.push({path:f.path,before:f.object[f.key],after:remaining,source:'system_design_tool_repair',repair_kind:'remaining_return_allocation',constraint:{id:total.id,quote:total.source.quote,total_s:total.seconds},actual_prefix_end_s:prefixEnd,reason:'Allocate existing unlocked return = user complete duration minus executable prefix; no static padding or user lock change.'});f.object[f.key]=remaining;}
 // Rebuild and audit every requirement before adopting any adjustment.
 try{const r=C.build(spec);require('./requirement-contract.cjs').audit(contract,r.spec,{phase:'return_time_allocation_full_recheck',plan:r.plan,motion:r.motion});for(const c of changes)c.validation={pass:true,actual_total_s:r.motion.Meta.Duration,curve_sha256:r.report.curve_content_sha256,check_status:r.report.status};return{spec,changes,diagnostic:diagnostic(spec,contract)};}
 catch(e){return{spec:input,changes:[],diagnostic:{...diagnostic(input,contract),allocation_rejected:{code:e.code,message:e.message,details:e.details},proposed_changes:changes}};}
}
module.exports={VERSION,allocate,diagnostic};
