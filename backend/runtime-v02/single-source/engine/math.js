/* Local motion3 analysis. No network or executable content from input files. */
(function (root) {
'use strict';
const EPS=1e-9, ARM=['Param23','Param26','Param46','Param50'];
const LABELS={Param23:'右上臂',Param26:'右下臂',Param46:'左上臂',Param50:'左下臂',ParamAngleX:'左右转头',ParamAngleY:'俯仰目标角',ParamAngleZ:'歪头目标角',ParamAngleZ2:'头部升降比例',ParamEyeLOpen:'眼睛开合（L）',ParamEyeROpen:'眼睛开合（R）',ParamEyeLSmile:'笑眼（L）',ParamEyeRSmile:'笑眼（R）',ParamEyeBallX:'视线横向',ParamEyeBallY:'视线纵向',ParamEyeBallX2:'附加眼球X2',ParamEyeBallY2:'附加眼球Y2',ParamEyeBallX3:'附加眼球X3'};
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
function trim(p){p=p.slice();const s=Math.max(1,...p.map(Math.abs));while(p.length>1&&Math.abs(p.at(-1))<s*1e-13)p.pop();return p;}
function val(p,x){let v=0;for(let i=p.length-1;i>=0;i--)v=v*x+p[i];return v;}
function der(p){return p.length>1?p.slice(1).map((x,i)=>x*(i+1)):[0];}
function add(a,b,k=1){return trim(Array.from({length:Math.max(a.length,b.length)},(_,i)=>(a[i]||0)+k*(b[i]||0)));}
function mul(a,b){let r=Array(a.length+b.length-1).fill(0);a.forEach((x,i)=>b.forEach((y,j)=>r[i+j]+=x*y));return trim(r);}
function pow(a,n){let p=[1];while(n--)p=mul(p,a);return p;}
function scale(a,k){return trim(a.map(x=>x*k));}
function bez(p){const[a,b,c,d]=p;return trim([a,3*(b-a),3*(a-2*b+c),-a+3*b-3*c+d]);}
function uniq(a,tol=1e-8){return a.filter(Number.isFinite).sort((a,b)=>a-b).filter((x,i,s)=>!i||x-s[i-1]>tol);}
function bisect(fn,a,b,iterations=48){let fa=fn(a);for(let i=0;i<iterations;i++){const m=(a+b)/2,fm=fn(m);if((fa<0)===(fm<0)){a=m;fa=fm;}else b=m;}return(a+b)/2;}
function roots(p,a=0,b=1){
  p=trim(p);if(p.length<2)return[];
  if(p.length===2){const r=-p[0]/p[1];return r>a+1e-11&&r<b-1e-11?[r]:[];}
  const cuts=[a,...roots(der(p),a,b),b],r=[],tol=1e-10*Math.max(1,...p.map(Math.abs));
  for(let i=0;i<cuts.length;i++){const x=cuts[i],v=val(p,x);if(i&&i<cuts.length-1&&Math.abs(v)<tol)r.push(x);if(i){const prev=val(p,cuts[i-1]);if(prev*v<0&&Math.abs(prev)>tol&&Math.abs(v)>tol)r.push(bisect(x=>val(p,x),cuts[i-1],x));}}
  return uniq(r).filter(x=>x>a+1e-10&&x<b-1e-10);
}
function limit(n,d,u,side=1){
  // Keep the original degree while repeatedly differentiating.
  function leading(p){const n=p.length,tol=1e-9*Math.max(1,...p.map(Math.abs));let f=1;for(let k=0;k<n;k++){if(k)f*=k;const q=val(p,u)/f;if(Math.abs(q)>tol)return[k,q];p=der(p);}return[999,0];}
  const[on,cn]=leading(n),[od,cd]=leading(d);
  if(on===999)return 0;if(od===999)return NaN;if(on>od)return 0;if(on===od)return cn/cd;
  return Math.sign(cn/cd*Math.pow(side,od-on))*Infinity;
}
function finite(x,what){if(typeof x!=='number'||!Number.isFinite(x))throw Error(what+'必须是有限数字');return x;}
function makeSegment(t,y,a=0,b=1){
  const dt=der(t),dy=der(y),n=add(mul(der(dy),dt),mul(dy,der(dt)),-1),jn=add(mul(der(n),dt),scale(mul(n,der(dt)),3),-1);
  return{t,y,dt,dy,n,jn,a,b,t0:val(t,a),t1:val(t,b)};
}
function atU(s,u,side=1){
  const dt=val(s.dt,u);if(Math.abs(dt)>1e-10)return[val(s.y,u),val(s.dy,u)/dt,val(s.n,u)/dt**3,val(s.jn,u)/dt**5];
  return[val(s.y,u),limit(s.dy,s.dt,u,side),limit(s.n,pow(s.dt,3),u,side),limit(s.jn,pow(s.dt,5),u,side)];
}
function invert(s,t){
  let lo=0,hi=1,u=clamp((t-s.t0)/(s.t1-s.t0||1),0,1);
  if(t<=s.t0+1e-12)return s.a;if(t>=s.t1-1e-12)return s.b;
  lo=s.a;hi=s.b;
  for(let i=0;i<52;i++){const error=val(s.t,u)-t;if(Math.abs(error)<1e-12)break;if(error<0)lo=u;else hi=u;const next=u-error/val(s.dt,u);u=next>lo&&next<hi?next:(lo+hi)/2;}
  return u;
}
function segmentAt(s,t){return atU(s,invert(s,t),t>=s.t1-1e-10?-1:1);}
function parseCurve(curve){
  const a=curve.Segments;if(!Array.isArray(a)||a.length<2)throw Error(curve.Id+' 缺少有效 Segments');if(a.length>200000)throw Error(curve.Id+' 的曲线数据过大，请拆分动作文件');
  a.forEach((v,i)=>finite(v,curve.Id+' 的第 '+i+' 项'));
  let[t0,y0]=a,i=2;const pieces=[],events=[];
  while(i<a.length){const kind=a[i],size=kind===1?7:3;if(![0,1,2,3].includes(kind)||i+size>a.length)throw Error(curve.Id+' 的段编码不完整');const v=a.slice(i+1,i+size),[t1,y1]=v.slice(-2);if(t1<t0-1e-10)throw Error(curve.Id+' 的时间倒退');
    let t=kind===1?bez([t0,v[0],v[2],t1]):[t0,t1-t0],y=kind===1?bez([y0,v[1],v[3],y1]):kind===0?[y0,y1-y0]:[kind===2?y0:y1];
    if(kind===1){const dt=der(t);if(Math.min(...[0,1,...roots(der(dt))].map(u=>val(dt,u)))<-1e-8)throw Error(curve.Id+' 的贝塞尔时间不单调');}
    if(t1-t0>1e-12)pieces.push(makeSegment(t,y));
    if((t1-t0<=1e-12||kind===2||kind===3)&&Math.abs(y1-y0)>1e-10)events.push({t:kind===2?t1:t0,left:y0,right:y1});
    t0=t1;y0=y1;i+=size;
  }
  if(a[0]<-1e-9)throw Error(curve.Id+' 的起始时间不能为负');
  return{id:curve.Id,pieces,events,start:a[0],end:t0,first:a[1],last:y0};
}
function rawPiece(c,t){if(!c)return null;return c.pieces.find(p=>t>=p.t0-1e-10&&t<=p.t1+1e-10)||null;}
function rawValue(c,t){if(!c)return 0;const p=rawPiece(c,t);return p?segmentAt(p,t)[0]:t<c.start?c.first:c.last;}
function rawAtSide(c,t,side){
  if(!c)return[0,0,0,0];
  const ev=c.events.filter(e=>Math.abs(e.t-t)<1e-8);if(ev.length)return[side<0?ev[0].left:ev.at(-1).right,0,0,0];
  const p=side<0?c.pieces.slice().reverse().find(p=>t>p.t0+1e-10&&t<=p.t1+1e-9):c.pieces.find(p=>t>=p.t0-1e-9&&t<p.t1-1e-10);
  if(p)return segmentAt(p,t);return[t<=c.start?c.first:c.last,0,0,0];
}
function constant(a,b,y){return makeSegment([a,b-a],[y]);}
function splitScalar(c,duration,mapping,thresholds,full){
  const segs=[];const start=full?0:c.start,end=full?duration:c.end;
  if(c.pieces.length===0||end<=start+1e-12)return{segs:[constant(0,duration,mappedValue(c.last,mapping))],start:0,end:duration};
  if(start<c.start-1e-12)segs.push(constant(start,c.start,mappedValue(c.first,mapping)));
  for(const p of c.pieces){const cuts=uniq([0,1,...thresholds.flatMap(v=>roots(add(p.y,[v],-1)))]);for(let k=1;k<cuts.length;k++){const a=cuts[k-1],b=cuts[k],[offset,gain]=mapping(val(p.y,(a+b)/2));const s=makeSegment(p.t,add(scale(p.y,gain),[offset]),a,b);if(s.t1-s.t0>1e-12)segs.push(s);}}
  if(end>c.end+1e-12)segs.push(constant(c.end,end,mappedValue(c.last,mapping)));
  return{segs,start,end};
}
function mappedValue(q,mapping){const[o,k]=mapping(q);return o+k*q;}
function mapLinear(lo,hi,gain,offset){return q=>q<lo?[offset+gain*lo,0]:q>hi?[offset+gain*hi,0]:[offset,gain];}
function validateConfig(config){
  const maps=config.mappings,n=config.neck_platform;if(!Array.isArray(maps)||!n)throw Error('配置必须包含 mappings 和 neck_platform');
  for(const m of maps){if(typeof m.param!=='string')throw Error('映射缺少参数名');for(const key of ['range_in','range_out'])if(!Array.isArray(m[key])||m[key].length!==2||!m[key].every(Number.isFinite)||m[key][0]>=m[key][1])throw Error(m.param+' 的 '+key+' 无效');}
  const keys=['input_max_yaw','input_max_pitch','input_max_roll','input_min_lift','input_max_lift','yaw_limit_deg','pitch_limit_pos_deg','pitch_limit_neg_deg','roll_limit_deg','lift_min_deg','lift_max_deg','servo_min_deg','servo_max_deg','tilt_gain'];
  keys.forEach(k=>finite(n[k],'颈部配置 '+k));
  if(['input_max_yaw','input_max_pitch','input_max_roll'].some(k=>n[k]<=0)||n.input_max_lift<=n.input_min_lift||n.servo_max_deg<=n.servo_min_deg||n.lift_max_deg<n.lift_min_deg||!Array.isArray(n.azimuth_deg)||n.azimuth_deg.length!==3||!n.azimuth_deg.every(Number.isFinite))throw Error('颈部输入范围或舵机范围无效');
  for(const k of ['yaw_limit_deg','pitch_limit_pos_deg','pitch_limit_neg_deg','roll_limit_deg'])if(n[k]<0)throw Error(k+' 不能为负');
  if(n.enable===false)throw Error('当前查看器要求启用 neck_platform；此配置已关闭颈部联动');
  return config;
}
function parseConfig(text){
  if(text.trim().startsWith('{'))return validateConfig(JSON.parse(text));
  const result={mappings:[],neck_platform:{}};let section='',current=null;
  function scalar(s){s=s.trim();if(s.startsWith('[')){try{return JSON.parse(s);}catch{throw Error('配置数组格式错误：'+s);}}if(/^[-+]?\d+(?:\.\d*)?(?:e[-+]?\d+)?$/i.test(s))return Number(s);if(s==='true'||s==='false')return s==='true';return s.replace(/^['"]|['"]$/g,'');}
  for(const line of text.replace(/^\uFEFF/,'').split(/\r?\n/)){const clean=line.replace(/\s+#.*$/,'').trim();if(!clean||clean.startsWith('#'))continue;
    if(!/^\s/.test(line)&&/^[\w]+:\s*$/.test(clean)){section=clean.slice(0,-1);current=null;continue;}
    if(section==='mappings'&&clean.startsWith('- ')){current={};result.mappings.push(current);const p=clean.slice(2).match(/^([\w]+):\s*(.*)$/);if(!p)throw Error('映射行格式错误');current[p[1]]=scalar(p[2]);continue;}
    const p=clean.match(/^([\w]+):\s*(.+)$/);if(p){if(section==='mappings'&&current)current[p[1]]=scalar(p[2]);else if(section==='neck_platform')result.neck_platform[p[1]]=scalar(p[2]);}
  }
  return validateConfig(result);
}
function prepareMotion(motion,config,options={}){
  validateConfig(config);if(!motion||!Array.isArray(motion.Curves))throw Error('这不是有效的 motion3 动作文件：缺少 Curves');
  const curves=new Map(),warnings=[];
  for(const c of motion.Curves){if(c.Target&&c.Target!=='Parameter')continue;if(typeof c.Id!=='string')throw Error('曲线缺少 Id');if(curves.has(c.Id))throw Error('参数重复：'+c.Id);curves.set(c.Id,parseCurve(c));}
  const actualEnd=Math.max(0,...Array.from(curves.values()).map(c=>c.end));let duration=motion.Meta?.Duration;
  if(!Number.isFinite(duration)||duration<=0){duration=actualEnd;warnings.push('时长元数据缺失，按曲线实际结束时间统计。');}
  if(actualEnd>duration+1e-6){duration=actualEnd;warnings.push('曲线超出元数据时长，按实际结束时间统计。');}
  if(!(duration>0)||duration>3600)throw Error('动作时长必须大于0且不超过3600秒');
  const n=config.neck_platform,headIDs=[n.param_yaw||'ParamAngleX',n.param_pitch||'ParamAngleY',n.param_roll||'ParamAngleZ',n.param_lift||'ParamAngleZ2'];
  const models=[],missing=[];
  function scalarModel(id,label,group,unit,c,mapping,thresholds,full,detail){
    const model={id,label,group,unit,kind:'scalar',curve:c,mapping,detail,missing:!curves.has(id),...splitScalar(c,duration,mapping,thresholds,full)};
    model.events=c.events.map(e=>({t:e.t,left:mappedValue(e.left,mapping),right:mappedValue(e.right,mapping)}));models.push(model);
  }
  if(options.mode==='raw'){
    for(const [id,c] of curves)scalarModel(id,LABELS[id]||id,'原始参数','参数值',c,()=>[0,1],[],false,'动作文件中的原始参数，未进行舵机角度换算。');
    return{duration,models,warnings,missing,curveCount:curves.size};
  }
  for(const id of ARM){const c=curves.get(id),map=config.mappings.find(m=>m.param===id);if(!c){missing.push(id);continue;}if(!map){warnings.push(id+' 没有舵机映射，未换算。');continue;}let gain=(map.range_out[1]-map.range_out[0])/(map.range_in[1]-map.range_in[0]);if(map.invert)gain=-gain;const offset=(map.invert?map.range_out[1]:map.range_out[0])-gain*map.range_in[0];scalarModel(id,LABELS[id],'手臂','度',c,mapLinear(...map.range_in,gain,offset),map.range_in,false,'舵机目标角度；按此曲线实际时段统计。');}
  const hasHead=headIDs.some(id=>curves.has(id));
  if(hasHead){
    const defaults=id=>curves.get(id)||parseCurve({Id:id,Segments:[0,id===headIDs[3]?n.input_min_lift:0,0,duration,id===headIDs[3]?n.input_min_lift:0]});
    const cfgs=[
      [mapLinear(-n.input_max_yaw,n.input_max_yaw,n.yaw_limit_deg/n.input_max_yaw,0),[-n.input_max_yaw,n.input_max_yaw],'度'],
      [q=>q< -n.input_max_pitch?[-n.pitch_limit_neg_deg,0]:q>n.input_max_pitch?[n.pitch_limit_pos_deg,0]:[0,(q>=0?n.pitch_limit_pos_deg:n.pitch_limit_neg_deg)/n.input_max_pitch],[-n.input_max_pitch,0,n.input_max_pitch],'度'],
      [mapLinear(-n.input_max_roll,n.input_max_roll,n.roll_limit_deg/n.input_max_roll,0),[-n.input_max_roll,n.input_max_roll],'度'],
      [mapLinear(n.input_min_lift,n.input_max_lift,1/(n.input_max_lift-n.input_min_lift),-n.input_min_lift/(n.input_max_lift-n.input_min_lift)),[n.input_min_lift,n.input_max_lift],'比例']];
    headIDs.forEach((id,i)=>scalarModel(id,['左右转头／颈部4号','俯仰目标角','歪头目标角','头部升降比例'][i],'头部动作',cfgs[i][2],defaults(id),cfgs[i][0],cfgs[i][1],true,curves.has(id)?'联动前目标动作；按完整动作时长统计。':'文件缺少此输入，按驱动默认0统计。'));
    const head=models.slice(-4);const input=head.slice(1);const overrides=[1,2,3].map(j=>curves.get('_neck_servo_'+j));
    let breaks=[0,duration];input.forEach(m=>m.segs.forEach(s=>breaks.push(s.t0,s.t1)));overrides.forEach(c=>c?.pieces.forEach(p=>breaks.push(p.t0,p.t1)));
    const liftGain=(n.lift_max_deg-n.lift_min_deg)*(n.lift_invert?-1:1),liftBase=n.lift_invert?n.lift_max_deg:n.lift_min_deg;
    function unbounded(j,t,fixed=null){
      if(overrides[j]){const p=fixed?.override||rawPiece(overrides[j],t);return p?segmentAt(p,t):[rawValue(overrides[j],t),0,0,0];}
      const parts=input.map((m,k)=>{const p=fixed?.parts?.[k]||m.segs.find(s=>t>=s.t0-1e-10&&t<=s.t1+1e-10);return p?segmentAt(p,t):[0,0,0,0];});
      const phi=n.azimuth_deg[j]*Math.PI/180,coeff=[n.tilt_gain*Math.cos(phi),n.tilt_gain*Math.sin(phi),liftGain];
      return Array.from({length:4},(_,d)=>parts.reduce((sum,p,k)=>sum+coeff[k]*p[d],d===0?liftBase:0));
    }
    breaks=uniq(breaks).filter(t=>t>=0&&t<=duration);
    const extra=[];
    for(let i=1;i<breaks.length;i++){const a=breaks[i-1],b=breaks[i],mid=(a+b)/2,fixed={parts:input.map(m=>m.segs.find(s=>mid>=s.t0&&mid<=s.t1))};for(let j=0;j<3;j++){fixed.override=overrides[j]?rawPiece(overrides[j],mid):null;const locked={...fixed};for(const bound of[n.servo_min_deg,n.servo_max_deg])extra.push(...functionRoots(t=>unbounded(j,t,locked)[0]-bound,a,b));}}
    breaks=uniq([...breaks,...extra]).filter(t=>t>=0&&t<=duration);
    for(let j=0;j<3;j++){
      const regions=[];for(let i=1;i<breaks.length;i++){const a=breaks[i-1],b=breaks[i],mid=(a+b)/2,fixed={parts:input.map(m=>m.segs.find(s=>mid>=s.t0&&mid<=s.t1)),override:overrides[j]?rawPiece(overrides[j],mid):null};const raw=unbounded(j,mid,fixed)[0],saturated=raw<n.servo_min_deg-1e-9||raw>n.servo_max_deg+1e-9;regions.push({a,b,saturated,evaluate:t=>saturated?[clamp(raw,n.servo_min_deg,n.servo_max_deg),0,0,0]:unbounded(j,t,fixed)});}
      const events=[];const times=uniq([...input.flatMap(m=>m.events.map(e=>e.t)),...(overrides[j]?.events.map(e=>e.t)||[])]);
      for(const t of times){function eventValue(side){if(overrides[j])return clamp(rawAtSide(overrides[j],t,side)[0],n.servo_min_deg,n.servo_max_deg);const values=input.map(m=>mappedValue(rawAtSide(m.curve,t,side)[0],m.mapping));const phi=n.azimuth_deg[j]*Math.PI/180;return clamp(liftBase+liftGain*values[2]+n.tilt_gain*(values[0]*Math.cos(phi)+values[1]*Math.sin(phi)),n.servo_min_deg,n.servo_max_deg);}events.push({t,left:eventValue(-1),right:eventValue(1)});}
      models.push({id:'neck'+(j+1),label:'颈部'+(j+1)+'号舵机',group:'颈部舵机',unit:'度',kind:'neck',start:0,end:duration,regions,events,detail:overrides[j]?'采用文件中的显式舵机角度曲线。':'俯仰、歪头、升降共同换算；按完整动作时长统计。'});
    }
  }
  if(!hasHead)for(let j=1;j<=3;j++){const rawID='_neck_servo_'+j,c=curves.get(rawID);if(c){scalarModel(rawID,'颈部'+j+'号舵机','颈部舵机','度',c,mapLinear(n.servo_min_deg,n.servo_max_deg,1,0),[n.servo_min_deg,n.servo_max_deg],true,'采用文件中的显式舵机角度曲线。');models.at(-1).id='neck'+j;}}
  if(curves.has('_neck_servo_yaw')){const map=config.mappings.find(m=>m.param==='_neck_servo_yaw');if(map){scalarModel('_neck_servo_yaw','颈部4号舵机（显式曲线）','颈部舵机','度',curves.get('_neck_servo_yaw'),mapLinear(...map.range_in,1,0),map.range_in,true,'采用文件中的显式偏航舵机曲线。');models.at(-1).id='neck4';}}
  for(const id of Object.keys(LABELS).filter(id=>id.startsWith('ParamEye'))){const c=curves.get(id);if(c)scalarModel(id,LABELS[id],'眼睛表情','参数值',c,()=>[0,1],[],true,'眼睛原始参数；不是舵机角度，未套用机械速度参考。');}
  return{duration,models,warnings,missing,curveCount:curves.size};
}
function functionRoots(fn,a,b,n=65){const out=[];let x0=a,f0=fn(a);for(let i=1;i<n;i++){const x=a+(b-a)*i/(n-1),f=fn(x);if(Number.isFinite(f)&&Number.isFinite(f0)){if(Math.abs(f0)<1e-9)out.push(x0);else if(Math.abs(f)<1e-9)out.push(x);else if(f*f0<0)out.push(bisect(fn,x0,x));}x0=x;f0=f;}if(Math.abs(f0)<1e-9)out.push(b);if(out.length>=n-1)return[];return uniq(out);}
function evaluate(model,t,side=0){
  // Default keeps the legacy first matching segment; explicit -1/+1 selects a jump side.
  let data;
  if(model.kind==='scalar'){const seq=side>0?model.segs.slice().reverse():model.segs;const p=seq.find(s=>t>=s.t0-1e-10&&t<=s.t1+1e-10);data=p?segmentAt(p,t):[t<model.start?model.segs[0]?atU(model.segs[0],model.segs[0].a)[0]:0:atU(model.segs.at(-1),model.segs.at(-1).b,-1)[0],0,0,0];}
  else{const seq=side>0?model.regions.slice().reverse():model.regions;const r=seq.find(r=>t>=r.a-1e-10&&t<=r.b+1e-10);data=r?r.evaluate(clamp(t,r.a,r.b)):[0,0,0,0];}
  if(side){const events=model.events.filter(e=>Math.abs(e.t-t)<1e-9);if(events.length)data=[side<0?events[0].left:events.at(-1).right,...data.slice(1)];}
  return data;
}
function weightedQuantile(values,weights,p=.95){const order=values.map((v,i)=>[v,weights[i]]).sort((a,b)=>a[0]-b[0]),total=weights.reduce((a,b)=>a+b,0);let sum=0;for(const[v,w]of order){sum+=w;if(sum>=total*p-1e-12)return v;}return order.at(-1)?.[0]||0;}
function scalarBins(model){const bins=[];for(const s of model.segs){const cuts=uniq([s.a,s.b,...roots(s.n,s.a,s.b),...roots(s.dy,s.a,s.b),...roots(s.dt,s.a,s.b)]);for(let i=1;i<cuts.length;i++){const a=cuts[i-1],b=cuts[i];bins.push({s,a,b,ta:val(s.t,a),tb:val(s.t,b),va:Math.abs(atU(s,a,1)[1]),vb:Math.abs(atU(s,b,-1)[1])});}}return bins;}
function scalarQuantile(bins){
  const total=bins.reduce((s,b)=>s+b.tb-b.ta,0),target=.95*total;
  function cdf(speed){let sum=0;for(const b of bins){const lo=Math.min(b.va,b.vb),hi=Math.max(b.va,b.vb);if(speed>=hi-1e-11){sum+=b.tb-b.ta;continue;}if(speed<lo-1e-11)continue;let l=b.a,r=b.b;for(let i=0;i<38;i++){const u=(l+r)/2,v=Math.abs(atU(b.s,u)[1]);if((v<speed)===(b.va<b.vb))l=u;else r=u;}const t=val(b.s.t,(l+r)/2);sum+=b.va<b.vb?t-b.ta:b.tb-t;}return sum;}
  if(cdf(0)>=target-1e-10)return 0;
  let hi=Math.max(1,...bins.flatMap(b=>[b.va,b.vb]).filter(Number.isFinite)),lo=0;for(let i=0;i<60&&cdf(hi)<target;i++)hi*=2;
  for(let i=0;i<46;i++){const mid=(lo+hi)/2;if(cdf(mid)>=target)hi=mid;else lo=mid;}return hi;
}
function analyzeModel(model){
  let maxSpeed=0,maxAcceleration=0,min=Infinity,max=-Infinity,minTime=model.start,maxTime=model.start,minSide=0,maxSide=0,peakSpeedTime=model.start,peakAccelerationTime=model.start,saturationTime=0;const positionJumps=[],velocityJumps=[];let previous=null;const critical=[];
  function takeValue(t,y,side){if(y<min||y===min&&t<minTime){min=y;minTime=t;minSide=side;}if(y>max||y===max&&t<maxTime){max=y;maxTime=t;maxSide=side;}}
  function take(t,data,side){const[y,v,a]=data;takeValue(t,y,side);if(Math.abs(v)>maxSpeed){maxSpeed=Math.abs(v);peakSpeedTime=t;}if(Math.abs(a)>maxAcceleration){maxAcceleration=Math.abs(a);peakAccelerationTime=t;}}
  function boundary(t,left,right){if(Math.abs(left[0]-right[0])>2e-6)positionJumps.push(t);if(Number.isFinite(left[1])&&Number.isFinite(right[1])&&Math.abs(left[1]-right[1])>1e-6*Math.max(1,Math.abs(left[1]),Math.abs(right[1])))velocityJumps.push(t);}
  if(model.kind==='scalar')for(const s of model.segs){
    const vRoots=roots(s.n,s.a,s.b),aRoots=roots(s.jn,s.a,s.b),points=uniq([s.a,s.b,...vRoots,...aRoots,...roots(s.dy,s.a,s.b),...roots(s.dt,s.a,s.b)]);
    for(const u of points){const t=val(s.t,u),side=u>=s.b-1e-10?-1:1;take(t,atU(s,u,side),side);critical.push(t);}
    const left=atU(s,s.a,1),right=atU(s,s.b,-1);if(previous)boundary(s.t0,previous,left);previous=right;
  }else for(const r of model.regions){
    const points=uniq([r.a,r.b,...[1,2,3].flatMap(d=>functionRoots(t=>r.evaluate(t)[d],r.a,r.b))]);for(const t of points){take(t,r.evaluate(t),t>=r.b-1e-10?-1:1);critical.push(t);}const left=r.evaluate(r.a),right=r.evaluate(r.b);if(previous)boundary(r.a,previous,left);previous=right;if(r.saturated)saturationTime+=r.b-r.a;
  }
  for(const e of model.events){takeValue(e.t,e.left,-1);takeValue(e.t,e.right,1);if(Math.abs(e.left-e.right)>2e-6)positionJumps.push(e.t);}
  let speedP95,p95Step=0,p95Error=0;
  if(model.kind==='scalar')speedP95=scalarQuantile(scalarBins(model));
  else{
    function sample(step){step=Math.max(step,(model.end-model.start)/250000);const values=[],weights=[];for(const r of model.regions){const n=Math.max(1,Math.ceil((r.b-r.a)/step)),dt=(r.b-r.a)/n;for(let i=0;i<n;i++){values.push(Math.abs(r.evaluate(r.a+(i+.5)*dt)[1]));weights.push(dt);}}return weightedQuantile(values,weights);}
    let coarse=sample(.001);p95Step=.0005;speedP95=sample(p95Step);
    for(let i=0;i<5;i++){p95Error=Math.abs(speedP95-coarse);if(p95Error<Math.max(.02,.001*Math.max(1,speedP95)))break;coarse=speedP95;p95Step/=2;speedP95=sample(p95Step);}
    p95Error=Math.abs(speedP95-coarse);
  }
  const pos=uniq(positionJumps),vel=uniq(velocityJumps);if(pos.length){maxSpeed=Infinity;maxAcceleration=Infinity;}if(vel.length)maxAcceleration=Infinity;
  return{id:model.id,label:model.label,group:model.group,unit:model.unit,detail:model.detail,missing:!!model.missing,start:model.start,end:model.end,min,max,minTime,maxTime,minSide,maxSide,maxSpeed,maxAcceleration,speedP95,peakSpeedTime,peakAccelerationTime,positionJumps:pos,velocityJumps:vel,saturationTime,p95Step,p95Error,critical:uniq(critical)};
}
function sampleModel(model,start,end,count=1000,critical=[]){
  const runs=[],regions=model.kind==='scalar'?model.segs.map(s=>({a:s.t0,b:s.t1,evaluate:t=>segmentAt(s,t)})):model.regions;
  for(const r of regions){const a=Math.max(start,r.a),b=Math.min(end,r.b);if(b<a+1e-12)continue;const n=Math.max(3,Math.ceil((b-a)/(end-start)*count)),times=uniq([a,b,...Array.from({length:n},(_,i)=>a+(b-a)*i/(n-1)),...critical.filter(t=>t>a&&t<b)]);runs.push(times.map(t=>{const p=r.evaluate(t);return[t,p[1],p[2],p[0]];}));}
  // Playback holds the first/last target outside a scalar curve's active interval.
  if(model.kind==='scalar'){
    if(start<model.start){const t1=Math.min(end,model.start),p=evaluate(model,start);if(t1>start)runs.unshift([[start,0,0,p[0]],[t1,0,0,p[0]]]);}
    if(end>model.end){const t0=Math.max(start,model.end),p=evaluate(model,end);if(end>t0)runs.push([[t0,0,0,p[0]],[end,0,0,p[0]]]);}
  }
  return runs;
}
function clipModel(model,start,end){
  finite(start,'统计起点');finite(end,'统计终点');if(start<0||end<=start)throw Error('统计时间范围无效');
  const clipped={...model,start,end,events:model.events.filter(e=>e.t>start+1e-9&&e.t<end-1e-9)};
  if(model.kind==='scalar'){
    clipped.segs=[];
    if(start<model.start)clipped.segs.push(constant(start,Math.min(end,model.start),evaluate(model,start)[0]));
    for(const s of model.segs){const a=Math.max(start,s.t0),b=Math.min(end,s.t1);if(b>a+1e-12)clipped.segs.push(makeSegment(s.t,s.y,invert(s,a),invert(s,b)));}
    if(end>model.end)clipped.segs.push(constant(Math.max(start,model.end),end,evaluate(model,end)[0]));
    if(!clipped.segs.length)clipped.segs=[constant(start,end,evaluate(model,(start+end)/2)[0])];
  }else clipped.regions=model.regions.map(r=>({...r,a:Math.max(start,r.a),b:Math.min(end,r.b)})).filter(r=>r.b>r.a+1e-12);
  return clipped;
}
function analyzeMotion(motion,config,progress=()=>{},options={}){
  const prepared=prepareMotion(motion,config,options),rows=[];let range=null;
  if(options.range!==undefined){if(!Array.isArray(options.range)||options.range.length!==2||!options.range.every(Number.isFinite)||options.range[0]<0||options.range[1]<=options.range[0]||options.range[1]>prepared.duration)throw Error('统计时间范围必须位于动作时长内');range=options.range.slice();}
  for(const model of prepared.models){const row=analyzeModel(range?clipModel(model,...range):model);rows.push(row);progress(rows.length,prepared.models.length,model.label);}
  return{duration:prepared.duration,warnings:prepared.warnings,missing:prepared.missing,curveCount:prepared.curveCount,rows,range};
}
const API={parseConfig,validateConfig,parseCurve,prepareMotion,analyzeModel,analyzeMotion,clipModel,evaluate,sampleModel,roots,atU,segmentAt};
root.MotionMath=API;if(typeof module!=='undefined'&&module.exports)module.exports=API;
})(typeof globalThis!=='undefined'?globalThis:this);
