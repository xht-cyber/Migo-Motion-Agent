'use strict';
// Agent-facing deterministic sequence tool. The output root is a host option,
// never a model-provided field. Each call receives a separate run directory.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const A=require('../motionspec.cjs');
const TOOL_VERSION='1.0.0',NAME='compose_sequence',ROOT=path.resolve(__dirname,'..');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const encode=x=>JSON.stringify(x,null,2)+'\n';
const parameters=structuredClone(A.schema);
parameters.title='按顺序拼接 MotionSpec 0.2 阶段，最终统一回待机';
parameters.properties.end_pose.properties.mode={const:'configured_standby'};
const definition={name:NAME,description:'按MotionSpec 0.2顺序执行1～8个阶段；逐段独立调幅、变速、重复，连接前段末态与后段首态，最终回统一待机。仅调用本地生成与检查；不播放机器人。',parameters};
function fail(code,message,details=null){throw Object.assign(Error(message),{code,details});}
function validate(input){
 if(input?.end_pose?.mode==='last_stage_end')fail('FINAL_STANDBY_REQUIRED','顺序拼接工具要求最后统一回待机，请使用 configured_standby 或省略 end_pose。');
 const errors=A.L.schemaErrors(input,parameters);
 if(errors.length)fail('INVALID_SPEC','顺序拼接输入不符合 MotionSpec 0.2',errors);
 if(/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(input.id))fail('INVALID_OUTPUT_ID','id不能使用Windows保留文件名：'+input.id);
 A.normalize(input); // Additional semantic checks, including nonempty stages.
}
const near=(a,b)=>a.every((x,i)=>Number.isFinite(x)&&Number.isFinite(b[i])&&Math.abs(x-b[i])<=[1e-7,1e-5,1e-3][i]);
function inspectConnections(result){
 const {motion,plan,report}=result,T=motion.Meta.Duration;
 const at=(id,t,side)=>A.L.state(motion.Curves.find(c=>c.Id===id),T,t,side);
 const connections=plan.connections.map(c=>{
  const endpoints=A.G.IDS.map(id=>{
   const from=at(id,c.start_s,-1),into=at(id,c.start_s,1),out=at(id,c.end_s,-1),to=at(id,c.end_s,1);
   const target=c.kind==='return_standby'?[A.standby.values[id],0,0]:to;
   return{id,previous_end:from,next_start_or_standby:target,connection_start:into,connection_end:out,
    start_C2:near(from,into),end_C2:near(out,target),direct_C2:c.direct?near(from,target):null};
  });
  const raw=report.checks.newJoins.filter(j=>j.time>=c.start_s-1e-9&&j.time<=c.end_s+1e-9);
  const physical=report.checks.physicalJoins.filter(j=>j.time>=c.start_s-1e-9&&j.time<=c.end_s+1e-9);
  const dynamics=report.checks.stage_seams.rows.filter(j=>j.kind===c.kind&&j.from===c.from&&j.to===c.to&&Math.abs(j.start_s-c.start_s)<1e-8);
  return{...c,endpoints,pass:endpoints.every(e=>e.start_C2&&e.end_C2&&e.direct_C2!==false)&&raw.every(j=>j.pass)&&physical.every(j=>j.pass)&&dynamics.every(j=>j.pass),raw_join_checks:raw.length,physical_join_checks:physical.length,dynamics};
 });
 const end=A.G.IDS.map(id=>{const actual=at(id,T,-1),target=[A.standby.values[id],0,0];return{id,actual,target,pass:near(actual,target)};});
 if(!connections.every(c=>c.pass)||!end.every(x=>x.pass))fail('CONNECTION_REPORT_FAILED','连接端点或最终待机复核未通过。',{connections,end});
 const finalReturns=connections.filter(c=>c.kind==='return_standby');
 if(finalReturns.length>1||finalReturns.some(c=>Math.abs(c.end_s-T)>1e-8))fail('INTERNAL_RETURN','统一待机连接只能出现在整条动作末尾。');
 return{schema_version:'sequence-connections-1.0',pass:true,endpoint_tuple:['position','velocity','acceleration'],endpoint_units:'各输入通道原始单位、原始单位/秒、原始单位/秒²；舵机动态在dynamics中以度/秒及度/秒²记录',connections,final_standby:end,return_added_s:plan.return_actual_s,no_added_intermediate_standby:true,source_exit_policy:'保留所选素材自身的收势；需要省去时明确填写source_range，不自动删去。',new_mechanical_connections_C2:true,expression_continuity:'原表达通道只按数值C0连接；不推断眼睛或声音含义',hardware_validated:false};
}
function buildSequence(input){validate(input);const result=A.build(input);const connections=inspectConnections(result);return{...result,connections};}
function errorResult(e){return{status:'REJECTED',code:e.code||'ENGINE_ERROR',message:e.message,details:e.details??null,current_run_produced_motion:false,artifacts:null};}
function composeSequence(input,options={}){
 const runId='sequence-'+new Date().toISOString().replace(/[-:.]/g,'')+'-'+crypto.randomUUID().slice(0,8);
 let runDir;
 try{
  if(options.outputRoot!==undefined&&(typeof options.outputRoot!=='string'||!options.outputRoot))fail('INVALID_HOST_OPTION','outputRoot须由调用程序传入有效目录字符串。');
  runDir=path.resolve(options.outputRoot||path.join(ROOT,'sequence-runs'),runId);
  const r=buildSequence(input),id=r.spec.id;
  const contents={motion:[id+'.motion3.json',r.json],spec:[id+'.spec.json',encode(r.spec)],plan:[id+'.plan.json',encode(r.plan)],check:[id+'.check.json',encode(r.report)],connections:[id+'.connections.json',encode(r.connections)]};
  const artifacts=Object.fromEntries(Object.entries(contents).map(([key,[file,content]])=>[key,{path:path.join(runDir,file),sha256:hash(content),bytes:Buffer.byteLength(content)}]));
  const warningCounts={};for(const w of r.report.warnings)warningCounts[w.kind||'unspecified']=(warningCounts[w.kind||'unspecified']||0)+1;
  const response={tool:NAME,tool_version:TOOL_VERSION,motionspec_version:A.VERSION,run_id:runId,run_directory:runDir,status:r.report.status,current_run_produced_motion:true,
   id,stage_count:r.spec.stages.length,duration_s:r.motion.Meta.Duration,stage_timeline:r.plan.timeline.filter(x=>x.kind==='stage').map(x=>({id:x.stage_id,source_id:x.source_id,start_s:x.start_s,end_s:x.end_s,tempo:x.tempo,repeat:x.repeat,repeat_mode:x.repeat_mode})),
   connections:r.connections.connections.map(c=>({kind:c.kind,from:c.from,to:c.to,start_s:c.start_s,end_s:c.end_s,duration_s:c.duration_s,direct:!!c.direct,pass:c.pass})),
   final_standby_reached:true,final_return_added_s:r.plan.return_actual_s,no_added_intermediate_standby:true,requested_parameters_preserved:true,warning_count:r.report.warnings.length,warning_counts:warningCounts,hardware_validated:false,artifacts};
  fs.mkdirSync(runDir,{recursive:true});
  for(const [file,content]of Object.values(contents))fs.writeFileSync(path.join(runDir,file),content,{encoding:'utf8',flag:'wx'});
  // Receipt is written last: only this accepted receipt advertises artifacts.
  fs.writeFileSync(path.join(runDir,'tool-result.json'),encode(response),{encoding:'utf8',flag:'wx'});
  return response;
 }catch(e){const response={tool:NAME,tool_version:TOOL_VERSION,run_id:runId,run_directory:runDir||null,...errorResult(e)};
  if(runDir)try{fs.mkdirSync(runDir,{recursive:true});fs.writeFileSync(path.join(runDir,'tool-result.json'),encode(response));}catch(writeError){response.receipt_write_error=writeError.message;}
  return response;
 }
}
module.exports={NAME,TOOL_VERSION,definition,buildSequence,composeSequence,inspectConnections};
if(require.main===module){
 if(process.argv[2]==='--describe'){console.log(encode(definition));}
 else if(process.argv[2]==='--help'){console.log('用法：node tools/compose-sequence.cjs 输入.spec.json [本地输出根目录]\nAgent调用：composeSequence(spec, {outputRoot})\n查看工具定义：node tools/compose-sequence.cjs --describe');}
 else{let response;try{const [file,outputRoot,...extra]=process.argv.slice(2);if(!file||extra.length)fail('USAGE','用法：node tools/compose-sequence.cjs 输入.spec.json [本地输出根目录]');if(fs.statSync(file).size>1048576)fail('INPUT_TOO_LARGE','方案文件超过1MiB。');response=composeSequence(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')),{outputRoot});}catch(e){response={tool:NAME,...errorResult(e)};}console.log(encode(response));if(response.status==='REJECTED')process.exitCode=1;}
}
