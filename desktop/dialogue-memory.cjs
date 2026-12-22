'use strict';
// Retrieve from this saved conversation only. User requests remain verbatim;
// prior assistant prose is never promoted into verified instructions.
function isRequest(t){
 if(typeof t==='string'&&require('../backend/design-request.cjs').rough(t))return true;
 if(typeof t!=='string'||t.length<4||!/(?:M0[1-8]|W_(?:LEFT|RIGHT)|叉腰|点头|歪头|转头|挥手|挥摆|敬礼|求抱抱|摇头晃脑)/.test(t))return false;
 if(/什么意思|是什么|原理|为什么|怎么实现|如何实现/.test(t)&&!/(?:第一|第1)阶段[\s\S]*(?:第二|第2)阶段/.test(t))return false;
 if(require('../backend/instruction-reader.cjs').compile(t)||require('../backend/parallel-request.cjs').compile(t))return true;
 return /阶段|第一|先.+(?:再|然后)|(?:做|用|使用|制作|生成|来个|来一个).{0,25}(?:动作|M0[1-8]|点头|歪头|转头|挥手|挥摆|敬礼|求抱抱|摇头晃脑)|(?:写|拟|整理).{0,30}(?:指令|需求)|同时|保持/.test(t)&&!(/^(?:当前|请问|你|程序).{0,15}(?:支持|能否|是否|为什么|怎么)/.test(t)&&!/[【\n]|先.+(?:再|然后)/.test(t));
}
const independent=t=>/(?:重新|另外|再)(?:做|生成|制作)(?:一个|一套|一组)|(?:新的|全新|独立|另一个).{0,8}(?:动作|方案)|^(?:请|帮我)?(?:做|制作|生成|来)(?:一个|一段|一组|一套|个)/.test(t);
const directiveReference=t=>!independent(t)&&/(?:指令|提示词|规范|格式|创作模式)/.test(t)&&!/(?:第[一二两三四五六七八\d]+阶段[：:]|先.{1,50}(?:再|然后))/.test(t)&&/(?:上面|刚才|这个|这句|那句|完整|带[“"'‘]|给我交给|给我.{0,8}创作模式)/.test(t);
function supplement(t,source){
 if(!source||independent(t)||t.length>65||/第[一二两三四五六七八\d]+阶段|先.+(?:再|然后)|最后|为什么|怎么|是什么|能否|吗[？?]?$|叉腰|保持|同时|并行|[；;，,]/.test(t))return false;
 const C=require('../backend/request-coverage.cjs'),a=C.mentions(source),b=C.mentions(t),families=new Set(a.map(x=>x.family));
 if(!b.length||!b.every(m=>families.has(m.family)))return false;
 // A short side/source choice fills an existing motion, it does not discard its peers.
 return /^(?:请|那|就|好的|帮我|改成|换成|用|使用|选|是|右手|左手|右臂|左臂|W_)/.test(t)&&(/左手|右手|左臂|右臂|W_(?:LEFT|RIGHT)/.test(t))&&(families.size>1||a.some(x=>x.family==='wave'&&!x.id));
}
function working(messages=[]){
 let source=null;
 for(const[i,m]of messages.entries()){
  if(m.task_cancelled===true){source=null;continue;}
  if(m.explicit_retry===true&&m.parsed?.decision==='ready'){source={index:i,root_index:i,message_id:m.id||null,text:m.request,root_text:m.request,amendments:[]};continue;}
  if(m.role!=='user')continue;const t=m.text||'';
  if(require('./intent-lexicon.cjs').cancel(t)||require('./task-state.cjs').futureRequest(t)){source=null;continue;}
  if(source&&directiveReference(t))continue;
  if(supplement(t,source?.text)){if(!source.amendments.some(x=>x.text===t)){source.amendments.push({message_id:m.id||null,text:t});source.text=source.root_text+'\n补充要求（后说的选择优先，其余动作与时间关系保留）：'+source.amendments.map(x=>x.text).join('；');source.index=i;}continue;}
  if(isRequest(t)&&!(/\b(?:head|arms|left_arm|right_arm)\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+\d+\b/.test(t)&&!/幅度|节奏|重复/.test(t)))source={index:i,root_index:i,message_id:m.id||null,text:t,root_text:t,amendments:[]};
 }
 return source;
}
function isContinuation(t,messages=[]){return supplement(t,working(messages)?.text);}
const legacyRewrite=t=>/(?:规范(?:一下|下|(?=这|那|上面|刚才))|修正|修复|改写|重写|整理|重新给|重新写|改(?:一下|下|成|为)?).{0,20}(?:指令|语句|需求|方案)|(?:指令|语句|方案|描述|需求|这段话|上面那段话).{0,20}(?:转为|转成|改成|改为|整理为|整理成|调整成).{0,20}(?:创作模式|提交|格式|规范|标准|合法|能用|可用)|(?:给|生成|写|拟).{0,25}(?:修正后|更正后|规范|可生成|能生成|可执行).{0,15}(?:指令|语句|需求|方案)|^(?:那|好|好的|行)?[，,\s]*(?:你|请|帮我|你帮我|请你)?[，,\s]*(?:给我|帮我)?(?:修正|修复|改写|重写|整理|改)(?:一下|下|好|一版)[。！!？?\s]*$/.test(t);
const Lexicon=require('./intent-lexicon.cjs');
const rewrite=t=>Lexicon.clauses(t).some(c=>!Lexicon.question(c)&&!Lexicon.negative(c)&&(Lexicon.rewrite(c)||legacyRewrite(c)));
// Resolve short continuations from user intent, never from a model's reinterpretation.
function wantsRewrite(text,messages=[]){
 if(rewrite(text))return true;
 if(!/^(?:(?:不用|不要|别)(?:再)?拦截[，,。\s]*)?(?:(?:那|好|好的|请|你|帮我)[，,\s]*)*(?:继续(?:回复|回答|处理|整理|改写)?|接着(?:回复|回答|处理|整理|改写))[吧啊呀。！!？?\s]*$/.test(text.trim())||!working(messages))return false;
 let skippedCurrent=false,seen=0;
 for(let i=messages.length-1;i>=0&&seen<6;i--){
  const m=messages[i];if(m.role!=='user')continue;
  const t=(m.text||'').trim();
  if(!skippedCurrent&&i===messages.length-1&&t===text.trim()){skippedCurrent=true;continue;}
  seen++;
  if(rewrite(t))return true;
  // Further short continuations can carry the same unresolved request.
  if(/^(?:(?:不用|不要|别)(?:再)?拦截[，,。\s]*)?(?:继续(?:回复|回答|处理|整理|改写)?|接着(?:回复|回答|处理|整理|改写))[吧啊呀。！!？?\s]*$/.test(t))continue;
  return false; // A new question, cancellation or topic breaks this reference.
 }
 return false;
}
function build(text,messages,clean){
 const current=require('./task-state.cjs').state(messages).source,older=messages.slice(0,Math.max(0,messages.length-12)),words=[...new Set((text.match(/[A-Za-z][A-Za-z_0-9]+|[\u4e00-\u9fff]{2,8}/g)||[]))];
 const candidates=older.map((m,i)=>({m,i,score:m.role==='user'?words.filter(w=>(m.text||'').includes(w)).length:0})).filter(x=>x.m.role==='user'&&(x.score||/我叫|我的名字|我(?:希望|喜欢|不喜欢)|以后|默认|记住/.test(x.m.text||''))).sort((a,b)=>b.score-a.score||b.i-a.i).slice(0,4).sort((a,b)=>a.i-b.i);
 return{scope:'only_this_saved_conversation',working_request:current?{message_id:current.message_id,text:clean(current.text,1100),origin:'用户上文原话，不是助手猜测'}:null,earlier_user_anchors:candidates.map(x=>({text:clean(x.m.text,800),origin:'本会话较早用户原话'})),note:'重开同一对话后可从本机已保存记录重新定位；这不是跨聊天长期记忆。只提供相关原话，不把旧助手回答当工具事实。'};
}
module.exports={isRequest,working,rewrite,wantsRewrite,build,isContinuation,directiveReference};
