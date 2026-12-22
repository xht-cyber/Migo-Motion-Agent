'use strict';

const POLICY='r15-waist-region-solver-1';
const GUIDE='Express a hand going to the waist side with an in_region requirement (region:"waist_side", one arm, tasks:[the task name]) and a task with tool:"region", region:"waist_side" and no pose. The existing rig solver computes and checks the actual target. A destination statement is an arrival check by default. An explicit time/hold constraint stays in force. When this task starts a unique continuation and the user requires a joint standby return, omit a free approach duration: the planner fits it to that continuation window. Never guess a joint pose for a known waist-side target.';
const arms=new Set(['left_arm','right_arm']);
const targetTools=new Set(['move','region','sequence','oscillate']);
const usesTask=(r,t)=>r.tasks?.length?r.tasks.includes(t.name):r.parts.includes(t.part);
const Events=require('./r15-events.cjs'),V=require('./plan-version.cjs');

function bindTargets(candidate,normalization,{returnStartPolicy=null}={}){
 const requirements=candidate.intent_contract.requirements,tasks=candidate.tasks||[];
 const eventBinding=returnStartPolicy===Events.RETURN_START_POLICY;
 if(eventBinding)for(const t of tasks.filter(t=>t.tool==='region'&&t.region==='waist_side'&&arms.has(t.part))){
  if(tasks.filter(other=>other.name===t.name).length!==1)continue;
  if(requirements.some(r=>r.predicate==='in_region'&&r.region==='waist_side'&&r.parts.includes(t.part)&&usesTask(r,t)))continue;
  const prefix='solver_arrival_'+V.hash([t.name,t.part]).slice(0,10);
  let id=prefix;
  for(let i=2;requirements.some(r=>r.id===id);i++)id=prefix+'_'+i;
  const arrival={task:t.name,event:'arrival'};
  const measurement={id,origin:'system_design',predicate:'in_region',region:'waist_side',space:'hand_fk',parts:[t.part],tasks:[t.name],
   scope:{kind:'interval',from:{...arrival},to:{...arrival}},quote:t.quote,source_turn_id:t.source_turn_id};
  requirements.push(measurement);
  normalization.push({rule:'r15-waist-solver-arrival-evidence-1',task:t.name,requirement_id:id,
   reason:'Verify the solver’s declared physical destination from the actual arrival curve.'});
 }
 for(const r of requirements){
  if(r.predicate!=='in_region'||r.region!=='waist_side'||r.parts.length!==1||!arms.has(r.parts[0])||r.origin==='inherited')continue;
  if(r.tasks?.length>1)continue;
  const candidates=tasks.filter(t=>t.part===r.parts[0]&&targetTools.has(t.tool)&&usesTask(r,t));
  if(candidates.length!==1)continue;
  const [t]=candidates;
  if(t.tool==='move'){
   if(t.points||t.excursion||t.cycles||t.region||requirements.some(req=>req.predicate==='target'&&usesTask(req,t)))continue;
   const before={tool:t.tool,pose:t.pose||null};
   t.tool='region';t.region='waist_side';delete t.pose;
   normalization.push({rule:POLICY,task:t.name,requirement_id:r.id,before,after:{tool:'region',region:t.region},
    reason:'Use the existing waist-side solver for the typed physical destination. Replace only the candidate joint guess.'});
  }
  if(t.tool==='region'&&t.region==='waist_side'&&r.scope===undefined){
   const event={task:t.name,event:'arrival'};
   r.scope={kind:'interval',from:{...event},to:{...event}};
   normalization.push({rule:'r15-waist-arrival-scope-1',task:t.name,requirement_id:r.id,before:null,
    after:structuredClone(r.scope),reason:'Measure actual hand FK at the declared destination arrival.'});
  }
 }
 if(candidate.end!=='standby')return;
 for(const t of tasks.filter(t=>t.tool==='region'&&t.region==='waist_side'&&t.duration_s===undefined&&!t.cycles&&!t.hold_s)){
  if(requirements.some(r=>['moving_duration','ends_at','hold'].includes(r.predicate)&&usesTask(r,t)))continue;
  const continuations=tasks.filter(n=>n.tool==='continue'&&n.part!==t.part&&n.start?.after===t.name&&
   ['start','motion_start'].includes(n.start.event)&&!n.start.offset_s&&Number.isFinite(n.duration_s)&&n.duration_s>0);
  if(continuations.length!==1)continue;
  const [next]=continuations;
  const continued=requirements.filter(r=>eventBinding?Events.continuationMatches(r,next,tasks):r.predicate==='continues_after'&&r.parts.length===1&&r.parts[0]===next.part&&
   r.unit==='seconds'&&r.value===next.duration_s&&r.scope?.from?.task===next.name&&r.scope?.from?.event==='continue_start'&&
   r.scope?.to?.task===next.name&&r.scope?.to?.event==='continue_end'&&!r.scope.from.offset_s&&!r.scope.to.offset_s);
  const together=requirements.filter(r=>r.predicate==='return_together'&&r.parts.includes(t.part)&&r.parts.includes(next.part));
  if(continued.length!==1||together.length!==1)continue;
  t.duration_s=next.duration_s;
  normalization.push({rule:'r15-waist-fit-to-continuation-1',task:t.name,before:null,after:t.duration_s,
   requirement_ids:[continued[0].id,together[0].id],trigger_task:t.name,continuation_task:next.name,
   reason:'Use the already declared continuation window as the simultaneous approach time.'});
 }
}

module.exports={POLICY,GUIDE,bindTargets};
