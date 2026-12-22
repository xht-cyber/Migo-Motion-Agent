'use strict';
const T=require('./r12-compile.cjs'),G=require('./runtime-v04/generated.cjs'),E=require('./eye-compiler.cjs'),Cfg=require('./eye-config.cjs'),F=require('./r15-facts.cjs'),V=require('./plan-version.cjs'),X=require('./execution-context.cjs'),P=require('./r15-contract.cjs');
const {DIRECTIONS,gazeTarget}=require('./r15-motion-amplitude.cjs');
const Dwell=require('./r15-event-dwell.cjs');
const EYE_PROFILE={id:'r15-logical-eye-product-profile-1',status:'provisional_product_quality_not_hardware_limit',default:{close_s:.1,closed_s:.04,open_s:.12,gap_s:.18},minimum:{close_s:.06,closed_s:0,open_s:.08,gap_s:.08},confirmed_player_limits:null};
const dynamic=new Set(['TRAJECTORY_DESIGN_DYNAMICS','OUTPUT_CHECK_FAILED','MAPPED_CONTINUITY']);
function body(p,parent,tail_s=0){if(p.eye_only){if(!parent)P.fail('PARENT','仅眼部修改需要真实父版');return{...structuredClone(parent.r12Body),built:{spec:parent.record.spec,plan:parent.bodyPlan,report:parent.bodyCheck,motion:parent.motion,json:parent.motionBytes.toString('utf8')}};}let last;const free=p.semantic_contract.design_freedom.time_scaling,min=parent?.r12Body.free_scale||1,scales=free?[1,1.3,1.7,2.2,3].map(x=>x*min): [['r15-curve-check-3','r15-curve-check-4','r15-curve-check-5'].includes(p.semantic_check_policy)?min:1],target=p.ledger.total_s;
if(target&&free&&!p.parent_playback_window){let lo=null,hi=null;for(const scale of [.1,.2,.4,.7,1,1.4,2,3,5,8]){X.check();try{const t=T.build(p,{freeScale:scale,tail_s,measureOnly:true}).duration_s;if(t<=target+1e-8)lo={scale,t};if(t>=target-1e-8){hi={scale,t};break;}}catch(e){last=e;if(!dynamic.has(e.code))break;}}if(lo&&hi){for(let i=0;i<36&&hi.t-lo.t>1e-7;i++){const scale=(lo.scale+hi.scale)/2,t=T.build(p,{freeScale:scale,tail_s,measureOnly:true}).duration_s;if(t<target)lo={scale,t};else hi={scale,t};}scales.splice(0,scales.length,Math.abs(hi.t-target)<Math.abs(lo.t-target)?hi.scale:lo.scale);}}
for(const scale of scales){X.check();try{const b=T.build(p,{freeScale:scale,tail_s,parent});if(scale!==1)b.adjustments.push({rule:'contract-authorized-time-scaling-1',requirement_ids:p.semantic_contract.requirements.filter(r=>r.origin==='system_design').map(r=>r.id),before_scale:1,effective_scale:scale,reason:'Only design times authorized by intent_contract; explicit duration/hold locks are not changed. No target or tool substitution.'});return b;}catch(e){last=e;if(!dynamic.has(e.code))throw e;}}throw last||Object.assign(Error('无法满足当前时间契约，需要重新设计'),{code:'R15_TIME'});}
const EyeClock=require('./r15-eye-clock.cjs');
const DirectEdits=require('./r15-direct-edits.cjs');
const StageTiming=require('./r15-stage-timing.cjs');
function event(p,b,ref,eyeActions){
 const stage=StageTiming.stageFor(p,ref?.task,ref?.event);
 return stage?StageTiming.resolve(stage,(task,kind)=>trackEvent(p,b,{task,event:kind},eyeActions)):trackEvent(p,b,ref,eyeActions);
}
function trackEvent(p,b,ref,eyeActions){const linked=EyeClock.predecessor(p,ref?.task);
 if(linked){const action=eyeActions?.find(a=>a.id===linked.id);
  if(!action)P.fail('REFERENCE','眼部时间依赖尚未完成',{name:ref.task,event:ref.event});
  return EyeClock.actionTime(action,ref.event||'start');
 }
 const predecessor=eyeActions&&DirectEdits.gazePredecessor(p,ref);if(predecessor){
 const gaze=eyeActions.find(a=>a.id===predecessor.id);
 if(!gaze)P.fail('REFERENCE','回正前的视线尚无实际可用时间',{at:ref});
 return gaze.binding.time_s+gaze.offset_s+gaze.move_s+gaze.hold_s;
}if(ref?.at_s!==undefined)return ref.at_s;if(!ref||ref.task==='group')return ref?.event==='end'||ref?.event==='hold_end'?(b.body_completed_s??b.built.motion.Meta.Duration):0;const ts=Object.values(b.events).filter(t=>[t.id,t.name,p.tasks.find(x=>x.id===t.id)?.group_name].includes(ref.task));if(!ts.length)P.fail('REFERENCE','眼部事件必须引用真实任务或整组时间',{field:'eyes.at.task',actual:ref.task,available:[...b.tasks.map(t=>t.name),'group']});return Math.max(...ts.map(t=>{
 if(!p.event_policy)return t[(ref.event||'start')+'_s'];
 const at=require('./r15-events.cjs').compilerField(ref.event||'motion_start',t);
 if(!Number.isFinite(at))P.fail('REFERENCE','眼部时间引用的动作没有该事件',{task:ref.task,event:ref.event});
 return at;
 }));}
function neutralHold(e,p){
 // In a fresh action, a side having no gaze targets starts at neutral.
 // A default neutral hold on that side needs no synthetic move interval.
 if(!require('./r15-draft-interface.cjs').usesJointProtocol(p.draft_interface_policy)||p.operation!=='create'||
    e.kind!=='hold'||e.direction!==undefined||e.move_s!==undefined)return false;
 return !p.eyes.some(other=>other!==e&&other.kind!=='blink'&&
  (other.side===e.side||other.side==='both'||e.side==='both'));
}
const Ending=require('./r15-default-ending.cjs'),Expression=require('./eye-expression.cjs');
const eyeSides=a=>a.eyes==='both'?['left','right']:[a.eyes];
function newEyeEnd(eyes,p,event){
 if(!Ending.checksResult(p))return {mode:p.end==='hold'?'hold_last':'return_default',transition_s:p.end==='hold'?0:.25};
 const sides=eyeSides({eyes});
 const returning=sides.filter(side=>!Ending.holdsEyeLane(p,side,event.kind,event));
 return returnEyes(sides,returning);
}
function returnEyes(sides,returning){
 if(!returning.length)return {mode:'hold_last',transition_s:0};
 return {mode:'return_default',transition_s:.25,...(returning.length!==sides.length?{sides:returning}:{})};
}
function actions(p,b,parent){const T=b.built.motion.Meta.Duration,out=[];for(const e of (EyeClock.enabled(p)?EyeClock.order(p):DirectEdits.orderEyes(p))){const old=e.source?.kind==='inherited'||e.retiming?parent?.eyePlan.actions.find(a=>a.id===(e.retiming?.parent_eye_id||e.id)):null,ratio=e.retiming?.ratio||1,start=event(p,b,e.at,out),a={id:e.id,kind:e.kind==='blink'||Expression.isExpression(e.kind)?e.kind:e.kind==='gaze'?'gaze_to':'gaze_hold',eyes:e.side,stage_ordinal:1,binding:{stage_id:'body',event:e.at?.event||'start',time_s:start,stage_end_s:T,task_ids:EyeClock.predecessor(p,e.at?.task)?[EyeClock.predecessor(p,e.at.task).id]:DirectEdits.gazePredecessor(p,e.at)?[DirectEdits.gazePredecessor(p,e.at).id]:e.at?.task&&e.at.task!=='group'?Object.values(b.events).filter(t=>[t.id,t.name,...(p.measurement_policy?[p.tasks.find(x=>x.id===t.id)?.group_name]:[])].includes(e.at.task)).map(t=>t.id):[]},offset_s:e.at?.offset_s||0,locks:['cycles','eyes','direction','binding'],end:old?structuredClone(old.end):newEyeEnd(e.side,p,e),source:e.source};if(e.retiming)a.end.transition_s*=ratio;if(e.kind==='blink'){const timing=old?Object.fromEntries(Object.keys(EYE_PROFILE.default).map(k=>[k,old[k]*ratio])):{...EYE_PROFILE.default,...e.timing};for(const [k,v]of Object.entries(timing))if(!Number.isFinite(v)||v<0||(!old||e.retiming)&&v<EYE_PROFILE.minimum[k])P.fail('EYE_QUALITY','眨眼设计时间低于当前暂定产品舒适性参数，请重新安排窗口',{requirement_ids:p.semantic_contract.requirements.filter(r=>r.parts.some(s=>s.includes('eye'))).map(r=>r.id),field:k,actual:v,profile:EYE_PROFILE,confirmed_hardware_limit:false,allowed_change:'Adjust unlocked eye timing/anchor or unlocked total duration; preserve all explicit locks'});Object.assign(a,timing,{cycles:e.cycles||1});}else if(Expression.isExpression(e.kind)){
  Object.assign(a,{level:e.level,move_s:e.retiming?old.move_s*ratio:e.move_s??old?.move_s??EyeClock.transition(e),
   hold_s:e.retiming?old.hold_s*ratio:e.hold_s??old?.hold_s??.4});
  if(e.level===Expression.neutral(e.kind))a.end={mode:'hold_last',transition_s:0};
  if(e.hold_until){
   if(e.hold_s!==undefined)P.fail('TIME','眼部表现的保持秒数和结束锚不能同时指定',{action:e.id});
   const until=event(p,b,e.hold_until,EyeClock.enabled(p)?out:undefined)+(e.hold_until.offset_s||0);
   a.hold_s=until-start-a.offset_s-a.move_s-(a.end.mode==='return_default'?a.end.transition_s:0);
   if(a.hold_s<0)P.fail('EYE_WINDOW','眼部表现放不进指定的保持窗口',{action:e.id,available_end_s:until,move_s:a.move_s});
  }
 }else{const target=gazeTarget(e.direction||'center',e);if(!target)P.fail('EYE','逻辑视线方向不支持',{direction:e.direction});Object.assign(a,{direction:e.direction||'center',target,move_s:e.retiming?old.move_s*ratio:(e.kind==='hold'&&e.direction==='center'||neutralHold(e,p))?0:e.move_s??old?.move_s??EyeClock.transition(e),hold_s:e.retiming?old.hold_s*ratio:e.hold_s??old?.hold_s??.4});if(e.hold_until){if(e.hold_s!==undefined)P.fail('TIME','视线保持秒数和结束锚不能同时指定',{action:e.id});const until=event(p,b,e.hold_until,EyeClock.enabled(p)?out:undefined)+(e.hold_until.offset_s||0),available=until-start-a.offset_s-a.move_s-(a.end.mode==='return_default'?a.end.transition_s:0);if(available<0)P.fail('EYE_WINDOW','视线移动与复位无法放入指定窗口',{action:e.id,available_end_s:until,move_s:a.move_s});a.hold_s=available;}}out.push(a);}if(!out.length)out.push({id:'neutral_eyes',kind:'gaze_hold',eyes:'both',stage_ordinal:1,binding:{stage_id:'body',event:'start',time_s:0,stage_end_s:T,task_ids:[]},offset_s:0,target:{x:0,y:0},direction:'center',move_s:0,hold_s:T,locks:[],end:{mode:'hold_last',transition_s:0},source:{kind:'runtime_policy',rule:'neutral-logical-eyes'}});return out;}
const duration=a=>a.kind==='blink'?require('./r15-blink-cadence.cjs').length(a):a.move_s+a.hold_s+(a.end.mode==='return_default'?a.end.transition_s:0),channels=a=>(a.eyes==='both'?['left','right']:[a.eyes]).map(s=>s+'.'+(Expression.lane(a.kind)==='lid'?'open':Expression.lane(a.kind)));
const usesSharedTimeline=p=>require('./r15-draft-interface.cjs').usesSharedTimeline(p.draft_interface_policy);
const eyeStart=a=>a.binding.time_s+a.offset_s;
const channelDuration=(action,channel)=>duration(action)-
 (action.end.sides&&!action.end.sides.includes(channel.split('.')[0])?action.end.transition_s:0);
// A residual of a few floating-point ULPs at a shared boundary is not a
// physical pause. Keep the curve checker strict and only snap inferred waits.
function inferredEyeHold(p,remaining){
 const Interface=require('./r15-draft-interface.cjs');
 const snap=Interface.usesQuickScene(p.draft_interface_policy)||Interface.usesExactStageBoundaries(p.draft_interface_policy);
 return snap&&remaining<=1e-10?0:Math.max(0,remaining);
}
function gazeTimeline(p,as){
 const adjustments=[];
 const editedHandoffs=p.operation==='modify'&&require('./r15-draft-interface.cjs').usesPoseTimeline(p.draft_interface_policy)&&
  p.semantic_contract.edit_scope.eyes!=='preserve';
 if(!usesSharedTimeline(p)||p.operation!=='create'&&!editedHandoffs)return {as,adjustments};
 const perSideReturn=Ending.forNewPlan(p)||editedHandoffs;
 for(const a of as){
  const draft=p.eyes.find(e=>e.id===a.id);
  if(!draft||Expression.lane(a.kind)!=='gaze'||editedHandoffs&&(draft.source?.kind==='inherited'||draft.retiming))continue;
  const start=eyeStart(a),byChannel=channels(a).map(ch=>Math.min(...as.filter(other=>
   other!==a&&eyeStart(other)>start&&channels(other).includes(ch)).map(eyeStart)));
  const next=Math.min(...byChannel);
  const before={end:a.end,hold_s:a.hold_s};
  if(perSideReturn&&a.end.mode==='return_default'){
   const sides=eyeSides(a);
   const returning=(a.end.sides||sides).filter(side=>a.direction!=='center'&&!Number.isFinite(byChannel[sides.indexOf(side)]));
   if(returning.length!==(a.end.sides||sides).length){
    if(draft.hold_until&&!returning.length)a.hold_s+=a.end.transition_s;
    a.end=returnEyes(sides,returning);
   }
  }else if(a.end.mode==='return_default'&&(a.direction==='center'||byChannel.every(Number.isFinite))){
   // A later gaze takes over this channel. Returning to center twice, or
   // between two requested gaze poses, adds an unrequested eye movement.
   if(draft.hold_until)a.hold_s+=a.end.transition_s;
   a.end={mode:'hold_last',transition_s:0};
  }
  if(draft.hold_s===undefined&&!draft.hold_until&&Number.isFinite(next)){
   const available=next-start-a.move_s-(perSideReturn?0:a.end.transition_s);
   if(available>=-1e-8)a.hold_s=Math.min(a.hold_s,inferredEyeHold(p,available));
  }
  if(before.end!==a.end||before.hold_s!==a.hold_s)adjustments.push({
   rule:'r15-gaze-channel-timeline-1',eye_action_id:a.id,before,after:{end:a.end,hold_s:a.hold_s},
   next_gaze_start_s:Number.isFinite(next)?next:null,
   reason:'Hand off directly to the next gaze and fit only implicit hold time; explicit motion and hold constraints are verified.'
  });
 }
 return {as,adjustments};
}
function eyeWindowDetails(p,as,available,offending){
 if(!require('./r15-draft-interface.cjs').usesJointProtocol(p.draft_interface_policy))return {};
 return {offending_events:offending.map(a=>{
  const start=a.binding.time_s+a.offset_s;
  const slot=as.slice(0,as.indexOf(a)).filter(x=>x.eyes===a.eyes&&x.kind===a.kind).length;
  return {id:a.id,slot,kind:a.kind,eyes:a.eyes,direction:a.direction,start_s:start,
   move_s:a.move_s,hold_s:a.hold_s,required_end_s:start+duration(a),available_end_s:available,
   ...(a.kind==='blink'?{blink_timing_s:{cycles:a.cycles,close_s:a.close_s,closed_s:a.closed_s,
    open_s:a.open_s,gap_s:a.gap_s,required_window_s:duration(a)}}:{}),
   ...(require('./r15-draft-interface.cjs').usesSelectedParent(p.draft_interface_policy)?{usable_s:Math.max(0,available-start)}:{})};
 })};
}
function scheduleEyes(p,parent,b,as){
 const scheduled=gazeTimeline(p,as);
 if(p.operation==='create'&&Dwell.supports(p.event_dwell_policy)){
  for(const action of as){
   const draft=p.eyes.find(e=>e.id===action.id);
   const neutral=action.direction==='center'||Expression.isExpression(action.kind)&&action.level===Expression.neutral(action.kind);
   if(!draft||!neutral||!action.hold_s||draft.hold_s!==undefined||draft.hold_until||
      as.some(next=>next!==action&&eyeStart(next)>=eyeStart(action)&&channels(action).some(ch=>channels(next).includes(ch))))continue;
   scheduled.adjustments.push({rule:'remove-inferred-neutral-eye-dwell-1',eye_action_id:action.id,before:action.hold_s,after:0});
   action.hold_s=0;
  }
 }
 const retimeReturn=require('./r15-edit-speed.cjs').retimeEyes(p,parent,as,scheduled.adjustments);
 for(const a of as.filter(a=>Expression.isExpression(a.kind))){
  const draft=p.eyes.find(e=>e.id===a.id);
  const sides=eyeSides(a);
  const successors=sides.map(side=>Math.min(...as.filter(other=>other!==a&&
   eyeStart(other)>=eyeStart(a)&&eyeSides(other).includes(side)&&Expression.lane(other.kind)===Expression.lane(a.kind))
   .map(eyeStart)));
  const returning=(a.end.sides||sides).filter(side=>a.end.mode==='return_default'&&!Number.isFinite(successors[sides.indexOf(side)]));
  if(a.end.mode==='return_default'&&returning.length!==(a.end.sides||sides).length){
   if(draft.hold_until&&!returning.length)a.hold_s+=a.end.transition_s;
   a.end=returnEyes(sides,returning);
  }
  const next=Math.min(...successors);
  if(!draft.hold_until&&draft.hold_s===undefined&&draft.source?.kind!=='inherited'&&Number.isFinite(next))
   a.hold_s=Math.min(a.hold_s,inferredEyeHold(p,next-eyeStart(a)-a.move_s));
 }
 retimeReturn?.();
 if(!parent||!require('./r15-draft-interface.cjs').usesEditedEnding(p.draft_interface_policy))return scheduled;
 const gazes=scheduled.as.filter(a=>Expression.lane(a.kind)==='gaze');
 const end=b.built.motion.Meta.Duration;
 const suffix=[];
 for(const side of ['left','right']){
  if(Ending.holdsEyeLane(p,side,'gaze'))continue;
  const last=gazes.filter(a=>eyeSides(a).includes(side)).sort((x,y)=>eyeStart(x)-eyeStart(y)).at(-1);
  if(!last||last.direction==='center'||last.end.mode==='return_default'&&(!last.end.sides||last.end.sides.includes(side)))continue;
  const prior=parent.eyePlan.actions.find(a=>Ending.isGazeReturn(a)&&a.eyes===side);
  if(p.eye_only&&!prior&&!(p.eye_edit_channels||[]).includes(side+':gaze'))continue;
  const start=Math.max(prior?eyeStart(prior):parent.eyeMotion.Meta.Duration,eyeStart(last)+duration(last));
  suffix.push({id:'runtime_standby_gaze_'+side,kind:'gaze_to',eyes:side,stage_ordinal:1,
   binding:{stage_id:'body',event:'return_end',time_s:start,stage_end_s:end,task_ids:[]},offset_s:0,
   target:{x:0,y:0},direction:'center',move_s:.25,hold_s:0,locks:[],end:{mode:'hold_last',transition_s:0},
   source:{kind:'runtime_policy',rule:Ending.GAZE_RETURN_RULE}});
 }
 return {as:[...as,...suffix],adjustments:[...scheduled.adjustments,...suffix.map(a=>({
  rule:Ending.GAZE_RETURN_RULE,side:a.eyes,start_s:eyeStart(a),duration_s:a.move_s
 }))]};
}
function staticEyeTailAllowed(p){
 if(!require('./r15-draft-interface.cjs').usesSelectedParent(p.draft_interface_policy)||p.operation!=='create'||p.end!=='hold'&&!usesSharedTimeline(p)||
    p.preserved_body_duration||p.parent_playback_window||p.semantic_contract.edit_scope.preserve_duration)return false;
 const phased=require('./r15-draft-interface.cjs').usesArrivalHolds(p.draft_interface_policy);
 return !p.semantic_contract.requirements.some(r=>['preserve_duration','total_duration','ends_at'].includes(r.predicate)||!phased&&r.predicate==='hold'||
  [r.scope?.from,r.scope?.to].some(a=>a?.event==='group_end'||a?.event_id||
   a?.task==='group'&&['end','hold_end'].includes(a.event)));
}
function fitEyeTimeline(p,parent,b,as){
 const scheduled=scheduleEyes(p,parent,b,as);
 const available=b.built.motion.Meta.Duration;
 const end=a=>a.binding.time_s+a.offset_s+duration(a);
 const dwell=p.normalization?.find(row=>row.rule==='bailian-stage-terminal-blink-dwell-1');
 const blinking=dwell?scheduled.as.filter(a=>a.kind==='blink'):[];
 const blinkDwellEnd=blinking.length?Math.max(...blinking.map(end))+dwell.seconds:0;
 const required=Math.max(p.preserved_body_duration?.duration_s||0,blinkDwellEnd,...scheduled.as.map(end)),extra=required-available;
 if(extra<=1e-8)return {b,...scheduled};
 const EyeTail=require('./r15-eye-tail.cjs');
 const EyeFollow=require('./r15-eye-follow.cjs');
 const follow=parent&&EyeFollow.canExtend(p,scheduled.as.map(a=>({...a,end_s:end(a)})),available);
 if(parent&&required<=G.policy.max_duration_s&&(follow||EyeTail.allowed(p))){
  const reference=follow?{motion:b.built.motion,record:{output_sha256:b.built.report.output_sha256}}:parent;
  const extended=EyeTail.append(p,reference,b,required,follow?EyeFollow.TAIL:EyeTail.RULE);
  // Keep the anchor that started the eye-only extension. Re-evaluating
  // group.end against the longer export would move the requested event.
  const bound=scheduled.as.map(a=>({...a,binding:{...a.binding,stage_end_s:required}}));
  return {b:extended,as:bound,adjustments:scheduled.adjustments};
 }
 const generatedReturn=scheduled.as.some(a=>Ending.isGazeReturn(a)&&end(a)>available+1e-8);
 const extendForReturn=generatedReturn&&!p.semantic_contract.edit_scope.preserve_duration;
 const automatic=!p.semantic_contract.design_freedom.extend_final_hold&&(staticEyeTailAllowed(p)||extendForReturn);
 if(automatic&&!p.ledger.total_s&&required<=G.policy.max_duration_s&&p.operation==='create'&&staticEyeTailAllowed(p)&&
    require('./r15-draft-interface.cjs').usesBailianSolver(p.draft_interface_policy)){
  const reference={motion:b.built.motion,record:{output_sha256:b.built.report.output_sha256}};
  const extended=EyeTail.append(p,reference,b,required,'r15-unlocked-static-eye-window-1');
  const bound=scheduled.as.map(a=>({...a,binding:{...a.binding,stage_end_s:required}}));
  return {b:extended,as:bound,adjustments:scheduled.adjustments};
 }
 if(p.eye_only||p.ledger.total_s||p.parent_playback_window||!automatic&&!p.semantic_contract.design_freedom.extend_final_hold){
  const offending=scheduled.as.filter(a=>end(a)>available+1e-8);
  P.fail('EYE_WINDOW','眼部事件超出实际动作窗口',{required_end_s:required,available_end_s:available,missing_s:extra,
   profile:EYE_PROFILE,...eyeWindowDetails(p,as,available,offending),
   requirement_ids:p.semantic_contract.requirements.filter(r=>r.parts.some(s=>s.includes('eye'))||r.predicate==='preserve_duration').map(r=>r.id),
   allowed_change:p.parent_playback_window?
    'The selected parent playback window is fixed. Keep protected eye anchors and curves at their original times. Adjust only the edited task if it changed an anchor; do not move or shorten a protected eye action.':
    'If the available window is zero, shortening movement or hold cannot work. Use an earlier unlocked eye anchor if the original requirements permit it. Preserve all timing locks, eye directions and counts.'});
 }
 const extended=body(p,parent,extra);
 if(automatic){
  const checked=require('./r15-edit-evidence.cjs').scopedBody({motion:b.built.motion},{body:extended},
   ['left_arm','right_arm','head'],0,extended.built.motion.Meta.Duration,{allowEquivalentStaticSegments:true});
  if(!checked.pass)P.fail('EYE_WINDOW','延长眼部窗口会改变既有身体轨迹，需要重新安排设计',{before_s:available,requested_end_s:required,checked});
  extended.adjustments.push({rule:'r15-unlocked-static-eye-window-1',before_end_s:available,after_end_s:required,
   eye_action_ids:as.filter(a=>end(a)>available+1e-8).map(a=>a.id),verified_body_curves:checked});
 }else extended.adjustments.push({rule:'contract-authorized-static-final-window-1',before_end_s:required-extra,after_end_s:required,
  requirement_ids:p.semantic_contract.requirements.filter(r=>r.origin==='system_design').map(r=>r.id),
  meaning:'Final pose only; no motion target, count or explicit user time changed'});
 return {b:extended,...scheduleEyes(p,parent,extended,actions(p,extended,parent))};
}
function returnTiming(body){
 const built=body.built?.plan||body,actual=built.final_return;
 const scope=body.adjustments?.find(a=>a.rule==='scoped-final-return-4');
 if(scope)return {start_s:scope.start_s,end_s:scope.start_s+scope.duration_s,parts:scope.parts.flatMap(p=>p==='arms'?['left_arm','right_arm']:[p])};
 if(actual?.actual_duration_s>0)return {start_s:actual.start_s,end_s:actual.end_s,parts:Object.keys(G.parts)};
 if(body.body_completed_s!==undefined&&body.adjustments?.some(a=>a.rule==='complete-body-eye-final-state-tail-1')){
  const start_s=built.stage_work_end_s??Math.max(0,...body.tasks.map(t=>t.hold_end_s));
  if(body.body_completed_s>start_s)return {start_s,end_s:body.body_completed_s,parts:Object.keys(G.parts)};
 }
 return null;
}
function verifyEndEdit(p,result,parent,facts){
 const edit=p.changes.find(c=>c.kind==='set_end');
 if(!parent||!edit)return null;
 if(p.tail_edit)return require('./r15-tail-edit.cjs').verify(p,result,parent,P.fail);
 const onlyEnd=p.changes.every(c=>c.kind==='set_end');
 if(edit.return_s===undefined&&(!onlyEnd||!p.publication_policy))return null;
 const body=result.body,all=Object.keys(G.parts),Evidence=require('./r15-edit-evidence.cjs'),tol=1e-5;
 const before=returnTiming({...parent.r12Body,built:{plan:parent.bodyPlan}}),after=returnTiming(body);
 const details={previous_total_s:parent.motion.Meta.Duration,actual_total_s:facts.duration_s,previous_return:before,actual_return:after};
 if(onlyEnd&&Math.abs(facts.duration_s-parent.motion.Meta.Duration)<=tol&&
    Evidence.scopedBody(parent,result,all,0,facts.duration_s,{allowEquivalentStaticSegments:true}).pass)
  P.fail('NO_EFFECT','收尾编辑未改变实际动作曲线或总时长',{...details,
   ...(require('./r15-draft-interface.cjs').usesFinishEvents(p.draft_interface_policy)&&p.end==='standby'?
    {suggested_edit:{kind:'set_end',end:'standby',trim_tail:true}}:{}),
   field:'edits.set_end',allowed_fix:'Inspect the final authored hold and actual moving return separately. Use set_end with end: standby and trim_tail: true to shorten the selected ending without changing the main action, or choose a different return_s for an explicitly timed moving return. Edit an authored hold separately. If the action already ends as requested, answer without publishing an identical version.'});
 if(edit.return_s===undefined)return null;
 const actualMotion=after?.parts.flatMap(part=>(facts.parts[part]?.intervals||[]).filter(x=>x.moving&&
  x.end>after.start_s+tol&&x.start<after.end_s-tol).map(x=>({part,start_s:Math.max(x.start,after.start_s),end_s:Math.min(x.end,after.end_s)})))||[];
 const actualStart=Math.min(...actualMotion.map(x=>x.start_s)),actualEnd=Math.max(...actualMotion.map(x=>x.end_s));
 const actualSeconds=actualMotion.length?actualEnd-actualStart:null;
 const retained=onlyEnd&&after?Evidence.scopedBody(parent,result,all,0,after.start_s,{allowEquivalentStaticSegments:true}):null;
 const measured={...details,requested_return_s:edit.return_s,actual_return_s:actualSeconds,
  measured_motion_intervals:actualMotion,pre_return_curve_preserved:retained?.pass??null};
 if(actualSeconds===null||Math.abs(actualSeconds-edit.return_s)>tol||retained&&!retained.pass)
  P.fail('EVIDENCE','实际回位时长不符，或收尾修改改变了此前轨迹',{...measured,
   field:'edits.set_end.return_s',allowed_fix:'Choose a feasible moving return time within the declared range. Keep the original body path before the last hold ends. A pose that is already at standby has no moving return.'});
 return {requirement_id:'execution.set_end.return_s',predicate:'return_travel_duration',status:'satisfied',actual:measured};
}
function compileExact(p,parent,source=p){
 const pacing=require('./r15-motion-pacing.cjs');
 if(!pacing.enabled(p))return compileTimed(p,parent,source);
 const {plan,changes}=pacing.prepareEyes(p,EYE_PROFILE);
 return pacing.fit(plan,parent,source,compileTimed(plan,parent,source),compileTimed,changes);
}
function compileTimed(p,parent,source){if(p.measurement_policy==='r15-measurement-2'){const diagnostics=require('./r15-measurement.cjs').diagnostics(p.semantic_contract.requirements,{eventPolicy:p.event_policy,returnStartPolicy:p.return_start_policy,eyeEvents:require('./r15-draft-interface.cjs').usesEventBindings(p.draft_interface_policy),...require('./r15-measurement.cjs').headDirectionOptions(p)});if(diagnostics.length)P.fail('MEASUREMENT','测量接口需要修正，未运行数值搜索或发布动作',{stage:'measurement_interface',diagnostics});}
 const candidate={body:body(p,parent)};
 try{return finishCompile(p,parent,source,candidate);}
 catch(error){
  Object.defineProperty(error,'previewCandidate',{value:candidate});
  throw error;
 }
}
function eyeDraft(p,source,b,actions,adjustments){
 const hasExpressions=actions.some(a=>Expression.isExpression(a.kind));
 return {schema_version:hasExpressions?'eye-plan-3':'eye-plan-2',body:{run_id:'R15_BODY',output_sha256:b.built.report.output_sha256,duration_s:b.built.motion.Meta.Duration},configuration:Cfg.identity(hasExpressions?Cfg.expression:Cfg.logical),original_input:p.original_input,actions,requirements:{fixed_sides:[],forbidden:p.eye_open_sides.map(side=>({kind:'blink',eyes:side,source:'intent_contract'}))},stage_windows:[{ordinal:1,start:0,end:b.built.motion.Meta.Duration}],design_adjustments:adjustments,provenance:{kind:'intent-contract-execution',plan_sha256:V.hash(source),product_eye_profile:EYE_PROFILE}};
}

function finishCompile(p,parent,source,candidate){
const original=candidate.body;
let {b,as,adjustments}=fitEyeTimeline(p,parent,original,actions(p,original,parent));
const finalDwell=Dwell.requested(p);
if(finalDwell){
 const initialEyes=E.compile(eyeDraft(p,source,b,as,adjustments)).motion,available=b.built.motion.Meta.Duration;
 const start=Dwell.lastMotion(Dwell.curves(b.built.motion,initialEyes),available),end=start+finalDwell.value;
 if(!Number.isFinite(start)||end<available-F.TIME||end>G.policy.max_duration_s||
    p.ledger.total_s&&Math.abs(end-p.ledger.total_s)>F.TIME)
  P.fail('TIME','回位结束后的静止段与实际播放窗口冲突',{
   quote:finalDwell.quote,return_end_s:start,requested_hold_s:finalDwell.value,available_s:available,
   required_end_s:end,locked_duration_s:p.ledger.total_s,
   allowed_fix:'Keep the post-return dwell. Remove only unrequested trailing idle time or fit the remaining movement into the locked duration.'
  });
 if(end>available+F.TIME){
  const reference={motion:b.built.motion,record:{output_sha256:b.built.report.output_sha256}};
  b=require('./r15-eye-tail.cjs').append(p,reference,b,end,Dwell.RULE);
  as=as.map(action=>({...action,binding:{...action.binding,stage_end_s:end}}));
 }
}
if(p.hardware_profile===require('./r15-dasheng-293.cjs').PROFILE&&!p.eye_only)
 b.built=require('./r15-dasheng-293.cjs').exportBody(b.built,G.config);
candidate.body=b;
for(const a of as){const start=a.binding.time_s+a.offset_s,end=start+duration(a),next=as.filter(z=>z!==a&&channels(z).some(ch=>channels(a).includes(ch))).sort((x,y)=>x.binding.time_s+x.offset_s-y.binding.time_s-y.offset_s).find(z=>z.binding.time_s+z.offset_s>=start-1e-8);if(start<0||end>b.built.motion.Meta.Duration+1e-8||next&&channels(a).some(ch=>channels(next).includes(ch)&&start+channelDuration(a,ch)>eyeStart(next)+1e-8))P.fail('EYE_WINDOW','眼部事件与实际通道窗口重叠，需要设计层重新安排',{action:a.id,actual_interval_s:[start,end],next:next?.id,available_end_s:next?next.binding.time_s+next.offset_s:b.built.motion.Meta.Duration,profile:EYE_PROFILE,...eyeWindowDetails(p,as,next?next.binding.time_s+next.offset_s:b.built.motion.Meta.Duration,[a]),...(require('./r15-draft-interface.cjs').usesJointProtocol(p.draft_interface_policy)?{missing_s:Math.max(-start,end-(next?next.binding.time_s+next.offset_s:b.built.motion.Meta.Duration),0)}:{}),no_silent_compression:true});}
const plan=eyeDraft(p,source,b,as,adjustments);
let built;
try{built=E.compile(plan);}
catch(error){
 if(error.previewEye)candidate.eye={built:error.previewEye};
 if(error.code==='EYE_CURVE_CHECK'&&error.details?.forbidden)P.fail('EYE_DESIGN','实际眼部曲线违反契约中的禁止要求，需要定向修复',{
  actual_code:error.code,actual_check:error.details,requirement_ids:p.semantic_contract.requirements.filter(r=>r.predicate==='open').map(r=>r.id)
 });
 throw error;
}
const eye={plan,built,bindings:built.schedule.map(a=>({id:a.action_id,body_sha256:b.built.report.output_sha256,event:a.binding.event,time_s:a.start_s}))},result={body:b,eye};
candidate.eye=eye;
const facts=F.observe(p,result,parent),checks=F.verify(p,result,parent,facts);if(!checks.pass){
 try{P.fail('EVIDENCE','实际曲线未满足语义契约或关键证据不足',{stage:'actual-curve-semantic-check',checks:checks.rows.filter(r=>!['satisfied','requires_independent_review'].includes(r.status)),facts,allowed_change:'Repair the interpretation if the contract misreads the original; otherwise repair only the permitted design. Requirements may not be dropped.'});}
 catch(error){
  Object.defineProperty(error,'compiledCandidate',{value:{...result,facts,checks}});
  throw error;
 }
}const endEdit=verifyEndEdit(p,result,parent,facts);if(endEdit)checks.rows.push(endEdit);if(require('./r15-draft-interface.cjs').usesNearHead(p.draft_interface_policy))checks.rows.push(...require('./r15-near-head.cjs').verify(p,parent,b,P.fail));result.facts=facts;result.audit={pass:true,method:'R15 actual polynomial observations and independent contract predicates; inherited mechanical checks remain mandatory',rows:checks.rows,duration_s:b.built.motion.Meta.Duration,mechanical:b.built.report.checks,semantic_facts_sha256:V.hash(facts),hardware_validated:false};result.proof=parent?{pass:true,parent_version_id:parent.record.plan_version.version_id,body_byte_identical:facts.parent_diff.body_byte_identical,...(facts.parent_diff.body_static_tail?{body_static_tail:facts.parent_diff.body_static_tail}:{}),contract_scope:p.semantic_contract.edit_scope}:null;return result;}
function measuredBilateral(checked){
 const {result,receipt}=checked;
 result.body.adjustments.push(receipt);
 const predicate=receipt.rule==='r15-single-arm-geometry-1'?'arm_geometry':'bilateral_geometry';
 result.audit.rows.push({requirement_id:'execution.'+predicate,predicate,
  status:'satisfied',actual:receipt});
 return result;
}
function compile(p,parent){
 try{
  const baseline=compileExact(p,parent);
  if(p.operation!=='create'||!require('./r15-draft-interface.cjs').usesTypedCreate(p.draft_interface_policy))return baseline;
  const review=require('./r15-arm-motion-review.cjs'),failures=review.declaredFailures(p,baseline.facts);
  if(!failures.length)return baseline;
  const Geometry=require('./r15-bilateral-geometry.cjs'),groups=new Map();
  for(const r of p.semantic_contract.requirements){
   const pair=Geometry.group(p,r,null,{allowSingle:true});
   if(pair&&failures.some(f=>f.expected.direction===pair.direction&&pair.tasks.some(t=>'arm_motion/'+t.id===f.requirement_id)))
    groups.set(pair.tasks.map(t=>t.id).join('|')+'|'+pair.direction,{...pair,rows:[]});
  }
  if(!groups.size)return baseline;
  const checked=Geometry.search(p,parent,{groups:[...groups.values()],baseline,
   compile:(draft,selected)=>compileExact(draft,selected,p),
   accept:result=>!review.declaredFailures(p,result.facts).length});
  return checked?measuredBilateral(checked):baseline;
 }
 catch(error){
  if(require('./r15-draft-interface.cjs').usesSemanticReflow(p.draft_interface_policy)){
   const reflow=require('./r15-semantic-reflow.cjs').buildRetry(p,parent,error,(draft,selected)=>compileExact(draft,selected,p));
   if(reflow)return reflow;
  }
  if(!require('./r15-draft-interface.cjs').usesBilateralGeometry(p.draft_interface_policy)||!error.compiledCandidate)throw error;
  const Geometry=require('./r15-bilateral-geometry.cjs'),groups=Geometry.fromFailure(p,error);
  if(!groups.length)throw error;
  const searchOptions={groups,baseline:error.compiledCandidate,
   ...(require('./r15-draft-interface.cjs').usesTypedCreate(p.draft_interface_policy)&&p.operation==='create'?
    {accept:candidate=>!require('./r15-arm-motion-review.cjs').declaredFailures(p,candidate.facts).length}:{}),
   compile:(draft,selected)=>compileExact(draft,selected,p)};
  const checked=Geometry.search(p,parent,searchOptions)||
   (p.operation==='create'&&require('./r15-draft-interface.cjs').usesBailianSolver(p.draft_interface_policy)?
    Geometry.searchSequence(p,parent,{...searchOptions,buildBody:body}):null);
  if(!checked)throw error;
  return measuredBilateral(checked);
 }
}
module.exports={compile,compileExact,body,DIRECTIONS,EYE_PROFILE,event,neutralHold,newEyeEnd};
