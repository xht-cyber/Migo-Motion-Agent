/* Local continuity diagnostics and opt-in, checked trajectory edits. No hardware IO. */
(function(root){
'use strict';
const node=typeof module!=='undefined'&&module.exports,M=node?require('./math'):root.MotionMath,G=node?require('./generator'):root.ExcitedGenerator,R=node?require('./curve-review'):root.MigoCurveReview,N=node?require('./part-native'):root.MigoPartNative,E=node?require('./eye-motion'):root.MigoEyes;
const clone=x=>JSON.parse(JSON.stringify(x)),assert=(ok,msg)=>{if(!ok)throw Error(msg);},near=(a,b,tol=1e-8)=>Math.abs(a-b)<=tol;
const GROUPS=[{key:'arms',label:'手臂配合',ids:G.IDS.slice(0,4)},{key:'yaw',label:'左右转头',ids:[G.IDS[4]]},{key:'pitch',label:'俯仰',ids:[G.IDS[5]]},{key:'roll',label:'歪头',ids:[G.IDS[6]]},{key:'lift',label:'头部升降',ids:[G.IDS[7]]}];
const DEFAULTS={minPause:.3,retainPause:.18,connectorDuration:.2,smoothWindow:.12,nearSpeed:1,maxEdits:32};
function settings(value={}){const s={...DEFAULTS,...value};for(const[k,lo,hi]of[['minPause',.1,3],['retainPause',.04,1],['connectorDuration',.08,1],['smoothWindow',.04,.5],['nearSpeed',.1,5]])assert(Number.isFinite(s[k])&&s[k]>=lo&&s[k]<=hi,k+'超出允许范围');if(s.flowWindow!==undefined)assert(Number.isFinite(s.flowWindow)&&s.flowWindow>=.08&&s.flowWindow<=1,'自然衔接窗口超出允许范围');if(s.tailMinDuration!==undefined)assert(Number.isFinite(s.tailMinDuration)&&s.tailMinDuration>=.001&&s.tailMinDuration<=3,'尾部静止识别时长超出允许范围');assert(s.retainPause<s.minPause,'保留停留应小于停顿识别阈值');assert(s.maxEdits===32,'本轮最多接受32处修改');return s;}
function segmentRecords(curve,T){const a=curve.Segments,out=[];let t=a[0],q=a[1];if(t>0)out.push({type:0,t0:0,q0:q,t1:t,q1:q,values:[t,q]});for(let j=2;j<a.length;){const type=a[j++],values=a.slice(j,j+(type===1?6:2));j+=values.length;out.push({type,t0:t,q0:q,t1:values.at(-2),q1:values.at(-1),values});t=values.at(-2);q=values.at(-1);}if(t<T-1e-10)out.push({type:0,t0:t,q0:q,t1:T,q1:q,values:[T,q]});return out;}
function split(b,u){const p=b.slice(),l=[p[0]],r=[p[3]];for(let n=3;n>0;n--){for(let i=0;i<n;i++)p[i]+=(p[i+1]-p[i])*u;l.push(p[0]);r.unshift(p[n-1]);}return[l,r];}
function bezValue(p,u){const v=split(p,u)[0];return v[3];}
function parameter(p,t){if(t<=p[0])return 0;if(t>=p[3])return 1;let lo=0,hi=1;for(let i=0;i<56;i++){const mid=(lo+hi)/2;if(bezValue(p,mid)<t)lo=mid;else hi=mid;}return(lo+hi)/2;}
function section(s,a,b){if(near(a,s.t0,1e-12)&&near(b,s.t1,1e-12))return{...s,values:s.values.slice()};
 if(s.type===1){const t=[s.t0,s.values[0],s.values[2],s.t1],q=[s.q0,s.values[1],s.values[3],s.q1],u0=parameter(t,a),u1=parameter(t,b),sub=p=>{let v=split(p,u1)[0];return u0===0?v:split(v,u0/u1)[1];},x=sub(t),y=sub(q);return{type:1,t0:a,q0:y[0],t1:b,q1:y[3],values:[x[1],y[1],x[2],y[2],b,y[3]]};}
 const value=t=>s.type===0?s.q0+(s.q1-s.q0)*(t-s.t0)/(s.t1-s.t0):s.type===2?s.q0:s.q1;
 if(s.type===2&&near(b,s.t1))return{...s,t0:a,values:[b,s.q1]};if(s.type===3&&near(a,s.t0))return{...s,t1:b,values:[b,s.q1]};return{type:0,t0:a,q0:value(a),t1:b,q1:value(b),values:[b,value(b)]};
}
function push(out,s,offset=0){out.push(s.type);for(let i=0;i<s.values.length;i+=2)out.push(s.values[i]+offset,s.values[i+1]);}
function exactHolds(models,T){if(!models.length)return[];const cuts=[...new Set([0,T,...models.flatMap(m=>m.segs.flatMap(s=>[s.t0,s.t1])),...models.flatMap(m=>m.events.map(e=>e.t))])].filter(t=>t>=0&&t<=T).sort((a,b)=>a-b),out=[];
 for(let i=1;i<cuts.length;i++){const a=cuts[i-1],b=cuts[i],t=(a+b)/2;if(b-a<1e-8)continue;const flat=models.every(m=>{const s=m.segs.find(s=>t>=s.t0&&t<=s.t1);return !s||s.y.slice(1).every(v=>Math.abs(v)<1e-10);});if(flat){const noJump=models.every(m=>Math.abs(M.evaluate(m,a,-1)[0]-M.evaluate(m,a,1)[0])<1e-8);if(out.length&&near(out.at(-1).end,a)&&noJump)out.at(-1).end=b;else out.push({start:a,end:b});}}
 return out.map(x=>({...x,duration:x.end-x.start}));
}
function rawModels(motion,config){return M.prepareMotion(motion,config,{mode:'raw'}).models;}
function physicalModels(motion,config){return M.prepareMotion(motion,config).models.filter(m=>G.SERVO_IDS.includes(m.id));}
function finitePeaks(models){return models.map(m=>{let speed=0,acceleration=0,nonfinite=false;for(const r of m.kind==='scalar'?m.segs:m.regions){const one=m.kind==='scalar'?{...m,start:r.t0,end:r.t1,segs:[r],events:[]}:{...m,start:r.a,end:r.b,regions:[r],events:[]},s=M.analyzeModel(one);if(Number.isFinite(s.maxSpeed))speed=Math.max(speed,s.maxSpeed);else nonfinite=true;if(Number.isFinite(s.maxAcceleration))acceleration=Math.max(acceleration,s.maxAcceleration);else nonfinite=true;}return{id:m.id,speed,acceleration,nonfinite};});}
function knownBoundaries(base){const T=base.motion.Meta.Duration,c=base.provenance?.composition;if(!c||!near(c.actualDuration,T,1e-6))return clone(base.provenance?.continuity?.boundaries||[]).filter(b=>b.start>=0&&b.end<=T+1e-8);const out=[];
 for(const p of c.parts){for(const clip of p.clips||[p]){const start=clip.startTime||0,cycle=clip.cycleDuration,bridge=clip.repeatBridgeDuration||0;for(let n=1;n<(clip.repeat||1);n++){const a=start+n*cycle+(n-1)*bridge;out.push({group:p.group,label:p.label,ids:p.ids,start:a,end:a+bridge,kind:'repeat'});}}for(const j of p.sequenceConnections||[])out.push({group:p.group,label:p.label,ids:p.ids,start:j.startTime,end:j.endTime,kind:'sequence'});}return out;
}
function baseOptions(base,config){return G.resolve(config,{outputPolicy:'expanded-output-v1',...base.provenance?.options,bodyOnly:true,reviewPolicy:'reference-warnings-v1',expressionPolicy:'eye-curves-v1'}).options;}
function inspectable(motion){assert(motion?.Version===3&&Array.isArray(motion.Curves)&&motion.Curves.length,'不是有效的motion3动作');assert(motion.Meta?.Duration>0&&motion.Meta.Duration<=120,'连贯性分析支持0至120秒动作');assert(motion.Curves.length<=64,'曲线数量过多');assert(new Set(motion.Curves.map(c=>c.Id)).size===motion.Curves.length,'曲线Id重复');let n=0;for(const c of motion.Curves){M.parseCurve(c);n+=c.Segments.length;}assert(n<=10000,'连贯性分析最多接收10000个曲线数值');}
// Flow edits operate on the common time axis. They never invent a reset posture.
function algorithm(s){return s.flowWindow!==undefined?'continuity-3':s.tailMinDuration===undefined?'continuity-1':'continuity-2';}
function flowCandidates(base,config,s,raw,boundaries){
 if(s.flowWindow===undefined)return[];
 const T=base.motion.Meta.Duration,groups=[],ranges=G.resolve(config).ranges,all=raw.filter(m=>G.IDS.includes(m.id)),spans=new Map(all.map(m=>{const r=M.analyzeModel(m);return[m.id,r.max-r.min];}));
 for(const b of boundaries.filter(b=>b.group!=='eyes'&&!b.flowResolved).sort((a,b)=>a.start-b.start)){
  let g=groups.find(g=>near(g.start,b.start,1e-6)&&near(g.end,b.end,1e-6));if(!g){g={start:b.start,end:b.end,ids:[],kinds:[]};groups.push(g);}g.ids=[...new Set(g.ids.concat(b.ids))];g.kinds.push(b.kind);
 }
 const issues=[];
 for(const b of groups){
  const ids=b.ids.filter(id=>spans.get(id)>1e-5),models=all.filter(m=>ids.includes(m.id));if(!models.length)continue;
  const stopped=models.every(m=>[M.evaluate(m,b.start,-1),M.evaluate(m,b.end,1)].every(v=>v.slice(0,3).every(Number.isFinite)&&Math.abs(v[1])<1e-5));if(!stopped)continue;
  const nearStart=models.every(m=>{const k=G.IDS.indexOf(m.id),range=ranges[k][1]-ranges[k][0],q=M.evaluate(m,0,1)[0];return Math.max(Math.abs(M.evaluate(m,b.start,-1)[0]-q),Math.abs(M.evaluate(m,b.end,1)[0]-q))<=range*.03;});if(!nearStart)continue;
  const previous=groups.filter(g=>g.end<b.start-1e-6).at(-1)?.end??0,next=groups.find(g=>g.start>b.end+1e-6)?.start??T,pad=Math.min(s.flowWindow,(b.start-previous)*.3,(next-b.end)*.3),a=b.start-pad,z=b.end+pad;
  if(pad<.05||a<=1e-6||z>=T-1e-6)continue;
  const ref=Object.fromEntries(models.map(m=>[m.id,M.evaluate(m,b.start,-1)[0]])),distance=t=>Math.sqrt(models.reduce((v,m)=>{const k=G.IDS.indexOf(m.id),range=ranges[k][1]-ranges[k][0];return v+((M.evaluate(m,t)[0]-ref[m.id])/range)**2;},0));
  if(distance(a)<.02||distance(z)<.02)continue;
  issues.push({start:a,end:z,seamStart:b.start,seamEnd:b.end,joinKinds:[...new Set(b.kinds)],reference:ref,detectIds:models.map(m=>m.id),boundaryKnown:true,commonTimeAxis:true});
 }
 return issues;
}
function spliceWhole(motion,a,b,h,config,joins){
 const T=motion.Meta.Duration,delta=b-a-h,added=[];assert(a>0&&b<T&&h>0&&delta>=-1e-10,'全身衔接窗口无效');
 for(const curve of motion.Curves){const model=rawModels({Meta:{Duration:T},Curves:[curve]},config)[0],eye=E.IDS.includes(curve.Id),left=M.evaluate(model,a,-1).slice(0,3),right=M.evaluate(model,b,1).slice(0,3);assert((eye?[left[0],right[0]]:[...left,...right]).every(Number.isFinite),'衔接端点导数无有限值');assert(!model.events.some(e=>e.t>=a-1e-8&&e.t<=b+1e-8&&Math.abs(e.left-e.right)>1e-7),'衔接窗口含位置阶跃，保留原段');
  const records=segmentRecords(curve,T),out=[0,records[0].q0];for(const r of records)if(r.t0<a-1e-10){const end=Math.min(a,r.t1);if(end>r.t0+1e-10)push(out,section(r,r.t0,end));}assert(near(out.at(-2),a,1e-7),'衔接起点切分失败');
  if(eye){out.push(0,a+h,right[0]);for(const t of[a,a+h])added.push({id:curve.Id,time:t,kind:'flow-return',continuity:'C0'});}
  else if(curve.Id==='ParamAngleY'&&left[0]*right[0]<0){out.push(...N.bridge(left,[0,0,0],a,h/2),...N.bridge([0,0,0],right,a+h/2,h/2));for(let n=0;n<=6;n++)added.push({id:curve.Id,time:a+h*n/6,kind:'flow-return'});}
  else{out.push(...N.bridge(left,right,a,h));for(let n=0;n<=3;n++)added.push({id:curve.Id,time:a+h*n/3,kind:'flow-return'});}
  for(const r of records)if(r.t1>b+1e-10){const start=Math.max(b,r.t0);if(r.t1>start+1e-10)push(out,section(r,start,r.t1),-delta);}assert(near(out.at(-2),T-delta,1e-7),'衔接后时长不一致');curve.Segments=out;
 }
 motion.Meta.Duration=T-delta;R.recount(motion);return joins.flatMap(j=>j.time<a-1e-8?[j]:j.time>b+1e-8?[{...j,time:j.time-delta}]:[]).concat(added);
}
function flowQuality(motion,config,a,b,issue){const ranges=G.resolve(config).ranges,models=rawModels(motion,config).filter(m=>issue.detectIds.includes(m.id));let minimumDistance=Infinity,minimumSpeed=Infinity;for(let i=0;i<=60;i++){const t=a+(b-a)*i/60;let d=0,v=0;for(const m of models){const k=G.IDS.indexOf(m.id),span=ranges[k][1]-ranges[k][0],q=M.evaluate(m,t);d+=((q[0]-issue.reference[m.id])/span)**2;v+=(q[1]/span)**2;}minimumDistance=Math.min(minimumDistance,Math.sqrt(d));minimumSpeed=Math.min(minimumSpeed,Math.sqrt(v));}return{minimumDistance,minimumSpeed,method:'61点归一化采样，仅检查接缝仍否回位停稳，不作为自然感评分'};}

function analyze(base,config,value={}){
 const s=settings(value),motion=base.motion;inspectable(motion);const raw=rawModels(motion,config),T=motion.Meta.Duration,boundaries=knownBoundaries(base),issues=[],groups=[];let serial=0;
 const add=(type,group,ids,start,end,reason,automatic,extra={})=>{const issue={id:'issue-'+serial++,type,group,ids,start,end,duration:end-start,reason,automatic,...extra};issues.push(issue);return issue;};
 for(const group of GROUPS){const models=raw.filter(m=>group.ids.includes(m.id));if(!models.length)continue;const holds=exactHolds(models,T),moving=models.some(m=>{const row=M.analyzeModel(m);return row.max-row.min>1e-7;}),first=holds.find(h=>near(h.start,0))?.end||0,last=holds.find(h=>near(h.end,T))?.start??T;groups.push({key:group.key,label:group.label,ids:models.map(m=>m.id),moving,firstMovement:moving?first:null,lastMovement:moving?last:null,holds});
  if(moving)for(const h of holds)if(h.duration>=s.minPause&&h.start>1e-7&&h.end<T-1e-7){const linked=boundaries.some(b=>b.group===group.key&&b.start>=h.start-1e-8&&b.end<=h.end+1e-8);add(linked?'repeat-rest':'pause',group.label,models.map(m=>m.id),h.start,h.end,linked?'重复/拼接处前后保持叠加；可选择缩短':'素材内部保持，可能具有表达作用，默认保留',linked,{boundaryKnown:linked});}
 }
 for(const b of boundaries)if(b.group!=='eyes'&&b.end-b.start>s.connectorDuration+.04&&!issues.some(i=>i.type==='repeat-rest'&&i.ids.some(id=>b.ids.includes(id))&&i.start<=b.start&&i.end>=b.end))add('connector',b.label,b.ids,b.start,b.end,'已知新增'+(b.kind==='repeat'?'重复':'拼接')+'连接；尝试缩短，检查失败则保留',true);
 for(const flow of flowCandidates(base,config,s,raw,boundaries))add('flow-return','全身接缝',motion.Curves.map(c=>c.Id),flow.start,flow.end,'已知重复/拼接点回到起始姿态并停稳；可跳过附近收势与起势，全部通道共用剪接时点',true,flow);
 const allHolds=exactHolds(raw,T),tail=allHolds.find(h=>near(h.end,T));if(tail&&tail.duration>=(s.tailMinDuration??s.minPause)&&tail.start>0)add('tail','全部输出通道',motion.Curves.map(c=>c.Id),tail.start,T,'所有曲线（含眼睛）共同静止的末尾，选中后缩短文件',true);
 let positionJumps=0,velocityJumps=0,accelerationJumps=0;const events=[];
 for(const m of raw.filter(m=>G.IDS.includes(m.id))){const cuts=[...new Set(m.segs.slice(1).map(s=>s.t0).concat(m.events.map(e=>e.t)))].filter(t=>t>1e-6&&t<T-1e-6).sort((a,b)=>a-b);const candidates=[];
  for(const t of cuts){const a=M.evaluate(m,t,-1).slice(0,3),b=M.evaluate(m,t,1).slice(0,3),d=a.map((x,k)=>Math.abs(x-b[k])),type=d[0]>1e-7?'position-jump':!Number.isFinite(d[1])||d[1]>1e-5?'velocity-jump':!Number.isFinite(d[2])||d[2]>1e-3?'acceleration-jump':null;if(!type)continue;if(type==='position-jump')positionJumps++;else if(type==='velocity-jump')velocityJumps++;else accelerationJumps++;events.push({id:m.id,time:t,type,left:a,right:b,difference:d});if(type!=='position-jump')candidates.push({t,type});else add(type,M.LABELS?.[m.id]||G.LABELS[G.IDS.indexOf(m.id)],[m.id],t,t,'位置阶跃；本版只标记，不自动改写动作语义',false,{actionable:false});}
  for(let i=0;i<candidates.length;i++){const {t,type}=candidates[i],prev=cuts.filter(x=>x<t-1e-8).at(-1)??0,next=cuts.find(x=>x>t+1e-8)??T,a=t-Math.min(s.smoothWindow/2,(t-prev)*.4),b=t+Math.min(s.smoothWindow/2,(next-t)*.4);add(type,G.LABELS[G.IDS.indexOf(m.id)],[m.id],a,b,type==='velocity-jump'?'速度在节点处突变；尝试局部C2重建':'加速度在节点处突变；可选局部C2重建',type==='velocity-jump',{eventTime:t,actionable:b-a>=.015});}
 }
 const physical=physicalModels(motion,config),step=Math.max(1/120,T/6000),nearStops=[];let current=null,jerkSum=0,jerkCount=0;
 for(let i=0;i<Math.ceil(T/step);i++){const a=i*step,b=Math.min(T,(i+1)*step),v=physical.map(m=>M.evaluate(m,(a+b)/2)),stop=v.length&&v.every(x=>Number.isFinite(x[1])&&Math.abs(x[1])<=s.nearSpeed);for(const q of v)if(Number.isFinite(q[3])){jerkSum+=q[3]*q[3];jerkCount++;}if(stop){if(!current)current={start:a,end:b};else current.end=b;}else if(current){if(current.end-current.start>=.1)nearStops.push(current);current=null;}}
 if(current&&current.end-current.start>=.1)nearStops.push(current);
 const unknown=motion.Curves.map(c=>c.Id).filter(id=>!G.IDS.includes(id)&&!E.IDS.includes(id)),blocking=[];if(unknown.length)blocking.push('包含暂不支持优化的参数：'+unknown.join('、')+'；不自动删除');if(motion.UserData?.length||motion.Meta.UserDataCount)blocking.push('包含时间事件UserData，暂不自动改写');if(!motion.Curves.some(c=>G.IDS.includes(c.Id)))blocking.push('未提供肢体参数，眼睛曲线仅参与保持统计，不单独做机械连贯性优化');
 if(motion.Curves.some(c=>['ParamAngleY','ParamAngleZ'].includes(c.Id))&&!motion.Curves.some(c=>c.Id==='ParamAngleZ2'))blocking.push('俯仰/歪头缺少升降支撑输入，先明确支撑姿态，不猜测补写');
 return{algorithm:algorithm(s),duration:T,settings:s,groups,boundaries,issues:issues.slice(0,500),truncatedIssues:Math.max(0,issues.length-500),events,allHolds,nearStops:nearStops.map(x=>({...x,duration:x.end-x.start})),summary:{positionJumps,velocityJumps,accelerationJumps,wholeHoldTime:allHolds.reduce((a,x)=>a+x.duration,0),nearStopTime:nearStops.reduce((a,x)=>a+x.end-x.start,0),continuousJerkRms:jerkCount?Math.sqrt(jerkSum/jerkCount):null},finitePeaks:finitePeaks(physical),blocking,methods:{...(s.flowWindow!==undefined?{flow:'只识别已知拼接/重复点的回位停稳；按明确处理窗口尝试全通道共同剪接；肢体C2、眼睛C0，未识别边界不猜测'}:{}),holds:'原曲线常量段及隐式保持的交集，未把低速误判成严格静止',nearStops:'仅已提供或可换算的机械舵机；绝对速度阈值'+s.nearSpeed+'度/秒，步长'+step.toFixed(5)+'秒采样估计',jerk:'机械连续段jerk RMS采样估计，不包含跳变脉冲；有突变时不能据此宣称整段平滑',phase:'各部位首末运动时间仅作节奏观察，先后运动不自动视为错误',naturalness:'阈值为可调工程设置，不是人类自然感评分，也不是硬件验证'}};
}
function replace(curve,T,a,b,h,config,joins,kind){
 const model=rawModels({Meta:{Duration:T},Curves:[curve]},config)[0],left=M.evaluate(model,a,-1).slice(0,3),right=M.evaluate(model,b,1).slice(0,3);assert(left.concat(right).every(Number.isFinite),'端点导数无有限值');assert(!model.events.some(e=>e.t>a-1e-8&&e.t<b+1e-8&&Math.abs(e.left-e.right)>1e-7),'区间内含位置阶跃，不自动重建');
 const records=segmentRecords(curve,T),out=[0,records[0].q0],delta=b-a-h;
 for(const r of records)if(r.t0<a-1e-10){const end=Math.min(a,r.t1);if(end>r.t0+1e-10)push(out,section(r,r.t0,end));}
 assert(near(out.at(-2),a,1e-7),'连接起点切分失败');const times=[];
 if(curve.Id==='ParamAngleY'&&left[0]*right[0]<0){out.push(...N.bridge(left,[0,0,0],a,h/2),...N.bridge([0,0,0],right,a+h/2,h/2));for(let i=0;i<=6;i++)times.push(a+h*i/6);}else{out.push(...N.bridge(left,right,a,h));for(let i=0;i<=3;i++)times.push(a+h*i/3);}
 for(const r of records)if(r.t1>b+1e-10){const start=Math.max(b,r.t0);if(r.t1>start+1e-10)push(out,section(r,start,r.t1),-delta);}
 if(out.at(-2)<T-1e-10)out.push(0,T,out.at(-1));curve.Segments=out;
 return joins.flatMap(j=>j.id!==curve.Id?[j]:j.time<a-1e-8?[j]:j.time>b+1e-8?[{...j,time:j.time-delta}]:[]).concat(times.map(time=>({id:curve.Id,time,kind})));
}
function snapshot(base){return clone({fileName:base.fileName,motion:base.motion,validation:{newJoins:base.validation?.newJoins||[]},provenance:{options:base.provenance?.options||{},composition:base.provenance?.composition,continuity:base.provenance?.continuity?{boundaries:base.provenance.continuity.boundaries}:undefined,sourceMissing:base.provenance?.sourceMissing||[]}});}
function tailSummary(base,config,report){
 const motion=base.motion,T=motion.Meta.Duration,models=rawModels(motion,config),tail=report.allHolds.find(h=>near(h.end,T)),issue=report.issues.find(i=>i.type==='tail');
 const result={duration:T,staticDuration:tail?.duration||0,cutTime:T,removableDuration:0,keptOneFrameAfterInheritedJump:false,issueId:issue?.id||null,canTrim:false,reason:''};
 if(report.blocking.length){result.reason=report.blocking.join('；');return result;}
 if(!tail){result.reason='没有全通道共同静止的尾段；慢速运动不会按静止删除。';return result;}
 if(tail.start<=1e-8){result.reason='整个动作都是静止姿态，保留完整动作，不输出零时长文件。';return result;}
 // A terminal step is a real final command, even when the preceding interval is flat.
 if(models.some(m=>Math.abs(M.evaluate(m,T,-1)[0]-M.evaluate(m,T,1)[0])>1e-8)){result.reason='最后时刻仍有位置变化，不能把此前保持段当作静止尾部删除。';return result;}
 const jump=models.some(m=>{const a=M.evaluate(m,tail.start,-1),b=M.evaluate(m,tail.start,1);return a.slice(0,3).some((x,k)=>!Number.isFinite(x)||!Number.isFinite(b[k])||Math.abs(x-b[k])>[1e-8,1e-6,1e-4][k]);});
 assert(Number.isFinite(motion.Meta.Fps)&&motion.Meta.Fps>0,'帧率无效');result.cutTime=Math.min(T,tail.start+(jump?1/motion.Meta.Fps:0));result.removableDuration=T-result.cutTime;result.keptOneFrameAfterInheritedJump=jump;
 if(!issue||result.removableDuration<.001){result.reason='可删除时长不足0.001秒，或需保留的一帧已覆盖这段尾部。';return result;}
 result.canTrim=true;result.reason='仅删除全通道共同静止尾部，保留之前的运动曲线和最终姿态。'+(jump?'静止起点有原曲线跳变，保留其后1帧。':'');return result;
}
function run(payload){
 assert(payload?.schema===1&&payload.kind==='migo-continuity-plan'&&['continuity-1','continuity-2','continuity-3'].includes(payload.algorithm),'不支持的连贯性方案版本');const {base,config}=payload,s=settings(payload.settings),before=analyze(base,config,s);assert(!before.blocking.length,before.blocking.join('；'));assert(payload.algorithm===algorithm(s),'优化设置与方案版本不一致；当前设置需要'+algorithm(s));const selected=payload.selected;assert(Array.isArray(selected)&&selected.length>0&&selected.length<=500&&new Set(selected).size===selected.length,'请先分析并选择要优化的项目');assert(selected.every(id=>before.issues.some(i=>i.id===id&&i.actionable!==false)),'优化项目不属于当前分析结果');const name=String(payload.name||'').trim();assert(name&&name.length<=80,'请填写1至80字的新版本名称');
 const options=baseOptions(base,config);options.eyeEnvelopes={...(options.eyeEnvelopes||{})};for(const m of rawModels(base.motion,config).filter(m=>E.IDS.includes(m.id))){const row=M.analyzeModel(m);options.eyeEnvelopes[m.id]=[row.min,row.max];}
 let motion=clone(base.motion),joins=clone(base.validation?.newJoins||[]).map(j=>({id:j.id,time:j.time,kind:j.kind,...(j.continuity?{continuity:j.continuity}:{})})),accepted=[],skipped=[],timeEdits=[],newWindows=[],boundaries=clone(before.boundaries);
 const initial=R.check(motion,config,options,joins);assert(initial.pass,'原动作输入/角度或已知接缝检查未通过：'+initial.errors.join('；'));const c=G.resolve(config,options),baseline=new Map(before.finitePeaks.map(x=>[x.id,x])),mapTime=(id,t)=>{for(const e of timeEdits)if(e.ids.includes(id)){if(t>e.end+1e-8)t-=e.end-e.start-e.duration;else if(t>e.start)t=e.start+(t-e.start)*e.duration/(e.end-e.start);}return t;};
 function checkCandidate(candidate,candidateJoins){R.recount(candidate);G.output.profile(JSON.stringify(candidate,null,2),candidate,options);const v=R.check(candidate,config,options,candidateJoins);assert(v.pass,v.errors.join('；'));for(const row of v.servos){const old=initial.servos.find(x=>x.id===row.id);assert(row.positionJumpCount<=old.positionJumpCount&&row.velocityJumpCount<=old.velocityJumpCount,row.label+'的机械目标跳变数量增加，保留原段');}const peaks=finitePeaks(physicalModels(candidate,config));for(const p of peaks){const old=baseline.get(p.id),limit=c.limits.find(x=>x.id===p.id);if(!old||!limit)continue;assert(p.speed<=Math.max(old.speed,limit.speedReference)*1.005+.1,p.id+'连续段速度超过保护预算');assert(p.acceleration<=Math.max(old.acceleration,limit.accelerationReference)*1.005+1,p.id+'连续段加速度超过保护预算');}return v;}
 const targets=before.issues.filter(i=>selected.includes(i.id)).sort((a,b)=>(a.type==='tail')-(b.type==='tail')||(payload.algorithm==='continuity-3'?((b.type==='flow-return')-(a.type==='flow-return')):0)||b.start-a.start);
 for(const issue of targets){if(accepted.length>=s.maxEdits){skipped.push({id:issue.id,reason:'达到本轮32处修改上限，可对新版本再次分析'});continue;}
  const saved=clone(motion),savedJoins=clone(joins);try{
   if(payload.algorithm==='continuity-3'&&accepted.some(e=>e.type==='flow-return'&&issue.start<e.originalEnd-1e-8&&issue.end>e.originalStart+1e-8))throw Error('窗口与已处理的全身衔接重叠，保留其余原段；可对新版本重新分析');
   if(issue.type==='flow-return'){
    const ids=motion.Curves.map(c=>c.Id),a=mapTime(ids[0],issue.start),b=mapTime(ids[0],issue.end);assert(ids.every(id=>near(mapTime(id,issue.start),a)&&near(mapTime(id,issue.end),b)),'已有局部时序修改与全身衔接冲突，请单独选择全身接缝后重试');
    const span=b-a,target=Math.min(s.connectorDuration,span),trials=[...new Set([target,Math.min(span,target*1.5),Math.min(span,target*2),Math.min(span,target*3),span])];let picked=null,lastError='';const attempts=[];
    for(const h of trials){motion=clone(saved);joins=clone(savedJoins);try{joins=spliceWhole(motion,a,b,h,config,joins);checkCandidate(motion,joins);const quality=flowQuality(motion,config,a,a+h,issue);assert(quality.minimumDistance>.01||quality.minimumSpeed>.02,'新连接仍在起始姿态附近停稳，保留原段');attempts.push({duration:h,pass:true});picked={h,quality};break;}catch(e){lastError=e.message;attempts.push({duration:h,pass:false,reason:e.message});}}
    assert(picked,lastError||'未找到通过检查的自然衔接');const delta=span-picked.h,timeMap=t=>t>b?t-delta:t>a?a+(t-a)*picked.h/span:t;for(const boundary of boundaries){if(boundary.start>=a-1e-8&&boundary.end<=b+1e-8)boundary.flowResolved=true;boundary.start=timeMap(boundary.start);boundary.end=timeMap(boundary.end);}
    const priorQuality=flowQuality(saved,config,mapTime(ids[0],issue.seamStart),mapTime(ids[0],issue.seamEnd),issue);timeEdits.push({ids,start:a,end:b,duration:picked.h});newWindows.push({ids,start:a,end:a+picked.h});accepted.push({id:issue.id,type:issue.type,group:issue.group,ids,start:a,end:b,originalStart:issue.start,originalEnd:issue.end,seamStart:issue.seamStart,seamEnd:issue.seamEnd,newDuration:picked.h,removedDuration:delta,commonTimeAxis:true,requestedDuration:target,attempts,beforeQuality:priorQuality,quality:picked.quality});continue;
   }
   if(issue.type==='position-jump')throw Error('位置阶跃仅标记，不自动修改');
   if(issue.type==='tail'){
    const T=motion.Meta.Duration,now=analyze({...base,motion},config,s),info=tailSummary({...base,motion},config,now);assert(info.canTrim,info.reason);const end=info.cutTime,jump=info.keptOneFrameAfterInheritedJump;for(const curve of motion.Curves){const out=[0,curve.Segments[1]];for(const r of segmentRecords(curve,T))if(r.t0<end-1e-9)push(out,section(r,r.t0,Math.min(r.t1,end)));assert(near(out.at(-2),end,1e-7));curve.Segments=out;}motion.Meta.Duration=end;joins=joins.filter(j=>j.time<end-1e-8);checkCandidate(motion,joins);accepted.push({id:issue.id,type:issue.type,group:issue.group,start:end,end:T,newDuration:jump?1/motion.Meta.Fps:0,removedDuration:T-end,keptOneFrameAfterInheritedJump:jump});continue;
   }
   const ids=issue.ids.filter(id=>G.IDS.includes(id)&&motion.Curves.some(c=>c.Id===id));assert(ids.length,'没有可优化肢体通道');let a=mapTime(ids[0],issue.start),b=mapTime(ids[0],issue.end);assert(ids.every(id=>near(mapTime(id,issue.start),a)&&near(mapTime(id,issue.end),b)),'部位时间轴已不一致，需重新分析');assert(a>1e-6&&b<motion.Meta.Duration-1e-6&&b-a>.014,'区间太短或触及动作首尾，保留');
   let duration=b-a;if(issue.type==='repeat-rest'||issue.type==='pause'){assert(exactHolds(rawModels(motion,config).filter(m=>ids.includes(m.id)),motion.Meta.Duration).some(h=>h.start<=a+1e-8&&h.end>=b-1e-8),'所选区间已不再是共同保持');const pad=Math.min(.04,(b-a-s.retainPause)/4);assert(pad>0,'保持时间已足够短');a+=pad;b-=pad;duration=s.retainPause-2*pad;}else if(issue.type==='connector'){duration=s.connectorDuration;assert(duration<b-a-.02,'连接已足够短');}
   const compress=duration<b-a-1e-9,trials=compress?[duration,duration+(b-a-duration)/2]:[duration];let passed=false,lastError='';
   for(const h of trials){motion=clone(saved);joins=clone(savedJoins);try{for(const curve of motion.Curves.filter(c=>ids.includes(c.Id)))joins=replace(curve,motion.Meta.Duration,a,b,h,config,joins,'continuity-'+issue.type);checkCandidate(motion,joins);duration=h;passed=true;break;}catch(e){lastError=e.message;}}
   assert(passed,lastError||'未找到通过检查的局部方案');const delta=b-a-duration;if(delta>1e-9){timeEdits.push({ids,start:a,end:b,duration});for(const boundary of boundaries)if(boundary.ids.some(id=>ids.includes(id))){boundary.start=boundary.start>b?boundary.start-delta:boundary.start>a?a+(boundary.start-a)*duration/(b-a):boundary.start;boundary.end=boundary.end>b?boundary.end-delta:boundary.end>a?a+(boundary.end-a)*duration/(b-a):boundary.end;}}
   newWindows.push({ids,start:a,end:a+duration});accepted.push({id:issue.id,type:issue.type,group:issue.group,ids,start:a,end:b,newDuration:duration,removedDuration:delta});
  }catch(e){motion=saved;joins=savedJoins;skipped.push({id:issue.id,type:issue.type,group:issue.group,reason:e.message});}
 }
 if(!accepted.length)return{result:null,before,accepted,skipped,message:'没有找到通过保护检查的修改，保留原动作'};
 motion.Meta.AreBeziersRestricted=false;R.recount(motion);const json=R.format(motion,{config,options}),saved=JSON.parse(json),validation=checkCandidate(saved,joins);validation.output=G.output.profile(json,saved,options);
 const first=rawModels(base.motion,config),last=rawModels(saved,config);for(const a of first){const b=last.find(x=>x.id===a.id);assert(b&&near(M.evaluate(a,0,1)[0],M.evaluate(b,0,1)[0],1e-7)&&near(M.evaluate(a,base.motion.Meta.Duration,-1)[0],M.evaluate(b,saved.Meta.Duration,-1)[0],1e-7),'优化改变了首尾姿态');}
 const provenance={method:(payload.algorithm==='continuity-3'?'按选择跳过接缝回位收势/起势，全通道共用剪接时点；':'')+'选择性压缩衔接保持、局部C2连接重建；逐项完整角度/接缝及有限连续段动态预算检查，失败回退',sourcePreservation:false,sourceMissing:G.IDS.filter(id=>!saved.Curves.some(c=>c.Id===id)),sources:[{name:base.fileName,duration:base.motion.Meta.Duration}],reviewPolicy:'reference-warnings-v1',options,requestedTempo:1,actualCoreTempo:1,retimeFactor:1,actualEntryTransition:0,actualExitTransition:0,amplitude:[],sourceContract:{mode:'continuity-local-edit-v1',wholeMotionC2Required:false,newJoinsC2Required:true},continuity:{algorithm:payload.algorithm,boundaries,accepted,skipped,settings:s,sourceDuration:base.motion.Meta.Duration,sourceName:base.fileName,guards:'强检查输入/未截断角度/新增接缝；有限连续段峰值不得超过原有限峰值与软件参考的较大值（0.5%数值余量）；无界跳变不作为无限预算',notChecked:['人类自然感与情绪表达保持','负载、碰撞、真机跟踪及眼睛执行接口']}};
 if(saved.Curves.some(c=>E.IDS.includes(c.Id)))provenance.eyeMotion={policy:'eye-curves-v1',mode:'continuity-preserved',ids:saved.Curves.filter(c=>E.IDS.includes(c.Id)).map(c=>c.Id),status:accepted.some(e=>e.type==='flow-return')?'眼睛与肢体统一剪接；接缝采用有界C0连接，其余原段保留':'眼睛曲线保持；仅全通道共同末尾静止可能裁短',alignment:accepted.some(e=>e.type==='flow-return')?'全通道共用自然衔接时点':'肢体局部时间重排后，相对眼睛时序需回放核对'};
 const result={fileName:name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')+'.motion3.json',motion:saved,json,recipe:{name,kind:'continuity',algorithm:payload.algorithm,source:base.fileName},validation,provenance};const after=analyze(result,config,s);provenance.continuity.before=before;provenance.continuity.after=after;return{result,before,after,accepted,skipped};
}
root.MigoContinuity={DEFAULTS,GROUPS,settings,algorithm,analyze,run,snapshot,section,exactHolds,tailSummary};if(node)module.exports=root.MigoContinuity;
})(typeof globalThis!=='undefined'?globalThis:this);
