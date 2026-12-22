'use strict';
// Independent acceptance oracle: infer return motion from saved scalar polynomials,
// without semantic bindings, stage labels, end_pose fields or model statements.
const C=require('./runtime-v04/compiler.cjs'),M=require('./runtime-v03/engine/math');
const TIME_TOLERANCE_S=.001,POSITION=1e-7,VELOCITY=1e-5,ACCELERATION=1e-3;
const value=(p,u)=>p.reduce((a,c,i)=>a+c*u**i,0);
function check(motion,parts){const issues=[],windows=[],models=M.prepareMotion(motion,C.config,{mode:'raw'}).models,T=motion.Meta.Duration;
 for(const part of parts){const channels=[];for(const id of C.parts[part]||[]){if(!motion.Curves.some(c=>c.Id===id)){issues.push({kind:'missing_serialized_channel',part,id});continue;}const m=models.find(m=>m.id===id),stats=M.analyzeModel(m),q=C.standby[id];if(stats.max-stats.min<=POSITION)continue;
   const peak=Math.max(Math.abs(stats.max-q),Math.abs(stats.min-q)),candidates=[];for(const s of m.segs)for(const u of [s.a,...M.roots(s.dy,s.a,s.b),s.b])if(Math.abs(Math.abs(M.atU(s,u)[0]-q)-peak)<=POSITION)candidates.push(value(s.t,u));
   const lastPeak=Math.max(...candidates);if(!Number.isFinite(lastPeak)||lastPeak>=T-TIME_TOLERANCE_S){issues.push({kind:'return_not_observable',part,id});continue;}
   const pieces=M.clipModel(m,lastPeak,T).segs.filter(s=>{const z=M.analyzeModel(M.clipModel(m,s.t0,s.t1));return z.max-z.min>POSITION;});if(!pieces.length){issues.push({kind:'return_not_observable',part,id});continue;}
   const start=pieces[0].t0,end=pieces.at(-1).t1,a=M.evaluate(m,start,1),b=M.evaluate(m,end,-1),tail=T-end>1e-8?M.analyzeModel(M.clipModel(m,end,T)):{min:M.evaluate(m,T,-1)[0],max:M.evaluate(m,T,-1)[0]};
   if(Math.abs(a[1])>VELOCITY||Math.abs(a[2])>ACCELERATION||Math.abs(b[0]-q)>POSITION||Math.abs(b[1])>VELOCITY||Math.abs(b[2])>ACCELERATION||Math.abs(tail.min-q)>POSITION||Math.abs(tail.max-q)>POSITION)issues.push({kind:'serialized_return_endpoint',part,id});
   const sign=q>a[0]?1:-1;for(const s of M.clipModel(m,start,end).segs)if([s.a,...M.roots(s.n,s.a,s.b),s.b].some(u=>M.atU(s,u)[1]*sign< -VELOCITY))issues.push({kind:'serialized_return_reversal',part,id});
   channels.push({id,start_s:start,end_s:end,from:a[0],to:b[0],rest_at_both_ends:true});
  }if(!channels.length)issues.push({kind:'missing_return_part',part});else windows.push({part,start_s:Math.min(...channels.map(c=>c.start_s)),end_s:Math.max(...channels.map(c=>c.end_s)),channels});
 }
 if(windows.some(w=>Math.abs(w.start_s-windows[0].start_s)>TIME_TOLERANCE_S||Math.abs(w.end_s-windows[0].end_s)>TIME_TOLERANCE_S))issues.push({kind:'serialized_return_not_synchronized',windows});
 return{pass:issues.length===0,method:'Independent polynomial extrema and last peak-to-rest return; no plan or production semantic checker',tolerance_s:TIME_TOLERANCE_S,windows,issues};
}
// Polynomial proof of the maximal constant interval after an arrival, across
// EVERY channel of the constrained atomic body part. No plan hold fields read.
function rest(motion,ids,arrival){const models=M.prepareMotion(motion,C.config,{mode:'raw'}).models,rows=[],issues=[];
 for(const id of ids){const m=models.find(m=>m.id===id);if(!m){issues.push({kind:'missing_serialized_channel',id});continue;}const q=M.evaluate(m,arrival,1),pieces=M.clipModel(m,arrival,motion.Meta.Duration).segs;let end=arrival;
  if(Math.abs(q[1])>VELOCITY||Math.abs(q[2])>ACCELERATION)issues.push({kind:'arrival_not_at_rest',id,arrival});
  for(const s of pieces){const z=M.analyzeModel(M.clipModel(m,s.t0,s.t1));if(Math.abs(z.min-q[0])>POSITION||Math.abs(z.max-q[0])>POSITION||z.maxSpeed>VELOCITY||z.maxAcceleration>ACCELERATION)break;end=s.t1;}
  rows.push({id,value:q[0],end_s:end});
 }const end=rows.length?Math.min(...rows.map(r=>r.end_s)):arrival;
 return{pass:!issues.length,start_s:arrival,end_s:end,duration_s:end-arrival,channels:rows,issues,method:'Maximal constant scalar polynomial interval, all atomic-part channels',tolerance_s:TIME_TOLERANCE_S};
}
function firstArrival(motion,ids){const models=M.prepareMotion(motion,C.config,{mode:'raw'}).models,ends=[];for(const id of ids){const m=models.find(m=>m.id===id);if(!m)throw Error('Missing serialized channel '+id);let moving=false;for(const s of m.segs){const z=M.analyzeModel(M.clipModel(m,s.t0,s.t1));if(z.max-z.min>POSITION)moving=true;const q=M.evaluate(m,s.t1,-1);if(moving&&Math.abs(q[1])<=VELOCITY&&Math.abs(q[2])<=ACCELERATION){ends.push(s.t1);break;}}}if(!ends.length)throw Error('No serialized first arrival');return Math.max(...ends);}
module.exports={check,rest,firstArrival,TIME_TOLERANCE_S};
