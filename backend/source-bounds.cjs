'use strict';
// Read-only source statistics, in configured INPUT units (not servo degrees).
const fs=require('fs'),path=require('path'),crypto=require('crypto'),D=require('./runtime-v03/check-spec.cjs'),M=require('./runtime-v03/engine/math'),G=require('./runtime-v03/engine/generator');
const root=path.join(__dirname,'runtime-v03'),catalog=require('./runtime-v03/assets/catalog.json'),resolved=G.resolve(D.config,{maxDuration:120,bodyOnly:true,outputPolicy:'expanded-output-v1',reviewPolicy:'reference-warnings-v1'});
const atoms=['right_arm','left_arm','head_yaw','head_pitch','head_roll','head_lift'];
function bounds(action,part){
 const source=catalog.sources.find(x=>x.id===action.source_id);if(!source)throw Error('Unknown source');const bytes=fs.readFileSync(path.join(root,source.file));if(crypto.createHash('sha256').update(bytes).digest('hex')!==source.sha256)throw Object.assign(Error('素材哈希改变'),{code:'SOURCE_CHANGED'});
 const motion=JSON.parse(bytes),range=action.source_range?.mode==='explicit'?[action.source_range.start_s,action.source_range.end_s]:[0,motion.Meta.Duration],models=M.prepareMotion(motion,D.config,{mode:'raw'}).models;
 return D.parts.groups[part].map(id=>{const model=models.find(x=>x.id===id),k=D.IDS.indexOf(id),stat=model?M.analyzeModel(M.clipModel(model,...range)):null,initial=model?M.evaluate(model,range[0],1)[0]:D.standby[id],min=stat?.min??initial,max=stat?.max??initial,pivot=action.amplitude_reference==='source_start'?initial:action.amplitude_reference==='configured_standby'?D.standby[id]:resolved.neutral[k],limit=resolved.ranges[k];
  let ceiling=2;for(const delta of [min-pivot,max-pivot])if(delta>1e-12)ceiling=Math.min(ceiling,(limit[1]-pivot)/delta);else if(delta<-1e-12)ceiling=Math.min(ceiling,(limit[0]-pivot)/delta);
  return{id,label:D.parts.channel_labels[id],source_min:min,source_max:max,pivot,maximum_offset:Math.max(Math.abs(min-pivot),Math.abs(max-pivot)),limit:limit.slice(),max_amplitude:Math.max(0,Math.floor((ceiling+1e-10)*1e6)/1e6),input_unit:'配置输入单位',provided:!!model};});
}
function propose(spec){const copy=structuredClone(spec),changes=[];for(const[sIndex,s]of copy.stages.entries()){
 const tracks=[];for(const t of s.tracks){if(t.action.kind!=='source'){tracks.push(t);continue;}const channels=bounds(t.action,t.part),cap=Math.min(...channels.map(x=>x.max_amplitude));if(t.action.amplitude<=cap+1e-8){tracks.push(t);continue;}
  const subparts=t.part==='head'?atoms.filter(x=>x.startsWith('head_')):t.part==='arms'?['right_arm','left_arm']:[t.part];
  for(const part of subparts){const tr=structuredClone(t);tr.part=part;const b=bounds(tr.action,part);if(b.every(x=>!x.provided)){if(!b.every(x=>Math.abs(x.pivot+tr.action.amplitude*(x.source_min-x.pivot)-D.standby[x.id])<1e-8))throw Object.assign(Error('缺失通道的补值不能转成已登记姿态，停止自动拆分。'),{code:'AMPLITUDE_REPAIR_UNAVAILABLE'});tr.action={kind:'pose',pose_id:'P_STANDBY'};tracks.push(tr);continue;}const after=Math.min(tr.action.amplitude,...b.map(x=>x.max_amplitude));if(after<.1)throw Object.assign(Error('该素材在当前参考位下无法通过允许的幅度范围，需重新选择设计。'),{code:'AMPLITUDE_REPAIR_UNAVAILABLE'});if(after<tr.action.amplitude-1e-8){changes.push({stage:sIndex+1,part,parameter:'amplitude',before:tr.action.amplitude,after,reason:'素材实际输入范围与当前配置限位',channels:b.filter(x=>x.max_amplitude< tr.action.amplitude).map(x=>({id:x.id,source_min:x.source_min,source_max:x.source_max,pivot:x.pivot,limit:x.limit}))});tr.action.amplitude=after;}tracks.push(tr);}
 }s.tracks=tracks.map((t,i)=>({...t,id:'track_'+(i+1)}));if(s.tracks.length>8)throw Object.assign(Error('精细拆分超过每阶段8轨限制，需要重新安排部位。'),{code:'TRACK_LIMIT'});
 }return{spec:copy,changes};}
module.exports={bounds,propose};
