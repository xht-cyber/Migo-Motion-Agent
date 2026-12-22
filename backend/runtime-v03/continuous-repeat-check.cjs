'use strict';
// Guard only newly introduced continuous-repeat seams. Source dynamics remain advisory.
function physical(motion,M,config){return M.prepareMotion(motion,config).models.filter(m=>m.group==='手臂'||m.group==='颈部舵机'||m.id==='ParamAngleX');}
function finitePeaks(model,M){
 let speed=0,acceleration=0,nonfinite=0;
 for(const r of model.kind==='scalar'?model.segs:model.regions){
  const one=model.kind==='scalar'?{...model,start:r.t0,end:r.t1,segs:[r],events:[]}:{...model,start:r.a,end:r.b,regions:[r],events:[]};
  const p=M.analyzeModel(one);
  if(Number.isFinite(p.maxSpeed))speed=Math.max(speed,p.maxSpeed);else nonfinite++;
  if(Number.isFinite(p.maxAcceleration))acceleration=Math.max(acceleration,p.maxAcceleration);else nonfinite++;
 }
 return{speed,acceleration,nonfinite_segments:nonfinite};
}
function check(source,motion,timeline,{M,config,limits}){
 const baseline=new Map(physical(source,M,config).map(m=>[m.id,finitePeaks(m,M)]));
 const joins=timeline.filter(s=>s.kind==='continuous_join'),rows=[];
 for(const m of physical(motion,M,config)){
  const original=baseline.get(m.id),reference=limits.find(x=>x.id===m.id);
  const speedBudget=Math.max(original.speed,reference.speedReference),accelerationBudget=Math.max(original.acceleration,reference.accelerationReference);
  for(const seam of joins){
   const p=M.analyzeModel(M.clipModel(m,seam.start_s,seam.end_s));
   const finite=Number.isFinite(p.maxSpeed)&&Number.isFinite(p.maxAcceleration);
   rows.push({id:m.id,start_s:seam.start_s,end_s:seam.end_s,source_finite_speed:original.speed,source_finite_acceleration:original.acceleration,source_nonfinite_segments:original.nonfinite_segments,speed_reference:reference.speedReference,acceleration_reference:reference.accelerationReference,speed_budget:speedBudget,acceleration_budget:accelerationBudget,max_speed:Number.isFinite(p.maxSpeed)?p.maxSpeed:null,max_acceleration:Number.isFinite(p.maxAcceleration)?p.maxAcceleration:null,position_jumps:p.positionJumps,velocity_jumps:p.velocityJumps,finite,pass:finite&&p.maxSpeed<=speedBudget*1.005+1e-7&&p.maxAcceleration<=accelerationBudget*1.005+1e-6,peak_method:m.kind==='neck'?'分段根搜索估计，非硬件测量':'Bezier导数及根搜索'});
  }
 }
 return{pass:rows.every(x=>x.pass),rows,policy:'新接缝有限峰值不得超过变换后源素材对应有限连续段峰值与软件参考的较大值，允许0.5%数值余量；原接点无界值不能扩大预算；不自动调幅或变速',scope:'仅新增continuous_join，不对原曲线或末尾回位另加动态硬限值',hardware_validated:false};
}
module.exports={check,finitePeaks,physical};
