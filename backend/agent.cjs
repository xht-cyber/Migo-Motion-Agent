'use strict';
const sequence=require('./sequence-agent.cjs'),parts=require('./parts-agent.cjs');
function usesParts(text){if(require('./instruction-reader.cjs').compile(text)||require('./parallel-request.cjs').compile(text))return true;return /\b(?:head|head_yaw|head_pitch|head_roll|head_lift|arms|left_arm|right_arm|W_LEFT|W_RIGHT|hold_current)\b|同时|一边.+一边|叉腰|揣.*(?:腰|手)|保持.{0,40}(?:直到|到.+结束|姿态|不动)|(?:左手|右手|头部|手臂|双手|双臂|部位).{0,12}(?:保持|延迟)|(?:左手|右手|左臂|右臂).{0,8}(?:挥摆|挥手)|沿用.{0,12}姿态|(?:头部|双臂|左臂|右臂|左手|右手|转头部位|俯仰部位|歪头部位|升降部位)[，,：:\s]*(?:使用|用)\s*(?:M0[1-8]|W_LEFT|W_RIGHT)/.test(text);}
const BUILD_ID=require('crypto').createHash('sha256').update(require('fs').readFileSync(require.resolve('./generation-repair.cjs'))).update(require('fs').readFileSync(require.resolve('./revision.cjs'))).update(require('fs').readFileSync(require.resolve('./revision-proof.cjs'))).update(sequence.BUILD_ID+parts.SYSTEM+require('fs').readFileSync(require.resolve('./parts-agent.cjs'))).digest('hex');
const agent={...sequence,BUILD_ID,VERSION:parts.VERSION,catalog:parts.catalog.map(c=>({...c,track_parts:c.provided_parts,provided_parts:sequence.catalog.find(s=>s.id===c.id)?.provided_parts||c.provided_parts})),poses:parts.poses,usesParts,
 parse:async(text,options)=>{
  if(require('./body-agent.cjs').requested(text,options))return require('./body-agent.cjs').parse(text,options);
  if(require("./trajectory-agent.cjs").requested(text))return require("./trajectory-agent.cjs").parse(text,options);
  const Design=require('./design-request.cjs'),R=require('./requirement-contract.cjs');
  const contract=typeof text==='string'?R.create(text):null;
  if(options===undefined&&contract&&(Design.rough(text)||contract.constraints.some(c=>['allowed_parts','fixed_parts','forbidden_motion','total_duration'].includes(c.kind)))){
   const d=await Design.prepare(text,{contract});if(d.question)return {decision:'unsupported',spec:null,message:d.question,requirement_contract:contract,design_proposal:d};
   const parsed=d.decision?parts.validateDecision(d.decision,d.request):await parts.parse(d.request);
   if(parsed.spec)Design.audit(text,parsed.spec,{contract});
   return {...parsed,input:d.request,user_request:text,requirement_contract:contract,design_proposal:d,parser:{provider:d.origin,model_calls:require('./execution-context.cjs').current().meter?.calls||0},notes:[...(parsed.notes||[]),...d.assumptions]};
  }
  const d=options===undefined?Design.defaults(text):null;if(d){const parsed=await parts.parse(d.request);return{...parsed,user_request:text,design_proposal:{...d,original_request:text,origin:'designer_defaults'},notes:[...(parsed.notes||[]),...d.assumptions]};}
  return usesParts(text)?parts.parse(text,options):sequence.parse(text,options);
 },
 generate:(parsed,options)=>parsed.spec?.schema_version==='0.4.0'?require('./trajectory-agent.cjs').generate(parsed,options):parsed.spec?.schema_version==='0.3.0'?parts.generate(parsed,options):sequence.generate(parsed,options),
 mentions:text=>[...sequence.mentions(text),...parts.catalog.filter(s=>s.id.startsWith('W_')).flatMap(s=>s.aliases.filter(a=>text.includes(a)).map(a=>({source:s.id,start:text.indexOf(a),end:text.indexOf(a)+a.length,quote:a}))),...parts.poses.filter(p=>text.includes(p.name)).map(p=>({source:p.id,start:text.indexOf(p.name),end:text.indexOf(p.name)+p.name.length,quote:p.name}))],
};
module.exports=agent;
if(require.main===module)(async()=>{try{const parsed=await agent.parse(process.argv[2]);const r=process.argv.includes('--parse-only')||parsed.decision!=='ready'?parsed:agent.generate(parsed);console.log(JSON.stringify(r,(k,v)=>k==='preview'?undefined:v,2));}catch(e){console.error(JSON.stringify({status:'ERROR',code:e.code||'ERROR',message:require('./model.cjs').redact(e.message)},null,2));process.exitCode=1;}})();
