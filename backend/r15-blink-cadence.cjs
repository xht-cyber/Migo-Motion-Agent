'use strict';
const TIME=1e-5;
const close=(a,b)=>Math.abs(a-b)<=TIME;
const sides=value=>value==='both'?['left','right']:[value];
const start=a=>a.binding.time_s+a.offset_s;
const length=a=>a.cycles*(a.close_s+a.closed_s+a.open_s)+(a.cycles-1)*a.gap_s;

function measure(curves,a){
 const F=require('./r15-facts.cjs');
 const first=start(a),last=first+length(a);
 return sides(a.eyes).map(side=>{
  const model=curves.find(m=>m.id==='logic.'+side+'.open');
  const legs=model?F.runs(model,first,last).filter(leg=>leg.sign):[];
  const cycles=[];
  for(let i=0;i<legs.length;i+=2){
   const down=legs[i],up=legs[i+1],next=legs[i+2];
   if(!up||down.sign!==-1||up.sign!==1||!close(down.from,1)||!close(down.to,0)||
      !close(up.from,0)||!close(up.to,1))return {side,cycles:[],complete:false};
   cycles.push({interval_s:[down.start,up.end],close_s:down.end-down.start,
    closed_s:up.start-down.end,open_s:up.end-up.start,gap_s:next?next.start-up.end:null});
  }
  return {side,cycles,complete:cycles.length>0&&close(first,cycles[0].interval_s[0])&&
   close(last,cycles.at(-1).interval_s[1])};
 });
}

function observed(curves,action){
 const rows=measure(curves,action),[first]=rows[0].cycles;
 if(!first||!rows.every(row=>row.complete&&row.cycles.length===action.cycles&&row.cycles.every(c=>
  ['close_s','closed_s','open_s'].every(key=>close(c[key],first[key]))&&
  (c.gap_s===null||close(c.gap_s,first.gap_s)))))return null;
 const {close_s,closed_s,open_s,gap_s}=first;
 return {id:action.id,eyes:action.eyes,cycles:action.cycles,close_s,closed_s,open_s,
  gap_s:gap_s??action.gap_s,gap_source:gap_s===null?'parent_configured_gap':'parent_curve'};
}

function view(parent){
 const actions=parent.eyePlan.actions.filter(a=>a.kind==='blink');
 if(!actions.length)return [];
 const curves=require('./r15-facts.cjs').models(parent.eyeMotion);
 return actions.map(a=>observed(curves,a)).filter(Boolean);
}

function bind(plan,parent,selected,fresh,{transfer=false}={}){
 if(fresh.kind!=='blink'||!selected||selected.kind!=='blink'||
    !transfer&&(!sides(fresh.side).every(side=>sides(selected.side).includes(side))||
     (fresh.cycles??1)===(selected.cycles??1)))return;
 const timingChange=plan.semantic_contract.requirements.some(r=>r.origin==='user_explicit'&&
  ['tempo_slower','tempo_faster','moving_duration','ends_at'].includes(r.predicate)&&
  r.parts.some(part=>part==='eyes'||sides(fresh.side).some(side=>part===side+'_eye'))&&
  (!r.tasks?.length||r.tasks.some(ref=>[selected.id,selected.name,fresh.name].includes(ref))));
 if(timingChange)return;
 const inherited=view(parent).find(a=>a.id===selected.id);
 if(transfer&&!inherited)require('./r15-contract.cjs').fail('PROTECTION','父版没有可沿用的完整眨眼节奏',{
  target:selected.id,allowed_fix:'Keep the current user request. Check whether a complete measured blink exists in the selected parent before applying a transfer.'});
 if(!inherited)return;
 const {close_s,closed_s,open_s,gap_s,gap_source}=inherited;
 const round=value=>Number(value.toFixed(10));
 const actual=transfer?parent.eyePlan.actions.find(a=>a.id===selected.id):null;
 const timing=Object.fromEntries(Object.entries({close_s,closed_s,open_s,gap_s})
  .map(([key,value])=>[key,actual?actual[key]:round(value)]));
 fresh.at??=structuredClone(selected.at);
 const before=fresh.timing??null;
 fresh.timing=timing;
 fresh.blink_cadence={parent_eye_id:selected.id,parent_version_id:parent.record.plan_version.version_id,gap_source};
 plan.normalization.push({rule:'r15-parent-blink-cadence-1',eye:fresh.name||selected.id,
  ...fresh.blink_cadence,before,after:timing,parent_cycles:inherited.cycles,new_cycles:fresh.cycles??1});
}

function check(plan,curves,actions){
 return plan.eyes.filter(e=>e.blink_cadence&&e.blink_cadence.parent_version_id===plan.parent?.version_id).map(e=>{
  const action=actions.find(a=>a.id===e.id);
  const rows=action?measure(curves,action):[];
  const expected=e.cycles??1;
  const status=!rows.length||rows.some(row=>!row.complete)?'insufficient':
   rows.every(row=>row.cycles.length===expected&&row.cycles.every(c=>
    ['close_s','closed_s','open_s'].every(key=>close(c[key],e.timing[key]))&&
    (c.gap_s===null||close(c.gap_s,e.timing.gap_s))))?'satisfied':'violated';
  return {requirement_id:'blink_cadence.'+e.id,predicate:'preserve_blink_cadence',status,
   actual:{...e.blink_cadence,expected_cycles:expected,expected_timing_s:e.timing,sides:rows,tolerance_s:TIME}};
 });
}

function checkTerminalDwell(dwell,curves,actions,duration){
 const eyes=actions.filter(a=>a.kind==='blink'),finish=eyes.length?Math.max(...eyes.map(a=>start(a)+length(a))):null;
 const elapsed=finish===null?null:duration-finish;
 const complete=eyes.length&&eyes.every(a=>measure(curves,a).every(s=>s.complete));
 return {requirement_id:'execution.terminal_blink_dwell',predicate:'neutral_time_after_blink',
  status:complete&&elapsed>=dwell.seconds-TIME?'satisfied':'violated',
  actual:{finish_s:finish,elapsed_s:elapsed,minimum_s:dwell.seconds}};
}

module.exports={view,bind,check,length,checkTerminalDwell};
