'use strict';
// Catalog composition: one track per physical arm, plus a head source.
// Source identity, side count and timing are independent of the wording.
const C=require('./request-coverage.cjs');
function compile(text){
 const all=C.mentions(text),families=[...new Set(all.map(m=>m.family))],r=C.delayed(text);
 const headFamily=families.find(f=>/^M0[1-4]$/.test(f));
 if(families.length!==2||!families.includes('wave')||!headFamily)return null;
 if(r?(r.first!=='wave'||r.delayed!==headFamily):!/(?:同时|一起|一边|并行)/.test(text))return null;
 if(/第[一二两三四五六七八\d]+阶段|幅度|节奏|速度|加快|放慢|快一点|慢一点|重复|[\d一二两三四五六]+(?:组|次|遍)|裁取|截断|连接时长|入口连接|总时长|持续\s*\d|只(?:做|动|转)|主体|精确|首帧|首次|不要|不做|静止|不动|叉腰|眼|声|轮|腿|跳|直到|末态|腰|角度|度数/.test(text))return null;
 const sides=C.waveChoices(text);if(!sides.length)return null;
 const times=[...text.matchAll(/([一二两三四五六半零]|\d+(?:\.\d+)?)\s*秒(?:钟)?/g)];if(times.some(m=>!r||Math.abs(({一:1,二:2,两:2,三:3,四:4,五:5,六:6,半:.5,零:0}[m[1]]??Number(m[1]))-r.offset_s)>1e-8))return null;
 const tracks=[...sides.map(id=>({text,part:id==='W_LEFT'?'left_arm':'right_arm',action:{kind:'source',source_id:id}})),{text,part:headFamily==='M04'?'head_lift':'head',...(r?{start_s:r.offset_s}:{}),action:{kind:'source',source_id:headFamily}}],evidence=[];
 for(const[i,t]of tracks.entries()){const p='stages.0.tracks.'+i,quote=t.part.endsWith('_arm')?[...all].reverse().find(m=>m.id===t.action.source_id||m.both).word:all.find(m=>m.family===headFamily).word;evidence.push({field:p+'.part',quote},{field:p+'.action',quote});if(t.start_s!==undefined)evidence.push({field:p+'.start_s',quote:r.quote});}
 return{decision:'ready',message:'同一阶段内，各手臂独立挥摆，头部延后'+(r?.offset_s||0)+'秒开始连接；完整素材各播放一组，最终回待机。',question:'',suggestions:[],patch:{stages:[{text,tracks}]},evidence};
}
module.exports={compile};
