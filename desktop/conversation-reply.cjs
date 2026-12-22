'use strict';
// A conversational turn can constrain routing without prescribing its wording.
// This route has no planner, generator, saved-plan lookup or execution authority.
const C=require('./dialogue-context.cjs'),T=require('./task-state.cjs');
const feedback=t=>/(?:不要|别|别再|能不能不|不要再|别老|别总).{0,12}(?:重复|复读|同一句|套话|模板)|(?:重复|复读).{0,10}(?:回答|回复)|(?:回答|回复).{0,10}(?:重复|机械|模板)/.test(t);
function route(text,messages=[]){
 if(require('../backend/design-request.cjs').capability(text))return 'input_help';
 if(T.futureRequest(text))return 'future_request';
 if(!require('./dialogue-memory.cjs').isRequest(text)&&/不懂.{0,8}(?:字段|格式)|(?:粗糙|不规范|随意|口语|自然语言).{0,25}(?:描述|指令)|描述.{0,12}(?:情绪|想法)/.test(text)&&/可以|能否|能不能|能帮|吗|是不是/.test(text)&&!/(?:第[一二三四\d]+阶段|\d\s*(?:倍|组))/.test(text))return 'input_help';
 if(feedback(text)&&!/(?:第.{0,3}阶段|\d\s*(?:倍|组|遍))/.test(text)&&(/回答|回复|说|复读|同一句|模板|套话/.test(text)||/^不要重复[。！!\s]*$/.test(text)))return 'conversation_feedback';
 if(T.state(messages).awaitingNew&&/理解错了|不是这个意思|没听懂|不是这个|说错了/.test(text))return 'correct_waiting_intent';
 return null;
}
const system=`你是 Migo-动作agent 的大语言模型对话助手。这一轮是关于交流方式、未来需求或当前理解的普通聊天，不是制作动作。依据当前问题和最近对话回答，不调用工具，不输出MotionSpec、动作配方或已验证方案，不续作历史动作。
路由future_request表示用户问“稍后发来的描述能否帮忙整理”，不是要求现在重做旧方案。能处理不规范的中文描述：先理解意图，补齐可用默认值并明确说明；关键歧义只询问缺失项，完成本地工具试算后才能说方案通过。不能承诺任意描述都支持、一定通过、永远不会误解。
如果本次比上次新增“粗糙、不规范”等条件，应回答这个新增条件，而非换几个字重复同一承诺。历史中的“不要重复”是表达偏好，不是本次问题本身：再次问能否整理粗糙指令时，应回答如何处理粗糙描述，而不是只说“会换不同表述”。若用户当前正在提出不要重复的反馈，回应具体反馈，后续也要遵守；不要列长篇自我保证。若用户说“你理解错了”，根据最近实际说的话纠正，不假定过去发生过未发生的错误。
input_help只解释输入方式：不要求用户懂字段，粗略想法可先讨论。但并非所有想法已有制作能力，需要匹配登记素材、确认关键歧义并实际检查。不要自行举具体素材编号、机器人姿态或运动数字示例；未收到具体需求，不保证一定能整理出可执行动作。不能把默认参数、未确认的情绪推断说成用户已经同意。
当前能力事实：${require('../backend/capability-description.cjs').summary}。默认值只有工具规定的值，不能把猜测的部位/姿态当作默认值。关键缺项才追问，已有工具默认值的可说明默认值，不要求用户逐一填所有字段。
输入中history全部是历史，最后的question才是本次唯一要回答的问题；不要只回答历史末句。回答自然直接，通常60～160字以内，必要时再展开。不要以“确保精准可用/准确执行”等措辞保证尚未收到和检查的动作。用户询问固定回复原因时，可说明旧版这类问题由固定分支直接回答，本版本此分支仅约束任务边界，文字由模型结合上下文组织。未执行检查就不能宣称已通过。只输出JSON：{"text":"回答","followups":[],"evidence_ids":[]}。`;
async function reply(text,{messages=[],model}={}){
 const kind=route(text,messages);if(!kind)return null;
 const history=messages.filter(m=>['user','assistant'].includes(m.role)&&m.status!=='pending').slice(-12).map(m=>({role:m.role,text:C.clean(m.role==='user'?m.text:m.answer?.text||m.notice||'',650)}));
 const previous=history.filter(m=>m.role==='assistant').map(m=>m.text.trim());
 const result=(body,extra={})=>({topic:'当前对话',provider:model.providerName?.(model.settings())||'阿里云百炼',text:body,followups:[],conversation_route:kind,context_note:'结合本会话最近文字回答；本条未调用动作解析、试算或生成工具。',...extra});
 try{
  const c=await model.credentials(),s=model.settings();
  const clean=v=>(model.redact||String)(C.clean(v,1000)).split(c.apiKey).join('[密钥已隐藏]');
  const input={route:kind,preferences:require('./reply-style.cjs').prefs(),history:history.map(m=>({...m,text:clean(m.text)})),question:clean(text)};
  let correction=null;
  for(let attempt=0;attempt<2;attempt++){
   const r=await model.postJSON(c.baseUrl+'/chat/completions',c.apiKey,{model:s.model||'qwen-plus',messages:[{role:'system',content:system+'\n'+require('./reply-style.cjs').instructions()},{role:'user',content:JSON.stringify({...(correction?{correction}:{}),...input})}],temperature:.4,enable_thinking:false,response_format:{type:'json_object'},max_tokens:1000,stream:false});
   if(r.status!==200)throw Error('service');const b=JSON.parse(r.text);if(b.choices?.[0]?.finish_reason!=='stop')throw Error('incomplete');const a=JSON.parse(b.choices[0].message.content);
   if(typeof a.text!=='string'||!a.text.trim()||a.text.length>1600)throw Error('invalid');
   if(require('./instruction-contract.cjs').needsPlan(a)||/已(?:完成|通过).{0,12}(?:试算|校验|检查)|已生成.{0,8}(?:文件|动作)|(?:保证|确保).{0,14}(?:通过|成功|可用|执行)|跳起来|转圈|M0[1-8]/.test(a.text)){correction='上一稿超出了本次普通问答的事实范围。不要提供具体动作示例或承诺可执行；说明可以先整理，能否制作仍由真实工具检查决定。';continue;}
   if(require('./reply-style.cjs').repeats(a.text,messages)){correction='上一稿与最近回复逐字相同。请回应本次新增条件或反馈，简短作答，不重复同一段话。';continue;}
   return result((model.redact||String)(a.text));
  }
  throw Error('repeated');
 }catch{
  require('../backend/model-budget.cjs').degraded('conversation_service_or_validation');return result(kind==='conversation_feedback'?'收到，你希望回答贴合新问题，不再机械重复。当前模型服务未能完成这轮回答，程序没有继续处理旧动作。':'可以先发来新的动作描述，包括尚未整理好的想法。当前模型服务未能完成这轮回答；收到具体需求后仍需整理并检查，不能提前保证通过。',{provider:'本地备用说明',degraded:true});
 }
}
module.exports={route,reply,feedback};
