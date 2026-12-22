'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const unique=(rows,name)=>rows.filter(t=>t.name===name).length===1&&rows.find(t=>t.name===name);
const sides=e=>e.side==='both'?['left_eye','right_eye']:[e.side+'_eye'];
const simpleMove=t=>t?.tool==='move'&&t.round_trip===true&&t.cycles===1&&Number.isFinite(t.hold_s)&&t.hold_s>0&&Number.isFinite(t.duration_s)&&t.duration_s>0&&t.pose&&typeof t.pose==='object'&&!Array.isArray(t.pose);

function bind(draft,body,eyes,log){
 const requirements=draft.intent.requirements,all=[...body,...eyes];
 if(all.some(t=>typeof t!=='object'||Array.isArray(t))||requirements.some(r=>!r||typeof r!=='object'))return;
 for(const r of requirements){
  if(!r||!Array.isArray(r.tasks))continue;
  const t=r.tasks.length===1&&unique(all,r.tasks[0]);
  if(r.predicate==='starts_at'&&r.start&&t?.start&&r.value===undefined&&r.unit===undefined&&r.scope===undefined&&equal(r.start,t.start)){
   log.push({rule:'same-task-start',task:t.name,before:structuredClone(r.start),source:'plan.tasks.start'});
   delete r.start;
  }
  if(r.predicate==='return_together'&&r.event==='return_start'){
   log.push({rule:'explicit-return-start',tasks:r.tasks,event:r.event});delete r.event;
  }
 }
 // Re-design only a single, design-timed excursion from standby. A counted sequence,
 // other events on the same body lane, explicit timing or ambiguous names need the designer.
 if(draft.plan.end&&draft.plan.end!=='standby'||draft.plan.end_scope)return;
 const returns=requirements.filter(r=>r?.predicate==='return_together');
 if(returns.length!==1)return;
 const r=returns[0];
 if(!Array.isArray(r.tasks)||r.tasks.length<2||new Set(r.tasks).size!==r.tasks.length||
    Object.keys(r).some(k=>!['origin','predicate','tasks','parts','quote','source_turn_id','id'].includes(k)))return;
 if(r.parts!==undefined&&!Array.isArray(r.parts))return;
 const selected=r.tasks.map(n=>unique(all,n));if(selected.some(t=>!t))return;
 const moves=selected.filter(t=>body.includes(t)),looks=selected.filter(t=>eyes.includes(t));
 if(!moves.length||!moves.every(t=>simpleMove(t)&&['head','left_arm','right_arm'].includes(t.part)&&
   body.filter(b=>b.part===t.part||b.part==='arms'&&t.part.endsWith('_arm')).length===1))return;
 const parts=moves.map(t=>t.part).concat(looks.flatMap(sides));
 if(r.parts&&!equal([...new Set(r.parts.flatMap(p=>p==='eyes'?['left_eye','right_eye']:p==='arms'?['left_arm','right_arm']:[p]))].sort(),[...new Set(parts)].sort()))return;
 const allowed=['starts_at','start_at','starts_at_event','before','return_together','hold','stationary','direction','eye_direction','arrival_target','design_intent'];
 if(requirements.some(req=>!allowed.includes(req?.predicate)||req.tasks!==undefined&&!Array.isArray(req.tasks)))return;
 // Do not change a referenced event's identity from a round trip's end to its arrival.
 const names=new Set(moves.map(t=>t.name));
 if([...body.map(t=>t.start),...eyes.flatMap(e=>[e.at,e.hold_until]),...requirements.flatMap(q=>[q.scope?.from,q.scope?.to])]
   .some(a=>a&&names.has(a.after??a.task)&&!['arrival','hold_end','start','motion_start'].includes(a.event)))return;
 if(requirements.some(q=>q.predicate==='before'&&Array.isArray(q.tasks)&&q.tasks.some(n=>names.has(n))&&!['arrival','hold_end'].includes(q.first_event)))return;
 if(!looks.length){
  if(moves.length!==body.length||eyes.length)return;
 }else{
  // Both actual return starts are measured against the one named hold end.
  if(moves.length!==1||moves[0].part!=='head'||looks.length!==1||r.id)return;
  const t=moves[0],look=looks[0],anchor={task:t.name,event:'hold_end'};
  if(look.kind!=='gaze'||look.direction==='center'||!['left','right','both'].includes(look.side))return;
  const lane=eyes.filter(e=>e.kind==='gaze'&&sides(e).some(p=>sides(look).includes(p)));
  const back=lane.find(e=>e!==look&&e.side===look.side&&e.direction==='center'&&equal(e.at,anchor));
  if(lane.length!==2||!back||!unique(all,back.name))return;
  const name=t.name+'_return';
  if(all.some(row=>row.name===name))return;
  const pose={};
  for(const axis of Object.keys(t.pose)){
   if(!['yaw','pitch','roll','lift'].includes(axis))return;
   pose[axis]=axis==='lift'?.5:0;
  }
  const reset={name,part:t.part,tool:'move',pose,duration_s:t.duration_s,start:{after:t.name,event:'hold_end'}};
  // body is the binder's filtered view of draft.plan.tasks.
  draft.plan.tasks.push(reset);body.push(reset);
  const checks=[{part:t.part,name},...sides(look).map(part=>({part,name:back.name}))].map(subject=>({
   origin:r.origin,...(r.quote?{quote:r.quote}:{}),...(r.source_turn_id?{source_turn_id:r.source_turn_id}:{}),
   predicate:'starts_at_event',tasks:[subject.name],parts:[subject.part],scope:{kind:'interval',from:anchor},value:0,unit:'seconds'}));
  requirements.splice(requirements.indexOf(r),1,...checks);
  log.push({rule:'head-gaze-shared-return',before:structuredClone(r),after:checks,return_task:reset});
 }
 for(const t of moves){
  log.push({rule:'single-held-excursion',task:t.name,before:{cycles:t.cycles,round_trip:true,duration_s:t.duration_s},
   after:{outbound_s:t.duration_s,hold_s:t.hold_s,return:looks.length?'explicit':'group_standby'},reason:'Fit the declared arrival, hold and synchronized return with unlocked leg times.'});
  delete t.round_trip;delete t.cycles;
 }
}
function verify(p,facts){
 if(p.operation!=='create')return [];
 return (p.normalization||[]).filter(n=>n.rule==='single-held-excursion').map(n=>{
  const window=facts.windows.find(w=>w.name===n.task);
  const channels=facts.parts[window?.part]?.channels_observed||[];
  const moving=channels.filter(c=>c.monotone_legs.length);
  const evidence=moving.map(c=>{
   const legs=c.monotone_legs,first=legs[0],back=legs.at(-1);
   return {channel:c.id,arrival_s:first.end,return_start_s:back.start,actual_hold_s:back.start-first.end,
    returned:Math.abs(back.to-c.initial)<1e-6,legs:legs.length};
  });
  const pass=evidence.length>0&&evidence.every(c=>c.legs===2&&c.returned&&
   Math.abs(c.actual_hold_s-n.after.hold_s)<1e-5&&Math.abs(c.arrival_s-window.arrival)<1e-5);
  return {requirement_id:'execution.excursion.'+(window?.id||n.task),predicate:'held_excursion',
   status:pass?'satisfied':'violated',expected:{task:n.task,hold_s:n.after.hold_s},actual:evidence};
 });
}
module.exports={bind,verify};
