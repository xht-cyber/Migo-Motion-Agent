'use strict';
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {resolveFollowup,auditRevision,isStandaloneRequest,isClarificationReply}=require('./conversation.cjs');
const {classifyIntent,explainQuestion}=require('./assistant.cjs');
const ParentSelection=require('../backend/r15-parent-selection.cjs'),X=require('../backend/execution-context.cjs');
function createService({dataDir,parse,generate,resolve,revise,explain,semanticModel=null,nativeState=()=>({})}={}){
 const agent=new Proxy({},{get:(_,key)=>require('../backend/agent.cjs')[key]}),model=require('../backend/model.cjs');
 const generatedMode=arguments[0]?.bodyGroup?.r12===true;const customParser=!!parse&&parse!==agent.parse;
 const isR15=()=>arguments[0]?.bodyGroup?.r15===true||X.current().r15Main===true;
 parse=parse||((...args)=>require('../backend/agent.cjs').parse(...args));generate=generate||(p=>p.r12_plan?require('../backend/execution-context.cjs').measureAsync('seal_and_save_total',()=>require('../backend/r12-store.cjs').generate(path.join(dataDir,'results'),p)):p.action_request?require('../backend/action-store.cjs').generate(path.join(dataDir,'results'),p):p.unified_plan?require('../backend/unified-store.cjs').generate(path.join(dataDir,'results'),p):p.eye_plan?require('../backend/eye-store.cjs').generate(path.join(dataDir,'results'),p):agent.generate(p,{outputRoot:path.join(dataDir,'results')}));resolve=resolve||((t,p,options)=>resolveFollowup(t,p,{model,...options}));
 const suppliedResolve=arguments[0]?.resolve;
 if(!suppliedResolve)resolve=async(text,previous,{clarification=null}={})=>{
  if(!previous||clarification?.kind==='new')return resolveFollowup(text,previous,{model,clarification});
  if(!previous.result||!['PASS','PASS_WITH_WARNINGS'].includes(previous.result.status))return{kind:'edit',decision:'clarify',message:'需要先生成并检查上一方案，才能证明修改前后的曲线。',question:'请先生成上一方案，或发送一个完整的新动作需求。'};
  const R=require('../backend/revision.cjs'),base=require('../backend/revision-proof.cjs').load(results,previous.result.run_id);
  const request=clarification?[clarification.root_request,...clarification.turns.filter(t=>t.role==='user').map(t=>t.text),text].join('；'):text;
  try{const changes=previous.parsed?.revision?.decision?.changes||[],focus=changes.length===1?{stage:changes[0].stage,part:changes[0].part,parameter:changes[0].parameter}:null;
   const local=require('./edit-intent.cjs').resolve(request,base.spec,{focus});if(local?.blocked)return{kind:'edit',decision:'clarify',message:'本次未修改方案。',question:local.question,request:''};
   const resolved=local?.resolved||request,d=local?.decision||await (revise||R.parse)(request,base.spec,{model});if(d.decision==='clarify')return{...d,kind:'edit',request:''};const prepared=R.prepare(resolved,base,d);if(local?.binding)prepared.reference_binding=local.binding;return{decision:'ready',kind:'edit',message:local?.binding?'本次按上文定位：'+local.resolved+'。其余参数保留。':prepared.message,question:'',request:resolved,prepared};}
  catch(e){if(['REVISION_SCOPE','INVALID_SPEC','DURATION_MISMATCH','STAGE_TOO_SHORT'].includes(e.code))return{kind:'edit',decision:'clarify',message:e.message,question:'请明确要修改的阶段、部位和最终数值；其余要求保持。',request:''};throw e;}
 };
 explain=explain||((text,messages)=>explainQuestion(text,{messages,agent,model}));
 const sessions=path.join(dataDir,'conversations'),results=path.join(dataDir,'results');fs.mkdirSync(sessions,{recursive:true});fs.mkdirSync(results,{recursive:true});
 let legacy=null;const fallback=(req,res)=>{legacy=legacy||require('../backend/server.cjs').createServer({outputRoot:results});return legacy.listeners('request')[0](req,res);};let busy=null;
 const idOK=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id),file=id=>{if(!idOK(id))throw Error('会话编号无效。');return path.join(sessions,id+'.json');};
 const write=async c=>{const context=require('../backend/execution-context.cjs');context.check();if(generatedMode||context.current().r12Main===true)require('./task-store.cjs').ensure(c,{generated:true});if(busy?.phase)context.current().onPhase?.(busy.phase);for(const m of c.messages||[])if(m.role==='assistant'&&m.status!=='pending'){require('./task-store.cjs').finish(c,m);require('./working-task.cjs').update(c,m);}return require('./conversation-store.cjs').write(dataDir,c);};
 const read=id=>{let c;try{c=JSON.parse(fs.readFileSync(file(id),'utf8'));}catch(e){try{c=JSON.parse(fs.readFileSync(file(id)+'.bak','utf8'));c.recovery_notice='本地记录损坏，已从最近备份读取；最近一轮内容可能缺失。';}catch{throw Object.assign(Error('这条会话记录损坏，且没有可读取的备份；未覆盖原文件'),{code:'CONVERSATION_CORRUPT'});}}require('./task-store.cjs').ensure(c,{generated:generatedMode||require('../backend/execution-context.cjs').current().r12Main===true});const X=require('../backend/execution-context.cjs'),Records=require('./job-records.cjs');require('./delivery-recovery.cjs').projectConversation(c,id=>Records.readJob(dataDir,id),{currentJob:X.current().jobId,recoverUnownedPending:!busy});for(const m of c.messages||[])if(m.status!=='pending')require('./working-task.cjs').update(c,m);return c;};
 const fresh=async()=>await write({id:crypto.randomUUID(),title:'新动作对话',created_at:new Date().toISOString(),messages:[]});
 const list=require('./session-list.cjs').sessionList(sessions),historyReads=new Map();
 const {readArtifact}=require('./artifact-reader.cjs');
 const publicDir=path.resolve(__dirname,'../public');
 const server=http.createServer(async(req,res)=>{
  const host=req.headers.host,port=req.socket.localPort,headers={'Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
  const send=(code,x)=>{
   if(isR15()&&Array.isArray(x?.messages))x={...x,motion_parent:ParentSelection.forDisplay(x)};
   else if(isR15()&&Array.isArray(x?.conversation?.messages))
    x={...x,conversation:{...x.conversation,motion_parent:ParentSelection.forDisplay(x.conversation)}};
   res.writeHead(code,{...headers,'Content-Type':'application/json;charset=utf-8'});res.end(JSON.stringify(x));
  };
  if(!['127.0.0.1:'+port,'localhost:'+port].includes(host))return send(403,{message:'仅限本机访问。'});
  const url=new URL(req.url,'http://'+host);
  try{
   if(req.method==='GET'&&['/','/app.js','/failure-summary.js','/preview-ui.js','/style.css','/brand-mark.svg'].includes(url.pathname)){const name=url.pathname==='/'?'index.html':url.pathname.slice(1),types={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml'};res.writeHead(200,{...headers,'Content-Type':types[name.split('.').at(-1)]+';charset=utf-8'});return fs.createReadStream(path.join(publicDir,name)).pipe(res);}
   if(req.method==='GET'&&url.pathname.startsWith('/preview-assets/')){
    const name=url.pathname.slice('/preview-assets/'.length),allowed=['math.js','eye-motion.js','avatar-head.js','avatar-real.js','avatar-calibration-data.json','avatar-calibration.js','avatar.js','avatar-maya.js','body-kinematics.js','body-overlay.js','body-model-v1.json','model-data.json','manifest.json'];
    if(!allowed.includes(name))return send(404,{message:'预览资源不存在。'});
    const file=path.join(publicDir,'preview-assets',name);if(!fs.existsSync(file))return send(404,{message:'预览资源未打包。'});
    res.writeHead(200,{...headers,'Content-Type':name.endsWith('.js')?'text/javascript;charset=utf-8':'application/json;charset=utf-8'});return fs.createReadStream(file).pipe(res);
   }
   if(req.method==='GET'&&url.pathname.startsWith('/desk/preview/')){
    const id=url.pathname.slice('/desk/preview/'.length);
    if(!/^N_\d+_[a-f0-9]+$/.test(id))return send(404,{message:'动作编号无效'});
    return send(200,await readArtifact(results,'preview',{id}));
   }
   if(req.method==='GET'&&url.pathname==='/api/history'){
    const deferLegacy=generatedMode||require('../backend/execution-context.cjs').current().r12Main===true;
    if(!historyReads.has(deferLegacy))historyReads.set(deferLegacy,
     readArtifact(results,'history',{deferLegacy}).finally(()=>historyReads.delete(deferLegacy)));
    return send(200,await historyReads.get(deferLegacy));
   }
   if(req.method==='GET'&&url.pathname.startsWith('/files/')){if(!/^\/files\/N_\d+_[a-f0-9]+\/[A-Za-z0-9_.-]+$/.test(url.pathname))return send(404,{message:'文件不存在'});const d=require('../backend/artifact-http.cjs').download(results,url);res.writeHead(200,{...headers,'Content-Type':d.file.endsWith('.zip')?'application/zip':'application/json;charset=utf-8',...(url.searchParams.has('download')?{'Content-Disposition':'attachment; filename=\"'+d.file+'\"'}:{})});return res.end(d.bytes);}
   if(req.method==='GET'&&url.pathname==='/api/info')return send(200,{app:'migo-motion-agent',version:require('../package.json').version,catalog:[],model:model.settings().model});
   if(req.method==='GET'&&url.pathname==='/desk/info'){const s=model.settings();return send(200,{app:'migo-motion-agent-desktop',version:require('../package.json').version,engine:customParser?agent.VERSION:'migo-unified-generated-1',provider:model.providerName(s),model:s.model,catalog:customParser?agent.catalog:[],busy,configured:model.configured(s),...nativeState()});}
   if(req.method==='GET'&&url.pathname==='/desk/sessions')return send(200,await list());
   if(req.method==='GET'&&url.pathname.startsWith('/desk/session/'))return send(200,read(url.pathname.slice('/desk/session/'.length)));
   if(req.method!=='POST'||!['/desk/sessions','/desk/chat','/desk/generate','/desk/import','/desk/select-version','/desk/delete-session','/desk/rename-session'].includes(url.pathname))return send(404,{message:'接口不存在。'});
   if(req.headers.origin&&req.headers.origin!=='http://'+host)return send(403,{message:'不支持跨站请求。'});
   if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return send(415,{message:'需要JSON请求。'});
   let size=0,chunks=[];for await(const c of req){size+=c.length;if(size>16000)return send(413,{message:'输入过长。'});chunks.push(c);}const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   if(url.pathname==='/desk/sessions')return send(200,await fresh());
   if(busy)return send(409,{message:'当前动作还在处理，请稍候。'});
   if(url.pathname==='/desk/rename-session'){
    const target=file(body.conversationId);
    if(!fs.existsSync(target))return send(404,{message:'这条对话已不存在，请刷新列表。'});
    const title=typeof body.title==='string'?body.title.trim():'';
    if(!title||title.length>60||/[\u0000-\u001f\u007f]/.test(title))return send(400,{message:'请输入1～60个字符的单行对话名称。'});
    const c=JSON.parse(fs.readFileSync(target,'utf8'));if(c.id!==body.conversationId)throw Error('会话编号不匹配。');
    c.title=title;c.title_custom=true;await write(c);
    return send(200,{renamed:true,conversationId:c.id,title:c.title,updated_at:c.updated_at});
   }
   if(url.pathname==='/desk/delete-session'){
    const target=file(body.conversationId);
    if(!fs.existsSync(target))return send(404,{message:'这条对话已不存在，请刷新列表。'});
    fs.unlinkSync(target);for(const suffix of ['.bak','.tmp'])fs.rmSync(target+suffix,{force:true});
    require('../backend/codex-session.cjs').forget(dataDir,body.conversationId);
    return send(200,{deleted:true,conversationId:body.conversationId});
   }
   if(url.pathname==='/desk/select-version'){const c=read(body.conversationId);const m=c.messages.find(m=>m.result?.run_id===body.runId&&m.parsed?.r12_plan&&['PASS','PASS_WITH_WARNINGS'].includes(m.result.status)&&m.status!=='error'&&!m.task_cancelled);if(m){require('../backend/artifact-store.cjs').inspect(results,body.runId);require('./task-store.cjs').ensure(c).selected_eye_run={run_id:body.runId,explicit:true,at:new Date().toISOString()};return send(200,{conversation:await write(c),selectedRunId:body.runId});}if(require('./body-group-selection.cjs').successful(c).some(m=>m.result.run_id===body.runId))require('./body-group-selection.cjs').select(c,body.runId,results);require('./eye-workflow.cjs').select(c,body.runId,results);return send(200,{conversation:await write(c),selectedRunId:body.runId});}
   if(url.pathname==='/desk/import'){
    const id=body.runId;if(!/^N_[\d]+_[a-f0-9]+$/.test(id))throw Error('生成记录编号无效。');const accepted=require('../backend/artifact-store.cjs').inspect(results,id),dir=path.join(results,id),r=accepted.record,c=await fresh();if(r.r12)require('./task-store.cjs').ensure(c);c.title=r.input.slice(0,32);c.messages.push({id:crypto.randomUUID(),role:'user',text:r.input,created_at:r.created_at});
    let result;if(r.status==='REJECTED')result={run_id:id,status:r.status,...r.failure,repair:r.repair,revision:r.revision,files:r.generated_files||[]};else{const check=accepted.check,preview=r.artifact_kind==='eye-composition-1'?require('../backend/preview.cjs').load(results,id):JSON.parse(accepted.read('preview.json'));result={run_id:id,status:r.status,duration_s:r.actual_duration_s,spec:r.spec,sequence:r.sequence,schedule:r.schedule,repair:r.repair,revision:r.revision,preview,warnings:check.warnings,files:r.generated_files||[]};}
    if(accepted.unified?.style_state)result.style_summary={...accepted.unified.style_state,parent_run_id:accepted.manifest.parent_run_id,baseline_run_id:accepted.unified.style_state.neutral_run_id};
    if(r.artifact_kind==='eye-composition-1')result.eye_summary={logical_demo:true,parent_run_id:accepted.manifest.parent_run_id,version_id:r.plan_version.version_id,body_unchanged:true};
    c.messages.push({id:crypto.randomUUID(),role:'assistant',status:'done',request:r.input,parsed:r.artifact_kind==='eye-composition-1'?{...r,...(accepted.unified?{unified_plan:accepted.unified}:{}),eye_plan:accepted.eyePlan,...(r.r12?{decision:'ready',r12_plan:accepted.r12Plan,r12_source:JSON.parse(accepted.read('r12-source.json'))}:{eye_source:JSON.parse(accepted.read('eye-source.json'))})}:r,result,created_at:r.created_at});return send(200,await write(c));
   }
   if(url.pathname==='/desk/generate'&&['dialogue','explain'].includes(body.intent))return send(409,{message:'对话模式不生成动作，请切换到创作模式后再生成。'});
   const c=read(body.conversationId);busy={conversationId:c.id,phase:url.pathname==='/desk/chat'?'解析需求':'生成与检查'};
   let message;
   try{
    if(url.pathname==='/desk/chat'){
     let text=body.text;const originalText=text;if(typeof text!=='string'||text.trim().length<1||text.length>1000)throw Error('请输入1～1000字的内容。');
     const r12Active=generatedMode||require('../backend/execution-context.cjs').current().r12Main===true;const taskState=r12Active?{boundary:0}:require('./task-state.cjs').state(c.messages),stored=require('./task-store.cjs').ensure(c).current,rootIndex=stored&&stored.status!=='CANCELLED'?c.messages.findIndex(m=>m.id===stored.root_message_id):-1,activeMessages=c.messages.slice(rootIndex>=0?Math.max(0,rootIndex-(c.messages[rootIndex].role==='assistant'?1:0)):Math.max(0,taskState.boundary));
     let previous=[...activeMessages].reverse().find(m=>m.role==='assistant'&&m.parsed?.decision==='ready'&&m.parsed?.spec&&m.status!=='error');
     const lastAssistant=[...activeMessages].reverse().find(m=>m.role==='assistant'&&m.context_kind!=='explain'&&m.type!=='explanation'&&m.type!=='mode_hint');
     const pending=lastAssistant?.status!=='error'&&!lastAssistant?.parsed?.validation_error&&lastAssistant?.parsed?.decision==='clarify'?lastAssistant.clarification_context:null;
     const replying=!r12Active&&!!pending&&isClarificationReply(text,agent),standalone=!r12Active&&!replying&&isStandaloneRequest(text,agent);
     const savedBase=replying&&pending.kind==='edit'?c.messages.find(m=>m.id===pending.base_message_id):previous;
     // Follow-up edits refer to the accepted motion, including checked timing
     // repairs. Never mutate the saved original request or a failed proposal.
     let base=savedBase?.result?.spec&&['PASS','PASS_WITH_WARNINGS'].includes(savedBase.result.status)?{...savedBase,parsed:{...savedBase.parsed,spec:savedBase.result.spec}}:savedBase;
     const parentChoice=isR15()?ParentSelection.resolve(c,text,body.baseRunId):null;
     const selectedRun=parentChoice?parentChoice.run_id:body.baseRunId||c.taskStore?.selected_eye_run?.run_id;
     let decision=(r12Active?require('./r12-turn.cjs'):require('./turn-decision.cjs')).decide(text,{messages:c.messages,mode:body.intent||'auto',context:body.context===true,selected:selectedRun});const selected=r12Active?{explicit:false}:require('./task-state.cjs').selectedOperation(text,c.messages);if(selected.explicit&&selected.record){previous=selected.record;base=selected.record.result?.spec?{...selected.record,parsed:{...selected.record.parsed,spec:selected.record.result.spec}}:selected.record;}let intent=r12Active?(['dialogue','explain'].includes(body.intent)?'explain':'motion'):classifyIntent(text,{mode:body.intent||'auto'});const recent=c.messages.slice();
     c.messages.push({id:crypto.randomUUID(),role:'user',text:text.trim(),intent,created_at:new Date().toISOString()});if(!c.title_custom&&c.messages.filter(m=>m.role==='user').length===1)c.title=text.slice(0,32);
     message={id:crypto.randomUUID(),role:'assistant',status:'pending',request:text.trim(),created_at:new Date().toISOString(),job_id:X.current().jobId||null,turn_decision:decision};if(!parentChoice&&body.baseRunId)decision.target.run_id=body.baseRunId;c.messages.push(message);const execution=X.current(),chat=require('./unified-chat.cjs');
     const modelDialogue=body.entry==='unified'&&execution.r15ProgramPublication===true;
     const generationMode=body.generationMode==='ordinary'?'ordinary':'quick';
     if(modelDialogue)c.generation_mode=message.generation_mode=generationMode;
     if(body.entry==='unified')execution.unifiedDialogue=chat.context({id:c.id,messages:recent,taskStore:c.taskStore},body.baseRunId,
      {parentChoice,...(modelDialogue?{dataDir}:{})});
     const explicitDiscussion=modelDialogue&&require('../backend/r15-bailian-dialogue.cjs').readOnlyRequest(text.trim())&&
      require('../backend/model.cjs').providerId(require('../backend/model.cjs').settings())==='bailian';
     if(modelDialogue&&decision.primary!=='cancel'&&(explicitDiscussion||decision.primary==='explain'||chat.isFailureInquiry(text.trim(),{hasFailure:!!execution.unifiedDialogue.recorded_failure}))){
      message.entry='unified';message.type='explanation';message.context_kind='explain';
      await write(c);
      message.answer=await require('../backend/r15-workflow.cjs').explain(text,c,{results,baseRunId:body.baseRunId,
       ...(parentChoice?{parentChoice}:{})});
      message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});
     }
     const taskBefore=structuredClone(c.taskStore);require('./task-store.cjs').begin(c,decision,message.id);if(body.entry==='unified'){message.entry='unified';require('./working-task.cjs').begin(c,message,c.messages.filter(m=>m.role==='user').at(-1));execution.workingTask=require('./working-task.cjs').context(c);execution.saveWorkingDraft=async update=>{const W=require('./working-task.cjs');if(update.dialogue_decision){const decision=update.dialogue_decision;W.applyDecision(c,message,decision,{validatedNewCommission:update.dialogue_transition_verified===true,explicitlyAbandonsPending:update.dialogue_transition_verified===true,supersedePendingQuestion:update.supersede_pending_question,userMessageId:c.messages.filter(m=>m.role==='user').at(-1)?.id,referencedTurnIds:decision.intent?.requirements?.map(r=>r.source_turn_id).filter(Boolean)||[]});}W.recordPatch(c.working_task,Object.fromEntries(Object.entries(update).filter(([k])=>!['dialogue_decision','dialogue_transition_verified','supersede_pending_question'].includes(k))));execution.workingTask=W.context(c);await write(c);};}execution.preferences=c.taskStore.preferences;execution.taskSummary=require('./task-store.cjs').summary(c);await write(c);

     if(body.entry==='unified')execution.saveCandidatePreview=snapshot=>{
      if(snapshot)message.candidate_preview=snapshot;
      else delete message.candidate_preview;
     };
     if(r12Active&&decision.primary==='cancel'){if(c.working_task){c.working_task.status='CANCELLED';c.working_task.pending_question=null;}message.type='explanation';message.context_kind='explain';message.answer={topic:'任务已取消',text:'已取消当前制作或修改任务；已有成功版本仍可预览和下载。',followups:[]};message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(r12Active&&decision.primary==='explain'){message.type='explanation';message.context_kind='explain';message.answer=require('../backend/failure-fact.cjs').direct(text,recent)||require('../backend/r12-workflow.cjs').describe(text,c,results,body.baseRunId);message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(execution.r12Main&&!['dialogue','explain'].includes(body.intent||'auto')&&!['explain','cancel'].includes(decision.primary)){
      message.operation_context={schema:'r12-operation',original_input:originalText,selected_run_id:selectedRun||null,
       ...(parentChoice?{selection_source:parentChoice.source}:{})};
      message.mode=body.intent||'auto';
      message.parsed=await require('../backend/r12-workflow.cjs').handle(text,c,{results,baseRunId:body.baseRunId,
       operation:decision.primary,generationMode,...(parentChoice?{parentChoice}:{})});
      message.context_kind=message.parsed.decision==='clarify'?'clarification':message.parsed.r12_plan?.operation==='modify'?'edit':'new';
      if(body.entry==='unified'&&['explain','cancel'].includes(message.parsed.r12_plan?.operation)){
       message.type='explanation';message.context_kind='explain';message.answer={topic:'对话',text:message.parsed.r12_plan.question||message.parsed.message,followups:[]};
       if(message.parsed.r12_plan.operation==='explain')c.taskStore=taskBefore;
      }
      message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});
     }
     const orchestrationCandidate=require('../backend/action-workflow.cjs').candidate(text,c,body.intent||'auto',body.baseRunId)&&!['explain','cancel'].includes(decision.primary);const irCandidate=!orchestrationCandidate&&require('../backend/request-ir-entry.cjs').candidate(text,c,body.intent||'auto')&&decision.primary!=='explain'&&decision.primary!=='cancel';message.operation_context={schema:'request-operation-1',original_input:originalText,operation:decision.primary,target:decision.target,selected_run_id:body.baseRunId||c.taskStore?.selected_group_run?.run_id||null};
     const styleCandidate=require('../backend/style-language.cjs').requested(text),unifiedCandidate=styleCandidate||require('../backend/unified-language.cjs').candidate(text,c,body.baseRunId);message.mode=body.intent||'auto';if(semanticModel&&!orchestrationCandidate&&!irCandidate&&!unifiedCandidate&&!require('./eye-workflow.cjs').requested(text)){const resolved=await require('./turn-decision.cjs').resolve(text,{messages:recent,mode:body.intent||'auto',context:body.context===true},semanticModel);if(resolved.semantic||resolved.ambiguity||resolved.routing_error){decision=resolved;message.turn_decision=decision;c.taskStore=taskBefore;require('./task-store.cjs').begin(c,decision,message.id);execution.taskSummary=require('./task-store.cjs').summary(c);await write(c);}}
     if(decision.primary==='new'&&['create','auto'].includes(body.intent||'auto'))intent='motion';
     if(require('../backend/requirement-contract.cjs').localIntent(text)==='explain'||decision.semantic&&decision.primary==='explain'||decision.primary==='explain'&&require('./body-group-selection.cjs').successful(c).length)intent='explain';
     if(decision.primary==='new'){const contract=require('../backend/requirement-contract.cjs').create(text,{task_id:c.taskStore.current?.id||null});message.requirement_contract=contract;execution.requirementContract=contract;}
     if(decision.routing_error){message.status='error';message.error=decision.routing_error.message;message.error_code=decision.routing_error.code;await write(c);return send(400,{message:message.error,code:message.error_code,conversation:c});}
     if(!orchestrationCandidate&&!irCandidate&&!unifiedCandidate&&!require('./eye-workflow.cjs').requested(text)&&(decision.ambiguity||decision.needs_target&&!require('./body-group-selection.cjs').successful(c).length)){message.notice=decision.ambiguity||'本会话没有可定位的修改对象，请提供原方案。';message.unhandled_actions=decision.actions.map(a=>a.text);message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(decision.primary==='cancel'){message.type='explanation';message.context_kind='explain';const rest=decision.actions.filter(a=>a.kind!=='cancel');let answer={text:'已取消当前制作或修改任务。',topic:'任务已取消',followups:[]};if(rest.length){const q=rest.map(a=>a.text).join('；');if(rest.some(a=>['new','revise','rewrite'].includes(a.kind))){message.unhandled_actions=rest.map(a=>a.text);answer.text+='这条还有新的制作要求：'+q+'。请作为下一条完整需求提交，以免和取消前的对象混淆。';}else{const follow=await explain(q,[...recent,{role:'user',text:originalText}]);answer={...follow,text:answer.text+'\n\n'+follow.text};}}message.answer=answer;message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     const knownFailure=require('../backend/failure-fact.cjs').direct(text,recent);if(knownFailure&&(['explain','dialogue'].includes(body.intent)||decision.primary==='explain')){message.type='explanation';message.context_kind='explain';message.answer=knownFailure;message.failure_fact=knownFailure.failure_fact;message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(['explain','dialogue'].includes(body.intent)||decision.primary==='explain'){const described=require('../backend/unified-workflow.cjs').describe(text,c,results,body.baseRunId);if(described&&/解释|说明|当前|这版/.test(text)){message.type='explanation';message.context_kind='explain';message.answer=described;message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}}
     if(orchestrationCandidate&&intent!=='explain'){message.parsed=await require('../backend/action-workflow.cjs').handle(text,c,{results,baseRunId:body.baseRunId,operation:decision.primary});message.context_kind=message.parsed.action_request.parent?'edit':'new';message.request_ir=message.parsed.action_request.request_ir;message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(irCandidate&&intent!=='explain'){message.parsed=await require('../backend/request-ir-entry.cjs').handle(text,c,{results,baseRunId:body.baseRunId,operation:decision.primary});message.context_kind=message.parsed.body_group_revision?'edit':'new';message.request_ir=message.parsed.request_ir||message.parsed.body_group?.request_ir;message.requirement_contract=message.parsed.requirement_contract;if(message.parsed.failure_fact)message.failure_fact=message.parsed.failure_fact;message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(styleCandidate&&!['explain','dialogue'].includes(body.intent)&&decision.primary!=='explain'){try{message.parsed=await require('../backend/style-entry.cjs').handle(text,c,{results,baseRunId:body.baseRunId});message.status='done';message.context_kind='style';}catch(e){if(!/^STYLE_|^EYE_|^BODY_GROUP_|^BODY_PLAN_INVALID/.test(e.code||''))throw e;message.status='error';message.error='风格没有发布：'+e.message+'。原成功版本保留。';message.error_code=e.code;message.parsed={decision:'unsupported',input:text,spec:null,message:message.error,unresolved_requirements:e.details||null};await write(c);return send(422,{conversation:c,messageId:message.id,code:e.code,message:message.error});}await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(unifiedCandidate&&!['explain','dialogue'].includes(body.intent)&&decision.primary!=='explain'){try{message.parsed=await require('../backend/unified-workflow.cjs').handle(text,c,{results,baseRunId:body.baseRunId});message.context_kind=message.parsed.unified_plan?.parent?'edit':'new';message.status='done';}catch(e){if(!/^UNIFIED_|^EYE_|^BODY_PLAN_INVALID/.test(e.code||''))throw e;message.parsed={decision:'unsupported',input:text,spec:null,message:'完整组合没有发布：'+e.message+'。已有成功版本保留。',unresolved_requirements:e.details||null};message.unified_error={code:e.code,details:e.details};message.status='error';message.error=message.parsed.message;message.error_code=e.code;await write(c);return send(422,{conversation:c,messageId:message.id,code:e.code,message:message.error});}await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(require('./eye-workflow.cjs').requested(text)){
      if(['dialogue','explain'].includes(body.intent)||decision.primary==='explain'){message.type='explanation';message.answer={text:'可以在成功身体版本上增加逻辑眨眼或视线。请在创作模式选择要修改的版本；身体和完整时长保持，眼部为未映射真实眼屏的示意。',followups:[]};message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
      try{message.parsed=await require('./eye-workflow.cjs').handle(text,c,{results,baseRunId:body.baseRunId});message.context_kind='edit';message.status='done';}catch(e){if(!/^EYE_|BODY_PLAN_INVALID/.test(e.code||''))throw e;message.parsed={decision:'unsupported',input:text,spec:null,message:e.message,unresolved_requirements:e.details||null};message.status='done';message.eye_error={code:e.code,details:e.details};}await write(c);return send(200,{conversation:c,messageId:message.id});
     }
     if(decision.target.ids&&(decision.target.missing?.length||decision.target.ids.length>1)&&['revise','rewrite'].includes(decision.primary)){message.notice='请指定一条存在的制作记录进行修改；当前点名：'+decision.target.ids.join('、')+'。没有采用最新记录替代。';message.unhandled_actions=decision.actions.map(a=>a.text);message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     const work=decision.actions.filter(a=>['new','revise','rewrite'].includes(a.kind)),questions=decision.actions.filter(a=>a.kind==='explain'||a.kind==='chat');
     if(decision.compound&&work.length>1&&!require('./body-group-selection.cjs').requested(text,decision,c)){message.notice='这条包含多个独立制作或修改要求：'+work.map(a=>a.text).join('；')+'。请明确合成一个顺序动作，还是分别输出；本次没有静默省略其中任何一项。';message.unhandled_actions=work.map(a=>a.text);message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(decision.compound&&work.length===1&&questions.length){text=work[0].text;message.request=text;message.supplementary_answers=[await explain(questions.map(a=>a.text).join('；'),recent)];}

     if(body.intent==='create'&&require('./entry-advice.cjs').matches(text)){message.type='explanation';message.context_kind='explain';message.answer=await explain(text.trim(),recent);message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(body.intent==='create'&&decision.primary!=='new'&&!(decision.primary==='explain'&&require('./body-group-selection.cjs').successful(c).length)&&!require('./body-group-selection.cjs').requested(text,decision,c)&&classifyIntent(text,{mode:'auto'})==='explain'){
      message.type='mode_hint';message.context_kind='mode_hint';message.notice='这条消息是在提问。请切换到对话模式获取解释或建议；创作模式请直接描述要制作的动作、顺序和参数。';message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});
     }
     if(intent==='explain'&&decision.semantic&&decision.primary==='new'){message.type='explanation';message.context_kind='explain';message.answer=await require('./action-advice.cjs').reply(text,{messages:recent,agent,semanticIntent:'design'});message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(intent==='explain'){
      busy.phase='讲解与答疑';message.type='explanation';message.context_kind='explain';await write(c);
      const described=require('./body-group-selection.cjs').resolve(c,text,{baseRunId:body.baseRunId});
      if(described.question)message.answer={text:described.question,topic:'选择动作版本',followups:[]};
      else if(described.message){const g=described.message.parsed.body_group;message.answer={text:g.high_plan.stages.map((s,i)=>s.kind==='hold'?s.name+'停留'+s.seconds+'秒':s.name+'：'+s.tasks.map(t=>(t.part==='left_arm'?'左手':'右手')+(t.kind==='oscillate_region'?'在头侧来回'+(t.cycles??2)+'次':'保持在腰侧')).join('，')).join('；')+'。最后统一回待机。',topic:'当前成功版本',followups:[]};message.explained_run=described.run_id;}
      else message.answer=await explain(text.trim(),recent);message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});
     }
     const GroupSelect=require('./body-group-selection.cjs'),productGroup=execution.bodyGroupProvider?.product;
     if(execution.bodyGroupProvider&&['create','auto'].includes(body.intent||'auto')&&(!productGroup||GroupSelect.requested(text,decision,c))){
      const unresolved=require('../backend/body-group-language.cjs').unsupported(text);if(unresolved.length){message.parsed={decision:'unsupported',input:text,spec:null,message:'以下要求尚不能完成：'+[...new Set(unresolved.map(r=>r.reason))].join('；')+'。未交付删减要求的替代动作。',unresolved_requirements:unresolved};message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
      const editing=require('../backend/body-group-language.cjs').isEdit(text)&&decision.primary!=='new',choice=GroupSelect.resolve(c,text,{baseRunId:body.baseRunId,newRequest:productGroup&&!editing});
      if(choice.question){message.notice=choice.question;message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
      const selectedBase=choice.run_id?require('../backend/artifact-store.cjs').inspect(results,choice.run_id):null;message.base_selection={run_id:choice.run_id,reason:choice.reason};
      if(editing&&!selectedBase){message.notice='请先选择一份成功的身体动作版本。';message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
      if(editing){const editRaw=require('../backend/body-group-edit-contract.cjs').extract(text,selectedBase.record.body_group.high_plan);if(editRaw.unsupported.length||!editRaw.changes.length){message.parsed={decision:'clarify',input:text,spec:null,message:'这次修改尚未执行，原成功版本保留。',question:editRaw.unsupported.map(r=>r.reason+'：'+r.text).join('；')||'请明确要修改哪个动作段。',edit_requirements:editRaw};message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}}
      message.parsed=await require('../backend/body-group-provider.cjs').handle(text,results,selectedBase);message.context_kind=message.parsed.body_group_revision?'edit':'new';message.requirement_contract=message.parsed.requirement_contract;message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});
     }
     if(!customParser&&require('../backend/body-agent.cjs').requested(text)){message.parsed=await parse(text);message.context_kind='new';message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(!customParser&&require('../backend/trajectory-agent.cjs').requested(text)){message.parsed=require('./action-advice.cjs').handoff(text.trim(),recent)||await parse(text);message.context_kind='new';message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(!customParser&&(require('../backend/design-request.cjs').rough(text)||decision.semantic&&decision.primary==='new')){const answer=await require('./action-advice.cjs').reply(text,{messages:recent,agent,semanticIntent:decision.semantic?'design':null});if(answer?.motion_advice){message.answer=answer;message.parsed=require('./action-advice.cjs').handoff(answer.motion_advice.creative_request,[...recent,{role:'assistant',id:message.id,answer}]);message.context_kind='new';}else{message.type='explanation';message.answer=answer;}message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     const advised=require('./action-advice.cjs').handoff(text.trim(),recent);if(advised){message.parsed=advised;message.context_kind='new';message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(require('../backend/instruction-reader.cjs').compile(text)||require('../backend/parallel-request.cjs').compile(text)){message.parsed=await parse(text);message.context_kind='new';message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     if(require('./dialogue-memory.cjs').isContinuation(text,recent)){const thread=require('./dialogue-memory.cjs').working([...recent,{role:'user',text}]);message.request=thread.text;message.context_kind='clarification';message.context_merged=true;message.request_binding={root_message_id:thread.message_id,amendment_message_ids:thread.amendments.map(a=>a.message_id),rule:'补充部位选择，保留原动作与时间关系'};message.parsed=await parse(message.request);message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     let edit=false,clarification=replying?structuredClone(pending):null;
     message.context_kind='new';
     if(replying||((decision.primary==='revise'||body.context===true||require('./edit-intent.cjs').isEdit(text)||/上一(?:版|条|个|次)?|刚才|其余不变|其他不变|只(?:改|把)|第[一二两三四五六七八\d]+(?:阶段|段).*(?:改|节奏|幅度|重复)|(?:左手|右手|左臂|右臂|头部|双臂).*(?:节奏|幅度|重复)/.test(text))&&previous&&!standalone)){
      const r=await resolve(text,replying&&pending.kind==='new'?null:base,{clarification});message.context_message=r.message;
      if(r.kind==='new'){clarification=null;}
      else{
       edit=r.kind==='edit'||(r.kind==='clarification'&&pending?.kind==='edit');
       if(!clarification)clarification={kind:edit?'edit':'new',root_request:text,base_message_id:edit?base?.id:null,turns:[]};
       else clarification.turns.push({role:'user',text});
       message.context_kind=r.kind;message.context_merged=r.decision==='ready';
      }
      if(r.decision==='clarify'){
       if(!clarification)clarification={kind:'new',root_request:text,base_message_id:null,turns:[]};
       clarification.turns.push({role:'assistant',text:[r.message,r.question].filter(Boolean).join('\n')});clarification.turns=clarification.turns.slice(-10);message.clarification_context=clarification;
       message.parsed={decision:'clarify',message:r.message,question:r.question,suggestions:[],notes:[],stages:[],spec:null};message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});
      }
      message.request=r.request;
      if(r.prepared){message.context_merged=false;message.parsed=r.prepared;message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});}
     }
     const parsed=await parse(message.request);
     if(edit&&parsed.decision==='ready'){
      const auditText=clarification?[clarification.root_request,...clarification.turns.filter(t=>t.role==='user').map(t=>t.text)].join('\n'):text;
      auditRevision(auditText,base?.parsed?.spec,parsed.spec,agent);
     }
     if(parsed.decision==='clarify'&&!parsed.validation_error){
      if(!clarification)clarification={kind:edit?'edit':'new',root_request:message.request,base_message_id:edit?base?.id:null,turns:[]};
      clarification.turns.push({role:'assistant',text:[parsed.message,parsed.question].filter(Boolean).join('\n')});clarification.turns=clarification.turns.slice(-10);message.clarification_context=clarification;
     }
     message.parsed=parsed;message.status='done';await write(c);return send(200,{conversation:c,messageId:message.id});
    }
    message=c.messages.find(m=>m.id===body.messageId&&m.role==='assistant');if(message?.status==='error'||message?.failure_fact&&message.failure_fact.artifact_status==='NOT_PUBLISHED'&&!(message.status==='cancelled'&&message.failure_fact.code==='CANCELLED'))return send(409,{message:'这份草稿已失败，不能直接再次生成。请查看失败事实或提交新的完整需求；旧成功版本保留。',code:'FAILED_CANDIDATE_NOT_GENERATABLE',failure_fact:message.failure_fact||require('../backend/failure-fact.cjs').fromMessage(message),conversation:c});if(!message?.parsed||message.parsed.decision!=='ready')throw Error('没有可生成的方案，请先描述动作。');
    if(message.result)return send(200,{conversation:c,messageId:message.id});
    if(message.task_cancelled||message.status==='cancelled'){const previous=message;message={id:crypto.randomUUID(),role:'assistant',created_at:new Date().toISOString(),request:previous.request,parsed:structuredClone(previous.parsed),context_kind:'new',explicit_retry:true,status:'pending'};c.messages.push(message);require('./task-store.cjs').begin(c,require('./turn-decision.cjs').decide(previous.request,{messages:[],mode:'create'}),message.id);}
    const afterPlan=c.messages.slice(c.messages.indexOf(message)+1).filter(m=>m.role==='user'),tasks=require('./task-state.cjs');
    if(afterPlan.some(m=>tasks.cancel(m.text||'')||tasks.futureRequest(m.text||'')||tasks.edit(m.text||'')))return send(409,{message:'这份待生成方案之后有取消、等待新需求或修改记录，不能把旧方案当成更新后的结果。请先核对最新方案；如确实要重用旧方案，请重新提交它的完整指令。',conversation:c});
    require('./turn-decision.cjs').authorize({operation:'generate',mode:body.intent||'auto'});message.job_id=require('../backend/execution-context.cjs').current().jobId||message.job_id;message.delivery_selection_before={selected_eye_run:c.taskStore?.selected_eye_run||null,selected_group_run:c.taskStore?.selected_group_run||null};message.status='pending';await write(c);message.result=message.parsed.revision?require('../backend/revision-proof.cjs').generate(message.parsed,{outputRoot:results}):await generate(message.parsed);message.status='done';delete message.error;if(message.result?.status==='REJECTED')require('../backend/failure-fact.cjs').attach(message,message.result,{input:message.request,job_id:message.job_id});if(message.parsed.eye_plan&&require('../backend/artifact-store.cjs').pass(message.result?.status))require('./task-store.cjs').ensure(c).selected_eye_run={run_id:message.result.run_id,explicit:false,at:new Date().toISOString()};if(message.parsed.body_group&&require('../backend/artifact-store.cjs').pass(message.result?.status))require('./task-store.cjs').ensure(c).selected_group_run={run_id:message.result.run_id,explicit:false};await write(c);return send(200,{conversation:c,messageId:message.id});
   }catch(e){const explanation=e.code==='MODEL_ORDER'?'本次解析没有正确区分动作阶段，已停止生成。请重试这条完整需求；新动作会独立处理。':model.redact(e.message);if(message&&!e.code?.startsWith('CONVERSATION_')){require('../backend/failure-fact.cjs').attach(message,e,{input:message.request,job_id:message.job_id});await write(c);}return send(400,{message:explanation,code:e.code||'REQUEST_FAILED',failure_fact:message?.failure_fact||null,storage:e.storage||null,...(!e.code?.startsWith('CONVERSATION_')?{conversation:c}:{})});}finally{busy=null;}
  }catch(e){send(400,{message:model.redact(e.message),code:e.code||'REQUEST_FAILED',storage:e.storage||null});}
 });
 server.requestTimeout=180000;
 return{server,list,read,write,getBusy:()=>busy};
}
module.exports={createService};
