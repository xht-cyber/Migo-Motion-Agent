'use strict';
// Entry once, approved body N times, exit once; all channels share one time axis.
const C=require('./engine/continuity');
const eps=1e-9;
function records(curve){let t=curve.Segments[0],q=curve.Segments[1],rows=[];for(let j=2;j<curve.Segments.length;){const type=curve.Segments[j++],values=curve.Segments.slice(j,j+(type===1?6:2));j+=values.length;rows.push({type,t0:t,q0:q,t1:values.at(-2),q1:values.at(-1),values});t=values.at(-2);q=values.at(-1);}return rows;}
function slice(curve,T,a,b,state){
 const out=[0,state(curve,T,a,1)[0]];
 for(const record of records(curve)){
  const left=Math.max(a,record.t0),right=Math.min(b,record.t1);
  if(right-left<=eps)continue;
  const part=C.section(record,left,right);out.push(part.type);
  for(let i=0;i<part.values.length;i+=2)out.push(part.values[i]-a,part.values[i+1]);
 }
 return{...curve,Segments:out};
}
module.exports=function continuous(cycle,spec,profile,api){
 const{requireOK,state,connect,appendShift,G}=api,T=cycle.Meta.Duration,beta=spec.tempo;
 requireOK(cycle.UserData.length===0,'CONTINUOUS_EVENTS_UNSUPPORTED','连续主体重复暂不处理UserData事件，避免声音/触发时序被猜测重排');
 const a=profile.start_s/beta,b=profile.end_s/beta,w=profile.seam_window_s/beta;
 requireOK(a>0&&a<b&&b<T&&w>0&&2*w<b-a,'INVALID_REPEAT_SECTION','连续主体区间必须在源文件内部，且两个衔接窗口不能覆盖整个主体');
 const active=cycle.Curves.filter(c=>G.IDS.includes(c.Id)).some(c=>{const p=slice(c,T,a,b,state).Segments;const values=[p[1]];for(let j=2;j<p.length;){const type=p[j++];for(let n=0;n<(type===1?3:1);n++){j++;values.push(p[j++]);}}return Math.max(...values)-Math.min(...values)>1e-8;});
 requireOK(active,'CONTINUOUS_STATIC_BODY','所选主体仅为机械姿态保持，重复不会形成新的运动；请使用完整重复或重新审核主体');
 const spans=[{a:0,b:b-w,iteration:1}];
 for(let i=1;i<spec.repeat;i++)spans.push({a:a+w,b:i===spec.repeat-1?T:b-w,iteration:i+1});
 const m=structuredClone(cycle),joins=[],visualJoins=[],timeline=[],preserved=[];let t=0;
 m.Curves=cycle.Curves.map(c=>slice(c,T,spans[0].a,spans[0].b,state));t=spans[0].b;
 preserved.push({source_start_s:0,source_end_s:spans[0].b,output_start_s:0,output_end_s:t});
 timeline.push({kind:'continuous_source',iteration:1,start_s:0,end_s:t,source_start_s:0,source_end_s:spans[0].b});
 for(let i=1;i<spans.length;i++){
  const span=spans[i],begin=t;
  for(const curve of m.Curves){const src=cycle.Curves.find(c=>c.Id===curve.Id),left=state(src,T,b-w,-1),right=state(src,T,a+w,1);
   if(G.IDS.includes(curve.Id))connect(curve,left,right,t,2*w,'continuous-repeat',joins);
   else{curve.Segments.push(0,t+2*w,right[0]);visualJoins.push({id:curve.Id,start_s:t,end_s:t+2*w,continuity:'C0',policy:'连续重复接缝的原表达值线性连接'});}
   appendShift(curve.Segments,slice(src,T,span.a,span.b,state).Segments,t+2*w);
  }
  timeline.push({kind:'continuous_join',start_s:begin,end_s:begin+2*w});t+=2*w;
  const end=t+span.b-span.a;preserved.push({source_start_s:span.a,source_end_s:span.b,output_start_s:t,output_end_s:end});
  timeline.push({kind:'continuous_source',iteration:span.iteration,start_s:t,end_s:end,source_start_s:span.a,source_end_s:span.b});t=end;
 }
 const duration=T+(spec.repeat-1)*(b-a);
 requireOK(Math.abs(t-duration)<1e-8,'CONTINUOUS_TIMING','连续重复时间轴计算不一致');
 m.Meta.Duration=duration;
 return{motion:m,joins,visualJoins,timeline,duration,details:{mode:'continuous',profile,entry_once_s:a,body_per_iteration_s:b-a,exit_once_s:T-b,iterations:spec.repeat,seam_replacement_s:2*w,seam_count:spec.repeat-1,extra_gap_s:0,body_output_interval_s:[a,a+spec.repeat*(b-a)],preserved_intervals:preserved,meaning:'进入一次、主体重复、退出一次；接缝两侧各一段窗口被C2连接替换，不增加中间归位或保持。'}};
};
