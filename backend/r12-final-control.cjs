'use strict';
// Narrow a final-control source from a broad quote only when its semantics are
// independently established by the raw task goal, graph position and user text.
function finalStandby(text,c,t,index,l){
 if(t.tool!=='move'||t.part!=='arms'||index!==c.tasks.length-1||c.end==='hold'||l.final_state==='hold')return null;
 if(!t.pose||t.pose.upper!==-.5||(t.pose.lower??0)!==0||Object.keys(t.pose).some(k=>!['upper','lower'].includes(k)))return null;
 if(t.duration_s!==undefined||t.hold_s!==undefined||t.cycles!==undefined||t.excursion||t.points||t.region||t.continues)return null;
 const clause=l.clauses.at(-1);if(!clause||!t.quote.includes(clause.quote)||!/(?:回位|回待机|恢复待机|回到待机)/.test(clause.quote)||/不|禁止|别/.test(clause.quote))return null;
 // A timed return is a real requirement, not a freely movable control event.
 if(clause.numbers.length||/(?:立刻|立即|马上)/.test(clause.quote))return null;
 // Do not remove an intermediate transition or break event references.
 if(c.tasks.some(x=>x!==t&&(x.start?.after===t.name||x.continues===t.name))||(c.eyes||[]).some(x=>x.at?.task===t.name))return null;
 return{quote:clause.quote,start:clause.start,end:clause.end};
}
module.exports={finalStandby};
