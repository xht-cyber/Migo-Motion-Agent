'use strict';
// Allocate only local eye design times. Event bindings and body time are immutable.
const VERSION='orchestrated-eye-timeline-2',EPS=1e-9;
const channels=a=>(a.eyes==='both'?['left','right']:[a.eyes]).map(s=>s+(a.kind==='blink'?'.open':'.gaze'));
const start=a=>a.binding.time_s+a.offset_s;
const duration=a=>a.kind==='blink'?a.cycles*(a.close_s+a.closed_s+a.open_s)+(a.cycles-1)*a.gap_s:a.move_s+a.hold_s+(a.end.mode==='return_default'?a.end.transition_s:0);
function fit(actions,adjustments,fail){
 for(const a of actions){
  const ids=channels(a),lo=start(a),others=actions.filter(b=>b!==a&&channels(b).some(id=>ids.includes(id))).sort((b,c)=>start(b)-start(c));
  const same=others.find(b=>Math.abs(start(b)-lo)<=EPS);if(same)fail('ORCH_EYE_TIME_CONFLICT','同一眼部通道的两个动作绑定同一时刻，无法保留两项要求',{action:a.id,conflict:same.id,time_s:lo});
  const next=others.find(b=>start(b)>lo+EPS),hi=Math.min(a.binding.stage_end_s,next?start(next):Infinity),available=hi-lo,before=duration(a);
  if(before<=available+EPS)continue;
  const changes=[];let excess=before-available;
  function reduce(field,minimum){const old=field==='return_s'?a.end.transition_s:a[field];if(a.locks.includes(field)||field==='return_s'&&a.locks.includes('end'))return;const n=Math.min(Math.max(0,old-minimum),excess);if(n<=0)return;if(field==='return_s')a.end.transition_s-=n;else a[field]-=n;excess-=n;changes.push({field,before:old,after:old-n});}
  if(a.kind==='blink'){
   const locked=['close_s','closed_s','open_s','gap_s'].some(k=>a.locks.includes(k));const min=a.cycles*(.03+.0+.03);
   if(!locked&&available>=min-EPS){const f=available/before;for(const k of ['close_s','closed_s','open_s','gap_s']){const old=a[k];a[k]*=f;changes.push({field:k,before:old,after:a[k]});}if(a.close_s<.03-EPS||a.open_s<.03-EPS)fail('ORCH_EYE_TIME_CONFLICT','眼部设计可用窗口不足以保留眨眼次数和最短开合时间',{action:a.id,available});excess=0;}
  }else{reduce('hold_s',0);if(excess>EPS)reduce('return_s',.03);if(excess>EPS)reduce('move_s',a.kind==='gaze_hold'?0:.03);}
  if(excess>EPS||duration(a)>available+EPS)fail('ORCH_EYE_TIME_CONFLICT','眼部锁定要求与实际事件窗口冲突，未移动事件或延长身体',{action:a.id,next_action:next?.id,available_s:available,required_s:before,locks:a.locks});
  adjustments.push({rule:VERSION,action_id:a.id,origin:'system_design',reason:'Fit unlocked local durations before the next action on the same actual eye channels; preserve event offsets, target, side and count',next_action_id:next?.id||null,window_s:[lo,hi],requested_duration_s:before,effective_duration_s:duration(a),changes});
 }
 return actions;
}
module.exports={VERSION,fit,duration,start,channels};
