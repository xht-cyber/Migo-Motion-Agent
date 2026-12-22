'use strict';
// The model chooses catalog operations; the host supplies defaults and compiles
// its proposal. Generated evidence belongs to the proposal, never to the user.
const {catalog,poses,parts}=require('./parts-catalog.cjs');
const fail=message=>{throw Object.assign(Error(message),{code:'DESIGN_PLAN'});};
function shape(o,keys){if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!keys.includes(k)))fail('设计方案存在未知字段');}
function compile(plan){
 if(plan.schema_version==='0.4.0'||plan.protocol==='motionspec-0.4')return require('./trajectory-agent.cjs').render(plan.spec||plan);
 shape(plan,['stages']);if(!Array.isArray(plan.stages)||!plan.stages.length||plan.stages.length>8)fail('设计需包含1～8个阶段');
 const patch={stages:[]},evidence=[],texts=[];
 for(const [i,s]of plan.stages.entries()){
  shape(s,['tracks']);if(!Array.isArray(s.tracks)||!s.tracks.length||s.tracks.length>8)fail('每阶段需包含1～8条轨道');
  const stage={text:'',tracks:[]};
  for(const [j,t]of s.tracks.entries()){
   shape(t,['part','source_id','pose_id','hold_current','start_s','amplitude','amplitude_reference','tempo','repeat','entry_s','settle_s','hold_s']);
   if(!parts[t.part])fail('未知部位：'+t.part);
   if([!!t.source_id,!!t.pose_id,t.hold_current===true].filter(Boolean).length!==1)fail('每个部位必须选择一种动作或保持方式');
   const action=t.source_id?{kind:'source',source_id:t.source_id}:t.pose_id?{kind:'pose',pose_id:t.pose_id}:{kind:'hold_current'};
   if(t.source_id&&!catalog.some(c=>c.id===t.source_id&&c.provided_parts.includes(t.part)))fail('登记素材不支持此部位：'+t.source_id+'/'+t.part);
   if(t.pose_id&&!poses.some(p=>p.id===t.pose_id&&p.parts.includes(t.part)))fail('登记姿态不支持此部位');
   for(const k of ['start_s','amplitude','tempo','repeat','entry_s','settle_s','hold_s'])if(t[k]!==undefined&&(!Number.isFinite(t[k])||t[k]<0))fail('非法数值：'+k);
   if(!t.source_id&&['amplitude','amplitude_reference','tempo','repeat'].some(k=>t[k]!==undefined))fail('保持轨道不能填写运动倍率');
   if(t.amplitude_reference!==undefined){if(!['mapping_neutral','configured_standby','source_start'].includes(t.amplitude_reference))fail('非法幅度参考位');action.amplitude_reference=t.amplitude_reference;}
   if(t.source_id)for(const k of ['amplitude','tempo','repeat'])action[k]=t[k]??1;
   const names={left_arm:'左臂',right_arm:'右臂',arms:'双臂',head:'头部',head_yaw:'左右转头部位',head_pitch:'俯仰部位',head_roll:'歪头部位',head_lift:'升降部位'};
   const words=[names[t.part],t.source_id?'使用'+t.source_id:t.pose_id?'保持'+t.pose_id:'继续保持上一阶段末态'];
   if(t.source_id)words.push('幅度'+action.amplitude+'倍','节奏'+action.tempo+'倍','完整素材播放'+action.repeat+'组');
   if(t.amplitude_reference!==undefined)words.push('幅度参考位'+t.amplitude_reference);
   if(t.start_s!==undefined)words.push('延迟'+t.start_s+'秒开始连接');
   if(t.entry_s!==undefined)words.push('入口连接'+t.entry_s+'秒');if(t.settle_s!==undefined)words.push('收稳时长'+t.settle_s+'秒');if(t.hold_s!==undefined)words.push('到位后保持至少'+t.hold_s+'秒');
   const tr={...(t.entry_s!==undefined?{entry:{duration_s:t.entry_s}}:{}),...((t.settle_s!==undefined||t.hold_s!==undefined)?{hold:{mode:'stage_end',...(t.settle_s!==undefined?{settle_s:t.settle_s}:{}),...(t.hold_s!==undefined?{minimum_s:t.hold_s}:{})}}:{}),text:words.join('，'),part:t.part,action,...(t.start_s!==undefined?{start_s:t.start_s}:{})};stage.tracks.push(tr);
   for(const k of ['part','action','start_s','entry','hold'])if(tr[k]!==undefined)evidence.push({field:`stages.${i}.tracks.${j}.${k}`,quote:tr.text});
  }
  stage.text='第'+(i+1)+'阶段：'+stage.tracks.map(t=>t.text).join('；同时');patch.stages.push(stage);texts.push(stage.text+'。');
 }
 const request=texts.join('\n');if(request.length>1000)fail('设计过长，请减少阶段');
 const decision={decision:'ready',message:'根据粗略描述提出登记素材组合；参数与时间仍须本地检查。',question:'',suggestions:[],patch,evidence};
 return{request,decision};
}
module.exports={compile};
