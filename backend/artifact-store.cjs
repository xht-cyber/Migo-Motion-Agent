'use strict';
// The only publication boundary. Work in an invisible staging directory, validate
// the complete bundle, then atomically rename it into the public results namespace.
const fs=require("./evidence-fs.cjs"),path=require("./evidence-path.cjs"),crypto=require('crypto');
const pass=s=>['PASS','PASS_WITH_WARNINGS'].includes(s),sha=x=>crypto.createHash('sha256').update(x).digest('hex'),json=x=>JSON.parse(x.toString('utf8'));
const fail=m=>{throw Object.assign(Error(m),{code:'ARTIFACT_UNACCEPTED'});};
function location(root,id){if(!/^N_\d+_[a-f0-9]+$/.test(id))fail('动作编号无效');const base=fs.realpathSync(root),dir=fs.realpathSync(path.join(base,id));if(path.dirname(dir)!==base)fail('产物路径不在结果目录内');return dir;}
function inspectCore(root,id,{unsealed=false}={}){
 const dir=location(root,id),cache=new Map(),read=name=>{if(cache.has(name))return cache.get(name);if(path.basename(name)!==name)fail('文件名无效');const f=path.join(dir,name),real=fs.realpathSync(f);if(path.dirname(real)!==dir)fail('产物文件路径越界');const bytes=fs.readFileSync(real);cache.set(name,bytes);return bytes;};
 const record=json(read('agent-record.json'));if(record.r12)return require('./r12-store.cjs').inspect(root,id,{unsealed});if(record.orchestration)return require('./action-store.cjs').inspect(root,id,{unsealed});if(record.artifact_kind==='eye-composition-1')return require('./eye-store.cjs').inspect(root,id,{unsealed});if(!pass(record.status)||record.run_id!==id)fail('本次产物尚未验收或已失败/取消');
 if(record.job_id&&!unsealed){const ledger=path.join(path.dirname(path.resolve(root)),'jobs',record.job_id+'.json');let job;try{job=require('../desktop/job-records.cjs').readJob(path.dirname(path.resolve(root)),record.job_id);}catch{fail('产物所属任务没有完成记录');}if(job.state!=='SUCCEEDED')fail('产物所属任务未成功完成，不能交付');}
 const check=json(read(id+'.check.json')),motion=read(id+'.motion3.json'),spec=json(read(id+'.spec.json')),planBytes=read(id+'.plan.json'),plan=json(planBytes);
 if(!pass(check.status)||check.offline_checks_pass!==true)fail('完整曲线检查未通过');
 if(sha(motion)!==check.output_sha256||sha(motion)!==record.output_sha256)fail('动作文件哈希不一致');
 if(check.plan_sha256&&sha(JSON.stringify(plan))!==check.plan_sha256)fail('检查配方哈希不一致');
 if(JSON.stringify(spec)!==JSON.stringify(record.spec)||JSON.stringify(spec)!==JSON.stringify(plan.normalized_spec))fail('有效方案与实际配方不一致');
 if(spec.schema_version==='0.4.0'){const recheck=require('./runtime-v04/compiler.cjs').build(spec);if(recheck.report.output_sha256!==sha(motion))fail('新轨迹序列化产物与当前确定性编译复检不一致');}
 if(record.revision&&record.revision.curve_verification!=='PASS')fail('局部修改保留核验未通过');
 if(record.plan_version){require('./plan-version.cjs').verify(record.plan_version);if(JSON.stringify(json(read('plan-version.json')))!==JSON.stringify(record.plan_version))fail('方案版本文件不一致');if(require('./plan-version.cjs').hash(require('./plan-version.cjs').content(spec))!==record.plan_version.effective_sha256)fail('有效版本不对应实际方案');}
 if(record.requirement_contract){const R=require('./requirement-contract.cjs');R.verify(record.requirement_contract);if(record.plan_version?.requirements?.contract_id!==record.requirement_contract.contract_id)fail('方案版本与原始需求账本不一致');const audit=R.audit(record.requirement_contract,spec,{phase:'final_artifact',motion:json(motion),plan});if(JSON.stringify(audit)!==JSON.stringify(record.requirement_audit)||JSON.stringify(json(read('requirement-audit.json')))!==JSON.stringify(audit))fail('原始需求产物检查记录不一致');}
 if(record.body_design){if(record.body_design.derivation){const verified=require('./body-design-repair.cjs').verify(record.body_design,spec),stored=json(read('body-derivation.json'));if(JSON.stringify(verified)!==JSON.stringify(stored.verification)||JSON.stringify(record.body_design.derivation)!==JSON.stringify(stored.derivation)||JSON.stringify(record.body_design)!==JSON.stringify(json(read('body-plan.json'))))fail('身体设计派生链不一致');}const audit=require('./body-audit.cjs').audit(record.body_design,json(motion),plan);if(!audit.pass||JSON.stringify(audit)!==JSON.stringify(json(read('body-check.json'))))fail('身体目标的序列化复检或模型身份不一致');}
 if(record.body_group?.request_ir){if(JSON.stringify(json(read('request-ir.json')))!==JSON.stringify(record.body_group.request_ir)||JSON.stringify(json(read('request-ir-tool-plan.json')))!==JSON.stringify(record.body_group.high_plan)||JSON.stringify(json(read('request-ir-source.json')))!==JSON.stringify(record.body_group.semantic_source))fail('RequestIR/来源/工具计划文件不一致');require('./request-ir-body.cjs').verify(record.body_group.request_ir,record.body_group.high_plan);}
 if(record.body_group){const sourceProof=require('./body-group-online.cjs').proof(record.body_group);const storedChain=json(read('origin.json')).body_group_generation.source_chain,legacy=record.body_group.edit_coverage===undefined&&!record.body_group.semantic_source.real_model&&record.body_group.amendments.every(a=>!a.semantic_source);if(!(legacy&&!storedChain)&&JSON.stringify(sourceProof)!==JSON.stringify(storedChain))fail('动作组逐轮模型来源链不一致');const group=require('./body-group.cjs').verify(record.body_group,spec),audit=require('./body-group-audit.cjs').audit(record.body_group,json(motion),plan);if(!audit.pass||!(record.body_group.schema==='body-group-generation-2'?require('./style-report-equality.cjs').equal(audit,json(read('body-group-check.json')),'audit'):require('./body-group-report-equality.cjs').equal(audit,json(read('body-group-check.json'))))||JSON.stringify(group)!==JSON.stringify(json(read('body-group-derivation.json')))||JSON.stringify(record.body_group)!==JSON.stringify(json(read('body-group-plan.json'))))fail('多段身体目标或真实状态派生校验不一致');if(record.body_group_revision){const revision=json(read('body-group-revision.json'));if(JSON.stringify(revision)!==JSON.stringify(record.body_group_revision))fail('语义修改记录不一致');require('./body-group-revision.cjs').verify(revision,{body_group:record.body_group,body_group_check:audit},spec,json(motion),plan);if(record.plan_version.ancestors.at(-1)?.effective_sha256!==revision.base_binding.spec_sha256||record.plan_version.parent_version_id!==revision.base_binding.plan_version_id)fail('语义修改父版本绑定不一致');}}
 const sealFile=path.join(dir,'acceptance.json');
 if(fs.existsSync(sealFile)){
  const seal=json(read('acceptance.json'));if(seal.state!=='ACCEPTED'||seal.run_id!==id)fail('验收状态无效');
  for(const [name,digest]of Object.entries(seal.files||{}))if(sha(read(name))!==digest)fail('产物已变化：'+name);
  for(const name of ['agent-record.json',id+'.motion3.json',id+'.spec.json',id+'.plan.json',id+'.check.json','preview.json',...(record.generated_files||[])])if(!seal.files[name])fail('验收清单缺少文件：'+name);
 }else if(!unsealed&&record.artifact_protocol===1)fail('产物缺少已提交验收清单');
 // Old successful records are admitted only after the same complete checks, not
 // merely by trusting their historical PASS string.
 return{dir,record,check,plan,motion:json(motion),motionBytes:motion,read};
}
function commit(root,id,{fault=()=>{}}={}){
 const item=inspect(root,id,{unsealed:true}),files={};
 for(const name of new Set(['agent-record.json',id+'.motion3.json',id+'.spec.json',id+'.plan.json',id+'.check.json','preview.json',...(item.record.generated_files||[])]))files[name]=sha(item.read(name));
 fault('before_seal');const temp=path.join(item.dir,'acceptance.json.tmp');fs.writeFileSync(temp,JSON.stringify({version:1,state:'ACCEPTED',run_id:id,files,accepted_at:new Date().toISOString()},null,2));fs.renameSync(temp,path.join(item.dir,'acceptance.json'));fault('after_seal');
}
function transaction(root,produce,{signal,fault=()=>{}}={}){
 fs.mkdirSync(root,{recursive:true});const pending=path.join(path.dirname(path.resolve(root)),'.'+path.basename(root)+'-pending');fs.mkdirSync(pending,{recursive:true});const scratch=fs.mkdtempSync(path.join(pending,'job-'));
 const cancelled=()=>{require('./execution-context.cjs').check();if(signal?.aborted)throw Object.assign(Error('任务已取消，未交付产物'),{code:'CANCELLED'});};
 let result;
 try{
  cancelled();result=produce(scratch);fault('after_generate');cancelled();
  if(!result?.run_id)return result;const execution=require('./execution-context.cjs').current();if(path.resolve(root)===path.resolve(execution.deliveryRoot||''))execution.onPhase?.('保存与验收');
  const dir=location(scratch,result.run_id),recordFile=path.join(dir,'agent-record.json'),record=json(fs.readFileSync(recordFile));
  // Nested revision transactions must validate and seal again after their proof.
  const seal=path.join(dir,'acceptance.json');if(fs.existsSync(seal))fs.unlinkSync(seal);
  record.artifact_protocol=1;const context=require('./execution-context.cjs').current();if(context.jobId&&path.resolve(root)===path.resolve(context.deliveryRoot||''))record.job_id=context.jobId;if(context.step01Evidence)record.step01_evidence={...context.step01Evidence,request_ids:(context.meter?.requests||[]).map(r=>r.stage_request_id).filter(Boolean)};record.execution_baseline={runtime_sha256:require('./evaluation-baseline.cjs').runtimeSnapshot(),model_config_sha256:require('./evaluation-baseline.cjs').snapshot().model_config_sha256};
  if(!pass(result.status)){const blocked=(record.generated_files||[]).filter(n=>n.endsWith('.motion3.json')||n==='preview.json');record.generated_files=(record.generated_files||[]).filter(n=>!blocked.includes(n));result.files=(result.files||[]).filter(n=>!blocked.includes(n));for(const n of fs.readdirSync(dir))if(n.endsWith('.motion3.json')||n==='preview.json')fs.renameSync(path.join(dir,n),path.join(scratch,'unapproved-'+n));}
  fs.writeFileSync(recordFile,JSON.stringify(record,null,2)+'\n');
  if(pass(result.status))commit(scratch,result.run_id,{fault});
  cancelled();fault('before_publish');cancelled();
  fs.renameSync(dir,path.join(root,result.run_id));return result;
 }catch(e){
  // Never publish a partially checked run. Failure diagnostics stay in staging.
  if(result?.run_id)return{run_id:result.run_id,status:'REJECTED',code:e.code||'ARTIFACT_COMMIT_FAILED',message:e.message,files:[],hardware_validated:false};
  throw e;
 }
}
function download(root,id,name){const a=inspect(root,id);if(!(a.record.generated_files||[]).includes(name)&&name!=='preview.json')fail('此文件不在已验收交付清单内');return a.read(name);}
function inspect(root,id,options){return fs.runArtifact(root,id,()=>inspectCore(root,id,options));}
module.exports={inspect,commit,transaction,download,pass,sha};
