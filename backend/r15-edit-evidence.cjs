'use strict';
// Version 3 edit predicates: compare actual curves and event bindings, not names
// or designer descriptions. Earlier sealed artifacts retain their old verifier.
const C=require('./runtime-v04/core.cjs'),G=require('./runtime-v04/generated.cjs'),O=require('./r15-observation.cjs'),V=require('./plan-version.cjs'),M=C.M;
const Expression=require('./eye-expression.cjs');
const models=m=>M.prepareMotion(m,C.config,{mode:'raw'}).models,EPS=1e-7,TIME=1e-5;
function scopedBody(parent,result,parts,lo,hi,{allowEquivalentStaticSegments=false}={}){
 if(!parent)return{pass:false,reason:'Missing actual parent'};
 const before=models(parent.motion),after=models(result.body.built.motion),end=parent.motion.Meta.Duration,ids=[...new Set(parts.flatMap(p=>G.parts[p]||[]))];
 const channels=ids.map(id=>{const a=before.find(m=>m.id===id),b=after.find(m=>m.id===id),overlap=Math.min(hi,end);let same=true;
  if(overlap>lo+TIME){
   same=O.shape(a,lo,overlap,b,lo,overlap);
   if(!same&&allowEquivalentStaticSegments){
    const value=M.evaluate(a,lo,-1)[0];
    same=[a,b].every(m=>{
     const range=M.analyzeModel(M.clipModel(m,lo,overlap));
     return Math.abs(range.min-value)<=EPS&&Math.abs(range.max-value)<=EPS;
    });
   }
  }
  if(hi>end+TIME){const r=M.analyzeModel(M.clipModel(b,Math.max(lo,end),hi)),q=M.evaluate(a,end,-1)[0];same=same&&Math.abs(r.min-q)<=EPS&&Math.abs(r.max-q)<=EPS;}
  if(hi-lo<=TIME)same=Math.abs(M.evaluate(a,Math.min(lo,end),-1)[0]-M.evaluate(b,lo,-1)[0])<=EPS;
  return{id,actual_timed_curve_preserved:same};});
 return{pass:channels.length>0&&channels.every(c=>c.actual_timed_curve_preserved),interval_s:[lo,hi],parent_end_s:end,extended_tail_policy:'Only the same static terminal value is permitted beyond parent duration',channels};
}
function eyes(parent,p,result,refs=[]){
 if(!parent)return{pass:false,reason:'Missing actual parent'};
 if(!parent.r12Plan.eyes.length&&!p.eyes.length&&!refs.length){const before=models(parent.eyeMotion),after=models(result.eye.built.motion),neutral=ms=>ms.every(m=>{const r=M.analyzeModel(m),value=m.id.endsWith('.open')?1:0;return Math.abs(r.min-value)<=EPS&&Math.abs(r.max-value)<=EPS;});return{pass:neutral(before)&&neutral(after),policy:'No authored eye tasks in either version; independently observed neutral eyes throughout both timelines',actions:[]};}
 const {isGazeReturn}=require('./r15-default-ending.cjs');
 const old=parent.eyePlan.actions.filter(a=>!isGazeReturn(a)&&(!refs.length||refs.some(ref=>[a.id,parent.r12Plan.eyes.find(e=>e.id===a.id)?.name].includes(ref)))),now=result.eye.plan.actions.filter(a=>!isGazeReturn(a)),before=models(parent.eyeMotion),after=models(result.eye.built.motion);
 const duration=a=>a.kind==='blink'?a.cycles*(a.close_s+a.closed_s+a.open_s)+(a.cycles-1)*a.gap_s:a.move_s+a.hold_s+(a.end.mode==='return_default'?a.end.transition_s:0);
 const content=a=>({kind:a.kind,eyes:a.eyes,cycles:a.cycles,target:a.target,...(Expression.isExpression(a.kind)?{level:a.level}:{})});
 const relation=a=>({...content(a),event:a.binding.event,tasks:a.binding.task_ids,offset_s:a.offset_s});
 const rows=old.map(a=>{const z=now.find(b=>b.id===a.id),s=a.binding.time_s+a.offset_s,d=duration(a),t=z&&z.binding.time_s+z.offset_s,channels=(a.eyes==='both'?['left','right']:[a.eyes]).flatMap(side=>(a.kind==='blink'||Expression.isExpression(a.kind)?[Expression.axis(a.kind==='blink'?'eyelid':a.kind)]:['x','y']).map(axis=>'logic.'+side+'.'+axis));
  const raw=parent.r12Plan.eyes.find(e=>e.id===a.id),newRaw=p.eyes.find(e=>e.id===a.id);
  const followed=z&&V.hash(content(a))===V.hash(content(z))&&require('./r15-eye-follow.cjs').bindingPreserved(p,parent,result,a,z,raw,newRaw);
  const binding_preserved=!!z&&(followed||V.hash(relation(a))===V.hash(relation(z))&&V.hash(raw?.at??null)===V.hash(newRaw?.at??null));
  const curve_preserved=!!z&&Math.abs(duration(z)-d)<=TIME&&channels.every(id=>d>TIME?O.shape(before.find(m=>m.id===id),s,s+d,after.find(m=>m.id===id),t,t+d):Math.abs(M.evaluate(before.find(m=>m.id===id),s,-1)[0]-M.evaluate(after.find(m=>m.id===id),t,-1)[0])<=EPS);
  return{id:a.id,before_interval_s:[s,s+d],after_interval_s:z?[t,t+duration(z)]:null,binding_preserved,curve_preserved};});
 return{pass:rows.length>0&&rows.every(r=>r.binding_preserved&&r.curve_preserved)&& (refs.length>0||now.length===old.length),policy:'Same logical content, timing durations and event relation; actual start follows its unchanged body event anchor',actions:rows};
}
function eyeChannels(parent,result,edited,{allowStaticTail=false}={}){
 const before=models(parent.eyeMotion),after=models(result.eye.built.motion);
 const end=parent.eyeMotion.Meta.Duration,childEnd=result.eye.built.motion.Meta.Duration;
 const expressive=[...before,...after].some(m=>m.id.endsWith('.smile'));
 const rows=['left','right'].flatMap(side=>['open','x','y',...(expressive?['smile']:[])].map(axis=>({side,axis})))
  .filter(({side,axis})=>!edited.includes(side+':'+(axis==='open'?'lid':axis==='smile'?'smile':'gaze')))
  .map(({side,axis})=>{
   const id='logic.'+side+'.'+axis,a=before.find(m=>m.id===id),b=after.find(m=>m.id===id);
   let same=!!a&&!!b&&O.shape(a,0,end,b,0,allowStaticTail?end:childEnd);
   if(same&&allowStaticTail&&childEnd>end+TIME){
    const q=M.evaluate(a,end,-1)[0],range=M.analyzeModel(M.clipModel(b,end,childEnd));
    same=Math.abs(range.min-q)<=EPS&&Math.abs(range.max-q)<=EPS;
   }
   if(axis==='smile'&&(!a||!b)){
    const existing=a||b;
    const range=existing?M.analyzeModel(existing):{min:0,max:0};
    same=Math.abs(range.min)<=EPS&&Math.abs(range.max)<=EPS;
   }
   return {id,preserved:(Math.abs(end-childEnd)<=TIME||allowStaticTail&&childEnd>end)&&same};
  });
 return {pass:rows.every(r=>r.preserved),interval_s:[0,end],edited,channels:rows};
}
module.exports={scopedBody,eyes,eyeChannels};
