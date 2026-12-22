'use strict';
const fs=require('node:fs'),path=require('node:path');
const raw=JSON.parse(fs.readFileSync(path.join(__dirname,'runtime-v02/single-source/catalog.json'),'utf8'));
const semantics=[
 {aliases:['点头'],meaning:'点头回应，俯仰与升降配合',count_note:'原素材一整组含3次点头峰；repeat是组数，不是点头次数。',continuous:true},
 {aliases:['左右转头','左右平转头','摇头','转头'],meaning:'左右转头，不能自动指定转向或独立单次次数'},
 {aliases:['歪头','歪头俯仰'],meaning:'现有歪头与俯仰组合，不是只有歪头'},
 {aliases:['头部升降','头部上下移动'],meaning:'头部上下升降'},
 {aliases:['敬礼'],meaning:'右臂敬礼'},
 {aliases:['求抱抱','抱抱'],meaning:'双臂求抱抱'},
 {aliases:['开心','兴奋','开心的摇头晃脑','开心摇头晃脑','摇头晃脑'],meaning:'开心的摇头晃脑，头手协同；沿用素材的动作结构'},
 {aliases:['友好问候','打招呼','问好'],meaning:'单臂与头部配合的友好问候'}
];
const groups={right_arm:['Param23','Param26'],left_arm:['Param46','Param50'],head_yaw:['ParamAngleX'],head_pitch:['ParamAngleY'],head_roll:['ParamAngleZ'],head_lift:['ParamAngleZ2']};
const catalog=raw.sources.map((s,i)=>({id:s.id,name:path.basename(s.file,'.motion3.json'),duration_s:s.duration_s,...semantics[i],continuous:!!s.continuous_repeat,continuous_reason:s.continuous_assessment?.reason||'尚未审核连续主体',continuous_body:s.continuous_assessment?.body_description||null,continuous_profile:s.continuous_repeat?{start_s:s.continuous_repeat.start_s,end_s:s.continuous_repeat.end_s,seam_window_s:s.continuous_repeat.seam_window_s}:null,provided_parts:Object.keys(groups).filter(k=>groups[k].some(x=>s.provided_channels.includes(x))),sha256:s.sha256}));
module.exports={catalog,groups};
