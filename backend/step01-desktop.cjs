'use strict';
// Evaluation-only activation of the real product service/worker. Ledger location
// is canonical in production. A noncanonical fixture is accepted only offline.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const Stage=require('./step01-online-budget.cjs'),B=require('./evaluation-baseline.cjs'),X=require('./execution-context.cjs');
const CASE_ID='S23_HARD_A',read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const caseDefinition=()=>require('../tests/STEP01_LIVE_CASES.json').cases.find(c=>c.id===CASE_ID);
function fixtureStore(d){assert(process.env.MIGO_OFFLINE_TEST==='1'&&d.fixture===true,'Fixture bridge only in offline process');const dir=fs.realpathSync(d.dataDir),file=fs.realpathSync(path.join(dir,'fixture-budget.json'));assert.equal(path.dirname(file),dir);assert.notEqual(file,Stage.FILE);return Stage.createStore(file,{executionCheck:a=>Stage.executionAllowed(a,{})});}
function store(d){return d.fixture?fixtureStore(d):Stage;}
async function prepare(batchDirectory,authorized){
 Stage.executionAllowed(authorized);const Live=require('../tests/step01-live.cjs'),dir=path.resolve(batchDirectory),f=Live.verifyFrozen(dir);assert.equal(f.scope.mode,'full');assert.equal(path.resolve(f.budget_file),Stage.FILE);
 const plan=read(path.join(dir,'desktop-plan.json'));assert.equal(plan.case_id,CASE_ID);assert.equal(plan.input,caseDefinition().input);assert.equal(plan.baseline_sha256,f.baseline_sha256);assert.equal(plan.batch,f.batch);assert.equal(plan.sha256,B.sha(JSON.stringify({...plan,sha256:undefined})));
 const cfg=await require('./step01-online-session.cjs').configuration();assert(require('./network-evidence.cjs').equal(require('./network-evidence.cjs').configIdentity(cfg.public),require('./network-evidence.cjs').configIdentity(f.configuration)),'Current configuration changed');
 Stage.validate({operation:'validation',authorized,currentConfig:cfg.identity,currentRuntime:cfg.runtime});
 return{fixture:false,batchDirectory:dir,batch:f.batch,case_id:CASE_ID,baseline_sha256:f.baseline_sha256,config_identity:cfg.identity,environment_identity:Stage.environmentIdentity(cfg.runtime),authorized:true};
}
function claim(d,{dataDir,payload,key,operation}){
 assert.equal(operation,'run','Only initial chat + auto-generation is admitted');assert.equal(payload.intent,'create');assert.equal(payload.text,caseDefinition().input,'Use the exact selected existing input');assert(!payload.messageId&&!payload.spec&&!payload.runId&&!payload.context,'No checked spec, prior artifact or contextual seed');
 const file=path.join(dataDir,'step01-desktop-claim.json');if(fs.existsSync(file)){const c=read(file);assert.equal(c.key,key,'This desktop run already has a claimed request; never send a second input');assert.equal(c.input,payload.text);}else fs.writeFileSync(file,JSON.stringify({key,input:payload.text,conversation_id:payload.conversationId,batch:d.batch,case_id:d.case_id,baseline_sha256:d.baseline_sha256},null,2),{flag:'wx'});
}
async function install(d,{dataDir,jobId,taskId},deps={}){
 const stage=store({...d,dataDir}),ctx=X.current();assert.equal(B.snapshot().sha256,d.baseline_sha256,'Desktop batch source changed');
 let cfg;if(d.fixture){cfg={identity:'FIXTURE',runtime:d.runtime};}else{Stage.executionAllowed(d.authorized);const f=require('../tests/step01-live.cjs').verifyFrozen(d.batchDirectory);assert.equal(f.batch,d.batch);cfg=await require('./step01-online-session.cjs').configuration();assert.equal(cfg.identity,d.config_identity);assert.equal(Stage.environmentIdentity(cfg.runtime),d.environment_identity);}
 const gate={operation:'validation',authorized:true,currentConfig:cfg.identity,currentRuntime:cfg.runtime};stage.validate(gate);
 ctx.step01Evidence={batch_id:d.batch,case_id:d.case_id,baseline_sha256:d.baseline_sha256,fixture:d.fixture===true};
 ctx.networkDiagnosticsDir=path.resolve(__dirname,'../reports/agent_step01/network/model-connections');
 ctx.beforeModelRequest=({model})=>{assert.equal(B.snapshot().sha256,d.baseline_sha256,'Source changed before request');if(!d.fixture){const M=require('./model.cjs'),s=M.settings();assert.equal(B.sha(fs.readFileSync(M.settingsFile)),cfg.public.settings_sha256,'Settings changed before request');assert.equal(B.sha(fs.readFileSync(s.credential_workbook)),cfg.public.credential_file_sha256,'Credential source changed before request');assert.equal(model,cfg.public.model,'Model changed before request');}return stage.reserve({...gate,model,baseline_sha256:d.baseline_sha256,batch_id:d.batch,case_id:d.case_id,task_id:ctx.taskSummary?.current?.id||taskId,job_id:jobId,phase:ctx.modelPhase||'desktop_model'});};
 ctx.afterModelRequest=({request,error})=>{const metric=structuredClone(request);let diagnostic;try{diagnostic=read(metric.connection_diagnostic.file);}catch{}stage.outcome(request.stage_request_id,{success:!error&&metric.status==='DONE',error,metric,diagnostic});};
 ctx.afterModelReply=({result,error,requests})=>{const file=path.join(dataDir,'jobs',jobId+'.model-replies.json'),rows=fs.existsSync(file)?read(file):[];rows.push({request_ids:requests.map(r=>r.stage_request_id),valid_reply:!!result?.decision,error:error?{code:error.code,message:error.message}:null,decision:result?.decision||null,decision_sha256:result?.decision?B.sha(JSON.stringify(result.decision)):null,metadata:result?.metadata||null,fixture:d.fixture===true});fs.writeFileSync(file,JSON.stringify(rows,null,2));};
 if(d.fixture){ctx.networkDiagnosticsDir=path.join(dataDir,'fixture-connections');ctx.offlineTransport=async()=>{if(d.mode==='crash')process.exit(19);if(d.mode==='fail')throw Object.assign(Error('Fixed model connection failure'),{code:'ECONNRESET'});if(d.mode==='slow')await new Promise(r=>setTimeout(r,150));return{status:200,text:JSON.stringify({model:'fixture',choices:[{finish_reason:'stop',message:{content:d.mode==='invalid'?'not valid JSON':JSON.stringify({plan:{stages:[{tracks:[{part:'right_arm',source_id:'W_RIGHT',amplitude:.7}]}]},assumptions:['Explicit fixed offline substitute.']})}}],usage:{prompt_tokens:10,completion_tokens:10}})};};}
}
function interrupted(d,dataDir,jobId){return store({...d,dataDir}).interruptJob(jobId);}
module.exports={prepare,install,claim,interrupted,CASE_ID,caseDefinition,store};
