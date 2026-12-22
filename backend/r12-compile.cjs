'use strict';
// Parametric tools over trusted input domains. Never opens a recorded motion curve.
const C=require('./runtime-v04/generated.cjs'),Core=require('./runtime-v04/core.cjs'),P=require('./r12-plan.cjs'),V=require('./plan-version.cjs'),Cadence=require('./r15-cycle-cadence.cjs'),TargetRange=require('./r15-target-range.cjs'),M=Core.M;
const axes={left_arm:{upper:'Param46',lower:'Param50'},right_arm:{upper:'Param23',lower:'Param26'},head:{yaw:'ParamAngleX',pitch:'ParamAngleY',roll:'ParamAngleZ',lift:'ParamAngleZ2'}},ranges=Core.G.resolve(Core.config,{bodyOnly:true}).ranges;
function pose(part,p){const out={};for(const [k,v]of Object.entries(p||{})){const id=axes[part]?.[k];if(!id)P.fail('TOOL','目标轴不属于所选部位',{part,axis:k});if(!Number.isFinite(v)||v< -1||v>1||k==='lift'&&v<0)P.fail('RANGE','单位化目标越界',{part,axis:k,value:v});const [lo,hi]=ranges[C.IDS.indexOf(id)];out[id]=k==='lift'?lo+(hi-lo)*v:lo+(hi-lo)*(v+1)/2;}return out;}
const subset=(q,part)=>Object.fromEntries(C.parts[part].map(id=>[id,q[id]]));
const Dasheng=require('./r15-dasheng-293.cjs');
const ReferenceNod=require('./runtime-v04/dasheng-nod-curve.cjs');
const SourceMotion=require('./r15-source-motion.cjs');
const fixedReturnSeconds=design=>['user_explicit','transaction_seconds'].includes(design?.duration_kind);
const TRACK_ASSEMBLY_POLICY='migo-track-gaps-once-1';
const restingFlow={continuous:true,from:{},to:{}};
const legacyFlow={continuous:false,from:{},to:{}};
function inheritedFlow(parent,task){
 const stage=parent?.bodyPlan?.stages?.find(s=>s.id==='body');
 const points=stage?.tracks.find(t=>t.part===task.part)?.generated?.points||[];
 if(!points.some(point=>point.flow))return task.points.map(()=>legacyFlow);
 const inTask=points.filter(point=>stage.start_s+point.move_start_s>=task.start_s-1e-8&&
  stage.start_s+point.arrival_s<=task.end_s+1e-8);
 if(inTask.length!==task.points.length)P.fail('PARENT','无法绑定父版保留轨迹的关键点',{
  task:task.id,part:task.part,expected_points:task.points.length,parent_points:inTask.length
 });
 return inTask.map(point=>point.flow||legacyFlow);
}
function removeLegacyTrackPadding(row){
 const window=row.hold_end_s-row.start_s;
 const recorded=row.points.reduce((sum,point)=>sum+point.move_s+point.hold_s,0);
 const padding=recorded-window;
 if(Math.abs(padding)<=1e-8)return;
 const lastPoint=row.points.at(-1);
 // Older plans saved track waits on the task's last waypoint. Recover only
 // that padding; the task's own motion and end-hold are part of its window.
 if(!Number.isFinite(padding)||padding<0||!lastPoint||padding>lastPoint.hold_s+1e-8)
  P.fail('TRACK_TIMING','父版任务时间与已保存的关键点不一致',{task:row.id,task_s:window,waypoints_s:recorded});
 lastPoint.hold_s=Math.max(0,lastPoint.hold_s-padding);
}
// Scale local target designs before curve compilation. A common configured reference
// keeps a global amplitude change coherent across consecutive poses. Local amplitude
// still uses the actual incoming pose. No mechanical output curve is rescaled.
function targetDesign(p,t,raw,incoming,designFactor=1){const semantic=p.semantic_contract?.schema==='migo-intent-1',current=p.generation_policy==='parameterized-generated-tools-3',local=t.amplitude||1,global=p.amplitude;return Object.fromEntries(Object.entries(raw).map(([id,v])=>{const desired=current?C.standby[id]+global*(v-C.standby[id]):v;const fit=!semantic&&['migo-local-semantics-6','migo-local-semantics-7'].includes(p.language_policy)&&require('./r12-requirements.cjs').adjustableTimedTarget(t,p)?designFactor:1;return[id,incoming[id]+fit*(current?local:local*global)*(desired-incoming[id])];}));}
function headAt(axesDesign,incoming,time){
 return Object.fromEntries(axesDesign.map(({channel,value,seconds})=>{
  const id=axes.head[channel],target=pose('head',{[channel]:value})[id],start=incoming[id];
  return [id,start+(target-start)*Math.min(1,time/seconds)];
 }));
}

function build(p,{freeScale=1,tail_s=0,designFactor=1,measureOnly=false,parent=null,neckPathScale=1}={}){const semantic=p.semantic_contract?.schema==='migo-intent-1',modern=semantic||['migo-local-semantics-6','migo-local-semantics-7'].includes(p.language_policy),taskRows=[],pending=new Map((p.tasks.length?p.tasks:[{id:'runtime_eyes_hold',name:'身体静止',part:'head',tool:'hold',duration_s:semantic&&p.ledger.total_s?p.ledger.total_s:1,fields:semantic&&p.ledger.total_s?{duration_s:{kind:'user_explicit'}}:{},source:{kind:'runtime_policy',rule:'eyes-only-neutral-body'}}]).slice().sort((a,b)=>(a.start?.after?Infinity:a.start?.at_s||0)-(b.start?.after?Infinity:b.start?.at_s||0)).map(t=>[t.id,t])),events=new Map(),tracks={},adjustments=[],solverCalls=[];let passes=0;
const hardwareRanges=p.hardware_profile===Dasheng.PROFILE?Dasheng.bounds(C.IDS,ranges):ranges;
const arrivalHolds=semantic&&require('./r15-draft-interface.cjs').usesArrivalHolds(p.draft_interface_policy);
const poseTimeline=semantic&&require('./r15-draft-interface.cjs').usesPoseTimeline(p.draft_interface_policy)?
 require('./r15-pose-timeline.cjs'):null;
const boundTargets=semantic&&require('./r15-draft-interface.cjs').usesTargetClamping(p.draft_interface_policy);
const EditSpeed=require('./r15-edit-speed.cjs'),speedContext=semantic?EditSpeed.forParent(p,parent):null;
const sideTransfer=semantic&&parent?require('./r15-bailian-local-edits.cjs').armTiming(p,parent):null;
const neckProjection=semantic&&require('./r15-draft-interface.cjs').usesLocalRepairs(p.draft_interface_policy)?
 require('./r15-neck-projection.cjs'):null;
const find=name=>p.tasks.filter(t=>t.id===name||t.name===name||t.group_name===name);
const stageTiming=require('./r15-stage-timing.cjs');
function ref(name,event='end',ownerId=null){
 const stage=stageTiming.stageFor(p,name,event);
 return stage?stageTiming.resolve(stage,(member,kind)=>trackRef(member,kind,ownerId)):trackRef(name,event,ownerId);
}
function trackRef(name,event,ownerId){const owner=p.tasks.find(t=>t.id===ownerId),a=(semantic||p.language_policy==='migo-local-semantics-7')&&name==='prior_tasks'&&owner?p.tasks.filter(t=>t.ordinal<owner.ordinal):find(name);const eye=require('./r15-eye-clock.cjs').predecessor(p,name);
if(eye)return require('./r15-eye-clock.cjs').bodyAnchor(p,eye,event,(n,k)=>ref(n,k,ownerId));
if(!a.length)P.fail('REFERENCE','找不到时间引用任务',{name});if(a.some(t=>!events.has(t.id)))return null;return Math.max(...a.map(t=>{
 if(!p.event_policy)return events.get(t.id)[event+'_s'];
 const v=require('./r15-events.cjs').compilerField(event,events.get(t.id));
 if(!Number.isFinite(v))P.fail('REFERENCE','指定任务没有该动作事件',{name,event,task_id:t.id});
 return v;
 }));}
// A continuation extends the original track, not a separately replayed source.
const continuations=new Map();for(const t of p.tasks.filter(t=>t.tool==='continue'||t.continues)){const previous=find(t.continues).filter(a=>a.part===t.part&&a.id!==t.id);if(previous.length!==1)P.fail('REFERENCE','继续运动没有唯一同侧原任务',{task:t.name});continuations.set(previous[0].id,t);pending.delete(t.id);}
function nextByStart(){
 return [...pending].map(entry=>{
  const [,task]=entry,kept=p.preserved_tasks?.find(row=>row.id===task.id);
  const time=kept?kept.start_s:task.start?.after?
   ref(task.start.after,task.start.event||'end',task.id):task.start?.at_s??0;
  return {entry,time:time===null?Infinity:time+(kept?0:task.start?.offset_s||0)};
 }).sort((a,b)=>a.time-b.time||
  Number(b.entry[1].part==='head')-Number(a.entry[1].part==='head')).map(item=>item.entry);
}
while(pending.size){if(++passes>p.tasks.length+2)P.fail('TIME','动作时间关系存在循环或缺少引用',{tasks:[...pending.values()].map(t=>t.name)});let progress=false;
for(const [id,t]of poseTimeline?nextByStart():pending){const kept=(semantic||['migo-edit-scope-2','migo-edit-scope-3','migo-edit-scope-4','migo-edit-scope-5'].includes(p.edit_policy))&&p.preserved_tasks?.find(x=>x.id===id);if(kept){const row=structuredClone(kept);if(p.track_assembly_policy===TRACK_ASSEMBLY_POLICY)removeLegacyTrackPadding(row);row.source=t.source;taskRows.push(row);events.set(id,row);pending.delete(id);progress=true;if(poseTimeline)break;continue;}const dep=t.start?.after,ev=t.start?.event||'end',at=dep?ref(dep,ev,id):t.start?.at_s||0;if(at===null)continue;let start=at+(t.start?.offset_s||0);if(!semantic&&modern&&dep&&t.start?.event==='end'&&!P.literals(t.quote).some(n=>n.unit==='seconds')&&!/同时|期间|立刻|立即|马上|到位那/.test(t.quote)){const owner=taskRows.find(x=>x.part===t.part&&[x.id,x.name,p.tasks.find(a=>a.id===x.id)?.group_name].includes(dep));if(owner&&start<owner.hold_end_s-1e-8){const before=start;start=owner.hold_end_s+(t.start.offset_s||0);adjustments.push({rule:'same-channel-after-release-1',task:t.id,before_s:before,effective_s:start,owner:owner.id,reason:'A subsequent same-channel design cannot interrupt the preceding hold; explicit start times are never shifted'});}}const ownBefore=taskRows.filter(x=>x.part===t.part&&x.start_s<=start).sort((a,b)=>a.end_s-b.end_s).at(-1),headBefore=taskRows.filter(x=>x.part==='head'&&x.hold_end_s<=start+1e-8).sort((a,b)=>a.hold_end_s-b.hold_end_s).at(-1),incoming={...C.standby,...(ownBefore?subset(ownBefore.outgoing,t.part):{}),...(headBefore?subset(headBefore.outgoing,'head'):{})};if(poseTimeline){
 const own=poseTimeline.heldAt(taskRows,t.part,start);
 if(own.pose)Object.assign(incoming,own.pose);
 if(t.part!=='head'){
  const head=poseTimeline.heldAt(taskRows,'head',start);
  if((t.tool==='near_head'||t.tool==='region'&&t.region?.includes('head'))&&head.moving)
   P.fail('TOOL_CONFLICT','右侧或左侧的头旁到位需要头部先停稳',{task:{id,part:t.part,region:t.region},actual_start_s:start,
    moving_head_interval_s:[head.moving.start_s,head.moving.end_s],
    allowed_fix:'Bind this arm movement to the actual head arrival or a specified hold interval.'});
  if(head.pose)Object.assign(incoming,head.pose);
 }
}
const tempo=(t.tempo||1)*p.tempo,amp=(t.amplitude||1)*p.amplitude,cycles=t.cycles||2,locked=semantic?['user_explicit','contract_bound_design_time'].includes(t.fields.duration_s?.kind):t.fields.duration_s?.kind==='user_explicit';const cadence=t.fields.duration_s?.kind===Cadence.KIND?t.fields.duration_s:null,cadenceScale=cadence?cadence.reference_tempo/tempo:1;let requested=t.duration_s,duration=requested?(cadence?requested*cadenceScale:locked?requested:requested*freeScale/tempo):null,continuation=continuations.get(id);const fitFactor=!semantic&&modern&&require('./r12-requirements.cjs').adjustableTimedTarget(t,p)?designFactor:1;if(modern&&t.hold_window)duration=t.duration_s;if(fitFactor!==1)adjustments.push({rule:'bounded-local-target-for-locked-time-1',task:id,factor:fitFactor,requested_pose:t.pose||null,requested_excursion:t.excursion||null,reason:'Re-solve unrequested local targets before curve compilation to fit a locked motion/window; no output angles or limits are rescaled'});
let continuationAnchor=null;if(continuation){const sourced=!semantic&&p.ledger.clauses.find(c=>/继续|保持运动|再摆动/.test(c.quote)&&c.parts.includes(t.part)&&c.numbers.some(n=>n.unit==='seconds')),joins=p.tasks.filter(x=>x.part!==t.part&&x.start?.at_s!==undefined&&x.fields.start_at_s?.kind==='user_explicit');let anchor;if(sourced&&joins.length===1){anchor=joins[0].start.at_s;adjustments.push({task:continuation.id,rule:'source-anchored-continuation-2',requested:continuation.start,effective_s:anchor,source:P.span(p.original_input,sourced.quote),reason:'Use the uniquely sourced join event; model dependency is a design interpretation'});}else if(continuation.start?.after&&find(continuation.start.after).some(x=>x.id===id)){anchor=start+(continuation.start.event==='end'?(duration||(1.2+2*cycles*.65)*freeScale/tempo):0)+(continuation.start.offset_s||0);}else anchor=continuation.start?.after?ref(continuation.start.after,continuation.start.event||'start'):continuation.start?.at_s;if(anchor===null)continue;if(!Number.isFinite(anchor)||!continuation.duration_s)P.fail('TIME','继续运动需要加入事件和持续秒数',{task:continuation.name});continuationAnchor=anchor;duration=anchor+continuation.duration_s-start;requested=duration;}
// Independently recover a sourced continuation interval when the model uses one task.
const clauses=p.ledger.clauses,partWord=t.part==='right_arm'?/右(?:手|臂|胳膊)/:/左(?:手|臂|胳膊)/,keep=semantic?[]:clauses.filter(c=>partWord.test(c.quote)&&/继续|保持运动|再摆动/.test(c.quote)&&c.numbers.some(n=>n.unit==='seconds'));
if(['wave','oscillate'].includes(t.tool)&&keep.length===1){const joins=p.tasks.filter(x=>x.part!==t.part&&x.start?.at_s!==undefined);if(joins.length===1){const seconds=keep[0].numbers.find(n=>n.unit==='seconds').value,join=joins[0].start.at_s;duration=join+seconds-start;requested=duration;adjustments.push({task:id,field:'duration_s',kind:'system_derived',join_s:join,continuation_s:seconds,effective_s:duration,source:P.span(p.original_input,keep[0].quote)});}}
if(p.generation_policy==='parameterized-generated-tools-3'&&p.amplitude!==1&&['move','sequence','tilt','wave','oscillate','nod'].includes(t.tool))adjustments.push({task:id,rule:'coherent-local-target-amplitude-3',global_amplitude:p.amplitude,local_amplitude:t.amplitude||1,reference:'configured standby in trusted model input space',reason:'Global amplitude changes share one reference across consecutive local target designs; actual curves are recompiled and audited'});
const points=[],entering={...incoming},adjustmentStart=adjustments.length;
const boundRoll=SourceMotion.boundRoll(p,t);
let hasMotion=false;
const add=(target,seconds,hold=0,preserved=false)=>{
 if(!Number.isFinite(seconds)||seconds<=0)P.fail('TIME','运动时间必须为正',{task:t.name,seconds});
 const bounded=(boundTargets||p.hardware_profile===Dasheng.PROFILE)&&!preserved&&t.tool!=='region'?
  TargetRange.boundWaypoint(t,target,entering,axes,C.IDS,hardwareRanges,points.length,adjustments):target;
 let effective=neckProjection&&!preserved&&t.part==='head'&&t.tool!=='hold'?
  neckProjection.fix(p,t,bounded,entering,points.length,adjustments):bounded;
 if(neckPathScale<1&&!preserved&&t.part==='head'&&t.tool!=='hold'){
  const clearance={...effective};
  for(const id of ['ParamAngleY','ParamAngleZ','ParamAngleZ2'])
   if(Object.hasOwn(clearance,id)&&!(boundRoll&&id===axes.head.roll))
    clearance[id]=C.standby[id]+(clearance[id]-C.standby[id])*neckPathScale;
  adjustments.push({rule:'quick-neck-path-clearance-1',task:t.id,waypoint:points.length,scale:neckPathScale,
   before:effective,after:clearance});
  effective=clearance;
 }
 if(boundTargets&&!hasMotion)hasMotion=Object.entries(effective).some(([id,value])=>Math.abs(value-entering[id])>1e-9);
 points.push({target:effective,move_s:seconds,hold_s:hold});
 Object.assign(entering,effective);
};let arrival=start,mainEnd=start,approachPoints=1,cycleStart,cycleEnd,nearHead,nodEntryCount=0;
if(t.tool==='hold'){const hold=duration||t.hold_s||1;add(subset(incoming,t.part),hold,0);arrival=start;mainEnd=start+hold;}
else if(p.designer_pitch_profile===Dasheng.PROFILE&&t.tool==='nod'){
 const args=[t,cycles,subset(incoming,t.part),duration,freeScale,tempo,p.hardware_profile===Dasheng.PROFILE,amp];
 const {points:path,entryCount}=require('./r15-publication.cjs').usesTrackReturn(p.publication_policy)?
  Dasheng.nodFromEnteringPose(...args):{points:Dasheng.nod(...args),entryCount:0};
 for(const point of path)add(point.target,point.seconds);
 mainEnd=start+path.reduce((seconds,point)=>seconds+point.seconds,0);
 nodEntryCount=entryCount;
 cycleStart=start+(entryCount?path[0].seconds:0);
 if(entryCount){
  cycleEnd=mainEnd-path.at(-1).seconds;
  adjustments.push({task:id,rule:'dasheng-reference-nod-from-entering-pose-1',entering_pitch:incoming.ParamAngleY,
   cycle_window_s:[cycleStart,cycleEnd],restores_entering_pose:true});
 }
 arrival=cycleStart+path[entryCount].seconds;
 approachPoints=1+entryCount;
}
else if(t.tool==='near_head'){
 const Near=require('./r15-near-head.cjs'),head=poseTimeline.heldAt(taskRows,'head',start);
 const span=head.witness?.interval_s;
 const windowEnd=span&&span[0]<=start+1e-8&&span[1]>start+1e-8?span[1]:null;
 const limit=windowEnd===null?Infinity:windowEnd-start;
 const desired=duration??(1.45+cycles*.92)*freeScale/tempo;
 const total=locked?desired:Math.min(desired,limit);
 const minimum=cycles*2*Near.PROFILE.minimum_leg_s;
 if(total>limit+1e-8||total<minimum-1e-8)
  P.fail('TIME','当前保持窗口放不下指定次数的头侧动作',{task:id,cycles,available_s:Number.isFinite(limit)?limit:null,
   requested_s:desired,minimum_motion_s:minimum,allowed_fix:'Keep head, gaze and count. Choose an available hold window without changing a locked time.'});
 const solved=Near.solve(incoming,t.part),solveStart={time_s:start,parameters:{...incoming},head_witness:head.witness};
 const side=t.part.replace('_arm',''),goal={id,part:t.part,hand:side+'_hand',region:side+'_head_side',mode:'near_head'};
 if(solved.status!=='NEAR_HEAD_PREVIEW_FOUND')
  P.fail('SOLVER','保持当前头姿时，未找到可用的头侧示意轨迹',{task:goal,result:solved,solve_start:solveStart,
   physical_unreachable_proven:false,allowed_fix:'Keep the head pose and gaze. Offer an arm-only alternative, or ask permission to change the target.'});
 const initial=subset(incoming,t.part),travel=Object.keys(initial).some(key=>Math.abs(initial[key]-solved.ready[key])>1e-8);
 const travelBudget=Math.min(1.45/tempo,total-minimum);
 const lead=cadence?cadence.approach_s*cadenceScale:travelBudget*.55;
 const exit=cadence?(cadence.egress_s||0)*cadenceScale:travelBudget*.45;
 if(travel&&(lead<.1||exit<.1))
  P.fail('TIME','保持窗口只够往返，无法同时容纳举手和收手',{task:id,cycles,window_s:total,required_minimum_s:minimum+.23});
 const leg=(total-(travel?lead+exit:0))/(2*cycles);
 if(leg<Near.PROFILE.minimum_leg_s-1e-8)P.fail('TIME','头侧动作的每次往返无法放进窗口',{task:id,cycles,total_s:total});
 if(travel)add(solved.ready,lead);else approachPoints=0;
 cycleStart=arrival=start+(travel?lead:0);
 for(let i=0;i<cycles;i++){add(solved.peak,leg);add(solved.ready,leg);}
 cycleEnd=cycleStart+2*cycles*leg;
 if(travel)add(initial,exit);
 mainEnd=start+total;
 nearHead={window_end_s:windowEnd,profile:Near.PROFILE.id};
 solverCalls.push({task:id,status:solved.status,evaluations:solved.evaluations,identity:solved.identity,
  solve_start:solveStart,near_head:solved.measurement});
}
else if(t.tool==='region'){
 const hand=t.part==='left_arm'?'left_hand':t.part==='right_arm'?'right_hand':null;if(!hand)P.fail('TOOL','身体区域目标需要一只明确手臂');const region=t.region?.includes('_head_side')||t.region?.includes('_waist_side')?t.region:(t.part==='left_arm'?'left_':'right_')+(t.region||'head_side');// Actual overlap is checked after all event times have been solved; mere presence of head motion is not a conflict.
 const task={id,part:t.part,hand,region},S=require('./generated-solver.cjs');
 const rangeById=S.armRanges(t.part,p.hardware_profile,p.draft_interface_policy);
 const options={headDesign:false,maxEvaluations:24000,rangeById};
 const sol=S.solve(task,{...options,incoming});const solveStart=poseTimeline?{time_s:start,parameters:{...incoming},
  head_witness:poseTimeline.heldAt(taskRows,'head',start).witness}:null;
 solverCalls.push({task:id,status:sol.status,evaluations:sol.evaluations,identity:S.identity(),
  ...(rangeById?{searched_arm_ranges:rangeById}:{}),
  ...(solveStart?{solve_start:solveStart}:{})});
 if(sol.status!=='MODEL_SOLUTION_FOUND')P.fail('SOLVER',
  poseTimeline?'未找到可到达所选区域的姿态，可核对最接近的候选':'当前有限搜索未找到区域目标解，不等于已证明物理不可达',
  poseTimeline?require('./r15-region-failure.cjs').evidence(task,sol,solveStart,{allowHeadAlternatives:!require('./r15-draft-interface.cjs').usesNearHead(p.draft_interface_policy)}):{task,result:sol,physical_unreachable_proven:false});const target=subset(sol.best.q,t.part),move=duration?(t.cycles?(cadence?cadence.approach_s*cadenceScale:duration*.3):duration):3*freeScale/tempo;if(move)add(target,move);else approachPoints=0;arrival=start+move;mainEnd=arrival;
 if(t.cycles){const alt=S.solve(task,{...options,incoming:sol.best.q,aim:{u:.008*amp,v:.006*amp}});if(alt.status!=='MODEL_SOLUTION_FOUND')P.fail('SOLVER','往返区域目标未找到第二个合规姿态');const leg=duration?(duration-move)/(2*cycles):.7*freeScale/tempo;for(let n=0;n<cycles;n++){add(subset(alt.best.q,t.part),leg);add(target,leg);}mainEnd+=2*cycles*leg;}
}else if(t.tool==='sequence'){
 if(!t.points?.length)P.fail('TOOL','多姿态序列缺少姿态');
 const weights=t.points.reduce((n,x)=>n+(x.move_s||1.2),0),holds=t.points.reduce((n,x)=>n+(x.hold_s||0),0);
 if(duration&&duration<=holds)P.fail('TIME','主体运动时长无法容纳明确停留');
 const measuredHeadTiming=plan=>plan?.normalization?.find(row=>row.rule==='bailian-coordinated-head-incoming-pose-1'&&row.task===t.name);
 const inheritedTask=parent?.r12Plan?.tasks?.find(task=>task.id===t.id);
 const parentTiming=inheritedTask?.points&&t.source?.kind==='inherited'&&V.hash(inheritedTask.points)===V.hash(t.points);
 const headTiming=t.part==='head'&&(measuredHeadTiming(p)||(parentTiming?measuredHeadTiming(parent.r12Plan):null));
 let elapsed=0;
 for(const [pointIndex,point]of t.points.entries()){
  const kept=['migo-edit-scope-2','migo-edit-scope-3','migo-edit-scope-4','migo-edit-scope-5'].includes(p.edit_policy)&&t.preserved_points?.find(x=>x.index===pointIndex);
  const designed=point.move_s||1.2;
  elapsed+=designed;
  if(kept){add(structuredClone(kept.actual.target),kept.actual.move_s,kept.actual.hold_s,true);mainEnd+=kept.actual.move_s+kept.actual.hold_s;continue;}
  const raw=headTiming?headAt(headTiming.axes,incoming,elapsed):pose(t.part,point.pose);
  const target=targetDesign(p,t,raw,incoming,designFactor),moving=duration?(duration-holds)*designed/weights:designed*freeScale/tempo;
  add(target,moving,point.hold_s||0);mainEnd+=moving+(point.hold_s||0);
 }
 arrival=start+points[0].move_s;
}else if(t.tool==='move'||t.tool==='tilt'){
 const Fields=require('./r15-bailian-fields.cjs'),goal=Fields.armGoal(p,t);
 const solved=goal?Fields.solveArmGoal(p,t,goal,incoming,start):null;
 if(solved)adjustments.push(solved.receipt);
 const target=pose(t.part,solved?.pose||t.pose||(t.part==='head'?{roll:.12}:{upper:-.15,lower:.1}));
 if(!Object.keys(target).length)P.fail('TOOL','到位运动缺少目标姿态');
 const scaled=targetDesign(p,t,target,incoming,designFactor),total=duration||1.5*freeScale/tempo;
 if(boundRoll)scaled[axes.head.roll]=target[axes.head.roll];
 if(t.round_trip){
  // An absolute count edit repeats the selected move's path and returns to
  // its entering pose in the same slot. Arrival still marks the first hit.
  const leg=total/(2*t.cycles),from=subset(incoming,t.part);
  for(let i=0;i<t.cycles;i++){add(scaled,leg);add(from,leg);}
  cycleStart=start;approachPoints=0;arrival=start+leg;mainEnd=start+total;
 }else{add(scaled,total);arrival=mainEnd=start+total;}
}else if(semantic&&t.tool==='oscillate'&&t.round_trip===true){
 const center=subset(incoming,t.part),first={...center},second={...center};
 for(const [axis,amount]of Object.entries(t.excursion||{})){
  const channel=axes[t.part]?.[axis];
  if(!channel)P.fail('TOOL','交替摆动的轴不属于该部位',{task:t.name,axis});
  const [lo,hi]=ranges[C.IDS.indexOf(channel)],offset=(hi-lo)/2*amount*amp;
  first[channel]+=offset;second[channel]-=offset;
 }
 const quarter=duration/(4*cycles);
 if(!Number.isFinite(quarter)||quarter<.05)P.fail('TIME','交替往返的时间放不下指定次数',{task:t.name,cycles,duration_s:duration,minimum_s:cycles*.2});
 if(Object.keys(center).every(channel=>Math.abs(first[channel]-center[channel])<1e-8))
  P.fail('NO_EFFECT','交替往返需要有效幅度',{task:t.name});
 // Traverse uninterrupted between the extremes. Intermediate crossings of the
 // center stay inside a single bridge, without a new waypoint or dwell.
 add(first,quarter);
 for(let i=0;i<cycles;i++){
  add(second,2*quarter);
  if(i+1<cycles)add(first,2*quarter);
 }
 add(center,quarter);
 cycleStart=start;approachPoints=0;arrival=start+quarter;mainEnd=start+duration;
}else if(['wave','oscillate','nod'].includes(t.tool)){
 const defaultPose=t.part==='head'?{yaw:0,pitch:0,roll:0,lift:.5}:{upper:-.15,lower:.1},center={...subset(incoming,t.part),...Object.fromEntries(Object.entries(pose(t.part,t.pose||defaultPose)).map(([id,v])=>[id,p.generation_policy==='parameterized-generated-tools-3'?C.standby[id]+p.amplitude*(v-C.standby[id]):v]))},ex=t.excursion||(t.part==='head'?t.tool==='nod'?{pitch:.1}:{roll:.08}:{lower:.12,upper:.025});const delta=Object.fromEntries(Object.entries(ex).map(([axis,x])=>{const ch=axes[t.part][axis];if(!ch)P.fail('TOOL','往返幅度轴不属于本部位');const [lo,hi]=ranges[C.IDS.indexOf(ch)];return[ch,(hi-lo)/2*x*amp];}));if(fitFactor!==1){for(const ch of Object.keys(center))center[ch]=incoming[ch]+fitFactor*(center[ch]-incoming[ch]);for(const ch of Object.keys(delta))delta[ch]*=fitFactor;}const a={...center},b={...center};for(const [ch,x]of Object.entries(delta)){a[ch]+=x;b[ch]-=x;}const total=duration||(1.2+2*cycles*.65)*freeScale/tempo,approach=(semantic||p.language_policy==='migo-local-semantics-7')&&ownBefore&&Math.abs(ownBefore.hold_end_s-start)<1e-8&&Object.keys(a).every(id=>Math.abs(a[id]-incoming[id])<1e-8)?0:cadence?cadence.approach_s*cadenceScale:['r15-curve-check-3','r15-curve-check-4','r15-curve-check-5'].includes(p.semantic_check_policy)&&t.inherited_approach_design_s!==undefined?t.inherited_approach_design_s*freeScale/tempo:Math.min(1.2*freeScale/tempo,total*.3),leg=(total-approach)/(2*cycles);if(leg<.08)P.fail('TIME','明确运动时间放不下指定次数',{task:t.name,cycles,total});if(approach)add(a,approach);else approachPoints=0;for(let i=0;i<cycles;i++){add(b,leg);add(a,leg);}arrival=start+approach;mainEnd=start+total;
}else P.fail('TOOL','工具未接入，完整请求未发布',{tool:t.tool});
if(boundTargets&&!hasMotion){
 const clamps=adjustments.slice(adjustmentStart).filter(row=>row.rule===TargetRange.WAYPOINT_CLAMP);
 if(clamps.length)TargetRange.exhausted(clamps);
}
const inheritedSpeed=!continuation&&EditSpeed.retime(speedContext,t,points,incoming,start,{arrival,mainEnd,cycleStart,cycleEnd});
if(inheritedSpeed){
 ({arrival,mainEnd,cycleStart,cycleEnd}=inheritedSpeed.times);
 adjustments.push(inheritedSpeed.receipt);
}
const phaseScale=sideTransfer?.id===id&&mainEnd>start?sideTransfer.approach_s/(mainEnd-start):
 Math.max(1,p.execution_move_scales?.[id]??1);
if(phaseScale>0&&phaseScale!==1){
 ({arrival,mainEnd,cycleStart,cycleEnd}=require('./r15-motion-pacing.cjs').stretch(points,start,{arrival,mainEnd,cycleStart,cycleEnd},phaseScale));
}
const hold=t.tool==='hold'?0:t.hold_s||0;
let arrivalHold=null;
const taskFinish=mainEnd+hold;
if(hold){
 const peak=arrivalHolds?require('./r15-arrival-hold.cjs').placement(t,p.semantic_contract.requirements,points,incoming):null;
 if(peak===null||peak===points.length-1)points.at(-1).hold_s+=hold;
 else{
  points[peak].hold_s+=hold;
  arrivalHold={start_s:arrival,end_s:arrival+points[peak].hold_s};
  mainEnd=taskFinish;
 }
}
const outgoing={...incoming};for(const point of points)Object.assign(outgoing,point.target);
const row={...((semantic||p.language_policy==='migo-local-semantics-7')?{approach_points:approachPoints}:{}),id,name:t.name,part:t.part,tool:t.tool,cycles:t.round_trip||['wave','oscillate','nod','near_head'].includes(t.tool)||t.tool==='region'&&t.cycles?cycles:null,start_s:start,arrival_s:arrival,...(cycleStart!==undefined?{cycle_start_s:cycleStart}:{}),...(cycleEnd!==undefined?{cycle_end_s:cycleEnd}:{}),...(nearHead?{near_head:nearHead}:{}),...(nodEntryCount?{nod_entry_points:nodEntryCount}:{}),...(p.designer_pitch_profile===Dasheng.PROFILE&&t.tool==='nod'?{cycle_pattern:'dasheng_nod'}:{}),...(semantic&&t.tool==='oscillate'&&t.round_trip===true?{cycle_pattern:'centered_alternating'}:{}),end_s:mainEnd,hold_end_s:taskFinish,hold_s:hold,...(arrivalHold?{arrival_hold:arrivalHold}:{}),points,outgoing,source:t.source,fields:t.fields};taskRows.push(row);events.set(id,row);if(continuation)events.set(continuation.id,{...row,id:continuation.id,name:continuation.name,start_s:continuationAnchor,arrival_s:continuationAnchor,alias_of:id,continuation:true});pending.delete(id);progress=true;if(poseTimeline)break;}
if(!progress)P.fail('TIME','时间关系不能求解，请修正任务引用',{pending:[...pending.values()].map(t=>t.name)});
}
for(const r of taskRows.filter(r=>r.tool==='region'&&p.tasks.find(t=>t.id===r.id)?.region?.includes('head'))){const next=taskRows.filter(t=>t.part===r.part&&t.start_s>=r.hold_end_s-1e-8&&t.id!==r.id).sort((a,b)=>a.start_s-b.start_s)[0],until=next?next.arrival_s:Math.max(...taskRows.map(t=>t.hold_end_s));const headMotion=poseTimeline?poseTimeline.track(taskRows,'head').filter(span=>span.moving).map(span=>({
 name:taskRows.find(t=>t.id===span.task)?.name,start_s:span.start_s,end_s:span.end_s
 })):taskRows.filter(h=>h.part==='head'&&h.tool!=='hold');
 const conflicts=headMotion.filter(h=>h.start_s<until-1e-8&&h.end_s>r.start_s+1e-8);if(conflicts.length)P.fail('TOOL_CONFLICT','头侧目标保持区间与头部运动实际重叠；请先把手移开再动头',{task:r.name,protected_interval_s:[r.start_s,until],conflicts:conflicts.map(h=>({name:h.name,start_s:h.start_s,end_s:h.end_s})),adjustable:'Move the hand away, then schedule head motion after its actual arrival'});}
if(require('./r15-arrival-target.cjs').usesPeaks(p.arrival_policy))
 TargetRange.inspect(p,taskRows,axes,C.IDS,hardwareRanges,C.standby);
const trackEnd=track=>(track.start_s||0)+track.action.points.reduce((n,pt)=>n+pt.move_s+pt.hold_s,0);
const nativeStarts=semantic&&require('./r15-draft-interface.cjs').usesStaticTrackStarts(p.draft_interface_policy);
const continuous=semantic&&require('./r15-draft-interface.cjs').usesContinuousMotion(p.draft_interface_policy);
const referenceNods=new Map(p.tasks.filter(task=>ReferenceNod.isReference(task.nod_curve_policy)).map(task=>[task.id,task.nod_curve_policy]));
const flowTracks=(continuous||referenceNods.size)&&!measureOnly?{}:undefined;
const preserved=new Set(flowTracks?p.preserved_tasks?.map(task=>task.id):[]);
const stageTracks=[];
for(const part of ['left_arm','right_arm','head']){const list=taskRows.filter(t=>t.part===part).sort((a,b)=>a.start_s-b.start_s);if(!list.length)continue;const nativeStart=nativeStarts&&!p.legacy_track_start_parts?.includes(part);
 let at=0,start_s=0,q=subset(C.standby,part),points=[],flow=[];
 let previous=null;for(const t of list){if(t.start_s<at-1e-8){const taskEvidence=row=>({id:row.id,name:row.name,tool:p.tasks.find(candidate=>candidate.id===row.id)?.tool,interval_s:[row.start_s,row.hold_end_s],motion_end_s:row.end_s});P.fail('TOOL_CONFLICT','同一部位在同一时段被两个动作占用',{part,first:previous?.name,second:t.name,task:t.id,...(previous?{first_task:taskEvidence(previous),second_task:taskEvidence(t),overlap_s:[t.start_s,Math.min(at,t.hold_end_s)]}:{}),adjustable:'Use sequential scheduling or a single continuing task'});}previous=t;if(t.start_s>at+1e-8){if(points.length)points.at(-1).hold_s+=t.start_s-at;
   else if(nativeStart)start_s=t.start_s;
   else points.push({target:{...q},move_s:t.start_s-at,hold_s:0});}
  if(flowTracks){
   while(flow.length<points.length)flow.push(null);
   const taskFlow=preserved.has(t.id)?inheritedFlow(parent,t):t.points.map((_,index)=>{
    if(!referenceNods.has(t.id))return t.near_head?restingFlow:continuous?null:legacyFlow;
    const approach=t.nod_entry_points??0;
    if(index<approach||index>=t.points.length-approach)return restingFlow;
    return {...restingFlow,nod_phase:ReferenceNod.phase(index-approach,t.points.length-2*approach),
     ...(referenceNods.get(t.id)===ReferenceNod.SMOOTH_POLICY?{nod_policy:ReferenceNod.SMOOTH_POLICY}:{})};
   });
   flow.push(...taskFlow);
  }
  points.push(...(p.track_assembly_policy===TRACK_ASSEMBLY_POLICY?t.points.map(point=>({...point})):t.points));at=t.hold_end_s;q=t.outgoing;}
 if(flowTracks)flowTracks['track_'+part]=flow;
 stageTracks.push({id:'track_'+part,part,...(start_s?{start_s}:{}),action:{kind:'waypoints',points}});
}
const Ending=require('./r15-default-ending.cjs');
const stageWorkEnd=Math.max(0,...taskRows.map(t=>t.hold_end_s));
const returnSpeed=EditSpeed.closing(speedContext,parent,p,taskRows,stageWorkEnd);
if(returnSpeed)adjustments.push(returnSpeed.receipt);
if(sideTransfer)adjustments.push(sideTransfer);
const defaultReturn=p.final_return_design?.duration_kind===Ending.POLICY;
const availableReturn=p.ledger.total_s===null?Infinity:p.ledger.total_s-stageWorkEnd;
const returnDesignTime=sideTransfer?.return_s??returnSpeed?.seconds??(modern&&p.final_return_design?defaultReturn?
 Math.max(.1,Math.min(p.final_return_design.requested_duration_s,availableReturn)):
 p.final_return_design.requested_duration_s*(fixedReturnSeconds(p.final_return_design)?1:freeScale):null);
if(p.end==='standby'&&p.end_scope?.length){const finish=Math.max(...taskRows.map(t=>t.hold_end_s));for(const part of p.end_scope.flatMap(x=>x==='arms'?['left_arm','right_arm']:[x])){const last=taskRows.filter(x=>x.part===part).sort((a,b)=>a.hold_end_s-b.hold_end_s).at(-1);if(modern&&C.parts[part].every(id=>Math.abs((last?.outgoing[id]??C.standby[id])-C.standby[id])<1e-9))continue;let tr=stageTracks.find(t=>t.part===part);if(!tr){tr={id:'track_'+part,part,action:{kind:'waypoints',points:[]}};stageTracks.push(tr);}const used=trackEnd(tr);if(finish>used){if(tr.action.points.length)tr.action.points.at(-1).hold_s+=finish-used;else tr.action.points.push({target:subset(C.standby,part),move_s:finish||.1,hold_s:0});}tr.action.points.push({target:subset(C.standby,part),move_s:returnDesignTime??3*freeScale,hold_s:0});}adjustments.push({rule:'scoped-final-return-4',parts:p.end_scope,start_s:finish,duration_s:returnDesignTime??3*freeScale});}
if(tail_s&&!semantic&&p.language_policy!=='migo-local-semantics-7'){const max=Math.max(...taskRows.map(t=>t.hold_end_s)),last=taskRows.find(t=>Math.abs(t.hold_end_s-max)<1e-8),track=stageTracks.find(t=>t.part===last.part);track.action.points.at(-1).hold_s+=tail_s;adjustments.push({rule:'logical-eye-final-pose-window-2',duration_s:tail_s,kind:'system_design',reason:'Hold the final body pose long enough to perform the requested logical eye action; no user duration lock was changed'});}
let fullReturn=returnDesignTime??3;if(modern){const bounded=Math.max(.1,Math.min(3,fullReturn));if(semantic&&bounded!==fullReturn)P.fail('TIME_CONFLICT','回位时长超出当前工具范围，需设计层重新安排',{requested_s:fullReturn,range_s:[.1,3]});if(!p.end_scope?.length&&p.final_return_design?.duration_kind==='user_explicit'&&bounded!==fullReturn)P.fail('TIME_CONFLICT','明确回位时长超过当前统一回位工具范围',{requested_s:fullReturn,range_s:[.1,3]});if(bounded!==fullReturn&&!p.end_scope?.length)adjustments.push({rule:'configured-return-design-time-bounds-1',requested_s:fullReturn,effective_s:bounded,source:'Existing generated-spec return range; user lock not changed'});fullReturn=bounded;}let bodyCompleted;const spec={schema_version:'0.4.0',id:'MIGO_R12',name:'统一生成动作',intent:p.original_input,initial_state:{values:{...C.standby},at_rest:true},stages:[{id:'body',tracks:stageTracks}],end_pose:{mode:p.end==='hold'||p.end_scope?.length?'last_stage_end':'configured_standby',transition_s:fullReturn}};
const endInterface=require('./r15-draft-interface.cjs');
const fixedDuration=semantic&&(p.operation==='create'&&(p.eyes.length||Ending.forNewPlan(p))||
 p.operation==='modify'&&endInterface.usesEditedEnding(p.draft_interface_policy))&&
 endInterface.usesPlaybackWindow(p.draft_interface_policy)&&
 !p.semantic_contract.design_freedom.time_scaling?p.ledger.total_s:null;
const inherited=p.parent_playback_window;
const playback=inherited||(fixedDuration?{duration_s:fixedDuration}:null);
const checkedPlayback=playback?C.check(spec):null;
if(playback){
 const bodyEnd=checkedPlayback.expected_duration_s;
 const remaining=playback.duration_s-bodyEnd;
 if(remaining< -1e-8||tail_s>remaining+1e-8)
  P.fail('TIME',inherited?'替换后的动作超出父版已封存的播放窗口':'身体动作超出用户指定的总播放时长',{
   ...(inherited?{selected_parent_run_id:inherited.run_id,selected_parent_duration_s:inherited.duration_s}:{specified_duration_s:playback.duration_s}),
   actual_body_end_s:bodyEnd,requested_tail_s:tail_s,
   allowed_fix:inherited?'Fit the changed task inside the selected parent duration without moving inherited events or shortening protected eye curves. Change only unlocked parameters of the edited task.':
    'Fit the body and eye actions inside the specified duration by changing only unlocked design parameters.'
  });
 tail_s=remaining>1e-8?remaining:0;
 adjustments.push(inherited?{rule:'r15-inherited-playback-window-1',selected_parent:inherited,body_end_s:bodyEnd,static_tail_s:tail_s}:
  {rule:'r15-explicit-playback-window-1',specified_duration_s:playback.duration_s,body_end_s:bodyEnd,static_tail_s:tail_s});
}
if(tail_s&&(semantic||p.language_policy==='migo-local-semantics-7')){const checked=checkedPlayback||C.check(spec),actualReturn=checked.final_return.actual_duration_s;bodyCompleted=checked.expected_duration_s;const stageEnd=Math.max(...stageTracks.map(trackEnd));for(const part of ['left_arm','right_arm','head']){let tr=stageTracks.find(t=>t.part===part);if(!tr){tr={id:'track_'+part,part,action:{kind:'waypoints',points:[{target:subset(C.standby,part),move_s:stageEnd,hold_s:0}]}};stageTracks.push(tr);}const used=trackEnd(tr);tr.action.points.at(-1).hold_s+=Math.max(0,stageEnd-used);if(actualReturn>0){
 const index=tr.action.points.length;
 tr.action.points.push({target:subset(C.standby,part),move_s:actualReturn,hold_s:tail_s});
 if(flowTracks)(flowTracks[tr.id]??=[])[index]=restingFlow;
}else tr.action.points.at(-1).hold_s+=tail_s;}spec.end_pose={mode:'last_stage_end',transition_s:3};adjustments.push({rule:'complete-body-eye-final-state-tail-1',body_completed_s:bodyCompleted,tail_s,scope:'Static final state after requested return; body movement and user time locks unchanged'});}if(p.ledger.total_s&&!measureOnly)spec.duration={mode:'strict',target_s:p.ledger.total_s,tolerance_s:.001};if(measureOnly)return{probe_only:true,duration_s:C.check(spec).expected_duration_s};let built;
try{built=C.build(spec,{dynamicsPolicy:p.software_dynamics_policy,flowTracks});}
catch(error){
 const errors=error.details?.errors;
 const Interface=require('./r15-draft-interface.cjs');
 if(neckPathScale!==1||p.operation!=='create'||
    !Interface.usesQuickPublication(p.draft_interface_policy)||
    error.code!=='OUTPUT_CHECK_FAILED'||!errors?.length||
    !errors.every(message=>typeof message==='string'&&message.startsWith('颈部联动角度越限'))||
    !require('./r15-open-expression.cjs').freeDesign(p.original_input,p.semantic_contract.requirements,{
     compact:Interface.usesCompactCreation(p.draft_interface_policy),flexible:Interface.usesQuickFlex(p.draft_interface_policy),
     rhythms:Interface.usesQuickRhythms(p.draft_interface_policy),sequence:Interface.usesQuickSequence(p.draft_interface_policy),
     scene:Interface.usesQuickScene(p.draft_interface_policy),typedScene:Interface.usesQuickTypedScene(p.draft_interface_policy),
     sceneEntry:Interface.usesSceneEntry(p.draft_interface_policy),
     actionRequest:Interface.usesReturnProvenance(p.draft_interface_policy),directQuestion:Interface.usesArrivalOrder(p.draft_interface_policy),
     sceneBudget:Interface.usesSceneBudget(p.draft_interface_policy)}))throw error;
 // The neck's combined path failed. Move only its design-free tilt/lift
 // targets slightly toward standby and run the entire check again.
 require('./execution-context.cjs').check();
 try{return build(p,{freeScale,tail_s,designFactor,measureOnly,parent,neckPathScale:.9});}
 catch(retryError){if(['CANCELLED','JOB_TIMEOUT'].includes(retryError.code))throw retryError;throw error;}
}

if(playback&&Math.abs(built.motion.Meta.Duration-playback.duration_s)>1e-8)
 P.fail('TIME','实际序列化的时长与约定播放窗口不一致',{expected_s:playback.duration_s,actual_s:built.motion.Meta.Duration});
return{built,...(bodyCompleted!==undefined?{body_completed_s:bodyCompleted}:{}),tasks:taskRows,adjustments,solverCalls,events:Object.fromEntries(events),policy:p.generation_policy||'parameterized-generated-tools-2',free_scale:freeScale};
}
function compile(p,{minimumScale=1,tail_s=0}={}){if(['migo-local-semantics-6','migo-local-semantics-7'].includes(p.language_policy))return require('./r12-time-design.cjs').compile(p,build,{minimumScale,tail_s});let last;for(const scale of [1,1.3,1.7,2.2,3].map(x=>x*minimumScale))try{require('./execution-context.cjs').check();return build(p,{freeScale:scale,tail_s});}catch(e){last=e;if(!['TRAJECTORY_DESIGN_DYNAMICS','OUTPUT_CHECK_FAILED','MAPPED_CONTINUITY'].includes(e.code))throw e;}throw last;}
function audit(p,result){const motion=JSON.parse(result.built.json),models=M.prepareMotion(motion,C.config,{mode:'raw'}).models,rows=[];for(const t of result.tasks){if(t.cycles){const changed=C.parts[t.part].filter(id=>t.points.length>=(t.approach_points??1)+2&&Math.abs(t.points[t.approach_points??1].target[id]-t.points[(t.approach_points??1)+1].target[id])>1e-7);if(!changed.length)P.fail('NO_EFFECT','往返设计没有产生实际幅度',{task:t.id});let extrema=0;const m=models.find(m=>m.id===changed[0]);for(const point of t.points.slice(t.approach_points??1)){const preceding=t.points.slice(0,t.points.indexOf(point)).reduce((n,x)=>n+x.move_s+x.hold_s,0),at=t.start_s+preceding+point.move_s;const expected=point.target[m.id];if(Math.abs(M.evaluate(m,at,-1)[0]-expected)>1e-6)P.fail('CURVE','保存曲线没有到达模型目标',{task:t.id,time_s:at});extrema++;}if(extrema!==2*t.cycles)P.fail('COUNT','实际往返次数不一致',{task:t.id,extrema,expected:t.cycles});rows.push({task:t.id,kind:'oscillation',cycles_observed:extrema/2,part:t.part,interval_s:[t.start_s,t.end_s],amplitude:changed.map(id=>{const r=M.analyzeModel(M.clipModel(models.find(m=>m.id===id),t.arrival_s,t.end_s));return{id,range:r.max-r.min};})});}
if(t.hold_s)for(const id of C.parts[t.part]){const r=M.analyzeModel(M.clipModel(models.find(m=>m.id===id),t.end_s,t.hold_end_s));if(r.max-r.min>1e-7)P.fail('HOLD','完成后保持区间仍发生运动',{task:t.id,id});}rows.push({task:t.id,part:t.part,start_s:t.start_s,hold_s:t.hold_s,end_s:t.end_s});}
for(const t of result.tasks.filter(t=>t.tool!=='hold')){const moving=C.parts[t.part].some(id=>{const r=M.analyzeModel(M.clipModel(models.find(m=>m.id===id),t.start_s,t.end_s));return r.max-r.min>1e-7;});if(!moving)P.fail('NO_EFFECT','计划没有产生实际运动',{task:t.name,tool:t.tool});}
for(const t of result.tasks){const design=p.tasks.find(x=>x.id===t.id);if(!design||design.source?.kind==='inherited')continue;const q=require('./r12-scopes.cjs').affirmative(design.quote).join('，');const at=id=>M.evaluate(models.find(m=>m.id===id),t.end_s,-1)[0],begin=id=>M.evaluate(models.find(m=>m.id===id),t.start_s,-1)[0];if(/arm$/.test(t.part)&&/抬起|抬高|举起|抬手/.test(q)&&!/挥|摆|往返|来回/.test(q)){const id=axes[t.part].upper;if(at(id)<=begin(id)+1e-7)P.fail('CONTENT','实际手臂终点没有抬高到位',{task:t.name,source:q,start:begin(id),end:at(id)});}if(t.part==='head'&&p.language_policy!=='migo-local-semantics-7'){const range=axis=>M.analyzeModel(M.clipModel(models.find(m=>m.id===axes.head[axis]),t.start_s,t.end_s));if((p.language_policy==='migo-local-semantics-7'?/歪|侧倾/:/歪|侧倾|侧头/).test(q)){const r=range('roll');if(r.max-r.min<1e-7)P.fail('CONTENT','侧头要求没有实际侧倾运动',{task:t.name,source:q});}if((/左右|两边|两侧/.test(q)&&/转|看|张望/.test(q)||/向左|朝左/.test(q)&&/向右|朝右/.test(q))){const r=range('yaw');if(r.max-r.min<1e-7)P.fail('CONTENT','左右观察要求没有实际水平转头',{task:t.name,source:q});}}if(t.part==='head'&&p.language_policy!=='migo-local-semantics-7'&&!/左右|两边|两侧/.test(q)){const right=/向右看|朝右看|向右转/.test(q),left=/向左看|朝左看|向左转/.test(q),sign=right!==left?(right?1:-1):0;if(sign&&(at(axes.head.yaw)-C.standby[axes.head.yaw])*sign<=1e-7)P.fail('CONTENT','保存曲线的头部朝向与要求相反',{task:t.name,source:q});}}
for(const part of p.ledger.fixed)for(const id of C.parts[part]||[]){const r=M.analyzeModel(models.find(m=>m.id===id));if(r.max-r.min>1e-7)P.fail('FIXED','实际曲线移动了禁止部位',{part,id});}
for(const f of p.ledger.forbidden||[]){if(['pitch','roll','lift'].includes(f.kind)){const id=axes.head[f.kind],r=M.analyzeModel(models.find(m=>m.id===id));if(r.max-r.min>1e-7)P.fail('CONTENT','实际头部运动违反禁止方向，不能靠更换工具名称绕过',{axis:f.kind,source:f.quote,actual_range:r.max-r.min});}}
if(['migo-local-semantics-6','migo-local-semantics-7'].includes(p.language_policy))for(const t of p.tasks.filter(t=>t.hold_window)){const owner=result.tasks.find(x=>x.id===t.hold_window.owner),actual=result.tasks.find(x=>x.id===t.id);if(!owner||!actual||actual.start_s<(t.hold_window.owner_event==='start'?owner.start_s:owner.end_s)-1e-8||actual.end_s>(t.hold_window.owner_event==='start'?owner.end_s:owner.hold_end_s)+1e-8)P.fail('TIME','实际运动未落在用户指定的保持区间内',{task:t.id,owner:owner?.id,actual});rows.push({task:t.id,hold_window:t.hold_window.owner_event==='start'?[owner.start_s,owner.end_s]:[owner.end_s,owner.hold_end_s],actual_interval_s:[actual.start_s,actual.end_s],pass:true});}for(const clause of p.ledger.clauses.filter(c=>p.language_policy!=='migo-local-semantics-7'||/继续|保持运动|再摆动/.test(c.quote))){const time=clause.numbers.find(n=>n.unit==='seconds');if(!time)continue;const ts=result.tasks.filter(t=>clause.parts.includes(t.part));if(/第[^，]*秒|秒后/.test(clause.quote)&&ts.length&&!ts.some(t=>Math.abs(t.start_s-time.value)<1e-8))P.fail('TIME','保存曲线开始偏移不满足用户要求',{quote:clause.quote,expected_s:time.value});if(!/(?:总|完整|整组).*时长/.test(clause.quote)&&!/继续|保持运动|再摆动/.test(clause.quote)&&ts.length){if((['migo-local-semantics-6','migo-local-semantics-7'].includes(p.language_policy)?/(?:保持|停住|停顿|停留|定在那里|停在那里|定住|维持)\s*[0-9一二两三四五六七八九十.]+秒/:/(?:保持|停住|停顿|停留)\s*[0-9一二两三四五六七八九十.]+秒/).test(clause.quote)&&!ts.some(t=>Math.abs((t.tool==='hold'?t.end_s-t.start_s:t.hold_s)-time.value)<1e-8))P.fail('TIME','实际静止保持未满足原话秒数',{quote:clause.quote,expected_s:time.value});else if(/持续|(?:摆动|挥动|挥手|运动)[^，]*[0-9一二两三四五六七八九十.]+秒/.test(clause.quote)&&!ts.some(t=>Math.abs(t.end_s-t.start_s-time.value)<1e-8))P.fail('TIME','实际运动持续时间未满足原话',{quote:clause.quote,expected_s:time.value});}if(/继续|保持运动|再摆动/.test(clause.quote)&&ts.length){const joins=result.tasks.filter(t=>!ts.includes(t)&&t.start_s>0);if(joins.length===1){const t=ts[0],lo=joins[0].start_s,hi=lo+time.value;if(Math.abs(t.end_s-hi)>1e-8)P.fail('TIME','实际持续运动终点不满足继续区间');let staticWindows=0;for(let at=lo;at<hi-.001;at+=.025)if(!C.parts[t.part].some(id=>{const r=M.analyzeModel(M.clipModel(models.find(m=>m.id===id),at,Math.min(at+.025,hi)));return r.max-r.min>1e-10;}))staticWindows++;if(staticWindows)P.fail('CONTINUITY','继续运动中出现静止填充',{task:t.id,staticWindows});rows.push({task:t.id,continuation_interval_s:[lo,hi],static_25ms_windows:staticWindows});}}}
if(p.edit_policy)require('./r14-edit-scope.cjs').audit(p,result,models,P.fail);if(p.language_policy==='migo-local-semantics-7'){require('./r12-facts.cjs').auditGroups(p,result,rows,P.fail);require('./r12-facts.cjs').auditTimes(p,result,rows,P.fail);require('./r12-facts.cjs').auditHead(p,result,models,rows,P.fail);if(['migo-edit-scope-2','migo-edit-scope-3','migo-edit-scope-4','migo-edit-scope-5'].includes(p.edit_policy))require('./r12-facts.cjs').auditRelations(p,result,models,rows,P.fail);}return{pass:true,method:'Saved scalar polynomial endpoints/extrema, C2 and mapped dynamic bounds; not physical collision validation',rows,duration_s:motion.Meta.Duration,mechanical:result.built.report.checks,hardware_validated:false};}
module.exports={TRACK_ASSEMBLY_POLICY,compile,audit,pose,axes,build};
