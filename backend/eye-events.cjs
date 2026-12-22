'use strict';
const V=require('./plan-version.cjs');
function fail(message,details){throw Object.assign(Error(message),{code:'EYE_EVENT_BINDING',details});}
function events(body){const d=body.record.body_group||(body.record.orchestrated_body?{stage_maps:body.record.orchestrated_body.maps,final_return:body.record.orchestrated_body.final_return}:null);let rows;
 if(d)rows=d.stage_maps.filter(m=>m.kind==='action').map((m,i)=>({ordinal:i+1,stage_id:m.semantic_id,name:m.name,start:m.start_s,body_start:m.body_start_s,arrival:m.arrival_s,end:m.end_s,task_ids:m.task_ids||[]}));
 else{const stages=body.plan.stages||body.plan.timeline?.filter(m=>m.kind==='stage')||[];rows=stages.map((m,i)=>({ordinal:i+1,stage_id:m.id||m.stage_id||'stage_'+(i+1),name:m.name||'动作段'+(i+1),start:m.start_s,body_start:m.start_s,arrival:m.start_s,end:m.end_s,task_ids:(m.tracks||[]).map(t=>t.id)}));}
 const T=body.motion.Meta.Duration;return rows.filter(r=>[r.start,r.body_start,r.arrival,r.end].every(Number.isFinite)).map(r=>({...r,final_return_start:d?.final_return?.start_s??body.plan.final_return?.start_s??T}));
}
function binding(body,ordinal,event){const e=events(body).find(e=>e.ordinal===ordinal);if(!e||!Number.isFinite(e[event]))fail('找不到所指动作段的实际事件',{ordinal,event,available:events(body)});return{stage_id:e.stage_id,event,time_s:e[event],stage_end_s:['end','final_return_start'].includes(event)?body.motion.Meta.Duration:e.end,task_ids:e.task_ids};}
function bodyIdentity(item){return{run_id:item.record.run_id,plan_version_id:item.record.plan_version?.version_id||null,output_sha256:item.record.output_sha256,duration_s:item.motion.Meta.Duration,mechanical_sha256:V.hash(item.motion.Curves.filter(c=>require('./runtime-v04/compiler.cjs').IDS.includes(c.Id)))};}
module.exports={events,binding,bodyIdentity,fail};
