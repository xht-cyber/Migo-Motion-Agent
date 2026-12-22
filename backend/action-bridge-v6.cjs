'use strict';
const Old=require('./action-bridge-v5.cjs'),Op=require('./action-operation.cjs'),Eye=require('./action-eye-replacement.cjs'),V=require('./plan-version.cjs');
function normalize(input,raw,schema,options){const replacement=Eye.capture(input,raw,Op.basis(options?.parent));if(!replacement)return Old.normalize(input,raw,schema,options);
 const c=structuredClone(raw);c.eyes=[];const n=Old.normalize(input,c,schema,options);n.candidate.eyes=structuredClone(replacement.after);n.evidence.input_sha256=V.hash(raw);n.evidence.output_sha256=V.hash(n.candidate);n.evidence.eye_replacement=replacement;n.evidence.changes.push({rule:Eye.VERSION,from_path:'plan.eyes',to_path:'tool.eye_replacement',before:structuredClone(raw.eyes),after:replacement,origin:'user_explicit',reason:replacement.reason});return n;
}
module.exports={...Old,normalize};
