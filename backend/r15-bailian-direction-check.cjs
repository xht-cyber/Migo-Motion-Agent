'use strict';

const fail=(code,message,details)=>require('./r15-contract.cjs').fail(code,message,details);
const signs={negative:-1,neutral:0,positive:1};

function explicitFirstHeadDirection(text){
 if(typeof text!=='string')return null;
 const motions=[];
 for(const clause of text.split(/[。！？!?；;，,\n]/u)){
  if(/不|别|避免|假如|如果|或者|还是|而不是/u.test(clause))continue;
  const roll=clause.match(/(?:头部?|脑袋)(?:先|再|稍|稍微|轻轻|微微|慢慢|自然|往|向|朝|机器人自己的|\s)*([左右])(?:边|侧|一点|一些)?(?:歪|侧倾)/u);
  if(roll)motions.push({axis:'roll',joint_sign:roll[1]==='右'?-1:1,word:roll[1]+'歪',quote:roll[0]});
  const pitch=clause.match(/(?:头部?|脑袋)(?:先|再|稍|稍微|轻轻|微微|慢慢|自然|向上|往上|\s)*(抬起|抬高|上仰|仰起)|(?:先|再|稍|稍微|轻轻|微微|慢慢)?(抬头|仰头|低头)/u);
  if(pitch)motions.push({axis:'pitch',joint_sign:pitch[0].includes('低')?1:-1,word:pitch[0].includes('低')?'低头':'抬头',quote:pitch[0]});
 }
 return motions.length===1?motions[0]:null;
}

function bind(draft,table,text,log,{parts,subjects}){
 const moves=table.entries.filter(t=>t.tool==='move'&&t.part==='head'&&!t.round_trip);
 const explicit=explicitFirstHeadDirection(text),t=moves[0],requirements=draft.intent.requirements;
 for(const r of requirements.slice()){
  const endpoint=r.endpoint;
  if(r.origin!=='user_explicit'||r.predicate!=='arrival_target'||endpoint?.kind!=='direction'||
     !['outward','inward'].includes(endpoint.direction)||endpoint.event&&endpoint.event!=='arrival'||r.tasks?.length!==1||
     !parts(r.parts).length||!parts(r.parts).every(p=>p.endsWith('_arm')))continue;
  const subjectsMatching=table.entries.filter(t=>t.name===r.tasks[0]&&t.tool==='move'&&!t.round_trip&&
   parts(r.parts).every(p=>subjects(t).includes(p)));
  if(subjectsMatching.length!==1)continue;
  const existing=requirements.find(x=>x.predicate==='direction'&&x.direction===endpoint.direction&&x.tasks?.length===1&&
   x.tasks[0]===r.tasks[0]&&parts(r.parts).every(p=>parts(x.parts).includes(p)));
  if(existing)continue;
  const proof={origin:r.origin,parts:r.parts,tasks:r.tasks,predicate:'direction',direction:endpoint.direction};
  if(r.quote!==undefined)proof.quote=r.quote;
  if(r.source_turn_id!==undefined)proof.source_turn_id=r.source_turn_id;
  requirements.push(proof);
  log.push({rule:'bailian-physical-arm-direction-needs-departure-1',task:r.tasks[0],direction:endpoint.direction,semantic_change:false});
 }
 if(!explicit||!t||moves.slice(1).some(m=>m.pose?.[explicit.axis]&&Math.sign(m.pose[explicit.axis])===explicit.joint_sign))return;
 const {axis,joint_sign,word,quote}=explicit;
 const angleAxis=axis==='roll'?'roll':'elevation',physicalSign=axis==='roll'?joint_sign:-joint_sign;
 const physicalWord=physicalSign<0?'negative':'positive';
 const proposals=requirements.filter(r=>r.parts?.length===1&&r.parts[0]==='head'&&r.tasks?.includes(t.name));
 const declared=proposals.find(r=>r.endpoint?.kind==='angle_direction'&&r.endpoint.axes?.[angleAxis]!==undefined);
 const value=t.pose?.[axis];
 if(Number.isFinite(value)&&Math.sign(value)!==joint_sign||declared&&signs[declared.endpoint.axes[angleAxis]]!==physicalSign)
  fail('DESIGN','头部方向与本轮明确要求相反或没有运动',{diagnostics:[{
   path:'plan.tasks.'+draft.plan.tasks.indexOf(t)+'.pose.'+axis,task_name:t.name,part:'head',actual_value:value??null,
   quote,expected:{motion:word,axis,sign:joint_sign,measurement_axis:angleAxis,measurement_direction:physicalWord},
   declared:declared?.endpoint??null,
   allowed_fix:'Keep the original head direction, time and the other tracks. Pick a nonzero value with the given sign and use the corresponding measured target.'
  }]});
 if(declared||!Number.isFinite(value))return;
 const requirement={origin:'user_explicit',quote,predicate:'arrival_target',parts:['head'],tasks:[t.name],
  endpoint:{kind:'angle_direction',axes:{[angleAxis]:physicalWord}}};
 requirements.push(requirement);
 log.push({rule:'bailian-verified-direct-head-direction-1',task:t.name,source:quote,requirement,semantic_change:false});
}

const GUIDANCE=[
 '只返回一个 JSON 对象。明确的新动作直接交 {"action":"draft","task_relation":"new_commission","intent":{"requirements":[]},"plan":{"operation":"create","tasks":[],"end":"standby"}}。用户在交流时用 answer/text；只有关键选择缺失才用 ask_user/text/reason。可用 design/modify 进入已有成功版的修改。',
 '每项要求写 origin:"user_explicit"、predicate、parts 与必要的 tasks。用且仅用以下工作词汇表达常规动作，勿自造键。',
 '风格 design_intent/label；手臂实际动作方向 direction/direction；到位 arrival_target/endpoint；视线 eye_direction/direction；眨眼 blink_count/value/unit:"count"；眼睑 eyelid_level/value/unit:"normalized"；笑眼 smile_level/value/unit:"normalized"；静止 stationary；停留 hold/value/unit:"seconds"；启动 starts_at/tasks；共同回位 return_together/parts/scope.from。其他明确角度、持续运动或禁区按 action_contract/tool 说明表达，不凭空增加要求。未指定的次数、幅度和普通时间由你设计。',
 '身体任务 {name,part,tool:"move",pose,duration_s,hold_s,start}。part 只用 arms、left_arm、right_arm、head。手臂 pose 只有 upper/lower；向外时也可直接写 direction:"outward" 代替 pose，并关联同名任务的 direction 要求，程序用真实起姿求解左右臂。头部坐标固定。向右歪用 roll:-0.3 和 endpoint:{kind:"angle_direction",axes:{roll:"negative"}}；向左歪 roll 为正。抬头用 pitch:-0.2，抬头的到位要求用 endpoint:{kind:"direction",direction:"up"}；低头 pitch 为正。转头 yaw 左正右负。用用户明确的物理方向，绝不能用画面方向。',
 '眼部任务也能写在 tasks，每个 name 只定义一次。用 kind:"gaze"/"blink"/"eyelid"/"smile"，side:"left"/"right"/"both"。gaze 用 direction，blink 用 cycles，眼睑或笑眼用 level；眼睑 0 闭、0.5 半睁、1 睁。眼部起时 at:{task:"真实任务名",event:"arrival"}；身体用 start:{after:"真实任务名",event:"arrival"}。眨完用 motion_end。到位后的停留写 hold_s；若多部位要等最后到位，用最后到位的实际任务作为保持起点，并核对整段。',
 '共同回位只写 intent.requirements 中一条 {origin:"user_explicit",predicate:"return_together",parts:[参与的部位],scope:{kind:"interval",from:{task:"拥有 hold_s 的真实动作",event:"hold_end"}}}，程序安排各部位同时回待机。不要另造 plan.return_together、伪站姿或虚构事件。只回待机共享开始时刻，无需统一回位结束时刻。若某部位不动，用 stationary 并省略它的动作。'
].join('\n');

const example={action:'draft',task_relation:'new_commission',plan:{operation:'create',end:'standby',
 tasks:[{name:'turn',part:'head',tool:'move',pose:{yaw:.3},duration_s:.8,start:{after:'blink',event:'motion_end'}}],
 eyes:[{name:'blink',kind:'blink',side:'left',cycles:1},{name:'look',kind:'gaze',side:'right',
  direction:'left_down',move_s:.35,hold_s:.4,at:{task:'turn',event:'arrival'}}]},
 intent:{requirements:[
  {origin:'user_explicit',predicate:'blink_count',parts:['left_eye'],tasks:['blink'],value:1,unit:'count'},
  {origin:'user_explicit',predicate:'arrival_target',parts:['head'],tasks:['turn'],endpoint:{kind:'angle_direction',axes:{heading:'positive'}}},
  {origin:'user_explicit',predicate:'eye_direction',parts:['right_eye'],tasks:['look'],direction:'left_down'},
  {origin:'user_explicit',predicate:'hold',parts:['right_eye'],tasks:['look'],value:.4,unit:'seconds'},
  {origin:'user_explicit',predicate:'return_together',parts:['head','right_eye'],scope:{kind:'interval',from:{task:'look',event:'hold_end'}}}
 ]}};

function typedPrompt(feedback){
 return [
  '你是Migo动作助手。按用户原话设计并交付动作。只输出 JSON 对象。明确委托直接返回 action:"draft"，附 plan.operation:"create"、plan.tasks、plan.eyes、intent.requirements；不要再问是否开始。讨论用 answer/text，只有关键歧义才用 ask_user/text/reason。确实需要查工具时用 tool/name/arguments。',
  '遵循以下例子的结构，不照抄动作。身体只放 tasks，眼部只放 eyes，任务名唯一。每个眼部事件有 kind、side；不要给眼部填 part 或 tool。眨眼用整数 cycles；视线 direction 用 center/left/right/up/down/left_up/right_up/left_down/right_down 字符串；眼睑和笑眼用 eyelid/smile、level（0闭、0.5半睁、1睁）。',
  '身体继续用 head/left_arm/right_arm/arms 和 tool。游戏角色自己的左右为准。抬头用负 pitch，右歪用负 roll，右转用负 yaw。臂的归一化轴只有 upper、lower；方向明确时可以给 move/direction:"outward" 和对应 direction 要求，由程序从真实起姿求解。不要把方向词填进 pose。',
  '首段起于 0 可省略启动字段。后续用真实任务名和 motion_end、arrival、hold_end 连接；眼睛用 at:{task,event}，身体用 start:{after,event}。两件事要一起开始就引用同一个事件。要等多个动作都到位再停，使用最后一个到位的动作作为时钟，写 hold_s。共同回位只写一条 return_together 指向同一 hold_end，不另写回位段。',
  'intent.requirements 只写原话明确要求。predicate 必须用协议名称，不能把动作描述拼成新名称。允许 blink_count、eye_direction、eyelid_level、smile_level、moves、direction、arrival_target、hold、stationary、before、parallel、return_together、final_state，其他明确约束从 action_contract 取名。用户没指定幅度、次数、速度时自行设计，只写进动作任务，不写成用户要求。先后关系由计划事件表达，禁止事项仍必须登记。',
  '一个完整的不同场景示例：'+JSON.stringify(example),
  ...(feedback?['按反馈的具体路径修正。动作轨道、字段名称和谓词都必须采用上面的格式。保留已确认的原话、时间和部位。']:[])
 ].join('\n');
}

module.exports={bind,explicitFirstHeadDirection,GUIDANCE,typedPrompt};

