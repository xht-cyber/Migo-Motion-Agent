'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFile}=require('node:child_process'),{promisify}=require('node:util');

const file=process.env.MIGO_AGENT_SETTINGS_PATH||path.join(__dirname,'settings.local.json');
const OPENAI_BASE='https://api.openai.com/v1';
const OPENAI_CHAT=OPENAI_BASE+'/chat/completions';
const OPENAI_MODEL='gpt-6.2-sol';
const Codex=require('./codex-provider.cjs');
const providerName=s=>s.provider==='codex'?'本机 Codex':s.provider==='openai'?'OpenAI':'阿里云百炼';
const providerId=s=>['codex','openai'].includes(s.provider)?s.provider:'bailian';
const openAIKey=()=>process.env.MIGO_OPENAI_SESSION_KEY||process.env.OPENAI_API_KEY||'';
const validOpenAIKey=key=>typeof key==='string'&&key.length<=512&&/^sk-[A-Za-z0-9_-]{20,}$/.test(key);
const configured=(s=settings())=>s.provider==='codex'?!!Codex.locate():s.provider==='openai'?validOpenAIKey(openAIKey()):fs.existsSync(s.credential_workbook||'');
function openAIPayload(payload,effort){
 const {temperature,enable_thinking,max_tokens,...parameters}=payload;
 return {...parameters,reasoning_effort:effort,max_completion_tokens:max_tokens??6000,store:false};
}
function ensureJsonObjectMessages(payload){
 if(payload.response_format?.type!=='json_object')return payload;
 if(!Array.isArray(payload.messages)||!payload.messages.length)throw Object.assign(Error('JSON 请求缺少有效消息，未发送。'),{code:'MODEL_PAYLOAD_FORMAT'});
 if(payload.messages.some(m=>typeof m.content==='string'&&/\bjson\b/i.test(m.content)))return payload;
 const messages=payload.messages.slice(),index=messages.findIndex(m=>m.role==='system'&&typeof m.content==='string');
 const instruction='Return one valid JSON object.';
 if(index<0)messages.unshift({role:'system',content:instruction});
 else messages[index]={...messages[index],content:messages[index].content+'\n'+instruction};
 return {...payload,messages};
}
// Native HTTPS allows slow Windows DNS to complete within the explicit request budget.
async function postJSON(url,apiKey,payload,{transport,freshSession=false}={}){if(require('./execution-context.cjs').current().bodyGroupOffline)require('./body-group-provider.cjs').disabled();
 if(process.env.MIGO_BODY_PROTOTYPE==='1')throw Object.assign(Error('身体工具链离线原型禁用真实模型传输；仅高层固定替身可用'),{code:'BODY_PROTOTYPE_MODEL_DISABLED'});
 const original=payload,isOpenAI=url===OPENAI_CHAT,isCodex=url===Codex.CHAT_URL,config=settings(),provider=providerId(config);
 const mode=require('./execution-context.cjs').current(),mock=transport&&mode.offlineCodexRunner;
 const native=isCodex&&(!transport||mock),Memory=native?require('./codex-session.cjs'):null;
 const planner=mode.groupPlannerInput;
 const independentOpening=planner?.local_edit_policy===require('./r15-local-edit.cjs').POLICY&&planner.independent_opening===true;
 const session=Memory?.plan(planner?.role==='designer'?mode:{},{fresh:freshSession||independentOpening});
 if(Memory)payload=Memory.wire(payload,session);
 const X=require('./execution-context.cjs'),B=require('./model-budget.cjs'),Privacy=require('./privacy.cjs');X.check();if(X.current().groupPlannerInput?.dialogue_protocol==='migo-dialogue-3'){const safe=Privacy.executablePayload(payload);payload=safe.payload;X.current().modelPayloadPrivacy=safe.audit;}else{payload=Privacy.payload(payload);delete X.current().modelPayloadPrivacy;}
 if(isOpenAI!==(provider==='openai')||isCodex!==(provider==='codex')||(!isOpenAI&&validOpenAIKey(openAIKey())&&apiKey===openAIKey()))throw Object.assign(Error('模型服务与凭据不匹配，未发送请求。'),{code:'MODEL_PROVIDER'});
 if(isOpenAI||isCodex){
  const effort=require('./gpt-effort.cjs').resolve(config.gpt_effort,planner);
  payload=isOpenAI?openAIPayload(payload,effort):{...payload,reasoning_effort:effort};
 }
 payload=ensureJsonObjectMessages(payload);
 if(provider==='bailian')payload={...payload,enable_thinking:false};
 const wireSystem=payload.messages?.find(m=>m.role==='system')?.content;
 const N=require('./network-transport.cjs'),diagnosticDir=X.current().networkDiagnosticsDir||(path.resolve(file)===path.join(__dirname,'settings.local.json')?path.resolve(__dirname,'../reports/agent_step01/network/model-connections'):path.join(path.dirname(file),'network-diagnostics'));
 if(!transport)try{N.modelNetworkAllowed();}catch(e){const d=N.trace(url,{purpose:'model_blocked_before_transport',secrets:[apiKey]});Object.assign(d,{settings_source:file,configured_model:payload.model,request_started:false});e.connection_diagnostic=N.save(N.finishTrace(d,e),diagnosticDir);throw e;}
 const preflightStarted=performance.now();
 if(isCodex&&!transport)await Codex.ready();
 const preflightMs=Math.round(performance.now()-preflightStarted);
 const ticket=B.start(payload);
 try{if(ticket.persistence)await X.measureAsync('model_reservation_write',()=>ticket.persistence);X.check();const bytes=Buffer.from(JSON.stringify(payload)),result=native?(mock?
  await Codex.invoke(null,payload,{session,runner:mock}):await Codex.request(payload,{preflightMs,session})):
  transport?await transport(url,apiKey,payload):await N.request(url,{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json','Content-Length':bytes.length},body:bytes,
  timeoutMs:Math.min(60000,Math.max(1,(X.current().deadline||Date.now()+60000)-Date.now())),signalCheck:X.check,purpose:'model',secrets:[apiKey]});
 if(result.connection_record){Object.assign(result.connection_record,{settings_source:file,configured_model:payload.model});result.connection_diagnostic=N.save(result.connection_record,diagnosticDir);}X.check();await X.measureAsync('model_usage_write',()=>B.finish(ticket,result));return {...result,wireSystem};
 }catch(e){
  if(e.connection_record){Object.assign(e.connection_record,{settings_source:file,configured_model:payload.model});e.connection_diagnostic=N.save(e.connection_record,diagnosticDir);}
  try{await B.finish(ticket,null,e);}catch(persist){if(!e.storage)e=persist;}
  if(e.code==='CODEX_SESSION_MISSING'&&session?.mode==='resume'&&!freshSession)return postJSON(url,apiKey,original,{transport,freshSession:true});
  throw e;
 }
}
function settings(){let s;try{s=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}catch(e){if(e.code!=='ENOENT')throw e;s={model:'qwen-plus'};}const {openai_key_encrypted,...safe}=s;
 if(safe.provider==='openai'||safe.provider==='codex')return{...safe,model:safe.provider==='codex'?Codex.MODEL:OPENAI_MODEL};
 return{...safe,...(require('./execution-context.cjs').current().modelOverride?{model:require('./execution-context.cjs').current().modelOverride}:{})};}
let credentialCache=null;
async function credentials(){
 const s=settings();
 if(s.provider==='codex')return{baseUrl:Codex.BASE_URL,apiKey:''};
 if(process.env.MIGO_OFFLINE_TEST==='1'&&require('./execution-context.cjs').current().offlineTransport)return{baseUrl:s.provider==='openai'?OPENAI_BASE:'https://fixture.invalid',apiKey:'fixture-not-a-real-credential'};
 if(s.provider==='openai'){
  const apiKey=openAIKey();
  if(!validOpenAIKey(apiKey))throw Object.assign(Error('请在连接与设置中保存 OpenAI API Key。'),{code:'CREDENTIAL_CONFIG'});
  return{baseUrl:OPENAI_BASE,apiKey};
 }
 if(credentialCache&&credentialCache.workbook===s.credential_workbook)return credentialCache;
 try{
  const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'credentials.ps1'),'-Workbook',s.credential_workbook],{windowsHide:true,timeout:15000,maxBuffer:20000,encoding:'utf8'});
  const c=JSON.parse(stdout.replace(/^\uFEFF/,''));
  const u=new URL(c.baseUrl);
  if(u.protocol!=='https:'||!u.hostname.endsWith('.maas.aliyuncs.com')||u.username||u.password||u.search||u.hash)throw Error('endpoint');
  if(typeof c.apiKey!=='string'||c.apiKey.length<20)throw Error('credential');
  credentialCache={...c,workbook:s.credential_workbook,baseUrl:c.baseUrl.replace(/\/$/,'')};return credentialCache;
 }catch{throw Object.assign(Error('无法读取本机百炼接入配置，请检查 settings.local.json 中的表格路径。'),{code:'CREDENTIAL_CONFIG'});}
}
function redact(text){let x=String(text);for(const key of [credentialCache?.apiKey,openAIKey()])if(key)x=x.split(key).join('[密钥已隐藏]');return x.replace(/Bearer\s+\S+/gi,'Bearer [隐藏]');}
const legacySystem=()=>require('./sequence-prompt.cjs');
function buildMessages(text,repair=null,system=legacySystem()){
 const messages=[{role:'system',content:system},{role:'user',content:text}];
 if(repair){
  const design=repair.protocol==='catalog_design_v1',candidate=design?repair.candidate:repair.decision;
  if(!candidate||typeof candidate!=='object'||Array.isArray(candidate)||!Object.keys(candidate).length)throw Object.assign(Error('修复必须提供有效的上一版候选'),{code:'MODEL_REPAIR_CONTRACT'});
  const content=JSON.stringify(candidate);if(!content||content==='undefined')throw Object.assign(Error('修复候选内容为空'),{code:'MODEL_REPAIR_CONTRACT'});
  messages.push({role:'assistant',content});
  if(design){
   if(!candidate.plan||!repair.requirements||repair.output_schema!=='catalog_design_v1')throw Object.assign(Error('设计修复协议不完整'),{code:'MODEL_REPAIR_CONTRACT'});
   require('./requirement-contract.cjs').verify(repair.requirements);
   messages.push({role:'user',content:JSON.stringify({protocol:'catalog_design_v1',original_request:repair.original_request,requirements:repair.requirements,previous_candidate:candidate,actual_failure:repair.failure,output_schema:{plan:{stages:[{tracks:[{part:'登记部位',source_id:'登记素材或pose_id或hold_current',amplitude:'仅运动轨道',tempo:'仅运动轨道',repeat:'整组次数'}]}]},assumptions:['系统设计选择']},instruction:'返回完整catalog设计plan和assumptions。仅修改未锁定参数和候选遗漏；保留原始用户硬约束。不返回patch或evidence，不添加新原语，不声称检查通过。'})});
  }else messages.push({role:'user',content:'最初用户需求的逐字原文：'+JSON.stringify(text)+'。本地校验未通过：'+JSON.stringify(repair.failure)+'。请只修正JSON结构、缺失的原话依据、阶段顺序或部位范围，不得修改用户要求的数值或擅自增加修改部位。模型自己填入但用户没要求的非默认字段必须删除，不能补造依据。特别是未明确裁取X到Y秒时删除source_range；目录的主体区间不是裁剪指令。未指定调幅基准时不要填amplitude_reference，起始待机不是调幅基准。evidence的quote必须来自上述原文。原文已明确提供的信息不要再次请求确认。无法忠实表示时返回clarify/unsupported且patch为空。重新返回完整JSON对象。'});
 }

 return messages;
}
async function parseModel(text,repair=null,options={}){if(require('./execution-context.cjs').current().bodyGroupOffline)require('./body-group-provider.cjs').disabled();
 const X=require('./execution-context.cjs'),prior=X.current().meter?.calls||0,previousPhase=X.current().modelPhase;let result,error;if(!previousPhase){let data;try{data=JSON.parse(text);}catch{}X.current().modelPhase=data?.current_input?'semantic':data?.user_request?'design':'candidate_parse';}
 try{result=await parseModelInner(text,repair,options);return result;}catch(e){error=e;throw e;}finally{const requests=(X.current().meter?.requests||[]).filter(r=>r.index>prior&&(!result||r.error_code!=='CODEX_SESSION_MISSING'));try{X.current().afterModelReply?.({result,error,requests});}finally{X.current().modelPhase=previousPhase;}}
}
async function parseModelInner(text,repair=null,{system=legacySystem(),history=[]}={}){
 const c=await credentials(),s=settings(),start=Date.now();
 let response;
 const messages=buildMessages(text,repair,system);
 if(history.length){if(!Array.isArray(history)||history.some(m=>!['user','assistant'].includes(m.role)||typeof m.content!=='string'))throw Object.assign(Error('Invalid saved dialogue/tool history'),{code:'MODEL_HISTORY'});messages.splice(1,0,...history.map(m=>({role:m.role,content:m.content})));}
 try{response=await postJSON(c.baseUrl+'/chat/completions',c.apiKey,{model:s.model||'qwen-plus',messages,temperature:0,enable_thinking:false,response_format:{type:'json_object'},max_tokens:6000,stream:false},XTransport());}
 catch(e){if(['JOB_SAVE_FAILED','JOB_WRITE_CANCELLED','MODEL_BUDGET','MODEL_PAYLOAD_LIMIT','MODEL_PAYLOAD_FORMAT','MODEL_RECEIPT','CANCELLED','JOB_TIMEOUT','STEP01_NETWORK_BLOCKED','STEP01_RECOVERY_REQUIRED','ENV_NETWORK_DISABLED','MODEL_OFFLINE'].includes(e.code)||/^EYE_|^STEP02B_|^BODY_|^CODEX_/.test(e.code||''))throw e;throw Object.assign(Error('模型连接失败或超时；本次没有生成动作。请检查网络后重试。'),{code:'MODEL_CONNECTION',network_code:e.code||e.name,connection_diagnostic:e.connection_diagnostic||null});}
 if(response.status<200||response.status>=300){let provider;try{const error=JSON.parse(response.text).error;provider=error&&{code:redact(error.code||''),type:redact(error.type||''),message:require('./privacy.cjs').clean(redact(error.message||''),1000)};}catch{}throw Object.assign(Error('模型服务返回 HTTP '+response.status+'；请检查模型权限、额度及接入配置。'),{code:'MODEL_HTTP_'+response.status,details:{provider_error:provider||null},connection_diagnostic:response.connection_diagnostic||null});}
 let body;try{body=JSON.parse(response.text);}catch{throw Object.assign(Error('模型服务响应不是JSON。'),{code:'MODEL_FORMAT'});}
 const content=body.choices?.[0]?.message?.content;
 if(body.choices?.[0]?.finish_reason!=='stop'||typeof content!=='string'||content.length>45000)throw Object.assign(Error('模型结果不完整，本次没有生成动作。'),{code:'MODEL_FORMAT'});
 let decision;try{decision=JSON.parse(content);}catch{
  let readOnly=false;
  try{readOnly=JSON.parse(text)?.dialogue_only===true;}catch{}
  if(readOnly&&providerId(s)==='bailian')decision=require('./r15-bailian-dialogue.cjs').recoverAnswer(content);
  if(!decision)throw Object.assign(Error('模型没有返回合法JSON，本次没有生成动作。'),{code:'MODEL_JSON',raw_content:content});
 }
 return{decision,raw_content:content,metadata:{provider:providerName(s),model:s.model||'qwen-plus',resolved_model:body.model||null,latency_ms:Date.now()-start,usage:body.usage||null,prompt_sha256:require('node:crypto').createHash('sha256').update(response.wireSystem??system).digest('hex')}};
}
module.exports={parseModel,settings,settingsFile:file,redact,get SYSTEM(){return legacySystem();},credentials,postJSON,buildMessages,ensureJsonObjectMessages,OPENAI_MODEL,configured,validOpenAIKey,providerName,providerId};
function XTransport(){const x=require('./execution-context.cjs').current();if(x.offlineTransport&&process.env.MIGO_OFFLINE_TEST!=='1')throw Object.assign(Error('Fixed transport requires an explicitly offline process'),{code:'STEP01_FIXTURE_ONLY'});return x.offlineTransport?{transport:x.offlineTransport}:{};}
