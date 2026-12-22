'use strict';
// Independently annotated cases and serialized-file checks. Not an emotion-quality score.
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),P=require('./parts-agent.cjs'),A=require('./agent.cjs'),Store=require('./artifact-store.cjs');
const suite=require('../tests/STEP01_CASES.json');
function curveBounds(curve){
 assert(curve,'Missing serialized channel');const M=require('./runtime-v03/engine/math'),c=M.parseCurve(curve),v=[c.first,c.last,...c.events.flatMap(e=>[e.left,e.right])];
 for(const p of c.pieces)for(const u of [0,1,...M.roots(p.dy)])v.push(M.atU(p,u)[0]);assert(v.every(Number.isFinite));
 return{min:Math.min(...v),max:Math.max(...v),first:c.first,last:c.last,pieces:c.pieces.length,events:c.events.length};
}
function independent(c,item){
 const D=require('./runtime-v03/check-spec.cjs'),V=require('./plan-version.cjs'),spec=item.record.spec,m=item.motion,must=c.must,standby=D.standby,contract=item.record.requirement_contract,ts=spec.stages.flatMap((s,stage)=>s.tracks.map(t=>({...t,stage_index:stage})));
 V.verify(item.record.plan_version);assert.equal(item.record.plan_version.effective_sha256,V.hash(V.content(spec)));
 assert.equal(item.check.output_sha256,Store.sha(item.motionBytes));assert.equal(contract.original_input,c.input);require('./requirement-contract.cjs').verify(contract);
 assert.deepEqual(item.record.plan_version.requirements,contract);assert.deepEqual(item.plan.normalized_spec,spec);assert.equal(item.record.requirement_audit.contract_id,contract.contract_id);
 const curves=Object.fromEntries(D.IDS.map(id=>{const found=m.Curves.filter(t=>t.Id===id);assert.equal(found.length,1,'Exactly one channel: '+id);return[id,curveBounds(found[0])];}));
 if(must.complete_duration_s!==undefined)assert(Math.abs(m.Meta.Duration-must.complete_duration_s)<=(must.tolerance_s??.001),'Complete motion duration');
 const fixed=new Set(must.fixed_channels||[]);if(must.only_moving_parts)for(const id of D.IDS)if(!must.only_moving_parts.some(p=>D.parts.groups[p].includes(id)))fixed.add(id);
 for(const id of fixed){const b=curves[id];assert(Math.abs(b.min-standby[id])<1e-7&&Math.abs(b.max-standby[id])<1e-7,id+' moved (all extrema, jumps, endpoints)');}
 const moving=D.IDS.filter(id=>curves[id].max-curves[id].min>1e-7);assert(moving.length,'No serialized motion');
 const required=new Set([...(must.moving_parts||[]),...(must.only_moving_parts||[]),...(must.right_arm_amplitude!==undefined?['right_arm']:[])]);
 for(const part of required)assert(D.parts.groups[part].some(id=>moving.includes(id)),'Required part did not move: '+part);
 for(const id of must.required_motion_channels||[])assert(moving.includes(id),'Required motion channel did not move: '+id);
 const amplitudeChecks=[];
 if(must.right_arm_amplitude!==undefined){
  const right=ts.filter(t=>t.action.kind==='source'&&['right_arm','arms'].includes(t.part));assert(right.length,'No matching right-arm motion track');
  const Maths=require('./runtime-v03/engine/math'),outputModels=Maths.prepareMotion(m,D.config,{mode:'raw'}).models;
  for(const t of right){assert.equal(t.action.amplitude,must.right_arm_amplitude);
   const tr=item.plan.stages[t.stage_index].tracks.find(x=>x.action.kind==='source'&&x.id===t.id&&x.part===t.part&&x.action.source_id===t.action.source_id&&x.action.amplitude===t.action.amplitude);
   assert(tr?.source,'Missing amplitude source mapping');const src=tr.source,bytes=fs.readFileSync(path.join(__dirname,'runtime-v03',src.source_file));assert.equal(Store.sha(bytes),src.source_sha256);
   const originals=Maths.prepareMotion(JSON.parse(bytes),D.config,{mode:'raw'}).models;
   for(const id of D.parts.groups.right_arm.filter(id=>tr.channels.includes(id))){const raw=originals.find(x=>x.id===id);if(!raw)continue;
    const b=Maths.analyzeModel(Maths.clipModel(raw,...src.source_range_s)),start=tr.global_content_interval_s[0],end=start+(src.source_range_s[1]-src.source_range_s[0])/t.action.tempo;
    const actual=Maths.analyzeModel(Maths.clipModel(outputModels.find(x=>x.id===id),start,end)),pivot=src.references[id],expected=[pivot+t.action.amplitude*(b.min-pivot),pivot+t.action.amplitude*(b.max-pivot)];
    assert(Math.abs(actual.min-expected[0])<1e-4&&Math.abs(actual.max-expected[1])<1e-4,'Serialized right-arm amplitude differs from original scaled source: '+id);
    amplitudeChecks.push({stage_index:t.stage_index,channel:id,amplitude:t.action.amplitude,source_sha256:src.source_sha256,expected,actual:[actual.min,actual.max],interval_s:[start,end]});
   }
  }
 }
 if(must.all_motion_amplitude!==undefined){const tracks=ts.filter(t=>t.action.kind==='source');assert(tracks.length);for(const t of tracks)assert.equal(t.action.amplitude,must.all_motion_amplitude);}
 if(must.parallel_parts)assert(item.plan.stages.some(s=>{const intervals=must.parallel_parts.map(p=>s.tracks.filter(t=>t.action.kind==='source'&&D.parts.groups[p].some(id=>t.channels.includes(id))).map(t=>t.global_content_interval_s));return intervals.every(x=>x.length)&&Math.max(...intervals.map(x=>x[0][0]))<Math.min(...intervals.map(x=>x[0][1]))-1e-7;}),'Required motion intervals do not overlap');
 const semanticChecks=[];for(const f of [...(must.forbidden_motions||[]),...(must.forbidden_motion?[must.forbidden_motion]:[])]){
  assert(contract.constraints.some(x=>x.kind==='forbidden_motion'&&x.motion===f),'Missing prohibition in contract: '+f);
  const channels=f==='nod'?['ParamAngleY']:D.parts.groups.arms;
  for(const t of ts.filter(t=>t.action.kind==='source'&&D.parts.groups[t.part].some(id=>channels.includes(id)))){
   assert(!(f==='nod'&&['M01','M03','M07','M08'].includes(t.action.source_id)),'Unconfirmed/prohibited nod semantics');
   assert(!(f==='wave'&&(/^W_/.test(t.action.source_id)||['M07','M08'].includes(t.action.source_id))),'Unconfirmed/prohibited waving semantics');
  }
  // Conservative independent proof: no moving prohibited channel, including connections.
  for(const id of channels)assert(curves[id].max-curves[id].min<1e-7,'Forbidden-motion channel moved: '+id);
  semanticChecks.push({motion:f,status:'PASS',basis:'reviewed source/part semantics + full serialized extrema; conservative static-channel proof'});
 }
 for(const id of D.IDS)assert(Math.abs(curves[id].last-standby[id])<1e-7,'Actual final standby: '+id);assert(item.check.checks.final_pose.every(p=>p.pass));
 const seal=JSON.parse(item.read('acceptance.json'));assert.equal(seal.state,'ACCEPTED');
 const trialRepair=item.record.design_proposal?.offline_design_trial?.repair;
 return{status:'PASS',complete_duration_s:m.Meta.Duration,curve_sha256:item.check.output_sha256,normalized_curve_sha256:require('./advice-check.cjs').motionHash(m),version_id:item.record.plan_version.version_id,contract_id:contract.contract_id,requirement_audit:item.record.requirement_audit,channel_bounds:curves,moving_channels:moving,semantic_checks:semanticChecks,amplitude_checks:amplitudeChecks,design_local_adjustments:item.record.design_proposal?.local_adjustments||[],design_trial_repair:trialRepair?{repair_rounds:trialRepair.repair_rounds,outcome:trialRepair.outcome}:null,generation_repair:item.record.repair,seal_sha256:Store.sha(item.read('acceptance.json')),sealed_files:seal.files};
}
function verifyChain(c,row){
 const events=row.model_stages||[],valid=e=>!e.injected&&e.valid_reply&&e.requests.length===1&&e.requests[0].status==='DONE'&&e.requests[0].http_status===200&&e.requests[0].prompt_sha256===e.wire_messages_sha256;
 if(c.model_chain?.semantic){assert.equal(row.turn_decision?.route,'semantic_intent_fallback');assert.equal(row.turn_decision?.semantic,true);assert(events.some(e=>e.phase==='semantic'&&valid(e)),'No valid real semantic reply');}
 if(c.model_chain?.design)assert(events.some(e=>e.phase==='design'&&valid(e))&&row.design_origin==='structured_catalog_design','No valid real structured model design');
 if(c.model_chain?.repair){
  const injections=events.filter(e=>e.injected);assert.equal(injections.length,1,'Exactly one explicit non-model injection');assert.equal(injections[0].phase,'design');assert.equal(injections[0].requests.length,0);
  const repairs=events.filter(e=>e.phase==='design'&&e.repair?.protocol==='catalog_design_v1'&&valid(e));assert(repairs.length,'No actual valid design repair reply');
  for(const e of repairs){assert.equal(e.repair.original_request,c.input);assert.equal(e.repair.requirements.original_input,c.input);assert(e.repair.candidate?.plan);assert(e.repair.failure?.code&&e.repair.failure?.message);assert.equal(e.sent_repair.protocol,'catalog_design_v1');assert.equal(e.sent_repair.original_request,c.input);assert.deepEqual(e.sent_repair.previous_candidate,e.repair.candidate);assert.deepEqual(e.sent_repair.actual_failure,e.repair.failure);}
 }
 return{status:'PASS',real_semantic_replies:events.filter(e=>e.phase==='semantic'&&valid(e)).length,real_design_replies:events.filter(e=>e.phase==='design'&&valid(e)).length,real_repair_replies:events.filter(e=>e.repair?.protocol==='catalog_design_v1'&&valid(e)).length,injected_non_model_candidates:events.filter(e=>e.injected).length};
}
async function runCase(c,{outputRoot,model,semanticModel=model,layer='B',onTrace=()=>{}}={}){
 const X=require('./execution-context.cjs'),before=X.current().meter?.calls||0,start=Date.now(),trace=[];let route=null,turn=null,design=null,parsed=null,result=null;
 const instrument=(phase,base)=>({parseModel:async(...args)=>{
  const prior=X.current().meter?.calls||0;let payload;try{payload=JSON.parse(args[0]);}catch{payload={text:args[0]};}
  const wire=require('./privacy.cjs').payload({messages:require('./model.cjs').buildMessages(args[0],args[1],args[2]?.system||require('./model.cjs').SYSTEM)}).messages;
  const e={index:trace.length+1,phase,started_at:new Date().toISOString(),repair:args[1]?structuredClone(args[1]):null,payload,wire_messages_sha256:Store.sha(JSON.stringify(wire)),sent_repair:args[1]?.protocol==='catalog_design_v1'?JSON.parse(wire.at(-1).content):null,requests:[],valid_reply:false,injected:false};trace.push(e);onTrace(trace);
  const previousPhase=X.current().modelPhase;X.current().modelPhase=phase;
  try{const r=await base.parseModel(...args);e.injected=r.injected_test_candidate===true;e.decision=structuredClone(r.decision);e.metadata=r.metadata||null;e.valid_reply=!!r.decision;return r;}
  catch(error){e.failure={code:error.code||'MODEL_ERROR',network_code:error.network_code||null,message:error.message};throw error;}
  finally{X.current().modelPhase=previousPhase;e.requests=structuredClone((X.current().meter?.requests||[]).filter(r=>r.index>prior));e.finished_at=new Date().toISOString();onTrace(trace);}
 }});
 const details=()=>({turn_decision:turn,design_origin:design?.origin||null,model_stages:trace,model_calls:(X.current().meter?.calls||0)-before,elapsed_ms:Date.now()-start});
 try{
  turn=await require('../desktop/turn-decision.cjs').resolve(c.input,{mode:c.context.mode,messages:[]},instrument('semantic',semanticModel));route=turn.route||turn.actions.map(a=>a.kind).join('+');
  if(turn.routing_error)throw Object.assign(Error(turn.routing_error.message),{code:turn.routing_error.code,stage:'intent'});
  assert.equal(turn.actions.find(a=>a.kind==='new')?'new':turn.primary,c.expected_intent,'intent');
  if(c.expected_result==='answer_only')return {id:c.id,input:c.input,layer,status:'PASS',route,model_calls:(X.current().meter?.calls||0)-before,task_state:'ANSWERED',generated:false};
  design=await require('./design-request.cjs').prepare(c.input,{model:instrument('design',model)});
  if(c.expected_result==='capability_limit'){assert(design.question);return {id:c.id,input:c.input,layer,status:'PASS',route,model_calls:(X.current().meter?.calls||0)-before,task_state:'CAPABILITY_LIMIT',generated:false,reason:design.question};}
  assert(!design.question,design.question);parsed=design.decision?P.validateDecision(design.decision,design.request):await P.parse(design.request,{parser:(t,r)=>instrument('candidate_parse',model).parseModel(t,r,{system:P.SYSTEM})});assert.equal(parsed.decision,'ready',parsed.message);
  require('./design-request.cjs').audit(c.input,parsed.spec,{contract:design.requirement_contract});
  Object.assign(parsed,{input:design.request,user_request:c.input,design_proposal:design,requirement_contract:design.requirement_contract});
  result=A.generate(parsed,{outputRoot});if(!Store.pass(result.status))throw Object.assign(Error(result.message||'完整动作生成未通过'),{code:result.code||'GENERATION_REJECTED',details:result.details||null,stage:'generation'});const accepted=Store.inspect(outputRoot,result.run_id),oracle=independent(c,accepted);
  const row={id:c.id,input:c.input,layer,status:'PASS',route:route+' -> '+design.origin,...details(),task_state:'SUCCEEDED',candidate:design.decision?.patch||design.request,requirements:design.requirement_contract,provenance:accepted.record.plan_version.parameter_provenance,effective_spec:accepted.record.spec,artifact:{run_id:result.run_id,...oracle},check:result.status,generated:true};
  if(layer==='C')row.model_chain=verifyChain(c,row);return row;
 }catch(e){return {id:c.id,input:c.input,layer,status:'FAIL',route,...details(),task_state:'FAILED',failure_stage:e.stage||(!design?'design':!parsed?'candidate':'generation_or_artifact'),failure:{code:e.code||'ASSERTION',message:e.message,details:e.details||null},generated:false,candidate:design?.decision?.patch||null,...(result?.run_id?{unaccepted_artifact_run_id:result.run_id}:{} )};}
}
module.exports={suite,runCase,independent,curveBounds,verifyChain};
