'use strict';
const fs=require('node:fs'),path=require('node:path'),X=require('./execution-context.cjs'),M=require('./model.cjs'),Stage=require('./step01-online-budget.cjs'),N=require('./network-transport.cjs');
async function configuration(){const s=M.settings(),c=await M.credentials(),url=c.baseUrl+'/chat/completions',identity=require('../tools/network-diagnose.cjs').configIdentity(s,M.settingsFile,c.baseUrl);return{settings:s,identity,runtime:N.runtimeSnapshot(url),public:{identity_sha256:identity,source:M.settingsFile,model:s.model||'qwen-plus',target:N.safeURL(url),settings_sha256:N.hash(fs.readFileSync(M.settingsFile)),credential_file_sha256:N.hash(fs.readFileSync(s.credential_workbook))}};}
async function create({operation='validation',authorized=false,validateResult=null,maxCalls=6,case_id=null,batch_id=null,expectedBaseline=null}={}){
 Stage.executionAllowed(authorized);
 const cfg=await configuration(),reservations=[],context={limits:{...require('./model-budget.cjs').defaults,max_calls:maxCalls},deadline:Date.now()+120000,
  networkDiagnosticsDir:path.resolve(__dirname,'../reports/agent_step01/network/model-connections'),
  beforeModelRequest:({model})=>{const baseline=require('./evaluation-baseline.cjs').snapshot().sha256;if(expectedBaseline&&baseline!==expectedBaseline)throw Object.assign(Error('当前源码偏离本批冻结基线，未发送请求'),{code:'STEP01_BASELINE_CHANGED'});const id=Stage.reserve({operation,authorized,currentConfig:cfg.identity,currentRuntime:cfg.runtime,model,baseline_sha256:baseline,case_id,batch_id,phase:X.current().modelPhase||null});reservations.push({id,index:(X.current().meter?.calls||0)+1,done:false});}};
 const model={parseModel:async(...args)=>{let failure=null,result;try{result=await M.parseModel(...args);if(validateResult&&!validateResult(result))throw Object.assign(Error('模型探测没有返回预期的有效JSON'),{code:'MODEL_PROBE_FORMAT'});return result;}catch(e){failure=e;throw e;}finally{
  for(const item of reservations.filter(r=>!r.done)){const metric=X.current().meter?.requests?.find(r=>r.index===item.index)||null;let diagnostic=null;try{if(metric?.connection_diagnostic?.file)diagnostic=JSON.parse(fs.readFileSync(metric.connection_diagnostic.file,'utf8'));}catch{}Stage.outcome(item.id,{success:!failure,error:failure,metric,diagnostic});item.done=true;}
 }}};return{model,context,cfg};
}
module.exports={create,configuration};
