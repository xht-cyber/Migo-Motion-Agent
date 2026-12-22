'use strict';
// Case-sensitive JSON and evidence policy shared by compare, recovery and the small CLI workflow.
const fs=require("./evidence-fs.cjs"),path=require('node:path'),N=require('./network-transport.cjs');
const TTL=86400000;
function fault(code,message,details){throw Object.assign(Error(message),{code,details});}
function readJSON(file){return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
function load(file){file=path.resolve(file);const bytes=fs.readFileSync(file);return{file,sha256:N.hash(bytes),data:JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''))};}
function canonical(v){if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));return v;}
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const fileIdentity=f=>process.platform==='win32'?path.resolve(f).toLowerCase():path.resolve(f);
function differences(a,b,prefix=''){if(equal(a,b))return[];if(a&&b&&typeof a==='object'&&typeof b==='object'&&!Array.isArray(a)&&!Array.isArray(b))return[...new Set([...Object.keys(a),...Object.keys(b)])].sort().flatMap(k=>differences(a[k],b[k],prefix?prefix+'.'+k:k));return[{path:prefix,left:a??null,right:b??null}];}
function runtimeIdentity(r={}){return{executable_sha256:r.executable_sha256,node_version:r.node_version,exec_path:r.exec_path?fileIdentity(r.exec_path):null,exec_argv:r.exec_argv||[],node_options:r.node_options||'',extra_ca_certs_set:!!r.extra_ca_certs_set,tls_verification:r.tls_verification,inherited_tls_disable:!!r.inherited_tls_disable,electron_version:r.electron_version||null};}
function environmentIdentity(r={}){return N.hash(JSON.stringify(canonical({...runtimeIdentity(r),proxy:r.proxy,declared_disabled:r.execution_environment?.codex_sandbox_network_disabled||null,offline_test:r.execution_environment?.offline_test===true})));}
function configIdentity(c={}){return{source:c.source?fileIdentity(c.source):null,identity_sha256:c.identity_sha256,model:c.model,settings_sha256:c.settings_sha256,credential_file_sha256:c.credential_file_sha256,target:c.target};}
function compareLoaded(a,b){
 const ad=a.data,bd=b.data,parameter_differences=differences({parameters:ad.parameters,target:ad.configuration?.target},{parameters:bd.parameters,target:bd.configuration?.target}),runtime_differences=differences(runtimeIdentity(ad.runtime),runtimeIdentity(bd.runtime)),configuration_differences=differences(configIdentity(ad.configuration),configIdentity(bd.configuration));
 const same_runtime=runtime_differences.length===0,same_configuration=configuration_differences.length===0,same_probe_parameters=parameter_differences.length===0;
 const timeouts=[ad.parameters?.timeout_ms,bd.parameters?.timeout_ms],timeout_only_compatible=same_runtime&&same_configuration&&parameter_differences.length===1&&parameter_differences[0].path==='parameters.timeout_ms'&&timeouts.every(t=>Number.isInteger(t)&&t>=1000&&t<=8000);
 return{schema:'step01-network-comparison-2',status:same_runtime&&same_configuration&&same_probe_parameters?'PASS':'PARTIAL',same_runtime,same_configuration,same_probe_parameters,
  parameter_differences,runtime_differences,configuration_differences,timeout_only_compatible,report_sha256:[a.sha256,b.sha256],
  codex:{file:a.file,sha256:a.sha256,https:ad.stages?.https?.status,http_status:ad.stages?.https?.http_status||null,network_disabled:ad.permission?.declared_network_disabled||null},
  powershell:{file:b.file,sha256:b.sha256,https:bd.stages?.https?.status,http_status:bd.stages?.https?.http_status||null,network_disabled:bd.permission?.declared_network_disabled||null},
  observation:'Strict comparison is separate from application recovery. A timeout-only difference does not establish a VPN/timeout root cause, model validity or business acceptance.',model_validated:false,business_validated:false,created_at:new Date().toISOString()};
}
function successfulCurrent(d,{currentConfig,currentRuntime,currentConfiguration,now=Date.now()}={}){
 const finish=Date.parse(d.finished_at),start=Date.parse(d.started_at);
 if(!Number.isFinite(finish)||!Number.isFinite(start)||start>finish||now-finish>TTL||finish-now>60000)fault('EVIDENCE_EXPIRED','成功报告超过24小时或时间无效。');
 const h=d.stages?.https,c=h?.connection,events=c?.events||[],status=h?.http_status;
 if(d.schema!=='step01-network-diagnosis-1'||d.surface!=='powershell'||d.parameters?.method!=='HEAD'||d.parameters?.model_generation_calls!==0||d.parameters?.no_retries!==true||d.connectivity_recovered!==true||h?.status!=='PASS'||h?.error||c?.error||!Number.isInteger(status)||status<100||status>599||status===407||c?.http_status!==status||d.runtime?.tls_verification!=='required'||d.runtime?.inherited_tls_disable||!events.some(e=>e.name==='secureConnect'&&e.authorized===true)||!events.some(e=>e.name==='response'&&e.tls_authorized===true&&e.http_status===status))fault('EVIDENCE_NO_VERIFIED_HTTP','报告没有一致的TLS校验成功及HTTP响应证据。');
 if(!equal(c.destination,d.configuration?.target))fault('EVIDENCE_TARGET','实际HTTPS目标与配置目标不匹配。');
 if(d.permission?.declared_network_disabled==='1'||d.runtime.execution_environment?.codex_sandbox_network_disabled==='1'||d.runtime.execution_environment?.offline_test===true||environmentIdentity(d.runtime)!==environmentIdentity(currentRuntime))fault('EVIDENCE_ENVIRONMENT','成功证据与当前获授权运行环境不匹配。');
 if(!currentConfiguration||d.configuration.identity_sha256!==currentConfig||!equal(configIdentity(d.configuration),configIdentity(currentConfiguration)))fault('EVIDENCE_CURRENT_CONFIG','成功证据与当前Node配置、目标或模型配置不匹配。');
 return true;
}
function recoveryProof({diagnosis,comparison,evidenceBranch='strict',...current}){
 if(!['strict','diagnostic_timeout_only'].includes(evidenceBranch))fault('EVIDENCE_BRANCH','不支持的证据分支。');
 const selected=load(diagnosis),comparisonInput=load(comparison),c=comparisonInput.data;
 if(c.schema!=='step01-network-comparison-2'||!c.codex?.file||!c.powershell?.file)fault('EVIDENCE_ASSOCIATION','比较报告缺少原始证据关联。');
 const a=load(c.codex.file),b=load(c.powershell.file),fresh=compareLoaded(a,b);
 if(fileIdentity(selected.file)!==fileIdentity(b.file)||selected.sha256!==b.sha256||c.codex.sha256!==a.sha256||c.powershell.sha256!==b.sha256||!equal(c.report_sha256,[a.sha256,b.sha256]))fault('EVIDENCE_HASH','原始报告文件或哈希已变化。');
 for(const k of ['status','same_runtime','same_configuration','same_probe_parameters','timeout_only_compatible','parameter_differences','runtime_differences','configuration_differences'])if(!equal(c[k],fresh[k]))fault('EVIDENCE_COMPARISON','比较内容与重新读取的原始报告不一致。',{field:k});
 if(a.data.schema!=='step01-network-diagnosis-1'||a.data.surface!=='codex'||!fresh.same_runtime||!fresh.same_configuration||evidenceBranch==='strict'&&!fresh.same_probe_parameters||evidenceBranch==='diagnostic_timeout_only'&&!fresh.timeout_only_compatible)fault('EVIDENCE_PARAMETERS','所选证据分支不允许这些实际差异。',fresh.parameter_differences);
 successfulCurrent(selected.data,current);
 return{branch:evidenceBranch,diagnosis_sha256:selected.sha256,diagnosis:selected.file,comparison_sha256:comparisonInput.sha256,
  reports:[{role:'codex',file:a.file,sha256:a.sha256},{role:'powershell',file:b.file,sha256:b.sha256}],parameter_differences:fresh.parameter_differences,timeout_ms:{codex:a.data.parameters.timeout_ms,powershell:b.data.parameters.timeout_ms},strict_comparison_status:fresh.status};
}
module.exports={TTL,readJSON,load,equal,differences,environmentIdentity,configIdentity,compareLoaded,successfulCurrent,recoveryProof};
