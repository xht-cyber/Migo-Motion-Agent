/* Canonical motion3 output and certified, numerically equivalent segment merging. */
(function(root){
'use strict';
const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
// Local resource guardrails, not motion3 or hardware specifications. The marker
// is saved in each recipe's options so older plans retain their original budget.
const OUTPUT_POLICIES=Object.freeze({'expanded-output-v1':Object.freeze({outputMaxLines:10000,outputMaxSegments:1200,outputMaxBytes:1048576})});
const lerp=(a,b,u)=>a+(b-a)*u;
function split(b,u){const a=lerp(b[0],b[1],u),c=lerp(b[1],b[2],u),d=lerp(b[2],b[3],u),e=lerp(a,c,u),f=lerp(c,d,u),g=lerp(e,f,u);return[[b[0],a,e,g],[g,f,d,b[3]]];}
function section(p,a,b){if(a===p.t0&&b===p.t1)return p.b.slice();const u0=Math.max(0,(a-p.t0)/p.h),u1=Math.min(1,(b-p.t0)/p.h);const left=u1===1?p.b.slice():split(p.b,u1)[0];return u0===0?left:split(left,u0/u1)[1];}
function difference(a,b,h){const d=a.map((x,i)=>x-b[i]),v=d.slice(1).map((x,i)=>3*(x-d[i])/h),acc=v.slice(1).map((x,i)=>2*(x-v[i])/h),r=64*Number.EPSILON*Math.max(1,...a.map(Math.abs),...b.map(Math.abs));return[Math.max(...d.map(Math.abs))+r,Math.max(...v.map(Math.abs))+6*r/h+16*Number.EPSILON*Math.max(1,...v.map(Math.abs)),Math.max(...acc.map(Math.abs))+24*r/(h*h)+32*Number.EPSILON*Math.max(1,...acc.map(Math.abs))];}
function parse(motion,ids){
  assert(motion?.Version===3&&Array.isArray(motion.Curves)&&motion.Curves.length===ids.length&&ids.length>0,'输出曲线数量必须与实际参数清单一致');
  const T=motion.Meta?.Duration;assert(Number.isFinite(T)&&T>0,'输出时长无效');let totalSegments=0,totalPoints=0;
  const polygons=ids.map(id=>{const found=motion.Curves.filter(c=>c.Id===id);assert(found.length===1&&found[0].Target==='Parameter','输出参数缺失、重复或类型错误：'+id);const a=found[0].Segments;
    assert(Array.isArray(a)&&a.length>=5&&a.every(Number.isFinite)&&a[0]===0,'输出段数据无效');let t0=0,y0=a[1],j=2,points=1;const out=[];
    while(j<a.length){const type=a[j];assert(type===0||type===1,'输出只允许线性或三次贝塞尔段');const width=type===1?7:3;assert(j+width<=a.length,'输出段数据不完整');const t1=a[j+(type===1?5:1)],y1=a[j+(type===1?6:2)],h=t1-t0;assert(Number.isFinite(h)&&h>0,'输出段时长非正');let b;
      if(type===1){assert(Math.abs(a[j+1]-(t0+h/3))<1e-8&&Math.abs(a[j+3]-(t0+2*h/3))<1e-8,'输出贝塞尔时间控制点必须均匀');b=[y0,a[j+2],a[j+4],y1];points+=3;}
      else{b=[y0,y0+(y1-y0)/3,y0+2*(y1-y0)/3,y1];points++;}
      out.push({t0,t1,h,b,type});t0=t1;y0=y1;j+=width;
    }
    assert(t0===T,'曲线结束时间不等于元数据时长');totalSegments+=out.length;totalPoints+=points;return out;
  });
  assert(motion.Meta.CurveCount===ids.length&&motion.Meta.TotalSegmentCount===totalSegments&&motion.Meta.TotalPointCount===totalPoints,'输出 Meta 计数与实际曲线不一致');
  return{T,polygons,totalSegments,totalPoints,segmentCounts:Object.fromEntries(ids.map((id,i)=>[id,polygons[i].length]))};
}
function breaks(...parsed){return[...new Set([0,...parsed.flatMap(p=>p.polygons.flatMap(curve=>curve.map(s=>s.t1)))])].sort((a,b)=>a-b);}
function aligned(parsed,times=breaks(parsed)){
  const polygons=parsed.polygons.map(curve=>{let i=0;return times.slice(1).map((t1,k)=>{const t0=times[k],mid=(t0+t1)/2;while(i<curve.length-1&&mid>curve[i].t1)i++;const p=curve[i];assert(t0>=p.t0-1e-10&&t1<=p.t1+1e-10,'曲线区间对齐失败');return{t0,t1,h:t1-t0,b:section(p,t0,t1)};});});
  return{polygons,times,segments:times.length-1,T:parsed.T};
}
function countMeta(motion){let segments=0,points=0;for(const c of motion.Curves){points++;for(let j=2;j<c.Segments.length;){const type=c.Segments[j];segments++;points+=type===1?3:1;j+=type===1?7:3;}}motion.Meta.CurveCount=motion.Curves.length;motion.Meta.TotalSegmentCount=segments;motion.Meta.TotalPointCount=points;}
function fromPieces(motion,pieces,ids){const out={...motion,Meta:{...motion.Meta},Curves:motion.Curves.map(curve=>{const i=ids.indexOf(curve.Id),segments=[0,pieces[i][0].b[0]];for(const p of pieces[i]){if(p.type===0)segments.push(0,p.t1,p.b[3]);else segments.push(1,p.t0+p.h/3,p.b[1],p.t0+2*p.h/3,p.b[2],p.t1,p.b[3]);}return{Target:'Parameter',Id:curve.Id,Segments:segments};})};countMeta(out);return out;}
function reduce(motion,ids){
  const p=parse(motion,ids),tolerance=[5e-12,5e-10,5e-8];
  // Bernstein convex-hull bounds certify q, dq/dt and d²q/dt² on each original interval.
  function matches(candidate,parts){return parts.every(part=>difference(part.b,section(candidate,part.t0,part.t1),part.h).every((x,i)=>x<=tolerance[i]));}
  const curves=p.polygons.map((curve,index)=>{const stack=[],positive=curve.every(p=>p.b.every(x=>x>=0)),negative=curve.every(p=>p.b.every(x=>x<=0)),branchOK=next=>ids[index]!=='ParamAngleY'||(positive&&next.b.every(x=>x>=0))||(negative&&next.b.every(x=>x<=0));for(const original of curve){let next={...original,parts:[original]};
      while(stack.length){const previous=stack.at(-1),h=next.t1-previous.t0,v0=3*(previous.b[1]-previous.b[0])/previous.h,v1=3*(next.b[3]-next.b[2])/next.h,candidate={t0:previous.t0,t1:next.t1,h,b:[previous.b[0],previous.b[0]+v0*h/3,next.b[3]-v1*h/3,next.b[3]],type:1,parts:[...previous.parts,...next.parts]};if(!branchOK(candidate)||!matches(candidate,candidate.parts))break;stack.pop();next=candidate;}
      stack.push(next);
    }
    return stack.map(p=>{const b=[p.b[0],p.b[0]+(p.b[3]-p.b[0])/3,p.b[0]+2*(p.b[3]-p.b[0])/3,p.b[3]],linear={...p,b,type:0};return branchOK(linear)&&matches(linear,p.parts)?linear:p;});
  });
  const out=fromPieces(motion,curves,ids),q=parse(out,ids);
  return{motion:out,beforeSegments:p.totalSegments,afterSegments:q.totalSegments,beforePoints:p.totalPoints,afterPoints:q.totalPoints,removedSegments:p.totalSegments-q.totalSegments,linearSegments:q.polygons.flat().filter(s=>s.type===0).length,segmentsByParameter:q.segmentCounts};
}
function compare(before,after,ids,c){
  const p=parse(before,ids),q=parse(after,ids);assert(p.T===q.T,'精简改变了动作总时长');
  const pitchSamePositive=[p,q].every(x=>x.polygons[5].every(s=>s.b.every(v=>v>=0))),pitchSameNegative=[p,q].every(x=>x.polygons[5].every(s=>s.b.every(v=>v<=0)));const signedPitchIdentical=c.options.bodyOnly&&JSON.stringify(before.Curves.find(c=>c.Id==='ParamAngleY').Segments)===JSON.stringify(after.Curves.find(c=>c.Id==='ParamAngleY').Segments);assert(pitchSamePositive||pitchSameNegative||signedPitchIdentical,'无法证明精简前后俯仰保持方向与增益分支');
  const raw=ids.map((id,k)=>{const bounds=[0,0,0],left=p.polygons[k],right=q.polygons[k],times=[...new Set([0,...left.map(s=>s.t1),...right.map(s=>s.t1)])].sort((a,b)=>a-b);let a=0,b=0;for(let i=1;i<times.length;i++){const t0=times[i-1],t1=times[i],mid=(t0+t1)/2;while(a<left.length-1&&mid>left[a].t1)a++;while(b<right.length-1&&mid>right[b].t1)b++;const l=left[a],r=right[b],identical=l.t0===r.t0&&l.t1===r.t1&&l.b.every((v,k)=>v===r.b[k]),sameConstant=l.b.every(v=>v===l.b[0])&&r.b.every(v=>v===l.b[0]);if(!identical&&!sameConstant)difference(section(l,t0,t1),section(r,t0,t1),t1-t0).forEach((x,j)=>bounds[j]=Math.max(bounds[j],x));}return{id,position:bounds[0],velocity:bounds[1],acceleration:bounds[2]};});
  const row=(id,gains)=>({id,...Object.fromEntries(['position','velocity','acceleration'].map(key=>[key,gains.reduce((sum,g,i)=>sum+Math.abs(g)*raw[i][key],0)]))});
  const servos=c.arm.map((arm,i)=>row(ids[i],ids.map((_,k)=>k===i?arm.gain:0)));
  const n=c.n,pg=Math.max(n.pitch_limit_pos_deg,n.pitch_limit_neg_deg)/n.input_max_pitch,rg=n.roll_limit_deg/n.input_max_roll;
  n.azimuth_deg.forEach((phi,j)=>{phi*=Math.PI/180;const gains=[0,0,0,0,0,n.tilt_gain*Math.cos(phi)*pg,n.tilt_gain*Math.sin(phi)*rg,c.liftSlope];servos.push(row('neck'+(j+1),gains));});servos.push(row(ids[4],[0,0,0,0,n.yaw_limit_deg/n.input_max_yaw,0,0,0]));
  const maxima=Object.fromEntries(['position','velocity','acceleration'].map(key=>[key,Math.max(...servos.map(r=>r[key]))])),limits={position:1e-8,velocity:1e-6,acceleration:1e-4};
  return{pass:Object.keys(limits).every(k=>maxima[k]<=limits[k]),method:'相同完整段或同值常量段精确相等；其余使用自身共同时间分区的Bernstein误差上界，含舵机换算最坏增益及浮点余量',durationUnchanged:true,pitchBranchUnchanged:true,raw,servos,maxima,limits};
}
function format(motion,ids,policy={}){
  parse(motion,ids);const keys=['Duration','Fps','Loop','AreBeziersRestricted','CurveCount','TotalSegmentCount','TotalPointCount','UserDataCount','TotalUserDataSize'];
  assert(motion.Curves.every((curve,i)=>curve.Id===ids[i]),'输出参数顺序不符合固定规范');
  assert(Object.keys(motion).every(k=>['Version','Meta','Curves','UserData'].includes(k))&&Object.keys(motion.Meta).length===keys.length&&keys.every(k=>Object.hasOwn(motion.Meta,k)),'输出包含未支持的扩展字段，请更新格式规范');
  assert(Array.isArray(motion.UserData)&&motion.UserData.length===0,'当前输出规范只支持空UserData');
  assert((policy.bodyOnly?Number.isFinite(motion.Meta.Fps)&&motion.Meta.Fps>0&&typeof motion.Meta.Loop==='boolean':motion.Meta.Fps===30&&motion.Meta.Loop===false)&&motion.Meta.AreBeziersRestricted===true&&motion.Meta.UserDataCount===0&&motion.Meta.TotalUserDataSize===0,'输出帧率、循环或附加数据标记不符合固定规范');
  motion.Curves.forEach(curve=>assert(Object.keys(curve).length===3,'输出曲线包含未支持字段'));
  return JSON.stringify({Version:3,Meta:Object.fromEntries(keys.map(k=>[k,motion.Meta[k]])),Curves:motion.Curves.map(curve=>({Target:'Parameter',Id:curve.Id,Segments:curve.Segments})),UserData:[]},null,2);
}
function profile(json,motion,options){const lines=json.split('\n').length,bytes=new TextEncoder().encode(json+'\n').length,segments=motion.Meta.TotalSegmentCount,points=motion.Meta.TotalPointCount,numericValues=motion.Curves.reduce((s,c)=>s+c.Segments.length,0),limitLabel=options.outputPolicy?'本地导出资源上限':'规范上限';assert(!json.includes('\r')&&!json.startsWith('\uFEFF'),'输出必须使用无BOM UTF-8及LF换行');assert(lines<=options.outputMaxLines,'输出'+lines+'行，超过'+options.outputMaxLines+'行'+limitLabel+'，请减少重复或简化方案');assert(segments<=options.outputMaxSegments,'输出'+segments+'段，超过'+options.outputMaxSegments+'段'+limitLabel+'，请减少重复或简化方案');assert(bytes<=options.outputMaxBytes,'输出文件超过'+options.outputMaxBytes+'字节'+limitLabel);return{pass:true,formatVersion:options.bodyOnly?3:2,encoding:'UTF-8 without BOM',newlines:'LF',indent:2,layout:'与常规原文件一致：每个数值单独一行',numericPrecision:'保留JSON数字可往返的完整精度',lines,bytes,segments,points,numericValues,...(options.outputPolicy?{outputPolicy:options.outputPolicy,limitBasis:'本地导出资源保护；不是motion3格式或硬件限值'}:{}),limits:{maxLines:options.outputMaxLines,maxSegments:options.outputMaxSegments,maxBytes:options.outputMaxBytes}};}
const api={OUTPUT_POLICIES,parse,aligned,section,difference,reduce,compare,format,profile};root.MotionOutput=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
