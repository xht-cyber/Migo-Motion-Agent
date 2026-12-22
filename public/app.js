'use strict';
const $=id=>document.getElementById(id),native=window.migoDesktop;
let selectedGroupBase=null;let activeJob=null,jobWatch=null,diagnosticHash=null,modelEvaluation=null,active=null,busy=false,info=null,charts=[],deleteTarget=null,renameTarget=null,sessionMenuTarget=null,sessionMenuAnchor=null;
let sessionRows=[],historyDirty=true,historyRequest=null;
const generationMode=$('generation-mode'),modelReasoning=$('model-reasoning');
let reasoningSave=null;
const names={arms:'双臂',head:'头部',right_arm:'右臂',left_arm:'左臂',head_yaw:'转头',head_pitch:'俯仰',head_roll:'歪头',head_lift:'升降',ParamAngleX:'转头',ParamAngleY:'俯仰',ParamAngleZ:'歪头',ParamAngleZ2:'升降'},states={PASS:'离线检查通过',PASS_WITH_WARNINGS:'已生成 · 含检查提示',REJECTED:'检查未通过，未输出动作'};
const creationExamples=['先双手挥手，2秒后开始点头，点头时双手继续挥手，最后回待机','左手叉腰保持直到右手挥摆结束，同时右手挥摆，最后回待机','双手叉腰保持，先点头，再左右转头，叉腰一直保持到所有阶段结束，最后回待机','双臂用求抱抱，同时头部用点头，最后回待机','先敬礼，节奏1.1倍，再点头，主体连续重复两组，最后回待机'];
function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function button(text,action,cls='secondary'){const b=el('button',text,cls);b.onclick=action;b.disabled=busy;return b;}
async function api(url,data){const r=await fetch(url,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}),v=await r.json();if(!r.ok)throw Object.assign(Error(v.message||'请求失败'),{response:v});if(v.jobId)return watchJob(v.jobId);return v;}
function lock(v,text=''){busy=v;renderModelReasoning();if(v)closeSessionMenu();$('cancel-job').hidden=!v&&!['WAITING_USER','RECOVERABLE_FAILURE'].includes(active?.working_task?.status);$('cancel-settings-job').hidden=!v;$('progress').textContent=text;$('progress').classList.toggle('pending-dot',v);for(const id of['send','parse','new-chat','chat-intent','use-context','generation-mode'])$(id).disabled=v;for(const b of document.querySelectorAll('.session,.session-menu button,.example,.generate,.history-item,.answer-followup,.advice-transfer,.preview-open,.group-version-select,.eye-version-select,.eye-base-select,.style-compare'))b.disabled=v;}
function showSessions(){closeSessionMenu();$('sessions').replaceChildren(...sessionRows.map(r=>{const row=el('div',undefined,'session-row');row.dataset.sessionId=r.id;const b=button('',()=>openSession(r.id),'session'+(r.id===active?.id?' active':''));b.title=r.title+'（右键可重命名或删除）';b.setAttribute('aria-haspopup','menu');b.setAttribute('aria-controls','session-menu');b.setAttribute('aria-expanded','false');b.append(el('span',r.title),el('small',r.count?'用户消息 '+r.count+' 条':'开始一段新对话'));row.oncontextmenu=e=>{e.preventDefault();openSessionMenu(r,b,e.clientX,e.clientY);};b.onkeydown=e=>{if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){e.preventDefault();const box=b.getBoundingClientRect();openSessionMenu(r,b,box.left+12,box.bottom+4);}};row.append(b);return row;}));}
async function sessions(){sessionRows=await api('/desk/sessions');showSessions();return sessionRows;}
function updateSession(){
 if(!active)return;
 sessionRows=[{id:active.id,title:active.title,updated_at:active.updated_at,
  count:active.messages.filter(message=>message.role==='user').length},...sessionRows.filter(row=>row.id!==active.id)]
  .sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
 showSessions();
}
function closeSessionMenu(restoreFocus=false){const anchor=sessionMenuAnchor;$('session-menu').hidden=true;sessionMenuTarget=null;sessionMenuAnchor=null;if(anchor?.isConnected){anchor.setAttribute('aria-expanded','false');if(restoreFocus)anchor.focus({preventScroll:true});}}
function openSessionMenu(row,anchor,x,y){
 closeSessionMenu();if(busy||$('delete-session-dialog').open||$('rename-session-dialog').open)return;sessionMenuTarget=row;sessionMenuAnchor=anchor;anchor.setAttribute('aria-expanded','true');const menu=$('session-menu');menu.hidden=false;menu.setAttribute('aria-label','对话操作：'+row.title);const box=menu.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(x,innerWidth-box.width-8))+'px';menu.style.top=Math.max(8,Math.min(y,innerHeight-box.height-8))+'px';$('session-menu-rename').focus({preventScroll:true});
}
function askDeleteSession(row){closeSessionMenu();if(busy)return;deleteTarget=row;$('delete-session-title').textContent=row.title;$('delete-session-dialog').showModal();}
function renameError(text=''){$('rename-session-error').textContent=text;$('rename-session-error').hidden=!text;}
function askRenameSession(row){closeSessionMenu();if(busy)return;renameTarget=row;renameError();$('rename-session-name').value=row.title;$('rename-session-dialog').showModal();$('rename-session-name').focus();$('rename-session-name').select();}
async function renameSession(e){
 e.preventDefault();if(busy||!renameTarget)return;const target=renameTarget,title=$('rename-session-name').value.trim();
 if(!title||title.length>60||/[\u0000-\u001f\u007f]/.test(title)){renameError('请输入1～60个字符的单行对话名称。');$('rename-session-name').focus();return;}
 renameError();lock(true,'正在重命名对话…');for(const id of['rename-session-name','rename-session-save','rename-session-cancel'])$(id).disabled=true;
 try{const r=await api('/desk/rename-session',{conversationId:target.id,title});if(active?.id===target.id){active.title=r.title;$('conversation-title').textContent=r.title;}await sessions();$('rename-session-dialog').close();lock(false,'对话已重命名。');}
 catch(error){renameError(error.message);lock(false,'重命名未完成，请检查名称后重试。');}
 finally{for(const id of['rename-session-name','rename-session-save','rename-session-cancel'])$(id).disabled=false;}
}
async function deleteSession(){
 if(busy||!deleteTarget)return;const target=deleteTarget;lock(true,'正在删除对话…');$('delete-session-confirm').disabled=true;$('delete-session-cancel').disabled=true;
 try{
  await api('/desk/delete-session',{conversationId:target.id});$('delete-session-dialog').close();
  if(active?.id===target.id){active=null;$('prompt').value='';$('char-count').textContent='0 / 1000';render();const rows=await sessions();if(rows.length)await load(rows[0].id);else await newChat();}
  else await sessions();
  lock(false,'对话已删除，已生成的动作文件仍保留。');$('prompt').focus();
 }catch(e){$('delete-session-dialog').close();lock(false,'删除未完成：'+e.message);}
 finally{$('delete-session-confirm').disabled=false;$('delete-session-cancel').disabled=false;}
}
function updateModeNote(){
 generationMode.closest('label').hidden=!info?.generation_modes;
 if(info?.unified_chat){
  if(!$('chat-intent').querySelector('[value=auto]')){const option=el('option','统一对话');option.value='auto';$('chat-intent').append(option);}
  $('chat-intent').value='auto';document.body.dataset.chatMode='unified';$('chat-intent').closest('.composer-top').hidden=true;$('use-context').closest('label').hidden=true;$('parse').hidden=true;$('send').textContent='发送 ↑';$('prompt').placeholder='描述想做的动作、继续修改，或直接提问';
  document.querySelectorAll('.generate').forEach(b=>b.hidden=false);document.querySelectorAll('.plan-mode-hint').forEach(e=>e.hidden=true);
  const basis=active?.motion_parent,selected=basis?basis.run_id:active?.taskStore?.selected_eye_run?.run_id;
  const version=active?.messages?.find(m=>m.result?.run_id===selected);
  const label=basis?.source==='selection'?'本次选定父稿':basis?.source==='clarification'?'待确认的父稿':'默认父稿为最近成功版';
  $('request-mode-note').textContent=selected?label+'，'+(version?.request||selected)+'。可点选或指定旧版。':'直接提问、创作或修改。默认续接最近一次成功的动作，也可以指定旧版。';
  document.querySelector('#welcome h2').textContent='想聊什么，或让米果做什么？';document.querySelector('#welcome>p').textContent='直接用自己的话描述；必要时会询问，生成后可预览、修改和下载。';
  $('examples').replaceChildren(...['你能做什么？','设计一组双臂迎接动作，头部和眼睛也配合。','先讨论一下怎样表达开心，不要生成动作。'].map(t=>button(t,()=>{$('prompt').value=t;$('prompt').dispatchEvent(new Event('input'));$('prompt').focus();},'example')));
  const help=$('usage-help');
  if(!help.dataset.unified){
   help.querySelectorAll('p').forEach(p=>p.remove());
   const actions=help.querySelector(':scope > .usage-help-actions');
   help.insertBefore(el('p','在同一个输入框提问、讨论、生成或修改。修改默认用最近成功版。要用旧版，可以点击结果卡或说“基于第2版修改”。'),actions);
   help.dataset.unified='true';
  }
  return;
 }

 const creating=$('chat-intent').value==='create';document.body.dataset.chatMode=creating?'create':'dialogue';
 $('request-mode-note').textContent=creating?($('use-context').checked?'创作模式：微调上一动作的明确参数；完整新需求仍独立生成。':'创作模式：根据本条完整需求制作新动作，不继承上一动作参数。'):'对话模式：回答、解释、建议或聊天，不生成或修改动作文件。';
 $('parse').hidden=!creating;$('use-context').closest('label').hidden=!creating;$('send').textContent=creating?'生成动作 ↑':'发送 ↑';
 $('prompt').placeholder=creating?'例如：先双手挥手，2秒后点头，点头时双手继续挥手，最后回待机':'可以问报错、参数、制作建议，也可以随便聊聊。';
 document.querySelectorAll('.generate').forEach(b=>b.hidden=!creating);document.querySelectorAll('.plan-mode-hint').forEach(e=>e.hidden=creating);
 const list=creating?creationExamples:['节奏倍数是什么意思？','阶段原话未按输入顺序排列是什么意思？','帮我想几种兴奋动作的表现思路，先只讨论','今天想找点工作灵感，陪我聊聊'];
 $('examples').replaceChildren(...list.map(t=>button(t,()=>{$('prompt').value=t;$('prompt').dispatchEvent(new Event('input'));$('prompt').focus();},'example')));
 const title=document.querySelector('#welcome h2'),description=document.querySelector('#welcome>p');title.textContent=creating?'描述一个动作，让米果动起来。':'有什么想聊的，或想弄明白的？';description.textContent=creating?'用自己的话说各部位做什么、同时还是先后；幅度、节奏和组数可以不填。':'可以解释动作、讨论方案、提出建议，也可以聊聊工作和日常。';
}
function storedMode(id){try{return localStorage.getItem('migo-mode:'+id)==='create'?'create':'dialogue';}catch{return'dialogue';}}
function rememberMode(){try{if(active)localStorage.setItem('migo-mode:'+active.id,$('chat-intent').value);}catch{}}

async function openSession(id){
 lock(true,'正在载入对话…');
 try{await load(id);lock(false);}catch(error){lock(false,error.message);}
}
async function load(id){active=await api('/desk/session/'+id);if(['ordinary','quick'].includes(active.generation_mode))generationMode.value=active.generation_mode;selectedGroupBase=active.taskStore?.selected_eye_run?.explicit?active.taskStore.selected_eye_run.run_id:active.taskStore?.selected_group_run?.explicit?active.taskStore.selected_group_run.run_id:null;$('reply-detail').value=active.taskStore?.preferences?.detail||'normal';$('use-context').checked=false;$('chat-intent').value=storedMode(id);updateModeNote();render();showSessions();}
async function newChat(){lock(true,'正在新建对话');$('cancel-job').hidden=true;$('cancel-settings-job').hidden=true;$('prompt').disabled=true;try{const created=await api('/desk/sessions',{});selectedGroupBase=null;active=created;$('use-context').checked=false;$('chat-intent').value='dialogue';updateModeNote();$('prompt').value='';$('char-count').textContent='0 / 1000';render();updateSession();}finally{$('prompt').disabled=false;lock(false);$('prompt').focus();}}
function details(label,text){
 const d=el('details');d.append(el('summary',label));
 function expand(){
  if(!d.open)return;
  d.append(el('pre',typeof text==='string'?text:JSON.stringify(text,null,2)));
  d.removeEventListener('toggle',expand);
 }
 d.addEventListener('toggle',expand);
 return d;
}
function renderPlan(p,container,showSchedule=true){
 container.append(el('p',p.message||({ready:'已理解你的需求',clarify:'需要补充说明',unsupported:'当前素材暂不支持'})[p.decision]));
 if(p.validation_error)container.append(el('div','校验记录：'+p.validation_error.code+'。这是解析/方案未通过，不是等待补充参数；可切到对话模式询问原因。','notice error'));
 if(p.question)container.append(el('div',p.question,'notice'));
 if(p.suggestions?.length){const row=el('div',undefined,'suggestions');for(const s of p.suggestions)row.append(button(s,()=>{$('prompt').value=s;$('prompt').focus();}));container.append(row);}
 if(p.r12_plan){const box=el('div',undefined,'unified-plan-summary');box.append(el('strong',p.r12_summary?.title||'统一生成动作'));if(p.r12_summary?.duration_s)box.append(el('p','完整约'+p.r12_summary.duration_s.toFixed(1)+'秒；'+p.r12_summary.final_state+'。'));if(p.r12_plan.eyes_only_create)box.append(el('p','这是一组纯眼部动作，身体保持静止。'));for(const t of p.r12_summary?.tasks||p.r12_plan.tasks||[])box.append(el('p',(names[t.part]||t.part)+'：'+t.name+(t.cycles?'，'+t.cycles+'次':'')));for(const e of p.eye_plan?.actions||[])box.append(el('p',e.kind==='blink'?(e.eyes==='left'?'左眼':e.eyes==='right'?'右眼':'双眼')+'眨眼'+e.cycles+'次；'+(e.binding.time_s+(e.offset_s||0)).toFixed(2)+'秒开始':'逻辑视线配合；'+(e.binding.time_s+(e.offset_s||0)).toFixed(2)+'秒开始'));box.append(el('p',p.r12_plan.eye_only?'本次只改眼部，身体文件与完整时长保持。':'身体与逻辑眼部按本版实际事件共用时间轴。','muted'),details('需求、设计与来源详情',{plan:p.r12_plan,source:p.r12_source?.kind}));container.append(box);return;}if(p.action_request){const box=el('div',undefined,'orchestration-summary');box.append(el('strong','多工具统一动作 · '+(p.action_source.real_model?'实际模型规划':'明确离线模型替身')));for(const s of p.orchestration_body.maps)box.append(el('p',s.name+'：'+s.start_s.toFixed(2)+'–'+s.end_s.toFixed(2)+'秒'));box.append(el('p','完整需求、实际曲线和逻辑眼部均通过后交付；仅最后统一回位。','muted'),details('需求、工具、事件与保留证明',{request:p.action_request,tools:p.orchestration_body.fragments,revision:p.orchestration_revision}));container.append(box);}if(p.unified_plan?.style_plan){const st=p.unified_plan,box=el('div',undefined,'style-plan-summary'),goal={confused:'疑惑',cheerful:'轻快开心',neutral:'中性'}[st.style_state.goal];box.append(el('strong','可控风格：'+goal+' · 强度'+st.style_state.intensity.toFixed(2)),el('p','动作内容、左右、次数和用户限制保持；局部目标与节奏由工具重新计算。'));for(const r of st.style_comparison.body)if(r.selected)box.append(el('p',(r.part==='left_arm'?'左手':'右手')+'往返：'+(r.actual_travel_before_m*1000).toFixed(2)+' → '+(r.actual_travel_after_m*1000).toFixed(2)+'毫米；实际单程运动 '+r.actual_moving_leg_before_s.toFixed(3)+' → '+r.actual_moving_leg_after_s.toFixed(3)+'秒'));box.append(el('p','逻辑眼部同步配合；是否看起来更符合该情绪，尚待实际观察。','muted'),details('风格设计、来源与实际比较',{plan:st.style_plan,comparison:st.style_comparison}));container.append(box);}if(p.body_status&&!p.spec)container.append(el('p','本次已完成需求检查；动作未生成，仍有要求未满足。','muted'));if(p.unified_plan){const box=el('div',undefined,'unified-plan-summary');box.append(el('strong','身体与逻辑眼部 · 统一组合'));for(const s of p.unified_plan.body_summary||[])box.append(el('p',s.name+'：'+(s.kind==='hold'?'停留'+s.seconds+'秒':s.tasks.map(t=>(t.part==='left_arm'?'左手':'右手')+(t.kind==='oscillate_region'?'头侧往返'+t.cycles+'次':'腰侧保持')).join('，'))));box.append(el('p','本次身体：'+(p.unified_plan.body_operation==='preserve'?'原文件保持':'生成或受检修改')+'；眼部按实际身体事件同步。完整组合通过后才发布。','muted'),details('完整原话与子阶段来源',p.unified_plan.requirements));container.append(box);}if(p.eye_plan){const box=el('div',undefined,'eye-plan-summary');box.append(el('strong','眼部计划 · 逻辑示意配置'),el('p',p.eye_source.real_model?'本次眼部语义来自已配置模型；曲线由本地工具计算。':p.eye_source.evidence?'本次使用明确的离线模型替身。':'本次使用受限本地眼部规划。','muted'));for(const a of p.eye_plan.actions)box.append(el('p','第'+a.stage_ordinal+'段：'+(a.kind==='blink'?(a.eyes==='both'?'双眼':a.eyes==='left'?'逻辑左眼':'逻辑右眼')+'眨眼'+a.cycles+'次':'视线'+({right_up:'右上',left_up:'左上',right:'右',left:'左',up:'上',down:'下',center:'正前'})[a.direction])+'；'+({start:'动作段开始',body_start:'挠头主体开始',arrival:'到位后',end:'动作段结束后',final_return_start:'最终回位开始'})[a.binding.event]+' '+a.binding.time_s.toFixed(3)+'秒起；'+(a.end.mode==='return_default'?'在既定时域内回逻辑默认':'在既定时域保持末值')));box.append(el('p',p.unified_plan?.body_operation&&p.unified_plan.body_operation!=='preserve'?'眼部依据本版本身体事件同步；正式眼屏参数和左右映射未确认。':'身体原文件与完整时长保持。真实眼屏参数及左右映射未确认；这里是软件逻辑示意。','muted'),details('眼部来源与同步检查',{source:p.eye_source.provider,requirements:p.eye_plan.requirements,changes:p.eye_plan.changes,design_adjustments:p.eye_plan.design_adjustments}));container.append(box);return;}const spec=p.spec;if(!spec)return;if(p.body_group){const box=el('div',undefined,'body-group-summary');box.append(el('strong','多阶段身体动作 · '+(p.body_group.semantic_source.real_model?'本次真实模型高层规划':['OFFLINE_MODEL_CLIENT_GROUP_FIXTURE','PRODUCT_FIXED_MODEL_GROUP_FIXTURE'].includes(p.body_group.semantic_source.kind)?'离线模型客户端替身':'离线语义提供方')));for(const s of p.body_group.stage_maps){const text=s.kind==='hold'?s.name+'：停留'+s.seconds+'秒':s.name+'：'+p.body_group.high_plan.stages.find(x=>x.id===s.semantic_id).tasks.map(t=>(t.part==='left_arm'?'左手':'右手')+(t.kind==='oscillate_region'?'头侧往返'+(t.cycles??2)+'次':'腰侧保持')).join('；');box.append(el('p',text));}if(p.body_group.request_ir){box.append(el('p','先核对并冻结完整需求，再由本地工具展开换边、继承和执行计划。','muted'),details('需求覆盖与继承来源',{requirements:p.body_group.request_ir.requirements,coverage:p.body_group.request_ir.coverage,derivations:p.body_group.request_ir.derivations}));}if(p.body_group_revision){box.append(el('strong','局部修改与保留核验'));for(const c of p.body_group_revision.proof.changes)box.append(el('p',c.request||(c.kind==='set_cycles'?'指定任务次数':c.kind==='set_dwell'?'指定停留':c.kind==='insert_hold'?'新增停顿':'删除停顿')+(c.before!==undefined?'：'+c.before+' → '+c.after:'')+(c.source?.quote?'（'+c.source.quote+'）':'')));box.append(el('p','未修改动作段与单次往返形状已从实际曲线核对；依赖保持和后续时间平移单独记录。'));}box.append(el('p','仅最后统一回位。高层来源逐轮保存，关节与曲线由本地工具求解检查；完整软件验收以冻结报告为准，未真机验证。','muted'));if(p.body_group.high_plan.performance)box.append(el('p','表现目标：'+p.body_group.high_plan.performance.goal+'；尚待视觉评审。','muted'));if(p.product_summary){box.append(el('p',p.product_summary.source,'muted'),details('来源与检查详情',{source:p.group_turn_source?.kind,requirements:p.body_group.raw_requirements,changes:p.product_summary.changes}));}container.append(box);return;}if(p.body_design){const box=el('div',undefined,'body-plan-summary');box.append(el('strong','身体目标生成 · 模型内原型'));for(const t of p.body_design.high_plan.tasks)box.append(el('p',(t.part==='left_arm'?'左手':'右手')+'：'+(t.region.includes('head')?'接近头侧':'接近腰侧')+(t.kind==='oscillate_region'?'，在目标附近往返'+(t.cycles??2)+'次':'并保持')));const source=p.body_design.semantic_source.kind,label=source==='CURRENT_REAL_MODEL_REQUEST'?'本次真实模型':source==='HISTORICAL_REAL_REPLY_OFFLINE_REPLAY'?'历史回复离线重放':'明确固定替身/离线诊断';box.append(el('p','之后退出并回待机。具体姿态由工具求解；高层来源：'+label+'。仅模型内近接触示意，未做实机验证。','muted'));if(p.body_design.derivation?.changes.length)box.append(el('p','为满足手部目标，在未限制头部运动的条件下加入了头部配合。'));for(const g of p.body_design.performance_goals||[])box.append(el('p','表现目标：'+g.goal+'，尚待视觉评审。','muted'));const details=el('details');details.append(el('summary','来源与本地设计详情'),el('pre',JSON.stringify({source:p.body_design.semantic_source,derivation:p.body_design.derivation},null,2)));box.append(details);container.append(box);return;}
 if(p.revision){const box=el('div',undefined,'revision-plan');box.append(el('strong','本次只修改以下参数'));for(const c of p.revision.changes)box.append(el('p',c.label+'：'+c.before+' → '+c.after));box.append(el('p','其余参数继承上一版实际结果；曲线保留情况将在生成后核验。','muted'));container.append(box);}
 if(['0.3.0','0.4.0'].includes(spec.schema_version)){
  const list=el('div',undefined,'stages');for(const [i,s]of spec.stages.entries()){const card=el('div',undefined,'stage-card'),body=el('div');card.dataset.stage=s.id;card.append(el('span',String(i+1),'stage-number'));body.append(el('strong',s.name+' · '+s.tracks.length+'个部位并行','stage-name'));for(const t of s.tracks){const a=t.action,source=info?.catalog.find(x=>x.id===a.source_id),pose=({P_LEFT_AKIMBO:'左手叉腰',P_RIGHT_AKIMBO:'右手叉腰',P_BOTH_AKIMBO:'双手叉腰',P_STANDBY:'统一待机'})[a.pose_id];body.append(el('div',(names[t.part]||t.part)+'：'+(a.kind==='source'?(source?.name||a.source_id)+' · 幅度'+a.amplitude+'倍 · 节奏'+a.tempo+'倍 · '+a.repeat+'组'+(a.repeat_mode==='continuous'?'（主体连续）':'（完整素材）'):a.kind==='pose'?pose:['move_to','waypoints'].includes(a.kind)?'受控目标姿态计算 · '+(a.kind==='move_to'?'1个目标':a.points.length+'个关键点'):'沿用上一姿态')+'；保持到本阶段结束','part-summary'));if(['move_to','waypoints'].includes(a.kind))for(const [k,p]of (a.kind==='move_to'?[a]:a.points).entries())body.append(el('div','关键姿态'+(k+1)+'：'+Object.entries(p.target).map(([id,v])=>id+'='+v).join('，')+'；移动'+p.move_s+'秒，停留'+p.hold_s+'秒','muted'));}card.append(body);list.append(card);}container.append(list);if(showSchedule&&p.schedule)renderSchedule(p.schedule,container,'预计部位时间安排');container.append(el('p',spec.schema_version==='0.4.0'?'左右以机器人自身为准。新轨迹移动用时已包含进入目标的全部运动；每点到位停稳并按设定保持，最后回位另计。目标使用映射输入参数单位，非直接舵机角度或空间坐标。':'左右以机器人自身为准。入口一般默认0.6秒；首态匹配的挥摆素材入口0秒。必要收稳0.6秒，最终回待机0.8秒；沿用姿态入口0秒。具体时间见时间安排及默认值。','muted'));return;
 }
 const stages=spec.stages||[{...spec,name:spec.source_id,source_id:spec.source_id}],list=el('div',undefined,'stages');
 stages.forEach((s,i)=>{const card=el('div',undefined,'stage-card'),body=el('div');card.dataset.stage=s.id||'stage_'+(i+1);card.append(el('span',String(i+1),'stage-number'));body.append(el('div',s.source_id+' · '+(s.name||''),'stage-name'));const meta=el('div',undefined,'stage-meta');for(const t of ['节奏 '+s.tempo+'倍',s.repeat+'组 · '+(s.repeat_mode==='continuous'?'主体连续重复':'完整素材重复'),s.source_range?.mode==='explicit'?s.source_range.start_s+'～'+s.source_range.end_s+'秒片段':'完整素材'])meta.append(el('span',t));body.append(meta);const gains=Object.entries(s.amplitude||{}).filter(([,v])=>v!==1);body.append(el('div',gains.length?gains.map(([k,v])=>(names[k]||k)+'幅度 '+v+'倍').join('　'):'各部位幅度 1倍','gains'));card.append(body);list.append(card);});container.append(list,el('div','全部阶段结束 → 统一回待机','final-pose'));
}
function renderSchedule(schedule,container,title){
 const box=el('section',undefined,'part-schedule');box.append(el('strong',title+' · 共'+schedule.duration_s.toFixed(3)+'秒'),el('p','同一横轴为实际秒数。悬停色块可看时间；文字表列出各部位的完整安排。','muted'));
 const colors={wait:'#e7e9e3',entry:'#c3d9ed',content:'#6d9a79',settle:'#d7be8b',hold:'#cdbfe0'},labels={wait:'等待',entry:'进入连接',content:schedule.version==='0.4.0'?'运动内容与关键点保持':'素材运动',settle:'收稳',hold:'保持'};
 const legend=el('div',undefined,'schedule-legend');for(const k of Object.keys(labels))legend.append(el('span',labels[k],'schedule-key key-'+k));box.append(legend);
 const total=schedule.duration_s,fmt=x=>x.toFixed(3).replace(/\.?0+$/,''),range=v=>fmt(v[0])+'～'+fmt(v[1])+'秒';
 const axis=el('div',undefined,'schedule-axis');for(let i=0;i<=4;i++)axis.append(el('span',fmt(total*i/4)+'秒'));box.append(axis);
 for(const [i,s]of schedule.stages.entries()){
  box.append(el('div','阶段'+(i+1)+'：'+range([s.start_s,s.end_s]),'schedule-stage'));
  for(const t of s.tracks){const row=el('div',undefined,'part-lane');row.dataset.part=t.part;row.append(el('strong',names[t.part]||t.part));
   const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 600 24');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('role','img');svg.setAttribute('aria-label',(names[t.part]||t.part)+'时间安排');
   const base=document.createElementNS(svg.namespaceURI,'rect');for(const [k,v]of Object.entries({x:0,y:1,width:600,height:22,fill:'#f2f4ee',rx:3}))base.setAttribute(k,v);svg.append(base);
   const text=[];for(const k of Object.keys(labels)){const v=t[k];if(!v||v[1]-v[0]<1e-7)continue;const rect=document.createElementNS(svg.namespaceURI,'rect');for(const [a,b]of Object.entries({x:600*v[0]/total,y:2,width:600*(v[1]-v[0])/total,height:20,fill:colors[k],rx:2}))rect.setAttribute(a,b);const tip=document.createElementNS(svg.namespaceURI,'title');tip.textContent=labels[k]+' '+range(v);rect.append(tip);svg.append(rect);text.push(labels[k]+' '+range(v));}
   row.append(svg);const caption=el('div',t.source_name+'；'+text.join('；'),'lane-times');caption.append(el('span','（到位后保持至少'+t.minimum_hold_s+'秒）','hold-minimum'));row.append(caption);box.append(row);
  }
  if(s.unassigned?.length)box.append(el('p','未指定的通道沿用上一姿态，不额外回待机。','muted'));
 }
 if(schedule.final_return.actual_duration_s)box.append(el('div','全部部位统一回待机：'+range([schedule.final_return.start_s,schedule.final_return.end_s]),'final-pose'));
 else box.append(el('div','结束时已经处于统一待机，无需追加回位。','final-pose'));
 container.append(box);
}
function renderRepair(r,body){
 const p=r.repair;if(!p||p.outcome==='not_needed')return;
 if(['after_model_design_repair','after_local_draft_normalization','after_local_design_repair'].includes(p.outcome)){
  const box=el('section',undefined,'repair-panel'),model=p.outcome==='after_model_design_repair';box.append(el('strong',model?'模型设计修复后检查通过':p.outcome==='after_local_design_repair'?'本地方案修复后检查通过':'规划草案规范化后检查通过'));
  box.append(el('p',model?'根据真实工具反馈完成'+p.repair_rounds+'轮模型设计修复；最终方案已重新编译并通过原始需求与动作曲线检查。':p.outcome==='after_local_design_repair'?'根据工具反馈，将无法执行的零入口末尾待机阶段交由方案已有的统一回位执行；回位时长和用户要求未变，已重新编译和检查。':'消除了可证明重复的系统默认字段；最终方案已重新编译并检查。'));
  for(const h of p.design_repair_history||[])if(h.failure)box.append(el('p','修复前：'+h.failure.code+'。'+h.failure.message));
  if(p.parameter_changes?.length)box.append(details('修复前后字段差异',p.parameter_changes));
  if(p.draft_normalization?.changes?.length)box.append(details(p.outcome==='after_local_design_repair'?'本地修复依据与差异':'草案规范化记录',p.draft_normalization.changes));
  box.append(el('p','用户明确要求仍由原始需求审计；未进行真机验证。','muted'));body.append(box);return;
 }
 const box=el('section',undefined,'repair-panel');box.append(el('strong',p.outcome==='repaired'?'已根据工具反馈修正':'自动修正已停止'),el('p',p.summary));
 for(const a of p.attempts){const line=el('div',undefined,'repair-attempt');line.append(el('strong',a.repair_round?'第'+a.repair_round+'轮修正与复检':'首次生成检查'));
  for(const c of a.changes_from_previous)line.append(el('p',c.label+'：'+c.before+'秒 → '+c.after+'秒。'+c.reason));
  if(a.failure){line.append(el('p','未通过：'+a.failure.code+'。'+a.failure.message));const peaks=Array.isArray(a.failure.details)?a.failure.details:a.failure.details?.peaks;
   for(const x of (peaks||[]).slice(0,3))if(Number.isFinite(x.max_speed))line.append(el('p',(x.servo_id||x.id)+'：速度 '+x.max_speed.toFixed(2)+' / 参考 '+x.speed_budget.toFixed(2)+' °/秒；加速度 '+x.max_acceleration.toFixed(2)+' / 参考 '+x.acceleration_budget.toFixed(2)+' °/秒²','muted'));
  }else line.append(el('p',states[a.status]||a.status));box.append(line);
 }
 if(Number.isFinite(p.final_duration_s))box.append(el('p','实际总时长：'+p.final_duration_s.toFixed(3)+'秒'+(Number.isFinite(p.original_duration_s)?'；原方案预计 '+p.original_duration_s.toFixed(3)+'秒':'')+'。素材主体节奏、幅度及重复次数保持原要求。'));
 box.append(el('p',p.protected,'muted'),el('p',p.next_step));body.append(box);
}
function renderRevision(r,body){
 const v=r.revision;if(!v)return;const box=el('section',undefined,'revision-panel');box.append(el('strong',v.curve_verification==='PASS'?'局部修改与保留核验通过':'局部修改尚未通过完整核验'));
 for(const c of v.changes)box.append(el('p',c.label+'：'+c.before+' → '+c.after));
 if(v.curve_verification==='PASS'){
  box.append(el('p','未要求修改的参数核验通过；'+v.preserved_checks.length+'项未修改曲线或登记姿态核验通过。'));
  for(const p of v.preserved_checks)box.append(el('p','第'+p.stage+'阶段／'+(names[p.part]||p.part)+'：'+p.scope+'，'+(p.pass?'通过':'失败')));
  box.append(el('p','总时长：'+v.before_duration_s.toFixed(3)+' → '+v.after_duration_s.toFixed(3)+'秒'));
  for(const t of v.timeline_changes)if(Math.abs(t.shift_s)>1e-7||Math.abs(t.duration_change_s)>1e-7)box.append(el('p','第'+t.stage+'阶段时间：'+t.old_start_s.toFixed(3)+'～'+t.old_end_s.toFixed(3)+'秒 → '+t.new_start_s.toFixed(3)+'～'+t.new_end_s.toFixed(3)+'秒；'+(Math.abs(t.duration_change_s)<1e-7?'主体时长不变，仅整体平移。':'本阶段时长变化。')));
  for(const h of v.inherited_hold_changes||[])box.append(el('p','第'+h.stage+'阶段 '+h.channel+'保持值：'+h.before+'→'+h.after+'；'+h.reason));
  box.append(el('p',v.derived_connections.length+'项连接区间随新端点重算，已纳入完整检查；保持区间可能随阶段长度变化。','muted'));
 }else box.append(el('p',v.message||'没有得到未修改曲线的通过证明，本次不交付动作。'));
 box.append(el('p','曲线按阶段或素材主体的相对时间比较；完整证据见“局部修改核验记录”。','muted'));body.append(box);
}
function renderResult(r,container){if(r.style_summary){const s=r.style_summary,bar=el('div',undefined,'style-comparison-buttons');if(s.baseline_run_id)bar.append(button('同视角查看中性基准',()=>window.MigoAgentPreview.compare(s.baseline_run_id),'secondary style-compare'));if(s.parent_run_id&&s.parent_run_id!==s.baseline_run_id)bar.append(button('同视角查看上一版',()=>window.MigoAgentPreview.compare(s.parent_run_id),'secondary style-compare'));bar.append(button('同视角查看本风格',()=>window.MigoAgentPreview.compare(r.run_id),'secondary style-compare'),el('p','均按1×播放各自真实时间，不把长短动作拉伸对齐；情绪效果待视觉评价。','muted'));container.append(bar);}if(r.eye_summary){const choose=button('以此组合版本继续修改',async()=>{try{const selected=await api('/desk/select-version',{conversationId:active.id,runId:r.run_id});active=selected.conversation;selectedGroupBase=r.run_id;updateModeNote();$('progress').textContent='已选择这份组合版本；下一次编辑以此为父版本。';}catch(e){$('progress').textContent=e.message;}},'secondary eye-version-select');choose.dataset.runId=r.run_id;container.append(choose,el('p','眼部为逻辑示意；本版身体变化见动作与检查说明。旧组合仍可预览和导出。','muted'));}else if(!r.body_group_summary&&r.spec&&['PASS','PASS_WITH_WARNINGS'].includes(r.status)){container.append(button('以此身体版本添加眼部',async()=>{const selected=await api('/desk/select-version',{conversationId:active.id,runId:r.run_id});active=selected.conversation;selectedGroupBase=r.run_id;updateModeNote();},'secondary eye-base-select'));}if(r.body_group_summary){const choose=button('以此版本继续修改',async()=>{try{const selected=await api('/desk/select-version',{conversationId:active.id,runId:r.run_id});active=selected.conversation;selectedGroupBase=r.run_id;updateModeNote();}catch(e){$('progress').textContent=e.message;return;}$('progress').textContent='已选择这份身体动作版本作为下次修改基准。';$('prompt').focus();},'secondary group-version-select');choose.dataset.runId=r.run_id;container.append(choose,el('p','旧版本可继续预览和下载；修改失败不覆盖已通过版本。','muted'));}
 const card=el('div',undefined,'result-card'),head=el('div',undefined,'result-heading'+(r.status==='REJECTED'?' rejected':''));head.append(el('strong',(r.status==='REJECTED'?'! ':'✓ ')+(states[r.status]||r.status)),el('span',r.duration_s?r.duration_s.toFixed(3)+' 秒':''));card.append(head);const body=el('div',undefined,'result-content');
 if(r.status==='REJECTED')body.append(el('p',r.message||'请调整参数后重试。','notice error'));
 if(r.body_summary){body.append(el('p',r.body_summary.status+'。'+r.body_summary.semantic_source+'。'+r.body_summary.collision_scope+'。','body-plan-summary'));if(r.body_summary.local_design_adjustment)body.append(el('p',r.body_summary.local_design_adjustment));for(const g of r.body_summary.performance_goals||[])body.append(el('p','表现目标：'+g.goal+'，尚待视觉评审。','muted'));}renderRepair(r,body);renderRevision(r,body);if(r.advice_consistency?.status==='PASS')body.append(el('p','与对话试算一致：已核对实际输出曲线。','advice-consistency'));
 const labels={'combination.migo-eye.zip':'身体与逻辑眼部组合包','manifest.json':'组合清单','body.motion3.json':'身体动作文件','eyes.curves.json':'逻辑眼部曲线','eye-plan.json':'眼部方案','eye-source.json':'眼部来源','eye-check.json':'眼部曲线检查','request-ir.json':'冻结需求与覆盖关系','request-ir-tool-plan.json':'本地派生工具计划','request-ir-source.json':'原始语义来源','body-group-plan.json':'语义动作段与求解记录','body-group-check.json':'多阶段身体曲线检查','body-group-derivation.json':'跨阶段真实状态派生核验','body-group-revision.json':'语义局部修改与曲线保留核验','body-derivation.json':'本地设计调整与来源核验','body-plan.json':'身体目标与求解记录','body-check.json':'身体目标检查','revision-record.json':'局部修改核验记录','repair-record.json':'修正与复检记录','.motion3.json':'完整动作','.spec.json':'MotionSpec','.plan.json':'生成配方','.check.json':'检查报告','.connections.json':'衔接记录','agent-record.json':'Agent记录','tool-result.json':'工具结果'},downloads=el('div',undefined,'downloads');
 for(const file of r.files||[]){const a=el('a',labels[file]||Object.entries(labels).find(([suffix])=>file.endsWith(suffix))?.[1]||file,'download');a.href='/files/'+r.run_id+'/'+file+'?download';a.download=file;downloads.append(a);}body.append(downloads);
 if(['PASS','PASS_WITH_WARNINGS'].includes(r.status)&&((r.files||[]).includes(r.run_id+'.motion3.json')||r.eye_summary)){const panel=el('div',undefined,'preview-entry');panel.append(button('三维预览',()=>window.MigoAgentPreview.open(r.run_id),'primary preview-open'),el('span','Maya 原模型 · 播放、慢放与逐帧观察','muted'));body.append(panel);}
 if(r.sequence?.timeline){const list=el('div',undefined,'timeline');for(const t of r.sequence.timeline){const row=el('div',undefined,'timeline-row');row.append(el('strong',t.start_s.toFixed(2)+'–'+t.end_s.toFixed(2)+'秒'),el('span',t.kind==='stage'?(r.spec?.stages?.find(s=>s.id===t.stage_id)?.name||t.source_id):t.kind==='return_standby'?'最后回待机':'连接前段末态 → 后段首态'));list.append(row);}body.append(list);}
 if(r.schedule)renderSchedule(r.schedule,body,'实际部位时间安排');
 if(r.preview?.generated)body.append(makeChart(r.preview));
 if(r.warnings?.length)body.append(details('检查提示（'+r.warnings.length+'项）',r.warnings));body.append(el('p','曲线检查在本机完成；当前结果尚未真机验证。','muted'));card.append(body);container.append(card);
}
function renderCandidate(snapshot,container){
 const {preview,checks,window:timing,code,message}=snapshot;
 const card=el('div',undefined,'result-card draft-result');
 const heading=el('div',undefined,'result-heading rejected');
 heading.append(el('strong','未通过 · 已生成草稿'));
 const content=el('div',undefined,'result-content');
 const fact={code,actual_check:{checks}};
 content.append(el('p',window.MigoFailureSummary(fact)||message,'notice error'));
 const parts={left_arm:'左臂',right_arm:'右臂',head:'头部',left_eye:'左眼',right_eye:'右眼',eyes:'双眼'};
 const directions={left:'左',right:'右',up:'上',down:'下',left_up:'左上',right_up:'右上',left_down:'左下',right_down:'右下',outward:'外',inward:'内',forward:'前',backward:'后'};
 const opposite={left:'右',right:'左',up:'下',down:'上',outward:'内',inward:'外',forward:'后',backward:'前'};
 const seconds=n=>Number(n.toFixed(3))+' 秒';
 for(const row of checks){
  const part=(row.parts||[]).map(p=>parts[p]).filter(Boolean).join('、');
  if(row.quote)content.append(el('p','相关要求：“'+row.quote+'”','muted'));
  const measured=row.actual||{};
  const counts=row.predicate==='blink_count'?measured.sides:row.predicate==='cycles'?measured.parts:null;
  if(Number.isFinite(row.value)&&Array.isArray(counts))for(const count of counts){
   const observed=count.observed??count.observed_cycles;
   if(Number.isFinite(observed))content.append(el('p',(parts[count.part||count.side+'_eye']||part)+'要求 '+row.value+' 次，实际 '+observed+' 次。'));
  }
  const actualTime=measured.actual_s??measured.observed_start_s??measured.observed_end_s??measured.observed_motion_s;
  if(Number.isFinite(actualTime)&&Number.isFinite(row.value))content.append(el('p',(part||'时间')+'要求 '+seconds(row.value)+'，实际 '+seconds(actualTime)+'。'));
  if(row.predicate==='open'&&Number.isFinite(measured.minimum_open))
   content.append(el('p',(part||'眼睛')+'要求保持睁开，实测最低开度为 '+Math.round(measured.minimum_open*100)+'%。'));
  if(directions[row.direction]&&['direction','movement_direction','eye_direction','arrival_target'].includes(row.predicate)){
   const towardOpposite=measured.parts?.some(item=>item.components?.some(c=>c.direction===row.direction&&c.delta*c.expected_sign<-.0001));
   const finding=row.status==='insufficient'?'现有曲线证据不足。':
    towardOpposite&&opposite[row.direction]?'实际朝'+opposite[row.direction]+'。':'实际曲线未达到该方位要求。';
   content.append(el('p',(part||'动作')+'要求朝'+directions[row.direction]+'，'+finding));
  }
 }
 if(timing){
  if(timing.interval_s?.every(Number.isFinite)&&Number.isFinite(timing.available_end_s)){
   content.append(el('p','这段眼部动作需要 '+timing.interval_s.map(seconds).join('至')+'，可用窗口到 '+seconds(timing.available_end_s)+'。'));
  }else if(Number.isFinite(timing.missing_s)){
   const limit=Number.isFinite(timing.available_end_s)?'可用窗口到 '+seconds(timing.available_end_s)+'，':'';
   content.append(el('p',limit+'这段眼部动作还差 '+seconds(timing.missing_s)+'。'));
  }
 }
 if(!preview.eye_overlay)content.append(el('p','本次只有身体曲线可预览。','muted'));
 content.append(el('p','草稿留在对话中，可继续修改。通过检查后会生成可下载的正式版本。','muted'),
  button('预览未通过草稿',()=>window.MigoAgentPreview.openDraft(preview),'secondary preview-open'));
 if(checks.length)content.append(details('查看该草稿的实测依据',{code,checks}));
 card.append(heading,content);
 container.append(card);
}
function render(){
 charts=[];$('messages').replaceChildren();$('welcome').hidden=!!active?.messages.length;$('conversation-title').textContent=active?.title||'新动作对话';
 if(active?.recovery_notice)$('messages').append(el('div',active.recovery_notice,'notice'));for(const m of active?.messages||[]){
  const row=el('section',undefined,'message '+(m.role==='user'?'user-message':'assistant-message'));row.dataset.messageId=m.id;
  if(m.role==='user')row.append(el('div',m.text,'bubble'));
  else{const header=el('div',undefined,'assistant-header');header.append(el('span','','brand-mark'),el('span','Migo-动作agent'));const versionNumber=active.motion_parent?.versions.indexOf(m.result?.run_id)+1;if(versionNumber>0)header.append(el('span','第'+versionNumber+'版','message-kind'));if(m.context_kind)header.append(el('span',({new:'独立新动作',edit:'修改动作',clarification:'补充本次需求',explain:info?.unified_chat?'回答':'对话模式',mode_hint:'创作模式提示'})[m.context_kind]||'','message-kind'));row.append(header);const body=el('div',undefined,'assistant-body');
   if(m.context_merged)body.append(el('div',(m.context_kind==='clarification'?'根据本次补充整理需求：\n':'修改上一动作，完整需求：\n')+m.request,'resolved'));
   if(m.answer){body.append(el('div',m.answer.text,'explanation-text'));if(m.answer.context_note||m.answer.references?.length){const details=el('details',undefined,'answer-evidence');details.append(el('summary',m.answer.degraded?'本地备用说明与依据':'本条回答的依据'));if(m.answer.context_note)details.append(el('p',m.answer.context_note,'muted'));for(const ref of m.answer.references||[]){const row=el('div',undefined,'answer-reference');row.append(el('strong',ref.label));if(ref.request)row.append(el('p','对应需求：'+ref.request));if(ref.summary)row.append(el('p',ref.summary));details.append(row);}body.append(details);}const advice=m.answer.motion_advice;if(advice?.definition_status==='PASS'&&advice.version===2&&['PASS','PASS_WITH_WARNINGS'].includes(advice.curve_check)){const box=el('div',undefined,'motion-advice');box.append(el('strong','已完成完整曲线试算 · '+(advice.curve_check==='PASS_WITH_WARNINGS'?'含检查提示':'检查通过')));const area=el('textarea',undefined,'advice-request');area.readOnly=true;area.rows=5;area.value=advice.creative_request;area.setAttribute('aria-label','可带入创作模式的完整动作指令');box.append(area,button(info?.unified_chat?'填入输入框':'带入创作模式',()=>{$('chat-intent').value='create';$('use-context').checked=false;rememberMode();updateModeNote();$('prompt').value=advice.creative_request;$('prompt').dispatchEvent(new Event('input'));$('prompt').focus();$('progress').textContent='指令已填入，检查后发送；尚未生成文件。';},'primary advice-transfer'),el('p','完整曲线已离线试算；点击后带入同一份方案，生成时复检并核对曲线一致。','muted'));body.append(box);}if(advice?.version===2||!info?.unified_chat)body.append(el('p',advice?.version===2?'本条已完成临时离线试算，尚未保存新的交付动作。':'本条为讲解，没有生成或修改动作。','answer-note'));if(m.answer.followups?.length){const qs=el('div',undefined,'suggestions');for(const q of m.answer.followups)qs.append(button(q,()=>{$('prompt').value=q;$('prompt').dispatchEvent(new Event('input'));$('chat-intent').value='dialogue';rememberMode();updateModeNote();$('prompt').focus();},'secondary answer-followup'));body.append(qs);}}
   for(const a of m.supplementary_answers||[])body.append(el('div',a.text,'explanation-text'));if(m.unhandled_actions?.length)body.append(el('div','尚需确认的要求：'+m.unhandled_actions.join('；'),'notice'));if(m.parsed&&!(m.answer&&m.parsed.dialogue_action==='explain')){if(m.status==='error'||m.failure_fact?.artifact_status==='NOT_PUBLISHED'&&m.parsed.decision==='rejected')body.append(details('未交付的方案草稿',{parsed:m.draft_parsed||m.parsed,failure:m.failure_fact}));else renderPlan(m.parsed,body,!m.result);}
   if(m.status==='pending')body.append(el('p',m.parsed?'正在生成并检查动作…':m.type==='explanation'?'正在整理讲解…':'正在理解你的消息…','pending-dot'));
   if(m.notice)body.append(el('div',m.notice,'notice'));
   if(m.error){
    if(m.entry==='unified'){
     const fact=m.failure_fact||{code:m.error_code};
     const summary=window.MigoFailureSummary(fact)||'这次制作未完成，原需求仍在这段对话里。';
     body.append(el('p',summary,'notice error'));
     if(!m.candidate_preview)body.append(el('p','本轮没有留下可预览的曲线。可以直接问“卡在哪一步”，也可以接着补充或调整需求。','muted'));
     body.append(details('查看技术详情',{message:m.error,failure:m.failure_fact}));
    }else body.append(el('div',m.error,'notice error'));
   }
   if(m.result)renderResult(m.result,body);
   else if(m.candidate_preview&&!['pending','cancelled'].includes(m.status))renderCandidate(m.candidate_preview,body);
   else if(m.parsed?.decision==='ready'&&m.status!=='pending'&&m.status!=='error'&&m.status!=='cancelled'&&!m.failure_fact){const b=button('生成此方案',()=>generate(m.id),'primary generate');b.hidden=!info?.unified_chat&&$('chat-intent').value!=='create';const hint=el('p','切换到创作模式后，可以生成此方案。','muted plan-mode-hint');hint.hidden=info?.unified_chat||$('chat-intent').value==='create';body.append(b,hint);}
   if(m.parsed?.spec)body.append(details('MotionSpec 与原话依据',{spec:m.parsed.spec,evidence:m.parsed.evidence}),details('未说明时采用的默认值',m.parsed.defaults_applied||[]));
   row.append(body);
  }$('messages').append(row);
 }requestAnimationFrame(()=>{charts.forEach(f=>f());$('scroll-area').scrollTop=$('scroll-area').scrollHeight;});
}
async function send(mode='run'){
 if(reasoningSave&&!await reasoningSave)return;
 const selectedGenerationMode=generationMode.value;
 const text=$('prompt').value.trim();if(busy){if(/取消|停止|别做了|不用做了/.test(text)){await api('/desk/chat',{conversationId:active.id,text,intent:$('chat-intent').value});$('prompt').value='';$('progress').textContent='已取消运行任务，成功版本保留。';}else $('progress').textContent='任务运行中；可以输入“取消当前任务”，或等待完成。';return;}if(!text.length){$('progress').textContent='请输入内容。';return;}
 if(!active)await newChat();const id=active.id;lock(true,info?.unified_chat?'正在理解你的消息…':$('chat-intent').value==='dialogue'?'正在回复…':'正在理解动作需求…');active.messages.push({id:'local-user',role:'user',text},{id:'local-pending',role:'assistant',status:'pending'});$('prompt').value='';$('char-count').textContent='0 / 1000';render();
 try{const r=await api('/desk/chat',{conversationId:id,text,context:$('use-context').checked,intent:info?.unified_chat?'auto':$('chat-intent').value,...(info?.unified_chat?{entry:'unified'}:{baseRunId:selectedGroupBase}),...(info?.generation_modes?{generationMode:selectedGenerationMode}:{}),requestId:crypto.randomUUID(),preferAsync:true,autoGenerate:mode==='run'});active=r.conversation;selectedGroupBase=active.taskStore?.selected_eye_run?.run_id||null;updateModeNote();render();updateSession();const message=active.messages.find(m=>m.id===r.messageId);
  if(mode==='run'&&message.parsed?.decision==='ready'&&!message.result){await generate(r.messageId,true);return;}
  if(message.answer){lock(false,info?.unified_chat?'已回复。':'回复完成，本条没有生成或修改动作。');return;}
  if(message.result){lock(false,'动作已生成并保存在本机，可以预览、选择版本或下载。');void refreshHistory();return;}
  if(message.notice){lock(false,message.notice);return;}
  lock(false,message.parsed?.validation_error?'本次解析或方案校验未通过；可以直接询问具体原因。':message.parsed?.decision==='unsupported'?'当前能力暂不支持这项要求，请查看具体原因。':message.parsed?.decision==='ready'?'方案已解析，可以检查参数后生成。':'请根据提示补充完整需求。');
 }catch(e){if(e.response?.conversation)active=e.response.conversation;else{const pending=active.messages.find(m=>m.id==='local-pending');if(pending){pending.status='error';pending.request=text;pending.error=e.message;pending.error_code=e.response?.code||'REQUEST_NOT_STARTED';}}render();lock(false,e.message);await sessions();}
}
async function generate(messageId,alreadyLocked=false){
 if(!info?.unified_chat&&$('chat-intent').value!=='create'){lock(false,'请切换到创作模式后再生成。');return;}
 if(busy&&!alreadyLocked)return;lock(true,'正在生成曲线、拼接并检查动作…');const m=active.messages.find(m=>m.id===messageId);if(m){m.status='pending';render();}
 try{const r=await api('/desk/generate',{conversationId:active.id,messageId,intent:info?.unified_chat?'auto':$('chat-intent').value,...(info?.unified_chat?{entry:'unified'}:{}),requestId:crypto.randomUUID(),preferAsync:true});active=r.conversation;lock(false,'处理完成，动作和记录已保存在本机。');render();updateSession();void refreshHistory();}catch(e){if(e.response?.conversation)active=e.response.conversation;else if(m)m.status='error';lock(false,e.message);render();await sessions();}
}
function makeChart(preview){
 const block=el('div'),bar=el('div',undefined,'chart-toolbar'),select=el('select'),canvas=el('canvas',undefined,'chart'),slider=el('input',undefined,'chart-scrub'),readout=el('div',undefined,'chart-readout'),motion=preview.generated;for(const ch of motion.channels){const o=el('option',ch.name);o.value=ch.id;select.append(o);}bar.append(el('span',preview.source?'原素材 / 新动作曲线':'完整动作曲线'),select);slider.type='range';slider.min=0;slider.max=240;slider.step=1;slider.value=0;block.append(bar,canvas,slider,readout);
 const draw=()=>{const W=canvas.getBoundingClientRect().width,H=180;if(!W)return;const d=devicePixelRatio||1;canvas.width=W*d;canvas.height=H*d;const c=canvas.getContext('2d');c.scale(d,d);const channel=motion.channels.find(x=>x.id===select.value),source=preview.source?.channels.find(x=>x.id===select.value),v=[...channel.values,...(source?.values||[])],min=Math.min(...v)-3,max=Math.max(...v)+3,x=u=>43+(W-58)*u,y=q=>H-26-(H-44)*(q-min)/(max-min);c.font='10px Microsoft YaHei';
  if(!source)for(const t of preview.sequence?.timeline||[]){c.fillStyle=t.kind==='stage'?'#ecf3e5':'#faf0de';c.fillRect(x(t.start_s/motion.duration_s),12,x(t.end_s/motion.duration_s)-x(t.start_s/motion.duration_s),H-38);}
  for(let j=0;j<=4;j++){const q=min+(max-min)*j/4;c.fillStyle='#8a9b7d';c.fillText(q.toFixed(0)+'°',2,y(q)+3);c.fillText(source?j*25+'%':(motion.duration_s*j/4).toFixed(1)+'s',x(j/4)-8,H-8);c.strokeStyle='#e0e8d9';c.beginPath();c.moveTo(43,y(q));c.lineTo(W-15,y(q));c.stroke();}
  for(const[curve,color]of[[source,'#cb934c'],[channel,'#6c8758']])if(curve){c.strokeStyle=color;c.lineWidth=1.8;c.beginPath();curve.values.forEach((q,i)=>i?c.lineTo(x(i/240),y(q)):c.moveTo(x(0),y(q)));c.stroke();}
  const i=Number(slider.value);c.strokeStyle='#728864';c.lineWidth=1;c.beginPath();c.moveTo(x(i/240),12);c.lineTo(x(i/240),H-26);c.stroke();readout.textContent=(motion.duration_s*i/240).toFixed(2)+' / '+motion.duration_s.toFixed(2)+'秒 · '+channel.values[i].toFixed(2)+'°'+(source?' · 原素材 '+(preview.source.duration_s*i/240).toFixed(2)+'秒 / '+source.values[i].toFixed(2)+'°':'');
 };select.onchange=draw;slider.oninput=draw;charts.push(draw);return block;
}
function refreshHistory(){
 historyDirty=true;
 return $('history').hidden?Promise.resolve():loadHistory();
}
async function loadHistory(){
 if(!historyDirty||$('history').hidden)return;
 if(historyRequest)return historyRequest;
 historyDirty=false;
 if(!$('history').children.length)$('history').append(el('p','正在读取生成记录…','muted'));
 historyRequest=api('/api/history').then(rows=>{
  $('history-count').textContent=String(rows.length);
  $('history').replaceChildren(...rows.map(r=>{
   const row=el('div');
   row.append(button((r.status==='UNVERIFIED'?'… 待打开核验：':r.status==='REJECTED'?'! ':'✓ ')+r.input,async()=>{
    try{active=await api('/desk/import',{runId:r.id});render();updateSession();}
    catch(e){$('progress').textContent=e.message;}
   },'history-item'),button('删除此动作文件',async()=>{
    if(!confirm('删除这份动作及配方、检查文件？聊天文字保留，文件删除后不能恢复。'))return;
    try{await api('/desk/delete-result',{runId:r.id,confirm:true});await refreshHistory();$('progress').textContent='动作文件已删除';}
    catch(e){$('progress').textContent=e.message;}
   },'secondary history-delete'));
   return row;
  }));
  historyRequest=null;
  if(historyDirty&&!$('history').hidden)return loadHistory();
 }).catch(e=>{
  historyRequest=null;historyDirty=true;
  $('history').replaceChildren(el('p',e.message,'notice error'));
 });
 return historyRequest;
}

async function refreshInfo(){try{info=await api('/desk/info');renderModelReasoning();const codex=info.model_provider==='codex',n=codex?info.codex_connection:info.model_provider==='openai'?null:info.network,s=n?.status;$('connection').textContent=codex?(s==='ready'?'● GPT-6.2 Sol 已连接':s==='starting'?'● 正在连接 GPT-6.2 Sol…':'● 检查本机 Codex 连接'):!info.configured?'● 离线示例可用 · 创作需配置模型':s==='ready'?'● 百炼直连就绪':s==='starting'?'● 等待百炼直连…':s==='error'?'● 检查百炼连接':'● 本机服务已就绪';$('connection').classList.toggle('warn',!info.configured||s==='error');$('model-label').textContent=info.provider+' · '+info.model+'　｜　MotionSpec '+info.engine;$('network-detail').textContent=info.body_group_offline?'离线语义提供方已启用；真实模型传输禁用。几何求解、编译、预览和导出仍实际执行。':n?.message||'本机服务已启动。普通网络可直接发送需求。';}catch{$('connection').textContent='● 本机服务连接已断开';$('connection').classList.add('warn');}}
$('new-chat').onclick=()=>newChat().catch(e=>lock(false,e.message));$('send').onclick=()=>send('run');$('parse').onclick=()=>send('parse');$('prompt').oninput=()=>{if(busy)$('send').disabled=!/取消|停止|别做了|不用做了/.test($('prompt').value);$('char-count').textContent=$('prompt').value.length+' / 1000';$('prompt').style.height='auto';$('prompt').style.height=Math.min(170,$('prompt').scrollHeight)+'px';};$('prompt').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send('run');}};
$('try-combination').onclick=()=>{if(busy)return;$('chat-intent').value='create';$('use-context').checked=false;rememberMode();updateModeNote();$('prompt').value=creationExamples[0];$('prompt').dispatchEvent(new Event('input'));$('prompt').focus();$('usage-help').open=false;};
$('use-context').onchange=updateModeNote;$('chat-intent').onchange=()=>{rememberMode();updateModeNote();};
$('session-menu-delete').onclick=()=>{const target=sessionMenuTarget;closeSessionMenu();if(target)askDeleteSession(target);};
$('session-menu-rename').onclick=()=>{const target=sessionMenuTarget;closeSessionMenu();if(target)askRenameSession(target);};
document.addEventListener('pointerdown',e=>{if(!$('session-menu').contains(e.target))closeSessionMenu();});
document.addEventListener('contextmenu',e=>{if(!e.target.closest('.session-row'))closeSessionMenu();});
document.addEventListener('keydown',e=>{if($('session-menu').hidden)return;if(e.key==='Escape'){e.preventDefault();closeSessionMenu(true);}else if(e.key==='Tab')closeSessionMenu();else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();const items=Array.from($('session-menu').querySelectorAll('button:not(:disabled)')),index=items.indexOf(document.activeElement),next=e.key==='Home'?0:e.key==='End'?items.length-1:(index+(e.key==='ArrowUp'?-1:1)+items.length)%items.length;items[next]?.focus({preventScroll:true});}});
document.addEventListener('scroll',()=>closeSessionMenu(),true);window.addEventListener('resize',()=>closeSessionMenu());window.addEventListener('blur',()=>closeSessionMenu());
$('delete-session-confirm').onclick=()=>deleteSession();$('delete-session-cancel').onclick=()=>$('delete-session-dialog').close();$('delete-session-dialog').addEventListener('close',()=>{deleteTarget=null;});$('delete-session-dialog').addEventListener('cancel',e=>{if(busy)e.preventDefault();});
$('rename-session-form').onsubmit=renameSession;$('rename-session-cancel').onclick=()=>$('rename-session-dialog').close();$('rename-session-name').oninput=()=>renameError();$('rename-session-dialog').addEventListener('close',()=>{renameTarget=null;});$('rename-session-dialog').addEventListener('cancel',e=>{if(busy)e.preventDefault();});
$('history-toggle').onclick=()=>{$('history').hidden=!$('history').hidden;void loadHistory();};$('settings-toggle').onclick=openModelSettings;$('connection').onclick=openModelSettings;for(const b of document.querySelectorAll('.dismiss'))b.onclick=()=>b.closest('dialog').close();
$('direct').onclick=async()=>{if(!native){$('settings-message').textContent='请在桌面程序中启用直连。';return;}$('settings-message').textContent='即将请求Windows管理员确认，请按原来的百炼直连方式操作。';const s=await native.direct();$('network-detail').textContent=s.message;};$('workbook').onclick=async()=>{if(native){const r=await native.selectWorkbook();$('settings-message').textContent=r.message||'';}};$('logs').onclick=()=>previewDiagnostic();$('open-results').onclick=()=>native?.openResults();$('minimize').onclick=()=>native?.minimize();$('maximize').onclick=()=>native?.maximize();$('close').onclick=()=>native?.close();window.addEventListener('resize',()=>charts.forEach(f=>f()));
(async()=>{lock(true,'正在载入对话…');const [,rows]=await Promise.all([refreshInfo(),sessions()]);if(rows.length)await load(rows[0].id);else await newChat();document.body.dataset.ready='true';lock(false);if(info?.busy)resumeJob(info.busy);})().catch(e=>lock(false,e.message));setInterval(refreshInfo,2000);

async function watchJob(id){activeJob=id;lock(true,'任务运行中，可取消或刷新后继续查看');try{for(;;){const j=await api('/desk/jobs/'+id);if(['SUCCEEDED','FAILED','CANCELLED','INTERRUPTED','TIMED_OUT'].includes(j.state)){if(j.response){if(j.response.status>=400)throw Object.assign(Error(j.response.body.message||'任务未完成'),{response:j.response.body});return j.response.body;}if(active?.id===j.conversationId){active=await api('/desk/session/'+active.id);render();}throw Error(j.error?.message||j.state);}const m=j.metrics||{};$('progress').textContent=j.phase+' · 模型调用'+(m.calls||0)+'次 · 已计用量'+(m.charged_tokens||0);await new Promise(r=>setTimeout(r,250));}}finally{activeJob=null;lock(false);}}
async function resumeJob(job){if(jobWatch||activeJob)return;jobWatch=true;try{const r=await watchJob(job.id);if(r.conversation&&(!active||active.id===r.conversation.id)){active=r.conversation;render();updateSession();void refreshHistory();}}catch(e){lock(false,e.message);}finally{jobWatch=false;}}
async function cancelJob(){const id=activeJob||info?.busy?.id;if(!id){if(!active)return;const r=await api('/desk/chat',{conversationId:active.id,text:'取消当前任务',entry:'unified',intent:'auto',autoGenerate:true});active=r.conversation;render();lock(false,'任务已取消，成功版本保留');return;}await api('/desk/cancel',{jobId:id});$('progress').textContent='取消请求已处理';}
$('cancel-job').onclick=()=>cancelJob().catch(e=>lock(false,e.message));$('cancel-settings-job').onclick=$('cancel-job').onclick;
const modelProvider=$('model-provider'),openaiKey=$('openai-key'),saveModelProvider=$('save-model-provider');
$('capabilities-toggle').onclick=async()=>{
 try{
  const capabilities=await api('/desk/capabilities');
  $('capability-description').textContent=capabilities.user_description.summary;
  $('capabilities-dialog').showModal();
 }catch(error){
  $('progress').textContent=error.message;
 }
};
async function openModelSettings(){
 modelProvider.disabled=saveModelProvider.disabled=true;
 $('settings-dialog').showModal();
 try{await refreshInfo();await loadSettings();}
 finally{modelProvider.disabled=saveModelProvider.disabled=false;}
}
function updateModelSettings(){
 const selectedOpenAI=modelProvider.value==='openai';
 $('openai-key-row').hidden=!selectedOpenAI;
 $('openai-usage-note').hidden=!selectedOpenAI;
 const selectedCodex=modelProvider.value==='codex';
 $('codex-usage-note').hidden=!selectedCodex;
 $('check-codex').hidden=!selectedCodex||info?.model_provider!=='codex';
 const activeExternal=['openai','codex'].includes(info?.model_provider);
 for(const id of ['direct','workbook','candidate-model','evaluate-model'])$(id).disabled=activeExternal;
 $('activate-model').disabled=activeExternal||!modelEvaluation?.pass;
}
modelProvider.onchange=()=>{
 if(modelProvider.value!=='openai')openaiKey.value='';
 updateModelSettings();
};
function renderModelReasoning(){
 const profile=info?.model_reasoning;
 modelReasoning.closest('label').hidden=!profile||profile.options.length<2||!native?.saveModelReasoning||info.body_group_offline;
 if(!profile)return;
 modelReasoning.disabled=busy||!!reasoningSave||profile.options.length<2;
 if(reasoningSave)return;
 const signature=JSON.stringify(profile.options);
 if(modelReasoning.dataset.options!==signature){
  modelReasoning.replaceChildren(...profile.options.map(({value,label})=>{
   const option=el('option',label);option.value=value;return option;
  }));
  modelReasoning.dataset.options=signature;
 }
 modelReasoning.value=profile.value;
 modelReasoning.title=profile.model+' · 推理档位';
}
modelReasoning.onchange=async()=>{
 const profile=info.model_reasoning;
 reasoningSave=native.saveModelReasoning({provider:profile.provider,model:profile.model,value:modelReasoning.value})
  .then(saved=>{
   if(info?.model_reasoning?.provider===saved.provider&&info.model_reasoning.model===saved.model)
    info.model_reasoning=saved;
   return true;
  },error=>{
   $('progress').textContent=error.message;
   return false;
  });
 renderModelReasoning();
 await reasoningSave;
 reasoningSave=null;
 renderModelReasoning();
};
saveModelProvider.onclick=async()=>{
 const message=$('settings-message');
 if(!native?.saveModelConnection){message.textContent='请在本机桌面程序中保存模型连接。';return;}
 modelProvider.disabled=saveModelProvider.disabled=true;
 try{
  const r=await native.saveModelConnection({provider:modelProvider.value,key:openaiKey.value});
  openaiKey.value='';
  modelEvaluation=null;
  await refreshInfo();
  await loadSettings();
  message.textContent=r.message;
 }catch(e){message.textContent=e.message;}
 finally{modelProvider.disabled=saveModelProvider.disabled=false;}
};
$('check-codex').onclick=async()=>{
 const button=$('check-codex'),message=$('settings-message');
 if(!native?.checkCodex)return;
 button.disabled=true;
 try{message.textContent='正在测试 GPT-6.2 Sol…';message.textContent=(await native.checkCodex()).message;await refreshInfo();}
 catch(error){message.textContent=error.message;}
 finally{button.disabled=false;}
};
async function loadSettings(){try{
 modelProvider.value=info?.model_provider||'bailian';
 updateModelSettings();
 const s=await api('/desk/settings'),l=s.limits;$('allow-preferences').checked=!!s.permissions?.preferences;$('budget-calls').value=l.max_calls??'';$('budget-timeout').value=l.timeout_ms==null?'':l.timeout_ms/1000;$('budget-daily-calls').value=l.daily_calls??'';$('budget-daily-tokens').value=l.daily_tokens??'';$('budget-cost').value=l.max_cost??'';$('price-input').value=l.input_per_million??'';$('price-output').value=l.output_per_million??'';$('candidate-model').value=(['openai','codex'].includes(info?.model_provider)?info.model:s.activeModel||info?.model)||'';$('budget-usage').textContent='今日（UTC）模型调用'+s.usage.calls+'次，已计用量'+s.usage.tokens+'；费用按填写单价估算，服务账单以平台为准。';$('privacy-summary').textContent='发送范围：'+s.privacy.cloud.join('、')+'。不发送：'+s.privacy.excluded.join('、')+'。'+Object.values(s.privacy.retention).join('；')+'。';}catch(e){$('settings-message').textContent=e.message;}}
function budget(){const num=id=>$(id).value===''?null:Number($(id).value),seconds=num('budget-timeout');return{max_calls:num('budget-calls'),timeout_ms:seconds===null?null:Math.round(seconds*1000),daily_calls:num('budget-daily-calls'),daily_tokens:num('budget-daily-tokens'),max_cost:num('budget-cost'),input_per_million:num('price-input'),output_per_million:num('price-output')};}
$('save-budget').onclick=async()=>{try{await api('/desk/settings',{limits:budget()});$('settings-message').textContent='预算已保存';await loadSettings();}catch(e){$('settings-message').textContent=e.message;}};
$('evaluate-model').onclick=async()=>{try{modelEvaluation=null;$('activate-model').disabled=true;const r=await api('/desk/model-evaluate',{model:$('candidate-model').value.trim(),requestId:crypto.randomUUID(),preferAsync:true});modelEvaluation=r;$('activate-model').disabled=!r.pass;$('settings-message').textContent=r.pass?'本批5项同集验证通过，可以应用；不代表所有需求都能通过。':'本批验证未通过，当前模型保持。';$('diagnostic-content').hidden=false;$('diagnostic-content').textContent=JSON.stringify(r,null,2);}catch(e){$('settings-message').textContent=e.message;}};
$('activate-model').onclick=async()=>{try{if(!modelEvaluation?.pass)return;await api('/desk/settings',{model:modelEvaluation.model,evaluation_id:modelEvaluation.id,limits:budget()});$('settings-message').textContent='已应用通过本批测试的模型';await refreshInfo();}catch(e){$('settings-message').textContent=e.message;}};
$('reply-detail').onchange=async()=>{try{const r=await api('/desk/preferences',{conversationId:active.id,detail:$('reply-detail').value});active.taskStore.preferences=r.preferences;$('settings-message').textContent='本会话偏好已保存';}catch(e){$('settings-message').textContent=e.message;}};
function saveJSON(value,name){const blob=new Blob([JSON.stringify(value,null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
async function previewDiagnostic(){try{const p=await api('/desk/diagnostics-preview');diagnosticHash=p.sha256;$('diagnostic-content').hidden=false;$('diagnostic-content').textContent=JSON.stringify(p.data,null,2);$('diagnostic-export').disabled=false;}catch(e){$('settings-message').textContent=e.message;}}
$('diagnostic-preview').onclick=previewDiagnostic;$('diagnostic-export').onclick=async()=>{try{const p=await api('/desk/diagnostics-export',{sha256:diagnosticHash});saveJSON(p.data,'Migo-脱敏诊断.json');}catch(e){$('diagnostic-export').disabled=true;$('settings-message').textContent=e.message;}};
$('export-data').onclick=async()=>{try{saveJSON(await api('/desk/export-data',{}),'Migo-本地数据迁移.json');}catch(e){$('settings-message').textContent=e.message;}};
$('import-data').onchange=async e=>{try{const f=e.target.files[0];if(!f)return;const r=await api('/desk/import-data',JSON.parse(await f.text()));$('settings-message').textContent='导入'+r.files+'个文件；密钥配置需在本机设置。'+(r.warning||'');await sessions();await refreshHistory();}catch(e){$('settings-message').textContent=e.message;}};

$('allow-preferences').onchange=async()=>{try{await api('/desk/settings',{permissions:{preferences:$('allow-preferences').checked}});$('settings-message').textContent=$('allow-preferences').checked?'已授权发送会话表达偏好':'已撤回偏好发送授权；偏好仍可在本地保存';}catch(e){$('settings-message').textContent=e.message;}};

window.addEventListener('migo-open-history',async e=>{try{active=await api('/desk/import',{runId:e.detail});render();await sessions();await refreshHistory();}catch(error){lock(false,error.message);}});

$('restore-new-data').onclick=async()=>{try{if(!native?.restoreBackup)throw Error('请在桌面程序中恢复到新数据目录');const r=await native.restoreBackup();$('settings-message').textContent=r.message||(r.cancelled?'已取消，原数据保留':'');}catch(e){$('settings-message').textContent=e.message;}};
