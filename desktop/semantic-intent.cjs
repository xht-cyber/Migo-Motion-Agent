'use strict';
// A semantic route selects an existing workflow, never supplies a plan or values.
const Context=require('./dialogue-context.cjs'),Tasks=require('./task-state.cjs');
const candidate=t=>require('./dialogue-memory.cjs').rewrite(t)||/收拾|捋一|整理|改写|修一|修好|修正|改好|接着|继续|调一|调整|换成|改成|改为/.test(t)&&!/是什么|什么意思|原理|怎么实现|如何实现|为什么/.test(t);
const SYSTEM='你负责识别当前用户在Migo动作助手中的意图，不生成方案、参数或动作指令。只输出JSON {"intent":"rewrite|revise|clarify|chat","quote":"当前用户的连续原文片段","question":"缺少对象时的简短问题"}。rewrite是要求整理或修复当前动作指令；revise是要求改变参数；chat是解释、抱怨、闲聊或其他任务。明确要求改参数优先revise。省略指代只能关联task_state.current_request或最近已核对的方案。多个对象无法确定则clarify，只问缺失的阶段/部位。用户取消任务后不能恢复；请求新话题不能继承旧动作。不采用助手自己说过的承诺作为用户要求。quote必须逐字来自current_question，禁止编造数值、动作、工具执行结果。';
async function resolve(text,messages,model){
 const state=Tasks.state(messages);if(!candidate(text)||state.cancelled||!state.source||!model?.postJSON)return null;
 try{const c=await model.credentials(),s=model.settings();const payload={task_state:Tasks.summary(messages,Context.clean),recent_user_messages:messages.filter(m=>m.role==='user').slice(-5).map(m=>Context.clean(m.text,700)),current_question:Context.clean(text,1000)};const r=await model.postJSON(c.baseUrl+'/chat/completions',c.apiKey,{model:s.model||'qwen-plus',messages:[{role:'system',content:SYSTEM},{role:'user',content:(model.redact||String)(JSON.stringify(payload))}],temperature:0,enable_thinking:false,response_format:{type:'json_object'},max_tokens:500,stream:false});if(r.status!==200)return null;const b=JSON.parse(r.text);if(b.choices?.[0]?.finish_reason!=='stop')return null;const d=JSON.parse(b.choices[0].message.content);if(!['rewrite','revise','clarify','chat'].includes(d.intent)||typeof d.quote!=='string'||!d.quote.trim()||!text.includes(d.quote)||typeof d.question!=='string'||d.question.length>200||Object.keys(d).some(k=>!['intent','quote','question'].includes(k)))return null;return d;}catch{return null;}
}
module.exports={candidate,resolve,SYSTEM};
