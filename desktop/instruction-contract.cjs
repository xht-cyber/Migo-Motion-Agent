'use strict';
// Chat prose is never the executable source of truth. Detect attempted recipes
// and stop their publication. Only a CURRENT USER request can authorize planning.
function recipe(text){
 if(typeof text!=='string')return false;
 const motion=/M0[1-8]|W_(?:LEFT|RIGHT)|P_STANDBY|点头|歪头|转头|挥摆|挥手|叉腰|敬礼|摇头|求抱抱/.test(text);
 return /["'](?:schema_version|stages|tracks)["']\s*:/.test(text)||
  motion&&(/(?:可|直接|请|可以).{0,12}(?:复制|粘贴|提交).{0,35}(?:指令|创作|以下|如下)|(?:指令|提示词|口令)[：:]|(?:复制|粘贴)(?:以下|下面|如下)/.test(text)||
  /第[一二三四五六七八\d]+阶段\s*[：:]/.test(text)&&/(?:幅度|节奏|重复|播放|阶段时长|时长|起始时间)\s*\d|W_(?:LEFT|RIGHT)|M0[1-8]/.test(text));
}
function needsPlan(answer){return recipe(answer?.text)||(answer?.followups||[]).some(recipe)||require('./intent-lexicon.cjs').affirmativeClaim(answer?.text||'',/(?:已|已经)(?:通过|完成).{0,20}(?:本地|离线|MotionSpec|工具).{0,20}(?:试算|验证|检查)|(?:该|此|这份)指令.{0,15}(?:已通过|已验证)|已(?:经)?(?:离线试算|验证通过)/);}
module.exports={recipe,needsPlan};
