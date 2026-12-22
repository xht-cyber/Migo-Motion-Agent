'use strict';

const clauses=text=>text.split(/[，,。；;！!？?\n]/u).map(s=>s.trim()).filter(Boolean);
const armName=/(左|右)(?:边的)?(?:胳膊|手臂|臂|手)/u;
const armPart=side=>side==='左'?'left_arm':'right_arm';
const laneParts=part=>part==='eyes'?['left_eye','right_eye']:part==='arms'?['left_arm','right_arm']:[part];
const bodyPart=node=>node.part??(node.side==='both'?'eyes':node.side+'_eye');
const headWord=/(?:头(?:部)?|脑袋|脸)/u;
const returnVerb=/(?:回(?:到|待机|原位|正|中|去|默认|初始)|复位|恢复(?:到|默认|待机|初始)|收回)/u;
const neutralAction=a=>['return','reset','standby'].includes(a?.motion)||a?.motion==='head'&&a.target==='center';
const GUIDE='按原话区分朝肩侧倾（roll／tilt_left 或 tilt_right）、水平转头（yaw）和抬低头。点名保持到播放结束的部位须保留到最后。用户要求到位即回时，以该部位的实际到位事件为共同回位起点；留空未要求的停顿。';
const AXIS_GUIDE='仅侧倾时不要填写升降量 lift。保持某个头部关节轴静止时，每条 stationary 填一个 axis（yaw、pitch、roll 或 lift）。';
const ANGLE_POLICY='r15-source-absolute-roll-2';
const supportsAnglePolicy=policy=>policy===ANGLE_POLICY||policy==='r15-source-absolute-roll-1';
const ROLL_RECEIPT='source-measured-shoulder-tilt-angle-1';
const degreesPattern=/([0-9]+(?:\.[0-9]+)?|[零一二两三四五六七八九十]+)\s*(?:度|°)/gu;
const legacyDegrees=/(?:[0-9]+(?:\.[0-9]+)?|[一二三四五六七八九十]+)\s*(?:度|°)/u;

function heldHead(text){
 const matches=clauses(text).filter(q=>headWord.test(q)&&
  /(?:最后|结束|结尾|末尾|到最后|末态)/u.test(q)&&!/(?:别|不要|不能|不必|无需).{0,6}(?:保|留|维持)/u.test(q)&&
  /(?:仍|还|保持|维持|留|停在).{0,16}(?:仰|抬起|抬着|低着|俯着|低头|俯首)|(?:仰起|抬起|仰着|低着|低头).{0,12}(?:保持|维持|直到|直至|到播放结束)/u.test(q));
 if(matches.length!==1)return null;
 const quote=matches[0],up=/仰|抬/u.test(quote),down=/低|俯/u.test(quote);
 return up!==down?{quote,sign:up?'positive':'negative'}:null;
}

function headTilt(text){
 const lines=clauses(text),selected=[];
 for(const quote of lines){
  if(!headWord.test(quote)||/(?:不|别|无需|不用).{0,3}(?:歪|倾|偏)/u.test(quote))continue;
  const shoulder=/(?:歪|侧倾|倾斜|偏).{0,16}([左右])肩|([左右])肩.{0,8}(?:歪|倾|偏)/u.exec(quote);
  const tilt=/(?:朝|往|向|靠)(?:机器人)?(?:自己(?:的)?)?([左右]).{0,5}(?:歪|侧倾)|(?:歪|侧倾).{0,8}([左右])/u.exec(quote);
  const match=shoulder??tilt;
  if(match&&!/(?:下|上)巴|向前|向后/u.test(quote))selected.push({quote,side:match[1]??match[2]});
 }
 if(selected.length!==1)return null;
 // A second deliberate head axis belongs to the request. In that case the
 // independent-axis interpretation is inapplicable.
 if(lines.some(q=>headWord.test(q)&&/(?:转(?:头|向|往|到)|向.{0,6}转|抬头|仰头|低头|点头|摇头)/u.test(q)&&
   !/(?:别|不要|不能|无需|不用).{0,7}(?:转|抬|低|点|摇)/u.test(q)))return null;
 return selected[0];
}

function arrivalReturn(text){
 const parts=clauses(text),matches=[];
 for(const [i,quote] of parts.entries()){
  const named=armName.exec(quote);
  if(!named||!/(?:到位|就位|抬好|抬稳|伸稳|展到位|摆好|伸到位)/u.test(quote)||
     /(?:别|不要|不必|未).{0,7}(?:到位|回)|(?:都|全部|同时|一起).{0,3}(?:到位|就位)/u.test(quote))continue;
  const remainder=quote.slice(named.index+named[0].length);
  const next=returnVerb.test(remainder)?quote:parts[i+1];
  if(!next||!returnVerb.test(next)||!/同时|一起|同步|一同|共同|同一刻|同一时刻|同一拍/u.test(next)||
     /(?:再等|间隔|延后|停.{0,6}(?:秒|一会|片刻|一下)|保[持留].{0,9}(?:秒|片刻)|\d+(?:\.\d+)?\s*秒)/u.test(quote+'，'+next))continue;
  if(!/(?:等|待|到|一|好|稳|以后|后|时|那刻)/u.test(remainder))continue;
  matches.push({part:armPart(named[1]),quote:next===quote?quote:quote+'，'+next,returnClause:next});
 }
 return matches.length===1?matches[0]:null;
}

function staged(plan,text,log){
 const stages=structuredClone(plan.stages),kept=heldHead(text),trigger=arrivalReturn(text);
 if(kept){
  const last=stages.at(-1);
  if(Array.isArray(last?.do)&&last.do.length>1&&last.do.some(a=>a?.part==='head'&&neutralAction(a))){
   const before=last.do;
   last.do=before.filter(a=>a?.part!=='head'||!neutralAction(a));
   log.push({rule:'source-held-head-does-not-return-1',quote:kept.quote,before,after:last.do});
  }
 }
 if(!trigger||stages.length<2)return stages;
 const last=stages.at(-1),previous=stages.at(-2);
 if(!Array.isArray(previous?.do)||previous.do.length!==1||previous.do[0]?.part!==trigger.part||neutralAction(previous.do[0])||
    !Array.isArray(last?.do)||!last.do.some(a=>a?.part===trigger.part&&neutralAction(a)))return stages;
 const body=new Set(['head','left_arm','right_arm','arms']);
 if(last.do.some(a=>!a||body.has(a.part)&&!neutralAction(a)||
    !body.has(a.part)&&!neutralAction(a)&&a.motion!=='eyelid'&&!(a.motion==='gaze'&&a.target==='center')))return stages;
 // Only a named eye that participated in the return directive reopens here.
 const eyeOwner=part=>part==='left_eye'?/左眼|双眼|两眼|三处|一起都/u.test(trigger.returnClause):
  part==='right_eye'?/右眼|双眼|两眼|三处|一起都/u.test(trigger.returnClause):/双眼|两眼|三处/u.test(trigger.returnClause);
 const before={hold_s:previous.hold_s??0,return:last.do};
 last.do=last.do.map(a=>a.motion==='eyelid'&&a.target!==1&&eyeOwner(a.part)?{...a,target:1}:a);
 if(previous.hold_s>0)delete previous.hold_s;
 log.push({rule:'source-arm-arrival-starts-return-1',quote:trigger.quote,part:trigger.part,
  before,after:{hold_s:previous.hold_s??0,return:last.do}});
 return stages;
}

const matchesTask=(r,task)=>r.tasks?.length===1&&r.tasks[0]===task.name;
const finalScope=r=>r.scope===undefined||r.scope?.kind==='all';
const activeHead=task=>task?.part==='head'&&
 (['nod','oscillate','sequence'].includes(task.tool)||['yaw','roll','pitch'].some(axis=>Math.abs(task.pose?.[axis]??0)>1e-9));
function normalizeHeadAxes(requirements,plan,log){
 const canonical=axis=>({heading:'yaw',elevation:'pitch'})[axis]??axis;
 const allowed=new Set(['yaw','pitch','roll','lift']);
 const head=plan.tasks.filter(task=>task?.part==='head');
 for(const row of [...requirements]){
  if(row?.predicate!=='stationary'||row.origin==='inherited'||
     !(row.parts?.length===1&&row.parts[0]==='head'||row.parts===undefined&&row.tasks?.length&&
      row.tasks.every(name=>head.filter(task=>task.name===name).length===1)))continue;
  const array=Array.isArray(row.axes),axes=(array?row.axes:[row.axis]).map(canonical);
  if(!axes.length||!axes.every(axis=>allowed.has(axis))||new Set(axes).size!==axes.length||
     array&&row.axis!==undefined&&(axes.length!==1||axes[0]!==canonical(row.axis))||
     !array&&row.axis===axes[0])continue;
  const {axes:ignored,...rest}=row;
  const canonicalRows=axes.map((axis,i)=>({...rest,axis,...(i>0&&rest.id?{id:rest.id+'_axis_'+axis}:{})}));
  requirements.splice(requirements.indexOf(row),1,...canonicalRows);
  log.push({rule:'source-stationary-head-axis-spelling-1',before:row,after:canonicalRows});
 }
}

function preciseRoll(quote){
 const matches=[...quote.matchAll(/([0-9]+(?:\.[0-9]+)?|[零一二两三四五六七八九十]+)\s*(?:度|°)/gu)];
 if(matches.length!==1||/(?:[约大概负正±+−-]\s*|至少|最多|不超过|至多|多|再)[^\d零一二两三四五六七八九十]{0,3}[\d零一二两三四五六七八九十]|(?:度|°)\s*(?:左右|上下|以内|以下|以上|到|至)/u.test(quote))return null;
 const degrees=require('./r12-plan.cjs').number(matches[0][1]);
 return Number.isFinite(degrees)&&degrees>0&&degrees<=30?degrees:null;
}

function absoluteRoll(quote){
 const matches=[...quote.matchAll(degreesPattern)];
 if(matches.length!==1)return null;
 const [angle]=matches,before=quote.slice(0,angle.index),after=quote.slice(angle.index+angle[0].length);
 if(/(?:再|多|少|比|从|约|大概|至少|最多|至多|不超过|介于|±|[+−~～-])[^，。]*$/u.test(before)||
    /^(?:左右|上下|以内|以下|以上|多|到|至|或|[~～−-])/u.test(after.trim())||
    !/(?:歪|侧倾|倾斜|偏)(?:向|往|朝|到|至|了|的角度|为|是|幅度|角度|机器人|自己的?|[左右肩\s:：])*$/u.test(before))
  return null;
 const degrees=require('./r12-plan.cjs').number(angle[1]);
 return Number.isFinite(degrees)&&degrees>0?degrees:null;
}

function bindHeadRoll(plan,requirements,text,log,fail,axisBindings,bindExactRoll,sourceAnglePolicy){
 const requested=headTilt(text);
 if(!requested)return;
 const {quote,side}=requested,sign=side==='左'?1:-1;
 const numeric=[...quote.matchAll(degreesPattern)].length>0;
 const sourceBound=supportsAnglePolicy(sourceAnglePolicy)&&numeric;
 const degrees=sourceBound?absoluteRoll(quote):bindExactRoll&&numeric?preciseRoll(quote):null;
 // Relative angles, ranges and other actors in the same clause do not supply
 // an absolute endpoint for this task.
 if(sourceBound&&degrees===null)return;
 const moves=plan.tasks.filter(activeHead);
 if(moves.length!==1||!moves[0].pose||!['move','tilt',undefined].includes(moves[0].tool)){
  if(sourceBound&&requirements.some(r=>r.predicate==='arrival_target'&&r.endpoint?.kind==='angles'&&
    r.endpoint.roll_deg===sign*degrees&&moves.filter(t=>matchesTask(r,t)).length===1))return;
  fail('DESIGN','肩侧侧倾需要唯一对应的头部动作',{quote:requested.quote,part:'head',axis:'roll'});
 }
 const [task]=moves;
 const {pose}=task;
 const magnitude=Math.abs(pose.roll??pose.yaw??.45);
 const before=structuredClone(pose);
 const liftRequested=/(?:升降|头部高度|脑袋高度|脖子升|脖子降|伸脖|缩脖)/u.test(text)||
  requirements.some(r=>r?.origin==='user_explicit'&&r.axis==='lift'&&['target','moves','direction'].includes(r.predicate));
 const keepLift=!axisBindings||liftRequested;
 task.pose={...(keepLift&&pose.lift!==undefined?{lift:pose.lift}:{}),roll:sign*Math.max(.15,magnitude)};
 const resetNames=new Set(requirements.filter(r=>r?.predicate==='return_together').flatMap(r=>r.tasks??[]));
 for(const reset of plan.tasks){
  if(reset===task||reset.part!=='head'||!resetNames.has(reset.name)||!reset.pose||
     !Object.entries(reset.pose).every(([axis,value])=>axis==='lift'?!keepLift||value===.5:value===0))continue;
  if(!keepLift)delete reset.pose.lift;
  reset.pose.roll=0;
 }
 const endpoints=requirements.filter(r=>r?.predicate==='arrival_target'&&matchesTask(r,task));
 if(sourceBound||legacyDegrees.test(quote)){
  if(degrees!==null){
   const roll=sign*degrees,current=endpoints[0]?.endpoint;
   const sameDirection=current?.kind==='angle_direction'&&Object.keys(current.axes??{}).length===1&&
    current.axes.roll===(sign>0?'positive':'negative')&&(!sourceBound||!current.reference);
   const sameAngle=current?.kind==='angles'&&current.roll_deg===roll&&
    (!sourceBound||[current.heading_deg,current.elevation_deg].every(value=>value===undefined||value===0));
   if(endpoints.length>1||current&&!sameDirection&&!sameAngle)
    fail('DESIGN','侧倾角度与原话冲突',{quote,part:'head',axis:'roll',expected_deg:roll,actual:current});
   const endpoint=endpoints[0]??{predicate:'arrival_target',tasks:[task.name]};
   if(endpoint.value!==undefined||endpoint.unit!==undefined){
    if(![roll,degrees].includes(endpoint.value)||![undefined,'degrees','deg'].includes(endpoint.unit))
     fail('DESIGN','侧倾角度字段与原话冲突',{quote,expected_deg:roll,value:endpoint.value,unit:endpoint.unit});
    delete endpoint.value;
    delete endpoint.unit;
   }
   Object.assign(endpoint,{origin:'user_explicit',parts:['head'],quote,
    endpoint:sameAngle?current:{kind:'angles',roll_deg:roll,...(sourceBound&&current?.event?{event:current.event}:{})}});
   if(!endpoints.length)requirements.push(endpoint);
   const solved=require('./r15-arrival-target.cjs').solveStandbyRoll(roll);
   if(solved.pose===null)
    fail('DESIGN','指定侧倾角度超出当前姿态范围',{quote,part:'head',axis:'roll',expected_deg:roll,range_deg:solved.range});
   task.pose.roll=solved.pose;
   log.push({rule:ROLL_RECEIPT,quote,task:task.name,old_endpoint:current??null,
    roll_deg:roll,normalized_pose:solved.pose});
  }else if(endpoints.length!==1||endpoints[0].endpoint?.kind!=='angles'||!Number.isFinite(endpoints[0].endpoint.roll_deg))
   fail('DESIGN','保留原话指定的侧倾角度',{quote,part:'head',axis:'roll'});
 }else{
  const endpoint=endpoints[0]??{predicate:'arrival_target',tasks:[task.name]};
  if(endpoints.length>1)fail('DESIGN','侧倾到位目标有多个冲突定义',{quote,part:'head',axis:'roll'});
  Object.assign(endpoint,{origin:'user_explicit',parts:['head'],quote,
   endpoint:{kind:'angle_direction',axes:{roll:sign>0?'positive':'negative'}}});
  if(!endpoints.length)requirements.push(endpoint);
 }
 for(const axis of ['yaw','pitch'])if(!requirements.some(r=>r?.predicate==='stationary'&&r.parts?.length===1&&
    r.parts[0]==='head'&&r.axis===axis&&finalScope(r)))
  requirements.push({origin:'user_explicit',predicate:'stationary',parts:['head'],quote,axis,scope:{kind:'all'}});
 if(before.yaw||before.pitch||before.roll!==task.pose.roll||before.lift!==task.pose.lift)
  log.push({rule:'source-shoulder-tilt-axis-1',quote,task:task.name,before,after:task.pose});
}

function bindHeldHead(plan,requirements,text,log,fail){
 const source=heldHead(text);
 if(!source)return;
 const moves=plan.tasks.filter(activeHead),task=moves.at(-1);
 const {quote,sign}=source;
 if(!task?.pose||!Number.isFinite(task.pose.pitch)||Math.abs(task.pose.pitch)<1e-9)
  fail('DESIGN','锁定播放结束时的头部俯仰姿态',{quote,part:'head'});
 const match=requirements.filter(r=>r?.predicate==='final_state'&&r.state==='hold'&&
  (matchesTask(r,task)||r.parts?.length===1&&r.parts[0]==='head'&&!r.tasks?.length));
 if(match.length>1)fail('DESIGN','播放末态需要一个明确的头部保持目标',{quote,part:'head'});
 const keep=match[0]??{predicate:'final_state'};
 Object.assign(keep,{origin:'user_explicit',parts:['head'],tasks:[task.name],quote,state:'hold',scope:{kind:'all'}});
 if(!match.length)requirements.push(keep);
 const endpoint=requirements.find(r=>r?.predicate==='arrival_target'&&matchesTask(r,task));
 if(!endpoint)requirements.push({origin:'user_explicit',predicate:'arrival_target',parts:['head'],tasks:[task.name],quote,
  endpoint:{kind:'angle_direction',axes:{elevation:sign}}});
 else if(endpoint.endpoint?.kind==='angle_direction'&&endpoint.endpoint.axes?.elevation===undefined)
  endpoint.endpoint.axes.elevation=sign;
 // An otherwise global standby declaration cannot override a scoped user hold.
 for(let i=requirements.length-1;i>=0;i--){
  const r=requirements[i];
  if(r?.predicate!=='final_state'||r.state!=='standby'||!finalScope(r)||!r.parts?.includes('head')||r.tasks?.length)continue;
  if(typeof r.quote==='string'&&/(?:头|脑袋).{0,5}(?:回正|回位|回到|恢复|复位)/u.test(r.quote))
   fail('DESIGN','头部在播放末尾不能同时保持和复位',{quote,part:'head'});
  r.parts=r.parts.filter(part=>part!=='head');
  if(!r.parts.length)requirements.splice(i,1);
 }
 log.push({rule:'source-head-pitch-playback-hold-1',quote,task:task.name,state:'hold'});
}

function bindArrivalReturn(plan,requirements,text,log,fail){
 const source=arrivalReturn(text);
 if(!source)return;
 const returns=requirements.filter(r=>r?.predicate==='return_together'&&r.origin!=='inherited');
 if(returns.length!==1)return;
 const r=returns[0],nodes=plan.tasks.concat(plan.eyes??[]);
 const returnsToRest=t=>t?.pose&&Object.entries(t.pose).every(([axis,value])=>
  t.part==='head'?value===(axis==='lift'?.5:0):value===(axis==='upper'?-.5:0));
 const rawParticipants=[...(r.parts??[]),...(r.tasks??[]).flatMap(name=>nodes.filter(t=>t.name===name).map(bodyPart))];
 if(!rawParticipants.flatMap(laneParts).includes(source.part))return;
 const authored=r.scope?.from&&plan.tasks.find(t=>t.part===source.part&&t.name===r.scope.from.task&&!returnsToRest(t));
 const candidates=plan.tasks.filter(t=>t.part===source.part&&!returnsToRest(t));
 const anchor=authored??(candidates.length===1?candidates[0]:null);
 if(!anchor)fail('DESIGN','无法唯一绑定手臂到位后的共同回位',{quote:source.quote,part:source.part});
 if(requirements.some(q=>q?.predicate==='hold'&&q.origin==='user_explicit'&&matchesTask(q,anchor)&&q.value>0))
  fail('DESIGN','明确的停留与到位即回的触发冲突',{quote:source.quote,task:anchor.name});
 const clock={task:anchor.name,event:'arrival'};
 const before=r.scope;
 r.scope={kind:'interval',from:clock};
 for(const node of nodes){
  const start=node.start??node.at;
  if((start?.after??start?.task)!==anchor.name||!['arrival','hold_end'].includes(start.event))continue;
  const isReturn=returnsToRest(node)||node.kind==='gaze'&&node.direction==='center'||
   node.kind==='eyelid'&&node.level===1||node.kind==='smile'&&node.level===0;
  if(!isReturn||!laneParts(bodyPart(node)).some(part=>rawParticipants.flatMap(laneParts).includes(part)))continue;
  if(node.start)node.start={after:anchor.name,event:'arrival'};
  else node.at={...clock};
 }
 if(anchor.hold_s>0)delete anchor.hold_s;
 log.push({rule:'source-bound-arm-arrival-return-1',quote:source.quote,task:anchor.name,before,after:r.scope});
}

function bind(raw,text,log,fail,{axisBindings=false,bindExactRoll=false,sourceAnglePolicy=null}={}){
 if(raw?.action!=='draft'||raw.plan?.operation!=='create'||!Array.isArray(raw.plan.tasks)||
    !Array.isArray(raw.intent?.requirements))return raw;
 const draft=structuredClone(raw),{plan,intent:{requirements}}=draft;
 if(axisBindings)normalizeHeadAxes(requirements,plan,log);
 bindHeadRoll(plan,requirements,text,log,fail,axisBindings,bindExactRoll,sourceAnglePolicy);
 bindHeldHead(plan,requirements,text,log,fail);
 bindArrivalReturn(plan,requirements,text,log,fail);
 for(const requirement of requirements)
  if(requirement?.predicate==='before'&&requirement.first_event==='start')requirement.first_event='motion_start';
 return draft;
}

function boundRoll(plan,task){
 if(plan.source_angle_policy!==ANGLE_POLICY||task?.part!=='head')return null;
 return plan.normalization?.find(row=>row.rule===ROLL_RECEIPT&&row.task===task.name&&
  row.normalized_pose===task.pose?.roll)??null;
}

module.exports={GUIDE,AXIS_GUIDE,ANGLE_POLICY,supportsAnglePolicy,boundRoll,heldHead,staged,bind};
