'use strict';
// Planner-only adapter. The executable v0.4 protocol and numerical runtime stay unchanged.
const VERSION='trajectory-draft-canonicalization-4';
function selection(contract){const catalog=require('./parts-catalog.cjs').catalog,exact=contract.constraints.some(c=>c.kind==='trajectory_waypoint'),motions=contract.constraints.filter(c=>c.kind==='required_motion'),ids=motions.map(c=>c.source_id).filter(Boolean),sources=!exact?catalog:!motions.length?[]:ids.length===motions.length?catalog.filter(c=>ids.includes(c.id)):catalog;return{version:'trajectory-action-selection-1',sources,reason:exact&&!motions.length?'Exact target-and-return task has no registered-motion goal. Use target primitives, registered poses/holds and the declared final return; do not add a wave clip as a return.':exact?'Retain the explicitly requested registered motions for hybrid planning.':'Ordinary controlled requests retain catalog, generated and hybrid planning choices.',source:'system_planner_admissibility_not_user_lock'};}
function schema(choice=null){const s=structuredClone(require('./runtime-v04/MotionSpec.schema.json'));delete s.properties.initial_state;delete s.definitions.stage.properties.tail_hold_s;s.definitions.track.properties.hold.oneOf=s.definitions.track.properties.hold.oneOf.filter(x=>x.properties.mode.const==='stage_end');if(choice){const actions=s.definitions.track.properties.action.oneOf;for(let i=actions.length-1;i>=0;i--)if(actions[i].properties?.kind?.const==='source'){if(!choice.sources.length)actions.splice(i,1);else{actions[i].properties.source_id={enum:choice.sources.map(c=>c.id)};actions[i].properties.locks.description='Executor preservation switches, NOT user parameter locks. amplitude=true requires unchanged source amplitude=1. User-requested amplitude=0.3 stays in the requirement contract, with this executor switch false. Normally omit locks.';}}}s.properties.duration.description='Omit unless required. Derived means target_s=null; never fill an estimated duration into derived target_s. User complete duration uses strict.';return s;}
function normalize(input,request,{contract=null,initial_state=null}={}){const spec=structuredClone(input),changes=[];
 // Explicit protocol-field requests must not be reinterpreted as model defaults.
 if(/tail_hold_s|hold\.minimum_s|hold\.mode|locks|repeat_section|repeat_mode|原始幅度|原素材幅度|不调幅|保留原时序|source_timing|(?:额外|另外|再)(?:保持|停留|停顿)/.test(request))return{spec,changes,version:VERSION};
 const change=(object,key,value,path,reason)=>{changes.push({path,before:object[key],...(value!==undefined?{after:value}:{removed:true}),reason,source:'system_design_protocol_default'});if(value===undefined)delete object[key];else object[key]=value;};
 // A derived total has no target by protocol. This is invalid planner metadata,
 // not a user duration: never erase an explicit complete-duration requirement.
 if(contract&&spec.duration?.mode==='derived'&&spec.duration.target_s!==null&&!contract.constraints.some(c=>c.kind==='total_duration')&&!/duration\.|target_s|整个动作|总时长|全程.{0,4}秒/.test(request))change(spec.duration,'target_s',null,'duration.target_s','Derived total is calculated from executable intervals; remove only an unrequested planner estimate, not a user time constraint.');
 for(const [i,s]of spec.stages.entries()){
  const prefix='stages.'+i;
  if(Number.isFinite(s.duration_s)&&s.tail_hold_s===0)change(s,'tail_hold_s',undefined,prefix+'.tail_hold_s','Zero additional tail is redundant with explicit stage duration; no time is removed.');
  const ends=s.tracks.map(t=>{const a=t.action;if((t.entry?.duration_s||0)!==0||(t.hold?.settle_s||0)!==0)return null;const ps=a.kind==='move_to'?[a]:a.kind==='waypoints'?a.points:a.kind==='hold_current'?[]:null;return ps?(t.start_s||0)+ps.reduce((n,p)=>n+p.move_s+(p.hold_s||0),0):null;});
  const exactEnvelope=Number.isFinite(s.duration_s)&&ends.every(Number.isFinite)&&Math.abs(s.duration_s-Math.max(...ends))<1e-9;
  for(const [j,t]of s.tracks.entries()){
   const p=prefix+'.tracks.'+j,a=t.action,last=a.kind==='move_to'?a:a.kind==='waypoints'?a.points.at(-1):null;
   if(contract&&a.kind==='source'&&!/连续|主体循环|循环主体/.test(request)){
    if(a.repeat_mode==='continuous'&&(a.repeat??1)===1)change(a,'repeat_mode','full_motion',p+'.action.repeat_mode','A single unrequested-continuous group uses complete source playback; preserve group count, source and numeric requirements.');
    if((a.repeat_mode||'full_motion')==='full_motion'&&a.repeat_section!==undefined)change(a,'repeat_section',undefined,p+'.action.repeat_section','A catalog continuous profile is not a crop request and is invalid on full-motion playback; original source range and complete group are retained.');
   }
   if(contract&&a.kind==='source'&&a.locks?.amplitude===true&&a.amplitude!==1&&contract.constraints.some(c=>c.kind==='numeric'&&c.field==='amplitude'&&c.value===a.amplitude&&(!c.parts?.length||c.parts.some(part=>require('./runtime-v04/compiler.cjs').parts[part]?.some(id=>require('./runtime-v04/compiler.cjs').parts[t.part]?.includes(id))))))change(a.locks,'amplitude',false,p+'.action.locks.amplitude','Planner confused executor original-amplitude preservation with the user amplitude lock. Keep the exact user amplitude in the requirement contract; do not change any motion parameter or executor rule.');
   // A fixed stage already ends at the arrival+dwell envelope. Counting the identical
   // dwell again as an *additional* minimum would contradict that explicit envelope.
   if(exactEnvelope&&last?.hold_s>0&&t.hold?.minimum_s===last.hold_s)change(t.hold,'minimum_s',0,p+'.hold.minimum_s','Duplicate final-point dwell in a stage whose declared duration already includes it; point hold_s and stage duration are retained.');
   if(t.hold?.mode==='none'&&(a.kind==='hold_current'||exactEnvelope&&Math.abs(ends[j]-s.duration_s)<1e-9))change(t.hold,'mode','stage_end',p+'.hold.mode','Required v0.4 rest-at-stage-end default; constant channel or zero-length extra hold, no trajectory time is added.');
  }
 }
 // A planner source entry is a system design value. Repair only when the unchanged
 // compiler proves a mismatch; an entry explicitly requested by the user stays locked.
 if(contract&&!/entry|入口|零秒|瞬间|(?:不要|删除|删掉|去掉|取消|无)(?:.{0,4})?(?:连接|衔接|过渡)/i.test(request)){
  const C=require('./runtime-v04/compiler.cjs');for(let n=0;n<spec.stages.reduce((a,s)=>a+s.tracks.length,0);n++){let failure;try{C.check({...spec,...(initial_state?{initial_state}:{})});break;}catch(e){failure=e;}if(failure?.code!=='ENTRY_STATE_MISMATCH')break;const si=spec.stages.findIndex(s=>s.id===failure.details?.stage),ti=spec.stages[si]?.tracks.findIndex(t=>t.id===failure.details?.track),t=spec.stages[si]?.tracks[ti];if(!t||t.action.kind!=='source'||t.entry&&t.entry.duration_s!==0)break;const before=t.entry?structuredClone(t.entry):null;t.entry={duration_s:.6};changes.push({path:'stages.'+si+'.tracks.'+ti+'.entry',before,after:{duration_s:.6},source:'system_design_tool_repair',actual_failure:{code:failure.code,details:failure.details},reason:'System source entry failed the unchanged q/v/a check; apply the existing 0.6-second design default only when the user did not lock entry. User timings remain subject to complete recheck.'});}
 }
 // A final pose-only stage with no transition cannot jump from a different pose.
 // Resolve this specific invalid system draft through the already declared end-pose
 // transition, rather than inventing a time or changing the numerical executor.
 if(contract&&!contract.constraints.some(c=>c.kind==='timing')&&!/阶段|entry|end_pose|start_s|duration_s|入口|零秒|瞬间|(?:不要|删除|删掉|去掉|取消|无)(?:.{0,4})?(?:连接|衔接|过渡)/i.test(request)&&spec.stages.length>1){
  const C=require('./runtime-v04/compiler.cjs'),last=spec.stages.at(-1),eligible=spec.end_pose?.mode==='configured_standby'&&Number.isFinite(spec.end_pose.transition_s)&&spec.end_pose.transition_s>0&&last.duration_s===undefined&&!(last.tail_hold_s>0)&&last.tracks.some(t=>t.action.kind==='pose')&&last.tracks.every(t=>(t.start_s||0)===0&&(t.entry?.duration_s||0)===0&&(!t.hold||t.hold.mode==='stage_end')&&!(t.hold?.minimum_s>0)&&!(t.hold?.settle_s>0)&&['pose','hold_current'].includes(t.action.kind)&&(t.action.kind!=='pose'||t.action.pose_id==='P_STANDBY'));
  if(eligible){let failure;try{C.check({...spec,...(initial_state?{initial_state}:{})});}catch(e){failure=e;}
   if(failure?.code==='ENTRY_STATE_MISMATCH'&&failure.details?.stage===last.id){
    try{const prefix=C.check({...spec,stages:spec.stages.slice(0,-1),duration:{mode:'derived',target_s:null,tolerance_s:.001},...(initial_state?{initial_state}:{})}),incoming=prefix.stages.at(-1).outgoing,covered=new Set(last.tracks.filter(t=>t.action.kind==='pose').flatMap(t=>C.parts[t.part]));
     // No moving channel may have been intentionally held for a later return.
     if(C.IDS.every(id=>Math.abs(incoming[id][0]-C.standby[id])<1e-8||covered.has(id))){const before=structuredClone(last);spec.stages.pop();changes.push({path:'stages.'+spec.stages.length,before,removed:true,source:'system_design_tool_repair',repair_kind:'terminal_standby_entry',actual_failure:{code:failure.code,details:failure.details},reason:'Zero-entry final standby-only stage is not executable. Its entire moving-channel return is resolved by the existing configured_standby transition; declared return duration and every user requirement remain unchanged.',retained_end_pose:structuredClone(spec.end_pose)});}
    }catch{} // Unproven drafts go to the existing bounded model repair, not a bypass.
   }
  }
 }
 if(contract&&spec.duration?.mode!=='derived'&&!contract.constraints.some(c=>c.kind==='total_duration')&&!/duration\.|target_s|整个动作|总时长|全程.{0,4}秒/.test(request)){
  let failure;try{require('./runtime-v04/compiler.cjs').check({...spec,...(initial_state?{initial_state}:{})});}catch(e){failure=e;}
  if(['DURATION_CONFLICT','DURATION_MISMATCH'].includes(failure?.code)){const before=structuredClone(spec.duration);spec.duration={mode:'derived',target_s:null,tolerance_s:.001};changes.push({path:'duration',before,after:structuredClone(spec.duration),source:'system_design_tool_repair',actual_failure:{code:failure.code,details:failure.details},reason:'An unrequested model total conflicts with actual source/target intervals; derive the complete total without changing any user time or target.'});}
 }
 return{spec,changes,version:VERSION};
}
module.exports={VERSION,selection,schema,normalize};
