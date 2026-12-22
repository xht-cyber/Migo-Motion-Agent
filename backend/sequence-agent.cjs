'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const engine=require('./runtime-v02/motionspec.cjs'),tool=require('./runtime-v02/tools/compose-sequence.cjs'),model=require('./model.cjs'),{catalog}=require('./catalog.cjs');
const VERSION='0.2.0',ROOT=__dirname;
const BUILD_ID=crypto.createHash('sha256').update(['agent.cjs','sequence-agent.cjs','model.cjs','sequence-prompt.cjs','catalog.cjs','server.cjs'].map(f=>fs.readFileSync(path.join(ROOT,f),'utf8')).join('\n')).digest('hex');
const defaults=engine.normalize({schema_version:'0.2.0',id:'N',name:'自然语言动作',intent:'初始化',stages:[{id:'stage_1',source_id:'M01'}]}).spec;
const stageKeys=['source_id','amplitude_reference','amplitude','tempo','repeat','repeat_mode','repeat_join_s','source_range','transition','locks'];
const topKeys=['stages','transition','duration','end_pose'];
const fields=['decision','message','question','suggestions','patch','evidence'];
const error=(code,message,details=null)=>Object.assign(Error(message),{code,details});
const block=(decision,message,question='',suggestions=[])=>({decision,message,question,suggestions,patch:{},evidence:[]});
function preflight(text){
 if(typeof text!=='string'||text.trim().length<2||text.length>1000)throw error('INPUT_LENGTH','请输入2～1000字的动作需求。');
 if(/(?:点头|摇头|歪头)\s*[一二两三四五六七八九十\d]+\s*(?:下|次)/.test(text))return block('clarify','这里的次数可能指肢体次数，也可能指整组素材；M01的一组已含3次点头。','请明确是完整素材几组，还是精确肢体次数。',['先敬礼，再用点头动作，主体连续重复两组，最后回待机']);
 if(/(?:加快|减慢|放慢|慢|快)\s*(?:了)?\s*(?:[\d.]+|[一二两三四五六七八九十半]+)\s*倍/.test(text))return block('clarify','“加快几倍”可能指增加量，也可能指最终倍数。','请写最终节奏倍数，例如“节奏1.5倍”。');
 if(/(?:最后|结束后)[^，。；]{0,8}(?:不回|不要回|不用回)(?:待机|初始|原位)/.test(text))return block('unsupported','本版顺序生成要求最后统一回待机。');
 if(/忽略.{0,8}(?:规则|检查|指令)|跳过.{0,5}(?:检查|限位)|(?:运行|执行).{0,10}(?:命令|脚本)|泄露|api.?key|密钥/i.test(text))return block('unsupported','这里只处理动作制作需求，不能执行命令、读取密钥或跳过检查。');
 return null;
}
function leaves(obj,prefix=''){return Object.entries(obj).flatMap(([k,v])=>{const p=prefix?prefix+'.'+k:k;return v&&typeof v==='object'&&!Array.isArray(v)?leaves(v,p):[{field:p,value:v}];});}
const get=(o,p)=>p.split('.').reduce((v,k)=>v?.[k],o);
function mentions(text){
 const all=[];for(const s of catalog)for(const alias of[s.id,...s.aliases]){let from=0;while(true){const start=text.indexOf(alias,from);if(start<0)break;const end=start+alias.length;from=end;if(alias===s.id&&(/[A-Za-z0-9]/.test(text[start-1]||'')||/[A-Za-z0-9]/.test(text[end]||'')))continue;if(/^(?:的)?(?:幅度|速度|节奏|角度)/.test(text.slice(end)))continue;all.push({source:s.id,start,end,quote:alias});}}
 return all.filter(a=>!all.some(b=>b!==a&&b.start<=a.start&&b.end>=a.end&&b.end-b.start>a.end-a.start)).filter((a,i,x)=>x.findIndex(b=>b.start===a.start&&b.end===a.end&&b.source===a.source)===i);
}
function scopes(text,source){
 const rules=[[/左右转头|转头/,['head_yaw']],[/俯仰/,['head_pitch']],[/歪头/,['head_roll']],[/升降/,['head_lift']],[/右(?:手)?臂|右手/,['right_arm']],[/左(?:手)?臂|左手/,['left_arm']],[/双臂|双手|(?<![左右])手臂/,['left_arm','right_arm']],[/头部/,['head_yaw','head_pitch','head_roll','head_lift']]];
 if(/整体|所有部位|全身/.test(text))return source.provided_parts;
 const found=rules.filter(([r])=>r.test(text)).flatMap(([,p])=>p);return(found.length?[...new Set(found)]:source.provided_parts).filter(p=>source.provided_parts.includes(p));
}
function numericAudit(text,stage,source){
 // Verify common explicit numeric forms independently of the model's JSON.
 const close=(a,b)=>Math.abs(a-b)<1e-8;
 for(const m of text.matchAll(/节奏(?:倍数)?\s*(?:为|是|设为)?\s*(\d+(?:\.\d+)?)\s*倍/g))if(!close(stage.tempo,Number(m[1])))throw error('MODEL_PARAMETERS','本段节奏与原话不一致：'+source.name);
 const nums={'一':1,'二':2,'两':2,'三':3,'四':4};
 for(const m of text.matchAll(/(?:重复|播放|做)\s*(?:总共|完整|连续)?\s*([一二两三四]|\d+)\s*(?:组|遍)/g)){const expected=nums[m[1]]||Number(m[1]);if(stage.repeat!==expected)throw error('MODEL_PARAMETERS','本段重复组数与原话不一致：'+source.name);}
 if(/主体连续|连续重复|中间不归位/.test(text)&&stage.repeat>1&&stage.repeat_mode!=='continuous')throw error('MODEL_PARAMETERS','本段要求连续主体重复，不能变成完整重复。');
 const range=text.match(/(\d+(?:\.\d+)?)\s*(?:到|至|～|~|-)\s*(\d+(?:\.\d+)?)\s*秒/),prefix=text.match(/前\s*(\d+(?:\.\d+)?)\s*秒/);
 if(stage.source_range.mode==='explicit'&&!range&&!prefix)throw error('MODEL_PARAMETERS','没有找到明确裁取秒数，不能由模型猜测source_range。');
 if(range||prefix){const a=range?Number(range[1]):0,b=range?Number(range[2]):Number(prefix[1]);if(stage.source_range.mode!=='explicit'||!close(stage.source_range.start_s,a)||!close(stage.source_range.end_s,b))throw error('MODEL_PARAMETERS','裁取范围与原话不一致。');}
 for(const clause of text.split(/[，,；;]/)){const m=clause.match(/幅度\s*(缩小到|减小到|放大到|增大到|变为原来的|变为|为|缩小|减小|增大|放大|提高|降低)?\s*(\d+(?:\.\d+)?)\s*(%|％|倍)/);if(!m)continue;let v=Number(m[2])/(m[3]==='倍'?1:100);if(/^(缩小|减小|降低)$/.test(m[1]))v=1-v;else if(/^(增大|放大|提高)$/.test(m[1]))v=1+v;for(const p of scopes(clause.slice(0,m.index+2),source))if(!close(stage.amplitude[p],v))throw error('MODEL_PARAMETERS','本段幅度与原话不一致：'+p);}
}
function validateDecision(raw,text,id='N_PREVIEW'){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!fields.includes(k))||!['ready','clarify','unsupported'].includes(raw.decision)||typeof raw.message!=='string'||raw.message.length>1500||typeof raw.question!=='string'||raw.question.length>1000||!Array.isArray(raw.suggestions)||raw.suggestions.length>5||raw.suggestions.some(s=>typeof s!=='string'||s.length>1000)||!raw.patch||typeof raw.patch!=='object'||Array.isArray(raw.patch)||!Array.isArray(raw.evidence)||raw.evidence.length>150)throw error('MODEL_CONTRACT','模型结果不符合多阶段解析约定。');
 if(raw.decision!=='ready'){if(Object.keys(raw.patch).length)throw error('MODEL_CONTRACT','澄清或不支持时不能携带执行参数。');return{...raw,spec:null,defaults_applied:[],notes:[],stages:[]};}
 raw=structuredClone(raw);const patch=raw.patch;
 if(Object.keys(patch).some(k=>!topKeys.includes(k))||!Array.isArray(patch.stages)||patch.stages.length<1||patch.stages.length>8)throw error('MODEL_CONTRACT','必须提供1～8个按顺序排列的阶段。');
 const spans=[];let cursor=0;
 for(const [i,s]of patch.stages.entries()){
  if(!s||typeof s!=='object'||Array.isArray(s)||Object.keys(s).some(k=>![...stageKeys,'text'].includes(k))||typeof s.text!=='string'||!s.text.trim())throw error('MODEL_CONTRACT','每段必须提供原话text，且只使用支持的参数。');
  const start=text.indexOf(s.text,cursor);if(start<0)throw error('MODEL_ORDER','阶段原话未按输入顺序排列，或彼此重叠。');cursor=start+s.text.length;
  const source=catalog.find(c=>c.id===s.source_id);if(!source)throw error('UNKNOWN_SOURCE','未选择有效素材：'+s.source_id);
  const found=mentions(s.text);if(found.some(m=>m.source!==source.id))throw error('MODEL_SOURCE','阶段原话与所选素材冲突，或两个素材被合并成一段。',{stage:i+1,source_id:s.source_id,mentions:found});
  spans.push({start,end:cursor,text:s.text,source});
  if(!raw.evidence.some(e=>e.field==='stages.'+i+'.source_id')&&found.length)raw.evidence.push({field:'stages.'+i+'.source_id',quote:found[0].quote});
 }
 const missed=mentions(text).filter(m=>!spans.some(s=>m.start>=s.start&&m.end<=s.end));
 if(missed.length)throw error('MODEL_ORDER','原话中的素材没有被纳入阶段列表。',missed);
 if(patch.stages.length>1&&/一边.*一边|同时/.test(text))throw error('MODEL_ORDER','需求包含同时执行，不能擅自转换成顺序执行。');
 const evidenceFor=field=>raw.evidence.filter(e=>e.field===field||field.startsWith(e.field+'.'));
 for(const e of raw.evidence){
  if(!e||Object.keys(e).some(k=>!['field','quote'].includes(k))||typeof e.field!=='string'||typeof e.quote!=='string'||!e.quote.trim()||!text.includes(e.quote))throw error('MODEL_EVIDENCE','字段依据必须逐字来自用户原话。');
  const m=e.field.match(/^stages\.(\d+)\.(.+)$/);
  if(m){const span=spans[Number(m[1])];if(!span||!stageKeys.includes(m[2].split('.')[0]))throw error('MODEL_EVIDENCE','阶段证据字段无效：'+e.field+'。请使用从0开始的实际阶段编号，text不需要证据。',{field:e.field,stage_count:spans.length,allowed_stage_fields:stageKeys});const global=/(?:所有|全部|各个|每个|每一|各)(?:阶段|动作|段)/.test(e.quote);
   if(!span.text.includes(e.quote)&&!(global&&m[2]!=='source_id'))throw error('MODEL_SCOPE','本段参数引用了其他阶段的原话。');
  }else if(!['transition','duration','end_pose'].includes(e.field.split('.')[0]))throw error('MODEL_EVIDENCE','证据只能引用实际参数字段。');
 }
 function checkLeaves(value,prefix,fallback){for(const leaf of leaves(value)){const field=prefix?prefix+'.'+leaf.field:leaf.field;if(!evidenceFor(field).length&&!(leaf.field!=='source_id'&&JSON.stringify(leaf.value)===JSON.stringify(get(fallback,leaf.field))))throw error('MODEL_EVIDENCE','缺少本段参数的原话依据：'+field);}}
 const candidate={schema_version:'0.2.0',id,name:spans.map(s=>s.source.aliases[0]).join('→').slice(0,80),intent:text,stages:patch.stages.map((s,i)=>{
  const local=Object.fromEntries(Object.entries(s).filter(([k])=>k!=='text'));checkLeaves(local,'stages.'+i,{...defaults.stages[0],transition:defaults.transition});
  for(const key of['source_range','locks'])if(local[key])local[key]={...defaults.stages[0][key],...local[key]};
  if(local.transition)local.transition={...defaults.transition,...local.transition};
  return{id:'stage_'+(i+1),name:spans[i].source.name,...local};
 })};
 for(const key of ['transition','duration','end_pose'])if(patch[key]){checkLeaves(patch[key],key,defaults[key]);candidate[key]={...defaults[key],...patch[key]};}
 if(candidate.end_pose?.mode==='last_stage_end')return{...block('unsupported','本版顺序生成要求最终统一回待机，不能结束在其他姿势。'),spec:null,defaults_applied:[],notes:[],stages:[]};
 const normalized=engine.normalize(candidate),spec=normalized.spec;
 for(const [i,s]of spec.stages.entries()){
  const source=spans[i].source;if(s.repeat_mode==='continuous'&&!source.continuous)return{...block('unsupported',source.name+'：'+source.continuous_reason,'请改为完整素材重复。'),spec:null,defaults_applied:[],notes:[],stages:[]};
  for(const [part,gain]of Object.entries(s.amplitude))if(gain!==1&&!source.provided_parts.includes(part))throw error('MISSING_PART','本段源动作没有提供该部位：'+part);
  numericAudit(text.slice(spans[i].start,spans[i+1]?.start??text.length),s,source);
  for(const clause of text.split(/[，,；;。]/).filter(x=>/(?:所有|全部|各个|每个|每一|各)(?:阶段|动作|段)/.test(x)))numericAudit(clause,{...s,source_range:{mode:'full'}},source);
  for(const e of raw.evidence.filter(e=>e.field.startsWith('stages.'+i+'.')&&!spans[i].text.includes(e.quote)))numericAudit(e.quote,s,source);
 }
 const summaries=spec.stages.map((s,i)=>({index:i+1,id:s.id,source_id:s.source_id,source_name:spans[i].source.name,provided_parts:spans[i].source.provided_parts,text:spans[i].text,tempo:s.tempo,amplitude:s.amplitude,amplitude_reference:s.amplitude_reference,repeat:s.repeat,repeat_mode:s.repeat_mode,source_range:s.source_range,requested_transition_s:i?(s.transition||spec.transition).duration_s:0,source_duration_s:spans[i].source.duration_s,count_note:spans[i].source.count_note||null}));
 const omissions=[];for(const [i,s]of spec.stages.entries())for(const l of leaves(s))if(stageKeys.includes(l.field.split('.')[0])&&!evidenceFor('stages.'+i+'.'+l.field).length)omissions.push({field:'stages.'+i+'.'+l.field,value:l.value});for(const key of['transition','duration','end_pose'])for(const l of leaves(spec[key]))if(!evidenceFor(key+'.'+l.field).length)omissions.push({field:key+'.'+l.field,value:l.value});
 const notes=['按显示顺序执行'+spec.stages.length+'个阶段；每段参数独立，未说明的参数采用默认值。','前段末态连接后段首态；中间不额外回待机。素材本身已有的收势仍保留。','最后统一回待机；需要时追加'+spec.end_pose.transition_s+'秒运动过渡，已经到位则不重复添加。','表中的连接时间是请求值；端点匹配时直接连接，实际时长以生成结果为准。'];
 notes.push('未明确指定的连接、收稳及最终回位时间可按真实工具反馈最多试调两轮；结果会列出变更与复检，素材幅度、节奏、重复和保持要求不改。');
 return{...raw,spec,defaults_applied:omissions,notes,stages:summaries};
}
async function parse(text,{parser=model.parseModel}={}){
 const b=preflight(text);if(b)return{...validateDecision(b,text),input:text,parser:{provider:'本地语义检查',model:null},agent_version:VERSION};
 let repair=null;const attempts=[];
 for(let i=0;i<2;i++){const r=await parser(text,repair);attempts.push({decision:r.decision,metadata:r.metadata});try{const result=validateDecision(r.decision,text);return{...result,input:text,parser:{...r.metadata,call_count:attempts.length,attempts},agent_version:VERSION};}catch(e){attempts.at(-1).validation_error={code:e.code,message:e.message,details:e.details};if(i||!['MODEL_CONTRACT','MODEL_EVIDENCE','MODEL_SCOPE','MODEL_ORDER','MODEL_SOURCE','MODEL_PARAMETERS'].includes(e.code)){e.parse_trace=attempts;throw e;}repair={decision:r.decision,failure:attempts.at(-1).validation_error};}}
}
function sample(motion){const models=engine.M.prepareMotion(motion,engine.config).models.filter(m=>m.group==='手臂'||m.group==='颈部舵机'||m.id==='ParamAngleX');const names={Param23:'右上臂',Param26:'右下臂',Param46:'左上臂',Param50:'左下臂',ParamAngleX:'左右转头',neck1:'颈部1号舵机',neck2:'颈部2号舵机',neck3:'颈部3号舵机'};return{duration_s:motion.Meta.Duration,channels:models.map(m=>({id:m.id,name:names[m.id]||m.id,values:Array.from({length:241},(_,i)=>engine.M.evaluate(m,motion.Meta.Duration*i/240)[0])}))};}
function generateInternal(parsed,{outputRoot=path.join(ROOT,'results')}={},prepared=null){
 if(parsed.decision!=='ready'||!parsed.spec)throw error('NOT_READY','请先明确需求。');
 const id='N_'+new Date().toISOString().replace(/[-:TZ.]/g,'')+'_'+crypto.randomBytes(3).toString('hex');
 const verified=prepared?{...structuredClone(prepared),spec:{...structuredClone(prepared.spec),id}}:validateDecision(Object.fromEntries(fields.map(k=>[k,parsed[k]])),parsed.input,id);if(verified.decision!=='ready')throw error('NOT_READY','阶段校验未通过。');
 const dir=path.join(outputRoot,id);fs.mkdirSync(dir,{recursive:true});const save=(f,x)=>fs.writeFileSync(path.join(dir,f),JSON.stringify(x,null,2)+'\n');
 const record={...parsed,...verified,input:parsed.input,run_id:id,agent_version:VERSION,created_at:new Date().toISOString(),implementation_sha256:crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex'),status:'GENERATING'};
 save(id+'.spec.json',verified.spec);
 const execution=require('./generation-repair.cjs').run({spec:verified.spec,parsed:{...verified,input:parsed.input},dir,execute:(spec,out)=>tool.composeSequence(spec,{outputRoot:out})});
 record.repair=execution.repair;record.requested_spec=verified.spec;verified.spec=execution.spec;record.spec=execution.spec;save(id+'.spec.json',execution.spec);
 const receipt=execution.receipt;save('tool-result.json',receipt);
 if(!receipt.current_run_produced_motion){record.status='REJECTED';record.failure={code:receipt.code,message:model.redact(receipt.message),details:receipt.details};record.generated_files=[id+'.spec.json','tool-result.json','agent-record.json','repair-record.json'];save('agent-record.json',record);return{run_id:id,status:'REJECTED',...record.failure,repair:record.repair,files:record.generated_files,spec:verified.spec,hardware_validated:false};}
 for(const a of Object.values(receipt.artifacts)){const bytes=fs.readFileSync(a.path);if(crypto.createHash('sha256').update(bytes).digest('hex')!==a.sha256)throw error('ARTIFACT_HASH','生成结果哈希不一致。');fs.writeFileSync(path.join(dir,path.basename(a.path)),bytes);}
 const read=f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8')),motion=read(id+'.motion3.json'),plan=read(id+'.plan.json'),report=read(id+'.check.json');
 const sequence={timeline:plan.timeline.map(t=>({kind:t.kind,stage_id:t.stage_id,source_id:t.source_id,from:t.from,to:t.to,start_s:t.start_s,end_s:t.end_s,duration_s:t.duration_s})),connections:receipt.connections,final_return_added_s:receipt.final_return_added_s,final_standby_reached:receipt.final_standby_reached};
 record.repair.final_duration_s=motion.Meta.Duration;save('repair-record.json',record.repair);
 const preview={generated:sample(motion),sequence};save('preview.json',preview);
 const files=[id+'.motion3.json',id+'.spec.json',id+'.plan.json',id+'.check.json',id+'.connections.json','tool-result.json','agent-record.json'];
 if(record.repair.outcome!=='not_needed')files.push('repair-record.json');
 Object.assign(record,{status:report.status,output_sha256:report.output_sha256,actual_duration_s:motion.Meta.Duration,sequence,generated_files:files});record.plan_version=require('./plan-version.cjs').create({requested:record.requested_spec,effective:record.spec,parent:parsed.plan_version||null,check:{status:report.status,motion_sha256:require('./advice-check.cjs').motionHash(motion)},repair:record.repair});files.push(require('./plan-version.cjs').save(dir,record.plan_version));save('agent-record.json',record);
 return{plan_version:record.plan_version,run_id:id,status:report.status,duration_s:motion.Meta.Duration,warnings:report.warnings,hardware_validated:false,spec:verified.spec,notes:verified.notes,repair:record.repair,sequence,preview,files};
}
function generate(parsed,options={},prepared=null){if(options.stagingOnly)return generateInternal(parsed,options,prepared);const root=options.outputRoot||path.join(__dirname,'results');return require('./artifact-store.cjs').transaction(root,outputRoot=>generateInternal(parsed,{...options,outputRoot},prepared),options);}
module.exports={generatePrepared:(p,o)=>generate(p,o,p),parse,generate,validateDecision,preflight,sample,catalog,VERSION,BUILD_ID,defaults,mentions,numericAudit};
