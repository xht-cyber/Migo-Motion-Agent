'use strict';
const V=require('./plan-version.cjs'),IR=require('./request-ir.cjs');
const VERSION='explicit-whole-eye-replacement-1';
function capture(input,raw,basis){
 if(raw?.operation!=='modify'||!basis||!/(?:只|仅).*眼部.*(?:改为|换成)|眼部(?:全部|整体).*(?:改|换)/.test(input))return null;
 if(!Array.isArray(raw.eyes)||raw.eyes.length!==1||raw.eye_edits?.length)return null;
 const e=raw.eyes[0];if(e.kind!=='blink'||e.stage_ordinal<1||!['start','arrival','body_start','end'].includes(e.event))return null;
 const q=IR.span(e.source,input).quote,count=q.match(/([一二两三四五六七八九十\d]+)次/);if(!count||e.cycles!==IR.number(count[1]))return null;
 require('./action-eye-target.cjs').assertTarget(q,e.eyes);
 if(!/(?:左|右)眼.*(?:保持)?睁开/.test(input)||!['left','right'].includes(e.eyes))return null;
 if(e.eyes==='left'&&!/右眼.*(?:保持)?睁开/.test(input)||e.eyes==='right'&&!/左眼.*(?:保持)?睁开/.test(input))return null;
 return{version:VERSION,parent_version_id:basis.version_id,before:structuredClone(basis.eyes),after:[structuredClone(e)],source:{quote:input,start:0},reason:'Explicit whole-eye replacement; no existing blink was assumed or fabricated',parent_body_sha256:basis.body_sha256};
}
function verify(d,parent){const r=capture(d.original_input,d.proposal,require('./action-operation.cjs').basis(parent));if(!r||V.hash(r)!==V.hash(d.eye_replacement)||V.hash(r.after)!==V.hash(d.eye_semantics))throw Object.assign(Error('完整眼部替换与原话、真实父版或实际结果不一致'),{code:'ORCH_PRESERVATION'});return r;}
module.exports={VERSION,capture,verify};
