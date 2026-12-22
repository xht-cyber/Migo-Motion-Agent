'use strict';

const {M,sha}=require('./runtime-v04/core.cjs');
const PROFILE='dasheng-293';
const pitch='ParamAngleY';
// The geometry model predates 293. Keep its unclipped envelope and check 293
// commands in a conservative, linear working range of the legacy pitch rig.
// This factor is for the simulator and is not a measured 293 servo calibration.
const SIMULATOR_SCALE=.48;
const arms=new Set(['Param23','Param26','Param46','Param50']);
const bounds=(ids,ranges)=>ranges.map((range,i)=>arms.has(ids[i])?[-1,range[1]]:range);

const GUIDE='本轮按大圣 293。机器人自身为方位基准。头部 pose.pitch 正数抬头、负数低头，±1 对应原生 ±30；yaw 正左。摇头未指定幅度时用 yaw ±0.83（约 ±25）。普通头部动作约两秒，未指定时长的舞蹈至少约两秒。手臂 pose 的 upper/lower 合法范围为 -0.5 到 1，原生下限 -1。明确指定的幅度、时长和保留范围优先。回待机优先用 plan.end:"standby"，多部位同时回位用 return_together；若明确需要单独写回位的 move，双臂真实待机的归一化 pose 是 {upper:-0.5,lower:0}，原姿势或其他明确目标仍按实际要求。点头用 {name,part:"head",tool:"nod",cycles:2}，程序按真机参考先抬到 +30，再低到 -15，每下之间重新抬起，最后平顺回到起姿。未明确要求变更时，省略 duration_s 和 pose。简单点头只提交这个任务，无需另写抬头、低头或回正轨迹。';
const STAGED_GUIDE='大圣 293 阶段动作：点头两下填 {"part":"head","motion":"nod","cycles":2}，默认先抬 +30、再低 −15，每下之间重新抬起，末尾自然回正。不要拆成抬头、低头和回正阶段。摇头用 motion:"shake"，未指定幅度默认左右约 ±25°；明确要求小幅时可填较小 strength。单独抬头用 up、低头用 down。普通头部动作含回位约两秒。未指定时长的舞蹈安排可见节拍，整个动作至少约两秒。有明确时长或幅度时优先遵守；如阶段接口无法精确表达，进入完整设计。';
const headDefaults=Object.freeze({strength:2/3,seconds:.85,shakeStrength:25/30,shakeSeconds:2});
const nodDuration=cycles=>.30+.35+(cycles-1)*.80+.40;

function promptFrame(text){
 return text.replaceAll('pitch<0 向上','pitch>0 向上').replaceAll('pitch 负仰正低','pitch 正仰负低')
  .replaceAll('pitch 仰负低正','pitch 仰正低负').replaceAll('pitch 仰负','pitch 仰正').replaceAll('pitch仰负','pitch仰正')
  .replaceAll('"pitch":-0.2','"pitch":0.2').replaceAll('点头或单方向往返用 move','点头用 nod。单方向往返用 move')
  .replaceAll('点头、单侧','单侧').replaceAll('点头、一次单向','一次单向');
}

function convertPose(task,factor){
 for(const pose of [task?.pose,task?.excursion,...(Array.isArray(task?.points)?task.points.map(point=>point.pose):[])]){
  if(Number.isFinite(pose?.pitch))pose.pitch*=factor;
 }
}

function adaptDraft(candidate,log,native,{alreadyInternal=false,referenceNod=false}={}){
 const factor=(alreadyInternal?1:-1)*(native?SIMULATOR_SCALE:1);
 const head=(candidate.tasks||[]).filter(task=>task.part==='head');
 for(const task of [...(candidate.tasks||[]),...(candidate.edits||[]).map(edit=>edit.task).filter(Boolean)]){
  convertPose(task,factor);
  if(task.tool==='oscillate'&&task.pose===undefined&&task.round_trip===undefined&&
     task.excursion&&Number.isInteger(task.cycles)&&Number.isFinite(task.duration_s)){
   task.round_trip=true;
   log.push({rule:'dasheng-centered-oscillation',task:task.name,basis:'excursion relative to actual entering pose'});
  }
 }
 for(const row of candidate.intent_contract?.requirements||[]){
  if(referenceNod&&candidate.operation==='create'&&row.predicate==='arrival_target'&&
     row.event==='motion_end'&&row.endpoint?.kind==='initial_pose'&&Object.keys(row.endpoint).length===1&&
     !row.scope&&row.parts?.length===1&&row.parts[0]==='head'&&row.tasks?.length===1&&
     head.length===1&&head[0].tool==='nod'&&head[0].name===row.tasks[0]){
   row.predicate='final_state';
   row.state='standby';
   delete row.event;
   delete row.endpoint;
   log.push({rule:'nod-end-at-initial-standby',requirement_id:row.id});
  }
  if(candidate.operation==='create'&&row.predicate==='final_state'&&row.state==='start_pose'&&
     row.end_scope==='plan'&&!row.scope){
   row.state='standby';
   delete row.end_scope;
   log.push({rule:'initial-state-is-configured-standby',requirement_id:row.id,scope:'whole new plan'});
  }
  if(row.predicate==='arrival_target'&&row.endpoint?.kind==='angle_direction'){
   for(const [axis,direction] of Object.entries(row.endpoint.axes||{}))if(direction==='center'){
    row.endpoint.axes[axis]='neutral';
    log.push({rule:'angle-center-alias',axis,before:'center',after:'neutral',requirement_id:row.id});
   }
  }
  if(row.axis!=='pitch'||!row.parts?.includes('head'))continue;
  if(!alreadyInternal&&(row.direction==='increase'||row.direction==='decrease'))
   row.direction=row.direction==='increase'?'decrease':'increase';
  if(row.predicate==='target'&&Number.isFinite(row.value))row.value*=factor;
 }
 log.push({rule:'dasheng-293-designer-pitch-frame',public_positive:'up',compiler_positive:'down'});
}

function publicTask(task,native){
 const view=structuredClone(task);
 convertPose(view,native?-1/SIMULATOR_SCALE:-1);
 return view;
}

function alternatePitch(motion){
 const result=structuredClone(motion);
 const curve=result.Curves.find(item=>item.Id===pitch);
 if(curve){
  const {Segments:segments}=curve;
  const invert=i=>{segments[i]=segments[i]===0?0:-segments[i]/SIMULATOR_SCALE;};
  invert(1);
  for(let index=2;index<segments.length;){
   const end=index+(segments[index]===1?7:3);
   for(let value=index+2;value<end;value+=2)invert(value);
   index=end;
  }
 }
 return result;
}

function exportBody(built,config){
 const motion=alternatePitch(built.motion);
 motion.Meta.MigoHardwareProfile=PROFILE;
 const models=M.prepareMotion(motion,config,{mode:'raw'}).models;
 const measured=models.filter(model=>arms.has(model.id)||model.id===pitch).map(model=>{
  const {min,max}=M.analyzeModel(model);
  return {id:model.id,min,max,range:model.id===pitch?[-30,30]:[-1,2]};
 });
 const overflow=measured.filter(({min,max,range})=>min<range[0]-1e-7||max>range[1]+1e-7);
 if(overflow.length)throw Object.assign(Error('大圣 293 导出曲线超出关节物理输入范围'),{
  code:'TARGET_RANGE',stage:'hardware-profile',details:{profile:PROFILE,diagnostics:overflow}
 });
 const json=JSON.stringify(motion,null,2)+'\n';
 return {...built,json,report:{...built.report,output_sha256:sha(json),
  hardware_profile:{id:PROFILE,pitch_positive:'up',simulator_pitch_scale:SIMULATOR_SCALE,
   measurements:measured,hardware_validated:false}}};
}

function nod(task,cycles,incoming,duration,freeScale,tempo,native,amplitude){
 const first=.30,down=.35,between=.40,neutral=.40;
 const reference=nodDuration(cycles);
 const factor=duration?duration/reference:freeScale/tempo;
 const scale=native?SIMULATOR_SCALE:1;
 const raise=-30*scale*Math.min(1,amplitude);
 const lower=Math.min(30*scale,(task.pose?.pitch===undefined?15*scale:30*task.pose.pitch)*amplitude);
 const points=[];
 for(let i=0;i<cycles;i++){
  points.push({target:{...incoming,[pitch]:raise},seconds:(i?between:first)*factor});
  points.push({target:{...incoming,[pitch]:lower},seconds:(i?between:down)*factor});
 }
 points.push({target:incoming,seconds:neutral*factor});
 return points;
}

function nodFromEnteringPose(task,cycles,incoming,duration,freeScale,tempo,native,amplitude){
 const direct=nod(task,cycles,incoming,duration,freeScale,tempo,native,amplitude);
 const entering=incoming[pitch],high=direct[0].target[pitch],low=direct[1].target[pitch];
 const margin=(low-high)*.02;
 if(task.pose?.pitch!==undefined||entering>high+margin&&entering<low-margin||!(high<0&&low>0))
  return {points:direct,entryCount:0};
 const centered={...incoming,[pitch]:0};
 const transition=.30*(duration?duration/(nodDuration(cycles)+.60):freeScale/tempo);
 const rhythm=nod(task,cycles,centered,duration?duration-2*transition:duration,freeScale,tempo,native,amplitude);
 return {points:[{target:centered,seconds:transition},...rhythm,{target:incoming,seconds:transition}],entryCount:1};
}

module.exports={PROFILE,GUIDE,STAGED_GUIDE,headDefaults,nodDuration,promptFrame,bounds,adaptDraft,publicTask,alternatePitch,exportBody,nod,nodFromEnteringPose};
