'use strict';

const {PHYSICAL}=require('./r15-measurement.cjs');
const {axes}=require('./r12-compile.cjs');
const {adjustable}=require('./r15-feasibility.cjs');
const X=require('./execution-context.cjs'),V=require('./plan-version.cjs');
const K=require('../public/preview-assets/body-kinematics.js'),Solver=require('./body-solver.cjs');
const VERSION='r15-linked-motion-search-1';
const minimum=.01;
const directionSign=(direction,part)=>PHYSICAL[direction].sign??((part==='left_arm'?1:-1)*(direction==='inward'?-1:1));
const axisOf=direction=>['x','y','z'].indexOf(PHYSICAL[direction].axis);
const pointDelta=(start,end,direction,part)=>(end[axisOf(direction)]-start[axisOf(direction)])*directionSign(direction,part);
const lateralTo=(start,end,axis)=>Math.hypot(...start.map((value,i)=>i===axis?0:end[i]-value));

function findPairs(plan,compiled,taskIds,widerReach){
 const pairs=[];
 for(const part of ['left_arm','right_arm']){
  const requirements=plan.semantic_contract.requirements.filter(r=>r.parts.includes(part)&&
   ['direction','moves'].includes(r.predicate)&&PHYSICAL[r.direction]&&r.tasks?.length);
  const directions=task=>[...new Set(requirements.filter(r=>r.tasks.some(id=>
   [task.id,task.name,task.group_name].includes(id))).map(r=>r.direction))];
  const rows=compiled.body.tasks.filter(r=>r.part===part).sort((a,b)=>a.start_s-b.start_s);
  for(let i=1;i<rows.length;i++){
   const first=plan.tasks.find(t=>t.id===rows[i-1].id),second=plan.tasks.find(t=>t.id===rows[i].id);
   if(taskIds&&!taskIds.has(second?.id)||first?.tool!=='move'||second?.tool!=='move'||
      !adjustable(plan,first,'pose')||!adjustable(plan,second,'pose'))continue;
   const a=directions(first),b=directions(second);
   if(a.length!==1||b.length!==1)continue;
   if(widerReach?a[0]!==b[0]||!['up','outward'].includes(a[0]):axisOf(a[0])===axisOf(b[0]))continue;
   pairs.push({part,first,second,firstDirection:a[0],secondDirection:b[0]});
   break;
  }
 }
 return pairs;
}

function rankPair(pair,plan,parent,compiled,startAt,prior){
 const {part,first,second,firstDirection,secondDirection}=pair,definition=Solver.definition();
 const from=startAt({part,task:first.id},{prepared:plan,parent,compiled});
 const hand=part.replace('_arm','_hand'),{upper,lower}=axes[part],point=q=>K.state(definition,q).tasks[hand];
 const initial=point(from.q),points=[];
 for(let u=-10;u<=10;u++)for(let l=-10;l<=10;l++){
  X.check();
  points.push({pose:{upper:u/10,lower:l/10},hand:point({...from.q,[upper]:u/5,[lower]:l/5})});
 }
 const rank=[null,null,null];
 const axis=axisOf(secondDirection);
 for(const entering of points){
  X.check();
  const lead=pointDelta(initial,entering.hand,firstDirection,part);
  if(lead<minimum||lead<=lateralTo(initial,entering.hand,axisOf(firstDirection)))continue;
  for(const target of points){
   const main=pointDelta(entering.hand,target.hand,secondDirection,part);
   const offAxis=lateralTo(entering.hand,target.hand,axis);
   if(main<minimum||main<=offAxis)continue;
   const share=lead/(lead+main);
   if(prior&&Math.abs(share-prior.share)>.09)continue;
   const fit=lead+main-.15*lateralTo(initial,target.hand,axis);
   const score=prior?[fit,fit-.3*offAxis,fit-.12*Math.abs(share-prior.share)]:
    [main-.35*offAxis,main-1.1*offAxis,main+.4*lead-.6*offAxis];
   score.forEach((value,i)=>{
    if(!rank[i]||value>rank[i].score)rank[i]={score:value,entering,target};
   });
  }
 }
 return rank;
}

function observe(pairs,result){
 const {M,config}=require('./runtime-v04/core.cjs');
 const models=M.prepareMotion(result.body.built.motion,config,{mode:'raw'}).models,definition=Solver.definition();
 function handAt(part,time){
  return K.state(definition,Object.fromEntries(models.map(m=>[m.id,M.evaluate(m,time,-1)[0]]))).tasks[part.replace('_arm','_hand')];
 }
 return pairs.map(({part,first,second,firstDirection,secondDirection})=>{
  const stages=[[first,firstDirection],[second,secondDirection]].map(([task,direction])=>{
   const row=result.body.tasks.find(x=>x.id===task.id),index=axisOf(direction);
   const start=handAt(part,row.start_s),end=handAt(part,row.arrival_s);
   return {task_id:task.id,direction,window_s:[row.start_s,row.arrival_s],directed_m:pointDelta(start,end,direction,part),
    orthogonal_m:lateralTo(start,end,index)};
  });
  return {part,stages};
 });
}
const directedTotal=observation=>observation.stages.reduce((n,s)=>n+s.directed_m,0);

function search(plan,parent,{compiled,taskIds,compile,startAt,widerReach=false}){
 if(plan.operation!=='create'||!compiled||!require('./r15-draft-interface.cjs').usesSharedTimeline(plan.draft_interface_policy))return null;
 const pairs=findPairs(plan,compiled,taskIds,widerReach);
 if(!pairs.length)return null;
 const original=widerReach?observe(pairs,compiled):null;
 // Advisory only. Avoid another model round for ordinary strong movements.
 if(original?.some(row=>directedTotal(row)>.065||row.stages.some(s=>s.directed_m<=1e-7)))return null;
 const ranked=pairs.map((pair,i)=>rankPair(pair,plan,parent,compiled,startAt,original&&{
  share:original[i].stages[0].directed_m/directedTotal(original[i])
 }));
 const seen=new Set(),trials=[];
 for(let slot=0;slot<3;slot++){
  const picked=ranked.map(r=>r[slot]);
  if(picked.some(v=>!v))continue;
  const draft=structuredClone(plan),changes=pairs.flatMap((pair,i)=>[
   [pair.first,picked[i].entering.pose],[pair.second,picked[i].target.pose]
  ]).map(([task,pose])=>{
   const replacement=draft.tasks.find(t=>t.id===task.id);
   replacement.pose=pose;
   return {task_id:task.id,task_name:task.name,group_name:task.group_name,part:task.part,field:'pose',before:task.pose,after:pose};
  });
  const identity=V.hash(changes);
  if(seen.has(identity))continue;
  seen.add(identity);
  draft.sha256=V.hash(V.content(draft));
  try{
   const result=compile(draft,parent),observations=observe(pairs,result);
   if(observations.some(({stages})=>stages.some(s=>s.directed_m<minimum||s.directed_m<=s.orthogonal_m))){
    trials.push({status:'REJECTED',code:'DIRECTIONAL_RESULT',observations});
    continue;
   }
   if(original&&observations.some((row,i)=>directedTotal(row)<Math.max(directedTotal(original[i])+.03,directedTotal(original[i])*1.5)))continue;
   return {policy:VERSION,status:widerReach?'CHECKED_WIDER_REACH':'CHECKED_LINKED_MOTION',published:false,model_adoption_required:true,changes,
    actual_evidence:{body_sha256:result.facts.body_sha256,eye_sha256:result.facts.eye_sha256},
    observations,...(original?{original_observations:original}:{}),trials,source_plan_sha256:plan.sha256};
  }catch(e){
   if(['CANCELLED','JOB_TIMEOUT'].includes(e.code))throw e;
   trials.push({status:'REJECTED',code:e.code,message:e.message});
  }
 }
 return {policy:VERSION,status:'NO_CHECKED_LINKED_MOTION_IN_BOUNDED_SEARCH',published:false,model_adoption_required:true,trials};
}

module.exports={search};
