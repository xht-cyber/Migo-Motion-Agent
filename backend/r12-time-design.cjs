'use strict';
// Finite design search BEFORE the unchanged 0.4 compiler. Probes create no
// curves/artifacts. Only the final strictly checked C.build result can be used.
const X=require('./execution-context.cjs'),P=require('./r12-plan.cjs'),R=require('./r12-requirements.cjs');
const dynamic=new Set(['TRAJECTORY_DESIGN_DYNAMICS','OUTPUT_CHECK_FAILED','MAPPED_CONTINUITY']);
function shortDesign(e,p){if(e.code==='INVALID_SPEC_V04')return Array.isArray(e.details)&&e.details.length>0&&e.details.every(x=>/move_s$/.test(x.path)&&/小于/.test(x.message));if(e.code!=='R12_TIME'||!e.details?.task)return false;const t=p.tasks.find(t=>t.name===e.details.task);return !!t&&t.fields.duration_s?.kind!=='user_explicit'&&!t.hold_window;}
function compile(p,build,{minimumScale=1,tail_s=0}={}){
 const factors=p.tasks.some(t=>R.adjustableTimedTarget(t,p))?[1,.75,.5,.35,.2,.125]:[1],target=p.ledger.total_s;let last;
 for(const designFactor of factors){
  if(target){
   let low,high,initial,probes=0;const measure=scale=>{X.check();probes++;return build(p,{freeScale:scale,tail_s,designFactor,measureOnly:true}).duration_s;};
   for(const scale of [.1,.2,.4,.7,1,1.4,2,3,5,8].map(x=>x*minimumScale)){
    try{const duration=measure(scale);initial??=duration;if(duration<=target+1e-8)low={scale,duration};if(duration>=target-1e-8){high={scale,duration};break;}}catch(e){last=e;if(shortDesign(e,p))continue;if(!['R12_TOOL_CONFLICT','R12_TIME_CONFLICT','DURATION_LIMIT'].includes(e.code))throw e;break;}
   }
   if(!low||!high){last=Object.assign(Error('Unrequested design times have no bounded feasible interval for the requested total'),{code:'DESIGN_TIME_INTERVAL',details:{low,high,target_s:target}});continue;}
   for(let n=0;n<32&&high.duration-low.duration>1e-7;n++){const scale=(low.scale+high.scale)/2,duration=measure(scale);if(duration<target)low={scale,duration};else high={scale,duration};}
   const fit=Math.abs(high.duration-target)<Math.abs(low.duration-target)?high:low;
   try{X.check();const result=build(p,{freeScale:fit.scale,tail_s,designFactor});result.adjustments.push({rule:'locked-total-unlocked-design-fit-1',target_s:target,actual_s:result.built.motion.Meta.Duration,design_time_scale:fit.scale,design_target_factor:designFactor,probes,scope:'Unrequested local target/time designs only; explicit cycles, holds, starts and moving durations remain fixed',strict_final_compile:true});return result;}catch(e){if(!dynamic.has(e.code))throw e;last=e;continue;}
  }
  for(const freeScale of [1,1.3,1.7,2.2,3].map(x=>x*minimumScale))try{X.check();return build(p,{freeScale,tail_s,designFactor});}catch(e){last=e;if(!dynamic.has(e.code)&&!shortDesign(e,p))throw e;}
 }
 if(target)P.fail('TIME_CONFLICT','在现有机械约束及有限设计范围内未找到满足完整时长的方案，旧版本保留',{target_s:target,last_code:last?.code,last_details:last?.details||null,search:{time_scales:[.1,8],target_factors:factors},no_limits_relaxed:true});
 throw last;
}
module.exports={compile};
