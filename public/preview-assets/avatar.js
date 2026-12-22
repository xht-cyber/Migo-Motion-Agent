/* Deterministic 2D motion illustration. This is not a physical robot simulator. */
(function(root){
'use strict';
const M=typeof module!=='undefined'&&module.exports?require('./math'):root.MotionMath;
const E=typeof module!=='undefined'&&module.exports?require('./eye-motion'):root.MigoEyes;
const Real=typeof module!=='undefined'&&module.exports?require('./avatar-real'):root.MigoRealAvatar;
const Cal=typeof module!=='undefined'&&module.exports?require('./avatar-calibration'):root.MigoAvatarCalibration;
const ARM=['Param23','Param26','Param46','Param50'];
const LABELS=['右上臂','右下臂','左上臂','左下臂'];
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),rad=x=>x*Math.PI/180;
function calibration(value={}){
 const out={schema:1,arms:{},head:{},poseMode:['curve','recorded'].includes(value?.poseMode)?value.poseMode:'auto',showJoints:Boolean(value?.showJoints),real:Real.settings(value?.real)};
 for(const id of ARM){const p=value?.arms?.[id]||{};out.arms[id]={neutral:Number.isFinite(p.neutral)&&p.neutral>=0&&p.neutral<=180?p.neutral:90,direction:p.direction===-1?-1:1};}
 for(const key of ['yaw','pitch','roll'])out.head[key]=value?.head?.[key]===-1?-1:1;
 return out;
}
function solve3(matrix,values){
 const a=matrix.map((row,i)=>[...row,values[i]]);
 for(let k=0;k<3;k++){
  let pivot=k;for(let i=k+1;i<3;i++)if(Math.abs(a[i][k])>Math.abs(a[pivot][k]))pivot=i;
  if(Math.abs(a[pivot][k])<1e-10)return null;[a[k],a[pivot]]=[a[pivot],a[k]];
  const v=a[k][k];for(let j=k;j<4;j++)a[k][j]/=v;
  for(let i=0;i<3;i++)if(i!==k){const factor=a[i][k];for(let j=k;j<4;j++)a[i][j]-=factor*a[k][j];}
 }
 return a.map(row=>row[3]);
}
function prepare(motion,config){
 const mapped=M.prepareMotion(motion,config,{mode:'mapped'}),models=new Map(mapped.models.map(m=>[m.id,m]));
 const provided=new Set(motion.Curves.filter(c=>!c.Target||c.Target==='Parameter').map(c=>c.Id));
 const n=config.neck_platform,headIDs=[n.param_yaw||'ParamAngleX',n.param_pitch||'ParamAngleY',n.param_roll||'ParamAngleZ',n.param_lift||'ParamAngleZ2'];
 const explicit=[1,2,3].some(j=>provided.has('_neck_servo_'+j));
 const completeNeck=[1,2,3].every(j=>provided.has('_neck_servo_'+j)),completeHead=headIDs.slice(1).every(id=>provided.has(id));
 const inverse=explicit&&(completeNeck||completeHead)&&[1,2,3].every(j=>models.has('neck'+j))&&n.tilt_gain>0?
  n.azimuth_deg.map(phi=>[1,n.tilt_gain*Math.cos(rad(phi)),n.tilt_gain*Math.sin(rad(phi))]):null;
 const recoverable=Boolean(inverse&&solve3(inverse,[0,0,0]));
 const missing=[];ARM.forEach((id,i)=>{if(!provided.has(id)||!models.has(id))missing.push(LABELS[i]);});
 const headAvailable=headIDs.map(id=>provided.has(id)&&models.has(id));
 if(provided.has('_neck_servo_yaw')&&models.has('neck4'))headAvailable[0]=true;
 if(recoverable)for(let i=1;i<4;i++)headAvailable[i]=true;
 ['左右转头','俯仰','歪头','升降'].forEach((name,i)=>{if(!headAvailable[i])missing.push(name);});
 const warnings=[];
 if(recoverable)warnings.push('头部姿态由颈部舵机目标按当前联动配置反算，仅作示意');
 else if(explicit)warnings.push('显式颈部输入不足或联动配置不可逆，无法还原完整头部姿态');
 if(missing.length)warnings.push('缺少'+missing.join('、')+'；示意中保持对应参考姿态');
 const eyeIDs=E.IDS.filter(id=>provided.has(id)&&models.has(id));if(eyeIDs.length){warnings.push('眼睛按原参数作表情示意；单路开合/笑眼同步显示双眼，不补写另一侧参数');if(eyeIDs.some(id=>/Ball[XY][23]$/.test(id)))warnings.push('附加眼球参数已保留，人物示意暂不映射其具体含义');}
 return{motion,config,models,provided,headIDs,headAvailable,eyeIDs,inverse:recoverable?inverse:null,recordedProfile:Cal.profileFor(motion,config),duration:mapped.duration,missing,warnings,supported:ARM.some(id=>provided.has(id)&&models.has(id))||headAvailable.some(Boolean)||eyeIDs.length>0};
}
function poseAt(prepared,time,settings={},side=0){
 const c=calibration(settings),t=clamp(Number(time)||0,0,prepared.duration),get=id=>{
  const model=prepared.models.get(id);if(!model)return null;const value=M.evaluate(model,t,side)[0];return Number.isFinite(value)?value:null;
 };
 const arms=ARM.map((id,i)=>{const angle=prepared.provided.has(id)?get(id):null,p=c.arms[id];return{id,label:LABELS[i],provided:angle!==null,angle:angle??p.neutral,delta:((angle??p.neutral)-p.neutral)*p.direction};});
 const h=prepared.headIDs,head={yaw:0,pitch:0,roll:0,lift:.5,estimated:Boolean(prepared.inverse)};
 for(const [i,key] of ['yaw','pitch','roll','lift'].entries())if(prepared.headAvailable[i])head[key]=get(h[i])??head[key];
 if(prepared.provided.has('_neck_servo_yaw'))head.yaw=get('neck4')??head.yaw;
 if(prepared.inverse){
  const solved=solve3(prepared.inverse,[1,2,3].map(j=>get('neck'+j)));
  if(solved){const n=prepared.config.neck_platform;head.pitch=solved[1];head.roll=solved[2];const low=n.lift_invert?n.lift_max_deg:n.lift_min_deg,gain=(n.lift_max_deg-n.lift_min_deg)*(n.lift_invert?-1:1);head.lift=gain?(solved[0]-low)/gain:.5;}
 }
 head.drawYaw=head.yaw*c.head.yaw;head.drawPitch=head.pitch*c.head.pitch;head.drawRoll=head.roll*c.head.roll;
 const estimate=c.poseMode!=='curve'&&Cal.estimate(prepared.recordedProfile,t,head.roll),recording={available:Boolean(prepared.recordedProfile),active:Boolean(estimate&&estimate.weight>0),mode:c.poseMode,profileId:prepared.recordedProfile?.id||null,estimatedRoll:estimate?.roll??null,weight:estimate?.weight||0,videoTime:estimate?.videoTime??null};
 if(estimate)head.drawRoll=estimate.roll*c.head.roll;
 const eyes={present:prepared.eyeIDs.length>0,openL:get('ParamEyeLOpen')??get('ParamEyeROpen')??1,openR:get('ParamEyeROpen')??get('ParamEyeLOpen')??1,smileL:get('ParamEyeLSmile')??get('ParamEyeRSmile')??0,smileR:get('ParamEyeRSmile')??get('ParamEyeLSmile')??0,gazeX:get('ParamEyeBallX')??0,gazeY:get('ParamEyeBallY')??0,values:Object.fromEntries(prepared.eyeIDs.map(id=>[id,get(id)]))};
 return{time:t,duration:prepared.duration,arms,head,eyes,recording,real:c.real,missing:prepared.missing,warnings:prepared.warnings,supported:prepared.supported,reference:false,showJoints:c.showJoints};
}
function referencePose(settings={}){
 const c=calibration(settings);return{time:0,duration:0,arms:ARM.map((id,i)=>({id,label:LABELS[i],provided:true,angle:c.arms[id].neutral,delta:0})),head:{yaw:0,pitch:0,roll:0,lift:.5,drawYaw:0,drawPitch:0,drawRoll:0,estimated:false},missing:[],warnings:[],supported:false,reference:true,real:c.real,showJoints:c.showJoints};
}
function geometry(pose){
 const cx=480,shoulderY=303,offset=62,upperLength=76,lowerLength=68;
 return[0,1].map(i=>{
  const a=pose.arms[i*2],b=pose.arms[i*2+1],sign=i?1:-1,base=i?0:Math.PI,rotation=i?-1:1;
  const upper=base+rotation*rad(a.delta),lower=base+rotation*rad(a.delta+b.delta),shoulder=[cx+sign*offset,shoulderY];
  const elbow=[shoulder[0]+Math.cos(upper)*upperLength,shoulder[1]+Math.sin(upper)*upperLength],hand=[elbow[0]+Math.cos(lower)*lowerLength,elbow[1]+Math.sin(lower)*lowerLength];
  return{side:i?'左臂':'右臂',shoulder,elbow,hand,upper,lower,upperLength,lowerLength,provided:[a.provided,b.provided]};
 });
}
const RECTS={head:[40,123,625,578],body:[694,294,532,502],upper:[153,918,387,223],lower:[727,926,422,207]};
function drawEyes(ctx,eyes,image){
 if(!eyes?.present)return;
 for(const [index,cx] of [-44.5,43.5].entries()){
  const open=clamp(index?eyes.openR:eyes.openL,0,2),smile=clamp(index?eyes.smileR:eyes.smileL,0,1),gx=clamp(eyes.gazeX,-1,1),gy=clamp(eyes.gazeY,-1,1),cy=19;
  if(Math.abs(open-1)<1e-9&&smile<1e-9&&Math.abs(gx)+Math.abs(gy)<1e-9)continue;
  ctx.save();ctx.translate(cx,cy);const skin=ctx.createLinearGradient(-28,-32,28,32);skin.addColorStop(0,index?'#ffe0bc':'#ffe5c5');skin.addColorStop(1,index?'#ffe5c6':'#ffe0bb');ctx.fillStyle=skin;ctx.beginPath();ctx.ellipse(0,0,28,32,0,0,Math.PI*2);ctx.fill();
  if(open<.07||smile>.8){ctx.strokeStyle='#73513f';ctx.lineWidth=2.8;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(-20,2);ctx.quadraticCurveTo(0,smile>.4?-13:8,20,2);ctx.stroke();}
  else{const height=25*(open<=1?open:1+.18*(open-1))*(1-.7*smile);ctx.save();ctx.beginPath();ctx.ellipse(0,0,22,height,0,0,Math.PI*2);ctx.fillStyle='#fffdf8';ctx.fill();ctx.clip();if(image?.width){const sx=index?428:186;ctx.drawImage(image,sx,403,103,122,-18+gx*5,-22+gy*4,36,43);}else{ctx.fillStyle='#447dac';ctx.beginPath();ctx.ellipse(gx*5,gy*4,15,20,0,0,Math.PI*2);ctx.fill();}ctx.restore();ctx.strokeStyle='#9f7657';ctx.lineWidth=1.1;ctx.beginPath();ctx.ellipse(0,0,22,height,0,Math.PI,2*Math.PI);ctx.stroke();}
  ctx.restore();
 }
}
function drawIllustration(ctx,pose,image,options={}){
 const width=ctx.canvas.width,height=ctx.canvas.height;ctx.save();ctx.setTransform(width/960,0,0,height/500,0,0);
 ctx.clearRect(0,0,960,500);ctx.fillStyle='#fffaf2';ctx.fillRect(0,0,960,500);
 ctx.strokeStyle='#edddc8';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(90,422);ctx.lineTo(870,422);ctx.stroke();
 ctx.save();ctx.translate(480,421);ctx.scale(1,.15);ctx.beginPath();ctx.arc(0,0,100,0,Math.PI*2);ctx.fillStyle='#d8c1a344';ctx.fill();ctx.restore();
 function sprite(name,x,y,w,h){const r=RECTS[name];if(image&&image.width)ctx.drawImage(image,...r,x,y,w,h);else{ctx.fillStyle='#fff0cf';ctx.strokeStyle='#d9955c';ctx.lineWidth=2;ctx.beginPath();ctx.roundRect(x,y,w,h,Math.min(w,h)/3);ctx.fill();ctx.stroke();}}
 const bones=geometry(pose);
 for(const bone of bones){
  for(const [name,start,angle,length,available] of [['upper',bone.shoulder,bone.upper,bone.upperLength,bone.provided[0]],['lower',bone.elbow,bone.lower,bone.lowerLength,bone.provided[1]]]){
   ctx.save();ctx.translate(...start);ctx.rotate(angle);if(Math.cos(angle)<0)ctx.scale(1,-1);ctx.globalAlpha=available?1:.42;
   const r=RECTS[name],w=length/.78,h=w*r[3]/r[2];sprite(name,-w*.11,-h/2,w,h);ctx.restore();
  }
 }
 sprite('body',402,274,156,147);
 const head=pose.head,yaw=rad(head.drawYaw),pitch=rad(head.drawPitch),headX=480+Math.sin(yaw)*19,headY=188-(clamp(head.lift,-.5,1.5)-.5)*44+Math.sin(pitch)*11;
 ctx.save();ctx.translate(headX,headY);ctx.rotate(rad(head.drawRoll));ctx.scale(Math.max(.45,Math.cos(yaw)),Math.max(.65,Math.cos(pitch)));sprite('head',-109,-101,218,202);drawEyes(ctx,pose.eyes,image);ctx.restore();
 if(pose.showJoints){
  for(const bone of bones){ctx.strokeStyle='#936b47';ctx.lineWidth=2;ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(...bone.shoulder);ctx.lineTo(...bone.elbow);ctx.lineTo(...bone.hand);ctx.stroke();ctx.setLineDash([]);for(const p of [bone.shoulder,bone.elbow,bone.hand]){ctx.fillStyle='#fff';ctx.strokeStyle='#916342';ctx.beginPath();ctx.arc(...p,4,0,Math.PI*2);ctx.fill();ctx.stroke();}}
 }
 ctx.font='15px "Microsoft YaHei",sans-serif';ctx.fillStyle='#8a6b50';ctx.textAlign='center';ctx.fillText('米果右侧',242,452);ctx.fillText('米果左侧',718,452);
 ctx.font='15px "Microsoft YaHei",sans-serif';ctx.textAlign='left';ctx.fillStyle='#765238';ctx.fillText(options.name||'Migo 动作预览',25,31);
 ctx.textAlign='right';ctx.fillText(pose.reference?'水平参考姿态':pose.time.toFixed(3)+' / '+pose.duration.toFixed(3)+' 秒',935,31);
 ctx.textAlign='center';ctx.font='13px "Microsoft YaHei",sans-serif';ctx.fillStyle='#9a806a';ctx.fillText('二维动作示意',480,483);
 ctx.restore();return bones;
}
function draw(ctx,pose,image,options={}){return pose.real?.style==='illustration'?drawIllustration(ctx,pose,image,options):Real.draw(ctx,pose,options);}
const api={ARM,LABELS,calibration,prepare,poseAt,referencePose,geometry,draw,drawEyes,RECTS};root.MotionAvatar=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
