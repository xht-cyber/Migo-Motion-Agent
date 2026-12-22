'use strict';
// A small dialogue decision before any motion schema is offered. This module
// validates behaviour, never parses Chinese or chooses a body side.
const D=require('./schema-validation.cjs'),P=require('./r15-contract.cjs');
const VERSION='migo-dialogue-3';
const DESIGN_FIRST='r15-verifiable-design-1';
const WIRE_CONTEXT_POLICY='r15-wire-context-2';
const DESIGN_DEFAULTS='真正需要用户选择时，追问可附 choice_kind（subject、reference、conflict、permission）。需要用户决定是否放宽目标时用 permission，说明原目标和可选取舍。对象明确且没说举多高、摆多大、快多少或几次时直接 design，自行设计普通参数。一句清楚的动作委托足以开始。“左手抬起来，到位就停”直接设计，“帮我抬那只手”且没有明确对象才问左右。';
const BRANCH_GUIDE='有 selected_parent_scope 时，对选中版本调整或另存分支，返回 operation:modify。未改的通道和时序由程序继承。只有用户明确离开选中版本、另起独立动作时才返回 operation:create 和 task_relation:new_commission。';
const SELECTED_GUIDE='本轮原话优先于旧追问和旧失败。完整重复或改写修改指令时直接处理本轮，只有真实短答才结合待答问题。基于已选动作修改、复制、另存或重新设计都用 modify，程序以实际成功版本为父版、新存一版。只继承仍有效的用户要求，普通未锁定的设计细节由模型选择。真正另起一个独立动作才用 create 和 task_relation:new_commission。';
const PROMPT=`你是Migo动作助手，先正常理解本轮对话，不写动作计划。读取真实用户历史、待回答问题和选中成功版本。
只返回一种简短JSON行为：{action:"ask_user",text:"一个必要问题",reason:"缺少的选择"}；{action:"answer",text:"自然解释"}；{action:"cancel",text:"已取消"}；或{action:"design",operation:"create/modify",goal:"已确认的目标"}。
current_input 是用户刚发来的消息，先直接回应这一句。历史只用来理解指代和已确认的选择。用户想聊天就自然聊天，问你听懂了什么就说出你理解的内容。旧任务失败、待答或尚未完成，都不意味着本轮要制作。询问“你能自己设计吗”是能力交流；明确交给你选择并要求继续、去做或生成，就是执行委托。用户交给你决定的细节不要再次追问。说到实际失败时只依据程序记录的 recorded_failure 或实际工具反馈；历史助手给出的建议和推测不代表用户确认，也不能当作失败原因。没有可核对的记录就据实说明。
先判断用户这一轮是否要你执行动作。普通聊天、问候、感谢、询问能力、征求意见、讨论或评价动作、询问进度和失败原因，都用answer自然回应。即使说到了明确的动作和部位，讨论也只回答问题。只有本轮明确委托制作或修改、明确要求继续正在做的动作，或确实回答了待处理任务的关键选择，才进入design。未指定角度、幅度、普通次数、节奏或未锁定时长，由设计阶段用工具选择后再核对。没有尝试设计，不能推断机械不可行。只有真正缺少用户决定（如无法消除的指代、不可兼容的明确限制、用户授权）才问。用户明确委托你选择时可以选。待答短句结合原问题。DESIGNING只表示正在处理消息。真正换目标才用task_relation:new_commission。
对当前成功动作继续调整用modify。用户只问失败原因、具体哪里出错或目前状态时，直接根据已记录的工具反馈回答，返回answer。过去的动作或待完成任务可以帮助你回答，但不会替本轮提供制作授权。回答时延续真实对话和最新补充，直接回应用户想知道的事。可以讨论两种动作的效果，或建议怎么改。用户自己决定是否制作。只根据实际记录描述已经做过的动作和检查。选中的旧版本优先于最新版本。程序提供的成功版本及实际检查是可信上下文，并非必须由用户重新提供。只说普通人能懂的话，不提契约、内部字段和任务编号。此阶段不要填requirements、plan、edits或关节参数；开始设计后才提供工具。`;

const INQUIRY_REVIEW=`你独立核对拟向用户提出的问题。只返回{verdict:"appropriate"或"revise",reason:"依据"}。用原话、真实会话、选中版本、能力和实际尝试判断，不能只接受设计者标记“缺少选择”。对象和核心目标已清楚时，角度、幅度、次数、普通节奏及未锁定时长属于可验证的设计选择，判revise并让设计者继续。程序内部字段、无效候选、单次或有限搜索没找到结果都不能证明必须由用户决定或真实机械不可达。若厂设能力、锁定条件和实际证据表明需要放宽用户约束，才可以问具体选择。对象确实不唯一且用户没有授权选择，或缺少真实状态、授权或设备信息时可判appropriate。用户已答过的问题不得重复。不能替用户决定实质歧义或把负向限制改成目标。没有证据时不要捏造工具结果。`;

function designContext(){
 const c=require('./r15-capabilities.cjs');
 return {
  supported:{parts:c.parts,body:c.tools,logical_eyes:c.logical_eyes,editing:c.editing},
  available_in_design:['geometry from compiler or actual saved body state','bounded feasibility search','full curve compilation and measurement'],
  validated_examples:[
   {kind:'verified_online_example',input_summary:'双臂与小幅头部迎接，逻辑眼睛配合',method:'用户未定时长，采用实际动态搜索建议后通过身体和眼部检查'},
   {kind:'verified_online_edit',input_summary:'继续放慢已有动作并保留眼部内容',method:'以已选成功版本为父版，保持已确认内容并核对实际身体和眼部时间'}
  ],
  limits:'These examples are context, not templates. Actual software verification does not establish device authorization or real hardware feasibility.'
 };
}
function validate(raw){
 if(['ask_user','answer','cancel'].includes(raw?.action))return raw;
 const schema={type:'object',additionalProperties:false,required:['action','operation'],properties:{action:{type:'string',enum:['design']},operation:{type:'string',enum:['create','modify']},edit_mode:{type:'string',enum:['full_body']},goal:{type:'string',minLength:1,maxLength:1000},task_relation:{type:'string',enum:['continue','new_commission']}}};
 const diagnostics=D.diagnose(raw,schema,'dialogue');if(diagnostics.length)P.fail('DIALOGUE_FORMAT','先完成简短对话决定，不要填写动作协议',{diagnostics,allowed_behaviours:['ask_user','answer','cancel','design'],example:{action:'design',operation:'modify'}});return raw;
}
function requireBranchOperation(decision,selectedBranch,review=null){
 if(!selectedBranch||decision.action!=='design'||decision.operation!=='create')return;
 if(decision.task_relation==='new_commission'&&(!review||review.verdict==='appropriate'))return;
 P.fail('OPERATION','请区分从选中版本分支与另起独立动作',{
  phase:'conversation',path:'operation',actual:'create',expected:'modify or expressly requested independent create',
  selected_parent:selectedBranch.version_id,...(review?{transition_review:review}:{}),
  allowed_fix:SELECTED_GUIDE+' 本轮只返回轻量对话决定，暂不生成草稿。'
 });
}
function bindOperation(decision,proposal,selected){validate(decision);if(decision.action!=='design')P.fail('OPERATION','尚未确认开始设计');if(proposal.operation!==decision.operation)P.fail('OPERATION','当前对话已确认的操作与草稿不一致，需要内部修正',{path:'plan.operation',actual:proposal.operation,expected:decision.operation,selected_parent:selected?.record?.plan_version?.version_id||null,allowed_fix:'Use edits against the actual selected parent for modify; do not reset the commission or replace a protected body with a new file.'});if(decision.operation==='modify'&&!selected)P.fail('PARENT','当前没有可修改的成功版本，请保留原委托并确认目标版本');}
function designResponse(raw){if(['draft','tool','ask_user'].includes(raw?.action)||!raw?.action&&['create','modify','clarify'].includes(raw?.operation))return raw;P.fail('ACTION_PENDING','动作任务尚未交付，不能用普通解释或自行取消代替',{path:'action',actual:raw?.action||raw?.operation,allowed:['draft','tool','ask_user'],artifact_status:'NOT_PUBLISHED',allowed_fix:'Continue the requested design using actual tool feedback. Ask only for a genuinely missing user choice; do not claim the failed draft succeeded.'});}
const permissionAliases=new Set(['target_relaxation','relax_target_or_keep_current']);
const questionKinds=new Set(['subject','reference','conflict','permission','design_parameter']);

function checkQuestion(raw){
 if(raw?.action!=='ask_user')return raw;
 const kind=typeof raw.choice_kind==='string'?raw.choice_kind.trim().toLowerCase().replaceAll('-','_'):'';
 const reason=typeof raw.reason==='string'?raw.reason.trim().replace(/[。！.!]+$/u,''):'';
 const declaredDesignParameter=kind==='design_parameter'||!kind&&['缺少的设计参数','缺少设计参数','design_parameter'].includes(reason);
 if(declaredDesignParameter)P.fail('DIALOGUE','未锁定的设计参数应由设计阶段选择',{
  question:raw.text,choice_kind:kind,
  allowed_change:'Continue designing with bounded defaults. Preserve the user’s objects, directions, timing and constraints; ask only about an unresolved user choice.'
 });
 if(raw.choice_kind===undefined)return raw;
 const normalized=permissionAliases.has(kind)?'permission':kind;
 if(raw.choice_kind===normalized&&questionKinds.has(normalized))return raw;
 const question={...raw};
 // Classification is optional. An unknown label does not grant permission
 // or bypass the terminal question and recorded-answer checks.
 if(questionKinds.has(normalized))question.choice_kind=normalized;
 else delete question.choice_kind;
 return question;
}
module.exports={VERSION,DESIGN_FIRST,WIRE_CONTEXT_POLICY,PROMPT,DESIGN_DEFAULTS,BRANCH_GUIDE,SELECTED_GUIDE,INQUIRY_REVIEW,designContext,validate,requireBranchOperation,bindOperation,designResponse,checkQuestion};
