'use strict';
// Completed real development operations are evidence, never synthetic new Jobs.
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),Q=require('./r13-budget.cjs'),A=require('./artifact-store.cjs'),B=require('./evaluation-baseline.cjs');
function verify(spec,{current=false}={}){
 assert.equal(spec.schema,'r13-completed-development-1');assert.equal(spec.canonical_file,Q.FILE);assert.equal(Q.sha(spec.canonical_snapshot),spec.canonical_sha256);
 const old=Q.read(spec.canonical_snapshot),now=Q.read(Q.FILE);assert.equal(Q.open(now).length,0);assert.deepEqual(now.history.slice(0,old.history.length),old.history);assert(now.attempts>=old.attempts);if(current)assert.equal(Q.sha(Q.FILE),spec.canonical_sha256,'Canonical changed since continuation preparation');
 const expected=require('../tests/r13-product-fixture.cjs').rows.filter(x=>!x.fixture_fault).map(x=>x.key),seen=new Set(),rows=[];
 assert.equal(spec.operations.length,expected.length);
 for(const op of spec.operations){assert(expected.includes(op.key)&&!seen.has(op.key));seen.add(op.key);for(const file of op.evidence)assert.equal(Q.sha(file.file),file.sha256,'Historical development evidence changed');
  const batch=path.resolve(op.batch),r=Q.read(path.join(batch,'results.json')).rows.find(r=>r.key===op.key),f=Q.read(path.join(batch,'frozen.json')),e=Q.read(path.join(batch,'execution.json')),t=Q.read(path.join(batch,'batch-terminal.json'));
  assert.equal(r?.status,'PASS');assert.equal(r.version_id,op.version_id);assert.equal(Q.sha(path.join(batch,'frozen.json')),e.frozen_sha256);assert.deepEqual(t.open,[]);assert(old.history.some(h=>h.event==='r13_batch_finished'&&h.batch===batch));
  const requests=old.history.filter(h=>h.event==='model_request_attempt'&&h.batch===batch&&h.job_id===r.job_id);assert(requests.length);for(const h of requests){assert.equal(h.baseline_sha256,f.baseline_sha256);assert.equal(old.history.find(x=>x.event==='model_request_outcome'&&x.attempt_id===h.id)?.http_status,200);assert(old.history.some(x=>x.event==='r13_model_reply'&&x.attempt_id===h.id));}
  const a=A.inspect(path.join(batch,'product-data/results'),r.run_id),source=Q.read(path.join(a.dir,'r12-source.json'));assert(source.real_model&&!source.evidence.fixture);assert.equal(a.record.plan_version.version_id,r.version_id);assert.equal(a.record.plan_version.parent_version_id,r.parent_version_id);assert.equal(a.record.output_sha256,r.body_sha256);assert.equal(Q.sha(path.join(batch,r.key+'.migo-eye.zip')),r.download_sha256);assert.equal(B.sha(a.read('combination.migo-eye.zip')),r.download_sha256);assert(r.restarted_and_reloaded);
  rows.push({key:r.key,run_id:r.run_id,version_id:r.version_id,parent_version_id:r.parent_version_id,executed_source:f.baseline_sha256,requests:requests.length});
 }
 assert.deepEqual([...seen].sort(),expected.sort());return{pass:true,schema:spec.schema,operations:rows,model_calls:0,historical_sources_preserved:true};
}
module.exports={verify};
