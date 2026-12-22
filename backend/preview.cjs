'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8')),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function load(root,id){
 const accepted=require('./artifact-store.cjs').inspect(root,id);if(accepted.record.r12)return{run_id:id,name:accepted.manifest.name,motion:accepted.r12Plan.hardware_profile?JSON.parse(accepted.motionBytes):accepted.motion,...(accepted.r12Plan.hardware_profile?{hardware_profile:accepted.r12Plan.hardware_profile,display_motion:accepted.motion}:{}),config:require('./runtime-v04/core.cjs').config,output_sha256:accepted.record.output_sha256,duration_s:accepted.motion.Meta.Duration,preview_mode:'curve',semantic_stages:accepted.r12Body.tasks.map(t=>({id:t.id,name:t.name,kind:'action',start_s:t.start_s,end_s:t.hold_end_s})),eye_overlay:{configuration:require('./eye-config.cjs').logical,motion:accepted.eyeMotion,plan:accepted.eyePlan,manifest:accepted.manifest,manifest_sha256:require('./plan-version.cjs').hash(accepted.manifest),eye_sha256:accepted.manifest.eye.output_sha256},logical_eye_demo:true,hardware_validated:false};if(accepted.record.artifact_kind==='eye-composition-1'){const body=load(accepted.unified?path.dirname(accepted.bodyItem.dir):root,accepted.manifest.body.run_id);return{...body,run_id:id,name:accepted.manifest.name,eye_overlay:{configuration:require('./eye-config.cjs').logical,motion:accepted.eyeMotion,plan:accepted.eyePlan,manifest:accepted.manifest,manifest_sha256:require('./plan-version.cjs').hash(accepted.manifest),eye_sha256:accepted.manifest.eye.output_sha256},logical_eye_demo:true};}const record=accepted.record,motion=accepted.motion,digest=record.output_sha256,version=record.spec?.schema_version;
 if(!['0.1.0','0.2.0','0.3.0','0.4.0'].includes(version))throw Error('当前动作的配方版本暂不支持预览。');
 const config=['0.3.0','0.4.0'].includes(version)?require('./runtime-v03/check-spec.cjs').config:require('./runtime-v02/motionspec.cjs').config;
 return{...(record.body_group?{semantic_stages:record.body_group.stage_maps.map(s=>({id:s.semantic_id,name:s.name,kind:s.kind,start_s:s.start_s,end_s:s.end_s,ordinal:s.ordinal||null}))}:{}),...(record.body_group?{body_debug:{design:{identity:record.body_group.identity,high_plan:{tasks:record.body_group.high_plan.stages.flatMap(s=>s.tasks||[]).filter((t,i,a)=>a.findIndex(x=>x.hand===t.hand)===i)}},check:JSON.parse(accepted.read('body-group-check.json')),definition:require('./body-solver.cjs').definition()}}:{}),...(record.body_design?{body_debug:{design:record.body_design,check:JSON.parse(accepted.read('body-check.json')),definition:require('./body-solver.cjs').definition()}}:{}),run_id:id,name:record.spec?.name||record.input||id,motion,config,output_sha256:digest,duration_s:motion.Meta.Duration,sequence:record.sequence||null,schedule:record.schedule||null,preview_mode:'curve',hardware_validated:false};
}
function draft(jobId,body,eye){
 const b=body?.built;
 if(b?.report?.checks?.pass!==true||typeof b.json!=='string'||sha(b.json)!==b.report.output_sha256)return null;
 const motion=JSON.parse(b.json);
 const e=eye?.built;
 const eyeMotion=e?.report?.pass===true&&typeof e.json==='string'&&sha(e.json)===e.report.output_sha256?JSON.parse(e.json):null;
 const validEye=eyeMotion?.Meta.Duration===motion.Meta.Duration;
 const display=motion.Meta.MigoHardwareProfile?{display_motion:b.motion,hardware_profile:motion.Meta.MigoHardwareProfile}:{};
 return {run_id:'draft-'+jobId,name:'未通过的动作草稿',draft:true,
  motion,...display,config:require('./runtime-v04/core.cjs').config,output_sha256:b.report.output_sha256,
  duration_s:motion.Meta.Duration,preview_mode:'curve',
  semantic_stages:body.tasks.map(t=>({id:t.id,name:t.name,kind:'action',start_s:t.start_s,end_s:t.hold_end_s})),
  ...(validEye?{eye_overlay:{motion:eyeMotion,eye_sha256:e.report.output_sha256}}:{})};
}
module.exports={load,draft};
