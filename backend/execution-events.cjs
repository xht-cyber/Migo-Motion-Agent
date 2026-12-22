'use strict';
// Rest intervals in the executable plan, independent of how dwell is represented.
const C=require('./runtime-v04/compiler.cjs');
const EPS=1e-8;
function movements(plan){const rows=[];
 for(const s of plan.stages)for(const t of s.tracks)for(const id of t.channels){
  if(t.source)rows.push({id,start:s.start_s+t.local_entry_interval_s[0],end:s.start_s+t.ready_s,unknown:true});
  else if(t.generated){for(const p of t.generated.points){if(!Number.isFinite(p.from[id]?.[0])||!Number.isFinite(p.full_target[id]?.[0]))rows.push({id,start:s.start_s+p.move_start_s,end:s.start_s+p.arrival_s,unknown:true,issue:'missing_event_channel'});else if(Math.abs(p.from[id][0]-p.full_target[id][0])>EPS)rows.push({id,start:s.start_s+p.move_start_s,end:s.start_s+p.arrival_s,from:p.from[id][0],to:p.full_target[id][0]});}}
  else if(Math.abs(t.incoming[id][0]-t.first[id][0])>EPS)rows.push({id,start:t.global_entry_start_s,end:s.start_s+t.local_entry_interval_s[1],from:t.incoming[id][0],to:t.first[id][0]});
 }
 if(plan.final_return.actual_duration_s>0)for(const id of C.IDS){const from=plan.stages.at(-1).outgoing[id][0],to=plan.final_return.target[id];if(Math.abs(from-to)>EPS)rows.push({id,start:plan.final_return.start_s,end:plan.final_return.end_s,from,to});}
 return rows.sort((a,b)=>a.start-b.start||a.end-b.end);
}
function dwell(plan,event,channels){const later=movements(plan).filter(m=>channels.includes(m.id)&&m.end>event.arrival+EPS),first=later.find(m=>m.start>=event.arrival-EPS||m.end>event.arrival+EPS),end=first?Math.max(event.arrival,first.start):plan.expected_duration_s;
 const atReturn=first&&!first.unknown&&Math.abs(first.to-C.standby[first.id])<EPS&&later.every(m=>!m.unknown&&Math.abs(m.to-C.standby[m.id])<EPS);
 return{start_s:event.arrival,end_s:end,duration_s:end-event.arrival,channels,return_start_s:atReturn?end:null,representation:'continuous rest through point, stage-end, unassigned and hold_current intervals'};
}
function carriers(spec,plan,event,channels,end){const out=[],t=spec.stages[event.stage].tracks[event.track],p='stages.'+event.stage+'.tracks.'+event.track+'.action'+(t.action.kind==='waypoints'?'.points.'+event.point:'');if(event.hold_s>0)out.push({path:p+'.hold_s',value:event.hold_s});
 for(const [si,s]of plan.stages.entries()){if(s.end_s<=event.arrival+EPS||s.start_s>=end-EPS)continue;for(const [ti,t]of s.tracks.entries())if(t.action.kind==='hold_current'&&t.channels.some(id=>channels.includes(id))&&t.minimum_hold_s>0)out.push({path:'stages.'+si+'.tracks.'+ti+'.hold.minimum_s',value:t.minimum_hold_s});}
 return out;
}
module.exports={movements,dwell,carriers};
