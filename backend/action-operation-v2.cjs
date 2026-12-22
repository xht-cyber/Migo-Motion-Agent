'use strict';
// Reconcile result suggestions against a verified parent before legacy strict patch validation.
const Old=require('./action-operation.cjs'),D=require('./body-protocol.cjs'),IR=require('./request-ir.cjs'),V=require('./plan-version.cjs');
const VERSION='action-operation-adapter-2',copy=structuredClone,span=(s,t)=>{try{return IR.span(s,t);}catch{return null;}},semantic=e=>Object.fromEntries(['kind','stage_ordinal','event','eyes','cycles','direction'].filter(k=>e[k]!==undefined).map(k=>[k,e[k]]));
function normalize(input,raw,schema,options={}){const c=copy(raw),changes=[],b=Old.basis(options.parent),record=(rule,before,after,proof)=>changes.push({rule,from_path:'plan.eyes/eye_edits',to_path:'plan.eye_edits',before,after,origin:'system_derived',reason:rule,proof});
 if(c?.operation==='modify'&&b&&Array.isArray(c.eyes)&&c.eyes.length&&Array.isArray(c.eye_edits)){
  const original={eyes:copy(c.eyes),eye_edits:copy(c.eye_edits)},mapped=[],inherited=[],patches=[];let valid=true;
  for(const e of c.eyes){if(D.diagnose(e,schema.properties.eyes.items).length){valid=false;break;}const matches=b.eyes.filter(a=>a.kind===e.kind&&a.stage_ordinal===e.stage_ordinal&&a.event===e.event);if(matches.length!==1){valid=false;break;}const a=matches[0],same=V.hash(semantic(e))===V.hash(semantic(a)),current=span(e.source,input),prior=span(e.source,options.parent.orchestration.original_input);if(!current&&!(same&&prior&&e.source.quote===a.source.quote)){valid=false;break;}if(!current)inherited.push({id:a.id,source:copy(e.source),parent_version:b.version_id});mapped.push({a,e});}
  if(mapped.length!==b.eyes.length||new Set(mapped.map(x=>x.a.id)).size!==b.eyes.length)valid=false;
  const count=input.match(/([一二两三四五六七八九十\d]+)次/),side=input.match(/(?:只(?:把|让)?(?:眼部改为)?|改为)(左|右)眼/),blinks=b.eyes.filter(a=>a.kind==='blink'),explicit=count&&side&&blinks.length===1?{id:blinks[0].id,eyes:side[1]==='左'?'left':'right',cycles:IR.number(count[1])}:null;
  for(const p of c.eye_edits){const a=b.eyes.find(x=>x.id===p?.id);if(!a||!span(p.source,input)){valid=false;break;}if(p.field==='kind'&&p.value===a.kind&&Object.keys(p).every(k=>['id','field','value','source'].includes(k))){continue;}
   if(p.field==='kind'&&p.value==='delete'&&explicit?.id===a.id&&mapped.some(x=>x.a.id===a.id&&x.e.eyes===explicit.eyes&&x.e.cycles===explicit.cycles)&&Object.keys(p).every(k=>['id','field','value','source'].includes(k))){continue;}
   if(D.diagnose(p,schema.properties.eye_edits.items).length){valid=false;break;}patches.push(copy(p));}
  if(valid){const expected=copy(b.eyes);for(const p of patches)expected.find(a=>a.id===p.id)[p.field]=p.value;
   for(const {a,e}of mapped)for(const field of ['eyes','cycles','direction'])if(e[field]!==undefined&&e[field]!==a[field]&&!patches.some(p=>p.id===a.id&&p.field===field)){patches.push({id:a.id,field,value:e[field],source:copy(e.source)});expected.find(x=>x.id===a.id)[field]=e[field];}
   if(explicit){for(const field of ['eyes','cycles']){const x=patches.find(p=>p.id===explicit.id&&p.field===field);if(x)x.value=explicit[field];else if(b.eyes.find(x=>x.id===explicit.id)[field]!==explicit[field])patches.push({id:explicit.id,field,value:explicit[field],source:{quote:input,start:0}});expected.find(a=>a.id===explicit.id)[field]=explicit[field];}}
   // Nothing other than explicitly editable values may differ; no inferred task deletion.
   const equals=mapped.every(({a,e})=>V.hash(semantic(e))===V.hash(semantic(expected.find(x=>x.id===a.id))));
   if(equals){record('verified-eye-result-reconciled-to-patches-2',original,copy(patches),{parent_version:b.version_id,parent_eye_sha256:V.hash(b.eyes),inherited_sources:inherited,unique_event_mapping:mapped.map(x=>({suggested_id:x.e.id,retained_id:x.a.id})),no_user_task_removed:true,semantic_result_sha256:V.hash(expected)});c.eyes=[];c.eye_edits=patches;
    const resolved=(c.unresolved||[]).filter(u=>span(u.source,input)&&/ID|身份|重命名/.test(u.reason||'')&&b.eyes.some(e=>(u.reason||'').includes(e.id)));
    if(resolved.length){c.unresolved=c.unresolved.filter(u=>!resolved.includes(u));changes.push({rule:'parent-event-identity-question-resolved-1',from_path:'plan.unresolved',to_path:'normalization.resolved_internal_questions',before:copy(resolved),after:{answer:'Keep verified parent event IDs; suggested result is not an additional event',parent_version:b.version_id},origin:'confirmed_inheritance',reason:'Parent-backed unique result/patch identity has already been checked'});if(!c.unresolved.length&&/ID|身份|重命名/.test(c.question||'')){changes.push({rule:'answered-internal-identity-question-1',from_path:'plan.question',to_path:'normalization.resolved_internal_questions',before:c.question,after:{answer:'Use existing verified parent IDs'},origin:'confirmed_inheritance',reason:'No user decision remains'});delete c.question;}}
   }
  }
 }
 const out=Old.normalize(input,c,schema,options);return{...out,changes:[...changes,...out.changes]};
}
function finish(d,parent,n){const out=Old.finish(d,parent,n);if(out.request_ir.operation==='modify'){out.semantic_derivation.bridge_version='action-semantic-bridge-5';out.operation_plan.version=VERSION;}return out;}
module.exports={VERSION,basis:Old.basis,normalize,finish};
