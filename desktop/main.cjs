'use strict';
if(process.env.MIGO_R12_READ_AUDIT)require('../backend/resource-audit.cjs').install();
const {app,BrowserWindow,Menu,ipcMain,dialog,shell,session,safeStorage}=require('electron');
const fs=require('fs'),path=require('path'),{spawn}=require('child_process'),crypto=require('crypto');
const {loadDesktopPage}=require('./window-startup.cjs');
app.setName('Migo-动作agent');
if(process.platform==='win32')app.setAppUserModelId('com.migo.motionagent');
const defaultDataDir=path.join(process.env.PORTABLE_EXECUTABLE_DIR||(app.isPackaged?path.dirname(process.execPath):path.resolve(__dirname,'..')),'Migo动作Agent数据'),locationFile=path.join(path.dirname(defaultDataDir),'Migo-数据位置.json');
let selectedDataDir=null;if(fs.existsSync(locationFile)){const saved=JSON.parse(fs.readFileSync(locationFile));if(saved.schema!=='migo-data-location-1'||!path.isAbsolute(saved.directory))throw Error('数据目录选择记录损坏');selectedDataDir=saved.directory;}
const dataDir=process.env.MIGO_DESKTOP_DATA_DIR||selectedDataDir||defaultDataDir;
fs.mkdirSync(dataDir,{recursive:true});app.setPath('userData',path.join(dataDir,'界面缓存'));app.setAppLogsPath(path.join(dataDir,'logs'));
const attachedService=process.env.MIGO_STEP01_SERVICE_URL||null;
const sharedSettings=path.join(dataDir,'settings.local.json');
const useCodexProfile=app.isPackaged&&fs.existsSync(path.join(path.dirname(defaultDataDir),'Migo-Codex-连接'));
const settingsPath=useCodexProfile?path.join(dataDir,'settings.codex.local.json'):sharedSettings,backend=path.resolve(__dirname,'../backend');
if(!attachedService){
 if(!fs.existsSync(settingsPath)){
  const defaults=useCodexProfile&&fs.existsSync(sharedSettings)?JSON.parse(fs.readFileSync(sharedSettings,'utf8').replace(/^\uFEFF/,'')):{model:'qwen-plus'};
  if(useCodexProfile)defaults.provider='codex';
  require('./job-records.cjs').atomic(settingsPath,defaults);
 }
 process.env.MIGO_AGENT_SETTINGS_PATH=settingsPath;
}
const diagnostic=process.argv.find(s=>s.startsWith('--diagnose-startup='))?.slice('--diagnose-startup='.length),errors=[];
let win,service,baseURL,route={status:'idle',message:'尚未启用百炼直连'},routeStarting=false,stopPath,statusPath;
let desktopReady=false;
let codexConnection={status:'idle',message:'尚未检测 GPT‑6.2 Sol 连接。'},codexProbe;
const probeAbort=new AbortController();
function checkCodex(){
 if(codexProbe)return codexProbe;
 codexConnection={status:'starting',message:'正在测试本机 Codex 和 GPT‑6.2 Sol…'};
 codexProbe=(async()=>{
  const Codex=require('../backend/codex-provider.cjs');
  try{
   const result=await require('../backend/execution-context.cjs').run({signal:probeAbort.signal,deadline:Date.now()+35000},()=>
    Codex.request({model:Codex.MODEL,reasoning_effort:require('../backend/gpt-effort.cjs').resolve(require('../backend/model.cjs').settings().gpt_effort),messages:[{role:'system',content:'Return one JSON object.'},{role:'user',content:'Return {"ok":true}.'}]},{recheckLogin:true}));
   const reply=JSON.parse(JSON.parse(result.text).choices[0].message.content);
   if(reply.ok!==true)throw Error('Invalid response');
   codexConnection={status:'ready',message:'本机 Codex 已连接，GPT‑6.2 Sol 已返回测试响应。'};
  }catch(e){codexConnection={status:'error',message:e.code?.startsWith('CODEX_')?e.message:e.code==='ENV_NETWORK_DISABLED'?'当前运行环境禁止联网，请在 Windows 桌面正常打开 Migo。':'GPT‑6.2 Sol 连接测试未成功，可以重试。'};}
  return codexConnection;
 })().finally(()=>{codexProbe=null;});
 return codexProbe;
}
let quitAllowed=false,quitPrompt=false;
function log(s){fs.appendFileSync(path.join(dataDir,'logs','desktop.log'),new Date().toISOString()+' '+s+'\n');}
async function requestQuit(reason){
 if(quitAllowed||quitPrompt)return;quitPrompt=true;
 try{let busy=service?.getBusy()||null;
  if(attachedService)try{const response=await fetch(baseURL+'/desk/info',{signal:AbortSignal.timeout(2500)});if(!response.ok)throw Error('Service status unavailable');busy=(await response.json()).busy;}catch{busy={state:'UNKNOWN'};}
  log('close requested '+reason+' busy='+(busy?.state||'none'));
  if(busy){const answer=await dialog.showMessageBox(win,{type:'question',buttons:['继续等待','关闭程序'],defaultId:0,cancelId:0,message:'动作仍在处理，关闭会中断本次任务。'});log('close confirmation '+answer.response);if(answer.response!==1)return;}
  quitAllowed=true;app.quit();
 }catch(e){log('close check failed '+e.message);}finally{quitPrompt=false;}
}
function routeState(){if(statusPath&&fs.existsSync(statusPath))try{const r=JSON.parse(fs.readFileSync(statusPath,'utf8').replace(/^\uFEFF/,''));return{...route,status:r.status,message:r.status==='ready'?'百炼直连已就绪':r.status==='error'?'百炼直连未就绪：'+r.error:r.status==='stopped'?'百炼直连已撤销':'正在准备百炼直连'};}catch{}return route;}
async function startDirect(){
 if(require('../backend/model.cjs').providerId(require('../backend/model.cjs').settings())!=='bailian')return{status:'idle',message:'百炼直连仅用于阿里云百炼。'};
 if(routeStarting||routeState().status==='ready')return routeState();routeStarting=true;
 try{
  if(stopPath)fs.writeFileSync(stopPath,'stop');const id=crypto.randomUUID(),dir=path.join(dataDir,'network');fs.mkdirSync(dir,{recursive:true});statusPath=path.join(dir,id+'.json');stopPath=path.join(dir,id+'.stop');route={status:'starting',message:'正在请求Windows管理员确认，以启用百炼临时直连'};
  const endpoint=new URL((await require('../backend/model.cjs').credentials()).baseUrl),resolved=await require('../backend/endpoint-dns.cjs').resolve4(endpoint.hostname),dnsPath=statusPath.replace(/\.json$/,'.dns'),dnsBytes=JSON.stringify({schema:'migo-route-dns-1',agent_pid:process.pid,...resolved});fs.writeFileSync(dnsPath,dnsBytes,{flag:'wx'});
  const args=['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'start-direct.ps1'),'-WatchScript',path.join(__dirname,'direct-route-watch.ps1'),'-AgentProcessId',String(process.pid),'-AgentExecutable',process.execPath,'-SettingsPath',settingsPath,'-StatusPath',statusPath,'-StopPath',stopPath,'-DnsPath',dnsPath,'-DnsSha256',crypto.createHash('sha256').update(dnsBytes).digest('hex')];
  const child=spawn('powershell.exe',args,{windowsHide:true,stdio:['ignore','pipe','pipe']});let stderr='';child.stderr.on('data',c=>{stderr+=c.toString();});child.on('error',e=>{route={status:'error',message:'无法启动百炼直连：'+e.message};routeStarting=false;});child.on('close',code=>{routeStarting=false;if(code&&routeState().status!=='ready')route={status:'error',message:'直连启动未完成，请在连接设置中重试。'+stderr.slice(0,150)};});return route;
 }catch(e){routeStarting=false;route={status:'error',message:e.message};return route;}
}
async function start(){
 Menu.setApplicationMenu(null);fs.mkdirSync(path.join(dataDir,'logs'),{recursive:true});
 if(!attachedService)require('./model-connection.cjs').loadKey(settingsPath,safeStorage);
 if(app.isPackaged)await require('./trial-mode.cjs').seedAsync(dataDir);
 const bodyDescriptor=attachedService?null:require('../backend/body-group-product.cjs').descriptor();const seed=path.resolve(__dirname,'../seed-results');if(!bodyDescriptor?.r12&&!fs.existsSync(path.join(dataDir,'results'))&&fs.existsSync(seed))fs.cpSync(seed,path.join(dataDir,'results'),{recursive:true});
 if(attachedService){const u=new URL(attachedService);if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||!u.port||u.pathname!=='/'||u.username||u.password||u.search||u.hash)throw Error('Invalid STEP01 local service');const info=await(await fetch(u.origin+'/desk/info')).json();if((info.body_group||info.body_c2||info.body_prototype||info.step02b||info.step01)?.batch!==process.env.MIGO_STEP01_SERVICE_BATCH||(info.body_group||info.body_c2||info.body_prototype||info.step02b||info.step01)?.baseline_sha256!==require('../backend/evaluation-baseline.cjs').snapshot().sha256)throw Error('STEP01 service batch/baseline mismatch');baseURL=u.origin;}else{const {createService}=require('./service.cjs');service=createService({dataDir,bodyGroup:bodyDescriptor,nativeState:()=>({network:routeState(),codex_connection:codexConnection,desktop:true})});await new Promise((resolve,reject)=>{service.server.once('error',reject);service.server.listen(0,'127.0.0.1',resolve);});baseURL='http://127.0.0.1:'+service.server.address().port;}
 win=new BrowserWindow({title:'Migo-动作agent',width:1360,height:900,minWidth:880,minHeight:620,frame:false,backgroundColor:'#f7f7f4',show:false,icon:path.join(__dirname,'icon.ico'),webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',(event,url)=>{if(!url.startsWith(baseURL+'/'))event.preventDefault();});win.webContents.on('render-process-gone',(_,details)=>log('renderer '+details.reason));win.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
 session.defaultSession.setPermissionRequestHandler((_,__,callback)=>callback(false));
 session.defaultSession.on('will-download',(_,item)=>{item.setSaveDialogOptions({defaultPath:path.join(dataDir,item.getFilename()),title:'保存Migo-动作agent生成结果'});});
 win.on('close',event=>{if(!quitAllowed){event.preventDefault();void requestQuit('window');}});
 win.once('closed',()=>{desktopReady=false;log('window closed');win=null;});
 await loadDesktopPage(win,baseURL,log);
 if(diagnostic){const previewId=process.argv.find(x=>x.startsWith('--diagnose-preview='))?.slice('--diagnose-preview='.length);let previewDiagnostic=null;if(previewId){await win.webContents.executeJavaScript('window.MigoAgentPreview.open('+JSON.stringify(previewId)+')');previewDiagnostic=await win.webContents.executeJavaScript('window.MigoAgentPreview.snapshot()');if(previewDiagnostic.run_id!==previewId||!previewDiagnostic.model?.ready)throw Error('三维预览诊断失败');await win.webContents.executeJavaScript('document.getElementById("motion-preview-seek").value=String(window.MigoAgentPreview.snapshot().duration*.4);document.getElementById("motion-preview-seek").dispatchEvent(new Event("input"))');}await win.webContents.executeJavaScript('new Promise(resolve=>{const check=()=>document.body.dataset.ready==="true"&&document.querySelector(".session")?resolve():setTimeout(check,50);check();})');const preferences=win.webContents.getLastWebPreferences(),metadata=await win.webContents.executeJavaScript('({title:document.title,composer:!!document.getElementById("prompt"),desktop:!!window.migoDesktop,historyCount:document.getElementById("history-count").textContent,sessionDeleteButtons:document.querySelectorAll(".session-delete").length,titlebarHasVersion:!!document.querySelector(".titlebar .version"),defaultIndependent:!document.getElementById("use-context").checked,requestModeNote:document.getElementById("request-mode-note").textContent,questionModeAvailable:!!document.getElementById("chat-intent"),dialogMode:document.getElementById("chat-intent").value,modeOptions:Array.from(document.getElementById("chat-intent").options).map(o=>({value:o.value,text:o.text})),creationControlsHidden:document.getElementById("parse").hidden})');if(previewId){await win.webContents.executeJavaScript('new Promise(resolve=>{requestAnimationFrame(()=>requestAnimationFrame(resolve));setTimeout(resolve,1500);})');await new Promise(resolve=>setTimeout(resolve,300));const modelCanvas=await win.webContents.executeJavaScript('document.getElementById("motion-preview-canvas").toDataURL("image/png")');fs.writeFileSync(diagnostic+'.model.png',Buffer.from(modelCanvas.split(',')[1],'base64'));}fs.mkdirSync(path.dirname(diagnostic),{recursive:true});fs.writeFileSync(diagnostic+'.png',(await win.webContents.capturePage()).toPNG());fs.writeFileSync(diagnostic,JSON.stringify({success:true,runtime_sha256:require('../backend/evaluation-baseline.cjs').runtimeSnapshot(),executable_sha256:crypto.createHash('sha256').update(fs.readFileSync(process.execPath)).digest('hex'),appName:app.getName(),version:app.getVersion(),packaged:app.isPackaged,metadata,preview:previewDiagnostic,nodeIntegration:preferences.nodeIntegration,contextIsolation:preferences.contextIsolation,sandbox:preferences.sandbox,errors},null,2));app.quit();return;}
 desktopReady=true;
 if(process.env.MIGO_DESKTOP_HIDDEN!=='1')win.show();
 if(!attachedService&&require('../backend/model.cjs').settings().provider==='codex')void checkCodex();
 // Network routing is an explicit settings action, never a trial startup side effect.
log('desktop ready');
}
ipcMain.handle('migo:model-connection',(event,input)=>{
 if(attachedService||!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error('请从本机桌面设置更新模型连接。');
 if(service?.getBusy())throw Error('请等当前任务结束后再切换模型。');
 const wasCodex=require('../backend/model.cjs').settings().provider==='codex';
 const result=require('./model-connection.cjs').save(settingsPath,safeStorage,input);
 if(input.provider==='codex'&&(!wasCodex||codexConnection.status!=='ready'))void checkCodex();
 return result;
});
ipcMain.handle('migo:model-reasoning',(event,selection)=>{
 if(attachedService||!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error('请从本机桌面设置切换推理档位。');
 if(service?.getBusy())throw Error('请等当前任务结束后再切换推理档位。');
 const Model=require('../backend/model.cjs'),config=Model.settings(),provider=Model.providerId(config);
 const model=(provider==='bailian'?require('./data-governance.cjs').options(dataDir).activeModel:null)||config.model;
 return require('./model-connection.cjs').saveReasoning(settingsPath,selection,{provider,model});
});
ipcMain.handle('migo:codex-check',(event)=>{
 if(attachedService||!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame||require('../backend/model.cjs').settings().provider!=='codex')throw Error('请先在连接与设置中选择并保存本机 Codex。');
 return checkCodex();
});
ipcMain.handle('migo:restore',()=>require('./restore-dialog.cjs').restore({dialog,win,service,locationFile}));
ipcMain.handle('migo:status',()=>({network:routeState(),dataDir}));ipcMain.handle('migo:direct',()=>startDirect());
ipcMain.handle('migo:workbook',async()=>{const r=await dialog.showOpenDialog(win,{title:'选择百炼接入配置表',properties:['openFile'],filters:[{name:'Excel配置表',extensions:['xlsx']}]});if(r.canceled)return{cancelled:true};const s=JSON.parse(fs.readFileSync(settingsPath,'utf8').replace(/^\uFEFF/,''));s.credential_workbook=r.filePaths[0];fs.writeFileSync(settingsPath,JSON.stringify(s,null,2));return{success:true,message:'已更新配置表路径，重新打开程序后生效。'};});
ipcMain.handle('migo:results',()=>shell.openPath(path.join(dataDir,'results')));ipcMain.handle('migo:logs',()=>shell.openPath(path.join(dataDir,'logs')));ipcMain.on('migo:minimize',()=>win?.minimize());ipcMain.on('migo:maximize',()=>{if(win?.isMaximized())win.unmaximize();else win?.maximize();});ipcMain.on('migo:close',()=>{void requestQuit('titlebar');});
if(!app.requestSingleInstanceLock()){
 app.quit();
}else{
 app.on('second-instance',()=>{
  if(!desktopReady||!win)return;
  if(win.isMinimized())win.restore();
  win.show();
  win.focus();
 });
 app.whenReady().then(start).catch(error=>{
  try{
   log('startup '+error.message);
  }catch(logError){
   console.error('Could not write desktop startup log:',logError.message);
  }
  try{
   if(diagnostic){
    fs.writeFileSync(diagnostic,JSON.stringify({success:false,error:error.message,errors}));
   }else{
    const details=error.code==='MIGO_DESKTOP_STARTUP'
     ? error.message+'\n请重新打开 Migo。若仍无法启动，请提供日志：\n'+path.join(dataDir,'logs','desktop.log')
     : error.message;
    dialog.showErrorBox('Migo-动作agent启动失败',details);
   }
  }finally{
   app.quit();
  }
 });
}
app.on('before-quit',()=>{quitAllowed=true;probeAbort.abort();log('before quit');if(stopPath)try{fs.writeFileSync(stopPath,'stop');}catch{}service?.server.closeAllConnections();service?.server.close();});app.on('window-all-closed',()=>app.quit());
