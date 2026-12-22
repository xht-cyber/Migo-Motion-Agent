'use strict';
// Read the explicit instruction format emitted by our own renderer. Every span
// and value still comes from the input. Unknown text falls back to NL parsing;
// this reader never fixes a conflicting plan by deleting requirements.
const labels={左右转头部位:'head_yaw',俯仰部位:'head_pitch',歪头部位:'head_roll',升降部位:'head_lift',右臂:'right_arm',左臂:'left_arm',双臂:'arms',头部:'head'};
const labelPattern=Object.keys(labels).join('|');
function compile(input){
 if(typeof input!=='string'||!/(?:使用|用)\s*(?:M0[1-8]|W_LEFT|W_RIGHT)\b|保持\s*P_/.test(input))return null;
 const evidence=[],patch={stages:[]};let body=input;
 const final=/(?:最后|最终)(?:所有部位)?(?:统一)?(?:回|回到|收稳至)(?:统一)?待机(?:姿态)?(?:[，,]\s*回待机连接\s*(\d+(?:\.\d+)?)\s*秒)?[。.!！\s]*$/.exec(body);
 if(final){body=body.slice(0,final.index);if(final[1]!==undefined){patch.end_pose={mode:'configured_standby',transition_s:Number(final[1])};evidence.push({field:'end_pose',quote:final[0]});}}
 const headers=[...body.matchAll(/第([1-8一二两三四五六七八])阶段\s*[：:]/g)];
 const chunks=headers.length?headers.map((m,i)=>body.slice(m.index,headers[i+1]?.index??body.length)): [body];
 if(headers.length&&body.slice(0,headers[0].index).trim())return null;
 for(const [i,chunk]of chunks.entries()){
  if(headers.length&&Number(({一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8})[headers[i][1]]??headers[i][1])!==i+1)return null;
  const stage={text:chunk.trim(),tracks:[]},headless=chunk.replace(/^第[1-8一二两三四五六七八]阶段\s*[：:]/,'');
  const starts=[...headless.matchAll(new RegExp('(?:^|[，,；;。\\n]|同时\\s*)\\s*('+labelPattern+')(?=[，,：:\\s]|使用|用|保持|继续)','g'))].map(m=>({index:m.index+m[0].indexOf(m[1]),label:m[1]}));
  if(!starts.length||headless.slice(0,starts[0].index).replace(/[\s；;。]/g,''))return null;
  for(const[j,start]of starts.entries()){
   const text=headless.slice(start.index,starts[j+1]?.index??headless.length).trim(),part=labels[start.label];let rest=text.slice(start.label.length),action;
   const source=rest.match(/(?:使用|用)\s*(M0[1-8]|W_LEFT|W_RIGHT)\b/),pose=rest.match(/保持\s*(P_[A-Z_]+)\b/),hold=rest.match(/(?:继续)?(?:保持|沿用)上一阶段末态/);
   if([source,pose,hold].filter(Boolean).length!==1)return null;
   const m=source||pose||hold;rest=rest.replace(m[0],'');action=source?{kind:'source',source_id:source[1]}:pose?{kind:'pose',pose_id:pose[1]}:{kind:'hold_current'};
   const tr={text,part,action},p=`stages.${i}.tracks.${j}`;
   const take=(re,assign)=>{const matches=[...rest.matchAll(re)];if(matches.length>1)return false;if(matches.length){assign(matches[0]);rest=rest.replace(matches[0][0],'');}return true;};
   for(const [re,assign]of [
    [/幅度\s*(\d+(?:\.\d+)?)\s*(倍|%|％)/g,m=>action.amplitude=Number(m[1])/(['%','％'].includes(m[2])?100:1)],
    [/节奏\s*(\d+(?:\.\d+)?)\s*倍/g,m=>action.tempo=Number(m[1])],
    [/(完整素材|主体连续)(?:播放|重复)\s*(\d+)\s*组/g,m=>{action.repeat=Number(m[2]);action.repeat_mode=m[1]==='主体连续'?'continuous':'full_motion';}],
    [/重复接缝\s*(\d+(?:\.\d+)?)\s*秒/g,m=>action.repeat_join_s=Number(m[1])],
    [/延迟\s*(\d+(?:\.\d+)?)\s*秒开始连接/g,m=>tr.start_s=Number(m[1])],
    [/入口连接\s*(\d+(?:\.\d+)?)\s*秒/g,m=>tr.entry={duration_s:Number(m[1])}],
    [/收稳时长\s*(\d+(?:\.\d+)?)\s*秒/g,m=>tr.hold={...tr.hold,mode:'stage_end',settle_s:Number(m[1])}],
    [/到位后保持至少\s*(\d+(?:\.\d+)?)\s*秒/g,m=>tr.hold={...tr.hold,mode:'stage_end',minimum_s:Number(m[1])}],
    [/裁取\s*(\d+(?:\.\d+)?)到(\d+(?:\.\d+)?)\s*秒/g,m=>action.source_range={mode:'explicit',start_s:Number(m[1]),end_s:Number(m[2])}],
    [/幅度参考位\s*(mapping_neutral|configured_standby|source_start)/g,m=>action.amplitude_reference=m[1]],
    [/本阶段总时长\s*(\d+(?:\.\d+)?)\s*秒/g,m=>{stage.duration_s=Number(m[1]);evidence.push({field:`stages.${i}.duration_s`,quote:m[0]});}],
    [/本阶段结束后停顿\s*(\d+(?:\.\d+)?)\s*秒/g,m=>{stage.tail_hold_s=Number(m[1]);evidence.push({field:`stages.${i}.tail_hold_s`,quote:m[0]});}]
   ])if(!take(re,assign))return null;
   if(rest.replace(/同时|[，,；;。.!！：:\s]/g,''))return null;
   if(action.kind!=='source'&&Object.keys(action).some(k=>!['kind','pose_id'].includes(k)))return null;
   for(const key of ['part','action','start_s','entry','hold'])if(tr[key]!==undefined)evidence.push({field:p+'.'+key,quote:text});
   stage.tracks.push(tr);
  }
  patch.stages.push(stage);
 }
 return{decision:'ready',message:'已直接读取各阶段、部位、素材与参数；实际曲线仍须检查。',question:'',suggestions:[],patch,evidence};
}
module.exports={compile};
