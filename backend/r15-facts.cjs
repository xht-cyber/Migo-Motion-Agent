'use strict';
// Observations come from serialized curves and trusted kinematics, not summary,
// covers, task tool names, candidate cycle counts or designer assertions.
const C=require('./runtime-v04/core.cjs'),G=require('./runtime-v04/generated.cjs'),M=C.M,V=require('./plan-version.cjs'),K=require('../public/preview-assets/body-kinematics.js'),definition=require('./generated-solver.cjs').definition;
const O=require('./r15-observation.cjs'),B=require('./evaluation-baseline.cjs'),ME=require('./r15-measurement.cjs');
const Events=require('./r15-events.cjs');
const Arrival=require('./r15-arrival-target.cjs');
const Hold=require('./r15-arrival-hold.cjs');
const Dwell=require('./r15-event-dwell.cjs');
const DIRECTION_WINDOW_POLICY='r15-direction-task-window-1';
const VERSION='r15-observed-curves-1',EPS=1e-7,TIME=1e-5,axes={left_arm:{upper:'Param46',lower:'Param50'},right_arm:{upper:'Param23',lower:'Param26'},head:{yaw:'ParamAngleX',pitch:'ParamAngleY',roll:'ParamAngleZ',lift:'ParamAngleZ2'}};
// Stable serialization of derived observations only. Curve bytes and raw
// predicate/safety decisions retain full precision; v1 artifacts stay unchanged.
const evidenceNumber=v=>typeof v==='number'?(Number(v.toFixed(12))||0):Array.isArray(v)?v.map(evidenceNumber):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,evidenceNumber(x)])):v;
const val=(p,u)=>p.reduceRight((a,n)=>a*u+n,0),uniq=a=>[...new Set(a.map(x=>+x.toFixed(10)))].sort((a,b)=>a-b),models=m=>M.prepareMotion(m,C.config,{mode:'raw'}).models;
function runs(model,lo,hi){const points=uniq([lo,hi,...model.segs.flatMap(s=>[s.t0,s.t1,...M.roots(s.dy,s.a,s.b).map(u=>val(s.t,u))])].filter(t=>t>=lo-TIME&&t<=hi+TIME)).map(t=>({t:Math.max(lo,Math.min(hi,t)),q:M.evaluate(model,t,-1)[0]})),out=[];for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],sign=Math.abs(b.q-a.q)<=EPS?0:Math.sign(b.q-a.q);if(b.t-a.t<=TIME)continue;const last=out.at(-1);if(last&&last.sign===sign){last.end=b.t;last.to=b.q;}else out.push({start:a.t,end:b.t,from:a.q,to:b.q,sign});}return out;}
function range(m,lo,hi){if(hi-lo<=TIME){const q=M.evaluate(m,lo,-1)[0];return{min:q,max:q,maxSpeed:0,maxAcceleration:0};}return M.analyzeModel(M.clipModel(m,lo,hi));}
function intervals(ms,ids,lo,hi){const cuts=uniq([lo,hi,...ms.filter(m=>ids.includes(m.id)).flatMap(m=>m.segs.flatMap(s=>[s.t0,s.t1]))].filter(t=>t>=lo-TIME&&t<=hi+TIME)),out=[];for(let i=1;i<cuts.length;i++){const a=Math.max(lo,cuts[i-1]),b=Math.min(hi,cuts[i]);if(b-a<TIME)continue;const moving=ids.some(id=>{const r=range(ms.find(m=>m.id===id),a,b);return r.max-r.min>EPS;}),last=out.at(-1);if(last&&last.moving===moving)last.end=b;else out.push({start:a,end:b,moving});}return out;}
function blink(model,lo,hi){let closed=false,n=0;for(const r of runs(model,lo,hi)){if(r.to<=.05)closed=true;if(closed&&r.to>=.95){n++;closed=false;}}return n;}
function completeBlinks(model,T){
 const cycles=[];
 let onset=null,closed=false;
 for(const leg of runs(model,0,T)){
  if(leg.sign<0){
   if(leg.from>=.95){onset=leg.start;closed=false;}
   if(onset!==null&&leg.to<=.05)closed=true;
  }else if(leg.sign>0&&leg.to>=.95){
   if(closed)cycles.push({start: onset,end:leg.end});
   onset=null;closed=false;
  }
 }
 return cycles;
}
function commonHold(p,facts,body,refs){
 const slots=refs.flatMap(ref=>facts.windows.filter(w=>p.tasks.some(t=>
  t.id===w.id&&[t.id,t.name,t.group_name].includes(ref))));
 if(!refs.length||refs.some(ref=>!slots.some(w=>p.tasks.some(t=>t.id===w.id&&[t.id,t.name,t.group_name].includes(ref))))||
    slots.some(w=>!G.parts[w.part]))return {pass:false,insufficient:true,actual:{body_tasks:refs}};
 const holds=slots.map(w=>({id:w.id,part:w.part,
  start:w.arrival_hold?.start_s??(p.tasks.find(t=>t.id===w.id)?.tool==='hold'?w.start:w.end),
  end:w.arrival_hold?.end_s??w.hold_end}));
 const start=Math.max(...holds.map(w=>w.start)),end=Math.min(...holds.map(w=>w.end));
 const actual={body_holds:holds,common_hold_s:[start,end]};
 if(end-start<=TIME||holds.some(w=>intervals(body,G.parts[w.part],start,end).some(x=>x.moving)))return {pass:false,actual};
 return {pass:true,actual};
}
function holdWindowBlink(p,facts,body,eye,parts,refs,T){
 const window=commonHold(p,facts,body,refs);
 const actual={...window.actual,sides:[]};
 if(!window.pass)return {...window,actual};
 const [start,end]=actual.common_hold_s;
 for(const side of parts){
  const model=eye.find(m=>m.id==='logic.'+side+'.open');
  if(!model)return {pass:false,insufficient:true,actual};
  const cycles=completeBlinks(model,T);
  const inside=cycles.filter(c=>c.start>=start-TIME&&c.end<=end+TIME);
  actual.sides.push({side,observed:inside.length,complete_blinks:cycles,inside});
 }
 return {pass:true,actual};
}
function cycleEvidence(ms,windows,part,lo,hi,{phaseAware=false,allWindows=windows,allowClosingMove=true}={}){
 const subjectStart=w=>w.cycle_start??w.arrival,subjectEnd=w=>w.cycle_end??w.end;
 const selected=windows.filter(w=>!w.continuation&&w.part===part&&subjectEnd(w)>subjectStart(w)+TIME&&subjectEnd(w)>lo+TIME&&subjectStart(w)<hi-TIME),records=[];
 for(const w of selected){
  const a=Math.max(lo,subjectStart(w)),b=Math.min(hi,subjectEnd(w)),channels=G.parts[part].map(id=>{
   const model=ms.find(m=>m.id===id);
   const measured=w.cycle_pattern==='dasheng_nod'?
    require('./r15-motion-cycles.cjs').calibratedNod(model,w,a,b,runs):w.cycle_end!==undefined?O.roundTrips(model,a,b,runs):phaseAware?require('./r15-motion-cycles.cjs').analyze(model,w,a,b,allWindows,runs,{
    allowClosingMove,channels:ms.filter(curve=>G.parts[part].includes(curve.id))}):
    w.cycle_pattern==='centered_alternating'?O.alternatingTrips(model,a,b,runs):O.roundTrips(model,a,b);
   return {id,...measured};
  });
  const dominant=channels.filter(x=>x.status==='measured').sort((x,y)=>(y.excursion||0)-(x.excursion||0))[0];
  records.push({task:w.id,subject_interval_s:phaseAware&&dominant?.phase_start_s!==undefined?[dominant.phase_start_s,dominant.phase_end_s]:[a,b],
   compiler_events:{start:w.start,arrival:w.arrival,end:w.end,hold_end:w.hold_end},channels,dominant_channel:dominant?.id,
   observed_cycles:dominant?.count??null,status:dominant&&!dominant.partial_return?'measured':'insufficient',
   reason:dominant?.partial_return?'incomplete_final_return':!dominant?'no_unambiguous_body_cycle_measurement':undefined,
   ...(phaseAware&&dominant?.visible?{visible_peaks:dominant.visible}:{})});
 }
 return{part,status:records.length&&records.every(x=>x.status==='measured')?'measured':'insufficient',observed_cycles:records.length&&records.every(x=>x.status==='measured')?records.reduce((n,w)=>n+w.observed_cycles,0):null,windows:records,method:'complete_return_to_start_cycles_with_compiler_subject_windows_1',approach_hold_and_final_return_excluded:true};
}

function phaseDirectionWindows(requirement,part,facts,windows,lo,hi){
 if(requirement.scope&&!['all','tasks'].includes(requirement.scope.kind))return [];
 const proofs=facts.cycle_observations?.find(item=>item.part===part)?.windows||[];
 const selected=proofs.filter(row=>row.status==='measured'&&row.observed_cycles>0&&
  (!windows.length||windows.some(w=>w.id===row.task))&&
  row.compiler_events.start>=lo-TIME&&row.compiler_events.end<=hi+TIME);
 if(!windows.length&&selected.length!==1)return [];
 return selected.flatMap(row=>require('./r15-motion-cycles.cjs').outbound(row.channels.find(c=>c.id===row.dominant_channel))
  .map(phase=>({...phase,task_id:row.task,phase:'outbound'})));
}
const Expression=require('./eye-expression.cjs');
function expressionWindow(schedule){
 const arrival=schedule.segments.find(s=>s.kind==='expression_to')?.end_s??schedule.start_s;
 const holdEnd=schedule.segments.find(s=>s.kind==='expression_hold')?.end_s??arrival;
 return {arrival,hold_end:holdEnd,eye_kind:schedule.kind};
}
function observedBlinks(curve,result,side,T){
 const cycles=completeBlinks(curve,T);
 if(result.eye.plan.schema_version!=='eye-plan-3')return cycles;
 const windows=result.eye.built.schedule.filter(a=>a.kind==='blink'&&[side,'both'].includes(a.eyes));
 return cycles.filter(c=>windows.some(w=>c.start>=w.start_s-TIME&&c.end<=w.end_s+TIME));
}
function expressionRequirements(ws,eye,eyeSides,kind,lo,hi,scope){
 return eyeSides.flatMap(side=>ws.filter(w=>w.eye_kind&&(kind===null||w.eye_kind===kind)&&
  [side+'_eye','eyes'].includes(w.part)).map(w=>{
   const from=scope?Math.max(lo,w.arrival):w.arrival,to=scope?Math.min(hi,w.hold_end):w.hold_end;
   const id='logic.'+side+'.'+Expression.axis(w.eye_kind);
   const model=eye.find(m=>m.id===id);
   const observed=model&&to>=from-TIME?range(model,from,Math.max(from,to)):null;
   return {side,id,task:w.id,interval_s:[from,to],duration_s:Math.max(0,to-from),observed};
  }));
}
function jsonEvidence(v){if(typeof v==='number'){if(!Number.isFinite(v))throw Object.assign(Error('Nonfinite measured evidence'),{code:'R15_OBSERVATION_INTERNAL'});return Object.is(v,-0)?0:v;}if(Array.isArray(v))return v.map(x=>{if(x===undefined)throw Error('Missing array measurement');return jsonEvidence(x);});return v&&typeof v==='object'?Object.fromEntries(Object.entries(v).filter(([,x])=>x!==undefined).map(([k,x])=>[k,jsonEvidence(x)])):v;}
function observe(p,result,parent){const b=result.body,e=result.eye,body=models(b.built.motion),eye=models(e.built.motion),T=b.built.motion.Meta.Duration,d=definition(),at=t=>Object.fromEntries(body.map(m=>[m.id,M.evaluate(m,t,-1)[0]])),windows=b.tasks.map(t=>({id:t.id,name:t.name,part:t.part,start:t.start_s,arrival:t.arrival_s,end:t.end_s,hold_end:t.hold_end_s,...(t.cycle_start_s!==undefined?{cycle_start:t.cycle_start_s}:{}),...(t.cycle_pattern?{cycle_pattern:t.cycle_pattern}:{}),...(t.cycle_end_s!==undefined?{cycle_end:t.cycle_end_s}:{})}));if(p.semantic_check_policy==='r15-curve-check-5')for(const t of Object.values(b.events||{}).filter(t=>t.continuation)){if(!windows.some(w=>w.id===t.id))windows.push({id:t.id,name:t.name,part:t.part,start:t.start_s,arrival:t.arrival_s,end:t.end_s,hold_end:t.hold_end_s,continuation:true,alias_of:t.alias_of});}for(const a of e.built.schedule||[]){if(e.plan.actions.some(action=>action.id===a.action_id&&require('./r15-default-ending.cjs').isGazeReturn(action)))continue;const raw=p.eyes.find(x=>x.id===a.action_id);windows.push({id:a.action_id,name:raw?.name||a.action_id,part:raw?.side==='left'?'left_eye':raw?.side==='right'?'right_eye':'eyes',start:a.start_s,arrival:require('./r15-eye-clock.cjs').enabled(p)?a.segments.find(s=>s.kind==='gaze_to')?.end_s??a.start_s:a.start_s,end:a.end_s,hold_end:a.end_s,...(Expression.isExpression(a.kind)?expressionWindow(a):{})});}
for(const task of b.tasks.filter(t=>t.arrival_hold)){
 const window=windows.find(w=>w.id===task.id);
 if(window)window.arrival_hold=task.arrival_hold;
}
const samples=uniq([0,T,...body.flatMap(m=>M.analyzeModel(m).critical),...windows.flatMap(w=>[w.start,w.arrival,w.end,w.hold_end,w.arrival_hold?.end_s])].filter(t=>t>=0&&t<=T)).map(t=>{const q=at(t),s=K.state(d,q);return{time_s:t,parameters:q,hands_m:s.tasks,regions:Object.fromEntries(Object.entries(s.regions).map(([key,r])=>[key,Object.fromEntries(['left_hand','right_hand'].map(hand=>[hand,K.measure(s.tasks[hand],r)]))]))};});
const parts={};for(const [part,ids]of Object.entries(G.parts)){parts[part]={channels:ids,intervals:intervals(body,ids,0,T),channels_observed:ids.map(id=>{const m=body.find(m=>m.id===id),r=M.analyzeModel(m),legs=runs(m,0,T).filter(r=>r.sign);return{id,min:r.min,max:r.max,initial:M.evaluate(m,0,-1)[0],final:M.evaluate(m,T,-1)[0],monotone_legs:legs,...(p.semantic_check_policy==='r15-curve-check-5'?{count_evidence:'See cycle_observations: approach, body and return phases are measured separately'}:{complete_leg_pairs:Math.floor(legs.length/2)})};})};}
const eyes={};for(const side of ['left','right']){const o=eye.find(m=>m.id==='logic.'+side+'.open');const smile=eye.find(m=>m.id==='logic.'+side+'.smile');
eyes[side]={blinks:result.eye.plan.schema_version==='eye-plan-3'?observedBlinks(o,result,side,T).length:blink(o,0,T),
open_range:range(o,0,T),...(smile?{smile_range:range(smile,0,T)}:{}),gaze_end:{x:M.evaluate(eye.find(m=>m.id==='logic.'+side+'.x'),T,-1)[0],y:M.evaluate(eye.find(m=>m.id==='logic.'+side+'.y'),T,-1)[0]}};}
// A continuation is an event alias on its source movement rather than a
// separate body track. Its compiled interval must still be compared.
const aliasWindows=require('./r15-draft-interface.cjs').usesJointProtocol(p.draft_interface_policy);
const bodyWindow=(body,t)=>body.tasks.find(x=>x.id===t.id)||
 (aliasWindows&&t.tool==='continue'?body.events?.[t.id]:null);
const parentDiff=parent?{parent_version_id:parent.record.plan_version.version_id,body_byte_identical:b.built.json===parent.motionBytes.toString('utf8'),body_duration_before:parent.motion.Meta.Duration,body_duration_after:T,eye_byte_identical:e.built.json===parent.read('eyes.curves.json').toString('utf8'),unchanged_task_geometry:(require('./r15-draft-interface.cjs').usesBilateralGeometry(p.draft_interface_policy)?require('./r15-bilateral-geometry.cjs').performedTasks(parent):parent.r12Plan.tasks).filter(t=>p.tasks.some(n=>n.id===t.id)).map(t=>{const n=p.tasks.find(n=>n.id===t.id);return{task:t.id,unchanged:['tool','pose','region','points','cycles'].every(k=>V.hash(t[k]??null)===V.hash(n[k]??null)),actual_path_preserved:(()=>{const old=bodyWindow(parent.r12Body,t),now=bodyWindow(b,n);return !!old&&!!now&&G.parts[t.part].every(id=>O.shape(models(parent.motion).find(m=>m.id===id),old.start_s,old.hold_end_s,body.find(m=>m.id===id),now.start_s,now.hold_end_s));})()};})}:null;
const eyeTail=require('./r15-eye-tail.cjs');
if(parentDiff&&T>parentDiff.body_duration_before&&eyeTail.allowed(p))
 parentDiff.body_static_tail=eyeTail.measure(parent,b.built.motion);
const observed={schema:p.semantic_check_policy==='r15-curve-check-5'?'r15-observed-curves-2':VERSION,...(p.semantic_check_policy==='r15-curve-check-5'?{measurement_version:p.measurement_policy||'r15-measurement-1',cycle_observations:ME.BODY.map(part=>cycleEvidence(body,windows,part,0,T,{phaseAware:require('./r15-draft-interface.cjs').usesCyclePhases(p.draft_interface_policy)}))}:{}),method:'Polynomial extrema and monotone movement blocks, serialized scalar curves, trusted model FK; task windows are compiler events, never candidate counts',thresholds:{position_epsilon:EPS,time_tolerance_s:TIME,blink_fully_closed:.05,blink_fully_open:.95},coordinate_frame:d.frame,logical_eye_mapping:{x_positive:'right',y_positive:'up',physical_mapping_verified:false},duration_s:T,body_sha256:B.sha(b.built.json),eye_sha256:B.sha(e.built.json),parts,eyes,windows,samples:['r15-curve-check-2','r15-curve-check-3','r15-curve-check-4','r15-curve-check-5'].includes(p.semantic_check_policy)?evidenceNumber(samples):samples,...(['r15-curve-check-2','r15-curve-check-3','r15-curve-check-4','r15-curve-check-5'].includes(p.semantic_check_policy)?{derived_geometry_precision:{policy:'r15-derived-observation-decimal-1',decimal_places:12,max_absolute_rounding_error:5e-13,raw_curve_bytes_and_hard_checks_unchanged:true}}:{}),parent_diff:parentDiff,quality:{subjective_naturalness:'not_measured',hardware_dynamics:'not_validated'}};if(p.event_policy===Events.POLICY)observed.action_timeline=Events.timeline(p,result,observed);return p.semantic_check_policy==='r15-curve-check-5'?jsonEvidence(observed):observed;}
function directionWindow(plan,requirement,facts,part,lo,hi){
 const group={start_s:lo,end_s:hi};
 if(plan.direction_window_policy!==DIRECTION_WINDOW_POLICY||requirement.scope||requirement.tasks?.length)return group;
 const returned=facts.action_timeline?.events.find(e=>e.kind==='return_start'&&e.part===part);
 if(!returned)return group;
 const windows=facts.windows.filter(w=>w.part===part&&w.end>w.start+TIME&&
  plan.tasks.some(t=>t.id===w.id&&t.part===part&&!['hold','continue'].includes(t.tool)));
 if(windows.length!==1)return {ambiguous:true,compiled_windows:windows.map(w=>({task_id:w.id,interval_s:[w.start,w.end]}))};
 const [w]=windows;
 if(w.end>returned.time_s+TIME)return {ambiguous:true,compiled_windows:[{task_id:w.id,interval_s:[w.start,w.end]}]};
 return {start_s:w.start,end_s:w.end,task_id:w.id,automatic_return_start_s:returned.time_s};
}
function headDirection(body,interval,direction){
 const asset=definition(),joint=asset.regions.left_head_side.owner_joint;
 const forward=t=>{
  const q={...asset.standby,...Object.fromEntries(body.filter(m=>G.parts.head.includes(m.id)).map(m=>[m.id,M.evaluate(m,t,-1)[0]]))};
  return K.transform(K.state(asset,q).mats[joint],[0,0,1],0);
 };
 const from=forward(interval.start_s),to=forward(interval.end_s);
 const components=ME.HEAD_DIRECTIONS[direction].map(name=>{
  const {axis,sign}=ME.PHYSICAL[name],i=axis==='x'?0:1;
  return {direction:name,axis,delta:to[i]-from[i],expected_sign:sign};
 });
 return {from,to,components,pass:components.every(c=>c.delta*c.expected_sign>EPS)};
}
function measuredDirection(part,w,r,binding,body,modern){
 const window=w.task_id?{subject_window:w}:{};
 if(part==='head'&&binding?.headDirection){
  const observed=headDirection(body,w,r.direction);
  return {part,measurement:ME.HEAD_DIRECTION_POLICY,interval_s:[w.start_s,w.end_s],...observed,...window};
 }
 if(part.endsWith('_arm')&&(modern?Object.keys(ME.PHYSICAL):['up','down','outward','inward','forward','backward']).includes(r.direction)&&
    (!modern||binding.space==='hand_fk')){
  const rig=definition(),state=t=>K.state(rig,Object.fromEntries(body.map(m=>[m.id,M.evaluate(m,t,-1)[0]]))).tasks[part==='left_arm'?'left_hand':'right_hand'];
  const axis=['up','down'].includes(r.direction)?1:['forward','backward'].includes(r.direction)?2:0;
  const before=state(w.start_s)[axis],after=state(w.end_s)[axis];
  let sign=modern&&ME.PHYSICAL[r.direction]?.sign!==undefined?ME.PHYSICAL[r.direction].sign:
   ['up','forward'].includes(r.direction)?1:['down','backward'].includes(r.direction)?-1:part==='left_arm'?1:-1;
  if(r.direction==='inward')sign=-sign;
  return {part,axis_m:axis,start:before,end:after,expected_sign:sign,...window,pass:(after-before)*sign>EPS};
 }
 const axis=r.axis||(part==='head'?'yaw':'upper'),m=body.find(model=>model.id===axes[part][axis]);
 const before=M.evaluate(m,w.start_s,-1)[0],after=M.evaluate(m,w.end_s,-1)[0],sign=['decrease','left','down'].includes(r.direction)?-1:1;
 return {part,axis,start:before,end:after,expected_sign:sign,...window,pass:(after-before)*sign>EPS};
}
function verify(p,result,parent,facts=observe(p,result,parent)){const eyeEvents=require('./r15-draft-interface.cjs').usesEventBindings(p.draft_interface_policy),modern=p.semantic_check_policy==='r15-curve-check-5',scoped=['r15-curve-check-2','r15-curve-check-3','r15-curve-check-4','r15-curve-check-5'].includes(p.semantic_check_policy),body=models(result.body.built.motion),eye=models(result.eye.built.motion),T=facts.duration_s,rows=[],lookup=n=>facts.windows.filter(w=>[w.id,w.name,p.tasks.find(t=>t.id===w.id)?.group_name].includes(n));
const resolve=(a,fallback)=>{if(!a)return fallback;if(p.event_policy===Events.POLICY){const t=Events.reference(a,p,facts,parent);if(t===null)throw Error('Missing canonical action event');return t;}if(a.at_s!==undefined)return a.at_s;if(a.task==='parent'){if(!parent)throw Error('Missing parent anchor');return(a.event==='start'?0:parent.motion.Meta.Duration)+(a.offset_s||0);}if(a.task==='group')return(a.event==='start'?0:T)+(a.offset_s||0);const ws=lookup(a.task);if(!ws.length)throw Error('Missing actual event '+a.task);return Math.max(...ws.map(w=>w[a.event||'end']))+(a.offset_s||0);};
const phaseAware=require('./r15-draft-interface.cjs').usesCyclePhases(p.draft_interface_policy);
const linked=require('./r15-draft-interface.cjs').usesLinkedPreservation(p.draft_interface_policy)?
 require('./r15-linked-preservation.cjs'):null;
const directEdits=require('./r15-draft-interface.cjs').usesDirectEdits(p.draft_interface_policy)?
 require('./r15-direct-edits.cjs'):null;
const authoredTask=t=>p.changes.some(c=>c.task===t&&!['linked_return','linked_transition_reflow'].includes(c.field));
const linkedTasks=linked&&parent?facts.parent_diff.unchanged_task_geometry.filter(t=>!authoredTask(t.task)).map(t=>({
 ...t,timing:linked.taskTiming(parent,p,result,p.tasks.find(x=>x.id===t.task))
})):null;
let allEyes;
const eyesPreserved=(excluded=[],window=null)=>{
 const proof=window?linked.eyes(parent,p,result,[],window):allEyes??=linked.eyes(parent,p,result);
 const lane=id=>id.endsWith('.open')?'lid':id.endsWith('.smile')?'smile':'gaze';
 const channels=(proof.channels||[]).filter(row=>!excluded.includes(row.id.split('.')[1]+':'+lane(row.id)));
 return {...proof,channels,pass:!!parent&&channels.every(row=>row.mode)};
};
const excludedSides=sides=>['left','right'].filter(side=>sides.length&&!sides.includes(side)).flatMap(side=>
 ['lid','gaze','smile'].map(lane=>side+':'+lane));
const authoredReturns=p.operation==='create'&&require('./r15-draft-interface.cjs').usesBailianReturnEvents(p.draft_interface_policy)?
 (p.normalization||[]).filter(row=>row.rule==='bailian-observe-authored-return-1').map((row,index)=>({
  ...row.measurement,id:'execution.bailian_return.'+index
 })):[];
for(const originalRequirement of [...p.semantic_contract.requirements,...authoredReturns]){const binding=modern?ME.resolve(originalRequirement,{legacy:!p.measurement_policy,eventPolicy:p.event_policy,eyeEvents,...ME.headDirectionOptions(p)}):null,r=binding?.requirement||originalRequirement;
 if(Arrival.usesPeaks(p.arrival_policy)&&binding?.supported){
  const swing=require('./r15-swing-peaks.cjs');
  const armDirection=r.predicate==='amplitude_larger'&&['up','down'].includes(r.direction)&&r.parts.every(part=>swing.ARMS.includes(part));
  const targetWindows=armDirection?facts.windows.filter(w=>r.parts.includes(w.part)&&
   (!r.tasks?.length||r.tasks.some(ref=>[w.id,w.name,p.tasks.find(t=>t.id===w.id)?.group_name].includes(ref)))):[];
  const hasCycles=targetWindows.length&&targetWindows.every(w=>facts.cycle_observations?.find(o=>o.part===w.part)?.windows
   .some(o=>o.task===w.id&&o.observed_cycles>0));
  const peak=r.endpoint?.kind==='swing_peak'?r:hasCycles?{...r,tasks:targetWindows.map(w=>w.id),
   endpoint:{kind:'swing_peak',extremum:r.direction==='up'?'upper':'lower',relation:'further'}}:null;
  if(peak){
   rows.push({requirement_id:r.id,quote:r.quote,predicate:r.predicate,...swing.measure(peak,p,facts,{body,parent,cycleEvidence,models,phaseAware})});
   continue;
  }
 }
 if(Arrival.supports(p.arrival_policy)&&r.predicate==='arrival_target'&&binding?.supported){
  const parentModels=Arrival.isParentAngleChange(r)&&parent?models(parent.motion):null;
  const bodyState=(curves,t)=>Object.fromEntries(curves.map(m=>[m.id,M.evaluate(m,t,-1)[0]]));
  const measured=Arrival.measure(r,p,facts,{
   bodyAt:t=>bodyState(body,t),
   eyeAt:(id,t)=>{const m=eye.find(m=>m.id===id);return m?M.evaluate(m,t,-1)[0]:null;},
   ...(parentModels?{parent,parentBodyAt:t=>bodyState(parentModels,t)}:{})
  });
  rows.push({requirement_id:r.id,quote:r.quote,predicate:r.predicate,...measured});
  continue;
 }
 if(p.event_policy===Events.POLICY&&binding.supported&&(Events.PREDICATES.includes(r.predicate)||p.event_timing_policy&&r.predicate==="starts_at_event")){
  const spans=(part,lo,hi,taskId)=>{
   const interfacePolicy=require('./r15-draft-interface.cjs');
   const arrival=interfacePolicy.usesSourceArrivalOrder(p.draft_interface_policy)&&r.predicate==='before'&&r.first_event==='arrival';
   const typed=(interfacePolicy.usesCodexLinkedCreate(p.draft_interface_policy)||arrival)&&p.eyes.find(e=>e.id===taskId);
   const eyeAxes=typed?.kind==='gaze'?['x','y']:typed?.kind==='blink'?['open']:
    Expression.isExpression(typed?.kind)?[Expression.axis(typed.kind)]:['open','x','y'];
   const ids=G.parts[part]||(['left_eye','right_eye'].includes(part)?eyeAxes.map(axis=>'logic.'+part.split('_')[0]+'.'+axis):[]);
   const curves=G.parts[part]?body:eye;
   return ids.length&&ids.every(id=>curves.some(m=>m.id===id))?intervals(curves,ids,lo,hi):null;
  };
  const eyeStart=(w,part)=>{
   const event=p.eyes.find(e=>e.id===w.id);
   if(!event)return null;
   const sides=part==='eyes'?['left','right']:[part.split('_')[0]];
   const axes=event.kind==='blink'?['open']:Expression.isExpression(event.kind)?[Expression.axis(event.kind)]:['x','y'];
   const starts=sides.map(side=>{
    const ids=axes.map(axis=>'logic.'+side+'.'+axis);
    if(!ids.every(id=>eye.some(m=>m.id===id)))return null;
    return intervals(eye,ids,w.start,w.end).find(i=>i.moving)?.start??null;
   });
   if(starts.some(t=>t===null)||Math.max(...starts)-Math.min(...starts)>TIME)return null;
   return starts[0];
  };
  const eventTiming=p.event_timing_policy&&r.predicate==="starts_at_event";
  const scope=require('./r15-draft-interface.cjs').usesEyeFollow(p.draft_interface_policy)?
   require('./r15-eye-follow.cjs').observedScope(p,r):r.scope;
  const observation=eventTiming?require("./r15-event-timing.cjs").measureStart(p,r,facts,parent,spans,eyeEvents?eyeStart:null):
   Events.measure(p,scope===r.scope?r:{...r,scope},facts,parent,spans);
  rows.push({requirement_id:r.id,quote:r.quote,predicate:r.predicate,...observation,measurement:{version:eventTiming?p.event_timing_policy:Events.POLICY,unit:'seconds'}});
  continue;
 }
 if(Dwell.supports(p.event_dwell_policy)&&Dwell.role(r)){
  const actual=Dwell.observe(result.body.built.motion,result.eye.built.motion,r);
  rows.push({requirement_id:r.id,quote:r.quote,predicate:r.predicate,status:actual.pass?'satisfied':'violated',actual,
   message:actual.pass?'':'The requested dwell begins only after the final motion reaches standby.'});
  continue;
 }
 let status='satisfied',actual={},message='';try{if(modern&&!binding.supported){rows.push({requirement_id:r.id,quote:r.quote,predicate:r.predicate,status:'insufficient',actual:ME.diagnostic(r,binding),message:'Unsupported measurement combination or missing subject; no empty collection can establish satisfaction.'});continue;}if(modern){const needed=binding.space==='hand_fk'?[...new Set([...G.parts.head,...binding.parts.flatMap(part=>G.parts[part]||[])])]:binding.channels,absent=needed.filter(id=>!(id.startsWith('logic.')?eye:body).some(m=>m.id===id));if(absent.length){rows.push({requirement_id:r.id,predicate:r.predicate,status:'insufficient',message:'Required actual curve channels are absent; no empty measurement is accepted.',actual:{missing_channels:absent,measurement_version:p.measurement_policy||'r15-measurement-1',space:binding.space}});continue;}}const ws=modern&&!r.tasks?.length&&['tempo_slower','tempo_faster','amplitude_smaller','amplitude_larger'].includes(r.predicate)?facts.windows.filter(w=>!w.continuation&&r.parts.includes(w.part)):(r.tasks||[]).flatMap(lookup),other=(r.other_tasks||[]).flatMap(lookup),lo=resolve(r.scope?.from,r.scope?.kind==='all'||!ws.length?0:Math.min(...ws.map(w=>w.start))),hi=resolve(r.scope?.to,r.scope?.kind==='all'||!ws.length?T:Math.max(...ws.map(w=>r.predicate==='hold'||scoped&&r.predicate==='final_state'?w.hold_end:w.end)));if(lo< -TIME||hi>T+TIME||hi<lo)throw Error('Contract interval outside actual timeline');const bodyParts=r.parts.filter(s=>G.parts[s]),eyeSides=[...new Set(r.parts.flatMap(s=>s==='eyes'?['left','right']:s==='left_eye'?['left']:s==='right_eye'?['right']:[]))],ids=modern?(binding.space==='hand_fk'?bodyParts.flatMap(s=>G.parts[s]):binding.channels):bodyParts.flatMap(s=>r.axis?axes[s]?.[r.axis]?[axes[s][r.axis]]:[]:G.parts[s]),movementModels=modern&&['logical_eye','mixed_curve'].includes(binding.space)?body.concat(eye):body,iv=ids.length?intervals(movementModels,ids,lo,hi):[],moving=iv.filter(x=>x.moving),stationary=iv.filter(x=>!x.moving),ranges=ids.map(id=>({id,...range(movementModels.find(m=>m.id===id),lo,hi)}));let pass=true;
switch(r.predicate){
case'tempo_slower':case'tempo_faster':case'amplitude_smaller':case'amplitude_larger':{if(!parent){status='insufficient';break;}actual={tasks:[]};const oldModels=models(parent.motion);let activeTempo=0;for(const w of ws.filter(w=>G.parts[w.part])){const old=parent.r12Body.tasks.find(t=>t.id===w.id),part=p.tasks.find(t=>t.id===w.id)?.part;if(!old||!part){status='insufficient';continue;}const loNew=w.arrival<w.end-TIME?w.arrival:w.start,loOld=old.arrival_s<old.end_s-TIME?old.arrival_s:old.start_s,metrics=(ms,a,b)=>G.parts[part].map(id=>{const m=ms.find(m=>m.id===id),rr=range(m,a,b),legs=runs(m,a,b).filter(l=>l.sign);return{range:rr.max-rr.min,legs,average_leg:legs.length?legs.reduce((v,l)=>v+l.end-l.start,0)/legs.length:0};}).sort((a,b)=>b.range-a.range)[0],before=metrics(oldModels,loOld,old.end_s),after=metrics(body,loNew,w.end),isTempo=r.predicate.startsWith('tempo'),a=isTempo?before.average_leg:before.range,z=isTempo?after.average_leg:after.range,larger=['tempo_slower','amplitude_larger'].includes(r.predicate);if(isTempo&&a>TIME)activeTempo++;actual.tasks.push({task:w.id,before:a,after:z,measurement:isTempo?'actual_nonzero_monotone_leg_average_seconds':'actual_scalar_excursion'});pass=pass&&(larger?z>a+TIME:z<a-TIME);}if(r.predicate.startsWith('tempo')&&eyeSides.length){const measured=require('./r15-channel-tempo.cjs').measureEyes(r,result,parent,{models,runs,range,EPS,TIME});actual.tasks.push(...measured.rows);pass=pass&&measured.pass;activeTempo+=measured.active;if(measured.insufficient)status='insufficient';}if(r.predicate.startsWith('tempo')?!activeTempo:!ws.length)status='insufficient';break;}
case'moves':if(modern&&binding.space==='hand_fk'){actual={interval_s:[lo,hi],space:binding.space,measurements:bodyParts.map(part=>({part,...O.fkMotion(body,definition(),part,lo,hi,binding.axis)}))};pass=actual.measurements.length>0&&actual.measurements.every(x=>x.status==='moving');if(actual.measurements.some(x=>x.status==='insufficient'))status='insufficient';}else if(modern&&p.measurement_policy==='r15-measurement-2'){const subjects=r.parts.map(part=>{const typed=ME.resolve({...r,parts:[part]},ME.headDirectionOptions(p)),observed=intervals(movementModels,typed.channels,lo,hi).filter(x=>x.moving);return{part,space:typed.space,unit:typed.unit,channels:typed.channels,observed_moving_intervals:observed,moving:observed.length>0};});actual={interval_s:[lo,hi],observed_moving_intervals:moving,subjects};pass=subjects.length>0&&subjects.every(s=>s.moving);}else{actual={interval_s:[lo,hi],observed_moving_intervals:moving};pass=moving.length>0;}break;
case'stationary':
 if(r.scope?.kind==='hold_window'&&require('./r15-draft-interface.cjs').usesBilateralGeometry(p.draft_interface_policy)){
  const measured=commonHold(p,facts,body,r.tasks||[]);
  actual=measured.actual;
  const covered=new Set(actual.body_holds?.map(w=>w.part));
  if(measured.insufficient||!bodyParts.length||bodyParts.some(part=>!covered.has(part)))status='insufficient';
  pass=measured.pass&&status!=='insufficient';
  break;
 }
 if(modern&&binding.space==='hand_fk'){actual={interval_s:[lo,hi],space:binding.space,measurements:bodyParts.map(part=>({part,...O.fkMotion(body,definition(),part,lo,hi,binding.axis)}))};pass=actual.measurements.length>0&&actual.measurements.every(x=>x.status==='stationary');if(actual.measurements.some(x=>x.status==='insufficient'))status='insufficient';}else if(modern&&['logical_eye','mixed_curve'].includes(binding.space)){actual={interval_s:[lo,hi],ranges:binding.channels.map(id=>({id,...range(movementModels.find(m=>m.id===id),lo,hi)}))};pass=actual.ranges.length>0&&actual.ranges.every(x=>x.max-x.min<=EPS);}else{actual={interval_s:[lo,hi],ranges:ranges.map(x=>({id:x.id,range:x.max-x.min}))};pass=ranges.length>0&&ranges.every(x=>x.max-x.min<=EPS);}break;
case'direction':{
 actual={parts:[]};
 for(const part of bodyParts){
  const phases=phaseAware?phaseDirectionWindows(r,part,facts,ws,lo,hi):[];
  const segmented=require('./r15-draft-interface.cjs').usesBailianSegments(p.draft_interface_policy);
  const namedWindows=segmented&&r.tasks?.length&&!r.scope&&ws.filter(w=>w.part===part&&w.end>w.start+TIME);
  const windows=phases.length?phases:namedWindows?.length>1?
   namedWindows.map(w=>({start_s:w.start,end_s:w.end,task_id:w.id})):null;
  const w=windows?null:directionWindow(p,r,facts,part,lo,hi);
  if(w?.ambiguous){
   status='insufficient';message='Name the actual task or interval for this direction; several task windows cannot be treated as one.';
   actual.parts.push({part,compiled_windows:segmented?w.compiled_windows.map(({task_id,interval_s})=>({
    task_id,name:p.tasks.find(t=>t.id===task_id)?.name,interval_s,
    observed:measuredDirection(part,{start_s:interval_s[0],end_s:interval_s[1],task_id},r,binding,body,modern)
   })):w.compiled_windows});continue;
  }
  for(const interval of w?[w]:windows){
   const observed=measuredDirection(part,interval,r,binding,body,modern);
   pass=pass&&observed.pass;
   if(!observed.measurement&&!phaseAware)delete observed.pass;
   actual.parts.push(observed);
  }
 }
 if(!bodyParts.length){status='insufficient';message='Direction has no observed body subject';}
 break;}
case'arm_elevation':{const observation=require('./r15-arm-elevation.cjs').measure(r,p,facts,t=>Object.fromEntries(body.map(m=>[m.id,M.evaluate(m,t,-1)[0]])));actual=observation.actual;pass=observation.pass;if(observation.insufficient)status='insufficient';else if(!pass)message='实测到位角度与要求不符';break;}
case'target':{actual={targets:[]};for(const part of bodyParts){const id=axes[part]?.[r.axis],m=body.find(m=>m.id===id);if(!m){status='insufficient';continue;}const raw=M.evaluate(m,hi,-1)[0],bounds=C.G.resolve(C.config,{bodyOnly:true}).ranges[G.IDS.indexOf(id)],normalized=r.axis==='lift'?(raw-bounds[0])/(bounds[1]-bounds[0]):2*(raw-bounds[0])/(bounds[1]-bounds[0])-1;actual.targets.push({part,axis:r.axis,normalized});pass=pass&&Math.abs(normalized-r.value)<1e-5;}break;}
case'cycles':{if(modern){
 const windows=(ws.length?ws:facts.windows).filter(w=>bodyParts.includes(w.part)&&!w.continuation&&w.end>lo&&w.start<hi);
 const policy=require('./r15-draft-interface.cjs');
 const legacyTailCount=Boolean(policy.usesFinishEvents(p.draft_interface_policy)&&parent&&r.origin==='inherited'&&
  p.changes.length&&p.changes.every(c=>c.kind==='set_end')&&
  !policy.usesCyclePhases(parent.r12Plan.draft_interface_policy)&&windows.length&&windows.every(w=>
   facts.parent_diff.unchanged_task_geometry.some(t=>t.task===w.id&&t.unchanged&&t.actual_path_preserved)));
 const measured=bodyParts.map(part=>{
  const single=policy.usesSingleMove(p.draft_interface_policy)&&require('./r15-single-move.cjs').measure(p,r,facts,body,part,runs);
  const linked=part==='head'&&policy.usesCodexLinkedCreate(p.draft_interface_policy)&&
   require('./r15-codex-linked-create.cjs').measureLinkedShake(p,r,windows,body,runs);
  return single||linked||cycleEvidence(body,ws.length?ws:facts.windows,part,lo,hi,{
   phaseAware:phaseAware&&!legacyTailCount,allWindows:facts.windows,allowClosingMove:!r.scope||r.scope.kind!=='interval'});
 });
 actual={parts:measured,expected_total_cycles:r.value,
  ...(legacyTailCount?{legacy_subject_cycles:true,unchanged_parent_tasks:windows.map(w=>w.id)}:{})};pass=measured.length>0&&measured.every(x=>x.status==='measured'&&x.observed_cycles===r.value&&x.windows.every(w=>w.visible_peaks?.counts_match_cycles!==false));if(!pass&&measured.some(x=>x.windows.some(w=>w.visible_peaks?.counts_match_cycles===false)))message='整段可见的摆动峰值与完整回合数不一致。';if(measured.some(x=>x.status!=='measured'))status='insufficient';break;}actual={parts:[]};for(const part of bodyParts){const candidates=G.parts[part].map(id=>{const legs=runs(body.find(m=>m.id===id),lo,hi).filter(x=>x.sign);return{id,legs,observed:Math.floor(legs.length/2)};}).sort((a,b)=>b.legs.length-a.legs.length),dominant=candidates[0];actual.parts.push({part,dominant_channel:dominant.id,observed_cycles:dominant.observed,actual_monotone_legs:dominant.legs});pass=pass&&dominant.observed===r.value;}break;}
case'cycles_delta':{actual={parts:[]};if(!parent||!ws.length){status='insufficient';message='Relative count requires actual parent task windows';break;}const oldModels=models(parent.motion);for(const w of ws){const old=parent.r12Body.tasks.find(t=>t.id===w.id),part=p.tasks.find(t=>t.id===w.id)?.part;if(!old||!G.parts[part]){status='insufficient';continue;}const count=(ms,a,b)=>Math.max(...G.parts[part].map(id=>Math.floor(runs(ms.find(m=>m.id===id),a,b).filter(x=>x.sign).length/2))),oldEvidence=modern?cycleEvidence(oldModels,[{id:old.id,part,start:old.start_s,arrival:old.arrival_s,end:old.end_s,hold_end:old.hold_end_s,cycle_start:old.cycle_start_s,cycle_pattern:old.cycle_pattern,cycle_end:old.cycle_end_s}],part,old.cycle_start_s??old.arrival_s,old.end_s):null,newEvidence=modern?cycleEvidence(body,[w],part,w.cycle_start??w.arrival,w.end,{phaseAware,allWindows:facts.windows}):null,before=modern?oldEvidence.observed_cycles:count(oldModels,old.arrival_s,old.end_s),after=modern?newEvidence.observed_cycles:count(body,w.arrival,w.end);if(modern){actual.parts.push({task:w.id,part,before:oldEvidence,after:newEvidence});if(before===null||after===null){status='insufficient';continue;}}actual.parts.push({task:w.id,part,before_observed_cycles:before,after_observed_cycles:after,delta:after-before,expected_delta:r.value});pass=pass&&after-before===r.value&&(!phaseAware||!newEvidence?.windows.some(row=>row.visible_peaks?.counts_match_cycles===false));}if(!actual.parts.length)status='insufficient';break;}
case'hold':if(require('./r15-draft-interface.cjs').usesArrivalHolds(p.draft_interface_policy)){
 const curves=body.concat(eye),policy=require('./r15-draft-interface.cjs'),useCommon=policy.usesCodexCommonClock(p.draft_interface_policy);
 const explicitWindow=policy.usesCodexStageScope(p.draft_interface_policy)&&r.scope?.kind==='interval'?{lo,hi}:undefined;
 actual=(useCommon?Hold.measureCommonClock(p,r,facts,curves,{explicitWindow}):null)??Hold.measure(p,result,r,curves,{lo,hi,intervals});
 pass=actual.pass;
 if(!pass)message='停留必须发生在指定动作的实际到位姿态，回位后或其他姿态的静止时间不计入。';
}else if(eyeSides.length&&ws.some(w=>w.eye_kind)){
 const holds=expressionRequirements(ws,eye,eyeSides,null,lo,hi,r.scope);
 actual={holds,expected_duration_s:r.value};
 pass=eyeSides.every(side=>holds.some(h=>h.side===side&&h.observed&&h.observed.max-h.observed.min<=EPS&&
  Math.abs(h.duration_s-r.value)<=TIME));
}else{
 actual={interval_s:[lo,hi],observed_stationary:stationary};
 pass=stationary.some(x=>Math.abs(x.end-x.start-r.value)<=TIME);
}break;
case'starts_at':actual={observed_start_s:moving[0]?.start??null,expected_s:r.value};pass=actual.observed_start_s!==null&&Math.abs(actual.observed_start_s-r.value)<=TIME;break;
case'ends_at':actual={observed_end_s:moving.at(-1)?.end??null,expected_s:r.value};pass=actual.observed_end_s!==null&&Math.abs(actual.observed_end_s-r.value)<=TIME;break;
case'total_duration':actual={actual_s:T,expected_s:r.value};pass=Math.abs(T-r.value)<=TIME;break;
case'moving_duration':actual={observed_motion_s:moving.reduce((n,x)=>n+x.end-x.start,0),stationary_intervals:stationary};pass=Math.abs(actual.observed_motion_s-r.value)<=TIME;break;
case'before':actual={first_end_s:ws.length?Math.max(...ws.map(w=>w.hold_end)):null,second_start_s:other.length?Math.min(...other.map(w=>w.start)):null};pass=actual.first_end_s!==null&&actual.second_start_s!==null&&actual.first_end_s<=actual.second_start_s+TIME;break;
case'parallel':actual={overlap_s:ws.length&&other.length?Math.min(...ws.concat(other).map(w=>w.end))-Math.max(...ws.concat(other).map(w=>w.start)):0};pass=actual.overlap_s>TIME;break;
case'final_state':if(r.state==='hold'&&r.scope?.kind==='all'&&r.tasks?.length&&bodyParts.length&&!eyeSides.length&&
 (require('./r15-draft-interface.cjs').usesCodexPlaybackEnding(p.draft_interface_policy)||
  require('./r15-draft-interface.cjs').usesSourceMotion(p.draft_interface_policy))){
 actual={endpoint_s:T,channels:bodyParts.flatMap(part=>{
  const windows=ws.filter(w=>w.part===part);
  if(windows.length!==1)return [{part,pass:false}];
  const [window]=windows;
  const from=window.hold_end;
  return ids.filter(id=>G.parts[part].includes(id)).map(id=>{
   const curve=body.find(m=>m.id===id),expected=M.evaluate(curve,from,-1)[0];
   const observed=range(curve,from,T),final=M.evaluate(curve,T,-1);
   return {id,expected,observed,from_s:from,pass:Math.abs(observed.min-expected)<=EPS&&
    Math.abs(observed.max-expected)<=EPS&&require('./runtime-v04/dasheng-nod-curve.cjs').atRest(result.body.built.plan,id,T,final,EPS)};
  });
 })};
 pass=actual.channels.length>0&&actual.channels.every(c=>c.pass);
}else if(r.state==='hold'&&ws.some(w=>w.eye_kind)&&(!r.scope||r.scope.kind==='all')){
 actual={endpoint_s:T,channels:eyeSides.flatMap(side=>ws.filter(w=>w.eye_kind&&[side+'_eye','eyes'].includes(w.part))
  .map(w=>{
   const id='logic.'+side+'.'+Expression.axis(w.eye_kind);
   const curve=eye.find(m=>m.id===id);
   const observed=range(curve,w.arrival,T);
   return {id,expected:M.evaluate(curve,w.arrival,-1)[0],observed};
  }))};
 pass=eyeSides.length>0&&eyeSides.every(side=>actual.channels.some(c=>c.id.startsWith('logic.'+side+'.')))&&
  actual.channels.every(c=>Math.abs(c.observed.min-c.expected)<=EPS&&Math.abs(c.observed.max-c.expected)<=EPS);
}else if(!scoped){actual={channels:body.map(m=>({id:m.id,final:M.evaluate(m,T,-1),standby:G.standby[m.id]}))};pass=actual.channels.filter(x=>!ids.length||ids.includes(x.id)).every(x=>r.state==='standby'?Math.abs(x.final[0]-x.standby)<EPS:Math.abs(x.final[1])<EPS&&Math.abs(x.final[2])<EPS);}else{const selected=[...body.filter(m=>ids.includes(m.id)).map(m=>({model:m,standby:G.standby[m.id]})),...eye.filter(m=>eyeSides.some(side=>m.id.startsWith('logic.'+side+'.'))).map(m=>({model:m,standby:m.id.endsWith('.open')?1:0}))];actual={endpoint_s:hi,interval_s:[lo,hi],channels:selected.map(({model,standby})=>({id:model.id,final:M.evaluate(model,hi,-1),standby}))};pass=actual.channels.length>0&&actual.channels.every(x=>require('./runtime-v04/dasheng-nod-curve.cjs').atRest(result.body.built.plan,x.id,hi,x.final,EPS)&&(r.state!=='standby'||Math.abs(x.final[0]-x.standby)<EPS));}break;
case'eye_direction':{
 const A=require('./r15-motion-amplitude.cjs');
 actual={sides:[]};
 if(!A.gazeTarget(r.direction)){status='insufficient';break;}
 for(const side of eyeSides){
  const x=eye.find(m=>m.id==='logic.'+side+'.x'),y=eye.find(m=>m.id==='logic.'+side+'.y');
  const times=uniq([lo,hi,...M.analyzeModel(M.clipModel(x,lo,hi)).critical,...M.analyzeModel(M.clipModel(y,lo,hi)).critical]);
  const targets=A.gazeTargets(p,r,side);
  const measured=targets.map(target=>({target,hit:times.find(t=>
   Math.abs(M.evaluate(x,t,-1)[0]-target.x)<EPS&&Math.abs(M.evaluate(y,t,-1)[0]-target.y)<EPS)}));
  const {target,hit}=measured.find(row=>row.hit!==undefined)||measured[0];
  actual.sides.push({side,target,arrival_s:hit??null});
  pass=pass&&hit!==undefined;
 }
 break;
}
case'blink_count':{
 if(r.scope?.kind==='hold_window'&&require('./r15-draft-interface.cjs').usesActionShapes(p.draft_interface_policy)){
  const x=holdWindowBlink(p,facts,body,eye,eyeSides,r.tasks||[],T);
  actual=x.actual;
  if(x.insufficient)status='insufficient';
  pass=x.pass&&actual.sides.length>0&&actual.sides.every(s=>s.observed===r.value);
 }else{
  actual={sides:eyeSides.map(side=>{
   const curve=eye.find(m=>m.id==='logic.'+side+'.open');
   if(!phaseAware)return {side,observed:blink(curve,lo,hi)};
   const complete=observedBlinks(curve,result,side,T).filter(c=>c.start>=lo-TIME&&c.end<=hi+TIME);
   return {side,observed:complete.length,complete_blinks_s:complete.map(c=>[c.start,c.end])};
  })};
  pass=actual.sides.length>0&&actual.sides.every(s=>s.observed===r.value);
 }
 break;
}
case'eyelid_level':case'smile_level':{
 const kind=Expression.predicates[r.predicate];
 const fullInterval=require('./r15-draft-interface.cjs').usesCodexCommonClock(p.draft_interface_policy)&&r.scope?.kind==='interval';
 const measured=fullInterval?eyeSides.flatMap(side=>{
  const channel='logic.'+side+'.'+Expression.axis(kind),model=eye.find(m=>m.id===channel);
  const subjects=ws.filter(w=>w.eye_kind===kind&&[side+'_eye','eyes'].includes(w.part)&&w.arrival<=lo+TIME);
  return model&&subjects.length&&hi>lo+TIME?[{side,id:channel,tasks:subjects.map(w=>w.id),
   interval_s:[lo,hi],duration_s:hi-lo,observed:range(model,lo,hi)}]:[];
 }):expressionRequirements(ws,eye,eyeSides,kind,lo,hi,r.scope);
 actual={expected_level:r.value,measured};
 pass=eyeSides.every(side=>measured.some(m=>m.side===side))&&measured.every(m=>m.observed&&
  Math.abs(m.observed.min-r.value)<=EPS&&Math.abs(m.observed.max-r.value)<=EPS);
 if(r.predicate==='eyelid_level'&&require('./r15-draft-interface.cjs').usesCodexLidApproach(p.draft_interface_policy)){
  const approach=require('./r15-eyelid-approach.cjs').observe(p,r,facts,eye,runs);
  if(approach?.length){
   actual.eyelid_approach=approach;
   if(approach.some(row=>!row.pass)){
    pass=false;
    message='Actual eyelid closes below the requested level before the linked transition without an explicitly required earlier closure or blink. Keep the linked start and transition from the real initial state.';
   }
  }
 }
 if(!measured.length)status='insufficient';
 break;
}
case'open':actual={sides:eyeSides.map(side=>({side,...range(eye.find(m=>m.id==='logic.'+side+'.open'),lo,hi)}))};pass=actual.sides.length>0&&actual.sides.every(x=>Math.abs(x.min-1)<EPS&&Math.abs(x.max-1)<EPS);break;
case'preserve_body':if(linked&&parent&&(!r.scope||r.scope.kind==='all')){actual=linked.body(parent,p,result,bodyParts.length?bodyParts:ME.BODY);pass=actual.pass;}else if(['r15-curve-check-3','r15-curve-check-4','r15-curve-check-5'].includes(p.semantic_check_policy)&&bodyParts.length>0&&(bodyParts.length<3||r.scope&&r.scope.kind!=='all')){actual=require('./r15-edit-evidence.cjs').scopedBody(parent,result,bodyParts,lo,hi);pass=actual.pass;}else{actual={byte_identical:facts.parent_diff?.body_byte_identical};const tail=facts.parent_diff?.body_static_tail;if(tail)actual.static_tail=tail;pass=actual.byte_identical===true||tail?.pass===true;}break;
case'preserve_duration':actual={before:facts.parent_diff?.body_duration_before,after:T};pass=actual.before!==undefined&&Math.abs(actual.before-T)<=TIME;break;
case'preserve_eyes':{
 const sides=require('./r15-draft-interface.cjs').usesEyeScope(p.draft_interface_policy)?
  require('./r15-eye-scope.cjs').preservedSides(r):[];
 if(linked){
  actual=eyesPreserved(excludedSides(sides),r.scope?.kind==='interval'?[lo,hi]:null);
  pass=actual.pass;break;
 }
 if(sides.length===1&&parent){
  const other=sides[0]==='left'?'right':'left';
  actual=require('./r15-edit-evidence.cjs').eyeChannels(parent,result,[other+':lid',other+':gaze',...(result.eye.plan.schema_version==='eye-plan-3'||parent.eyePlan.schema_version==='eye-plan-3'?[other+':smile']:[])],
   {allowStaticTail:facts.parent_diff?.body_static_tail?.pass===true});
  pass=actual.pass;
 }else{actual={byte_identical:facts.parent_diff?.eye_byte_identical};pass=actual.byte_identical===true;}
 break;}
case'preserve_eye_relations':{
 const sides=directEdits?eyeSides:[];
 actual=linked?(r.tasks?.length?linked.eyeEvents(parent,p,result,r.tasks,sides.length?sides:null):
  eyesPreserved(excludedSides(sides),directEdits&&r.scope?.kind==='interval'?[lo,hi]:null)):
  require('./r15-edit-evidence.cjs').eyes(parent,p,result,r.tasks||[]);
 pass=actual.pass;break;
}
case'preserve_unselected':actual={unchanged:linkedTasks||facts.parent_diff?.unchanged_task_geometry.filter(t=>!p.semantic_contract.edit_scope.task_ids.some(id=>id===t.task||['r15-curve-check-3','r15-curve-check-4','r15-curve-check-5'].includes(p.semantic_check_policy)&&p.tasks.find(x=>x.id===t.task)?.name===id))};if(directEdits&&bodyParts.length&&actual.unchanged)actual.unchanged=actual.unchanged.filter(t=>bodyParts.includes(p.tasks.find(x=>x.id===t.task)?.part));pass=!!actual.unchanged&&actual.unchanged.every(t=>t.unchanged&&t.actual_path_preserved&&t.timing?.pass!==false);break;
case'in_region':case'forbidden_region':{actual={certificates:bodyParts.filter(s=>s.endsWith('_arm')).map(part=>({part,...O.outside(body,definition(),part,r.region,lo,hi,r.predicate==='in_region')}))};if(!actual.certificates.length)status='insufficient';else if(actual.certificates.some(x=>x.status==='violated'))pass=false;else if(actual.certificates.some(x=>x.status==='insufficient'))status='insufficient';break;}
case'design_intent':status='requires_independent_review';actual={reason:'Open expression/naturalness is not a scalar proof'};break;
default:status='insufficient';message='No measurable predicate implementation';}
if(['r15-curve-check-4','r15-curve-check-5'].includes(p.semantic_check_policy)){
 if(r.predicate==='cycles')actual.expected_total_cycles=r.value;
 // A direction or terminal-state modifier is a conjunction, never ignored.
 if(r.predicate==='moves'&&(r.direction||r.state)){
  actual.conjuncts=[];for(const predicate of [...(r.direction?[binding?.space==='logical_eye'?'eye_direction':'direction']:[]),...(r.state?['final_state']:[])]){const atom={...r,predicate};const probe={...p,semantic_contract:{...p.semantic_contract,requirements:[atom]}};const checked=verify(probe,result,parent,facts).rows[0];actual.conjuncts.push(checked);if(!['satisfied','requires_independent_review'].includes(checked.status)){pass=false;message='A stated semantic modifier is not satisfied by the actual curves';}}
 }
 if(!pass&&r.predicate==='moves'&&hi-lo<=TIME)message='Zero-length/end-only scope cannot establish movement. Keep the movement requirement; select the actual movement interval and express final hold separately.';
}
if(p.event_timing_policy){const returns=require("./r15-event-timing.cjs").returnDuringTerminalHold(facts,r);if(returns.length){pass=false;actual={...actual,unexpected_return_starts:returns};message="Actual return conflicts with the requested final pose hold.";}}
if(!pass&&status==='satisfied')status='violated';if(!bodyParts.length&&!eyeSides.length&&!['design_intent','preserve_body','preserve_duration','preserve_eyes','preserve_unselected','before','parallel','total_duration'].includes(r.predicate)){status='insufficient';message='No actual subject to measure';}rows.push({requirement_id:r.id,quote:r.quote,predicate:r.predicate,status,actual,...(modern?{measurement:{version:p.measurement_policy||'r15-measurement-1',space:binding.space,unit:binding.unit,normalization:binding.normalization}}:{}),...(message?{message}:{})});
}catch(e){rows.push({requirement_id:r.id,quote:r.quote,status:'insufficient',message:e.message});}}
const unifiedCadence=require('./r15-draft-interface.cjs').usesUnifiedCadence(p.draft_interface_policy);
if(unifiedCadence)
 rows.push(...require('./r15-blink-cadence.cjs').check(p,eye,result.eye.plan.actions));
const terminalBlinkDwell=p.normalization?.find(row=>row.rule==='bailian-stage-terminal-blink-dwell-1');
if(terminalBlinkDwell)rows.push(require('./r15-blink-cadence.cjs').checkTerminalDwell(terminalBlinkDwell,eye,result.eye.plan.actions,T));
if(require('./r15-draft-interface.cjs').usesCycleCadence(p.draft_interface_policy))
 rows.push(...require('./r15-cycle-cadence.cjs').check(p,body,facts.windows,cycleEvidence,{verifyNew:unifiedCadence}));
if(require('./r15-draft-interface.cjs').usesEditSpeed(p.draft_interface_policy))
 rows.push(...require('./r15-edit-speed.cjs').check(result,body,eye));
const Ending=require('./r15-default-ending.cjs');
if(Ending.checksResult(p))rows.push(Ending.checkCurves(p,body,eye,T,result.body.built.plan));
if(require('./r15-draft-interface.cjs').usesCreateEvents(p.draft_interface_policy))rows.push(...require('./r15-create-events.cjs').verify(p,facts));
if(require('./r15-eye-clock.cjs').enabled(p))rows.push(...require('./r15-eye-clock.cjs').verify(p,result,facts));
else if(directEdits)rows.push(...directEdits.verifyGazeReturns(p,result));
if(require('./r15-draft-interface.cjs').usesPausedLift(p.draft_interface_policy))rows.push(...require('./r15-paused-lift.cjs').verify(p,facts.windows,body));
const scope=p.semantic_contract.edit_scope;
if(parent){
 for(const t of linkedTasks||facts.parent_diff.unchanged_task_geometry){
  if(!linked&&p.changes.some(c=>c.task===t.task))continue;
  if(!t.unchanged||!t.actual_path_preserved||t.timing?.pass===false)rows.push({requirement_id:'edit_scope.unselected.'+t.task,
   status:'violated',actual:t,message:linked?'Untouched motion differs from its measured parent path or verified event anchor':'Untouched actual polynomial path changed'});
 }
 if(scope.body==='preserve'&&!facts.parent_diff.body_byte_identical&&facts.parent_diff.body_static_tail?.pass!==true){
  const evidence=linked?.body(parent,p,result,ME.BODY);
  if(!evidence?.pass)rows.push({requirement_id:'edit_scope.body',status:'violated',actual:evidence||facts.parent_diff});
 }
 if(scope.preserve_duration&&Math.abs(parent.motion.Meta.Duration-T)>TIME)rows.push({requirement_id:'edit_scope.duration',status:'violated',actual:facts.parent_diff});
 if(scope.eyes==='preserve'&&['r15-curve-check-3','r15-curve-check-4','r15-curve-check-5'].includes(p.semantic_check_policy)){
  const evidence=linked?eyesPreserved():require('./r15-edit-evidence.cjs').eyes(parent,p,result);
  if(!evidence.pass)rows.push({requirement_id:'edit_scope.eyes',status:'violated',actual:evidence,message:'Inherited eye curves or event relationships changed'});
 }else if(scope.eyes==='preserve'&&!facts.parent_diff.eye_byte_identical){
  const before=parent.eyePlan.actions,after=result.eye.plan.actions,sem=a=>({kind:a.kind,eyes:a.eyes,cycles:a.cycles,target:a.target,binding:a.binding.task_ids});
  if(V.hash(before.map(sem))!==V.hash(after.map(sem)))rows.push({requirement_id:'edit_scope.eyes',status:'violated',message:'Unselected eye content/relationships changed'});
 }
}
if(parent&&(p.eye_only||linked)&&p.eye_edit_channels){
 const evidence=linked?eyesPreserved(p.eye_edit_channels):require('./r15-edit-evidence.cjs').eyeChannels(parent,result,p.eye_edit_channels,
  {allowStaticTail:facts.parent_diff.body_static_tail?.pass===true});
 rows.push({requirement_id:'edit_scope.eye_channels',predicate:'preserve_unedited_eye_channels',status:evidence.pass?'satisfied':'violated',actual:evidence,
  message:linked?'Unedited eye curves follow the original motion and verified event relations':'Unedited logical eye curves must match the parent over the full timeline'});
}
const designedDwell=Dwell.requested(p);
if(designedDwell?.origin==='system_design'){
 const actual=Dwell.observe(result.body.built.motion,result.eye.built.motion,designedDwell);
 rows.push({requirement_id:'execution.post_return_dwell',quote:designedDwell.quote,predicate:'hold',
  status:actual.pass?'satisfied':'violated',actual,
  message:actual.pass?'':'The designed dwell must start after the final return reaches standby.'});
}
const checked={pass:rows.every(r=>['satisfied','requires_independent_review'].includes(r.status)),method:modern?'r15-observed-curves-2':VERSION,rows:scoped?evidenceNumber(rows):rows,facts_sha256:V.hash(facts),hard_checks_not_waivable:true};return modern?jsonEvidence(checked):checked;}
module.exports={VERSION,DIRECTION_WINDOW_POLICY,HEAD_DIRECTION_POLICY:ME.HEAD_DIRECTION_POLICY,EPS,TIME,observe,verify,runs,intervals,blink,models,cycleEvidence};
