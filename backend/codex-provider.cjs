'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn}=require('node:child_process');
const X=require('./execution-context.cjs');
const Memory=require('./codex-session.cjs');

const MODEL='gpt-6.2-sol',BASE_URL='codex://local',CHAT_URL=BASE_URL+'/chat/completions';
const fail=(code,message)=>Object.assign(Error(message),{code:'CODEX_'+code});
function fileStat(file){try{return fs.statSync(file);}catch{return null;}}
function locate(){
 const name=process.platform==='win32'?'codex.exe':'codex';
 if(process.platform==='win32'&&process.env.LOCALAPPDATA)try{
  const bin=path.join(process.env.LOCALAPPDATA,'OpenAI','Codex','bin');
  const versions=fs.readdirSync(bin,{withFileTypes:true});
  const candidates=versions.filter(entry=>entry.isDirectory()).map(entry=>path.join(bin,entry.name,name))
   .map(file=>({file,stat:fileStat(file)})).filter(({stat})=>stat?.isFile());
  if(candidates.length)return candidates.sort((a,b)=>b.stat.mtimeMs-a.stat.mtimeMs)[0].file;
 }catch{}
 for(const dir of (process.env.PATH||'').split(path.delimiter)){
  if(!path.isAbsolute(dir))continue;
  const file=path.join(dir,name);
  if(fileStat(file)?.isFile())return file;
 }
 return null;
}

function childEnv(){
 const env={...process.env};
 for(const key of Object.keys(env))if(['OPENAI_API_KEY','CODEX_API_KEY','MIGO_OPENAI_SESSION_KEY'].includes(key.toUpperCase()))delete env[key];
 return env;
}

function run(binary,args,{cwd,input='',timeout=10000,idleTimeout=false,timing=null}={}){
 X.check();
 return new Promise((resolve,reject)=>{
  const child=spawn(binary,args,{cwd,env:childEnv(),windowsHide:true,stdio:['pipe','pipe','pipe']});
  let stdout='',stderr='',settled=false,notifyClosed;
  const closed=new Promise(done=>{notifyClosed=done;});
  let drainTimer;
  const finish=(error,code)=>{
   if(settled)return;
   settled=true;
   clearInterval(poll);clearTimeout(timer);
   if(error){child.kill();if(timing)error.response_timing=timing.finish();reject(error);}
   else resolve({code,stdout,stderr,...(timing?{response_timing:timing.finish()}:{})});
  };
  const poll=setInterval(()=>{try{X.check();}catch(error){finish(error);}},100);
  const timer=setTimeout(()=>finish(fail('TIMEOUT','本机 Codex 响应超时，可以重试。')),timeout);
  child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
  child.stdout.on('data',part=>{
   if(settled)return;
   if(idleTimeout)timer.refresh();
   stdout+=part;
   if(stdout.length>2*1024*1024){finish(fail('RESPONSE','本机 Codex 返回的内容过长。'));return;}
   try{
    timing?.lines(part);
    if(timing?.canDeliver()){
     X.check();
     settled=true;clearInterval(poll);clearTimeout(timer);
     // The protocol has completed. Continue draining pipes, keeping the session
     // and its temporary directory alive until the CLI has finished cleanup.
     drainTimer=setTimeout(()=>child.kill(),15000);
     drainTimer.unref();
     resolve({code:null,terminalTurn:true,stdout,stderr,closed});
    }
   }catch(error){finish(error);}
  });
  child.stderr.on('data',part=>{stderr=(stderr+part).slice(-16000);});
  child.on('error',()=>finish(fail('START','无法启动本机 Codex，请检查 Codex 安装。')));
  child.on('spawn',()=>timing?.spawned());
  child.on('close',code=>{
   clearTimeout(drainTimer);notifyClosed();
   if(settled)return;
   try{timing?.exited();finish(null,code);}catch(error){finish(error);}
  });
  child.stdin.on('error',()=>{});
  child.stdin.end(input);
 });
}

let verifiedBinary=null;
async function checkLogin(binary=locate()){
 if(!binary)throw fail('MISSING','没有找到本机 Codex，请先安装 Codex 桌面应用。');
 const {code,stdout,stderr}=await run(binary,['login','status']);
 const output=stdout+'\n'+stderr;
 if(code===0&&/logged in using chatgpt/i.test(output))return binary;
 if(/could not find home directory/i.test(output))throw fail('PROFILE','当前进程无法访问 Windows 用户的 Codex 登录配置。');
 throw fail('LOGIN','请在本机 Codex 中使用 ChatGPT 账号登录，再测试连接。');
}

function prompt(payload,session){
 return [
  session?.mode==='resume'?
   '继续当前 Migo 动作会话。用已保存的对话理解指代和已确认的要求。当前用户指令、程序绑定的父版和工具结果优先于历史草稿；只有当前指令授权制作时才设计动作。':
   '你为 Migo 动作 Agent 提供文本模型回复。依据下面的消息执行本轮请求。',
  '只返回一个合法 JSON 对象。不要执行命令、读写文件或调用外部工具。对动作工具的请求按 Migo 消息要求写入 JSON，由 Migo 执行。',
  'JSON 消息按原始角色和顺序提供。遵循 system 的任务说明，再回答最后一条 user 消息。',
  JSON.stringify(payload.messages.map(({role,content})=>({role,content})))
 ].join('\n');
}

function parse({code,terminalTurn=false,stdout,stderr,response_timing},session){
 const events=stdout.split(/\r?\n/).map(line=>{try{return JSON.parse(line);}catch{return null;}}).filter(Boolean);
 const completed=events.findLast(event=>event.type==='turn.completed');
 const failure=events.findLast(event=>event.type==='turn.failed'||event.type==='error');
 const errorText=(failure?.error?.message||failure?.message||'')+'\n'+stderr;
 if(!completed||(!terminalTurn&&code!==0)||events.findLast(e=>e.type==='turn.failed'||e.type==='turn.completed')?.type==='turn.failed'){
  if(session?.mode==='resume'&&response_timing?.turn_started_ms===null&&
    /no (?:recorded )?(?:session|rollout) (?:was )?found|(?:session|thread|rollout) (?:was )?not found|could not find (?:the )?(?:session|thread|rollout)/i.test(errorText))
   throw fail('SESSION_MISSING','本机 Codex 的旧会话记录已不可用，正在按 Migo 保存的任务状态恢复。');
  if(/unauthorized|\b401\b|not logged in|failed to refresh token/i.test(errorText))throw fail('LOGIN','Codex 登录已失效，请重新登录后测试连接。');
  if(/model.{0,140}(not supported|not available|does not exist|not found)|unsupported model/i.test(errorText))throw fail('MODEL','当前 Codex 账号无法使用 GPT‑6.2 Sol。');
  if(/\b429\b|usage limit|rate limit|quota/i.test(errorText))throw fail('QUOTA','Codex 当前用量达到上限，请稍后再试。');
  throw fail('CONNECTION','本机 Codex 未能完成请求，请检查 Codex 登录与网络。');
 }
 const last=events.findLast(event=>event.type==='item.completed'&&event.item?.type==='agent_message');
 if(typeof last?.item.text!=='string'||!last.item.text.trim())throw fail('RESPONSE','本机 Codex 没有返回有效内容。');
 const content=last.item.text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/,'$1');
 const usage=completed.usage;
 return {status:200,text:JSON.stringify({model:MODEL,choices:[{finish_reason:'stop',message:{role:'assistant',content}}],
  usage:Number.isFinite(usage?.input_tokens)&&Number.isFinite(usage?.output_tokens)?{prompt_tokens:usage.input_tokens,completion_tokens:usage.output_tokens}:null})};
}

async function ready(recheckLogin=false){
 require('./network-transport.cjs').modelNetworkAllowed();
 const binary=locate();
 if(!verifiedBinary||verifiedBinary!==binary||recheckLogin)verifiedBinary=await checkLogin(binary);
 return binary;
}

const motionInstructions=path.join(__dirname,'codex-motion-instructions.txt');
function compactMotionInstructions(planner,session,phase){
 return session.mode==='start'&&phase==='r15_first_draft'&&planner?.role==='designer'&&
  require('./r15-publication.cjs').isQuick(planner.publication_policy)&&
  planner.first_draft_policy===require('./r15-first-draft.cjs').POLICY&&
  !planner.feedback&&!planner.selected_parent&&!planner.clarification_context&&!planner.resume_basis&&
  fileStat(motionInstructions)?.isFile()===true;
}
function argumentsFor(cwd,session,effort,compact){
 const args=['--ask-for-approval','never','exec','--model',MODEL,'--sandbox','read-only','--skip-git-repo-check',
  '--cd',cwd,'--ignore-user-config','--disable','shell_tool','-c','web_search="disabled"',
  '-c',`model_reasoning_effort="${effort}"`,'--json'];
 if(session.mode==='ephemeral')args.push('--ephemeral');
 if(session.mode==='resume'){
  if(!Memory.uuid(session.threadId))throw fail('SESSION','本机 Codex 会话标识无效。');
  args.push('resume',session.threadId);
 }
 if(compact)args.push('-c','model_instructions_file='+JSON.stringify(motionInstructions));
 args.push('-');
 return args;
}

const drainingThreads=new Map();

async function invoke(binary,payload,{session={mode:'ephemeral'},preflightMs=0,runner=run}={}){
 const deadline=X.current().deadline;
 X.check();
 if(session.mode==='resume'&&drainingThreads.has(session.threadId)){
  // A resumed CLI must not write to the same thread while its predecessor exits.
  await X.measureAsync('codex_previous_process_drain',()=>drainingThreads.get(session.threadId));
  X.check();
 }
 let closed=null;
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'migo-codex-'));
 try{
  const planner=X.current().groupPlannerInput;
  const policy=require('./gpt-effort.cjs');
  const effort=policy.resolve(payload.reasoning_effort,planner);
  const compact=compactMotionInstructions(planner,session,X.current().modelPhase);
  const args=argumentsFor(cwd,session,effort,compact),input=prompt(payload,session);
  const detailedCreate=planner?.role==='designer'&&policy.resolve('auto',planner)==='medium'&&
   (planner.first_draft_policy||planner.independent_opening||planner.conversation_decision?.operation==='create');
  // A progressing detailed design can use its configured job budget. For an
  // unlimited job, detect an unresponsive transport rather than capping a turn.
  const idleTimeout=Boolean(detailedCreate&&!deadline);
  const timeout=detailedCreate?(deadline?Math.max(1,deadline-Date.now()):120000):Math.max(1,Math.min(60000,deadline?deadline-Date.now():60000));
  let threadId=session.threadId||null,saved=false;
  const timing=require('./codex-timing.cjs').track({timeout,preflight:preflightMs,onEvent(event){
   if(event.type!=='thread.started'||session.mode==='ephemeral')return;
   if(!Memory.uuid(event.thread_id)||threadId&&threadId!==event.thread_id)
    throw fail('SESSION','本机 Codex 返回了不匹配的会话，已停止。');
   threadId=event.thread_id;
   if(!saved)saved=Memory.remember(session,threadId);
  }});
  const metadata=()=>({...timing.finish(),instruction_profile:compact?'migo-motion':'codex-default',reasoning_effort:effort,timeout_basis:idleTimeout?'transport_idle':'wall',session_mode:session.mode,thread_id:threadId,memory_saved:saved});
  try{
   const result=await runner(binary,args,{cwd,input,timeout,idleTimeout,timing});
   if(result.closed){
    closed=result.closed;
    if(threadId&&session.mode!=='ephemeral'){
     drainingThreads.set(threadId,closed);
     closed.then(()=>{if(drainingThreads.get(threadId)===closed)drainingThreads.delete(threadId);});
    }
   }
   const response=parse({...result,response_timing:metadata()},session);
   if(threadId&&!saved)saved=Memory.remember(session,threadId);
   return {...response,response_timing:{...metadata(),delivery_basis:result.terminalTurn?'turn.completed':'process_close'}};
  }catch(error){error.response_timing=metadata();throw error;}
 }finally{
  const cleanup=()=>{if(path.dirname(cwd)===path.resolve(os.tmpdir())&&path.basename(cwd).startsWith('migo-codex-'))try{fs.rmdirSync(cwd);}catch{}};
  if(closed)closed.then(cleanup);else cleanup();
 }
}

async function request(payload,{recheckLogin=false,preflightMs=0,session}={}){
 if(payload.model!==MODEL)throw fail('MODEL','本机 Codex 接口只使用 GPT‑6.2 Sol。');
 return invoke(await ready(recheckLogin),payload,{preflightMs,session});
}

module.exports={MODEL,BASE_URL,CHAT_URL,locate,ready,request,invoke,runTransport:run};
