'use strict';
const C=require('./runtime-v04/compiler.cjs');
function extract(input){
 const out=[];for(const m of input.matchAll(/(?:^|[；;。\n])([^；;。\n]*Param\w+\s*[=＝][^；;。\n]*)/g)){
  const values={};for(const a of m[1].matchAll(/(Param\w+)\s*[=＝]\s*([^，,\s]+)/g)){if(!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(a[2]))throw Object.assign(Error('目标必须为有限的现有输入参数值，不能混入舵机角度或空间坐标'),{code:'TRAJECTORY_TARGET_TEXT'});values[a[1]]=Number(a[2]);}
  if(!Object.keys(values).length)continue;const move=m[1].match(/(?:移动(?:用时)?|到达用时)\s*([一二两三四五六半]|\d+(?:\.\d+)?)\s*秒/)||m[1].match(/([一二两三四五六半]|\d+(?:\.\d+)?)\s*秒(?:到达|到位)/),hold=m[1].match(/(?:至少)?(?:到位后)?(?:保持|停留)(?:至少)?\s*([一二两三四五六半]|\d+(?:\.\d+)?)\s*秒/),number=v=>({一:1,二:2,两:2,三:3,四:4,五:5,六:6,半:.5})[v]??Number(v);out.push({kind:'trajectory_waypoint',ordered_index:out.length,target:values,...(move?{move_s:number(move[1])}:{}),...(hold?{hold_s:number(hold[1]),...(/至少/.test(hold[0])?{hold_mode:'minimum'}:{})}:{}),quote:m[0]});
 }return out;
}
function bindInitial(contract,state){const R=require('./requirement-contract.cjs');R.verify(contract);const {contract_id,...p}=contract;return{...p,initial_state:structuredClone(state),contract_id:R.hash({...p,initial_state:structuredClone(state)})};}
// Parallel tracks may express one shared key pose. Group only genuinely
// simultaneous moves/holds; neither target values nor time locks are relaxed.
function events(schedule){const groups=new Map();for(const [si,s]of schedule.stages.entries())for(const [ti,t]of s.tracks.entries())if(t.generated)for(const [pi,p]of t.generated.points.entries()){const key=[si,p.move_start_s.toFixed(9),p.arrival_s.toFixed(9),p.hold_end_s.toFixed(9)].join('|');let e=groups.get(key);if(!e){e={stage:s.id,stage_index:si,arrival_s:p.arrival_s,move_s:p.move_s,hold_s:p.hold_s,target:{},from:{},members:[]};groups.set(key,e);}Object.assign(e.target,p.target);Object.assign(e.from,p.from);e.members.push({si,ti,pi});}return [...groups.values()].sort((a,b)=>a.stage_index-b.stage_index||a.arrival_s-b.arrival_s);}
function classify(contract,spec,schedule){
 const all=events(schedule),required=contract.constraints.filter(c=>c.kind==='trajectory_waypoint'),tail=all.slice(required.length),last=schedule.stages.at(-1);
 const time=e=>schedule.stages[e.stage_index].start_s+e.arrival_s;
 // A terminal return is execution of the end-pose requirement, not a second user target.
 // Only an at-rest suffix ending exactly at configured standby may be classified this way.
 const returning=required.length>0&&tail.length>0&&spec.end_pose.mode==='configured_standby'&&schedule.final_return.actual_duration_s===0&&
  C.IDS.every(id=>Math.abs(last.outgoing[id][0]-C.standby[id])<1e-8)&&
  tail.every(e=>e.stage_index===schedule.stages.length-1&&e.hold_s===0&&Object.entries(e.target).every(([id,v])=>v===C.standby[id])&&Object.entries(e.target).some(([id,v])=>Math.abs(v-e.from[id][0])>1e-8))&&
  last.tracks.every(t=>!t.source&&t.minimum_hold_s===0)&&Math.abs(Math.max(...tail.map(time))-last.end_s)<1e-8&&
  Math.min(...tail.map(e=>time(e)-e.move_s))>=Math.max(...all.slice(0,required.length).map(e=>time(e)+e.hold_s))-1e-8;
 return{points:returning?all.slice(0,required.length):all,returns:returning?tail:[],all};
}
function audit(contract,spec,schedule,motion){
 const issues=[];if(JSON.stringify(contract.initial_state)!==JSON.stringify(spec.initial_state))issues.push({kind:'initial_state_identity'});
 const classification=classify(contract,spec,schedule),ps=classification.points;
 if(contract.constraints.some(c=>c.kind==='generated_content')&&!schedule.stages.some(s=>s.tracks.some(t=>t.generated&&t.generated.bounds.some(b=>b.max-b.min>1e-8))))issues.push({kind:'missing_generated_movement',message:'新轨迹要求不能用已有素材或完全不动的目标替代'});
 if(classification.returns.length){const rs=classification.returns,global=e=>schedule.stages[e.stage_index].start_s+e.arrival_s,actual=Math.max(...rs.map(global))-Math.min(...rs.map(e=>global(e)-e.move_s)),lock=contract.constraints.find(c=>c.kind==='end_transition');if(lock&&Math.abs(actual-lock.seconds)>1e-9)issues.push({kind:'locked_actual_return_time',expected:lock.seconds,actual});}
 const required=contract.constraints.filter(c=>c.kind==='trajectory_waypoint');if(required.length&&required.length!==ps.length)issues.push({kind:'trajectory_point_count',expected:required.length,actual:ps.length});
 for(const r of required){const p=ps[r.ordered_index];if(!p){issues.push({kind:'missing_trajectory_target',requirement_id:r.id});continue;}for(const [id,value]of Object.entries(p.target))if(!Object.hasOwn(r.target,id)&&Math.abs(value-p.from[id][0])>1e-7)issues.push({kind:'unspecified_target_channel_changed',requirement_id:r.id,channel:id,incoming:p.from[id][0],actual:value,message:'原话该关键姿态未写的输入必须沿用传入值，不能由规划器补零或重置'});for(const [id,value]of Object.entries(r.target))if(p.target[id]!==value)issues.push({kind:'locked_target',requirement_id:r.id,channel:id,expected:value,actual:p.target[id]});for(const field of ['move_s','hold_s'])if(r[field]!==undefined&&(field==='hold_s'&&r.hold_mode==='minimum'?p[field]<r[field]-1e-9:Math.abs(p[field]-r[field])>1e-9))issues.push({kind:'locked_trajectory_time',field,requirement_id:r.id,expected:r[field],actual:p[field]});}
 if(motion){const M=require('./runtime-v03/engine/math'),models=M.prepareMotion(motion,C.config,{mode:'raw'}).models;
  for(const r of required){const p=ps[r.ordered_index];if(!p)continue;const stage=schedule.stages.find(s=>s.id===p.stage),time=stage.start_s+p.arrival_s;for(const [id,value]of Object.entries(r.target)){const model=models.find(m=>m.id===id),actual=M.evaluate(model,time,-1).slice(0,3);if(Math.abs(actual[0]-value)>1e-7||Math.abs(actual[1])>1e-5||Math.abs(actual[2])>1e-3)issues.push({kind:'serialized_locked_target',requirement_id:r.id,id,time,actual});if(r.hold_s>0){const b=M.analyzeModel(M.clipModel(model,time,time+r.hold_s));if(Math.abs(b.min-value)>1e-7||Math.abs(b.max-value)>1e-7)issues.push({kind:'serialized_locked_hold',id,time});}}}
 }return issues;
}
function choices(contract,spec){const out=[],assignment=new Map();const classified=classify(contract,spec,C.check(spec));classified.points.forEach((e,index)=>{const r=contract.constraints.find(c=>c.kind==='trajectory_waypoint'&&c.ordered_index===index);for(const m of e.members)assignment.set([m.si,m.ti,m.pi].join('.'),r);});for(const e of classified.returns){const lock=contract.constraints.find(c=>c.kind==='end_transition'),r=lock?{id:lock.id,target:{},move_s:lock.seconds}:null;for(const m of e.members)assignment.set([m.si,m.ti,m.pi].join('.'),r);}for(const [i,s]of spec.stages.entries())for(const [j,t]of s.tracks.entries())if(['move_to','waypoints'].includes(t.action.kind))for(const [k,p]of C.points(t.action).entries()){const lock=assignment.get([i,j,k].join('.')),prefix=`stages.${i}.tracks.${j}.action`+(t.action.kind==='waypoints'?`.points.${k}`:'');for(const [id,value]of Object.entries(p.target))out.push({path:prefix+'.target.'+id,value,source:{kind:lock&&lock.target[id]===value?'user_explicit':'system_design',contract_id:contract.contract_id,...(lock?{requirement_id:lock.id}: {})}});for(const f of ['move_s','hold_s'])out.push({path:prefix+'.'+f,value:p[f],source:{kind:lock&&lock[f]!==undefined?'user_explicit':'system_design',contract_id:contract.contract_id,...(lock?{requirement_id:lock.id}: {})}});}return out;}
module.exports={extract,bindInitial,audit,choices,classify};
