'use strict';
// Rebuild task state from this conversation's persisted events. No global memory.
const Memory=require('./dialogue-memory.cjs');
const cancel=require('./intent-lexicon.cjs').cancel;
const futureRequest=t=>/(?:之后|以后|下次|明天|后天|待会|等会|等下|等一下|稍后|接下来|一会儿?|过会|过一会儿?).{0,18}(?:给|发|提供|输入).{0,18}(?:指令|需求|描述)|(?:如果|假如)我.{0,12}(?:给|发).{0,12}(?:指令|需求)/.test(t)&&!/[：:]\s*(?:先|第一|第1|用|M0[1-8])/.test(t);
const isExplanation=t=>/是什么意思|什么意思|含义|原理|为什么|为何|怎么理解|如何理解|怎么计算|如何计算|^(?:请|帮我)?(?:解释|讲解|说明)/.test(t)&&!/(?:请把|请将|帮我把|帮我将).{0,50}(?:改|调|设)/.test(t);
const edit=t=>!isExplanation(t)&&(/(?:再|更)(?:快|慢)/.test(t)||/(?:改|调|设|降|升|增|减|换|保留|不变|仍为|还是|只要|不要|撤回)/.test(t)&&/(?:幅度|节奏|重复|组|遍|倍|阶段|部位|动作|方案|它|那个)/.test(t));
function state(messages=[]){
 let boundary=-1,cancelled=false,awaitingNew=false,source=null;
 for(let i=0;i<messages.length;i++){const m=messages[i];if(m.task_cancelled===true){boundary=i;source=null;cancelled=true;awaitingNew=false;continue;}if(m.explicit_retry===true&&m.parsed?.decision==='ready'){boundary=i;source={index:i,message_id:m.id||null,text:m.request};cancelled=false;awaitingNew=false;continue;}if(m.role!=='user')continue;const t=m.text||'';
  if(futureRequest(t)){boundary=i;source=null;cancelled=false;awaitingNew=true;continue;}
  if(cancel(t)){boundary=i;source=null;cancelled=true;awaitingNew=false;continue;}
  if(Memory.isRequest(t)&&(cancelled||awaitingNew||/^(?:请|帮我)?(?:做|制作|生成|写|拟|来)(?:一个|一段|一组|一套|个)/.test(t)||!edit(t)||/(?:第一|第1)阶段[\s\S]*(?:第二|第2)阶段/.test(t))){source={index:i,message_id:m.id||null,text:t};boundary=i;cancelled=false;awaitingNew=false;}
 }
 const thread=Memory.working(messages);if(thread&&!cancelled&&!awaitingNew){source=thread;boundary=thread.root_index??thread.index;}
 // Older saved conversations can contain a valid operation for a short request.
 if(!source&&!cancelled&&!awaitingNew){const m=[...messages].reverse().find(m=>m.role==='assistant'&&m.parsed&&m.request);if(m)source={index:Math.max(0,messages.indexOf(m)-1),message_id:m.id||null,text:m.parsed.input||m.request};}
 const relevant=messages.map((m,i)=>({m,i})).filter(x=>x.i>=boundary);
 const advice=[...relevant].reverse().find(x=>x.m.answer?.motion_advice)?.m.answer.motion_advice||null;
 const adviceIndex=messages.findLastIndex(m=>m.answer?.motion_advice===advice);
 const newerEdit=advice&&messages.slice(adviceIndex+1).some(m=>m.role==='user'&&edit(m.text||'')&&m.text!==advice.creative_request);
 const latestOperation=[...relevant].reverse().find(x=>x.m.role==='assistant'&&(x.m.parsed||x.m.result||x.m.error))?.m||null;
 const since=messages.slice(adviceIndex+1).filter(m=>m.role==='user');const referenceFocus=advice?.edit_focus&&since.every(m=>edit(m.text||'')||/^(?:[\d.]+倍|第[一二两三四五六七八\d]+阶段)[。！!\s]*$/.test(m.text||''))?advice.edit_focus:null;
 return{cancelled,awaitingNew,boundary,source,advice,adviceIndex,referenceFocus,newerEdit,latestOperation,status:cancelled?'CANCELLED':awaitingNew?'AWAITING_NEW_REQUEST':newerEdit?'REVISION_PENDING':advice&&messages.indexOf(latestOperation)<adviceIndex?'CHECKED_PROPOSAL':latestOperation?.result?.status==='REJECTED'||latestOperation?.parsed?.validation_error?'FAILED':latestOperation?.result?'GENERATED':advice?'CHECKED_PROPOSAL':source?'REQUEST_ONLY':'IDLE'};
}
function selectedOperation(text,messages){const ops=messages.filter(m=>m.role==='assistant'&&(m.answer?.proposal_error||(m.type!=='explanation'&&m.context_kind!=='explain'&&(m.parsed||m.result||m.error))));const ids=[...text.matchAll(/\bR(\d+)\b/gi)].map(m=>Number(m[1]));const ordinal=text.match(/第([一二两三四五六七八\d]+)(?:条|次|份)(?:制作|生成|动作|记录|结果)/);if(!ids.length&&ordinal)ids.push(({'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8})[ordinal[1]]||Number(ordinal[1]));const unique=[...new Set(ids)];if(unique.length>1)return{record:null,id:null,ids:unique.map(n=>'R'+n),records:unique.map(n=>ops[n-1]||null),missing:unique.filter(n=>!ops[n-1]).map(n=>'R'+n),explicit:true};if(unique.length===1)return{record:ops[unique[0]-1]||null,id:'R'+unique[0],explicit:true};return{record:ops.at(-1)||null,id:ops.length?'R'+ops.length:null,explicit:false};}
function summary(messages,clean=String){const s=state(messages);return{status:s.status,cancelled:s.cancelled,awaiting_new_request:s.awaitingNew,current_request:s.source?clean(s.source.text,1000):null,latest_checked_proposal:s.advice?{original_request:clean(s.advice.original_request,800),status:s.advice.curve_check,changes:s.advice.changes,edit_focus:s.advice.edit_focus||null}:null,proposal_has_newer_user_changes:!!s.newerEdit,rule:'用户当前要求优先；旧助手解释不是需求。新限制之后不能把旧卡当成更新后的方案。取消后仅保留记录，不自动续作。'};}
module.exports={isExplanation,cancel,futureRequest,edit,state,summary,selectedOperation};
