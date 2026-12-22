'use strict';
// Versioned model contract. Read-only diagnostics; no null removal or plan rewriting.
const D=require('./body-protocol.cjs'),IR=require('./request-ir.cjs');
const VERSION='orchestration-model-contract-2';
const instructions=[
 '输出规则版本：'+VERSION+'。仅输出共享schema允许的JSON；没有实际内容的可选字段必须省略，不能填null。只有声明明确允许null的base_version可为null；question仅在澄清时填字符串，design_delegation仅在有真实创作委托时填原文来源对象。',
 'source.quote必须是用户原话中的真实连续片段，不能编造或为了填字段而引用无关全文。source.start是原始输入JavaScript字符串的字符位置（UTF-16索引），不是毫秒、秒数或动作时间；唯一quote可省略start，由本地定位。重复quote必须给正确位置。',
 'cycles及seconds等用户数值字段只有原话明确给出对应数值和单位才填写；没有说次数/回位时长时省略，未锁定设计由本地有界策略确定并记录system_design，不得把自行选择的1次、0秒等写成user_explicit。次数是次/遍，运动持续、停留、偏移、整组时长分别使用秒及对应kind。',
 '任务参与某个部位并不等于只许该部位运动。fixed_parts、allowed_parts、forbidden、protect不是默认模板；只有原文明确固定/只动/禁止/不变等要求才填，并保持其局部或全局范围。空constraints合法，不能借限制关闭求解器必要的配合。',
 '并行任务放在同一个语义action阶段。一个部位开始、另一个延迟加入且原部位继续运动，仍是同一段中的两个任务，用event_offset绑定加入，用movement_duration表达从加入起继续运动的时间；不能将同一连续运动拆成重新起步的顺序完整动作，不得用静止补足持续运动。',
 '最终一起回位用final_return表达，由本地根据实际末态统一回位；不是一个目标other的hold任务，不额外添加回位阶段或原文没有的回位秒数。语义阶段编号不是内部接近/往返/回位编号。',
 'autonomous仅用于原话明确委托设计新动作内容，保留design_delegation来源，并提出真实高层动作与参与部位；明确的摆手/叉腰任务直接写steps，不要再额外复制到autonomous。不能只输出catalog建议或情绪标签。',
 '修复时一次纠正diagnostics中全部已确认错误；warnings也应检查。保持原话、操作、选定父版本、全部要求及有依据限制。不能通过删除用户要求、改单位或把create改modify来修复。'
].join('\n');
function diagnose(input,answer,schema){
 const structural=D.diagnose(answer,schema),errors=structural.map(x=>({code:'BODY_PLAN_INVALID',...x})),warnings=[],add=(code,path,message,extra={})=>{if(errors.length<64)errors.push({code,path,message,...extra});};
 const span=(s,at)=>{if(!s||typeof s.quote!=='string')return null;try{const actual=IR.span(s,input);if(s.start!==undefined&&s.start!==actual.start)warnings.push({code:'IR_SOURCE_POSITION_CORRECTED',path:at+'.start',received:s.start,actual:actual.start,quote:s.quote,basis:'unique exact quote; original reply is retained'});return actual;}catch(e){add(e.code,at,e.message,{source:s});return null;}};
 const seen=new Set();function walk(v,at){if(!v||typeof v!=='object')return;if(Array.isArray(v)){v.forEach((x,i)=>walk(x,at+'.'+i));return;}if(typeof v.quote==='string'){span(v,at);return;}if(Number.isFinite(v.value)&&v.source&&/\.(?:cycles|seconds)$/.test(at)){const s=span(v.source,at+'.source'),unit=at.endsWith('.cycles')?'cycles':'seconds';if(s){const nums=[...s.quote.matchAll(/([零一二两三四五六七八九十百半]+|\d+(?:\.\d+)?)\s*(次|遍|秒)/g)];if(nums.length!==1||IR.number(nums[0][1])!==v.value||(nums[0][2]==='秒'?'seconds':'cycles')!==unit)add('IR_MODEL_UNIT',at,'数值必须有同值同单位的明确原话；系统设计值不得伪装成用户指定',{actual_value:v.value,unit,quote:s.quote});}}
  for(const [k,x]of Object.entries(v))walk(x,at+'.'+k);
 }
 walk(answer,'plan');
 const q=answer?.request;if(!q||typeof q!=='object'||Array.isArray(q))return{version:VERSION,errors,warnings,structural_errors:structural.length};
 for(const [i,c]of (Array.isArray(q.constraints)?q.constraints:[]).entries()){if(!c||typeof c!=='object')continue;const s=c.source?.quote;if(typeof s!=='string')continue;const at='plan.request.constraints.'+i;
  const expressions={allowed_parts:/只|仅/,fixed_parts:/不动|固定|禁止.*动|不要.*动/,forbidden:/不要|禁止|不许|别/,protect:/不变|照旧|保留|不改/};if(expressions[c.kind]&&!expressions[c.kind].test(s))add('IR_MODEL_RESTRICTION',at,'模型添加的硬约束缺少相应原话依据',{actual:c,allowed_basis:'用户明确要求或所选父版本已确认继承，系统偏好不是硬约束'});
  const ordinal=s.match(/第([一二两三四五\d]+)段/);if(ordinal&&IR.number(ordinal[1])!==c.scope?.stage_ordinal)add('IR_MODEL_SCOPE',at+'.scope','局部要求不能扩大为全局或其他阶段',{quote:s,actual:c.scope});
 }
 const steps=Array.isArray(q.steps)?q.steps:[];for(const [i,s]of steps.entries()){for(const [j,t]of (Array.isArray(s?.tasks)?s.tasks:[]).entries()){if(!t||typeof t!=='object')continue;const at='plan.request.steps.'+i+'.tasks.'+j;
  if(t.kind!=='body_target'&&t.goal)add('IR_MODEL_TARGET',at+'.goal','素材/挥手任务不能混入未承接的身体目标字段');
  if(t.motion==='hold'&&t.cycles)add('IR_MODEL_MOTION',at+'.cycles','静止保持不能承载未执行的往返次数');
  if(t.kind==='body_target'&&t.goal?.region==='other'&&/回(?:到)?待机|恢复待机|回位/.test(t.source?.quote||''))add('ORCH_MODEL_RETURN',at,'最终回位应使用final_return，不能伪装为未知目标的保持任务');
  if(t.continue_from_ordinal&&i>0&&/继续/.test(t.source?.quote||''))add('ORCH_MODEL_CONTINUITY',at,'持续运动的延迟加入应在同一语义阶段编排，不能拆成停稳后重启',{continuation_from:t.continue_from_ordinal});
 }}
 if(answer.autonomous&&!q.design_delegation)add('ORCH_MODEL_DESIGN','plan.autonomous','有明确设计委托才可新增自主动作内容；普通明确任务应使用steps');
 if(answer.design_source&&typeof answer.design_source.quote==='string'&&!/节奏|幅度|快|慢|轻快|开心|疑惑/.test(answer.design_source.quote))add('ORCH_MODEL_DESIGN','plan.design_source','风格设计来源没有对应的幅度、节奏或风格原话');
 // Keep warnings bounded too; a repeated source object need not flood the repair.
 const distinct=warnings.filter(w=>{const key=JSON.stringify(w);if(seen.has(key))return false;seen.add(key);return true;}).slice(0,32);
 return{version:VERSION,errors,warnings:distinct,structural_errors:structural.length};
}
function assertCandidate(input,answer,schema){const r=diagnose(input,answer,schema);if(r.errors.length){const first=r.errors[0],code=r.structural_errors?'BODY_PLAN_INVALID':first.code;throw Object.assign(Error('结构化规划尚有'+r.errors.length+'项需纠正：'+r.errors.map(x=>x.path).slice(0,6).join('、')),{code,details:{...first,diagnostic_version:VERSION,diagnostics:r.errors,warnings:r.warnings,phase:r.structural_errors?'structure_and_safe_semantic_precheck':'semantic_precheck',remaining_checks:'最终RequestIR、工具、数值及曲线检查仍必须执行；未据此认定求解失败'}});}return r;}
module.exports={VERSION,instructions,diagnose,assertCandidate};
