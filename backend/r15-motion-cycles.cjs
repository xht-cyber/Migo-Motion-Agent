'use strict';

const {M}=require('./runtime-v04/core.cjs');
const O=require('./r15-observation.cjs');
const TOL=1e-6;

const value=(curve,t)=>M.evaluate(curve,t,-1)[0];
function neutralReturn(curve,window,all,runs,channels){
 const following=all.filter(row=>row.part===window.part&&row.id!==window.id&&
  Math.abs(row.start-window.hold_end)<=TOL&&row.end>row.start+TOL&&Math.abs(row.arrival-row.end)<=TOL);
 if(following.length!==1)return null;
 const [next]=following;
 if(Math.abs(value(curve,next.end)-value(curve,window.start))>TOL||
    runs(curve,next.start,next.end).filter(leg=>leg.sign).length!==1||
    channels.some(other=>Math.abs(value(other,next.end)-value(other,window.start))>TOL))return null;
 return next;
}

function visible(curve,start,end,runs){
 const moving=runs(curve,start,end).filter(leg=>leg.sign);
 const turns=moving.flatMap((leg,i)=>{
  if(i+1<moving.length&&moving[i+1].sign!==-leg.sign)return [];
  return [{time_s:leg.end,value:leg.to,sign:leg.sign}];
 });
 const neutral=value(curve,start);
 const {min,max}=M.analyzeModel(M.clipModel(curve,start,end));
 const tolerance=Math.max(TOL,(max-min)*.02);
 const peaks=turns.filter(turn=>(turn.value-neutral)*turn.sign>tolerance);
 return {interval_s:[start,end],neutral,threshold:tolerance,
  positive:peaks.filter(turn=>turn.sign===1),negative:peaks.filter(turn=>turn.sign===-1)};
}

function analyze(curve,window,a,b,all,runs,{allowClosingMove=true,channels=[]}={}){
 if(!curve)return O.roundTrips(curve,a,b);
 const whole=a<=(window.cycle_start??window.arrival)+TOL&&b>=window.end-TOL;
 const calculatedStart=whole&&allowClosingMove?window.start:a;
 const closing=whole&&allowClosingMove?neutralReturn(curve,window,all,runs,channels):null;
 const fullEnd=closing?.end??b;
 const alternative=window.cycle_pattern==='centered_alternating'?
  O.alternatingTrips(curve,a,b,runs):whole?O.alternatingTrips(curve,calculatedStart,fullEnd,runs):null;
 const balanced=alternative?.status==='measured'&&alternative.count>0&&!alternative.partial_return;
 const measured=balanced?alternative:window.cycle_pattern==='centered_alternating'?
  alternative:O.roundTrips(curve,a,b);
 if(measured.status!=='measured'||!measured.count)return measured;
 const display=visible(curve,calculatedStart,fullEnd,runs);
 const sides=balanced||display.positive.length&&display.negative.length?['positive','negative']:
  [display.positive.length?'positive':'negative'];
 const matches=sides.every(side=>display[side].length===measured.count);
 return {...measured,visible:{...display,sides,counts_match_cycles:matches},
  ...(balanced?{phase_start_s:calculatedStart,phase_end_s:fullEnd,...(closing?{closing_task_id:closing.id}:{})}:{})};
}

function outbound(channel){
 if(!channel)return [];
 if(channel.complete_roundtrips)return channel.complete_roundtrips.map(c=>({
  start_s:c.start_s,end_s:c.turn_s
 }));
 if(!channel.turns||!Number.isFinite(channel.phase_start_s))return [];
 return channel.turns.flatMap((turn,i)=>i%2===0?[{
  start_s:i?channel.turns[i-1].time_s:channel.phase_start_s,end_s:turn.time_s
 }]:[]);
}

function calibratedNod(curve,window,start,end,runs){
 if(curve?.id!=='ParamAngleY'||start>(window.cycle_start??window.start)+TOL||end<(window.cycle_end??window.end)-TOL)
  return {status:'insufficient',count:null};
 const turns=visible(curve,start,end,runs);
 // The kinematic representation has positive input down. Use the actual
 // alternating reversals and a completed return, never the requested count.
 const ordered=turns.negative.concat(turns.positive).sort((a,b)=>a.time_s-b.time_s);
 const complete=ordered.length>0&&ordered.length%2===0&&
  ordered.every((turn,index)=>turn.sign===(index%2===0?-1:1))&&
  Math.abs(value(curve,end)-value(curve,start))<=TOL;
 return {status:complete?'measured':'insufficient',count:complete?ordered.length/2:null,
  excursion:Math.max(0,...ordered.map(turn=>Math.abs(turn.value-turns.neutral))),
  phase_start_s:start,phase_end_s:end,turns:ordered,partial_return:!complete,
  complete_roundtrips:complete?turns.positive.map((turn,index)=>({
   start_s:turns.negative[index].time_s,turn_s:turn.time_s
  })):[],
  visible:{...turns,sides:['positive','negative'],counts_match_cycles:complete}};
}

module.exports={analyze,outbound,calibratedNod};
