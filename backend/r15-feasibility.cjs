'use strict';
// Suggestions only. A model must adopt the changed design, and the normal
// source binding, full compilation and independent review still run afterwards.
const V=require('./plan-version.cjs'),X=require('./execution-context.cjs');
const VERSION='r15-constrained-feasibility-2',clone=structuredClone;
function related(p,t){return(p.semantic_contract?.requirements||[]).filter(r=>!(r.tasks?.length)||r.tasks.some(n=>[t.id,t.name,t.group_name].includes(n))).filter(r=>!r.parts?.length||r.parts.includes(t.part));}
function adjustable(p,t,field,acceptance){const scope=p.semantic_contract?.edit_scope;if(scope?.body==='preserve')return false;if(scope?.body==='selected'&&scope.task_ids?.length&&!scope.task_ids.some(n=>[t.id,t.name,t.group_name].includes(n)))return false;if(t.source?.kind==='inherited'&&!p.changes?.some(c=>c.task===t.id&&[field,'added','replaced'].includes(c.field)))return false;
 const proof=t.fields?.[field];if(proof&&['user_explicit','inherited','contract_bound_design_time'].includes(proof.kind))return false;const rs=[...related(p,t).filter(r=>['user_explicit','inherited'].includes(r.origin)),...(acceptance?.requirements||[]).filter(r=>!r.parts?.length||r.parts.includes(t.part))];
 if(field==='cycles'&&rs.some(r=>['cycles','cycles_delta'].includes(r.predicate)))return false;
 if(field==='pose'&&rs.some(r=>r.predicate==='target'))return false;
 if(field==='duration_s'&&(p.ledger?.total_s||rs.some(r=>['moving_duration','continues_after','continuous_motion','starts_at','ends_at','before','parallel','hold','total_duration'].includes(r.predicate))))return false;
 return true;
}
function change(p,t,field,value){const q=clone(p),n=q.tasks.find(x=>x.id===t.id),before=clone(n[field]);n[field]=clone(value);if(n.fields?.[field])n.fields[field]={...n.fields[field],kind:'system_design',value:clone(value)};const delta={task_id:t.id,task_name:t.name,field,before,after:clone(value),user_locked:false};q.tool_search_candidate={version:VERSION,input_sha256:p.sha256,changes:[delta]};q.sha256=V.hash(V.content(q));return{prepared:q,changes:[delta]};}
function candidateSet(p,maxCandidates=12,acceptance,dynamics){const list=[],push=x=>{if(list.length<maxCandidates)list.push(x);};
 // Start with the track named by the numeric failure. Each suggestion still
 // needs a full compile, so changing a dependent event cannot break a lock.
 const affected=(p.tasks||[]).filter(t=>'track_'+t.part===dynamics?.interval?.track_id&&
  t.duration_s&&adjustable(p,t,'duration_s',acceptance));
 for(const t of affected)for(const factor of [1.125,1.3])push(change(p,t,'duration_s',t.duration_s*factor));
 // These are explicit design suggestions for the model, not authorization for
 // the compiler to scale time silently. Keep tools, poses and cycles first.
 for(const factor of [1.3,1.7,2.2,3]){const q=clone(p),changes=[];for(const t of q.tasks||[]){const original=p.tasks.find(x=>x.id===t.id);if(!t.duration_s||!adjustable(p,original,'duration_s',acceptance))continue;const before=t.duration_s;t.duration_s*=factor;if(t.fields?.duration_s)t.fields.duration_s={...t.fields.duration_s,kind:'system_design',value:t.duration_s};changes.push({task_id:t.id,task_name:t.name,field:'duration_s',before,after:t.duration_s,user_locked:false});}if(changes.length){q.tool_search_candidate={version:VERSION,input_sha256:p.sha256,changes};q.sha256=V.hash(V.content(q));push({prepared:q,changes});}}
 for(const t of p.tasks||[]){if(!['oscillate','move','sequence'].includes(t.tool))continue;
  if(t.tool==='oscillate'&&adjustable(p,t,'cycles',acceptance))for(const n of [...new Set([Math.max(1,Math.min(12,t.cycles-1)),1])])if(n!==t.cycles)push(change(p,t,'cycles',n));
  if(t.tool==='oscillate'&&t.excursion&&adjustable(p,t,'excursion',acceptance))for(const factor of [.75,.5,.3])push(change(p,t,'excursion',Object.fromEntries(Object.entries(t.excursion).map(([a,v])=>[a,v*factor]))));
  if(t.duration_s&&adjustable(p,t,'duration_s',acceptance))for(const factor of [1.3,1.7,2.2])push(change(p,t,'duration_s',t.duration_s*factor));
 }
 // Combined bounded oscillator redesign is useful for a locked short motion
 // window: reduce only unlocked cycles/excursion, never extend that window.
 for(const factor of [.6,.35]){if(list.length>=maxCandidates)break;const q=clone(p),changes=[];for(const t of q.tasks||[]){const original=p.tasks.find(x=>x.id===t.id);if(t.tool!=='oscillate')continue;for(const field of ['cycles','excursion']){if(!adjustable(p,original,field,acceptance))continue;const before=clone(t[field]);if(field==='cycles')t.cycles=Math.max(1,Math.min(12,t.cycles-1));else if(t.excursion)t.excursion=Object.fromEntries(Object.entries(t.excursion).map(([a,v])=>[a,v*factor]));if(V.hash(before??null)!==V.hash(t[field]??null))changes.push({task_id:t.id,task_name:t.name,field,before,after:clone(t[field]),user_locked:false});}}if(changes.length){q.tool_search_candidate={version:VERSION,input_sha256:p.sha256,changes};q.sha256=V.hash(V.content(q));push({prepared:q,changes});}}
 return list;
}
function search(p,parent,{maxCandidates=12,compile,acceptance,dynamics}={}){const diagnostics=p.measurement_policy==='r15-measurement-2'?require('./r15-measurement.cjs').diagnostics(p.semantic_contract.requirements,{eventPolicy:p.event_policy,...require('./r15-measurement.cjs').headDirectionOptions(p)}):[];if(diagnostics.length)return{status:'MEASUREMENT_INTERFACE_REQUIRES_REPAIR',version:VERSION,published:false,model_adoption_required:true,evaluations:0,trials:[],diagnostics};const limit=Math.min(24,Math.max(1,Math.floor(maxCandidates)||12)),trials=[],compiler=compile||require('./r15-execute.cjs').compile;let checked=0;for(const c of candidateSet(p,limit,acceptance,dynamics)){X.check();checked++;try{const x=compiler(c.prepared,parent);trials.push({candidate:checked,changes:c.changes,status:'FULL_CURVE_CHECK_PASS',duration_s:x.facts?.duration_s,mechanical:x.audit?.mechanical,actual_rows:x.audit?.rows});return{status:'FEASIBLE_DESIGN_SUGGESTION',version:VERSION,model_adoption_required:true,published:false,input_sha256:p.sha256,candidate:c.prepared,changes:c.changes,actual_evidence:{facts:x.facts,audit:x.audit,body_sha256:V.hash(x.body.built.motion),eye_sha256:V.hash(x.eye.built.motion)},evaluations:checked,trials,scope:'Bounded software trajectory search; unchanged intent requirements and full numeric/semantic audit. No hardware feasibility claim.'};}catch(e){if(['CANCELLED','JOB_TIMEOUT'].includes(e.code))throw e;trials.push({candidate:checked,changes:c.changes,status:'REJECTED',code:e.code,message:e.message,details:e.details});}}
 return{status:'NO_FEASIBLE_DESIGN_IN_BOUNDED_SEARCH',version:VERSION,model_adoption_required:true,published:false,input_sha256:p.sha256,evaluations:checked,trials,scope:'A bounded search failure is not proof of robot impossibility; redesign or explain the remaining conflict.'};}
module.exports={VERSION,adjustable,candidateSet,search};
