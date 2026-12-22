'use strict';
// Thin local tool boundary: MotionSpec -> checked motion + provenance artifacts.
const fs=require('node:fs'),path=require('node:path'),A=require('../motionspec.cjs');
function execute(input){
 if(!input||typeof input.output_dir!=='string'||!input.output_dir.trim()||!input.spec||Object.keys(input).some(k=>!['spec','output_dir'].includes(k)))throw Object.assign(Error('只接受spec对象与output_dir目录'),{code:'INVALID_TOOL_INPUT'});
 const dir=path.resolve(input.output_dir),r=A.writeResult(input.spec,dir),artifacts={};for(const suffix of ['motion3.json','spec.json','plan.json','check.json'])artifacts[suffix]={path:path.join(dir,r.spec.id+'.'+suffix)};
 return{tool:'migo.compose_parts',tool_version:'1.0.0',status:r.report.status,id:r.spec.id,current_run_produced_motion:true,duration_s:r.motion.Meta.Duration,stage_count:r.spec.stages.length,sha256:r.report.output_sha256,warning_count:r.report.warnings.length,hardware_validated:false,artifacts};
}
module.exports={execute};
if(require.main===module){try{const[, ,file,out]=process.argv;if(!file||!out)throw Object.assign(Error('用法：node tools/compose-parts.cjs examples/C02.spec.json results/我的试验'),{code:'USAGE'});const r=execute({spec:JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')),output_dir:out});console.log(JSON.stringify(r,null,2));}catch(e){console.error(JSON.stringify({status:'REJECTED',code:e.code||'ERROR',message:e.message,details:e.details??null,current_run_produced_motion:false},null,2));process.exitCode=1;}}
