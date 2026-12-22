'use strict';

const fs=require('node:fs'),crypto=require('node:crypto'),V=require('./plan-version.cjs');
const POLICY='r15-tool-binding-1';
const implementation=Object.fromEntries(['./r15-dialogue-tools.cjs','./r12-compile.cjs','./r15-execute.cjs',
 './r15-facts.cjs','./eye-compiler.cjs'].map(name=>[name,crypto.createHash('sha256')
 .update(fs.readFileSync(require.resolve(name))).digest('hex')]));

function scope({prepared,parent,interpretationBinding}={}){
 const active=prepared?.active_interpretation;
 const binding=interpretationBinding;
 return {
  task_id:active?.task_id||binding?.task_id||null,
  task_epoch:active?.task_epoch||binding?.task_epoch||null,
  turn_id:binding?.current_turn_id||null,
  interpretation_version:active?.interpretation_version??binding?.prior?.interpretation_version??null,
  interpretation_sha256:active?.interpretation_sha256||binding?.prior?.interpretation_sha256||null,
  draft_sha256:prepared?.sha256||null,
  parent:parent?{run_id:parent.record.run_id,version_id:parent.record.plan_version.version_id,
   body_sha256:V.hash(parent.motion),eye_sha256:parent.eyeMotion?V.hash(parent.eyeMotion):null}:null
 };
}

function runtime(){
 return {direction_fk:require('./body-solver.cjs').identity(),region_solver:require('./generated-solver.cjs').identity(),
  compiler:require('./runtime-v04/generated.cjs').identity(),
  mechanical_config_sha256:V.hash(require('./runtime-v04/core.cjs').config),eyes:require('./eye-config.cjs').identity(),
  implementation};
}

function withStart({sha256:ignored,...base},start){
 const binding={...base,start:start?{...start.source,parameters_sha256:V.hash(start.q)}:null};
 return {...binding,sha256:V.hash(binding)};
}

function call(name,args,context,start){
 const tools=runtime();
 if(name==='swing_peak_pose')tools.swing_peaks_sha256=crypto.createHash('sha256')
  .update(fs.readFileSync(require.resolve('./r15-swing-peaks.cjs'))).digest('hex');
 return withStart({policy:POLICY,tool:name,arguments:args,scope:scope(context),runtime:tools},start);
}

function candidate(identity,stage,details){
 const evidence={stage,tool_sha256:identity.sha256,scope:identity.scope,runtime:identity.runtime,
  start:identity.start,...details};
 return {...evidence,candidate_id:V.hash(evidence)};
}

const same=(a,b)=>V.hash(a)===V.hash(b);
const PRE_RANGE_REGION_SOLVER='d191aa5147833e36b815fe9759e7886d4dd00877cb0b5889572f7a065cae396b';
const curveEvidence=x=>({body_sha256:x.facts.body_sha256,eye_sha256:x.facts.eye_sha256});
const inScope=(candidate,identity)=>candidate&&same(candidate.scope,identity.scope)&&same(candidate.runtime,identity.runtime);
const matches=(candidate,identity,x)=>inScope(candidate,identity)&&same(candidate.curves,curveEvidence(x));

function replayInitialEndpoint(fresh,saved){
 const now=fresh.endpoint,then=saved?.endpoint;
 if(saved?.rule!==fresh.rule||fresh.path!==saved.path||!now?.runtime?.implementation||!then?.runtime?.implementation)return fresh;
 const {implementation:currentImplementation,...currentRuntime}=now.runtime;
 const {implementation:savedImplementation,...savedRuntime}=then.runtime;
 const compatibleRuntime=savedRuntime.region_solver?.implementation_sha256===PRE_RANGE_REGION_SOLVER?
  {...currentRuntime,region_solver:{...currentRuntime.region_solver,implementation_sha256:PRE_RANGE_REGION_SOLVER}}:currentRuntime;
 if(!same(compatibleRuntime,savedRuntime)||
    !same(Object.keys(currentImplementation),Object.keys(savedImplementation))||
    !Object.values(savedImplementation).every(value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)))return fresh;

 const start={q:require('./runtime-v04/generated.cjs').standby,source:fresh.start_state};
 const identity=withStart({policy:POLICY,tool:'geometry',
  arguments:{part:now.part,direction:fresh.direction,task:fresh.start_state.task_name},
  scope:now.scope,runtime:then.runtime},start);
 const endpoint={...now,...candidate(identity,'geometric_endpoint',{part:now.part,task_id:now.task_id,pose:now.pose})};
 return {...fresh,endpoint};
}

function replaySealedPlan(fresh,saved){
 // The actual endpoint is solved again. Only the original implementation
 // fingerprint is replayed, for comparison against an already sealed run.
 // New candidates and tool caches always use the current runtime identity.
 const normalization=fresh.normalization?.map((row,index)=>row.rule==='initial-directed-move-geometry-1'?
  replayInitialEndpoint(row,saved.normalization?.[index]):row);
 if(!normalization||same(normalization,fresh.normalization))return fresh;
 const {sha256:ignored,...plan}={...fresh,normalization};
 return {...plan,sha256:V.hash(V.content(plan))};
}

module.exports={call,withStart,candidate,curveEvidence,inScope,matches,scope,runtime,same,replaySealedPlan};
