'use strict';
const fs=require('fs'),path=require('path'),legacy=require('./catalog.cjs');
const root=path.join(__dirname,'runtime-v03'),read=f=>JSON.parse(fs.readFileSync(path.join(root,f),'utf8'));
const parts=read('assets/parts.json').groups;
const scopes={M01:['head','head_pitch','head_lift'],M02:['head','head_yaw','head_pitch','head_roll','head_lift'],M03:['head','head_yaw','head_pitch','head_roll','head_lift'],M04:['head','head_lift'],M05:['right_arm'],M06:['arms','left_arm','right_arm'],M07:Object.keys(parts),M08:['right_arm','head','head_yaw','head_pitch','head_roll','head_lift'],W_LEFT:['left_arm'],W_RIGHT:['right_arm']};
const sourceCatalog=read('assets/catalog.json').sources;
const catalog=sourceCatalog.map(s=>{const old=legacy.catalog.find(x=>x.id===s.id);return{...old,id:s.id,name:s.name,duration_s:s.duration_s,aliases:old?.aliases||(s.id==='W_LEFT'?['左手挥摆','左臂挥摆','左手挥手']:['右手挥摆','右臂挥摆','右手挥手']),meaning:old?.meaning||'已审核的单臂挥摆片段，一组含4次宽幅挥摆',provided_parts:scopes[s.id],provided_channels:s.provided_channels.filter(c=>Object.values(parts).flat().includes(c)),continuous:!!s.continuous_repeat,continuous_reason:old?.continuous_reason||'使用完整素材重复；首尾匹配时可直接重复',count_note:old?.count_note||(s.id.startsWith('W_')?'一整组含4次宽幅挥摆，repeat不是单次挥手数。':null)};});
const poses=read('assets/poses.json').poses.map(p=>({id:p.id,name:p.name,parts:Object.keys(parts).filter(k=>parts[k].every(c=>Object.hasOwn(p.values,c)))}));
// Only names, durations, part ownership and supported operations enter the model prompt.
for(const item of catalog){const source=sourceCatalog.find(s=>s.id===item.id);if(source?.endpoint_profile){item.endpoint_profile=source.endpoint_profile;item.amplitude_reference_default=source.amplitude_reference_default;}}
module.exports={catalog,poses,parts};
