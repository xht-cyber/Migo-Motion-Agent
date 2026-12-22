'use strict';
const IR=require('./request-ir.cjs'),V=require('./plan-version.cjs'),C=require('./runtime-v04/compiler.cjs');
const VERSION='request-ir-body-adapter-1';
function plan(ir){IR.verify(ir);const pending=[...ir.unresolved.map(x=>({kind:'unresolved',...x})),...ir.timing.map(x=>({kind:x.kind,source:x.source,reason:'B2需适配实际运动/偏移/总时长；本步不忽略后生成'}))];
 if(!['create','modify'].includes(ir.operation))IR.fail('IR_OPERATION','本轮不是动作制作或修改');
 if(!ir.content.stages.length)pending.push({kind:'design_content',reason:'已保留新设计委托与表现目标；本步尚未接通从抽象表现目标自主选择身体内容的适配器'});
 const stages=ir.content.stages.map(s=>{if(s.kind==='hold')return{id:s.id,kind:'hold',name:s.name,after_stage:s.after_stage,seconds:s.seconds.value,hold_mode:s.hold_mode,source:{kind:'system_design',reason:'需求IR中的实际到达后保持事件'}};
  const tasks=s.tasks.map(t=>{if(t.kind!=='body_target'||!['left_arm','right_arm'].includes(t.part)||!['oscillate','hold'].includes(t.motion)||!['head_side','waist_side'].includes(t.target?.region)||t.continues_task)pending.push({kind:'tool_adapter',task:t.id,source:t.source,reason:'该动作或继续关系已保留；不映射成相似的头侧/腰侧动作'});
   const side=t.part==='left_arm'?'left':'right',targetSide=t.target?.reference==='absolute'?t.target.side:side;if(t.target?.reference==='absolute'&&!targetSide)IR.fail('IR_MODEL_TARGET','绝对目标缺少明确身体侧');if(targetSide!==side)pending.push({kind:'absolute_target',task:t.id,reason:'绝对目标保持原参照，不随换边镜像；跨侧求解适配待B2'});
   if(t.motion==='hold'&&t.cycles.source.kind==='user_explicit')pending.push({kind:'counted_hold',task:t.id,reason:'静止保持不能冒充往返次数；需明确动作或时间'});
   if(t.motion==='oscillate'&&(!Number.isInteger(t.cycles.value)||t.cycles.value<1||t.cycles.value>6))IR.fail('IR_REQUIREMENT_CONFLICT','往返次数必须为1至6');
   return{id:t.id,kind:t.motion==='oscillate'?'oscillate_region':'near_region',part:t.part,hand:side+'_hand',region:(targetSide||side)+'_'+(t.target?.region==='head_side'?'head_side':'waist_side'),...(t.motion==='oscillate'?{cycles:t.cycles.value,amplitude_m:t.design.amplitude_m}:{}),source:{kind:'system_design',reason:'local derivation from '+ir.request_id+' / '+t.id}};
  });if(!tasks.some(t=>t.kind==='oscillate_region'))pending.push({kind:'stationary_action',stage:s.id,reason:'本步纯保持使用保持事件；无往返的身体接近动作另需适配，未假造运动'});
  const limits=ir.content.constraints.filter(c=>c.scope.all||c.scope.stage_id===s.id),fixed=limits.filter(c=>c.kind==='fixed_parts').flatMap(c=>c.parts),allowed=limits.filter(c=>c.kind==='allowed_parts');for(const c of allowed)for(const p of ['head','left_arm','right_arm'])if(!c.parts.includes(p))fixed.push(p);
  const forbidden=limits.filter(c=>c.kind==='forbidden').map(c=>c.motion);if(tasks.some(t=>fixed.includes(t.part)))IR.fail('IR_REQUIREMENT_CONFLICT','同一部位同时要求运动与固定',{stage:s.id});
  if(forbidden.some(x=>!['head_pitch_motion','mid_standby'].includes(x)))pending.push({kind:'prohibition_adapter',stage:s.id,reason:'该禁止语义尚无等价序列化审计，保留且停止生成'});
  return{id:s.id,kind:'action',name:s.name,tasks,relations:[],fixed_parts:[...new Set(fixed)],forbidden:[...new Set(forbidden.filter(f=>f==='head_pitch_motion'))],system_design:{head_adjustment:s.tasks.some(t=>t.design.head_adjustment)&&!fixed.some(p=>p.startsWith('head'))&&!forbidden.includes('head_pitch_motion')},source:{kind:'system_design',reason:'semantic-stage-to-tool-stage-1'}};
 });
 const global=ir.content.constraints.filter(c=>c.scope.all),fixed=[...new Set(global.filter(c=>c.kind==='fixed_parts').flatMap(c=>c.parts))],forbidden=[...new Set(global.filter(c=>c.kind==='forbidden').map(c=>c.motion))];
 if(!ir.content.final_return.required)pending.push({kind:'end_policy',reason:'保留用户不回位要求；当前整组回位适配器不能静默覆盖'});
 if(ir.content.stages.filter(s=>s.kind==='action').length>3||stages.reduce((n,s)=>n+(s.kind==='hold'?1:2),0)>8)pending.push({kind:'bounded_stage_limit',reason:'本工具最多3个语义动作段、8个实际编译阶段'});
 if(pending.length)IR.fail('IR_ADAPTER_PENDING','需求已记录，但当前执行适配器不能完整承接；未交付删减动作',{request_id:ir.request_id,pending});
 const high={schema:'request-body-tool-plan-1',original_input:ir.original_input,stages,relations:[],fixed_parts:fixed,forbidden:forbidden.filter(x=>['head_pitch_motion','mid_standby'].includes(x)),end_return:{seconds:ir.content.final_return.seconds.value,source:{kind:'system_design',reason:'IR final_return; original source retained in frozen IR'}},request_ir_sha256:ir.sha256,adapter:VERSION};
 if(!Number.isFinite(high.end_return.seconds)||high.end_return.seconds<.1||high.end_return.seconds>3)IR.fail('IR_REQUIREMENT_CONFLICT','回位时间超出既有0.1至3秒工具范围');return high;
}
function verify(ir,tool){const expected=plan(ir);if(V.hash(expected)!==V.hash(tool))IR.fail('IR_TOOL_DERIVATION','本地工具计划不是冻结需求的确定派生');return{pass:true,adapter:VERSION,request_ir_sha256:ir.sha256,tool_plan_sha256:V.hash(tool)};}
module.exports={VERSION,plan,verify};
