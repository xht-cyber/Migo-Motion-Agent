'use strict';
const fs=require('fs'),path=require('path'),R=require('./revision.cjs'),E=require('./runtime-v03/motionspec.cjs');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8')),clone=x=>structuredClone(x),ALL=Object.values(R.parts).flat().filter((v,i,a)=>a.indexOf(v)===i);
function compare(a,b,intervalA,intervalB,ids){
 const rows=[];for(const id of ids){const x=a.Curves.find(c=>c.Id===id),y=b.Curves.find(c=>c.Id===id);if(!x||!y){rows.push({id,pass:false,reason:'缺少通道'});continue;}
  const p=E.slice(x,a.Meta.Duration,...intervalA).Segments,q=E.slice(y,b.Meta.Duration,...intervalB).Segments;let max=0;
  if(p.length===q.length)for(let i=0;i<p.length;i++)max=Math.max(max,Math.abs(p[i]-q[i]));
  rows.push({id,pass:p.length===q.length&&max<=1e-7,control_value_count_before:p.length,control_value_count_after:q.length,max_coefficient_difference:p.length===q.length?max:null});
 }return{pass:rows.every(r=>r.pass),rows};
}
function stageTimes(plan){return plan.schema_version==='motion-plan-0.3.0'?plan.stages:plan.timeline.filter(x=>x.kind==='stage');}
function constantProof(motion,interval,id,value){
 if(!interval)return{pass:true,scope:'无正时长保持区间，由完整末态检查覆盖'};
 const curve=motion.Curves.find(c=>c.Id===id);if(!curve)return{pass:false};const s=E.slice(curve,motion.Meta.Duration,...interval).Segments,values=[s[1]];
 for(let j=2;j<s.length;){const type=s[j++],n=type===1?3:1;for(let k=0;k<n;k++){j++;values.push(s[j++]);}}
 const error=Math.max(...values.map(x=>Math.abs(x-value)));return{pass:error<=1e-7,max_control_value_error:error,control_values:values.length};
}
function verify(before,after,edit){
 const old=before.plan.normalized_spec,current=after.plan.normalized_spec,expected=R.apply(old,edit.request,edit.decision).spec;
 for(const k of ['id','name','intent'])expected[k]=current[k];
 const parameterPass=R.diff(expected,current).length===0,rows=[],timeChanges=[],connections=[],inheritedHolds=[];
 const oldTimes=stageTimes(before.plan),newTimes=stageTimes(after.plan),v3=old.schema_version==='0.3.0';
 for(const [i,a]of oldTimes.entries()){
  const b=newTimes[i];timeChanges.push({stage:i+1,old_start_s:a.start_s,new_start_s:b.start_s,old_end_s:a.end_s,new_end_s:b.end_s,shift_s:b.start_s-a.start_s,duration_change_s:(b.end_s-b.start_s)-(a.end_s-a.start_s)});
  if(R.protectedStages(edit.request).includes(i+1))rows.push({stage:i+1,part:"明确保留的整个阶段",scope:"完整阶段输入曲线（允许整体时间平移）",...compare(before.motion,after.motion,[a.start_s,a.end_s],[b.start_s,b.end_s],ALL)});
  if(v3){
   const stage=old.stages[i],next=current.stages[i];for(const [j,t]of stage.tracks.entries()){
    const prefix=`stages.${i}.tracks.${j}.action.`,changed=edit.changes.some(c=>c.field.startsWith(prefix)),ids=R.parts[t.part];
    if(t.action.kind==='source'&&!changed){
     const select=plan=>plan.preserved_intervals.filter(p=>p.stage_id===stage.id&&p.track_id===t.id),left=select(before.plan),right=select(after.plan);let checks=[];
     if(left.length!==right.length)checks.push({pass:false,reason:'保留区间数量改变'});else for(let k=0;k<left.length;k++)checks.push(compare(before.motion,after.motion,[left[k].start_s,left[k].end_s],[right[k].start_s,right[k].end_s],ids));
     rows.push({stage:i+1,part:t.part,scope:'未修改素材主体，按相对时间对齐',pass:checks.length>0&&checks.every(c=>c.pass),checks});
    }
    if(t.action.kind==='pose'){
     const ta=before.plan.stages[i].tracks[j],tb=after.plan.stages[i].tracks[j],checks=ids.flatMap(id=>[constantProof(before.motion,ta.global_hold_interval_s,id,ta.last[id][0]),constantProof(after.motion,tb.global_hold_interval_s,id,ta.last[id][0])]);
     const pass=ids.every(id=>JSON.stringify(ta.last[id])===JSON.stringify(tb.last[id]))&&checks.every(x=>x.pass);rows.push({stage:i+1,part:t.part,scope:'登记姿态目标及实际保持曲线',pass,checks,before:ta.last,after:tb.last,hold_before:ta.global_hold_interval_s,hold_after:tb.global_hold_interval_s});
    }
   }
   const oldHolds=before.plan.holds.filter(h=>h.stage_id===stage.id&&(h.kind==='unassigned'||stage.tracks.some(t=>t.id===h.track_id&&t.action.kind==='hold_current')));
   for(const h of oldHolds){const nextHold=after.plan.holds.find(x=>x.stage_id===h.stage_id&&x.track_id===h.track_id&&x.id===h.id&&x.kind===h.kind);if(!nextHold)continue;
    const checks=[constantProof(before.motion,[h.start_s,h.end_s],h.id,h.value),constantProof(after.motion,[nextHold.start_s,nextHold.end_s],h.id,nextHold.value)];
    if(Math.abs(h.value-nextHold.value)<=1e-7)rows.push({stage:i+1,part:h.id,scope:'未指定/沿用部位的实际保持曲线',checks,pass:checks.every(x=>x.pass)});
    else inheritedHolds.push({stage:i+1,channel:h.id,before:h.value,after:nextHold.value,checks,pass:checks.every(x=>x.pass),reason:'按原保持规则继承已修改的前阶段末态，保持值随之改变'});
   }
  }else{
   const edits=edit.changes.filter(c=>c.field.startsWith(`stages.${i}.`)),timeEdit=edits.some(c=>!c.field.includes('.amplitude.'));
   const changedIds=new Set(edits.flatMap(c=>R.parts[c.field.split('.').at(-1)]||[]));
   if(!timeEdit){const ids=before.motion.Curves.map(c=>c.Id).filter(id=>!changedIds.has(id)),check=compare(before.motion,after.motion,[a.start_s,a.end_s],[b.start_s,b.end_s],ids);rows.push({stage:i+1,part:edits.length?'未修改部位':'整个阶段主体',scope:'原段与内部重复，按阶段相对时间对齐',...check});}
  }
 }
 // Connections are derived from endpoint states, not assumed unchanged merely
 // because their duration parameters are unchanged. Report every changed shape.
 const key=c=>[c.kind,c.stage_id,c.track_id,c.from,c.to,c.id].join('|'),oldConnections=before.plan.connections||[],newConnections=after.plan.connections||[];
 const occurrence=new Map();for(const c of newConnections){const k=key(c),index=occurrence.get(k)||0;occurrence.set(k,index+1);const a=oldConnections.filter(x=>key(x)===k)[index];if(!a){connections.push({kind:c.kind,stage_id:c.stage_id,track_id:c.track_id,change:'新增连接区间'});continue;}
  const ids=c.id?[c.id]:ALL,result=compare(before.motion,after.motion,[a.start_s,a.end_s],[c.start_s,c.end_s],ids);if(!result.pass)connections.push({kind:c.kind,stage_id:c.stage_id,track_id:c.track_id,from:c.from,to:c.to,old_interval:[a.start_s,a.end_s],new_interval:[c.start_s,c.end_s],change:'随新端点重新计算，已纳入完整检查'});
 }
 return{pass:parameterPass&&rows.every(x=>x.pass)&&inheritedHolds.every(x=>x.pass),parameter_scope_pass:parameterPass,unexpected_parameter_changes:R.diff(expected,current),preserved_checks:rows,timeline_changes:timeChanges,derived_connections:connections,inherited_hold_changes:inheritedHolds,method:'从两版实际导出文件精确裁分直线/贝塞尔曲线，比较相对时间下的段型、时间及控制点数值（容差1e-7）；不以文件名或整文件哈希代替曲线核验。登记姿态另比较目标与保持值。',scope_note:'核验对象为动作输入曲线；新端点引起的连接变化及保持时长变化单列，颈部联动舵机仍由完整生成检查覆盖。'};
}
function load(root,id){const a=require('./artifact-store.cjs').inspect(root,id);return{run_id:id,spec:a.record.spec,motion_sha256:a.record.output_sha256,motion:a.motion,plan:a.plan,check:a.check,record:a.record};}

function generateInternal(parsed,{outputRoot,baseRoot=outputRoot}){
 const before=load(baseRoot,parsed.revision.base_run_id);if(R.sha(before.spec)!==parsed.revision.base_spec_sha256||before.motion_sha256!==parsed.revision.base_motion_sha256)throw Error('基准文件在解析后发生变化，请重新发起修改。');
 const prepared=R.prepare(parsed.revision.request,before,parsed.revision.decision);
 // Inherited connection settings are locked for a local edit, including a
 // previous automatically repaired value. No unrelated repair may alter them.
 prepared.evidence=[{field:'stages',quote:prepared.input},{field:'end_pose',quote:prepared.input},{field:'transition',quote:prepared.input}];
 const engine=prepared.spec.schema_version==='0.3.0'?require('./parts-agent.cjs'):require('./sequence-agent.cjs');
 const result=engine.generatePrepared(prepared,{outputRoot,stagingOnly:true}),dir=path.join(outputRoot,result.run_id),record=read(path.join(dir,'agent-record.json'));
 const revision={...prepared.revision,source_output_sha256:before.motion_sha256,parameter_scope_pass:true,curve_verification:'not_run',before_duration_s:before.motion.Meta.Duration,changes:prepared.revision.changes,hardware_validated:false};
 if(result.status!=='REJECTED'){
  let after,proof;try{after={motion:read(path.join(dir,result.run_id+'.motion3.json')),plan:read(path.join(dir,result.run_id+'.plan.json'))};proof=verify(before,after,prepared.revision);}catch(e){proof={pass:false,parameter_scope_pass:false,error:'核验执行异常，不能确认保留部分：'+e.message};}
  Object.assign(revision,proof,{curve_verification:proof.pass?'PASS':'FAILED',after_duration_s:after?.motion?.Meta?.Duration,output_sha256:record.output_sha256});
  if(!proof.pass){const quarantine=path.join(dir,'_unapproved');fs.mkdirSync(quarantine,{recursive:true});fs.renameSync(path.join(dir,result.run_id+'.motion3.json'),path.join(quarantine,result.run_id+'.motion3.json'));Object.assign(result,{status:'REJECTED',code:'REVISION_PRESERVATION_FAILED',message:'未修改部分的核验未通过，本次不交付动作。'});delete result.preview;delete result.sequence;delete result.schedule;result.files=result.files.filter(f=>!f.endsWith('.motion3.json'));record.status='REJECTED';record.failure={code:result.code,message:result.message};}
 }else revision.message='生成检查未通过，没有输出新动作，未进行两版曲线通过证明。';
 result.revision=revision;result.files.push('revision-record.json');Object.assign(record,{revision,generated_files:result.files});fs.writeFileSync(path.join(dir,'revision-record.json'),JSON.stringify(revision,null,2)+'\n');fs.writeFileSync(path.join(dir,'agent-record.json'),JSON.stringify(record,null,2)+'\n');return result;
}
function generate(parsed,options){return require('./artifact-store.cjs').transaction(options.outputRoot,outputRoot=>generateInternal(parsed,{outputRoot,baseRoot:options.outputRoot}),options);}
module.exports={verify,compare,load,generate};
