'use strict';
// Host-side bounded repair. The vendored executors remain strict and unchanged.
// No LLM, network, hardware I/O, relaxed checks or source-curve edits here.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const MAX_REPAIRS=2,VERSION='connection-repair-1.0.0';
const clone=x=>structuredClone(x),hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const get=(o,p)=>p.split('.').reduce((v,k)=>v?.[k],o);
function set(o,p,v){const a=p.split('.'),k=a.pop();let n=o;for(const x of a)n=n[x]??=(/^\d+$/.test(x)?[]:{});n[k]=v;}
function explicit(parsed,p){
 if((parsed.evidence||[]).some(e=>e.field===p||p.startsWith(e.field+'.')))return true;
 // A model may omit evidence when the user explicitly repeats a default value.
 // Conservatively freeze timing edits if the original sentence specifies a
 // connection/settle/return duration, even if the evidence was omitted.
 return /(?:连接|衔接|过渡|收稳|归位|回待机)[^，,。；;\n]{0,12}(?:\d+(?:\.\d+)?|[一二两三四五六半])\s*秒|(?:\d+(?:\.\d+)?|[一二两三四五六半])\s*秒[^，,。；;\n]{0,8}(?:连接|衔接|过渡|收稳|归位|回待机)/.test(parsed.input||'');
}
function guidance(f){
 const code=f.code||'GENERATION_FAILED';
 if(/DYNAMICS/.test(code))return'新增连接的速度或加速度未通过软件参考检查。可明确调整对应连接时间；本次不会改素材幅度、节奏或检查阈值。';
 if(code==='OUTPUT_CHECK_FAILED')return'曲线范围、颈部联动或接缝检查未通过，不能仅凭这条错误决定缩幅或变速。请查看检查细节，再明确需要修改的部位或参数。';
 if(/DURATION|STAGE_TOO_SHORT/.test(code))return'现有时长要求与编排结果冲突。请明确允许调整总时长或阶段时长后重试。';
 if(/CONFLICT|OVERLAP/.test(code))return'存在通道或参数冲突。请明确各部位的素材与执行关系，程序不会自行删除轨道。';
 if(/DEPENDENCY|ASSET|EXECUTOR|HASH|SERIALIZATION/.test(code))return'工具、素材或输出一致性检查未通过，需要核对本机程序文件，本次不通过改动作参数绕过。';
 return'这类失败不在当前自动修正范围内，请根据原始工具提示调整需求或检查程序。';
}
function propose(spec,parsed,failure){
 if(!['NEW_SEAM_DYNAMICS','STAGE_SEAM_DYNAMICS'].includes(failure.code))return{changes:[],reason:guidance(failure)};
 if(spec.duration?.mode!=='derived')return{changes:[],reason:'已指定总时长目标，自动改连接可能改变总时长，因此保留要求并停止。'};
 const isParts=spec.schema_version==='0.3.0',details=failure.details;
 if(isParts&&details?.mapping?.length)return{changes:[],reason:'存在映射内部连续性问题，不能当作普通峰值超限修正。'};
 const peaks=isParts?details?.peaks:details;
 if(!Array.isArray(peaks)||!peaks.length)return{changes:[],reason:'工具没有提供可定位的连接峰值，不能猜测修改位置。'};
 const candidates=new Map();let definition=null;
 if(isParts)definition=require('./runtime-v03/check-spec.cjs').check(spec);
 for(const r of peaks){
  if(!r.finite||![r.max_speed,r.max_acceleration,r.speed_budget,r.acceleration_budget].every(Number.isFinite)||r.speed_budget<=0||r.acceleration_budget<=0)return{changes:[],reason:'连接测量缺少有限数值，无法据此调整。'};
  let field,base,lockFields=[],direction=1,label;
  const si=spec.stages.findIndex(s=>s.id===(isParts?r.stage_id:r.to));
  if(['final_return','return_standby'].includes(r.kind)){field='end_pose.transition_s';base=spec.end_pose.transition_s;lockFields=[field];label='最后回待机过渡';}
  else if(isParts&&['entry','settle'].includes(r.kind)&&si>=0){
   const stage=spec.stages[si],ti=stage.tracks.findIndex(t=>t.id===r.track_id);
   if(ti<0)return{changes:[],reason:'工具返回的轨道无法定位，停止自动修正。'};
   if(stage.duration_s!==undefined)return{changes:[],reason:'失败连接所在阶段已指定固定时长，保留该要求并停止。'};
   const partNames={head:'头部',arms:'双臂',left_arm:'左臂',right_arm:'右臂',head_pitch:'俯仰',head_yaw:'转头',head_roll:'歪头',head_lift:'升降'};
   field=`stages.${si}.tracks.${ti}.`+(r.kind==='entry'?'entry.duration_s':'hold.settle_s');base=get(spec,field);lockFields=[field];label=`第${si+1}阶段／${partNames[stage.tracks[ti].part]||stage.tracks[ti].part}／`+(r.kind==='entry'?'进入连接':'末端收稳');
   const t=definition.stages[si].tracks[ti],a=r.kind==='entry'?t.incoming[r.id]:t.source?.last[r.id],b=r.kind==='entry'?t.first[r.id]:t.last[r.id];
   // Equal positions with nonzero endpoint derivatives can overshoot MORE when
   // a bridge is lengthened. Try a shorter bridge, then recheck the whole motion.
   if(a&&b&&Math.abs(a[0]-b[0])<1e-7&&[a[1],a[2],b[1],b[2]].some(x=>Math.abs(x)>1e-5))direction=-1;
  }else if(!isParts&&r.kind==='stage_join'&&si>0){field=`stages.${si}.transition.duration_s`;base=(spec.stages[si].transition||spec.transition).duration_s;lockFields=[field,'transition.duration_s'];label=`第${si}→${si+1}阶段连接`;}
  else return{changes:[],reason:'失败位置属于素材内部或重复接缝，当前自动修正只处理阶段连接、轨道进入/收稳和最终归位。'};
  if(lockFields.some(p=>explicit(parsed,p)))return{changes:[],reason:label+'的时间由你明确指定，不能擅自改动。'};
  if(!(base>0))return{changes:[],reason:'零时长或无效连接不自动改为新的动作阶段。'};
  const factor=Math.max(1.25,Math.min(2,1.1*Math.max(r.max_speed/r.speed_budget,Math.sqrt(r.max_acceleration/r.acceleration_budget))));
  const existing=candidates.get(field);
  if(existing&&existing.direction!==direction)return{changes:[],reason:'同一连接不同通道需要的试调方向不一致，停止自动修正。'};
  candidates.set(field,{field,before:base,factor:Math.max(factor,existing?.factor||0),direction,label,measurements:[...(existing?.measurements||[]),r]});
 }
 const changes=[...candidates.values()].map(c=>({...c,after:Math.round(Math.min(3,Math.max(.1,c.before*(c.direction>0?c.factor:1/c.factor)))*1000)/1000,reason:c.direction<0?'端点位置相同但导数非零，先缩短连接以减少导数引起的过冲；必须重新检查。':'按速度比及加速度比平方根估算延长连接；必须重新检查。'}));
 if(changes.some(c=>Math.abs(c.after-c.before)<.001))return{changes:[],boundary_candidates:changes,reason:'连接时间已到自动试调边界（0.1～3秒），停止自动修正。'};
 return{changes,reason:'只试调未明确指定的连接时间，保留全部素材参数。'};
}
function run({spec,parsed,dir,execute}){
 const requested=clone(spec),report={policy_version:VERSION,max_repair_rounds:MAX_REPAIRS,repair_rounds:0,requested_spec:requested,requested_spec_sha256:hash(requested),attempts:[],outcome:null,hardware_validated:false,protected:'素材、裁取区间、幅度、节奏、重复、姿态、开始偏移和保持要求均不自动改动；不降低检查阈值。'};
 const save=()=>fs.writeFileSync(path.join(dir,'repair-record.json'),JSON.stringify(report,null,2)+'\n');
 let current=clone(spec),receipt,decision;
 for(let i=0;i<=MAX_REPAIRS;i++){
  const attemptDir=path.join(dir,'_attempts',String(i+1).padStart(2,'0'));fs.mkdirSync(attemptDir,{recursive:true});
  fs.writeFileSync(path.join(attemptDir,'requested.spec.json'),JSON.stringify(current,null,2)+'\n');
  const started=Date.now();try{receipt=execute(clone(current),attemptDir);}catch(e){receipt={status:'REJECTED',code:e.code||'GENERATION_FAILED',message:e.message,details:e.details??null,current_run_produced_motion:false};}
  fs.writeFileSync(path.join(attemptDir,'attempt-result.json'),JSON.stringify(receipt,null,2)+'\n');
  const accepted=receipt.current_run_produced_motion===true&&['PASS','PASS_WITH_WARNINGS'].includes(receipt.status);
  const attempt={attempt:i+1,repair_round:i,spec_sha256:hash(current),status:accepted?receipt.status:'REJECTED',elapsed_ms:Date.now()-started,receipt_file:path.relative(dir,path.join(attemptDir,'attempt-result.json')),changes_from_previous:decision?.changes||[]};
  if(!accepted)attempt.failure={code:receipt.code||'GENERATION_FAILED',message:receipt.message||'工具没有确认输出动作',details:receipt.details??null};
  report.attempts.push(attempt);
  if(accepted){report.outcome=i?'repaired':'not_needed';report.summary=i?`首次生成未通过，经${i}轮连接时间修正后通过离线检查。`:'首次生成通过离线检查，无需修正。';break;}
  if(i===MAX_REPAIRS){report.outcome='exhausted';report.stop_reason='已达到最多两轮修正，仍未通过完整检查。';break;}
  try{decision=propose(current,parsed,attempt.failure);}catch(e){decision={changes:[],reason:'无法核对可修改连接，停止自动修正：'+e.message};}
  if(!decision.changes.length){report.outcome='blocked';report.stop_reason=decision.reason;break;}
  const next=clone(current);for(const c of decision.changes){if(!/^end_pose\.transition_s$|^stages\.\d+\.transition\.duration_s$|^stages\.\d+\.tracks\.\d+\.(?:entry\.duration_s|hold\.settle_s)$/.test(c.field))throw Error('Repair field outside allowlist');
   if(c.field.includes('.transition.')&&!get(next,c.field.replace('.duration_s','')))set(next,c.field.replace('.duration_s',''),clone(next.transition));set(next,c.field,c.after);}
  current=next;report.repair_rounds=i+1;save();
 }
 report.applied_spec=current;report.applied_spec_sha256=hash(current);
 report.parameter_changes=report.attempts.flatMap(a=>a.changes_from_previous.map(c=>({...c,repair_round:a.repair_round})));
 if(report.outcome!=='not_needed'&&report.outcome!=='repaired')report.summary='本次没有输出动作。'+report.stop_reason;
 report.next_step=['blocked','exhausted'].includes(report.outcome)?guidance(report.attempts.at(-1).failure):'可以导入工作台预览，再安排真机试播。';
 save();return{receipt,spec:current,repair:report};
}
module.exports={run,propose,guidance,MAX_REPAIRS,VERSION};
