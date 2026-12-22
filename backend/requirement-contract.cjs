'use strict';
// Shared, immutable request ledger. No model-supplied quote becomes user evidence.
const crypto=require('crypto'),D=require('./runtime-v03/check-spec.cjs'),C=require('./request-coverage.cjs');
const clone=x=>structuredClone(x),hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const n=s=>require('./motion-semantics.cjs').number(s);
const atoms=['head_yaw','head_pitch','head_roll','head_lift','left_arm','right_arm'];
function selected(t){const out=[];if(/头部|头(?!次)|head\b/.test(t))out.push(...atoms.slice(0,4));else for(const [p,re]of [['head_yaw',/转头|左右转/],['head_pitch',/俯仰|点头/],['head_roll',/歪头/],['head_lift',/升降/]])if(re.test(t))out.push(p);if(/双手|双臂|两只手|两条手臂|arms\b/.test(t))out.push('left_arm','right_arm');else{if(/左手|左臂|left_arm/.test(t))out.push('left_arm');if(/右手|右臂|right_arm/.test(t))out.push('right_arm');}return [...new Set(out)];}
function localIntent(t){
 if(/^(?:请问)?你(?:能不能|能否|会不会|可以).{0,30}(?:设计|生成|制作)/.test(t))return 'explain';
 if(/指令|规范|格式/.test(t)&&!/(?:动作|机器人|欢迎|挥手|挥摆|点头|转头|歪头|M0[1-8]|W_LEFT|W_RIGHT)/.test(t))return null;
 if(/(?:先|暂时|这次)?(?:不要|别|不用|不)(?:再)?(?:帮我)?(?:生成|制作|做|设计)|先别生成|先不要制作/.test(t)||/讨论.{0,20}可能性/.test(t))return 'explain';
 if(/(?:你|当前|系统).{0,18}(?:能否|能不能|能|可以|支持).{0,30}(?:设计|生成|制作).{0,12}(?:吗|么|？|\?)|(?:假如|如果|之后|稍后|接下来).{0,65}(?:指令|描述|给你)|(?:能不能|能否).{0,30}设计动作/.test(t))return 'explain';
 if(/(?:取消|停止)(?:当前|这个|刚才)?(?:任务|制作|生成)/.test(t))return 'cancel';
 if(/^(?:请|帮我|给我|你帮我|请你|自主|自行)*\s*(?:设计|制作|生成|做个|做一|来个|来一)|让机器人.+(?:回应|动作|表现)|(?:请|帮我).{0,5}设计/.test(t))return 'new';
 if(require('./motion-semantics.cjs').controlled(t)&&!/[？?]|(?:吗|么)[。！!]?$/u.test(t))return 'new';
 if(!/[？?]|(?:吗|么)[。！!]?$/u.test(t)&&!/(?:为什么|如何|解释|是什么)/.test(t)&&(C.mentions(t).length||/^(?:只(?:动|用)|仅(?:动|用)|挥挥[左右]手|欢迎动作|点[一二两三四五六\d]+下头)/.test(t)))return 'new';
 return null;
}
function delegated(t){return localIntent(t)!=='explain'&&(/设计|自主|自行|你定|你决定|你来|帮我安排/.test(t)||!C.mentions(t).length&&/动作|回应|表现/.test(t));}
function create(input,{intent=localIntent(input)||'new',task_id=null,plan_version_id=null,initial_pose_id='P_STANDBY'}={}){
 if(typeof input!=='string'||!input.trim()||input.length>1000)throw Error('需求需为1～1000字');
 const constraints=[],styles=[],goals=[],add=(kind,value,quote)=>constraints.push({id:'r'+(constraints.length+1),kind,...value,source:{kind:'user_explicit',quote,start:input.indexOf(quote)}});
 const clauses=input.split(/[，,；;。\n]/).filter(Boolean);
 for(const clause of clauses){
  if(/只(?:动|用)|仅(?:动|用)|仅限/.test(clause)){const p=selected(clause);if(p.length)add('allowed_parts',{parts:p},clause);}
  if(/不要动|别动|保持不动|都不动|不动|保持待机/.test(clause)){const p=selected(clause);if(p.length)add('fixed_parts',{parts:p},clause);}
  for(const m of clause.matchAll(/(?:不要|不做|别|禁止|不许|不准)(?:再)?(?:做|出现|加入)?(点头|挥手|挥摆|摇头|转头|歪头|跳跃|跳起来)/g))add('forbidden_motion',{motion:/挥/.test(m[1])?'wave':/点头/.test(m[1])?'nod':/摇头|转头/.test(m[1])?'yaw':/歪头/.test(m[1])?'roll':'jump'},m[0]);
 }
 // A negation spanning a comma is deliberately not inferred; unsupported
 // hard clauses remain visible and block, rather than being silently ignored.
 for(const m of input.matchAll(/(?:不要|禁止|不许|不准)([^，,；;。\n]+)/g))if(!/点头|挥手|挥摆|摇头|转头|歪头|跳/.test(m[1])&&!/^(?:再)?(?:动|生成|制作|设计)/.test(m[1]))add('unresolved_prohibition',{description:m[0]},m[0]);
 for(const m of input.matchAll(/(?:整个动作|完整动作|全程|总共|总时长|总共用时|总计|动作总时长)\s*(?:为|是|用时)?\s*([零一二两三四五六七八九十]+(?:点[零一二三四五六七八九]+)?|半|\d+(?:\.\d+)?)\s*秒/g))add('total_duration',{seconds:n(m[1]),tolerance_s:.001},m[0]);
 for(const [field,re]of [['amplitude',/幅度\s*(?:保持|调到|调为|为|设为|缩小到|放大到)?\s*(\d+(?:\.\d+)?)\s*(倍|%|％)?/g],['tempo',/(?:节奏|速度)\s*(?:保持|调到|调为|为|设为|加快到|放慢到)?\s*(\d+(?:\.\d+)?)\s*倍/g],['repeat',/重复\s*([一二两三四]|\d+)\s*(?:组|遍)/g]])for(const m of input.matchAll(re)){
  const prefix=input.slice(0,m.index).split(/[；;。\n]/).at(-1),tail=prefix.split(/[，,]/).at(-1),p=selected(tail).length?selected(tail):selected(/新轨迹|关键姿态/.test(input)?prefix.split(/[，,]/).filter(c=>selected(c).length).at(-1)||prefix:prefix),v=n(m[1])/(field==='amplitude'&&['%','％'].includes(m[2])?100:1);
  const stage=prefix.match(/第([一二两三四五六]|\d+)阶段/);add('numeric',{field,value:v,parts:p,stage:stage?n(stage[1])-1:null},input.slice(m.index-prefix.length,m.index+m[0].length));
 }
 for(const m of input.matchAll(/(入口连接|进入连接|衔接时间|连接时长|收稳时长|到位后保持(?:至少)?)\s*([一二两三四五六半]|\d+(?:\.\d+)?)\s*秒/g)){
  if(/保持/.test(m[1])&&require('./motion-semantics.cjs').controlled(input))continue;
  const prefix=input.slice(0,m.index).split(/[；;。\n]/).at(-1),p=selected(prefix),stage=prefix.match(/第([一二两三四五六]|\d+)阶段/),field=/收稳/.test(m[1])?'hold.settle_s':/保持/.test(m[1])?'hold.minimum_s':'entry.duration_s';add('timing',{field,value:n(m[2]),parts:p,stage:stage?n(stage[1])-1:null},input.slice(m.index-prefix.length,m.index+m[0].length));
 }
 for(const m of input.matchAll(/(?:最后|最终)(?:统一)?(?:回到|回|恢复到)(?:统一)?待机[^。；;\n]{0,15}?(?:连接|用时|时长|过渡)\s*([一二两三四五六半]|\d+(?:\.\d+)?)\s*秒/g))add('end_transition',{seconds:n(m[1])},m[0]);
 for(const m of C.mentions(input))add('required_motion',{motion:m.family,source_id:m.id,parts:m.family==='wave'?(m.both?['left_arm','right_arm']:m.id?[/LEFT/.test(m.id)?'left_arm':'right_arm']:[]):[]},m.word);
 for(const m of input.matchAll(/(?:点|点头)\s*([一二两三四五六]|\d+)\s*(?:下|次)(?:头)?/g))add('gesture_count',{motion:'nod',count:n(m[1])},m[0]);
 for(const m of input.matchAll(/跳起来|跳跃|腾空|跑步/g))add('unsupported_body',{motion:m[0]},m[0]);
 for(const m of input.matchAll(/期待|温柔|克制|怯生生|放松|开心|兴奋|小朋友|礼物|欢迎|打招呼|害羞|困惑/g))styles.push({value:m[0],source:{kind:'user_explicit',quote:m[0],start:m.index}});
 const newGoal=input.match(/新轨迹|自定义.{0,10}(?:目标|姿态)|关键姿态|move_to|waypoints/);if(newGoal&&intent!=='explain')add('generated_content',{required:true},newGoal[0]);
 for(const event of require('./motion-semantics.cjs').extract(input)){const {kind,quote,start,...value}=event;add(kind,value,quote);constraints.at(-1).source.start=start;}
 for(const point of require('./trajectory-requirements.cjs').extract(input)){const {kind,quote,...value}=point;add(kind,value,quote);}
 goals.push({value:input,source:{kind:'user_explicit',quote:input,start:0}});
 const payload={schema_version:'requirement-contract-1',original_input:input,intent,goals,styles,constraints,autonomy:{delegated:delegated(input),unlocked:['source_selection','part_selection','amplitude','tempo','repeat','connections','duration'].filter(k=>!constraints.some(r=>r.kind==='numeric'&&r.field===k||k==='duration'&&r.kind==='total_duration')),rule:'用户明确约束优先；默认是起点；系统选择与编译修复分别记录'},initial_pose_id,task_id,plan_version_id};
 return {...payload,contract_id:hash(payload)};
}
function verify(r){if(r?.schema_version==='request-ir-contract-1')return require('./request-ir-contract.cjs').verify(r);const {contract_id,...p}=r||{};if(require('./runtime-v03/schema-check.cjs').errors(r,require('./requirement-contract.schema.json')).length)throw Object.assign(Error('需求账本字段不符合Schema'),{code:'REQUIREMENT_SCHEMA'});if(contract_id!==hash(p))throw Object.assign(Error('需求账本身份已变化'),{code:'REQUIREMENT_IDENTITY'});for(const c of r.constraints)if(c.source.kind!=='user_explicit'||r.original_input.slice(c.source.start,c.source.start+c.source.quote.length)!==c.source.quote)throw Error('需求来源不是原文');for(const c of r.constraints.filter(c=>c.kind==='motion_event'&&c.hold))if(r.original_input.slice(c.hold.start,c.hold.start+c.hold.quote.length)!==c.hold.quote)throw Error('保持要求的证据不是原文');return r;}
function preflight(r){verify(r);const c=r.constraints.find(c=>['gesture_count','unsupported_body','unresolved_prohibition'].includes(c.kind));if(c)throw Object.assign(Error(c.kind==='gesture_count'?'目前只能可靠设置素材组数，不能把两组素材当作两次点头。':c.kind==='unsupported_body'?'当前工具仅支持已登记头手动作，不能生成跳跃、腾空或跑步。':'这项禁止要求尚不能可靠审计：'+c.description),{code:'REQUIREMENT_UNSUPPORTED',details:{requirement_id:c.id,quote:c.source.quote,kind:c.kind}});}
function channels(r){const only=r.constraints.filter(c=>c.kind==='allowed_parts'),fixed=r.constraints.filter(c=>c.kind==='fixed_parts').flatMap(c=>c.parts);return D.IDS.filter(id=>fixed.some(p=>D.parts.groups[p].includes(id))||only.some(c=>!c.parts.some(p=>D.parts.groups[p].includes(id))));}
function bounds(curve){const M=require('./runtime-v03/engine/math'),c=M.parseCurve(curve),v=[c.first,c.last,...c.events.flatMap(e=>[e.left,e.right])];for(const p of c.pieces)for(const u of [0,1,...M.roots(p.dy)])v.push(M.atU(p,u)[0]);return {min:Math.min(...v),max:Math.max(...v)};}
function forbiddenIssues(constraints,source,part,moving){const issues=[];for(const c of constraints.filter(c=>c.kind==='forbidden_motion')){let violates=false,uncertain=false;
 if(c.motion==='nod'&&moving.includes('ParamAngleY')){violates=source==='M01';uncertain=!violates;}
 if(c.motion==='wave'&&moving.some(id=>D.parts.groups.arms.includes(id))){violates=/^W_/.test(source)||source==='M08';uncertain=!violates;}
 if(c.motion==='yaw')violates=moving.includes('ParamAngleX');if(c.motion==='roll')violates=moving.includes('ParamAngleZ');
 if(violates||uncertain)issues.push({kind:uncertain?'prohibited_semantics_unconfirmed':'forbidden_motion',requirement_id:c.id,source,part});}return issues;}
function audit(r,spec,{phase='candidate',motion=null,plan=null}={}){
 if(r?.schema_version==='request-ir-contract-1')return require('./request-ir-contract.cjs').audit(r,spec,{phase,motion,plan});
 if(r.body_group_semantics)return require('./body-group-requirements.cjs').audit(r,spec,{phase,motion,plan});
 preflight(r);if(spec.schema_version!=='0.4.0'&&r.constraints.some(c=>['trajectory_waypoint','generated_content'].includes(c.kind)))throw Object.assign(Error('绝对目标/新轨迹要求必须通过MotionSpec0.4受检入口，不能用旧素材方案忽略'),{code:'TRAJECTORY_PROTOCOL_REQUIRED'});const issues=[],flat=spec.stages.flatMap((s,i)=>s.tracks.map(t=>({...t,stage:i}))),locked=channels(r),poses=require('./runtime-v03/assets/poses.json').poses,initial=spec.schema_version==='0.4.0'?spec.initial_state.values:poses.find(p=>p.id===r.initial_pose_id)?.values;
 if(!initial||spec.initial_pose_id!==r.initial_pose_id)issues.push({kind:'initial_pose',expected:r.initial_pose_id,actual:spec.initial_pose_id});
 for(const c of r.constraints){
  if(c.kind==='end_transition'&&Math.abs(spec.end_pose.transition_s-c.seconds)>1e-8)issues.push({kind:'end_transition',requirement_id:c.id,expected:c.seconds,actual:spec.end_pose.transition_s});
  if(c.kind==='timing'){const ts=flat.filter(t=>(c.stage===null||t.stage===c.stage)&&(!c.parts.length||c.parts.some(p=>D.parts.groups[p].some(ch=>D.parts.groups[t.part].includes(ch)))));const value=t=>c.field.split('.').reduce((o,k)=>o?.[k],t);if(!ts.length||ts.some(t=>Math.abs(value(t)-c.value)>1e-8))issues.push({kind:'timing',requirement_id:c.id,field:c.field,expected:c.value,actual:ts.map(value)});}
  if(c.kind==='numeric'){const matching=flat.filter(t=>(c.stage===null||t.stage===c.stage)&&(!c.parts.length||c.parts.some(p=>D.parts.groups[p].some(ch=>D.parts.groups[t.part].includes(ch)))));if(matching.some(t=>['move_to','waypoints'].includes(t.action.kind)))issues.push({kind:'primitive_numeric_semantics',requirement_id:c.id,field:c.field,message:'素材幅度、节奏和组数不适用于绝对目标原语，请明确目标值和相对时长'});const ts=flat.filter(t=>t.action.kind==='source'&&(c.stage===null||t.stage===c.stage)&&(!c.parts.length||c.parts.some(p=>D.parts.groups[p].some(ch=>D.parts.groups[t.part].includes(ch)))));if(!ts.length||ts.some(t=>Math.abs(t.action[c.field]-c.value)>1e-7))issues.push({kind:'numeric',requirement_id:c.id,field:c.field,expected:c.value,actual:ts.map(t=>t.action[c.field])});}
  if(c.kind==='forbidden_motion')for(const t of flat.filter(t=>t.action.kind==='source')){const info=D.sourceInfo(t.action,D.parts.groups[t.part],t.part,{});issues.push(...forbiddenIssues([c],t.action.source_id,t.part,info.bounds.filter(b=>b.max-b.min>1e-8).map(b=>b.id)));}
 }
 const standby=D.standby;for(const id of locked)if(initial&&spec.end_pose.mode==='configured_standby'&&Number.isFinite(initial[id])&&Math.abs(initial[id]-standby[id])>1e-8)issues.push({kind:'return_conflicts_with_fixed_part',channel:id});
 if(issues.some(i=>i.kind==='return_conflicts_with_fixed_part'))throw Object.assign(Error('最终回待机会改变要求保持的初态部位，当前工具不能同时满足'),{code:'REQUIREMENT_CONSTRAINT',details:{phase,contract_id:r.contract_id,issues}});
 const schedule=plan||(spec.schema_version==='0.4.0'?require('./runtime-v04/compiler.cjs').check(spec):D.check(spec));
 if(spec.schema_version==='0.4.0'){issues.push(...require('./trajectory-requirements.cjs').audit(r,spec,schedule,motion));issues.push(...require('./motion-semantics.cjs').audit(r,spec,schedule,motion).issues);for(const c of r.constraints.filter(c=>c.kind==='forbidden_motion')){for(const t of schedule.stages.flatMap(s=>s.tracks).filter(t=>!t.source)){const b=t.generated?.bounds||t.channels.map(id=>({id,min:Math.min(t.incoming[id][0],t.first[id][0],t.last[id][0]),max:Math.max(t.incoming[id][0],t.first[id][0],t.last[id][0])}));issues.push(...forbiddenIssues([c],null,t.part,b.filter(b=>b.max-b.min>1e-8).map(b=>b.id)));};if(motion){const moving=motion.Curves.filter(x=>{const b=bounds(x);return Math.max(Math.abs(b.min-initial[x.Id]),Math.abs(b.max-initial[x.Id]))>1e-7;}).map(x=>x.Id);issues.push(...forbiddenIssues([c],null,'full_serialized_output',moving));}}}
 for(const id of locked){if(spec.end_pose.mode==='configured_standby'&&Math.abs(initial[id]-standby[id])>1e-8)issues.push({kind:'return_conflicts_with_fixed_part',channel:id});for(const s of schedule.stages)for(const t of s.tracks.filter(t=>t.channels.includes(id))){const b=(t.source?.bounds||t.generated?.bounds)?.find(b=>b.id===id),values=b?[b.min,b.max]:[t.first[id][0],t.last[id][0]];if(values.some(v=>Math.abs(v-initial[id])>1e-7))issues.push({kind:'fixed_part',channel:id,stage:s.id,track:t.id,actual:values});}}
 if(motion){for(const id of locked){const curve=motion.Curves.find(c=>c.Id===id);if(!curve){issues.push({kind:'missing_locked_channel',channel:id});continue;}const b=bounds(curve);if(Math.abs(b.min-initial[id])>1e-7||Math.abs(b.max-initial[id])>1e-7)issues.push({kind:'fixed_part_curve',channel:id,bounds:b});}}
 const actual=motion?motion.Meta.Duration:schedule.expected_duration_s;for(const c of r.constraints.filter(c=>c.kind==='total_duration'))if(Math.abs(actual-c.seconds)>c.tolerance_s)issues.push({kind:'total_duration',requirement_id:c.id,expected_s:c.seconds,actual_s:actual});
 C.audit(r.original_input,spec,{schedule});
 if(issues.length)throw Object.assign(Error('方案或产物未满足原始需求约束：'+issues.map(x=>x.message||x.kind).join('、')),{code:'REQUIREMENT_CONSTRAINT',details:{phase,contract_id:r.contract_id,issues}});
 return {status:'PASS',phase,contract_id:r.contract_id,locked_channels:locked,total_duration_s:actual,basis:motion?'完整序列化曲线：解析每段多项式极值及跳变；动作语义采用登记标签与实际选用通道，无法确认则拒绝':'原始约束、登记素材选用通道、计划初态及全部阶段和回位',hardware_validated:false};
}
function choices(r,spec,kind='system_design'){if(r?.schema_version==='request-ir-contract-1')return require('./request-ir-contract.cjs').choices(r);if(r.body_group_semantics)return require('./body-group-requirements.cjs').choices(r,spec);const primitives=spec.schema_version==='0.4.0'?require('./trajectory-requirements.cjs').choices(r,spec).map(x=>{const e=require('./motion-semantics.cjs').choices(r,spec).find(e=>e.path===x.path);return e||x;}):[];return primitives.concat(spec.schema_version==='0.4.0'?require('./motion-semantics.cjs').choices(r,spec).filter(e=>!primitives.some(p=>p.path===e.path)):[]).concat(spec.stages.flatMap((s,i)=>s.tracks.filter(t=>t.action.kind==='source').flatMap((t,j)=>['amplitude','tempo','repeat'].map(field=>({path:`stages.${i}.tracks.${s.tracks.indexOf(t)}.action.${field}`,value:t.action[field],source:{kind:r.constraints.some(c=>c.kind==='numeric'&&c.field===field&&(c.stage===null||c.stage===i)&&(!c.parts.length||c.parts.some(p=>D.parts.groups[p].some(id=>D.parts.groups[t.part].includes(id)))))?'user_explicit':kind,contract_id:r.contract_id}})))));}
module.exports={create,verify,preflight,audit,channels,bounds,forbiddenIssues,choices,localIntent,delegated,selected,hash};
