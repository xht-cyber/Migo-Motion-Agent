'use strict';
const K=require('../public/preview-assets/body-kinematics.js'),S=require('./body-solver.cjs'),X=require('./execution-context.cjs'),G=require('./runtime-v04/generated.cjs'),Core=require('./runtime-v04/core.cjs'),V=require('./plan-version.cjs'),Feas=require('./r15-feasibility.cjs');
const Identity=require('./r15-tool-identity.cjs'),RegionSolver=require('./generated-solver.cjs');
const Shapes=require('./r15-action-shapes.cjs');
const {arms:PARTS,directions:DIRECTIONS,regions:REGIONS}=Shapes;
const REGION_COMPILATION_POLICY='r15-region-compilation-1';
const directionAxis=direction=>['up','down'].includes(direction)?1:['forward','backward'].includes(direction)?2:0;
const directionSign=(part,direction)=>['up','forward'].includes(direction)?1:['down','backward'].includes(direction)?-1:
 (part==='left_arm'?1:-1)*(direction==='inward'?-1:1);
const DEFINITIONS=Object.freeze({
 capabilities:{description:'Read available software tools and known hardware validation boundaries',arguments:{}},
 describe_draft:{description:'Read the currently supported draft schema; not an action generator',arguments:{}},
 geometry:{description:'Specify one region or one or two orthogonal directions for one arm. Without a draft, return endpoint evidence. With a draft, seek matching directions or check a region on the full compiled curves.',arguments:{part:PARTS.join('|'),direction:DIRECTIONS.join('|'),secondary_direction:'optional physical direction on a different axis',region:REGIONS.join('|'),task:'optional unique task ID/name',draft:'optional draft action; for a region use tool:region with the same region and no pose'}},
 compile_draft:{description:'Compile and measure a draft without publishing. An optional checked region candidate must belong to this exact draft and context.',arguments:{draft:'draft action',candidate_id:'optional compiled region candidate_id from geometry'}},
 swing_peak_pose:{description:'Propose edits for specified extrema of a selected arm swing. Omit region to correct extra entry or closure swings while keeping peak poses.',arguments:{tasks:'one or two unique existing swing task IDs',region:'optional '+REGIONS.join('|'),extremum:'upper or lower',max_distance_m:'optional distance to selected region in metres, zero means inside'}},
 feasibility:{description:'Search only unlocked design variables against the full compiler and semantic checks, returning model-adoption suggestions',arguments:{max_candidates:'integer 1..24, default12'}}
});
function toolError(message,details){return Object.assign(Error(message),{code:'R15_TOOL',details});}
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
function validate(name,args){
 const spec=Object.hasOwn(DEFINITIONS,name)?DEFINITIONS[name]:null;
 if(!spec)throw toolError('Unknown dialogue tool',{field:'name',actual:name,allowed:Object.keys(DEFINITIONS)});
 const issue=(field,expected,actual)=>{throw toolError('Tool arguments do not match the declared interface',{tool:name,field:'arguments'+(field?'.'+field:''),expected,actual:actual??null});};
 if(!object(args))issue(null,'object',args);
 for(const key of Object.keys(args))if(!Object.hasOwn(spec.arguments,key))issue(key,Object.keys(spec.arguments),args[key]);
 if(name==='geometry'){
  if(!PARTS.includes(args.part))issue('part',PARTS,args.part);
  if(Object.hasOwn(args,'direction')===Object.hasOwn(args,'region'))issue('target','exactly one of direction or region',{direction:args.direction,region:args.region});
  if(Object.hasOwn(args,'direction')&&!DIRECTIONS.includes(args.direction))issue('direction',DIRECTIONS,args.direction);
  if(Object.hasOwn(args,'secondary_direction')&&(!DIRECTIONS.includes(args.secondary_direction)||!args.direction||directionAxis(args.secondary_direction)===directionAxis(args.direction)))
   issue('secondary_direction','a supported direction on a different axis, supplied with direction',args.secondary_direction);
  if(Object.hasOwn(args,'region')&&!REGIONS.includes(args.region))issue('region',REGIONS,args.region);
  if(Object.hasOwn(args,'task')&&(typeof args.task!=='string'||!args.task.trim()))issue('task','non-empty task ID or name',args.task);
 }
 if(name==='swing_peak_pose'){
  if(!Array.isArray(args.tasks)||args.tasks.length<1||args.tasks.length>2||
     new Set(args.tasks).size!==args.tasks.length||args.tasks.some(x=>typeof x!=='string'||!x.trim()))
   issue('tasks','one or two unique existing swing task IDs',args.tasks);
  if(args.region!==undefined&&!REGIONS.includes(args.region))issue('region',REGIONS,args.region);
  if(!['upper','lower'].includes(args.extremum))issue('extremum',['upper','lower'],args.extremum);
  if(args.max_distance_m!==undefined&&(!args.region||!Number.isFinite(args.max_distance_m)||args.max_distance_m<0))
   issue('max_distance_m','non-negative finite distance in metres for a selected region',args.max_distance_m);
 }
 if((name==='compile_draft'||Object.hasOwn(args,'draft'))&&!object(args.draft))issue('draft','draft action object',args.draft);
 if(Object.hasOwn(args,'candidate_id')&&(typeof args.candidate_id!=='string'||!/^[a-f0-9]{64}$/.test(args.candidate_id)))issue('candidate_id','checked region candidate handle',args.candidate_id);
 if(Object.hasOwn(args,'max_candidates')&&(!Number.isInteger(args.max_candidates)||args.max_candidates<1||args.max_candidates>24))issue('max_candidates','integer 1..24',args.max_candidates);
}
function chosenTask(a,p){
 if(!p?.tasks?.length)return null;
 const possible=p.tasks.filter(t=>t.part===a.part);
 const matches=possible.filter(t=>a.task===undefined||[t.id,t.name,t.group_name].includes(a.task));
 const choices=tasks=>tasks.map(t=>({id:t.id,name:t.name,tool:t.tool,start:t.start||{at_s:0}}));
 if(matches.length!==1)throw toolError('Geometry needs one real task to establish its start state',{
  field:'arguments.task',part:a.part,task:a.task,matching_tasks:choices(matches),available_tasks:choices(possible),
  allowed_action:'Choose the actual task being repaired by its ID from available_tasks. A group name is only valid if it identifies one track for the requested part.'
 });
 return matches[0];
}
function curveState(motion,time){if(!motion||!Number.isFinite(time)||time<0||time>motion.Meta.Duration+1e-7)throw toolError('The actual curve start time is unavailable',{time_s:time});const models=Core.M.prepareMotion(motion,Core.config,{mode:'raw'}).models;return Object.fromEntries(models.map(m=>[m.id,Core.M.evaluate(m,time,-1)[0]]));}
function trustedStart(a,context={}){const p=context.prepared,t=chosenTask(a,p);let body=context.compiled?.body||context.body;
 if(t&&!body&&(t.start?.after||(t.start?.at_s??0)!==0||p.eye_only)){
  body=require('./r15-execute.cjs').body(p,context.parent);
 }
 if(t&&body){const row=body.tasks?.find(x=>x.id===t.id);if(row)return{q:curveState(body.built.motion,row.start_s),source:{kind:'actual_compiler_task_start',task_id:t.id,time_s:row.start_s,body_sha256:V.hash(body.built.motion)}};}
 if(t){if(t.start?.after||(t.start?.at_s??0)!==0||p.eye_only)throw toolError('No trustworthy compiled entering state is available for this task',{status:'INSUFFICIENT_START_STATE',task_id:t.id,allowed_action:'Compile the preceding draft to resolve the real start'});return{q:{...G.standby},source:{kind:'configured_compiler_initial_state',task_id:t.id,at_rest:true,identity:G.identity()}};}
 if(context.parent?.motion)return{q:curveState(context.parent.motion,context.parent.motion.Meta.Duration),source:{kind:'selected_parent_actual_end',parent_version_id:context.parent.record.plan_version.version_id,time_s:context.parent.motion.Meta.Duration,body_sha256:V.hash(context.parent.motion)}};
 return{q:{...G.standby},source:{kind:'configured_compiler_initial_state',at_rest:true,identity:G.identity()}};
}
function selectableReach(candidates,start,axis,emphasizeOutward){
 const near=candidates.slice(0,2).map(c=>({...c,preference:'short_travel'}));
 const best=candidates.reduce((n,c)=>Math.max(n,c.directional_delta_m),0);
 const score=c=>c.directional_delta_m-.25*Math.hypot(...c.hand_m.map((value,i)=>i===axis?0:value-start[i]));
 const ranked=candidates.filter(c=>!near.some(n=>n.pose===c.pose));
 ranked.sort((a,b)=>score(b)-score(a));
 const broader=emphasizeOutward?require('./r15-motion-amplitude.cjs').broadOutward(ranked,start,axis,best):null;
 const broad=[...(broader?[broader]:[]),...ranked.filter(c=>c!==broader&&c.directional_delta_m>=best*.68)].slice(0,2);
 const moderate=ranked.filter(c=>c.directional_delta_m>=best*.38&&c.directional_delta_m<best*.68).slice(0,2);
 return [...near,...moderate.map(c=>({...c,preference:'moderate'})),...broad.map(c=>({...c,preference:'expressive'}))];
}
function geometry(a={},context={}){const d=S.definition(),ids=PARTS.includes(a.part)?Object.values(require('./r12-compile.cjs').axes[a.part]):null;if(!ids||!DIRECTIONS.includes(a.direction))throw toolError('Geometry supports an atomic arm and a physical direction',{part:a.part,direction:a.direction});const trusted=context.start||trustedStart(a,context),q=trusted.q;
 if(Object.entries(d.ranges).some(([id,[lo,hi]])=>!Number.isFinite(q[id])||q[id]<lo||q[id]>hi))throw toolError('Trusted starting state is outside the current model domain',{status:'INVALID_INITIAL_STATE',source:trusted.source});
 const hand=a.part==='left_arm'?'left_hand':'right_hand',start=K.state(d,q).tasks[hand];
 const axis=directionAxis(a.direction),sign=directionSign(a.part,a.direction);
 const secondary=a.secondary_direction?{secondary_direction:a.secondary_direction}:{};
 const other=a.secondary_direction?{axis:directionAxis(a.secondary_direction),sign:directionSign(a.part,a.secondary_direction)}:null;
 const candidates=[];
 const lower=(context.prepared?.hardware_profile??context.hardwareProfile)===require('./r15-dasheng-293.cjs').PROFILE?-5:-10;
 for(let i=lower;i<=10;i++)for(let j=lower;j<=10;j++){
  X.check();
  const pose={upper:i/10,lower:j/10},state={...q,[ids[0]]:pose.upper*2,[ids[1]]:pose.lower*2};
  const end=K.state(d,state).tasks[hand],delta=(end[axis]-start[axis])*sign;
  const otherDelta=other?(end[other.axis]-start[other.axis])*other.sign:null;
  if(delta>.01&&(!other||otherDelta>.01))candidates.push({pose,hand_m:end,directional_delta_m:delta,
   ...(other?{secondary_delta_m:otherDelta}:{}),travel:Math.hypot(state[ids[0]]-q[ids[0]],state[ids[1]]-q[ids[1]])});
 }
 const identity=context.identity||Identity.call('geometry',{part:a.part,direction:a.direction,...secondary,task:a.task||null},context,trusted);
 const visible=require('./r15-draft-interface.cjs').usesVisibleMotion(context.prepared?.draft_interface_policy||context.draftInterfacePolicy);
 candidates.sort((a,b)=>a.travel-b.travel||b.directional_delta_m-a.directional_delta_m);
 const offered=visible?selectableReach(candidates,start,axis,
  context.emphasizeOutward===true&&a.direction==='outward'&&!other):candidates.slice(0,6);
 return{status:candidates.length?'CANDIDATES_FOUND':'NO_SOLUTION_IN_BOUNDED_SEARCH',input:{part:a.part,direction:a.direction,...secondary,task:a.task},start_state:trusted.source,start_parameters:q,start_hand_m:start,coordinate_frame:d.frame,physical_axis:axis,expected_sign:sign,axis,sign,candidates:offered.map(c=>({...c,...Identity.candidate(identity,'geometric_endpoint',{part:a.part,task_id:trusted.source.task_id||null,pose:c.pose})})),tool_identity:identity,search_range:{joint_pose:[lower/10,1],step:.1,lateral_witness_m:.01,returned_limit:6},evaluations:(11-lower)**2,model_identity:S.identity(),...(a.from_pose?{ignored_model_start:{from_pose:a.from_pose,reason:'Start state must come from actual compiler/parent state, never model assertion'}}:{}),scope:'Software FK endpoints only; full trajectory, dynamics, forbidden regions and independent semantics still require compile. Not hardware reachability or collision certification.'};
}
function draftEnvelope(raw){
 if(raw&&typeof raw==='object'&&!Array.isArray(raw)&&raw.action===undefined&&raw.intent&&raw.plan&&Object.keys(raw).every(k=>['intent','plan','task_relation'].includes(k)))
  return{draft:{...raw,action:'draft'},normalization:'added_missing_draft_action',original_sha256:V.hash(raw)};
 return{draft:raw,normalization:null,original_sha256:raw?V.hash(raw):null};
}
function prepareDraft(args,context){
 const {draft}=draftEnvelope(args.draft);
 return context.preparedDraft||require('./r15-contract.cjs').prepare(context.text,draft,context.parent,context);
}
const compile=(p,parent,fn)=>(fn||require('./r15-execute.cjs').compile)(p,parent);
function prepareCall(name,args,context={}){
 validate(name,args);
 const prepared=args.draft?prepareDraft(args,context):context.prepared;
 context={...context,prepared};
 let effective={},task,start,requirement,regionRanges=null;
 if(name==='geometry'){
  if(context.capabilityDialogue){
   const capability=require('./r15-capability-dialogue.cjs');
   const unavailable=[args.direction,args.secondary_direction].filter(capability.blocked);
   if(unavailable.length)throw toolError('这台机器的手臂不能前后移动。',{part:args.part,
    unavailable_directions:unavailable,capability:capability.PROFILE.policy,
    allowed_action:'If this is a stated user requirement, ask permission for a feasible alternative. If it was your own design, choose an available direction.'});
  }
  task=chosenTask(args,prepared);
  if(args.task&&!task)throw toolError('The named task needs a real prepared draft',{field:'arguments.task',actual:args.task,
   allowed_action:'Submit the complete draft with its named tasks to resolve the actual starting pose.'});
  if(args.region&&args.draft&&(task?.tool!=='region'||task.region!==args.region))throw toolError('The draft must name the same region on the selected arm task',{field:'arguments.region',expected:args.region,actual:task?.region||null,task:task?.id||null});
  if(args.direction&&args.draft){
   const match=direction=>task&&physicalRequirements(prepared).find(r=>r.parts.includes(args.part)&&r.direction===direction&&
    (!r.tasks?.length||r.tasks.some(id=>[task.id,task.name,task.group_name].includes(id))));
   requirement=match(args.direction);
   if(!requirement||args.secondary_direction&&!match(args.secondary_direction))throw toolError('The draft needs matching physical direction requirements before a whole-curve geometry search',
    {field:'arguments.direction',part:args.part,direction:args.direction,secondary_direction:args.secondary_direction,task:task?.id||null});
  }
  effective={part:args.part,direction:args.direction||null,...(args.secondary_direction?{secondary_direction:args.secondary_direction}:{}),region:args.region||null,task:task?.id||null,with_draft:!!args.draft};
  if(args.region){
   regionRanges=RegionSolver.armRanges(args.part,prepared?.hardware_profile||
    (context.dasheng293?require('./r15-dasheng-293.cjs').PROFILE:null),prepared?.draft_interface_policy||context.draftInterfacePolicy);
   if(regionRanges)effective.searched_arm_ranges=regionRanges;
  }
 }else if(name==='compile_draft')effective={candidate_id:args.candidate_id||null};
 else if(name==='swing_peak_pose')effective={...args,max_distance_m:args.max_distance_m??0};
 else if(name==='feasibility')effective={max_candidates:args.max_candidates??12};
 let identity=Identity.call(name,effective,context);
 if(name==='geometry'){
  const motion=(context.compiled?.body||context.body)?.built?.motion;
  const startKey=V.hash([identity.sha256,motion?V.hash(motion):null]);
  start=context.resolvedStarts?.get(startKey);
  if(!start){
   start=trustedStart({...args,task:task?.id},context);
   context.resolvedStarts?.set(startKey,start);
  }
  identity=Identity.withStart(identity,start);
 }
 const chosen=args.candidate_id?context.candidates?.get(args.candidate_id):null;
 if(args.candidate_id&&(!Identity.inScope(chosen,identity)||chosen.stage!=='compiled_region'))throw toolError('Candidate is unavailable for this exact draft and context',{field:'arguments.candidate_id',actual:args.candidate_id,status:'STALE_OR_UNCHECKED_CANDIDATE',allowed_action:'Check geometry again using the current draft, or compile the draft without claiming prior evidence'});
 return {name,args,context,task,start,identity,chosen,requirement,regionRanges};
}

function region(call){
 const {args,context,task,start,identity,regionRanges}=call;
 const region=args.part.replace('_arm','_')+args.region;
 const hand=args.part.replace('_arm','_hand');
 if(!args.draft){
  const solved=RegionSolver.solve({id:task?.id||'geometry',part:args.part,region,hand},{incoming:start.q,rangeById:regionRanges});
  X.check();
  const candidate=solved.status==='MODEL_SOLUTION_FOUND'?Identity.candidate(identity,'geometric_endpoint',{
   task_id:task?.id||null,target:{part:args.part,tool:'region',region:args.region},measurement:solved.best.measurement}):null;
  return {status:solved.status,candidate_id:candidate?.candidate_id||null,endpoint:candidate,region,
   evaluations:solved.evaluations,solver_identity:RegionSolver.identity(),tool_identity:identity,published:false,
   next:'Use tool:region with the requested region in a draft, then check the complete trajectory.'};
 }
 const x=compile(context.prepared,context.parent,context.compile);
 return checkedRegion(task,x,identity,context.origin);
}

function regionTasks(plan){
 if(plan.eye_only)return [];
 const preserved=new Set((plan.preserved_tasks||[]).map(t=>t.id));
 return plan.tasks.filter(t=>t.tool==='region'&&!preserved.has(t.id));
}

function checkedRegion(task,x,identity,origin){
 X.check();
 const partPrefix=task.part.replace('_arm','_');
 const region=REGIONS.includes(task.region)?partPrefix+task.region:task.region;
 const hand=task.part.replace('_arm','_hand');
 const row=x.body.tasks.find(t=>t.id===task.id);
 const solver=x.body.solverCalls.find(s=>s.task===task.id&&s.status==='MODEL_SOLUTION_FOUND');
 if(!row||!solver||!x.audit?.pass||!x.audit.mechanical?.pass)throw toolError('Missing actual region solver or full curve check evidence',{task:task.id,region});
 const actualStart=curveState(x.body.built.motion,row.start_s);
 if(solver.solve_start){
  const channels=[...Core.parts[task.part],...(region.endsWith('_head_side')?Core.parts.head:[])];
  if(Math.abs(solver.solve_start.time_s-row.start_s)>1e-8||
     channels.some(id=>Math.abs(solver.solve_start.parameters[id]-actualStart[id])>1e-7))
   throw toolError('The region solve pose does not match the published-candidate curves',{task:task.id,region,time_s:row.start_s,
    actual:actualStart,solve_start:solver.solve_start});
 }
 const at=K.state(RegionSolver.definition(),curveState(x.body.built.motion,row.arrival_s));
 const measurement=K.measure(at.tasks[hand],at.regions[region]);
 if(!measurement.inside)throw toolError('Actual curve did not enter the requested region at arrival',{task:task.id,region,arrival_s:row.arrival_s,measurement});
 const checked=Identity.candidate(identity,'compiled_region',{task_id:task.id,region,curves:Identity.curveEvidence(x),
  ...(origin?{origin}:{}),
  compiled_start:{time_s:row.start_s,parameters_sha256:V.hash(actualStart)},arrival_s:row.arrival_s,measurement});
 return {status:'CHECKED_NOT_PUBLISHED',stage:checked.stage,candidate_id:checked.candidate_id,checked_candidate:checked,
  tool_identity:identity,solver,published:false,facts:x.facts,checks:x.audit,independent_checks:x.independentChecks};
}

function verifyPreparedRegion(task,x,context){
 const start=trustedStart({part:task.part,task:task.id},{...context,compiled:x});
 const params={part:task.part,direction:null,region:task.region,task:task.id,with_draft:true};
 const identity=Identity.call('geometry',params,context,start);
 return checkedRegion(task,x,identity,context.origin);
}

function executeCall(call){
 const {name,args,context,task,start,identity,chosen,requirement}=call;
 const p=context.prepared;
 if(name==='compile_draft'){
  const x=compile(p,context.parent,context.compile);
  if(chosen&&!Identity.matches(chosen,identity,x))throw toolError('The checked candidate curve differs from this compilation',{field:'arguments.candidate_id',actual:chosen.candidate_id,status:'CANDIDATE_CURVE_MISMATCH'});
  return {status:'CHECKED_NOT_PUBLISHED',stage:'compiled_unpublished',tool_identity:identity,verified_candidate_id:chosen?.candidate_id||null,
   draft_identity:{prepared_sha256:p.sha256,...Object.fromEntries(Object.entries(draftEnvelope(args.draft)).filter(([k])=>k!=='draft'))},
   facts:x.facts,checks:x.audit,independent_checks:x.independentChecks,rule:'Independent review and final commit are still required'};
 }
 if(name==='describe_draft'){
  if(context.eventTimingPolicy&&context.operation)return require('./r15-draft-interface.cjs').describe(context.operation,context.eventPolicy,context.draftInterfacePolicy,context.arrivalPolicy,{dasheng293:context.dasheng293});
  return context.sourcePolicy?require('./r15-dialogue-provenance.cjs').modelSchema(require('./r15-contract.cjs').modelSchema({eventPolicy:context.eventPolicy})):require('./r15-contract.cjs').modelSchema({eventPolicy:context.eventPolicy});
 }
 if(name==='swing_peak_pose'){
  const F=require('./r15-facts.cjs');
  const phaseAware=require('./r15-draft-interface.cjs').usesCyclePhases(context.draftInterfacePolicy);
  return {...require('./r15-swing-peaks.cjs').suggest(args,context.parent,{...F,phaseAware}),tool_identity:identity};
 }
 if(name==='capabilities')return require('./r15-capabilities.cjs');
 if(name==='geometry'){
  if(args.region)return region(call);
  if(!args.draft)return geometry({...args,task:task?.id},{...context,start,identity});
  if(require('./r15-draft-interface.cjs').usesBilateralGeometry(p.draft_interface_policy)){
   const paired=require('./r15-bilateral-geometry.cjs'),pair=paired.group(p,requirement,task);
   if(pair)return {...paired.checkTool(p,context.parent,pair,{secondaryDirection:args.secondary_direction}),tool_identity:identity};
  }
  return {...verifyGeometry(p,context.parent,{requirements:[{...requirement,parts:[args.part],tasks:[task.id]}],
   maxCandidates:6,compile:context.compile,geometryContext:{start,identity,secondary_direction:args.secondary_direction}}),tool_identity:identity};
 }
 if(!p)throw toolError('Feasibility search needs a parsed, source-bound draft',{allowed_action:'Provide a valid draft, then request constrained feasibility search'});
 const linked=require('./r15-linked-motion-search.cjs').search(p,context.parent,{compiled:context.compiled,
  compile:(candidate,parent)=>compile(candidate,parent,context.compile),startAt:trustedStart});
 if(linked?.status==='CHECKED_LINKED_MOTION')return {...linked,tool_identity:identity};
 return {...Feas.search(p,context.parent,{maxCandidates:identity.arguments.max_candidates,compile:context.compile,acceptance:context.acceptance}),tool_identity:identity};
}
const run=(name,args={},context={})=>executeCall(prepareCall(name,args,context));
function physicalRequirements(p){return(p.semantic_contract?.requirements||[]).filter(r=>['direction','moves'].includes(r.predicate)&&['up','down','outward','inward','forward','backward'].includes(r.direction)&&r.parts?.some(s=>s==='left_arm'||s==='right_arm'));}
function constrainedGeometry(p){
 const requirements=p.semantic_contract.requirements;
 return physicalRequirements(p).filter(r=>r.parts.some(part=>p.tasks.some(t=>t.part===part&&t.tool==='move'&&Feas.adjustable(p,t,'pose')&&(!r.tasks?.length||r.tasks.some(n=>[t.id,t.name,t.group_name].includes(n))))&&requirements.some(f=>f.predicate==='forbidden_region'&&f.parts.includes(part))));
}
function verifyGeometry(p,parent,{compiled,requirements=constrainedGeometry(p),maxCandidates=12,compile,geometryContext}={}){
 const calls=[],suggestions=[],trials=[];
 let evaluations=0;
 for(const requirement of requirements){
  if(evaluations>=maxCandidates)break;
  const r=geometricSuggestions(p,parent,requirement,{compiled,maxCandidates:maxCandidates-evaluations,compileDraft:compile,geometryContext});
  calls.push(...r.calls);suggestions.push(...r.suggestions);trials.push(...r.checks);evaluations+=r.evaluations;
 }
 return {status:suggestions.length?'CHECKED_SUGGESTION_REQUIRES_MODEL_ADOPTION':'NO_CHECKED_SUGGESTION_IN_BOUNDED_GEOMETRY_SEARCH',tool_calls:calls,suggestions,trials,evaluations,published:false,model_adoption_required:true,submitted_draft_checked:!!compiled,scope:'Actual compiled curves and semantic constraints; a bounded search is not proof of physical impossibility.'};
}
function geometricSuggestions(p,parent,req,{compiled,maxCandidates,compileDraft,geometryContext}){const calls=[],suggestions=[],checks=[];let tried=0;for(const part of req.parts.filter(s=>s.endsWith('_arm'))){const tasks=p.tasks.filter(t=>t.part===part&&(!req.tasks?.length||req.tasks.some(n=>[t.id,t.name,t.group_name].includes(n))));for(const t of tasks){if(t.tool!=='move'||!Feas.adjustable(p,t,'pose'))continue;const args={part,direction:req.direction,task:t.id,...(geometryContext?.secondary_direction?{secondary_direction:geometryContext.secondary_direction}:{})};let result;try{result=geometry(args,{prepared:p,compiled,parent,...geometryContext});calls.push({name:'geometry',arguments:args,requirement_ids:[req.id],result});}catch(e){if(['CANCELLED','JOB_TIMEOUT'].includes(e.code))throw e;calls.push({name:'geometry',arguments:args,requirement_ids:[req.id],error:{code:e.code,message:e.message,details:e.details}});continue;}
  for(const c of result.candidates){if(tried++>=maxCandidates)break;X.check();const q=structuredClone(p),task=q.tasks.find(x=>x.id===t.id),before=task.pose;task.pose=c.pose;q.tool_search_candidate={version:'r15-trusted-geometry-search-1',input_sha256:p.sha256,requirement_ids:[req.id],changes:[{task_id:t.id,field:'pose',before,after:c.pose,user_locked:false}],start_state:result.start_state};q.sha256=V.hash(V.content(q));try{const x=compile(q,parent,compileDraft);suggestions.push({task_id:t.id,task_name:t.name,requirement_ids:[req.id],field:'pose',before,after:c.pose,model_adoption_required:true,published:false,actual_evidence:{body_sha256:V.hash(x.body.built.motion),eye_sha256:V.hash(x.eye.built.motion),audit:x.audit,facts:x.facts,independent_checks:x.independentChecks},candidate:q});checks.push({candidate:tried,status:'FULL_CURVE_CHECK_PASS'});break;}catch(e){if(['CANCELLED','JOB_TIMEOUT'].includes(e.code))throw e;checks.push({candidate:tried,status:'REJECTED',code:e.code,message:e.message,details:e.details});}}
 }}return{calls,suggestions,checks,evaluations:Math.min(tried,maxCandidates)};}
// Route by typed measurement evidence and compiler failures, never the wording
// of the user's sentence. Interface or missing-data errors are not dynamics.
function repairRoute(error,prepared){
 const diagnostics=prepared?.measurement_policy==='r15-measurement-2'?require('./r15-measurement.cjs').diagnostics(prepared.semantic_contract.requirements,{eventPolicy:prepared.event_policy,returnStartPolicy:prepared.return_start_policy,eyeEvents:require('./r15-draft-interface.cjs').usesEventBindings(prepared.draft_interface_policy),...require('./r15-measurement.cjs').headDirectionOptions(prepared)}):[];
 if(error?.code==='R15_MEASUREMENT'||diagnostics.length)return{kind:'measurement_interface',numeric_search:false,diagnostics:diagnostics.length?diagnostics:error?.details?.diagnostics||[]};
 const rows=Array.isArray(error?.details?.checks)?error.details.checks:error?.details?.checks?.rows||[];
 if(rows.some(r=>r.status==='insufficient'&&(r.actual?.issues?.length||r.actual?.missing_channels?.length)))return{kind:'missing_or_unsupported_measurement',numeric_search:false,requirement_ids:rows.map(r=>r.requirement_id)};
 if(['TRAJECTORY_DESIGN_DYNAMICS','OUTPUT_CHECK_FAILED','MAPPED_CONTINUITY','R15_TIME','R12_TIME'].includes(error?.code))return{kind:'trajectory_feasibility',numeric_search:true};
 if(['R15_EVIDENCE','R15_ACCEPTANCE_MEASURE'].includes(error?.code))return{kind:'actual_semantic_mismatch',numeric_search:false,requirement_ids:rows.map(r=>r.requirement_id)};
 return{kind:'plan_or_interface',numeric_search:false};
}
function autoAssist({prepared,compiled,error,parent,maxCandidates=12,compile,acceptance}={}){if(!prepared)return{status:'DRAFT_REQUIRED',tool_calls:[],suggestions:[],published:false};const route=repairRoute(error,prepared);if(['measurement_interface','missing_or_unsupported_measurement'].includes(route.kind))return{status:'INTERFACE_OR_EVIDENCE_REPAIR_REQUIRED',repair_route:route,published:false,tool_calls:[],suggestions:[],evidence:[]};const limit=Math.min(24,Math.max(1,Math.floor(maxCandidates)||12)),tool_calls=[],suggestions=[],evidence=[];const failed=new Set(error?.details?.checks?.map(r=>r.requirement_id)||[]);
 const dynamics=error?.code==='TRAJECTORY_DESIGN_DYNAMICS'?error.details:null;
 for(const r of dynamics?[]:physicalRequirements(prepared)){if(failed.size&&!failed.has(r.id))continue;const row=compiled?.audit?.rows?.find(x=>x.requirement_id===r.id);if(row?.status==='satisfied'&&!failed.has(r.id))continue;const g=geometricSuggestions(prepared,parent,r,{compiled,maxCandidates:limit,compileDraft:compile});tool_calls.push(...g.calls);suggestions.push(...g.suggestions);evidence.push(...g.checks);if(suggestions.length)break;}
 if(!suggestions.length&&route.numeric_search){const result=Feas.search(prepared,parent,{maxCandidates:limit,compile,acceptance,dynamics});tool_calls.push({name:'feasibility',arguments:{max_candidates:limit},result});if(result.status==='FEASIBLE_DESIGN_SUGGESTION')suggestions.push(result);}
 return{repair_route:route,status:suggestions.length?'CHECKED_SUGGESTION_REQUIRES_MODEL_ADOPTION':tool_calls.length?'TOOLS_RETURNED_EVIDENCE':'NO_APPLICABLE_ASSISTANCE',published:false,model_adoption_required:true,tool_calls,suggestions,evidence};}
function reviewedDirectionAssist({prepared,compiled,error,parent,compile:compileDraft}){
 if(!compiled||error.code!=='R15_REVIEW')return null;
 const tool_calls=[];
 const observed=error.details?.referenced_observations||[];
 const taskIds=new Set(observed.filter(e=>e.trusted_measurement&&e.kind==='trusted_hand_fk').map(e=>e.value.task_id));
 if(taskIds.size){
  const linked=require('./r15-linked-motion-search.cjs').search(prepared,parent,{compiled,taskIds,
   compile:(candidate,parent)=>compile(candidate,parent,compileDraft),startAt:trustedStart});
  if(linked?.status==='CHECKED_LINKED_MOTION')return {status:linked.status,published:false,model_adoption_required:true,
   tool_calls:[{name:'feasibility',arguments:{},result:linked}],suggestions:[linked]};
 }
 // Use only the typed actual-direction failures emitted by the independent
 // arm checker. Suggestions must still be adopted and pass full review.
 for(const row of Array.isArray(error.details?.checks)?error.details.checks:[]){
  const goal=row.expected;
  if(row.predicate!=='direction'||row.status!=='violated'||!DIRECTIONS.includes(goal?.direction))continue;
  const t=prepared.tasks.find(t=>t.name===goal.task&&t.part===goal.part&&t.tool==='move');
  if(!t||!Feas.adjustable(prepared,t,'pose'))continue;
  const args={part:t.part,direction:goal.direction,task:t.id};
  try{tool_calls.push({name:'geometry',arguments:args,requirement_ids:[row.requirement_id],
   result:geometry(args,{prepared,compiled,parent})});}
  catch(e){if(['CANCELLED','JOB_TIMEOUT'].includes(e.code))throw e;
   tool_calls.push({name:'geometry',arguments:args,error:{code:e.code,message:e.message}});}
 }
 return tool_calls.length?{status:'REVIEW_DIRECTION_ENDPOINTS',published:false,model_adoption_required:true,
  tool_calls,suggestions:[],scope:'Candidate endpoints from validated directed-motion feedback; acquire full curve evidence in the next draft.'}:null;
}
function widerReach(plan,parent,compiled,compileDraft){
 if(!require('./r15-draft-interface.cjs').usesVisibleMotion(plan.draft_interface_policy))return null;
 return require('./r15-linked-motion-search.cjs').search(plan,parent,{compiled,widerReach:true,
  compile:(candidate,parent)=>compile(candidate,parent,compileDraft),startAt:trustedStart});
}
module.exports={widerReach,reviewedDirectionAssist,run,validate,prepareCall,executeCall,geometry,trustedStart,autoAssist,repairRoute,constrainedGeometry,verifyGeometry,draftEnvelope,prepareDraft,regionTasks,verifyPreparedRegion,REGION_COMPILATION_POLICY,definitions:DEFINITIONS};
