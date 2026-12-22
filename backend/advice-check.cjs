'use strict';
const fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto');
const sha=x=>crypto.createHash('sha256').update(typeof x==='string'?x:JSON.stringify(x)).digest('hex');
function motionHash(m){return sha({Version:m.Version,Meta:m.Meta,Curves:m.Curves,UserData:m.UserData||[]});}
function fingerprint(){const files=[];for(const folder of ['runtime-v03','runtime-v04']){const visit=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const f=path.join(d,e.name);if(e.isDirectory())visit(f);else files.push([path.relative(__dirname,f),sha(fs.readFileSync(f).toString('base64'))]);}};visit(path.join(__dirname,folder));}for(const f of ['trajectory-agent.cjs','trajectory-requirements.cjs','parts-agent.cjs','requirement-contract.cjs','request-coverage.cjs','parallel-request.cjs','instruction-reader.cjs','catalog-proposal.cjs','design-request.cjs','source-bounds.cjs','design-space.cjs','parts-policy.cjs','parts-catalog.cjs','generation-repair.cjs','advice-check.cjs','artifact-store.cjs','plan-version.cjs'])files.push([f,sha(fs.readFileSync(path.join(__dirname,f)).toString('base64'))]);return sha(files);}
function verify(parsed){
 require('./execution-context.cjs').check();require('./execution-context.cjs').current().onPhase?.('动作试算与完整检查');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'migo-advice-'));try{
  const result=require('./parts-agent.cjs').generate(parsed,{outputRoot:dir});
  if(!['PASS','PASS_WITH_WARNINGS'].includes(result.status))return{pass:false,failure:{code:result.code,message:result.message,details:result.details},repair:result.repair};
  const motion=JSON.parse(fs.readFileSync(path.join(dir,result.run_id,result.run_id+'.motion3.json')));
  return{pass:true,status:result.status,duration_s:result.duration_s,motion_sha256:motionHash(motion),engine_sha256:fingerprint(),final_standby:result.sequence.final_standby_reached,warnings:result.warnings,repair:result.repair,spec:result.spec,plan_version:result.plan_version,checked_at:new Date().toISOString(),hardware_validated:false};
 }finally{const target=path.resolve(dir),temp=path.resolve(os.tmpdir());if(path.dirname(target)!==temp||!path.basename(target).startsWith('migo-advice-'))throw Error('Invalid advice scratch path');fs.rmSync(target,{recursive:true,force:true});}
}
module.exports={verify,motionHash,fingerprint};
