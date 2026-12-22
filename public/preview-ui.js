(function(){
'use strict';
let eyePrepared=null,eyeValues=null;let dialog=null,loading=null,generation=0,current=null,prepared=null,pose=null,settings=null,time=0,playing=false,frame=0,lastTick=0,lastDraw=0,rate=1,chartValues=[],chartModel=null,chartScale=null,nativePitch=null;
const $=id=>document.getElementById('motion-preview-'+id),clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),scripts=new Set();
function script(name){if(scripts.has(name))return Promise.resolve();return new Promise((resolve,reject)=>{const node=document.createElement('script');node.src='/preview-assets/'+name;node.onload=()=>{scripts.add(name);resolve();};node.onerror=()=>{node.remove();reject(Error('未能载入三维预览部件：'+name));};document.head.append(node);});}
async function json(url){const r=await fetch(url);const data=await r.json();if(!r.ok)throw Error(data.message||'无法读取预览文件');return data;}
function jsonNode(id,data){let node=document.getElementById(id);if(!node){node=document.createElement('script');node.type='application/json';node.id=id;document.body.append(node);}node.textContent=JSON.stringify(data);}
async function assets(){
 if(loading)return loading;
 loading=(async()=>{const [model,calibration]=await Promise.all([json('/preview-assets/model-data.json'),json('/preview-assets/avatar-calibration-data.json')]);jsonNode('avatar-calibration-data',calibration);
  for(const name of ['math.js','eye-motion.js','avatar-head.js','avatar-real.js','avatar-calibration.js','avatar.js','body-kinematics.js','avatar-maya.js','body-overlay.js'])await script(name);
  await window.MigoMayaModel.ready(model);return model;
 })().catch(e=>{loading=null;throw e;});return loading;
}
function init(){
 if(dialog)return;
 dialog=document.createElement('dialog');dialog.id='motion-preview-dialog';dialog.setAttribute('aria-labelledby','motion-preview-heading');
 dialog.innerHTML=`<div class="preview-heading"><div><span class="eyebrow">MAYA / MOTION PREVIEW</span><h2 id="motion-preview-heading">三维动作预览</h2></div><button id="motion-preview-close" class="secondary" aria-label="关闭三维预览">关闭 ×</button></div>
 <p id="motion-preview-name" class="preview-name"></p><p id="motion-preview-status" class="preview-status" role="status"></p>
 <canvas id="motion-preview-canvas" width="960" height="500" aria-label="米果动作三维模型，拖动旋转视角，滚轮缩放"></canvas>
 <div id="motion-preview-eye-panel" hidden><p id="motion-preview-eye-status"></p><canvas id="motion-preview-eyes" width="400" height="110" aria-label="正面观察机器人双眼，眼侧按机器人自身标注"></canvas></div>
 <div class="preview-controls"><button id="motion-preview-play" class="primary" data-motion>播放</button><button id="motion-preview-start" class="secondary" data-motion>回到开头</button><button id="motion-preview-prev" class="secondary" data-motion aria-label="后退一帧">−1帧</button><button id="motion-preview-next" class="secondary" data-motion aria-label="前进一帧">+1帧</button><button id="motion-preview-end" class="secondary" data-motion>到结尾</button><label>播放速度 <select id="motion-preview-rate" data-motion><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select></label><label><input id="motion-preview-loop" type="checkbox"> 循环播放</label></div>
 <div class="preview-seek-row"><input id="motion-preview-seek" type="range" min="0" max="1" step="0.001" value="0" aria-label="三维预览播放进度（秒）" data-motion><output id="motion-preview-time">0.000 / 0.000秒</output></div>
 <p id="motion-preview-phase" class="preview-phase"></p><div id="motion-preview-stages" class="preview-stage-buttons"></div>
 <div class="preview-views"><span>观察视角</span><button id="motion-preview-front" class="secondary" data-motion>正面</button><button id="motion-preview-quarter" class="secondary" data-motion>斜侧面</button><button id="motion-preview-side" class="secondary" data-motion>侧面</button><button id="motion-preview-focus" class="secondary" aria-pressed="false" data-motion>头部特写</button><button id="motion-preview-reset" class="secondary" data-motion>恢复视角</button><span class="muted">拖动旋转 · 滚轮缩放</span></div>
 <label id="motion-preview-body-label" hidden><input id="motion-preview-body-debug" type="checkbox" checked> 显示身体目标区域、手端与轨迹（模型内标注）</label><div id="motion-preview-head" class="preview-pose-values"></div><div id="motion-preview-arms" class="preview-pose-values"></div>
 <details class="preview-curve-details"><summary>同步曲线（与模型共用时间游标）</summary><div class="preview-curve-toolbar"><label>同步曲线 <select id="motion-preview-channel" data-motion></select></label><span id="motion-preview-curve-value"></span></div><canvas id="motion-preview-curve" width="960" height="150" aria-label="与三维预览共用时间游标的目标曲线"></canvas></details>
 <p id="motion-preview-warnings" class="muted"></p><p class="preview-note">使用工作台同一 Maya 模型与曲线姿态计算，展示文件要求的目标动作。慢放和视角操作只改变预览。真实舵机跟随、负载和碰撞仍需真机确认。</p>`;
 document.body.append(dialog);$('close').onclick=close;dialog.addEventListener('close',()=>{pause();generation++;});dialog.addEventListener('cancel',()=>pause());
 $('play').onclick=()=>playing?pause():play();$('start').onclick=()=>seek(0);$('end').onclick=()=>seek(current.motion.Meta.Duration);
 $('prev').onclick=()=>seek(time-1/fps());$('next').onclick=()=>seek(time+1/fps());$('seek').oninput=()=>seek(Number($('seek').value));
 $('rate').onchange=()=>{rate=Number($('rate').value);lastTick=performance.now();};$('channel').onchange=()=>{prepareChart();draw();};
 for(const [id,angle]of [['front',0],['quarter',30],['side',90]])$(id).onclick=()=>{settings.real.azimuth=angle;settings.real.elevation=8;settings.real.cameraRoll=0;draw();};
 $('focus').onclick=()=>{settings.real.focus=settings.real.focus==='head'?'full':'head';$('focus').textContent=settings.real.focus==='head'?'返回全身':'头部特写';$('focus').setAttribute('aria-pressed',String(settings.real.focus==='head'));draw();};
 $('reset').onclick=()=>{Object.assign(settings.real,{azimuth:0,elevation:8,cameraRoll:0,zoom:1,focus:'full'});$('focus').textContent='头部特写';$('focus').setAttribute('aria-pressed','false');draw();};
 const canvas=$('canvas');let drag=null;
 canvas.addEventListener('pointerdown',e=>{if(e.button!==0||!prepared)return;pause();drag={x:e.clientX,y:e.clientY,az:settings.real.azimuth,el:settings.real.elevation};canvas.setPointerCapture(e.pointerId);});
 canvas.addEventListener('pointermove',e=>{if(!drag)return;settings.real.azimuth=clamp(drag.az+(e.clientX-drag.x)*.35,-180,180);settings.real.elevation=clamp(drag.el+(e.clientY-drag.y)*.25,-15,50);draw();});
 for(const name of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(name,()=>{drag=null;});
 canvas.addEventListener('wheel',e=>{if(!prepared)return;e.preventDefault();settings.real.zoom=clamp(settings.real.zoom*(e.deltaY<0?1.08:1/1.08),.65,1.6);draw();},{passive:false});
 dialog.addEventListener('keydown',e=>{if(!prepared||['INPUT','SELECT','TEXTAREA','BUTTON'].includes(e.target.tagName))return;if(e.key===' '){e.preventDefault();playing?pause():play();}else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();seek(time+(e.key==='ArrowLeft'?-1:1)/fps());}});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();});window.addEventListener('resize',()=>{if(dialog.open&&prepared)draw();});window.addEventListener('beforeunload',pause);
}
function enabled(value){for(const node of dialog.querySelectorAll('[data-motion]'))node.disabled=!value;}
function fps(){const f=Number(current?.motion.Meta.Fps);return Number.isFinite(f)&&f>0?f:30;}
function close(){pause();dialog?.close();}
function pause(){playing=false;cancelAnimationFrame(frame);frame=0;if(dialog)$('play').textContent='播放';}
function seek(value){pause();if(!prepared)return;time=clamp(value,0,prepared.duration);draw();}
function play(){
 if(!prepared||!dialog.open||window.MigoMayaModel.state().status!=='ready')return;
 if(time>=prepared.duration-1e-9)time=0;playing=true;$('play').textContent='暂停';lastTick=performance.now();lastDraw=0;cancelAnimationFrame(frame);frame=requestAnimationFrame(tick);
}
function tick(now){
 if(!playing||!dialog.open)return;
 time=Math.min(prepared.duration,time+(now-lastTick)*rate/1000);lastTick=now;
 if(now-lastDraw>=1000/30||time>=prepared.duration){draw();lastDraw=now;}
 if(!playing)return;
 if(time>=prepared.duration){if($('loop').checked){time=0;lastTick=now;}else{pause();return;}}
 frame=requestAnimationFrame(tick);
}
function phases(){return current?.semantic_stages||current?.schedule?.stages||current?.sequence?.timeline?.filter(x=>x.kind==='stage')||[];}
function prepareChart(){
 const id=$('channel').value;
 chartModel=id==='ParamAngleY'&&nativePitch?nativePitch:prepared?.models.get(id);chartValues=[];if(!chartModel)return;
 for(let i=0;i<=300;i++)chartValues.push(window.MotionMath.evaluate(chartModel,prepared.duration*i/300)[0]);
 const min=Math.min(...chartValues),max=Math.max(...chartValues),pad=Math.max((max-min)*.1,.1);chartScale=[min-pad,max+pad];
}
function drawChart(){
 if(!chartModel)return;const canvas=$('curve'),c=canvas.getContext('2d'),W=960,H=150,[min,max]=chartScale,x=t=>45+(W-62)*t/prepared.duration,y=v=>H-26-(H-40)*(v-min)/(max-min);
 c.clearRect(0,0,W,H);c.fillStyle='#fbfcf9';c.fillRect(0,0,W,H);c.font='11px "Microsoft YaHei",sans-serif';
 for(const [i,p]of phases().entries()){c.fillStyle=i%2?'#eaf0e8':'#f0f4ec';c.fillRect(x(p.start_s),6,x(p.end_s)-x(p.start_s),H-30);}
 for(let j=0;j<=4;j++){const v=min+(max-min)*j/4;c.fillStyle='#76866d';c.fillText(v.toFixed(1),2,y(v)+3);c.fillText((prepared.duration*j/4).toFixed(2)+'s',x(prepared.duration*j/4)-12,H-6);c.strokeStyle='#dfe6da';c.beginPath();c.moveTo(45,y(v));c.lineTo(W-17,y(v));c.stroke();}
 c.strokeStyle='#56826b';c.lineWidth=1.6;c.beginPath();chartValues.forEach((v,i)=>i?c.lineTo(x(prepared.duration*i/300),y(v)):c.moveTo(x(0),y(v)));c.stroke();
 const value=window.MotionMath.evaluate(chartModel,time)[0];c.strokeStyle='#364b40';c.lineWidth=1;c.beginPath();c.moveTo(x(time),6);c.lineTo(x(time),H-24);c.stroke();c.fillStyle='#326653';c.beginPath();c.arc(x(time),y(value),4,0,Math.PI*2);c.fill();
 $('curve-value').textContent=value.toFixed(3)+(chartModel.id.startsWith('logic.')?(chartModel.id.endsWith('.open')?'（逻辑开合0～1）':chartModel.id.endsWith('.smile')?'（笑眼强度0～1）':'（逻辑方向−1～1）'):chartModel===nativePitch?'（293 原生俯仰指令）':chartModel.id==='ParamAngleZ2'?'（升降比例）':'°');
}
function drawEyes(){
 if(!eyePrepared)return;eyeValues=Object.fromEntries(eyePrepared.models.map(m=>[m.id,window.MotionMath.evaluate(m,time)[0]]));
 pose.eyes=window.MigoMayaModel.logicalEyePose(eyeValues);
 const c=$('eyes').getContext('2d');c.clearRect(0,0,400,110);c.fillStyle='#edf4f0';c.fillRect(0,0,400,110);c.font='13px sans-serif';
 for(const [side,x,label] of [['R',100,'机器人右眼'],['L',300,'机器人左眼']]){
  const open=pose.eyes['open'+side],gx=pose.eyes['gazeX'+side],gy=pose.eyes['gazeY'+side];
  c.fillStyle='#fff';c.beginPath();c.ellipse(x,47,39,Math.max(1,29*open),0,0,Math.PI*2);c.fill();c.save();c.clip();
  c.fillStyle='#326d70';c.beginPath();c.arc(x+gx*20,47-gy*15,15,0,Math.PI*2);c.fill();c.restore();
  c.fillStyle='#25483b';const smile=eyeValues['logic.'+(side==='L'?'left':'right')+'.smile'];
  c.fillText(label+' 开合'+open.toFixed(2)+(smile===undefined?'':' 笑眼'+smile.toFixed(2)),x-78,95);
 }
 $('eye-status').textContent='正面眼部示意 · 左右按机器人自身 · 与身体共用 '+time.toFixed(3)+'秒 · 实机眼屏映射未验证';
}
function draw(){
 if(!prepared||!dialog.open)return;
 pose=window.MotionAvatar.poseAt(prepared,time,settings);drawEyes();window.MigoMayaModel.draw($('canvas').getContext('2d'),pose);if(current.body_debug&&$('body-debug').checked)window.MigoBodyOverlay.draw($('canvas').getContext('2d'),current.body_debug,prepared,time,pose.real);window.MigoBodyOverlay?.capture(current?.body_debug,prepared,time);
 const state=window.MigoMayaModel.state();if(state.status==='error'){pause();enabled(false);dialog.dataset.ready='error';$('status').textContent='三维模型显示失败：'+state.error;return;}
 $('seek').value=String(time);$('time').textContent=time.toFixed(3)+' / '+prepared.duration.toFixed(3)+'秒';$('seek').setAttribute('aria-valuetext',$('time').textContent);
 const h=pose.head,pitch=nativePitch?window.MotionMath.evaluate(nativePitch,time)[0]:h.pitch;
 $('head').textContent='转头 '+h.yaw.toFixed(2)+'° · '+(nativePitch?'俯仰指令 '+pitch.toFixed(2):'俯仰 '+pitch.toFixed(2)+'°')+' · 歪头 '+h.roll.toFixed(2)+'° · 升降 '+(h.lift*100).toFixed(1)+'%';
 $('arms').textContent=pose.arms.map(a=>a.label+' '+(a.provided?a.angle.toFixed(2)+'°':'未提供')).join(' · ');
 const stages=phases(),index=stages.findIndex(s=>time>=s.start_s-1e-8&&time<=s.end_s+1e-8),last=stages.at(-1);
 $('phase').textContent=index>=0?'当前：'+(current.semantic_stages?stages[index].name:'第'+(index+1)+'阶段')+'（'+stages[index].start_s.toFixed(3)+'～'+stages[index].end_s.toFixed(3)+'秒）':last&&time>last.end_s?'当前：最后回待机':'当前：阶段连接';
 dialog.dataset.runId=current.run_id;dialog.dataset.time=String(time);dialog.dataset.ready='true';drawChart();
}
async function open(runId,draft){
 init();pause();const token=++generation;current=null;prepared=null;pose=null;nativePitch=null;eyePrepared=null;eyeValues=null;time=0;enabled(false);dialog.dataset.ready='false';dialog.dataset.runId=runId;
 $('name').textContent='读取完整动作…';$('status').textContent='首次打开正在载入 Maya 原模型与贴图，请稍候…';$('phase').textContent='';$('head').textContent='';$('arms').textContent='';$('warnings').textContent='';$('stages').replaceChildren();$('channel').replaceChildren();
 for(const id of ['canvas','curve']){const c=$(id).getContext('2d');c.clearRect(0,0,$(id).width,$(id).height);}if(!dialog.open)dialog.showModal();dialog.scrollTop=0;
 try{
  const [data]=await Promise.all([draft||json('/desk/preview/'+encodeURIComponent(runId)),assets()]);if(token!==generation||!dialog.open)return;
  current=data;prepared=window.MotionAvatar.prepare(data.display_motion||data.motion,data.config);
  if(data.hardware_profile==='dasheng-293')nativePitch=window.MotionMath.prepareMotion(data.motion,data.config,{mode:'raw'}).models.find(model=>model.id==='ParamAngleY');$('eye-panel').hidden=!data.eye_overlay;if(data.eye_overlay){eyePrepared=window.MotionMath.prepareMotion(data.eye_overlay.motion,data.config,{mode:'raw'});if(Math.abs(eyePrepared.duration-prepared.duration)>.001)throw Error('身体与眼部时域不一致');for(const m of eyePrepared.models)prepared.models.set(m.id,m);}if(!prepared.supported)throw Error('动作没有可预览的头部或手臂通道。');
  settings=window.MotionAvatar.calibration({poseMode:'curve'});rate=1;$('rate').value='1';$('loop').checked=false;$('focus').textContent='头部特写';$('focus').setAttribute('aria-pressed','false');
  $('seek').max=String(prepared.duration);$('seek').value='0';$('name').textContent=data.name;$('body-label').hidden=!data.body_debug;$('body-debug').onchange=draw;$('status').textContent='Maya 原模型 · '+(draft?'未通过的草稿':'完整导出动作')+' · '+prepared.duration.toFixed(3)+'秒 · '+fps()+'帧/秒';
  const options=[['Param23','右上臂'],['Param26','右下臂'],['Param46','左上臂'],['Param50','左下臂'],['ParamAngleX','左右转头'],['ParamAngleY','俯仰'],['ParamAngleZ','歪头'],['ParamAngleZ2','升降']];
  if(eyePrepared)for(const m of eyePrepared.models)options.push([m.id,(m.id.includes('.left.')?'逻辑左眼':'逻辑右眼')+(m.id.endsWith('.open')?'开合':m.id.endsWith('.smile')?'笑眼':m.id.endsWith('.x')?'视线横向':'视线纵向')]);
  for(const [id,label]of options)if(prepared.models.has(id)){const o=document.createElement('option');o.value=id;o.textContent=label;$('channel').append(o);}
  for(const [i,p]of phases().entries()){const b=document.createElement('button');b.className='secondary';b.textContent=current.semantic_stages?p.name+'起点':'第'+(i+1)+'阶段起点';b.onclick=()=>seek(p.start_s);$('stages').append(b);}
  $('warnings').textContent=prepared.warnings.join('。');enabled(true);prepareChart();draw();$('play').focus({preventScroll:true});
 }catch(e){if(token!==generation||!dialog.open)return;pause();prepared=null;enabled(false);$('status').textContent='无法打开三维预览：'+e.message+'。'+(draft?'可返回对话查看草稿的检查结果。':'动作文件及检查记录仍可下载。');dialog.dataset.ready='error';}
}
window.MigoAgentPreview={open,openDraft:draft=>open(draft.run_id,draft),close,compare:async id=>{await open(id);if(!prepared)return;Object.assign(settings.real,{azimuth:0,elevation:8,cameraRoll:0,zoom:1,focus:'full'});rate=1;$('rate').value='1';draw();},snapshot:()=>({run_id:current?.run_id,draft:current?.draft===true,time,playing,rate,duration:prepared?.duration,output_sha256:current?.output_sha256,camera:settings?.real?{...settings.real}:null,native_pitch_input:nativePitch?window.MotionMath.evaluate(nativePitch,time)[0]:null,eye_time:eyePrepared?time:null,eyes:eyeValues?{...eyeValues}:null,eye_sha256:current?.eye_overlay?.eye_sha256,manifest_sha256:current?.eye_overlay?.manifest_sha256,model:window.MigoMayaModel?.state(),pose:pose?structuredClone({arms:pose.arms,head:pose.head,recording:pose.recording}):null})};
})();
