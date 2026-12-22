'use strict';

const G=require('./runtime-v04/generated.cjs');
const {R}=require('./runtime-v04/core.cjs');
const {sha}=require('./evaluation-baseline.cjs');
const {fail}=require('./r15-contract.cjs');
const RULE='r15-eye-static-tail-1';
const fixed=new Set(['preserve_duration','total_duration']);

function allowed(plan){
 return require('./r15-draft-interface.cjs').usesEyeTail(plan.draft_interface_policy)&&plan.eye_only&&
  !plan.ledger.total_s&&!plan.semantic_contract.edit_scope.preserve_duration&&
  !plan.semantic_contract.requirements.some(r=>r.origin!=='system_design'&&fixed.has(r.predicate));
}

function measure(parent,motion){
 const before=parent.motion.Meta.Duration,after=motion.Meta.Duration;
 const channels=parent.motion.Curves.map((old,index)=>{
  const curve=motion.Curves[index],n=old.Segments.length;
  const prefix=curve?.Id===old.Id&&curve.Target===old.Target&&old.Segments.every((v,i)=>v===curve.Segments[i]);
  const staticTail=prefix&&curve.Segments.length===n+3&&
   curve.Segments[n]===0&&curve.Segments[n+1]===after&&curve.Segments[n+2]===old.Segments.at(-1);
  return {id:old.Id,prefix_exact:!!prefix,terminal_hold:!!staticTail};
 });
 return {rule:RULE,pass:after>before&&motion.Curves.length===channels.length&&
  parent.motion.Meta.Fps===motion.Meta.Fps&&motion.Meta.Loop===false&&channels.every(c=>c.terminal_hold),
  parent_body_sha256:parent.record.output_sha256,before_s:before,after_s:after,channels};
}

function append(plan,parent,body,end,rule=RULE){
 const b=body.built;
 const motion=structuredClone(b.motion),from=motion.Meta.Duration;
 motion.Meta.Duration=end;
 const holds=motion.Curves.map(c=>{
  const value=c.Segments.at(-1);
  c.Segments.push(0,end,value);
  return {id:c.Id,start_s:from,end_s:end,value,kind:rule};
 });
 R.recount(motion);
 const json=JSON.stringify(motion,null,2)+'\n';
 const evidence=measure(parent,JSON.parse(json));
 if(rule!==RULE){
  evidence.rule=rule;
  evidence.body_reference_sha256=evidence.parent_body_sha256;
  delete evidence.parent_body_sha256;
 }
 if(!evidence.pass||motion.Meta.TotalSegmentCount>G.policy.max_segments||Buffer.byteLength(json)>G.policy.max_output_bytes)
  fail('EYE_WINDOW','无法在原身体曲线后追加合规静止段',{proof:evidence});
 const compiledPlan={...b.plan,expected_duration_s:end,actual_duration_s:end,holds:[...b.plan.holds,...holds],
  new_intervals:[...b.plan.new_intervals,...holds.map(({value,...interval})=>interval)],
  automatic_adjustments:[...b.plan.automatic_adjustments,evidence]};
 const checks=G.reviewSerialized(motion,compiledPlan,{dynamicsPolicy:plan.software_dynamics_policy});
 const warnings=[...checks.referenceWarnings.map(x=>({kind:'dynamic_reference',...x})),
  ...checks.sourceWarnings.map(x=>({kind:'inherited_source_derivative',...x}))];
 const report={...b.report,status:warnings.length?'PASS_WITH_WARNINGS':'PASS',output_sha256:sha(json),
  curve_content_sha256:sha(JSON.stringify({Meta:motion.Meta,Curves:motion.Curves})),
  plan_sha256:sha(JSON.stringify(compiledPlan)),checks,warnings};
 if(Buffer.byteLength(JSON.stringify(compiledPlan))>G.policy.max_plan_bytes||Buffer.byteLength(JSON.stringify(report))>G.policy.max_check_bytes)
  fail('EYE_WINDOW','追加静止段后超出软件动作大小上限');
 return {...body,body_completed_s:body.body_completed_s??from,adjustments:[...body.adjustments,evidence],
  built:{...b,motion,json,plan:compiledPlan,report}};
}

module.exports={RULE,allowed,measure,append};
