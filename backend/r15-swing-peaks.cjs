'use strict';

const K=require('../public/preview-assets/body-kinematics.js');
const {definition,solve}=require('./generated-solver.cjs');
const {angle}=require('./r15-arm-elevation.cjs');
const {M}=require('./runtime-v04/core.cjs');
const X=require('./execution-context.cjs');
const ARMS=['left_arm','right_arm'];
const TIME=1e-6;
const HEIGHT=1e-5;
const POSE=1e-5;

const reference=(plan,event)=>[event.id,event.name,plan.tasks.find(task=>task.id===event.id)?.group_name];
const stateAt=(curves,time)=>Object.fromEntries(curves.map(curve=>[curve.id,M.evaluate(curve,time,-1)[0]]));
function observation(curves,rig,part,time_s){
 const q=stateAt(curves,time_s),state=K.state(rig,q),side=part.split('_')[0];
 const hand=state.tasks[side+'_hand'];
 const region=(name)=>K.measure(hand,state.regions[side+'_'+name]);
 const joints=Object.values(require('./r12-compile.cjs').axes[part]).map(id=>q[id]);
 return {time_s,hand_m:hand,height_m:hand[1],elevation_deg:angle(part,q,rig),joints,region};
}

function turns(curves,rig,window,evidence){
 const item=evidence.windows.find(row=>row.task===window.id);
 const channel=item?.channels.find(row=>row.id===item.dominant_channel);
 if(item?.status!=='measured'||!item.observed_cycles||!channel)return null;
 const at=time=>observation(curves,rig,window.part,time);
 const pairs=channel.turns?channel.turns.filter((_,i)=>i%2===0).map((_,i)=>[
  at(channel.turns[i*2].time_s),at(channel.turns[i*2+1].time_s)]):
  channel.complete_roundtrips.map(trip=>[at(trip.start_s),at(trip.turn_s),at(trip.end_s)]);
 const records=[];
 let previous;
 for(const points of pairs){
  const ordered=points.slice().sort((a,b)=>a.height_m-b.height_m);
  const low=ordered[0],high=ordered.at(-1);
  if(high.height_m-low.height_m<=HEIGHT)return null;
  const between=ordered.slice(1,-1);
  if(between.some(p=>Math.min(p.height_m-low.height_m,high.height_m-p.height_m)>HEIGHT))return null;
  // Confirm the chosen up/down turns against the FK path between actual
  // polynomial turn boundaries, including motion on a second joint.
  const spans=previous&&previous.time_s+TIME<points[0].time_s?[previous,...points]:points;
  for(let i=1;i<spans.length;i++){
   for(let j=1;j<24;j++){
    const atTime=spans[i-1].time_s+(spans[i].time_s-spans[i-1].time_s)*j/24;
    const height=at(atTime).height_m;
    if(height<low.height_m-HEIGHT||height>high.height_m+HEIGHT)return null;
   }
  }
  records.push({
   upper:points.filter(p=>high.height_m-p.height_m<=HEIGHT),
   lower:points.filter(p=>p.height_m-low.height_m<=HEIGHT)
  });
  previous=points.at(-1);
 }
 return records.length===item.observed_cycles?records:null;
}

function bodyWindows(parent){
 return parent.r12Body.tasks.map(row=>({id:row.id,name:row.name,part:row.part,start:row.start_s,arrival:row.arrival_s,
  end:row.end_s,hold_end:row.hold_end_s,cycle_start:row.cycle_start_s,cycle_pattern:row.cycle_pattern}));
}
function measure(requirement,plan,facts,{body,parent,cycleEvidence,models,phaseAware=false}){
 const target=requirement.endpoint,rig=definition(),refs=requirement.tasks||[],matched=new Set();
 const oldCurves=parent&&target.relation?models(parent.motion):null,oldWindows=oldCurves?bodyWindows(parent):[];
 const observed=[];
 for(const part of requirement.parts){
  const windows=facts.windows.filter(w=>w.part===part&&!w.continuation&&refs.some(ref=>reference(plan,w).includes(ref)));
  if(!windows.length)observed.push({part,status:'insufficient',reason:'No actual swing task for this subject.'});
  for(const window of windows){
   refs.filter(ref=>reference(plan,window).includes(ref)).forEach(ref=>matched.add(ref));
   const old=oldWindows.find(w=>w.id===window.id&&w.part===part);
   const actual=turns(body,rig,window,cycleEvidence(body,[window],part,window.start,window.end,{phaseAware,allWindows:facts.windows}));
   const before=old&&turns(oldCurves,rig,old,cycleEvidence(oldCurves,[old],part,old.start,old.end,{phaseAware,allWindows:oldWindows}));
   if(!actual||target.relation&&(!before||before.length!==actual.length)){
    observed.push({part,task:window.id,status:'insufficient',reason:'Missing complete matching swing cycles.'});
    continue;
   }
   const cycles=actual.map((pair,i)=>{
    const previous=before?.[i]?.[target.extremum];
    const readings=pair[target.extremum].map((turn,index)=>{
     const oldTurn=previous?.[Math.min(index,previous.length-1)],region=target.region?turn.region(target.region):null;
     const delta=oldTurn?turn.height_m-oldTurn.height_m:null;
     const same=oldTurn&&turn.joints.every((value,k)=>Math.abs(value-oldTurn.joints[k])<=POSE);
     const direction=target.extremum==='upper'?1:-1;
     const relation=target.relation==='further'?delta*direction>HEIGHT:target.relation==='preserve'?same&&Math.abs(delta)<=HEIGHT:true;
     const distance=region?region.region_error_m:null;
     const pass=relation&&(!region||distance<=(target.max_distance_m??0)+HEIGHT)&&
      (target.elevation_deg===undefined||Math.abs(turn.elevation_deg-target.elevation_deg)<=3);
     const {region:ignored,...point}=turn;
     return {...point,...(oldTurn?{parent_time_s:oldTurn.time_s,parent_height_m:oldTurn.height_m,
      height_change_m:delta,parent_joints:oldTurn.joints}:{}),...(region?{region_distance_m:distance}:{}),pass:!!pass};
    });
    return {cycle:i+1,readings};
   });
   observed.push({part,task:window.id,task_name:window.name,status:cycles.every(c=>c.readings.every(e=>e.pass))?'satisfied':'violated',cycles});
  }
 }
 const unmatched_tasks=refs.filter(ref=>!matched.has(ref));
 const status=!observed.length||unmatched_tasks.length||observed.some(row=>row.status==='insufficient')?'insufficient':
  observed.every(row=>row.status==='satisfied')?'satisfied':'violated';
 return {status,...(status==='satisfied'?{}:{message:'实际摆动极点未满足指定位置、幅度变化或父版保护。'}),
  actual:{target,observed,unmatched_tasks,measurement:'curve_turns_with_sampled_fk_consistency',height_tolerance_m:HEIGHT,
   pose_tolerance:POSE,repair:'Change only the selected peak. Keep the opposite peak and event times. Use swing_peak_pose for a parent sequence and a region target.'}};
}

function poseFor(q,part,rig){
 return Object.fromEntries(Object.entries(require('./r12-compile.cjs').axes[part]).map(([axis,id])=>{
  const [lo,hi]=rig.ranges[id];
  return [axis,2*(q[id]-lo)/(hi-lo)-1];
 }));
}

function suggest({tasks,region,max_distance_m=0,extremum='upper'},parent,{models,cycleEvidence,phaseAware=false}){
 const unavailable=(reason,details={})=>({status:'PEAK_SUGGESTION_UNAVAILABLE',reason,...details,published:false});
 if(!parent)return unavailable('Select a successful motion version first.');
 const previous=parent.r12Plan,windows=bodyWindows(parent),curves=models(parent.motion),rig=definition();
 if((previous.amplitude??1)!==1||(previous.tempo??1)!==1)
  return unavailable('This tool requires unscaled parent waypoints. Use measured peak targets in a new draft.');
 const edits=[],observed=[],seen=new Set(),phaseAdjustments=[];
 for(const id of tasks){
  const possible=previous.tasks.filter(task=>[task.id,task.name].includes(id));
  if(possible.length!==1)return unavailable('Choose an exact parent swing task.',{task:id});
  const [task]=possible,part=task.part;
  if(seen.has(task.id)||task.tool!=='sequence'||!ARMS.includes(part)||(task.amplitude??1)!==1||(task.tempo??1)!==1)
   return unavailable('This tool supports unique compiled arm sequences. All drafts can still be checked by peak requirements.',{task:id});
  seen.add(task.id);
  const window=windows.find(w=>w.id===task.id);
  if(!window)return unavailable('The swing has no recorded motion window.',{task:id});
  const evidence=cycleEvidence(curves,[window],part,window.start,window.end,{phaseAware,allWindows:windows});
  const peaks=turns(curves,rig,window,evidence);
  if(!peaks)return unavailable('The parent does not have complete and unambiguous swing cycles.',{task:id});
  const times=[...new Set(peaks.flatMap(pair=>pair[extremum].map(turn=>turn.time_s)))].sort((a,b)=>a-b);
  const side=part.split('_')[0],row=parent.r12Body.tasks.find(t=>t.id===task.id),proposed=new Map();
  for(const time of times){
   X.check();
   const q=stateAt(curves,time),target={id:task.id,part,hand:side+'_hand',region:side+'_'+region};
   if(!region){proposed.set(time,poseFor(q,part,rig));continue;}
   const result=solve(target,{incoming:q});
   const best=result.best;
   if(!best||best.measurement.region_error_m>max_distance_m+HEIGHT)
    return unavailable('No peak pose within the requested software distance was found.',{task:task.id,time_s:time,
     required_distance_m:max_distance_m,best_distance_m:best?.measurement.region_error_m??null});
   proposed.set(time,poseFor(best.q,part,rig));
   observed.push({task:task.id,time_s:time,hand_m:best.hand,elevation_deg:angle(part,best.q,rig),
    distance_to_region_m:best.measurement.region_error_m});
  }
  let cursor=window.start,changed=0,changedEnd=false;
  let points=row.points.map(point=>{
   cursor+=point.move_s;
   const time=times.find(t=>Math.abs(t-cursor)<=TIME);
   if(time!==undefined){
    changed++;
    if(Math.abs(window.end-cursor)<=TIME)changedEnd=true;
   }
   const pose=time===undefined?poseFor(stateAt(curves,cursor),part,rig):proposed.get(time);
   cursor+=point.hold_s;
   return {pose,move_s:point.move_s,...(point.hold_s?{hold_s:point.hold_s}:{})};
  });
  if(changed!==times.length||Math.abs(cursor-window.hold_end)>TIME)
   return unavailable('An observed turn does not match a replaceable waypoint on this sequence.',{task:id});
  const following=windows.filter(w=>w.part===part&&w.id!==task.id&&w.start>=window.hold_end-TIME)
   .sort((a,b)=>a.start-b.start)[0];
  const visible=evidence.windows[0]?.visible_peaks;
  if(phaseAware&&visible?.counts_match_cycles===false&&visible.sides.length===2){
   const count=evidence.observed_cycles,allPeaks=[...visible.positive,...visible.negative];
   const shape=points.length===2*count+1&&points.length===allPeaks.length&&following&&
    Math.abs(following.start-window.end)<=TIME&&points.every(point=>!point.hold_s);
   if(!shape)return unavailable('This repeated pose needs an explicit phase edit to remove the extra turn without changing other motion.',{task:id});
   let waypointTime=window.start;
   if(!points.every(point=>{waypointTime+=point.move_s;return allPeaks.some(p=>Math.abs(p.time_s-waypointTime)<=TIME);}))
    return unavailable('Visible peaks do not match the replaceable waypoints.',{task:id});
   const phase=(window.end-window.start-points[0].move_s)/(2*count-1);
   let at=window.start;
   points=points.slice(0,-1).map((point,index,kept)=>{
    const move_s=!index?point.move_s:index===kept.length-1?window.end-at:phase;
    at+=move_s;
    return {...point,move_s};
   });
   changedEnd=true;
   phaseAdjustments.push({task_id:task.id,subject_cycles:count,before_peaks:allPeaks.length,planned_peaks:2*count,
    turn_interval_s:phase,swing_end_s:window.end,closing_task_id:following.id});
  }
  edits.push({kind:'replace_task',target:{task:task.id},task:{name:task.name,part,tool:'sequence',points}});
  if(changedEnd&&following){
   const next=previous.tasks.find(t=>t.id===following.id),endpoint=stateAt(curves,following.arrival);
   const cleanReturn=next?.tool==='move'&&!next.round_trip&&
    Object.values(require('./r12-compile.cjs').axes[part]).every(id=>Math.abs(endpoint[id]-rig.standby[id])<=POSE)&&
    Math.abs(following.start-window.hold_end)<=TIME;
   if(!cleanReturn)return unavailable('A connected motion will receive a different entry pose. Design that transition explicitly.',{task:id,following:following.id});
   edits.push({kind:'replace_task',target:{task:next.id},task:{name:next.name,part,tool:'move',
    pose:poseFor(endpoint,part,rig),duration_s:following.arrival-following.start,
    ...(next.hold_s===undefined?{}:{hold_s:next.hold_s})}});
  }
 }
 if(!region&&!phaseAdjustments.length)return unavailable('No extra full-scale boundary turn needs correction.');
 return {status:'PEAK_EDIT_SUGGESTION',parent_version_id:parent.record.plan_version.version_id,edits,
  evidence:observed,...(phaseAdjustments.length?{phase_adjustments:phaseAdjustments}:{}),
  published:false,next:'Submit these edits directly with the original peak requirements. Compile and measure before publication.'};
}

module.exports={ARMS,bodyWindows,turns,stateAt,measure,suggest};
