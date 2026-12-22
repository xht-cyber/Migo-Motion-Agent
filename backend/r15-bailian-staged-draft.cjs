'use strict';

const bodyParts=['left_arm','right_arm','head'];
const eyeParts=['left_eye','right_eye'];
const parts=[...bodyParts,...eyeParts];
const {DIRECTIONS}=require('./r15-execute.cjs');
const EyeExpression=require('./eye-expression.cjs');
const StageTiming=require('./r15-stage-timing.cjs');
const Dwell=require('./r15-event-dwell.cjs');
const Dasheng=require('./r15-dasheng-293.cjs');
const headTargets={left:['yaw',1,'heading',1],right:['yaw',-1,'heading',-1],
 up:['pitch',-1,'elevation',1],down:['pitch',1,'elevation',-1],
 tilt_left:['roll',1,'roll',1],tilt_right:['roll',-1,'roll',-1]};
const headRhythms={shake:{axis:'yaw',excursion:.2},nod:{axis:'pitch',excursion:.18}};
const armOpposites={outward:'inward',inward:'outward',up:'down',down:'up'};
const armDirection=(target,enabled)=>target==='outward'||enabled&&Object.hasOwn(armOpposites,target);
const has=(row,keys)=>row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).every(k=>keys.includes(k));
const validSeconds=(value,min,max)=>Number.isFinite(value)&&value>=min&&value<=max;
const headSign=value=>value===1?'positive':'negative';
const fail=(path,reason,actual)=>require('./r15-contract.cjs').fail('FORMAT','动作分阶段草稿需要定向修正',{
 diagnostics:[{path,reason,actual_value:actual}]
});
const hasStages=raw=>raw?.action==='draft'&&raw.plan?.operation==='create'&&raw.plan.stages!==undefined;
const requirement=(predicate,lane,name,properties={})=>({origin:'user_explicit',predicate,parts:[lane],tasks:[name],...properties});
const stagedHeadAxes=Symbol('staged head axes');

function calibratedRhythm(raw,name,path,explicitSeconds){
 const {motion,part}=raw,cycles=raw.cycles??1;
 if(!Number.isInteger(cycles)||cycles<1||cycles>12||
    raw.strength!==undefined&&!validSeconds(raw.strength,.05,1)||
    raw.seconds!==undefined&&!validSeconds(raw.seconds,cycles*.2,10))
  fail(path,'A rhythmic head gesture needs 1–12 cycles and valid strength and time',raw);
 const nod=motion==='nod',locked=explicitSeconds.includes(raw.seconds);
 const seconds=locked?raw.seconds:nod?Dasheng.nodDuration(cycles):Math.max(raw.seconds??0,Dasheng.headDefaults.shakeSeconds,.55*cycles);
 const task=nod?{name,part,tool:'nod',cycles,...(locked?{duration_s:seconds}:{})}:
  {name,part,tool:'oscillate',excursion:{yaw:raw.strength??Dasheng.headDefaults.shakeStrength},round_trip:true,cycles,duration_s:seconds};
 return {name,part,seconds,finishedEvent:'motion_end',task,
  demand:requirement('cycles',part,name,{value:cycles,unit:'count'}),
  ...(locked?{durationDemand:requirement('moving_duration',part,name,{value:seconds,unit:'seconds'})}:{})};
}

function standardNodStages(stages,text,normalization,protectCount){
 if(!/(?:点头|颔首|点\s*[零一二两三四五六七八九十\d]+\s*(?:下|次|遍)\s*头)/u.test(text)||
    /不要|不许|不用|不做|别(?:再)?(?:点|颔)|停|度|幅度|轻轻|微微|小幅|慢|快|(?:先|再|随后).{0,8}(?:抬头|低头|仰头)/u.test(text))return stages;
 const numbers=require('./r15-independent-acceptance.cjs').literals(text,{spokenCounts:true});
 if(numbers.some(value=>value.unit==='seconds'))return stages;
 if(!stages.every(stage=>has(stage,['do'])&&stage.do?.length===1&&
    has(stage.do[0],['part','motion','target'])&&stage.do[0].part==='head'))return stages;
 const movements=stages.map(({do:[action]})=>action.motion==='head'?action.target:action.motion);
 if(['return','center'].includes(movements.at(-1)))movements.pop();
 const cycles=movements.length/2;
 if(!Number.isInteger(cycles)||cycles<1||movements.some((motion,i)=>!['up','down'].includes(motion)||motion===movements[i-1]))return stages;
 const counts=numbers.filter(value=>value.unit==='count');
 if(protectCount&&counts.length===1&&counts[0].value!==cycles)
  fail('plan.stages','Use one head nod action with the exact requested number of cycles',
   {requested:counts[0].value,actual:cycles,quote:counts[0].text});
 if(counts.length>1||counts.length===1&&counts[0].value!==cycles)return stages;
 normalization.push({rule:'dasheng-standard-nod-stages-1',authored:stages,cycles,source:'named nod and equivalent unstaged pitch cycles'});
 return [{do:[{part:'head',motion:'nod',cycles}]}];
}

const eyeCenterCue=/^(?:请)?(?:让)?(双眼|两眼|眼睛|左眼|右眼|视线|目光)(?:仍然|始终|一直|全程|只|继续|保持|维持)*(?:看向?|望向?|朝向?|对着|留在)?(?:机器人(?:自身|自己)?的)?(?:正前方?|正中间?|中央|正面)(?:不动|不变)?$/u;
const eyeDirectionCue=/(?:双眼|两眼|眼睛|左眼|右眼|视线|目光|眼神).{0,20}(?:看向?|望向?|朝向?|瞄|扫视|转向|移|跟|回)(?:.{0,10})(?:左|右|上|下|中|前|正|手)/u;
const fixedEyeGuide='场景和明确指令分开。用户同时说抬头和“两眼看正前”“视线保持正中”时，只有头部抬起，双眼从头到尾保持中心。别把场景里高处的物品当成眼部动作。明确要求眼睛后续改变方向时，才编排实际眼部转向。';

function centeredGaze(text){
 const clauses=text.split(/[，,。！？?；;、\n]/u).map(clause=>clause.trim());
 const centered=clauses.flatMap(quote=>{
  const actor=eyeCenterCue.exec(quote)?.[1];
  return actor?[{quote,part:actor==='左眼'?'left_eye':actor==='右眼'?'right_eye':'eyes'}]:[];
 });
 // A qualified gaze sequence needs explicit event timing, not a global lock.
 return clauses.some(clause=>eyeDirectionCue.test(clause)&&!eyeCenterCue.test(clause))?[]:centered;
}

function verifyCenteredGaze(actions,locks,path){
 for(const [index,action] of actions.entries()){
  if(action?.motion!=='gaze'||action.target==='center')continue;
  const lock=locks.find(({part})=>lanes(part).some(lane=>lanes(action.part).includes(lane)));
  if(lock)fail(path+'.do.'+index,'Keep the specified gaze centered throughout; remove the conflicting gaze motion. Preserve the other body and eye actions.',
   {quote:lock.quote,part:lock.part,expected:'center',actual:action.target});
 }
}

function bindNodTotal(stages,text,normalization){
 const [stage]=stages;
 if(stages.length!==1||!Array.isArray(stage?.do)||stage.do.length!==1||stage.hold_s>0)return stages;
 const [action]=stage.do;
 if(action?.part!=='head'||action.motion!=='nod')return stages;
 const times=require('./r15-independent-acceptance.cjs').literals(text).filter(value=>value.unit==='seconds');
 const [time]=times;
 if(times.length!==1||!validSeconds(time.value,.2,10))return stages;
 const before=text.slice(0,time.start);
 if(!/(?:全程|整段|总时长|总体时长|总共|一共|共用|合计|从[^，。]{1,35}到[^，。]{1,28})(?:[^，。]{0,15})$/u.test(before)||
    /(?:约|左右|不超过|至少|最多|大概|将近|以内)[^，。]{0,7}$/u.test(before)||/^(?:左右|上下|以内|以上|以下)/u.test(text.slice(time.end)))return stages;
 if(action.seconds!==undefined&&action.seconds!==time.value)
  fail('plan.stages.0.do.0.seconds','Preserve the explicit total time of the whole nod and return',
   {quote:time.text,expected:time.value,actual:action.seconds});
 normalization.push({rule:'bailian-stage-explicit-nod-total-1',quote:time.text,seconds:time.value});
 return [{...stage,do:[{...action,seconds:time.value}]}];
}

function unit(raw,index,ordinal,path,armDirections,creative,rhythms,scene,sceneEntry,terminalBodyReturn,profile,stageReturn){
 if(!has(raw,['part','motion','target','seconds','cycles','strength']))fail(path,'Use only the documented action fields',raw);
 const {part,motion,target}=raw,name='beat_'+(index+1)+'_'+(ordinal+1);
 if(![...parts,'arms','eyes'].includes(part))fail(path+'.part','Use a documented track',part);
 if(raw[stagedHeadAxes]){
  const axes=raw[stagedHeadAxes],times=[...new Set(axes.map(axis=>axis.seconds))].sort((a,b)=>a-b);
  const poseAt=t=>Object.fromEntries(axes.map(axis=>[axis.channel,axis.value*Math.min(1,t/axis.seconds)]));
  const wanted=Object.fromEntries(axes.map(axis=>[axis.measuredAxis,headSign(axis.measuredSign)]));
  const task=times.length===1?{name,part,tool:'move',pose:poseAt(times[0]),duration_s:times[0]}:
   {name,part,tool:'sequence',points:times.map((time,i)=>({pose:poseAt(time),move_s:time-(times[i-1]??0)}))};
  const finish=times.length>1?'motion_end':'arrival';
  return {name,part,target,seconds:times.at(-1),finishedEvent:finish,task,...(times.length>1?{headTiming:axes}:{}),
   demand:requirement('arrival_target',part,name,{endpoint:{kind:'angle_direction',axes:wanted,event:finish}})};
 }
 if(profile&&part==='head'&&Object.hasOwn(headRhythms,motion)&&target===undefined)
  return calibratedRhythm(raw,name,path,profile.seconds);
 if(creative&&rhythms&&part==='head'&&Object.hasOwn(headRhythms,motion)&&target===undefined){
  const {axis,excursion}=headRhythms[motion],cycles=raw.cycles??1,strength=raw.strength??excursion;
  const seconds=raw.seconds??Math.max(.55,.45*cycles);
  if(!Number.isInteger(cycles)||cycles<1||cycles>12||!validSeconds(strength,.05,1)||!validSeconds(seconds,cycles*.2,10))
   fail(path,'A repeated head gesture needs 1–12 cycles, strength 0.05–1 and at least 0.2 seconds per cycle',raw);
  return {name,part,seconds,finishedEvent:'motion_end',
   task:{name,part,tool:'oscillate',excursion:{[axis]:strength},round_trip:true,cycles,duration_s:seconds},
   demand:requirement('cycles',part,name,{value:cycles,unit:'count'})};
 }
 if(raw.cycles!==undefined&&motion!=='blink'||raw.strength!==undefined&&motion!=='head')
  fail(path,'Cycles are for blink and strength is for head',raw);
 if((terminalBodyReturn||stageReturn)&&bodyParts.includes(part)&&explicitStandby(raw)){
  const seconds=raw.seconds??(part==='head'?.55:.58);
  if(!validSeconds(seconds,.15,10))fail(path+'.seconds','Body return must be 0.15 to 10 seconds',seconds);
  return {name,part,seconds,task:{name,part,tool:'move',pose:require('./r15-bailian-segments.cjs').standbyFor(part),duration_s:seconds},
   demand:requirement('moves',part,name)};
 }
 if(scene&&creative&&part==='head'&&(motion==='head'&&target==='center'||motion==='return'&&target===undefined)){
  const seconds=raw.seconds??.55;
  if(!validSeconds(seconds,.15,10))fail(path+'.seconds','Head transition must be 0.15 to 10 seconds',seconds);
  return {name,part,seconds,task:{name,part,tool:'move',pose:require('./r15-bailian-segments.cjs').standbyFor(part),duration_s:seconds},
   demand:requirement('moves',part,name)};
 }
 if(creative&&(motion==='relax'||sceneEntry&&explicitStandby(raw))&&['left_arm','right_arm'].includes(part)&&target===undefined){
  const seconds=raw.seconds??.58;
  if(!validSeconds(seconds,.15,10))fail(path+'.seconds','Arm transition must be 0.15 to 10 seconds',seconds);
  const pose=require('./r15-bailian-segments.cjs').standbyFor(part);
  return {name,part,seconds,task:{name,part,tool:'move',pose,duration_s:seconds},
   demand:requirement('moves',part,name)};
 }
 if(motion==='arm'&&['left_arm','right_arm','arms'].includes(part)&&armDirection(target,armDirections)){
  const seconds=raw.seconds??.65;
  if(!validSeconds(seconds,.15,10))fail(path+'.seconds','Arm transition must be 0.15 to 10 seconds',seconds);
  return {name,part,seconds,task:{name,part,tool:'move',direction:target,duration_s:seconds},
   demand:requirement('direction',part,name,{direction:target})};
 }
 if(motion==='head'&&part==='head'&&Object.hasOwn(headTargets,target)){
  const [axis,sign,measureAxis,measureSign]=headTargets[target];
  const seconds=raw.seconds??profile?.defaults.seconds??.55;
  const strength=raw.strength??(profile&&axis==='yaw'?profile.defaults.shakeStrength:profile?.defaults.strength)??.28;
  if(!validSeconds(seconds,.15,10)||!validSeconds(strength,.05,1))fail(path,'Head needs 0.15 to 10 seconds and strength 0.05 to 1',raw);
  return {name,part,seconds,target,task:{name,part,tool:'move',pose:{[axis]:sign*strength},duration_s:seconds},
   demand:requirement('arrival_target',part,name,{endpoint:{kind:'angle_direction',axes:{[measureAxis]:headSign(measureSign)}}})};
 }
 if(eyeParts.includes(part)||part==='eyes'){
  const side=part==='eyes'?'both':part.split('_')[0];
  const seconds=raw.seconds??(motion==='blink'?((raw.cycles??1)*.32):.35);
  if(!validSeconds(seconds,.1,10))fail(path+'.seconds','Eye transition must be 0.10 to 10 seconds',seconds);
  if(motion==='gaze'&&Object.hasOwn(DIRECTIONS,target)){
   return {name,part,seconds,eye:{name,side,kind:motion,direction:target,move_s:seconds},
    demand:requirement('eye_direction',part,name,{direction:target})};
  }
  if(['eyelid','smile'].includes(motion)&&validSeconds(target,0,1)){
   return {name,part,seconds,eye:{name,side,kind:motion,level:target,move_s:seconds},
    demand:requirement(motion+'_level',part,name,{value:target,unit:'normalized'})};
  }
  const cycles=raw.cycles??1;
  if(motion==='blink'&&target===undefined&&Number.isInteger(cycles)&&cycles>=1&&cycles<=12)
   return {name,part,seconds,eye:{name,side,kind:motion,cycles,duration_s:seconds},
    demand:requirement('blink_count',part,name,{value:cycles,unit:'count'})};
 }
 fail(path,'The track and motion or target do not match. Keep the intended body part and use the documented pair.',raw);
}

function lanes(part){
 return part==='arms'?bodyParts.slice(0,2):part==='eyes'?eyeParts:[part];
}

function canonicalAction(raw,path,normalization,armDirections){
 if(!has(raw,['part','motion','target','seconds','cycles','strength']))return raw;
 const {part,motion,target,strength}=raw;
 let action=raw;
 if(part==='head'&&Object.hasOwn(headTargets,motion)&&
    (target===undefined||target===motion||['slight','gentle'].includes(target))){
  action={...raw,motion:'head',target:motion,
   ...(strength===undefined&&['slight','gentle'].includes(target)?{strength:.16}:{})};
 }else if(['left_arm','right_arm','arms'].includes(part)&&armDirection(motion,armDirections)&&(target===undefined||target===motion)){
  action={...raw,motion:'arm',target:motion};
 }
 if(action!==raw)normalization.push({rule:'bailian-stage-action-alias-1',path,before:raw,after:action,semantic_change:false});
 return action;
}

function nextActions(actions,targets,path,normalization,armDirections,quickFlex,creativeScene){
 const next=[];
 const occupied=[];
 for(const [index,raw] of actions.entries()){
  const actionPath=path+'.do.'+index,a=canonicalAction(raw,actionPath,normalization,armDirections);
  if(!has(a,['part','motion','target','seconds','cycles','strength']))fail(actionPath,'Use only the documented action fields',a);
  if(!['arms','eyes',...parts].includes(a.part))fail(actionPath+'.part','Use a documented track',a.part);
  const tracks=lanes(a.part),identity=part=>part+'/'+a.motion;
  const occupiedTracks=quickFlex?tracks.map(part=>eyeParts.includes(part)?part+'/'+EyeExpression.lane(a.motion):part):tracks;
  if(occupiedTracks.some(part=>occupied.includes(part)))
   fail(path+'.do',a.part==='head'?'Head directions must use documented physical axes. Put sequential head moves in separate stages.':
    quickFlex?'Each physical or logical eye channel can move only once in the same stage. Separate two blinks or conflicting eyelid moves.':'Each track can be used once within a synchronous stage',a.part);
  occupied.push(...occupiedTracks);
  const defaults={gaze:'center',eyelid:1,smile:0};
  const key=a.motion==='head'?JSON.stringify([a.target,a.strength??.28]):a.target;
  const explicitTime=a.seconds!==undefined||a.cycles!==undefined;
  const repeats=a.motion!=='blink'&&key!==undefined&&tracks.every(part=>(targets.get(identity(part))??
   (eyeParts.includes(part)?defaults[a.motion]:undefined))===key);
  if(!explicitTime&&(has(a,['part','motion'])&&a.motion==='hold'||repeats)||creativeScene&&repeats){
   normalization.push({rule:'bailian-stage-preserve-reached-pose-1',path:actionPath,action:a,semantic_change:false});
   continue;
  }
  next.push(a);
  if(a.motion!=='blink')for(const part of tracks)targets.set(identity(part),key);
 }
 return next;
}

const namedTracks={
 左眼:['left_eye'],右眼:['right_eye'],双眼:eyeParts,两眼:eyeParts,两只眼:eyeParts,
 左臂:['left_arm'],右臂:['right_arm'],双臂:bodyParts.slice(0,2),两臂:bodyParts.slice(0,2),
 头:['head'],头部:['head']
};
const trackWords=Object.keys(namedTracks).sort((a,b)=>b.length-a.length).join('|');
const arrival=new RegExp('^(?:等|等待)?('+trackWords+')(?:视线|眼睑)?(?:都)?(?:转|看|抬|歪)?到位(?:以后|之后|后)?[，,\\s]*');
const nextMove=new RegExp('^(?:再让|让|再|同时|随后)*('+trackWords+')(?=再|同时|一起|向|往|抬|低|歪|微|轻|慢|快|稍|看|半睁|睁|眯)');
const clauseTracks={...namedTracks,左胳膊:['left_arm'],右胳膊:['right_arm'],两条胳膊:bodyParts.slice(0,2),脑袋:['head']};
const clauseTrackWords=Object.keys(clauseTracks).sort((a,b)=>b.length-a.length).join('|');
const arrivalClause=new RegExp('^(?:等|等到|等待)?('+clauseTrackWords+'|视线|目光|眼神)(?:视线|眼睑)?'+
 '(?:都)?(?:转|看|抬|歪)?(?:到位|到了|到达|看定)(?:以后|之后|后)?(?:[，,\\s]*(?:再让|再|随后|接着|然后|才))?','u');
const namedGaze=/(左眼|右眼|双眼|两眼|两只眼)(?=[^，,。；;]*?(?:看向|往|朝|看|瞥|望))/u;
const headMoveSuffix=/^(?:让|把)?[^，,。；;]{0,26}(?:转头|抬头|低头|歪头)(?:[，,。；;\s]|$)/u;

function clauseOrder(text,schedule,unique,phaseClocks,stagedPhases){
 let lastGaze=null;
 for(const clause of text.split(/[。！？!?；;，,\n]/u).map(value=>value.trim())){
  if(!clause||/[?？]|如果|假如|或者|而不是|不要|无需|不用|别/u.test(clause))continue;
  const gaze=clause.match(namedGaze);
  if(gaze)lastGaze=namedTracks[gaze[1]];
  const arrival=arrivalClause.exec(clause);
  if(!arrival)continue;
  const sources=clauseTracks[arrival[1]]??lastGaze;
  const tail=clause.slice(arrival[0].length).trim();
  if(stagedPhases&&onlyDwell(tail))continue;
  if(!sources||!tail||/回位|回正|待机|复位|保持末态/u.test(tail)||phaseClocks&&isReturnDirective(tail))continue;
  const named=nextMove.exec(tail)?.[1];
  const followers=named?namedTracks[named]:headMoveSuffix.test(tail)?['head']:[];
  const prior=sources.map(unique),next=followers.map(unique);
  if(!next.length||prior.some(row=>!row)||next.some(row=>!row)||
     sources.some(part=>followers.includes(part)))continue;
  const last=Math.max(...prior.map(row=>row.index));
  for(const row of next)if(row.index<=last)
   fail('plan.stages.'+row.index,'Split the quoted actions into arrival and following movement stages.',
    {quote:clause,after_parts:sources,moving_parts:followers,earlier_stage:last+1,early_stage:row.index+1});
 }
}

function verifyHeadTarget(text,schedule){
 const head=schedule.filter(row=>row.part==='head');
 if(head.length!==1)return;
 const wants=[];
 for(const span of text.split(/[。！？!?；;，,\n]/u)){
  if(/[不别]|或者|改成|替代|假如|如果|朝左再/u.test(span))continue;
  const named=span.match(/头(?:部)?(?:先|再|同时|轻轻|微微|稍微|略微|慢慢|向|往|朝|机器人自身的|机器人自己的|\s)*([左右])(?:边|侧)?(转|歪)/u);
  if(named){
   const side=named[1]==='左'?'left':'right';
   wants.push({target:named[2]==='歪'?'tilt_'+side:side,quote:named[0]});
  }
 }
 if(wants.length===1){
  const [wanted]=wants,axis=headTargets[wanted.target][0],target=head[0].target;
  const actual=target&&typeof target==='object'?target[axis]:target;
  if(actual!==wanted.target)
   fail('plan.stages.'+head[0].index+'.do','Match the quoted head motion. Left or right turn is yaw; tilt_left and tilt_right are roll.',
    {...wanted,axis,actual,compiled_target:target});
 }
}

function verifySourceOrder(text,schedule,checkClauses,phaseClocks,stagedPhases){
 if(typeof text!=='string')return;
 verifyHeadTarget(text,schedule);
 const unique=part=>{
  const rows=schedule.filter(row=>lanes(row.part).includes(part));
  return rows.length===1?rows[0]:null;
 };
 if(checkClauses)clauseOrder(text,schedule,unique,phaseClocks,stagedPhases);
 for(const span of text.split(/[。！？!?；;\n]/u)){
  const sentence=span.trim(),matched=arrival.exec(sentence);
  if(!matched)continue;
  const prior=namedTracks[matched[1]].map(unique);
  if(prior.some(row=>!row))continue;
  const last=prior.reduce((a,b)=>a.index>b.index?a:b);
  const tail=sentence.slice(matched[0].length).trim();
  const hold=tail.match(/^(?:再)?(?:保持|停留|停)\s*(\d+(?:\.\d+)?)\s*秒/u);
  if(hold&&last.hold!==Number(hold[1]))
   fail('plan.stages.'+last.index+'.hold_s','Apply the stated hold to the stage that reaches the quoted part.',{quote:sentence,seconds:Number(hold[1]),actual:last.hold});
  if(!tail||tail.startsWith('再让')&&tail.includes('回'))continue;
  for(const fragment of tail.split(/[，,]/u)){
   const clause=fragment.trim(),command=nextMove.exec(clause);
   if(!command||stagedPhases&&onlyDwell(clause)||/[不别]|回位|回正|待机/u.test(clause)||phaseClocks&&isReturnDirective(clause))continue;
   const followers=namedTracks[command[1]].map(unique);
   for(const row of followers.filter(Boolean)){
    if(row.index<=last.index)
     fail('plan.stages.'+row.index,'This action must start after the quoted earlier part has arrived. Use separate stages.',{quote:sentence,earlier_stage:last.index+1,early_stage:row.index+1});
   }
  }
 }
}

const quotedArrival=new RegExp('^(?:先让|等到|等待|等|让|把)?('+clauseTrackWords+
 ')([^，。！？;；]{0,30}?)(?:到位|就位)(以后|之后|后)?(.*)$','u');
const quotedFollower=new RegExp('^(?:(再|才|然后|随后|接着)(?:让|把)?)?('+clauseTrackWords+
 ')\\s*(再|才)?(.+)$','u');
const statedArrivalAlias=new RegExp(quotedArrival.source.replace('到位|就位','到位|就位|看定|看稳|转稳|停稳|抬稳|放稳'),'u');
const arrivalFollowerAlias=new RegExp(quotedFollower.source.replaceAll('再|才','之后|以后|接下来|再|才'),'u');
const namedArrivalFollower=new RegExp(arrivalFollowerAlias.source.replace('再|才','再|才|就').replace('(?:让|把)?)?','(?:就)?)?(?:让|把|用)?'),'u');
const conditionalClause=/如果|假如|或者|而不是|不要|无需|不用|别|已经|早已/u;

const reachedPreviousTrack=new RegExp('^(?:等|等到|待)?(?:转稳|停稳|看定|定住|到位|就位)(?:了|之后|以后|后)?'+
  '(?:才|再|然后|随后|接着)?(?:让|把|用)?('+clauseTrackWords+')(.+)$','u');
const leadingTrack=new RegExp('^(?:(?:请|先|让|把|等)\\s*)*('+clauseTrackWords+')','u');

const gazeCueActors={左眼:['left_eye'],右眼:['right_eye'],两只眼睛:eyeParts,两只眼:eyeParts,双眼:eyeParts,两眼:eyeParts,眼睛:eyeParts,眼球:eyeParts};
const gazeActorWords=Object.keys(gazeCueActors).join('|');
const posedGaze=new RegExp('('+gazeActorWords+')(?=[^，,。；;]{0,30}(?:看|瞧|瞄|望|注视|投向|移向))','u');
const gazeCompletion=new RegExp('^(?:等到|等|待|直到)?(?:等到)?('+gazeActorWords+'|视线|目光|眼神)'+
 '(?:都|已经|完全|终于)*(?:(?:看|转|移)?到位|就位|看定|看稳|定住|定下来|稳住|停稳|稳定(?:下来)?)(?:了|以后|之后|后)?(.*)$','u');
const nodDirective=/^(?:(?:再|才|随后|接下来|接着|然后|就|让|把|头部|头|轻轻|缓慢)\s*)*(?:点头|颔首|点[一二三四五六七八九十两\d]+(?:下|次|回|遍)头)/u;
const faceTurn=/^(?:(?:再|才|随后|接下来|接着|然后|就|让|把)\s*)*(?:脸部?|面部|脸的朝向)(?:也|才|再|缓缓|自然|慢慢|朝|向|往|[左右两]侧?|自己|机器人|自身|的|\s)*(?:转|扭)/u;

function quotedGazeOrder(clause,next,latestGaze,faceClock=false){
 const done=gazeCompletion.exec(clause);
 if(!done)return null;
 const source=gazeCueActors[done[1]]??latestGaze;
 const operand=done[2].trim()||next;
 if(!source||!operand||conditionalClause.test(operand)||isReturnDirective(operand))return null;
 const actor=namedArrivalFollower.exec(operand)?.[2];
 const facing=faceClock&&faceTurn.test(operand);
 const follower=actor?clauseTracks[actor]:facing||nodDirective.test(operand)||headMoveSuffix.test(operand)?['head']:[];
 if(!follower.length||source.some(part=>follower.includes(part)))return null;
 return {source,follower,quote:done[2].trim()?clause:clause+'，'+next,
  ...(facing?{completion_subject:'gaze_before_face_turn'}:{})};
}

const synchronousFollower=new RegExp('^(?:并且|并|也)?(?:(?:同时|一起|一同|同步)(?:让|把)?('+clauseTrackWords+
 ')|('+clauseTrackWords+')(?:也)?(?:同时|一起|一同|同步))(.+)$','u');

function appendSynchronousFollowers(relation,clauses,start){
 const parties=new Set(relation.follower),more=[];
 for(const clause of clauses.slice(start)){
  const next=synchronousFollower.exec(clause);
  if(!next||conditionalClause.test(clause)||isReturnDirective(clause))break;
  const tracks=clauseTracks[next[1]??next[2]];
  if(tracks.some(part=>relation.source.includes(part)))break;
  tracks.forEach(part=>parties.add(part));
  more.push(clause);
 }
 return more.length?{...relation,follower:[...parties],quote:[relation.quote,...more].join('，'),concurrent:true}:relation;
}

const pairedReference=/^(?<lead>等到|等|待|直到)?(?:左右两边|左右两侧|两边|两侧|两边的动作|两侧的动作)(?=(?:都|同时|全部|已经)?(?:到位|就位|转稳|停稳|看定))/u;
const pairedArmCue=/(?:双臂|两臂|双手臂|两条(?:手臂|胳膊)|两只(?:手臂|胳膊)|左右(?:两条)?(?:臂|手臂|胳膊))[^，,。；;]{0,30}(?:展开|张开|打开|抬|举|摆|伸)/u;
const pairedEyeCue=/(?:双眼|两眼|两只眼睛?)[^，,。；;]{0,25}(?:看|望|瞧|瞄|注视)/u;

function arrivalSourceView(clause,preceding){
 const arms=pairedArmCue.test(preceding),eyes=pairedEyeCue.test(preceding);
 if(arms===eyes||conditionalClause.test(preceding))return clause;
 return clause.replace(pairedReference,(_,lead)=>(lead??'')+(arms?'双臂':'双眼'));
}

const omittedCompletion=/^(?:等到|等待|等|待|直到)(?:它们?|它俩)?(?:都|全都|全部)?(?:(?:到位|就位|停稳|转稳|看定|看稳|定住)(?:了)?|(?:打开|张开|展开|抬起|举起|放下|收拢|转到|看向)(?:好了|完了|好|完|了))(?:以后|之后|后)?(.*)$/u;
const completedVerb='(?:转|抬(?:起)?|举(?:起)?|歪|看|望|伸|张开|展开|打开)(?:好|完)(?:了)?';
const completedWithActor=new RegExp('^(?:等到|等|待)?('+clauseTrackWords+')'+completedVerb+'(?:以后|之后|后)(.*)$','u');
const fullyOpenedWithActor=new RegExp('^(?:等到|等|待)?('+clauseTrackWords+')(?:都|全部)?(?:张开|展开|打开)(?:以后|之后|后)(.*)$','u');
const completedWithoutActor=new RegExp('^(?:等到|等|待)?'+completedVerb+'(?:以后|之后|后)(.*)$','u');
const sequentialTrack=new RegExp('^('+clauseTrackWords+')(?:再|才|随后|接着|然后|接下来)(.+)$','u');
const priorMotion=/打开|张开|展开|抬|举|放下|收拢|转|歪|低头|看|瞧|望|盯/u;
const timedDwell=/(?:保持(?:不动|静止)?|停顿|停留|停住|稳住|静止|维持|定住|暂停|停)\s*(?:\d+(?:\.\d+)?|[零一二两三四五六七八九十半]+(?:点[零一二三四五六七八九]+)?)\s*秒(?:钟)?\s*$/u;
function onlyDwell(text){
 const hold=timedDwell.exec(text);
 if(!hold)return false;
 const preceding=text.slice(0,hold.index).replace(
  /^.*?(?:到位|就位|看稳|转稳|定住|转好|到达)(?:以后|之后|后)?[，,\s]*/u,'');
 return !/转|抬|低头|歪|摆|眨|移动|移向|看(?:向|到|往)|睁|合眼|打开|闭眼|绷|再向|伸/u.test(preceding);
}

function phaseActors(clause){
 return clause.replace(/(?:两|二|2)(?:条|只|个)(?:胳膊|手臂|上臂)|左右(?:两(?:条|只))?(?:手臂|胳膊)/gu,'双臂')
  .replace(/(?:左眼睛|右眼睛|双眼睛|两个眼睛|两只眼睛|眼睛|眼球)/gu,name=>
   name==='左眼睛'?'左眼':name==='右眼睛'?'右眼':'双眼');
}
function completedSubject(clause,prior,completedMotion){
 const named=completedMotion?(completedWithActor.exec(clause)??fullyOpenedWithActor.exec(clause)):null;
 if(named)return '等'+named[1]+'到位后'+named[2];
 const completion=omittedCompletion.exec(clause)??(completedMotion?completedWithoutActor.exec(clause):null);
 const name=leadingTrack.exec(prior)?.[1];
 if(!completion||!name||conditionalClause.test(prior)||!priorMotion.test(prior)||isReturnDirective(prior)||
    [...prior.matchAll(new RegExp(clauseTrackWords,'gu'))].length!==1)return null;
 return '等'+name+'到位后'+completion[1];
}

function sequentialRelation(current,previous){
 const finished=completedWithActor.exec(previous)??fullyOpenedWithActor.exec(previous);
 if(finished?.[2].trim())previous=finished[2].trim();
 else {
  const reached=statedArrivalAlias.exec(previous);
  if(reached?.[4].trim())previous=reached[4].trim();
 }
 const after=sequentialTrack.exec(current),before=leadingTrack.exec(previous);
 if(!after||!before||!priorMotion.test(previous)||!priorMotion.test(after[2])||
    conditionalClause.test(previous)||isReturnDirective(previous)||isReturnDirective(current)||
    [...previous.matchAll(new RegExp(clauseTrackWords,'gu'))].length!==1)return null;
 const source=clauseTracks[before[1]],follower=clauseTracks[after[1]];
 if(source.some(part=>follower.includes(part)))return null;
 return {source,follower,quote:previous+'，'+current,completion_subject:'preceding_motion'};
}

function quotedArrivalOrder(text,implicitTrack=false,aliases=false,physicalLanes=false,phaseClocks=false,gazeReadyClock=false,arrivalGroups=false,pairedArrival=false,completionSubject=false,faceClock=false,separateTimedHold=false,completedMotion=false,stagedPhases=false){
 const constraints=[];
 const dwellOnly=clause=>stagedPhases?onlyDwell(clause):
  separateTimedHold&&/(?:保持|停顿|停留|停住|稳住|静止|维持|停)\s*\d+(?:\.\d+)?\s*秒(?:钟)?\s*$/u.test(clause);
 let latestGaze=null,preceding='';
 for(const sentence of (text??'').split(/[。！？!?；;\n]/u)){
  const clauses=sentence.split(/[，,]/u).map(s=>s.trim());
  let gazeSubject=null;
  for(const [index,clause] of clauses.entries()){
   const parsed=stagedPhases?phaseActors(clause):clause;
   const recovered=completionSubject?completedSubject(parsed,preceding,completedMotion):null;
   const sourceView=recovered??(pairedArrival?arrivalSourceView(parsed,preceding):parsed);
   preceding=parsed;
   const before=(aliases?statedArrivalAlias:quotedArrival).exec(sourceView);
   if(gazeReadyClock&&!/如果|假如|或者|而不是|不要|无需|不用|别/u.test(clause)){
    const gaze=posedGaze.exec(clause);
    if(gaze)latestGaze=gazeCueActors[gaze[1]];
    const relation=quotedGazeOrder(clause,clauses[index+1]??'',latestGaze,faceClock);
    if(relation&&!dwellOnly(relation.quote))constraints.push(arrivalGroups?appendSynchronousFollowers(relation,clauses,index+(relation.quote===clause?1:2)):relation);
   }
   if(conditionalClause.test(clause))continue;
   if(stagedPhases&&index>0){
    const ordered=sequentialRelation(parsed,phaseActors(clauses[index-1]));
    if(ordered)constraints.push(ordered);
   }
   if(aliases){
    const gaze=namedGaze.exec(clause);
    if(gaze)gazeSubject=namedTracks[gaze[1]];
    const current=arrivalClause.exec(clause);
    if(gazeSubject&&['视线','目光','眼神'].includes(current?.[1])){
     const tail=clause.slice(current[0].length).trim()||clauses[index+1]||'';
     const follower=nextMove.exec(tail)?.[1];
     const moving=follower?namedTracks[follower]:headMoveSuffix.test(tail)?['head']:[];
     if(moving.length&&!dwellOnly(tail)&&!conditionalClause.test(tail)&&!gazeSubject.some(part=>moving.includes(part))&&
        !/回位|回正|待机|复位/u.test(tail)&&!(phaseClocks&&isReturnDirective(tail)))
      constraints.push({source:gazeSubject,follower:moving,quote:clause});
    }
   }
   if(!before&&implicitTrack&&index>0){
    const reached=reachedPreviousTrack.exec(clause);
    const prior=clauses[index-1];
    const name=leadingTrack.exec(prior)?.[1];
    if(reached&&name&&!dwellOnly(clause)&&!conditionalClause.test(prior)&&
       [...prior.matchAll(new RegExp(clauseTrackWords,'gu'))].length===1&&
       !/回位|回正|待机|复位/u.test(reached[2])&&!(phaseClocks&&isReturnDirective(clause))){
     const source=clauseTracks[name],follower=clauseTracks[reached[1]];
     if(!source.some(part=>follower.includes(part)))constraints.push({source,follower,quote:prior+'，'+clause});
    }
   }
   if(!before)continue;
   const inline=before[4].trim();
   const nextClause=clauses[index+1]||'';
   const next=inline||(stagedPhases?phaseActors(nextClause):nextClause);
   const after=(physicalLanes?namedArrivalFollower:aliases?arrivalFollowerAlias:quotedFollower).exec(next);
   const onArrival=arrivalGroups&&/^\s*一(?:抬|转|低|歪|看|移|伸|打开|展开|到)/u.test(before[2]);
   if(!after||dwellOnly(next)||conditionalClause.test(next)||(!before[3]&&!after[1]&&!after[3]&&!onArrival)||
      /回位|回正|待机|复位/u.test(after[4])||phaseClocks&&isReturnDirective(next))continue;
   const source=clauseTracks[before[1]],follower=clauseTracks[after[2]];
   if(source.some(part=>follower.includes(part)))continue;
   const relation={source,follower,quote:inline?clause:[clause,nextClause].join('，'),
    ...(recovered||stagedPhases&&(parsed!==clause||next!==nextClause&&!inline)?{completion_subject:'preceding_motion'}:{})};
   constraints.push(arrivalGroups?appendSynchronousFollowers(relation,clauses,index+(inline?1:2)):relation);
  }
 }
 return constraints;
}

function arrivalActions(stages,armDirections,deduplicate){
 const previous=new Map();
 return stages.flatMap((stage,index)=>Array.isArray(stage?.do)?stage.do.flatMap((action,ordinal)=>{
  if(!action||typeof action.part!=='string')return [];
  const track=lanes(action.part);
  const normalized=canonicalAction(action,'plan.stages.'+index+'.do.'+ordinal,[],armDirections);
  const key=JSON.stringify([normalized.motion,normalized.target,normalized.strength]);
  const position=normalized.target!==undefined&&['arm','head','gaze','eyelid','smile'].includes(normalized.motion);
  const repeated=deduplicate&&position&&normalized.seconds===undefined&&normalized.cycles===undefined&&track.every(part=>previous.get(part)===key);
  for(const part of track)previous.set(part,key);
  return repeated||explicitStandby(action)||action.motion==='gaze'&&action.target==='center'?[]:[{action,index,tracks:track}];
 }):[]);
}

function splitArrivalChain(stages,constraints,normalization,armDirections,deduplicate){
 const motions=arrivalActions(stages,armDirections,deduplicate);
 const chains=new Map();
 for(const relation of constraints.filter(r=>r.completion_subject&&!r.concurrent)){
  const match=tracks=>{
   const rows=motions.filter(row=>row.tracks.every(part=>tracks.includes(part)));
   return rows.length===1&&tracks.length===rows[0].tracks.length?rows[0]:null;
  };
  const before=match(relation.source),after=match(relation.follower);
  if(!before||!after||before.index!==after.index)continue;
  const links=chains.get(before.index)??[];
  if(!links.some(link=>link.before===before&&link.after===after))links.push({before,after,relation});
  chains.set(before.index,links);
 }
 return stages.flatMap((stage,index)=>{
  const links=chains.get(index);
  if(!links||links.length<2||!has(stage,['do','hold_s']))return [stage];
  const nodes=[...new Set(links.flatMap(({before,after})=>[before,after]))];
  if(nodes.length!==stage.do.length||links.length!==nodes.length-1||
     new Set(links.map(link=>link.before)).size!==links.length||
     new Set(links.map(link=>link.after)).size!==links.length)return [stage];
  let row=nodes.find(node=>!links.some(link=>link.after===node));
  const order=[];
  while(row&&!order.includes(row)){
   order.push(row);
   row=links.find(link=>link.before===row)?.after;
  }
  if(order.length!==nodes.length)return [stage];
  normalization.push({rule:'bailian-certified-arrival-chain-1',stage:index+1,
   sources:links.map(link=>link.relation.quote),semantic_change:false});
  return order.map((node,i)=>i===order.length-1?{...stage,do:[node.action]}:{do:[node.action]});
 });
}

function splitQuotedArrival(stages,constraints,normalization,ignoreLaterSources=false,{armDirections=false,deduplicate=false,returnOwners=[]}={}){
 for(const relation of constraints){
  const rows=arrivalActions(stages,armDirections,deduplicate);
  const terminal=stages.at(-1)?.do?.flatMap(action=>lanes(action.part))??[];
  const namedTerminal=relation.completion_subject==='gaze_before_face_turn'&&returnOwners.length>0&&
   terminal.length===returnOwners.length&&new Set(terminal).size===terminal.length&&
   terminal.every(part=>returnOwners.includes(part)&&rows.some(row=>row.index<stages.length-1&&row.tracks.includes(part)));
  const relevant=namedTerminal?rows.filter(row=>row.index<stages.length-1):rows;
  const follower=relevant.filter(row=>row.tracks.every(part=>relation.follower.includes(part)));
  const through=ignoreLaterSources&&follower.length?Math.max(...follower.map(row=>row.index)):Infinity;
  const source=relevant.filter(row=>row.index<=through&&row.tracks.every(part=>relation.source.includes(part)));
  const indexes=new Set([...source,...follower].map(row=>row.index));
  if(!source.length||!follower.length||indexes.size!==1)continue;
  const [index]=indexes,stage=stages[index];
  if(stage.do.length!==source.length+follower.length||stage.hold_s>0&&!relation.completion_subject||!has(stage,['do','hold_s']))continue;
  const covers=(rows,parts)=>parts.every(part=>rows.filter(row=>row.tracks.includes(part)).length===1);
  if(!covers(source,relation.source)||!covers(follower,relation.follower))continue;
  normalization.push({rule:'bailian-certified-arrival-order-1',stage:index+1,...relation,semantic_change:false});
  stages=[...stages.slice(0,index),{do:source.map(row=>row.action)},
   {...(relation.completion_subject?stage:{}),do:follower.map(row=>row.action)},...stages.slice(index+1)];
 }
 return stages;
}

function verifyQuotedArrival(schedule,constraints,requirements,text){
 for(const relation of constraints){
  const motions=relation.completion_subject?schedule.filter(row=>!row.returning):schedule;
  const from=motions.filter(row=>lanes(row.part).some(part=>relation.source.includes(part)));
  const to=motions.filter(row=>lanes(row.part).some(part=>relation.follower.includes(part)));
  if(relation.completion_subject){
   const covered=(rows,parts)=>parts.every(part=>rows.filter(row=>lanes(row.part).includes(part)).length===1);
   if(!covered(from,relation.source)||!covered(to,relation.follower))
    fail('plan.stages','Provide one identifiable motion for each part of the quoted arrival and follow-up.',relation);
   requirements.push({origin:'user_explicit',predicate:'before',parts:[...relation.source,...relation.follower],
    tasks:from.map(row=>row.name),other_tasks:to.map(row=>row.name),first_event:'arrival',
    ...(text.includes(relation.quote)?{quote:relation.quote}:{})});
  }
  if(relation.concurrent){
   const byTrack=relation.follower.map(part=>to.filter(row=>lanes(row.part).includes(part)));
   if(byTrack.every(rows=>rows.length===1)&&new Set(byTrack.map(([row])=>row.index)).size!==1)
    fail('plan.stages','Keep the quoted simultaneous actions in one common stage.',
     {...relation,actual_stages:byTrack.map(([row])=>row.index+1)});
  }
  if(new Set(from.map(row=>row.index)).size!==1||new Set(to.map(row=>row.index)).size!==1)continue;
  if(to[0].index<=from[0].index)
   fail('plan.stages.'+to[0].index,'Start the following movement only once the earlier part reaches the requested position.',
    {...relation,actual_source_stage:from[0].index+1,actual_following_stage:to[0].index+1});
 }
}

const explicitStandby=action=>['standby','return','reset'].includes(action.motion)&&action.target===undefined;

function sameStandby(part,action,targets,armDirections){
 if(explicitStandby(action))return true;
 if(part==='head'){
  const named=action.motion==='head'?action.target:action.motion;
  if(named==='center')return action.motion==='head'||action.target===undefined;
  if(action.motion!=='head'&&action.target!==undefined)return false;
  const previous=JSON.parse(targets.get('head/head')??'[]')[0];
  const from=headTargets[previous],back=headTargets[named];
  return !!from&&!!back&&from[0]===back[0]&&from[1]===-back[1];
 }
 if(bodyParts.includes(part)){
  const goal=action.motion==='arm'?action.target:action.target===undefined?action.motion:null;
  return goal==='standby'||!armDirections&&goal==='inward'||
   armDirections&&Object.hasOwn(armOpposites,goal)&&goal===armOpposites[targets.get(part+'/arm')];
 }
 return action.motion==='gaze'&&action.target==='center'||
  action.motion==='eyelid'&&action.target===1||action.motion==='smile'&&action.target===0;
}

const standbyWords='回位|回正|复位|摆正|回(?:到|至)?(?:平时的|原来的|默认的|原本的)?(?:待机|初始|起始|正前方|正中|中立|原位)';
const neutralDestination=/(?:[转摆放收看望移降抬落退])?回(?:到|至)?(?:机器人(?:自己|自身)?的|它自己的|原来的|原先的|最初的|默认的)?(?:面朝|面向|面对|平视)?(?:正前(?:方)?|正面|正中|中立|待机|原位|(?:初始|起始)(?:的)?(?:位置|姿势|姿态|朝向))/u;
const returnWord=/回到待机|回待机|回位|回正|复位|摆正/u;
const configuredStandby=/回(?:到|至)?(?:平时的|原来的|原先的|原本的|默认的)?(?:待机(?:位置|姿势|状态|角度)?|(?:初始|起始|默认)(?:位置|姿势|状态|角度))/u;
const standbyDestination=/(?:收|缩|放|降|恢复|还原)(?:回|到|至)(?:平时的|原来的|原先的|原本的|默认的)?(?:待机(?:位置|姿势|状态|角度)?|(?:初始|起始|默认)(?:位置|姿势|状态|角度))/u;
const gazeReturnLead=/^(?:再让|再把|再|然后|接着|随后|让|把|双眼|两眼|两只眼|左眼|右眼|眼睛|眼球|眼珠|眼神|视线|目光|同时|一起|同步|共同|开始|慢慢|缓缓)\s*/u;
const gazeStandby=/^(?:(?:[看望瞄])?回(?:到|至)?(?:正前方|正中|正面|中央|中间|中立|中|正)|收回(?:正前方|正中|中央|中间)|恢复(?:到|至)?(?:正前方|正中|中立))(?=$|\s|后|即可|就好|为止|结束|完成)/u;
function gazeNeutralReturn(clause){
 let rest=clause.trim(),prefix=gazeReturnLead.exec(rest);
 while(prefix){rest=rest.slice(prefix[0].length);prefix=gazeReturnLead.exec(rest);}
 return gazeStandby.test(rest)||/^(?:向|往|朝)(?:正前方?|正面|正中|中央|中立)\s*(?:[看望瞄]回(?:中|正)?|回(?:到)?(?:中|正)|收回)(?=$|\s|后|即可|就好|为止|结束|完成)/u.test(rest);
}
const frontStandby=/回(?:到|至)?(?:机器人自己的|原来的|默认的)?(?:正前方|正面|正中|中立)/u;
const headingStandby=/^(?:(?:头部|头|然后|随后|并|再|接着|最后|缓缓|慢慢|同时|一起|开始)\s*)*(?:转|摆)?回(?:到|至)?(?:面朝|面向|面对)?(?:机器人(?:自己)?的)?(?:正前方|正面|正中|中立姿势)(?:为止|即可|就好)?\s*$/u;
const negativeStandby=new RegExp('(?:不要|别|不许|禁止|不再|不用|不应)(?:再|自动)?(?:'+standbyWords+')','u');
const startPose=/^(?:(?:再|然后|随后|最后|接着|让|把|头部|头|左臂|右臂|双臂|两臂|左眼|右眼|双眼|两眼|视线|动作|都|同时|一起|缓缓|慢慢|开始)\s*)*(?<negative>不要|别|不许|无需|不用)?\s*(?:(?:落|放|降|抬|收|缩|转|摆|看)?回(?:到|至)?|恢复(?:至|到)?)(?:最初|起初|最开始|一开始|初始|起始|默认)(?:的)?(?:位置|姿态|姿势|朝向|状态|待机姿势)(?:为止|即可|就好)?\s*$/u;
const originalPoseReturn=new RegExp(startPose.source.replace('初始|起始|默认','初始|起始|默认|原先|原来|原本|动作开始前|动作前'),'u');
const reachedEnding=/(?:(?:就|仍|直接)?(?:在|停在|留在|保持在)(?:该|这|这个|此|当前位置的|到位的|当前的|现在的|刚到的)(?:位置|姿态|姿势|角度|朝向)(?:一直)?(?:直到|到|至)?(?:播放)?结束|保持(?:这个|该|当前的|到位的)?(?:位置|姿态|姿势|角度|朝向)(?:直到|到|至)(?:动作)?结束)\s*$/u;
const reachedEndingClause=clause=>reachedEnding.test(clause)&&!/(?:不要|别|不许|无需|不用).{0,10}(?:在|保持)/u.test(clause);
const briefGazeCenter=/^(?:(?:开始|缓缓|慢慢)\s*)*(?:看|望|瞄)?回(?:到|至)?(?:正前|中央)(?:为止|即可|就好)?\s*$/u;

function returnInstruction(text,{explicitFront=false,broadStandby=false,headFront=false,startPoseReturn=false,originalPose=false}={}){
 let last=null;
 const clauses=text?.split(/[。！？!?；;，,\n]/u)??[];
 for(const [index,clause] of clauses.entries()){
  const initial=startPoseReturn?(originalPose?originalPoseReturn:startPose).exec(clause.trim()):null;
  if(initial){last=initial.groups.negative?'hold':'standby';continue;}
  if(originalPose&&reachedEndingClause(clause)||negativeStandby.test(clause)||/(?:最后|结尾|末尾|结束[时后]?)(?:都|就|仍|要)?(?:保持(?:末态|姿势|最终姿势|当前位置)|停在[^，。；]{1,15})/u.test(clause))
   last='hold';
  else if((returnWord.test(clause)||configuredStandby.test(clause)||broadStandby&&standbyDestination.test(clause)||
    headFront&&headingStandby.test(clause.trim())||
    explicitFront&&frontStandby.test(clause)&&/(?:同时|一起|一块|共同)/u.test(clause)&&
     !/(?:回到|回至)[^，。]{0,16}(?:时的|结束时)/u.test(clause)&&
     new Set(clauses.slice(0,index).join(' ').match(/[左右]/gu)??[]).size<=1)&&
    !/[不别]|保持末态/u.test(clause))last='standby';
 }
 return last;
}

const simultaneousReturn=/(?:同时|一起|一同|一块|共同|同步|同一(?:时刻|时间|瞬间))(?:都|开始|缓缓|慢慢|再|向|朝|往|\s)*(?:[放收落降摆转看望移退]?回|复位|还原|归位|恢复)/u;
const returnSubjects={...clauseTracks,两只眼睛:eyeParts,双眼睛:eyeParts,眼睛:eyeParts,视线:eyeParts,目光:eyeParts,
 两个胳膊:bodyParts.slice(0,2),两只手臂:bodyParts.slice(0,2),左手臂:['left_arm'],右手臂:['right_arm']};
const returnSubjectWords=new RegExp(Object.keys(returnSubjects).sort((a,b)=>b.length-a.length).join('|'),'gu');

function isReturnDirective(clause){
 return simultaneousReturn.test(clause)||returnInstruction(clause,{
  explicitFront:true,broadStandby:true,headFront:true,startPoseReturn:true,originalPose:true
 })==='standby'||gazeNeutralReturn(clause);
}

const triggerBoundary=/(?:到位|就位|看定|看稳|转稳|停稳|定住|睁开|张开|眨完|点完|做完|回正|结束|完成|停留完|\d+(?:\.\d+)?\s*秒(?:钟)?)(?:了)?(?:的(?:那一刻|时刻))?(?:以后|之后|后|时)/gu;
const blinkOwnerBoundary=new RegExp('(?:眨完|眨好|重新睁开)(?:了)?(?=\\s*(?:就|才|再|让|把)*\\s*(?:'+clauseTrackWords+'))','gu');
const directBlinkReturn=new RegExp('^(?:等|等到|待)?(左眼|右眼|双眼|两眼|两只眼)(?:眨完|眨好|重新睁开)'+
 '(?:了)?(?:以后|之后|后|时)?\\s*(?:就|才|再|让|把)*\\s*(?='+clauseTrackWords+')','u');

function scopedReturn(text,tracks,returnParticipants=false,stagedTracks=false){
 for(const quote of text.split(/[。！？!?；;，,\n]/u).map(clause=>clause.trim()).reverse()){
  const match=simultaneousReturn.exec(quote);
  if(!match)continue;
  const subjects=quote.slice(0,match.index);
  if(/不要|不必|无需|不用|不应|禁止|或者|而非|而不是|别/u.test(subjects))continue;
  // A clock subject may be mentioned in the same clause as the bodies
  // returning. Only the subjects after the clock phrase own the return.
  const trigger=returnParticipants?[...subjects.matchAll(triggerBoundary),
   ...(stagedTracks?[...subjects.matchAll(blinkOwnerBoundary)]:[])].sort((a,b)=>a.index-b.index).at(-1):null;
  const owners=trigger?subjects.slice(trigger.index+trigger[0].length):subjects;
  const named=[...new Set([...owners.matchAll(returnSubjectWords)].flatMap(m=>returnSubjects[m[0]]))];
  const eyeChannels=stagedTracks?[
   /视线|目光|眼球/u.test(owners)?'gaze':null,
   /眼睑|眼皮/u.test(owners)?'eyelid':null,
   /笑眼/u.test(owners)?'smile':null
  ].filter(Boolean):[];
  const specificEye=eyeChannels.length>1&&[...owners.matchAll(/左眼|右眼/gu)].flatMap(m=>returnSubjects[m[0]]);
  const participating=specificEye?.length?
   [...new Set([...named.filter(part=>!eyeParts.includes(part)),...specificEye])]:
   named.length?named:eyeChannels.length?eyeParts:[...tracks];
  if(participating.length>=2||eyeChannels.length>1)
   return {quote,parts:participating,...(eyeChannels.length>1?{eyeChannels}:{})};
 }
 return null;
}

const eyeStandby={gaze:'center',eyelid:1,smile:0};

function stageReturnActions(actions,tracks,targets,path,normalization){
 return actions.flatMap((a,index)=>{
  if(!a||!explicitStandby(a)||!has(a,['part','motion','target','seconds']))return [a];
  const relevant=lanes(a.part);
  if(relevant.some(part=>!parts.includes(part)))return [a];
  const retained=relevant.every(part=>eyeParts.includes(part))?
   Object.entries(eyeStandby).flatMap(([motion,target])=>{
    const selected=relevant.filter(part=>(targets.get(part+'/'+motion)??target)!==target);
    return (selected.length===2?['eyes']:selected).map(part=>({...a,part,motion,target}));
   }):relevant.filter(part=>tracks.has(part)||a.seconds!==undefined).map(part=>({...a,part}));
  if(!retained.length&&a.seconds!==undefined)return [a];
  if(retained.length===1&&retained[0].part===a.part&&retained[0].motion===a.motion)return [a];
  normalization.push({rule:'bailian-stage-standby-active-lanes-1',path:path+'.do.'+index,before:a,after:retained,semantic_change:false});
  return retained;
 });
}

function matchesFinalReturn(stage,tracks,targets,ending,typedReturn,armDirections){
 if(!tracks.size)return false;
 const described=[];
 for(const a of stage.do){
  if(!has(a,['part','motion','target'])||!['arms','eyes',...parts].includes(a.part))return false;
  // Named reset actions already specify the configured standby. Infer
  // standby from an inverse direction only when the user requested it.
  if(ending!=='standby'&&!(typedReturn&&explicitStandby(a)))return false;
  const expanded=lanes(a.part);
  if(!expanded.every(part=>sameStandby(part,a,targets,armDirections)))return false;
  described.push(...expanded);
 }
 return new Set(described).size===described.length&&described.length===tracks.size&&described.every(part=>tracks.has(part));
}

const headActionWords={up:/抬(?:起)?头|仰头|头(?:部)?(?:朝|向|往)上(?:抬|仰)/gu,
 down:/低头|头(?:部)?(?:朝|向|往)下(?:低|压|俯)/gu,
 left:/(?:头(?:部)?(?:朝|向|往)左(?:转)?|(?:朝|向|往)左(?:侧)?转头)/gu,
 right:/(?:头(?:部)?(?:朝|向|往)右(?:转)?|(?:朝|向|往)右(?:侧)?转头)/gu};

function pendingHeadDirection(stage,schedule,text){
 return stage.do.some(action=>{
  const target=action.motion==='head'?action.target:action.motion;
  const words=action.part==='head'&&headActionWords[target];
  if(!words)return false;
  const requested=[...text.matchAll(words)].filter(match=>
   !/(?:不要|别|不许|无需|不用)(?:再)?\s*$/u.test(text.slice(Math.max(0,match.index-7),match.index)));
  const represented=schedule.filter(item=>item.part==='head'&&item.target===target);
  return requested.length>represented.length;
 });
}

function implicitGroupReturn(stage,tracks,text,ending){
 if(ending!=='standby'||tracks.size<2||!stage.do.length||/[仅只]|不要回|别回|保留末态|保持末态/u.test(text))return false;
 const clauses=text.split(/[。！？!?；;，,\n]/u).map(clause=>clause.trim()).filter(Boolean);
 const group=clauses.some(clause=>/^(?:然后|最后|随后|再|接着)?\s*(?:同时|一起|同步|共同)(?:开始)?(?:回位|回正|复位|回(?:到)?待机|回(?:到)?初始(?:姿势|位置)?)[。！!]*$/u.test(clause));
 if(!group)return false;
 const described=stage.do.flatMap(action=>
  has(action,['part','motion'])&&parts.concat('arms','eyes').includes(action.part)&&explicitStandby(action)?lanes(action.part):[null]);
 return described.length<tracks.size&&new Set(described).size===described.length&&described.every(part=>tracks.has(part));
}

function redundantCreativeReturn(stage,tracks,targets,measuredStage){
 if(!tracks.size||!stage.do.length)return false;
 const parts=stage.do.flatMap(action=>{
  const validSecondsField=action.seconds===undefined||validSeconds(action.seconds,.1,10);
  if(has(action,['part','motion','seconds'])&&['arms','eyes',...bodyParts,...eyeParts].includes(action.part)&&
     explicitStandby(action)&&validSecondsField)return lanes(action.part);
  if(measuredStage&&has(action,['part','motion','target','seconds'])&&action.motion==='gaze'&&action.target==='center'&&validSecondsField&&
     ['eyes',...eyeParts].includes(action.part)&&lanes(action.part).every(part=>targets.has(part+'/gaze')))return lanes(action.part);
  return [null];
 });
 return new Set(parts).size===parts.length&&parts.every(part=>tracks.has(part));
}

function holdBeforeReturn(text,seconds,configuredReturnHold,neutralGaze=false,frontReturn=false,scoped=false,arrivalDwell=false,broadStandby=false,gazeClauseDwell=false,timingDialect=0,reachedDwell=false){
 const pattern=scoped?
  /(?:保持|停顿|停留|留|停住|停|稍等|等|定住|维持)\s*(\d+(?:\.\d+)?)\s*秒\s*[，,。.\s]*(?:然后|再|随后|接着|之后|才)([^，,。！？!?；;\n]{0,60})/gu:
  /(?:保持|停留|停住|停|定住|维持)\s*(\d+(?:\.\d+)?)\s*秒\s*[，,。.\s]*(?:然后|再|随后|接着|之后|才)([^。！？!?；;\n]{0,60})/gu;
 const matches=pattern=>{
  let source=pattern.source;
  if(timingDialect>=2)source=source.replaceAll('秒','秒(?:钟)?');
  if(timingDialect===3)source=source.replace(/\(\?:保持\|/u,'(?:静止|稳住|保持|');
  if(timingDialect>=4)source=source.replace(/\(\?:保持\|([^)]*)\)/u,(_,verbs)=>
   '(?:'+[...new Set(['静止','稳住','定住','维持','保持',...verbs.split('|')])].join('|')+')');
  return text?.matchAll(source===pattern.source?pattern:new RegExp(source,pattern.flags))??[];
 };
 const dwell=[...matches(pattern)];
 if(arrivalDwell)dwell.push(...matches(/(?:停(?:住)?在|保持在|维持在)(?:刚才)?(?:打开|展开|张开|伸出|到位|抬起|转到|外侧)(?:的)?(?:位置|姿势|姿态|方向|地方)?\s*(\d+(?:\.\d+)?)\s*秒\s*(?:之后|以后|后)?\s*[，,、\s]*(?:然后|再|随后|接着|才)([^，,。！？!?；;\n]{1,50})/gu));
 const directReturn=/^(?:(?:开始|慢慢|缓缓)\s*)*(?:回位|回正|复位|(?:收|放|转|摆|缩|降)回(?:去)?|回去)(?:就好|即可|为止)?\s*$/u;
 if(timingDialect){
  const joined=matches(/(?:保持|停留|停顿|停住|稍等|停|留|等)\s*(\d+(?:\.\d+)?)\s*秒\s*[，,、\s]*(?:就|便|即|再|然后)\s*([^，,。！？!?；;\n]{1,50})/gu);
  for(const match of joined)if(directReturn.test(match[2])&&!dwell.some(row=>row.index===match.index))dwell.push(match);
 }
 if(arrivalDwell){
  const immediate=broadStandby?
   /到位(?:以后|之后|后)?\s*(?:保持|停顿|停留|停住|稍等|等|停)\s*(\d+(?:\.\d+)?)\s*秒\s*((?:(?:放|收|看|转|摆|退)?回|(?:收|缩|放|降|恢复|还原)(?:到|至))[^，,。！？!?；;\n]{0,35})/gu:
   /到位(?:以后|之后|后)?\s*(?:保持|停顿|停留|停住|稍等|等|停)\s*(\d+(?:\.\d+)?)\s*秒\s*((?:放|收|看|转|摆|退)?回[^，,。！？!?；;\n]{0,35})/gu;
  dwell.push(...matches(immediate));
 }
 if(gazeClauseDwell&&neutralGaze){
  const adjacent=matches(/(?:保持|停留|停顿|停住|稍等|停|留|等)\s*(\d+(?:\.\d+)?)\s*秒\s*[，,；;、\s]*([^，,。！？!?；;\n]{1,60})/gu);
  for(const match of adjacent)if(gazeNeutralReturn(match[2])&&!dwell.some(row=>row.index===match.index))dwell.push(match);
 }
 const fixed=dwell.flatMap(match=>{
  const leadingClause=text.slice(0,match.index).split(/[，,。！？!?；;\n]/u).at(-1);
  const scope=frontReturn?match[2].split(/[，,]/u)[0]:match[2];
  const rawQuote=frontReturn?match[0].slice(0,match[0].length-match[2].length)+scope:match[0];
  const initial=reachedDwell?startPose.exec(scope.trim()):null;
  const destination=returnWord.test(scope)||timingDialect&&directReturn.test(scope)||configuredReturnHold&&configuredStandby.test(scope)||broadStandby&&standbyDestination.test(scope)||
   neutralGaze&&(gazeClauseDwell&&gazeNeutralReturn(scope)||(scoped?/(?:回正|回(?:到|至)?(?:正前方|正中|正面)|(?:看|望|瞄)回(?:正前方|正中|正面))/u:
    /回(?:到|至)?(?:正前方|正中)/u).test(scope))||frontReturn&&frontStandby.test(scope)||
   initial&&!initial.groups.negative||reachedDwell&&neutralGaze&&briefGazeCenter.test(scope.trim());
  return destination&&!/[不别]|没有|无需|无须|毋须|禁止|或者|改成/u.test(leadingClause+rawQuote)?
   [{quote:rawQuote,value:Number(match[1])}]:[];
 });
 if(fixed.length!==1)return null;
 const [{quote,value}]=fixed;
 return value===seconds?quote:null;
}

function holdAfterGazeReturn(text,seconds){
 const dwell=/(?:回正|回(?:到|至)?(?:正前方|正中))(?:之后|以后|后)?[，,\s]*(?:再|并)?(?:保持|停留|停住|停|定住)\s*(\d+(?:\.\d+)?)\s*秒/gu;
 const matches=[...(text?.matchAll(dwell)??[])].filter(match=>{
  const before=text.slice(0,match.index).split(/[，,。！？!?；;\n]/u).at(-1);
  return !/[不别]|无需|无须|禁止|或者|改成/u.test(before);
 });
 return matches.length===1&&Number(matches[0][1])===seconds;
}

function quotedBlinkPause(text,seconds){
 const matches=[...text.matchAll(/(?:重新睁开|重新张开|再次睁开|睁开|张开)(?:以后|之后|后)?[，,、\s]*(?:再|先|稍微)?(?:保持|停顿|停留|停住|稍等|等|停)\s*(\d+(?:\.\d+)?)\s*秒(?:钟)?[，,、\s]*(?:再|随后|接着|然后)?(?:左臂|右臂|双臂|两臂|头部|头|双眼|左眼|右眼)?(?:才|再|开始|慢慢|缓缓)*(?:[转放收看望]?回|复位)/gu)];
 return matches.length===1&&Number(matches[0][1])===seconds?matches[0][0]:null;
}

const reopeningDelay=/(?:睁开|张开)(?:的(?:那一刻|时刻))?(?:以后|之后|后|时)?[，,、\s]*(?:先|再|就)?(?:停顿|停留|停住|暂停|保持|稍等|静等|静候|等待|等候|等|停)\s*(\d+(?:\.\d+)?)\s*秒(?:钟)?/gu;
const nextStandby=new RegExp('^[，,、\\s]*(?:(?:再|才|就|随后|接着|然后|请|让它|让|把|使|开始|慢慢|缓缓|同时|一起|'+
 clauseTrackWords+')\\s*)*(?:[转放收看望降落摆]?回|复位|归位)','u');

function bindableReopeningDelay(text,blinkPart){
 const matched=[...text.matchAll(reopeningDelay)];
 if(matched.length!==1)return null;
 const [span]=matched,seconds=Number(span[1]);
 if(!validSeconds(seconds,0,30)||seconds===0)return null;
 const head=text.slice(0,span.index).split(/[。！？!?；;，,\n]/u).at(-1);
 if(/不要|别|不必|无需|假如|如果|或者/u.test(head))return null;
 const subject=[...head.matchAll(returnSubjectWords)].at(-1)?.[0];
 if(subject&&!returnSubjects[subject].every(part=>lanes(blinkPart).includes(part)))return null;
 const tail=text.slice(span.index+span[0].length);
 const returning=nextStandby.exec(tail);
 if(!returning)return null;
 const times=require('./r15-independent-acceptance.cjs').literals(text)
  .filter(value=>value.unit==='seconds'&&value.value===seconds);
 if(times.length!==1)return null;
 return {seconds,quote:head+span[0]+returning[0]};
}

function addDwell(phase,seconds,path,requirements,schedule,blinkPause=false){
 if(blinkPause&&phase?.owner.eye?.kind==='blink'&&phase.timing&&!phase.hold){
  phase.hold=seconds;
  phase.timing.hold_s=seconds;
  for(const row of schedule.filter(row=>row.index===phase.index))row.hold=seconds;
  return phase.timing.anchor;
 }
 if(!phase||phase.owner.eye?.kind==='blink'||phase.hold)
  fail(path+'.hold_s','Put one hold on the preceding reached stage. For a hold after a blink or two authored holds on the same arrival, use the full draft interface.',
   {seconds,previous_hold:phase?.hold??null});
 const {owner,index}=phase;
 (owner.task??owner.eye).hold_s=seconds;
 requirements.push(requirement('hold',owner.part,owner.name,{value:seconds,unit:'seconds'}));
 for(const row of schedule.filter(row=>row.index===index))row.hold=seconds;
 phase.hold=seconds;
 return {task:owner.name,event:'hold_end'};
}

function sharedDwell(stage,path,normalization){
 const actions=stage.do??[];
 if(!actions.some(action=>Object.hasOwn(action??{},'hold_s')))return stage;
 const seconds=actions[0]?.hold_s;
 if(!validSeconds(seconds,0,30)||actions.some(action=>action?.hold_s!==seconds)||
    stage.hold_s!==undefined&&stage.hold_s!==seconds)
  fail(path+'.hold_s','Only a shared, equal hold can be moved to the stage. Different holds need separate stages.',stage);
 const move=actions.map(({hold_s,...action})=>action);
 const result={...stage,do:move,hold_s:seconds};
 normalization.push({rule:'bailian-stage-shared-dwell-1',path,seconds,parts:move.map(action=>action.part),semantic_change:false});
 return result;
}

const dwellKey=(part,motion)=>eyeParts.includes(part)||part==='eyes'?part+'/'+EyeExpression.lane(motion):part;
function authoredDwell(stage,path,normalization){
 const local=new Map(),actions=[];
 let shared=stage.hold_s;
 for(const row of stage.do??[]){
  if(!Object.hasOwn(row??{},'hold_s')){actions.push(row);continue;}
  const {hold_s:seconds,...action}=row;
  if(!validSeconds(seconds,0,30))fail(path+'.hold_s','A hold must be 0 to 30 seconds.',row);
  if(!Object.keys(action).length){
   if(shared!==undefined&&shared!==seconds)fail(path+'.hold_s','Conflicting stage holds.',stage);
   shared=seconds;
  }else{
   const key=dwellKey(action.part,action.motion);
   if(local.has(key))fail(path+'.hold_s','A track can specify only one hold in a stage.',row);
   local.set(key,seconds);
   actions.push(action);
  }
 }
 if(!local.size&&shared===stage.hold_s)return {stage,local};
 normalization.push({rule:'bailian-stage-action-dwell-1',path,shared_s:shared??0,local_s:Object.fromEntries(local)});
 return {stage:{...stage,do:actions,hold_s:shared},local};
}

function creativeStages(stages,normalization,rhythms,sequence,scene,typedScene,measuredStage,sceneEntry,returnProvenance,arrivalOrder){
 const direction=require('./r15-bailian-typed-target.cjs').eyeDirection;
 const gazeTarget=value=>{
  if(typeof value!=='string'||Object.hasOwn(DIRECTIONS,value))return value;
  const alias=['front','forward','neutral','straight'].includes(value)?'center':direction(value.replaceAll('_','-'));
  return Object.hasOwn(DIRECTIONS,alias)?alias:value;
 };
 const serial=rhythms?stages.flatMap((stage,index)=>{
  if(!has(stage,['do','hold_s','then'])||!Array.isArray(stage.do)||!stage.do.length||!Array.isArray(stage.then)||!stage.then.length)
   return [stage];
  const {then,...first}=stage;
  normalization.push({rule:'r15-quick-creative-serial-stages-1',stage:index+1,actions:then});
  const next=sequence&&then.every(item=>has(item,['do','hold_s'])&&Array.isArray(item.do)&&item.do.length)?then:[{do:then}];
  return [first,...next];
 }):stages;
 return serial.flatMap((stage,index)=>{
  if(!has(stage,['do','hold_s'])||!Array.isArray(stage.do))return [stage];
  const doList=stage.do.flatMap(action=>{
   if(!has(action,['part','motion','target','seconds','duration','strength','amplitude','intensity','cycles','gaze','eyelid','smile']))return [action];
   if(action.part==='mouth'){
    normalization.push({rule:'r15-quick-creative-unsupported-decoration-1',stage:index+1,action});
    return [];
   }
   const repaired={...action};
   if(scene&&action.part==='eyelid'&&action.motion==='blink')repaired.part='eyes';
   if(scene&&action.part==='head'&&action.motion==='center'&&
      (action.target===undefined||action.target==='center')){
    repaired.motion='head';
    repaired.target='center';
   }
   if(['eyelid','smile'].includes(action.part)&&
      (action.motion===undefined||action.motion===action.part||returnProvenance&&action.part==='smile'&&action.motion==='activate')&&validSeconds(action.target,0,1)){
    repaired.part='eyes';repaired.motion=action.part;
    normalization.push({rule:'r15-quick-creative-eye-kind-1',stage:index+1,before:action,after:{...repaired}});
   }
   if(validSeconds(repaired.duration,.1,10)&&(repaired.seconds===undefined||repaired.seconds===repaired.duration)){
    repaired.seconds=repaired.duration;
    delete repaired.duration;
   }
   if(repaired.part==='head'&&validSeconds(repaired.intensity,.05,1)&&
      (repaired.strength===undefined||repaired.strength===repaired.intensity)){
    repaired.strength=repaired.intensity;
    delete repaired.intensity;
   }
   if(['left_arm','right_arm','arms'].includes(repaired.part)&&validSeconds(repaired.intensity,.05,1)&&
      (repaired.amplitude===undefined||repaired.amplitude===repaired.intensity)){
    repaired.amplitude=repaired.intensity;
    delete repaired.intensity;
   }
   if(validSeconds(repaired.amplitude,.05,1)){
    if(repaired.part==='head'&&(repaired.strength===undefined||repaired.strength===repaired.amplitude)){
     repaired.strength=repaired.amplitude;
     delete repaired.amplitude;
    }else if(['left_arm','right_arm','arms'].includes(repaired.part)&&repaired.strength===undefined){
     delete repaired.amplitude;
    }
   }
   if(rhythms&&['arms','left_arm','right_arm'].includes(repaired.part)&&armDirection(repaired.motion,true)&&validSeconds(repaired.target,.05,1))
    delete repaired.target;
   if(typedScene&&repaired.part==='head'&&(Object.hasOwn(headTargets,repaired.motion)||arrivalOrder&&Object.hasOwn(headRhythms,repaired.motion))&&
      validSeconds(repaired.target,.05,1)&&(repaired.strength===undefined||repaired.strength===repaired.target)){
    repaired.strength=repaired.target;
    delete repaired.target;
   }
   if(repaired.motion==='gaze'){
    if(typeof repaired.target==='string')repaired.target=gazeTarget(repaired.target);
    const alias=gazeTarget(repaired.gaze);
    if(Object.hasOwn(DIRECTIONS,alias)&&(repaired.target===undefined||repaired.target===alias)){
     repaired.target=alias;
     delete repaired.gaze;
    }
   }
   if(['eyelid','smile'].includes(repaired.motion)&&validSeconds(repaired[repaired.motion],0,1)&&
      (repaired.target===undefined||repaired.target===repaired[repaired.motion])){
    repaired.target=repaired[repaired.motion];
    delete repaired[repaired.motion];
   }
   if(rhythms&&repaired.motion==='blink'&&Number.isInteger(repaired.target)&&repaired.target>=1&&repaired.target<=12&&
      (repaired.cycles===undefined||repaired.cycles===repaired.target)){
    repaired.cycles=repaired.target;
    delete repaired.target;
   }
   if(Object.keys(repaired).some(key=>repaired[key]!==action[key])||Object.keys(repaired).length!==Object.keys(action).length)
    normalization.push({rule:'r15-quick-creative-stage-fields-1',stage:index+1,before:action,after:repaired});
   return repaired.part==='arms'&&(repaired.motion==='relax'||sceneEntry&&explicitStandby(repaired))&&repaired.target===undefined?
    ['left_arm','right_arm'].map(part=>({...repaired,part})):[repaired];
  });
  if(stage.do.length&&!doList.length)return [];
  const mixedClock=rhythms&&doList.some(action=>action?.part==='head'&&Object.hasOwn(headRhythms,action.motion));
  const lids=doList.filter(action=>action?.motion==='eyelid'&&eyeParts.concat('eyes').includes(action.part));
  const colliding=doList.filter(action=>action?.motion==='blink'&&eyeParts.concat('eyes').includes(action.part)&&
   (mixedClock||lids.some(lid=>lanes(action.part).some(part=>lanes(lid.part).includes(part)))));
  if(colliding.length!==1)return measuredStage?separateCreativeTracks(stage,doList,index,normalization):[{...stage,do:doList}];
  const [blink]=colliding;
  normalization.push({rule:'r15-quick-creative-blink-before-lid-1',stage:index+1,blink,
   reason:mixedClock?'Run the blink first so stretching the body rhythm cannot overlap the next stage.':
    'The two effects use the same eyelid curve; keep both and run the blink first.'});
  const remaining=doList.filter(action=>action!==blink);
  return [{do:[blink]},...(measuredStage?separateCreativeTracks(stage,remaining,index,normalization):[{...stage,do:remaining}])];
 });
}

function separateCreativeTracks(stage,actions,index,normalization){
 const groups=[],usage=new Map();
 for(const action of actions){
  const tracks=lanes(action?.part).map(part=>eyeParts.includes(part)?part+'/'+EyeExpression.lane(action.motion):part);
  const group=Math.max(0,...tracks.map(track=>usage.get(track)??0));
  (groups[group]??=[]).push(action);
  for(const track of tracks)usage.set(track,group+1);
 }
 if(groups.length<2)return [{...stage,do:actions}];
 normalization.push({rule:'bailian-serialize-creative-overlap-1',stage:index+1,authored:actions,groups,
  reason:'Different movements of the same freely designed track are performed in order.'});
 return groups.map((doList,i)=>i===groups.length-1?{...stage,do:doList}:{do:doList});
}

function groupCreativeArms(stage,normalization){
 const rows=stage.do??[],arms=rows.filter(a=>['left_arm','right_arm'].includes(a?.part));
 if(arms.length!==2||arms[0].part===arms[1].part)return stage;
 const [{part:first,...a},{part:second,...b}]=arms;
 if(!armDirection(a.motion==='arm'?a.target:a.motion,true)||!require('node:util').isDeepStrictEqual(a,b))return stage;
 const group={...a,part:'arms'};
 normalization.push({rule:'bailian-shared-creative-arm-target-1',parts:[first,second],authored:arms,group,semantic_change:false});
 return {...stage,do:rows.flatMap(row=>row===arms[0]?[group]:row===arms[1]?[]:[row])};
}

function groupIdenticalEyeActions(stage,index,normalization){
 if(!Array.isArray(stage?.do))return stage;
 const merged=new Map(),removed=new Set(),pairedRight=new Set();
 for(const [i,left] of stage.do.entries()){
  if(left?.part!=='left_eye')continue;
  const {part,...action}=left;
  const matches=stage.do.flatMap((right,i)=>{
   if(right?.part!=='right_eye'||pairedRight.has(i))return [];
   const {part,...candidate}=right;
   return require('node:util').isDeepStrictEqual(action,candidate)?[i]:[];
  });
  if(matches.length!==1)continue;
  const [other]=matches;
  pairedRight.add(other);
  merged.set(Math.min(i,other),{...action,part:'eyes'});
  removed.add(Math.max(i,other));
 }
 if(!merged.size)return stage;
 const actions=stage.do.flatMap((action,i)=>removed.has(i)?[]:[merged.get(i)||action]);
 normalization.push({rule:'bailian-stage-shared-eye-action-1',stage:index+1,before:stage.do,after:actions,semantic_change:false});
 return {...stage,do:actions};
}

function normalizeEyeActions(stage,index,normalization){
 if(!Array.isArray(stage?.do))return stage;
 const actions=stage.do.map((action,ordinal)=>{
  if(!has(action,['part','motion','target','seconds']))return action;
  const {part,motion,target}=action;
  let next;
  if(['eyes',...eyeParts].includes(part)&&['wide','wide_open'].includes(motion)&&[undefined,1].includes(target))
   next={...action,motion:'eyelid',target:1};
  if(validSeconds(target,0,1)&&(part==='eyelid'&&['eyelid','open','close'].includes(motion)||
     part==='smile'&&['smile','activate','open'].includes(motion)))
   next={...action,part:'eyes',motion:part};
  if(!next)return action;
  normalization.push({rule:next.part===part?'bailian-stage-open-eye-alias-1':'bailian-stage-eye-kind-alias-1',
   path:'plan.stages.'+index+'.do.'+ordinal,before:action,after:next,semantic_change:false});
  return next;
 });
 return {...stage,do:actions};
}

const forwardPitch=['forward','lean_forward','tilt_forward'];
function canonicalHeadPitch(actions,path,normalization){
 return actions.map((row,i)=>{
  if(row?.part!=='head'||!has(row,['part','target','motion','seconds','strength']))return row;
  const alias=row.motion==='head'?row.target:row.motion;
  if(!forwardPitch.includes(alias)||
     row.motion!=='head'&&![undefined,alias,'slight','gentle'].includes(row.target))return row;
  const next={...row,motion:'head',target:'down',
   ...(row.strength===undefined&&['slight','gentle'].includes(row.target)?{strength:.16}:{})};
  normalization.push({rule:'bailian-head-forward-pitch-1',path:path+'.do.'+i,before:row,after:next,semantic_change:false});
  return next;
 });
}

function coordinatedHead(authored,path,normalization,armDirections){
 const actions=canonicalHeadPitch(authored,path,normalization);
 const head=actions.filter(row=>row?.part==='head');
 if(head.length<2)return actions;
 const headAuthored=authored.filter(row=>row?.part==='head');
 const rows=head.map((action,index)=>canonicalAction(action,path+'.head.'+index,[],armDirections));
 if(rows.some(row=>row.motion!=='head'||!Object.hasOwn(headTargets,row.target)||
    !has(row,['part','motion','target','seconds','strength'])))return actions;
 const axes=rows.map(row=>{
  const [channel,sign,measuredAxis,measuredSign]=headTargets[row.target],seconds=row.seconds??.55,strength=row.strength??.28;
  if(!validSeconds(seconds,.15,10)||!validSeconds(strength,.05,1))
   fail(path+'.do','Each simultaneous head axis needs 0.15 to 10 seconds and strength 0.05 to 1.',row);
  return {channel,measuredAxis,measuredSign,seconds,value:sign*strength};
 });
 const grouped=new Map();
 for(const [i,axis] of axes.entries()){
  const prior=grouped.get(axis.channel);
  if(prior){
   const original=headAuthored[i],earlier=prior.authored;
   const aliases=(original!==head[i]||prior.alias)&&rows[i].target===prior.target;
   if(!aliases||axis.value!==prior.axis.value)
    fail(path+'.do','One head axis cannot move toward two targets at the same time. Use sequential stages.',headAuthored);
   const seconds=Math.max(axis.seconds,prior.axis.seconds);
   prior.axis={...prior.axis,seconds};
   normalization.push({rule:'bailian-coalesce-forward-pitch-1',path,authored:[earlier,original],target:prior.target,seconds,semantic_change:false});
  }else grouped.set(axis.channel,{axis,target:rows[i].target,authored:headAuthored[i],alias:headAuthored[i]!==head[i]});
 }
 const distinct=[...grouped.values()];
 const combined=distinct.length===1?{part:'head',motion:'head',target:distinct[0].target,seconds:distinct[0].axis.seconds,strength:Math.abs(distinct[0].axis.value)}:
  {part:'head',motion:'head',target:Object.fromEntries(distinct.map(({axis,target})=>[axis.channel,target])),[stagedHeadAxes]:distinct.map(row=>row.axis)};
 normalization.push({rule:'bailian-staged-coordinated-head-1',path,authored:headAuthored,axes:distinct.map(row=>row.axis),semantic_change:false});
 return actions.flatMap(row=>row===head[0]?[combined]:head.includes(row)?[]:[row]);
}

function hasExplicitPauseOrSync(text){
 return (text??'').split(/[，,。；;！？!?]/u).some(clause=>
  !/^(?:左臂|右臂|双臂|两条胳膊|两个手臂)(?:全程)?(?:都)?保持(?:静止|待机|不动)$/u.test(clause.trim())&&
  /(?:停|保持|定住|等待|同时|一起|同步|[0-9０-９].{0,4}秒)/u.test(clause));
}

function expand(raw,normalization,text,{typedReturn=false,configuredReturnHold=false,coalesceSharedHold=false,
 neutralGazeHold=false,armDirections=false,coalesceFinalGaze=false,blinkTerminalDwell=false,terminalDwellAlias=false,frontReturn=false,scopedReturnDwell=false,clauseOrder:checkClauses=false,explicitFront=false,arrivalDwell=false,broadStandby=false,gazeClauseDwell=false,
 headFrontReturn=false,quickFlex=false,rhythms=false,sequence=false,scene=false,typedScene=false,measuredStage=false,sceneEntry=false,returnProvenance=false,arrivalOrder=false,reservedChoice=false,sceneBudget=false,eyeOpeningAlias=false,scenePause=false,sceneStillness=false,actionDwell=false,armDwell=false,startPoseReturn=false,proposalExecution=false,reachedDwell=false,dashengStage=false,dashengGaze=false,originalPose=false,stageClock=false,scopedStageReturn=false,arrivalAliases=false,stageReturnLanes=false,stageBlinkPause=false,stagePauseBinding=false,reopeningClock=false,phaseClocks=false,gazeReadyClock=false,exactStageBoundaries=false,returnParticipants=false,arrivalGroups=false,pairedArrival=false,completionSubject=false,faceClock=false,sourceMotion=false,separateTimedHold=false,completedMotion=false,stagedTracks=false,stagedPhases=false,clarified=null,eventDwellPolicy=null,arrivalRelations=[]}={}){
 const {plan}=raw;
 if(!has(raw,['action','task_relation','plan'])||!has(plan,['operation','stages','end'])||
    !Array.isArray(plan.stages)||!plan.stages.length||plan.stages.length>12||![undefined,'standby'].includes(plan.end))
  fail('plan','Use a staged new action with 1 to 12 stages. Other operations use the full draft interface.',plan);
 const dialogue=require('./r15-bailian-dialogue.cjs');
 const approved=proposalExecution&&dialogue.approvesProposal(text);
 const approvedEyes=approved?dialogue.proposalEyeRequirement(text):null;
 const blinks=approvedEyes?plan.stages.flatMap(stage=>Array.isArray(stage?.do)?stage.do.filter(a=>a?.motion==='blink'):[]):[];
 const both=blinks.length===1&&blinks[0].part==='eyes'&&(blinks[0].cycles??1)===approvedEyes.cycles?blinks[0]:null;
 const authoredPlan=both?plan.stages.map(stage=>Array.isArray(stage?.do)?{...stage,do:stage.do.map(action=>
  action===both?{...action,part:approvedEyes.side+'_eye'}:action)}:stage):plan.stages;
 if(both)normalization.push({rule:'bailian-approved-explicit-blink-side-1',from:'eyes',to:approvedEyes.side+'_eye',
  quote:approvedEyes.quote,open_quote:approvedEyes.open_quote,semantic_change:false});
 const source=require('./r15-source-motion.cjs'),scopedHold=sourceMotion&&source.heldHead(text);
 const staged=sourceMotion?source.staged({...plan,stages:authoredPlan},text,normalization):authoredPlan;
 const terminal=staged.at(-1)?.do;
 const headFront=!!(headFrontReturn&&terminal?.length===1&&terminal[0]?.part==='head');
 const explicitEnding=typedReturn?returnInstruction(text,{explicitFront,broadStandby,headFront,startPoseReturn,originalPose}):null;
 const explicitArrivals=arrivalRelations.filter(relation=>!relation.returning);
 const freelyDesigned=quickFlex&&!clarified&&!explicitArrivals.length?require('./r15-open-expression.cjs').flexibleGoal(text,{
  rhythms,sequence,scene,typedScene,sceneEntry,actionRequest:returnProvenance,directQuestion:arrivalOrder,sceneBudget}):null;
 const previousConstraints=arrivalOrder&&!freelyDesigned?quotedArrivalOrder(text,scopedStageReturn,arrivalAliases,stageReturnLanes,phaseClocks,gazeReadyClock,arrivalGroups,pairedArrival,completionSubject,faceClock,separateTimedHold,completedMotion,stagedPhases):[];
 const constraints=[...explicitArrivals,...previousConstraints.filter(old=>!explicitArrivals.some(relation=>
  old.source.join()===relation.source.join()&&old.follower.join()===relation.follower.join()))];
 const authored=sceneBudget?staged.map((stage,i)=>groupIdenticalEyeActions(
  eyeOpeningAlias?normalizeEyeActions(stage,i,normalization):stage,i,normalization)):staged;
 const resolved=stagedPhases&&!freelyDesigned?splitArrivalChain(authored,constraints,normalization,armDirections,arrivalAliases):authored;
 const sceneStages=freelyDesigned?creativeStages(resolved,normalization,rhythms,sequence,scene,typedScene,measuredStage,sceneEntry,returnProvenance,arrivalOrder):
  splitQuotedArrival(resolved,constraints,normalization,scopedStageReturn,{armDirections,deduplicate:arrivalAliases,returnOwners:faceClock?scopedReturn(text,new Set(),true)?.parts:[]});
 const calibratedStages=dashengStage&&!freelyDesigned?standardNodStages(sceneStages,text,normalization,dashengGaze):sceneStages;
 const stages=stageClock?bindNodTotal(calibratedStages,text,normalization):calibratedStages;
 const profile=dashengStage?{defaults:Dasheng.headDefaults,seconds:require('./r15-independent-acceptance.cjs').literals(text)
  .filter(value=>value.unit==='seconds').map(value=>value.value)}:null;
 const timingDialect=reservedChoice?4:arrivalOrder?3:sceneEntry?2:typedScene?1:0;
 const holdQuote=!scopedHold&&originalPose&&explicitEnding==='hold'&&text.split(/[。！？!?；;，,\n]/u).findLast(reachedEndingClause);
 if(explicitEnding==='hold'&&!holdQuote&&!scopedHold)
  fail('plan.end','Keep the requested final posture via the full draft interface. A staged draft ends at configured standby.','hold');
 const requestedCenter=scopedStageReturn&&text.split(/[。！？!?；;，,\n]/u).some(clause=>
  !conditionalClause.test(clause)&&(exactStageBoundaries?neutralDestination:/(?:转|看|望)回(?:到)?(?:正前(?:方)?|正中|中立|原位)/u).test(clause));
 const ending=requestedCenter||explicitEnding==='standby'||text?.split(/[。！？!?；;，,\n]/u).some(clause=>
  !/[不别]|保持末态/u.test(clause)&&returnWord.test(clause))?'standby':null;
 const tasks=[],eyes=[],requirements=[],needsReturn=new Set(),targets=new Map(),schedule=[],authoredReturns=[];
 const requestedReturn=stagedTracks&&returnParticipants?scopedReturn(text,new Set(),true):null;
 const blinkReturns=directBlinkReturn.exec(requestedReturn?.quote??'');
 const blinkTracks=blinkReturns?namedTracks[blinkReturns[1]]:null;
 const centerLocks=dashengGaze?centeredGaze(text):[];
 for(const {quote,part} of centerLocks)
  for(const axis of ['x','y'])requirements.push({origin:'user_explicit',predicate:'stationary',parts:[part],axis,scope:{kind:'all'},quote});

 const dwell=Dwell.supports(eventDwellPolicy)?Dwell.source(text,eventDwellPolicy):null;
 const arrivalDwellSource=dwell?.before.length===1&&!dwell.unknown.length&&
  (eventDwellPolicy!==Dwell.POLICY||dwell.before[0].returnsNext)?dwell.before[0]:null;
 const returnedDwellSource=dwell?.after.length===1&&!dwell.unknown.length?dwell.after[0]:null;
 let previous=null,previousPhase=null,initialPause=0;
 for(const [i,rawStage] of stages.entries()){
  const path='plan.stages.'+i;
  if(!has(rawStage,['do','hold_s'])||rawStage.do!==undefined&&(!Array.isArray(rawStage.do)||rawStage.do.length>5))
   fail(path,'A moving stage takes up to five actions in do; a standalone hold follows a reached stage.',rawStage);
  const groupArms=Boolean(freelyDesigned&&sceneEntry);
  const authoredStage=armDwell&&groupArms?groupCreativeArms(rawStage,normalization):rawStage;
  const {stage,local}=actionDwell&&freelyDesigned?authoredDwell(authoredStage,path,normalization):
   {stage:coalesceSharedHold?sharedDwell(rawStage,path,normalization):rawStage,local:new Map()};
  const authoredActions=(!armDwell&&groupArms?groupCreativeArms(stage,normalization):stage).do??[];
  const terminalBodyReturn=proposalExecution&&!ending&&i===stages.length-1&&authoredActions.some(a=>
   a&&['arms',...bodyParts].includes(a.part)&&explicitStandby(a)&&a.seconds!==undefined&&lanes(a.part).every(part=>needsReturn.has(part)));
  const positioned=terminalBodyReturn?authoredActions.flatMap(a=>a?.part==='arms'&&explicitStandby(a)?
   lanes(a.part).map(part=>({...a,part})):a):authoredActions;
  const stageActions=scopedStageReturn?positioned.flatMap(a=>a?.part==='arms'&&explicitStandby(a)?
   lanes(a.part).map(part=>({...a,part})):a?.part==='head'&&a.motion==='head'&&a.target==='center'?
   [{...a,motion:'return',target:undefined}]:[a]):positioned;
  let actions=proposalExecution?coordinatedHead(stageActions,path,normalization,armDirections):stageActions;
  if(stageReturnLanes)actions=stageReturnActions(actions,needsReturn,targets,path,normalization);
  if(centerLocks.length)verifyCenteredGaze(actions,centerLocks,path);
  if(holdQuote&&actions.some(explicitStandby))
   fail(path+'.do','Keep the reached pose requested at playback end; do not add a return action',holdQuote);
  let hold=stage.hold_s??0;
  if(hold>0&&blinkTracks&&actions.length===1&&actions[0].motion==='blink'&&
     lanes(actions[0].part).length===blinkTracks.length&&lanes(actions[0].part).every(part=>blinkTracks.includes(part))&&
     stages.slice(i+1).every(next=>!next.hold_s&&next.do?.length&&next.do.every(explicitStandby))){
   normalization.push({rule:'bailian-bind-immediate-blink-return-1',path,quote:requestedReturn.quote,before:hold,after:0});
   hold=0;
  }
  if(stageReturnLanes&&stageActions.length&&!actions.length&&!hold)continue;
  if(!validSeconds(hold,0,30))fail(path+'.hold_s','Hold must be 0 to 30 seconds',hold);
  if(returnedDwellSource&&i===stages.length-1&&!authoredActions.length&&hold){
   if(returnedDwellSource.seconds!==null&&hold!==returnedDwellSource.seconds)
    fail(path+'.hold_s','Keep the seconds specified after return completion.',
     {quote:returnedDwellSource.quote,required_s:returnedDwellSource.seconds,actual_s:hold});
   if(returnedDwellSource.seconds===null)
    normalization.push({rule:'staged-post-return-dwell-choice-1',path,seconds:hold});
   continue;
  }
  const last=actions.length&&i===stages.length-1;
  const centeredGaze=last&&neutralGazeHold&&hold&&actions.every(action=>action?.motion==='gaze'&&action.target==='center'&&
   lanes(action.part).every(part=>eyeParts.includes(part)&&targets.has(part+'/gaze')&&targets.get(part+'/gaze')!=='center'&&
    !targets.has(part+'/eyelid')&&!targets.has(part+'/smile')));
  const gazeHoldSource=centeredGaze?holdBeforeReturn(text,hold,configuredReturnHold,true,false,scopedReturnDwell,arrivalDwell,broadStandby,gazeClauseDwell,timingDialect,reachedDwell):null;
  const authoredGazeHold=centeredGaze&&!gazeHoldSource&&holdAfterGazeReturn(text,hold);
  const finalGazeOnly=coalesceFinalGaze&&last&&!hold&&needsReturn.size===eyeParts.length&&
   eyeParts.every(part=>needsReturn.has(part))&&
   actions.every(action=>action?.motion==='gaze'&&action.target==='center'&&lanes(action.part).every(part=>
    targets.has(part+'/gaze')&&!targets.has(part+'/eyelid')&&!targets.has(part+'/smile')));
  const returnDestination=gazeHoldSource||finalGazeOnly?'standby':authoredGazeHold?null:ending;
  const sharedEnd=scopedStageReturn&&last?scopedReturn(text,needsReturn,returnParticipants):null;
  if(completionSubject&&sharedEnd&&!hold&&!sharedEnd.parts.some(part=>!needsReturn.has(part))){
   const subjects=actions.flatMap(a=>lanes(a.part));
   const named=subjects.length===sharedEnd.parts.length&&new Set(subjects).size===subjects.length&&
    subjects.every(part=>sharedEnd.parts.includes(part));
   if(named&&actions.every(a=>has(a,['part','motion','target','seconds'])&&lanes(a.part).every(part=>sameStandby(part,a,targets,armDirections)))){
    const before=actions;
    actions=actions.map(a=>lanes(a.part).every(part=>bodyParts.includes(part))?
     {...a,motion:'return',target:undefined}:a);
    if(actions.some((a,index)=>a.motion!==before[index].motion))
     normalization.push({rule:'bailian-named-return-destination-1',path,quote:sharedEnd.quote,before,after:actions,semantic_change:false});
   }
  }
  const endStage=scopedStageReturn?{...stage,do:actions}:stage;
  const scopedReset=sharedEnd&&sharedEnd.parts.length===needsReturn.size&&sharedEnd.parts.every(part=>needsReturn.has(part))&&
   actions.every(a=>explicitStandby(a)&&a.seconds===undefined&&lanes(a.part).every(part=>needsReturn.has(part))||
    a?.motion==='gaze'&&a.target==='center'&&a.seconds===undefined&&lanes(a.part).every(part=>needsReturn.has(part)));
  const missingReset=last&&quickFlex&&(scopedStageReturn?scopedReset:implicitGroupReturn(stage,needsReturn,text,ending));
  if(last&&freelyDesigned&&!terminalBodyReturn&&rhythms&&!(dwell?.hasPause&&hold)&&
     redundantCreativeReturn(stage,needsReturn,targets,measuredStage)){
   normalization.push({rule:'r15-quick-creative-default-return-1',path,authored:stage,parts:[...needsReturn]});
   continue;
  }
  const inferredReturn=last&&(!scopedStageReturn||actions.every(a=>a.seconds===undefined))&&
   matchesFinalReturn(endStage,needsReturn,targets,returnDestination,typedReturn,armDirections)&&
   (!originalPose||!pendingHeadDirection(stage,schedule,text));
  const terminalReturn=last&&(missingReset||inferredReturn||centeredGaze||actions.length&&
   actions.every(a=>lanes(a.part).every(part=>sameStandby(part,a,targets,armDirections))));
  if(dwell&&terminalReturn){
   if(arrivalDwellSource){
    const before=arrivalDwellSource.seconds;
    if(hold&&returnedDwellSource?.seconds!==null&&!([before,returnedDwellSource?.seconds].includes(hold))||
       previousPhase?.hold&&previousPhase.hold!==before)
     fail(path+'.hold_s','Keep the source dwell on the reached pose before the actual return.',
      {quote:arrivalDwellSource.quote,required_s:before,previous_hold:previousPhase?.hold??null,return_hold:hold});
    if(!previousPhase?.hold){
     previous=addDwell(previousPhase,before,path,requirements,schedule,stagePauseBinding);
     if(previousPhase.timing)Object.assign(previousPhase.timing,{anchor:previous,hold_s:before});
    }
    normalization.push({rule:'source-explicit-arrival-dwell-1',path,quote:arrivalDwellSource.quote,
     task:previousPhase.owner.name,seconds:before});
    hold=0;
   }else if(hold&&returnedDwellSource){
    if(returnedDwellSource.seconds!==null&&hold!==returnedDwellSource.seconds)
     fail(path+'.hold_s','Keep the source pause after actual return completion.',
      {quote:returnedDwellSource.quote,required_s:returnedDwellSource.seconds,actual_s:hold});
    if(returnedDwellSource.seconds===null)
     normalization.push({rule:'staged-post-return-dwell-choice-1',path,seconds:hold});
    hold=0;
   }else if(hold&&!dwell.hasPause){
    normalization.push({rule:'drop-unrequested-terminal-return-dwell-1',path,before:hold,after:0,event:'return_end'});
    hold=0;
   }
  }else if(dwell&&i===stages.length-1&&authoredActions.length){
   if(arrivalDwellSource){
    if(hold&&hold!==arrivalDwellSource.seconds&&hold!==returnedDwellSource?.seconds)
     fail(path+'.hold_s','Use the source duration at the reached pose.',
      {quote:arrivalDwellSource.quote,required_s:arrivalDwellSource.seconds,actual_s:hold});
    hold=arrivalDwellSource.seconds;
   }else if(returnedDwellSource&&hold===returnedDwellSource.seconds)hold=0;
  }
  const blinkBeforeReturn=stagePauseBinding&&last&&previousPhase?.owner.eye?.kind==='blink'&&(inferredReturn||missingReset);
  const reopened=blinkBeforeReturn&&reopeningClock?bindableReopeningDelay(text,previousPhase.owner.part):null;
  const legacyPause=blinkBeforeReturn&&!reopeningClock&&hold?quotedBlinkPause(text,hold):null;
  if(reopened||legacyPause){
   const {seconds,quote}=reopened??{seconds:hold,quote:legacyPause};
   if(hold&&hold!==seconds||previousPhase.hold&&previousPhase.hold!==seconds)
    fail(path+'.hold_s','Keep the stated pause between the actual reopening and the next return.',
     {quote,expected:seconds,after_blink:previousPhase.hold,on_return:hold});
   if(!previousPhase.hold)previous=addDwell(previousPhase,seconds,path,requirements,schedule,true);
   normalization.push({rule:'bailian-bind-reopened-pause-before-return-1',path,quote,seconds,semantic_change:false});
   hold=0;
  }
  if(scopedStageReturn&&inferredReturn&&!sharedEnd&&!hold){
   // Retain the stage boundary. Dropping it would let a lane's automatic
   // return begin before a different lane's final action has finished.
   actions=actions.map(a=>['arms',...bodyParts].includes(a.part)?
    {...a,motion:'return',target:undefined}:a);
   normalization.push({rule:'bailian-stage-scoped-standby-1',path,anchor:previous,parts:actions.flatMap(a=>lanes(a.part))});
  }
  if(last&&(missingReset||inferredReturn&&(!scopedStageReturn||sharedEnd||hold))){
   if(hold){
    const explicitHeadCenter=frontReturn&&actions.length===1&&actions[0].part==='head'&&explicitStandby(actions[0]);
    const source=gazeHoldSource??holdBeforeReturn(text,hold,configuredReturnHold,false,explicitHeadCenter,scopedReturnDwell,arrivalDwell,broadStandby,false,timingDialect,reachedDwell);
    if(!source||!previousPhase||previousPhase.owner.eye?.kind==='blink'||
       previousPhase.hold>0&&previousPhase.hold!==hold)
     fail(path+'.hold_s','Place a pre-return hold on the reached stage. For a hold after returning, use the full draft interface.',
      {seconds:hold,previous_hold:previousPhase?.hold??null});
    const {index}=previousPhase;
    if(!previousPhase.hold)previous=addDwell(previousPhase,hold,path,requirements,schedule);
    normalization.push({rule:'bailian-stage-explicit-pre-return-hold-1',path,quote:source,seconds:hold,
     arrival_stage:index+1,semantic_change:false});
   }
   normalization.push({rule:'bailian-stage-explicit-standby-merge-1',path,previous,parts:[...needsReturn],
    ...(missingReset?{binding:'explicit_shared_return'}:{}),semantic_change:false});
   continue;
  }
  const delegatedEndPause=proposalExecution&&centeredGaze&&!gazeHoldSource&&
   !hasExplicitPauseOrSync(text)&&
   require('./r15-bailian-dialogue.cjs').approvesProposal(text);
  if(scopedReturnDwell&&centeredGaze&&!gazeHoldSource&&!delegatedEndPause)
   fail(path+'.hold_s','If the user asks to pause before returning to center, put hold_s on the reached gaze. If the pause starts after centering, use the full draft interface.',{seconds:hold});
  const freezes=scenePause&&freelyDesigned?actions.filter(row=>
   has(row,['part','motion'])&&['arms','eyes',...parts].includes(row.part)&&
   (row.motion==='freeze'||sceneStillness&&['still','pause'].includes(row.motion)||actionDwell&&row.motion==='stop')):[];
  // Center gaze that is already at center occupies time without moving. It
  // remains a sampled pose and a clock anchor for an adopted design.
  const stationaryCenter=new Set(approved||stageClock?actions.filter(action=>
   action?.motion==='gaze'&&['eyes',...eyeParts].includes(action.part)&&
   (stageClock||action.target==='center')&&
   lanes(action.part).every(part=>(targets.get(part+'/gaze')??'center')===action.target)):[]);
  const expressionReturns=stagedTracks?new Set(actions.filter(action=>
   ['eyelid','smile'].includes(action.motion)&&action.target===eyeStandby[action.motion]&&
   lanes(action.part).some(part=>(targets.get(part+'/'+action.motion)??action.target)!==action.target)
  )):new Set();
  const active=nextActions(actions.filter(action=>!freezes.includes(action)),targets,path,normalization,armDirections,quickFlex,scene&&freelyDesigned);
  if(freezes.length)normalization.push({rule:'bailian-creative-freeze-1',path,tracks:freezes.map(a=>a.part),
   scope:active.length?'stationary_during_this_stage':'stationary_stage'});
  if(freezes.some(frozen=>active.some(action=>lanes(action.part).some(part=>lanes(frozen.part).includes(part)))))
   fail(path+'.do','A stationary track cannot also move in the same stage. Separate the movement and the pause.',actions);
  if(!active.length){
   if(stagedTracks&&!hold&&previousPhase?.restoredHead&&actions.length===1&&actions[0].part==='head'&&
      canonicalAction(actions[0],path,[],armDirections).motion==='head'){
    normalization.push({rule:'bailian-nod-restores-entering-pose-1',path,task:previousPhase.restoredHead,authored:actions[0]});
    continue;
   }
   if(scenePause&&freelyDesigned&&!previousPhase&&(hold>0||freezes.length)){
    initialPause+=hold||.25;
    normalization.push({rule:'bailian-creative-initial-pause-1',path,seconds:hold||.25});
    continue;
   }
   if(freezes.length&&!hold){
    previous=addDwell(previousPhase,.25,path,requirements,schedule);
    if(previousPhase.timing)Object.assign(previousPhase.timing,{anchor:previous,hold_s:.25});
    continue;
   }
   if(scene&&freelyDesigned&&!hold&&actions.length)continue;
   if(!hold)fail(path+'.do','A stage without movement needs a positive hold after an actual arrival.',actions);
   if(terminalDwellAlias&&i===1&&i===stages.length-1&&previousPhase?.owner.eye?.kind==='blink'&&
      !previousPhase.hold&&!tasks.length&&eyes.every(eye=>eye.kind==='blink')){
    normalization.push({rule:'bailian-stage-terminal-blink-dwell-1',task:previousPhase.owner.name,seconds:hold,semantic_change:false});
    continue;
   }
   previous=addDwell(previousPhase,hold,path,requirements,schedule,stagePauseBinding);
   if(previousPhase.timing)Object.assign(previousPhase.timing,{anchor:previous,hold_s:hold});
   normalization.push({rule:'bailian-stage-standalone-dwell-1',path,seconds:hold,arrival_stage:previousPhase.index+1,semantic_change:false});
   continue;
  }
  const items=active.map((a,j)=>({...unit(a,i,j,path+'.do.'+j,armDirections,!!freelyDesigned,rhythms,scene,sceneEntry,
   terminalBodyReturn&&lanes(a.part).every(part=>needsReturn.has(part)),profile,scopedStageReturn),
   returnsToStandby:scopedStageReturn&&explicitStandby(a),
   centersGaze:scopedStageReturn&&a?.motion==='gaze'&&a.target==='center'&&!stationaryCenter.has(a),
   restoresExpression:expressionReturns.has(a),
   localHold:local.get(dwellKey(a.part,a.motion))??0,stationaryCenter:stationaryCenter.has(a)}));
  const holders=items.filter(item=>item.localHold>0);
  if([...local.values()].filter(seconds=>seconds>0).length!==holders.length||holders.some(item=>item.eye?.kind==='blink'))
   fail(path+'.hold_s','Each individual hold must follow a moving track. Use a stage hold for a pause after a stationary track or blink.',rawStage);
  const slowest=items.reduce((a,b)=>a.seconds>b.seconds?a:b);
  if(hold&&stage!==rawStage&&!(actionDwell&&freelyDesigned)&&items.some(item=>item.seconds!==slowest.seconds))
   fail(path+'.hold_s','Per-action holds with different arrival times need an explicit stage hold or separate events.',rawStage);
  const neutralBlinkDwell=blinkTerminalDwell&&hold&&(i===0||freelyDesigned||proposalExecution)&&last&&items.every(item=>item.eye?.kind==='blink');
  const pauseAfterBlink=stageBlinkPause&&measuredStage&&hold>0&&slowest.eye?.kind==='blink'&&!last;
  if(hold&&slowest.eye?.kind==='blink'&&!pauseAfterBlink&&!neutralBlinkDwell&&!freelyDesigned)
   fail(path,'Use timed eye events if a blink dwell precedes another movement. For a terminal blink, the dwell starts when the eyelid is open.',stage);
  for(const item of items){
   const node=item.task??item.eye,isBlink=item.eye?.kind==='blink';
   if(item.headTiming)normalization.push({rule:'bailian-coordinated-head-incoming-pose-1',task:item.name,axes:item.headTiming});
   if(item.localHold)node.hold_s=item.localHold;
   if(previous){
    const {task,...event}=previous;
    if(item.eye)node.at={task,...event};
    else node.start={after:task,...event};
    if(item.stationaryCenter)normalization.push({rule:'bailian-staged-stationary-center-1',path,part:item.part,anchor:previous,semantic_change:false});
    else requirements.push(requirement('starts_at',item.part,item.name));
   }else if(initialPause){
    if(item.eye)node.at={at_s:initialPause};
    else node.start={at_s:initialPause};
   }
   (item.eye?eyes:tasks).push(node);
   schedule.push({part:item.part,index:i,hold,target:item.target,name:item.name,returning:item.returnsToStandby||item.centersGaze||item.restoresExpression});
   if(item.returnsToStandby||item.centersGaze||item.restoresExpression)
    authoredReturns.push({parts:lanes(item.part),anchor:previous,index:i,name:item.name,track:item.eye?.kind});
   for(const part of lanes(item.part)){
    if(item.returnsToStandby)needsReturn.delete(part);
    else if(!isBlink&&(!scopedStageReturn||item.task?.tool!=='nod'&&item.task?.tool!=='oscillate'))needsReturn.add(part);
   }
   requirements.push(item.demand);
   if(item.durationDemand)requirements.push(item.durationDemand);
  }
  if(pauseAfterBlink){
   // The measured stage clock adds the delay to the reopening event.
   // Putting hold_s on the blink itself would increase eyelid closure time.
   normalization.push({rule:'bailian-stage-pause-after-reopening-1',task:slowest.name,seconds:hold,semantic_change:false});
  }else if(neutralBlinkDwell||freelyDesigned&&hold&&slowest.eye?.kind==='blink'){
   normalization.push({rule:'bailian-stage-terminal-blink-dwell-1',task:slowest.name,seconds:hold,semantic_change:false});
   if(proposalExecution&&neutralBlinkDwell&&tasks.length){
    // Extend the pose already reached through actual reopening and the
    // terminal dwell. Never create another eye movement or blink count.
    tasks.push({name:'beat_'+(i+1)+'_blink_pause',part:tasks.at(-1).part,tool:'hold',duration_s:hold,
     start:{after:slowest.name,event:'motion_end'}});
   }
  }else if(hold){
   (slowest.task??slowest.eye).hold_s=Math.max(slowest.localHold,hold);
   requirements.push(requirement('hold',slowest.part,slowest.name,{value:hold,unit:'seconds'}));
   if(arrivalDwellSource&&i===stages.length-1&&hold===arrivalDwellSource.seconds)
    normalization.push({rule:'source-explicit-arrival-dwell-1',path,quote:arrivalDwellSource.quote,task:slowest.name,seconds:hold});
  }
  previous={task:slowest.name,event:slowest.eye?.kind==='blink'?'motion_end':hold?'hold_end':slowest.finishedEvent??'arrival'};
  previousPhase={owner:slowest,index:i,hold};
  if(stagedTracks&&profile)previousPhase.restoredHead=items.find(item=>item.task?.tool==='nod')?.name;
  if((freelyDesigned||stageClock)&&measuredStage){
   previousPhase.timing={rule:StageTiming.rule,anchor:previous,members:items.map(item=>item.name),hold_s:hold,
    ...(holders.length?{action_hold_members:holders.map(item=>item.name)}:{})};
   normalization.push(previousPhase.timing);
  }
 }
 verifySourceOrder(text,schedule,checkClauses,phaseClocks,stagedPhases);
 verifyQuotedArrival(schedule,constraints,requirements,text);
 if(holdQuote){
  const tracks=new Set(tasks.flatMap(task=>lanes(task.part)));
  if(tracks.size!==1||eyes.length||!tasks.length)
   fail('plan.stages','Use the full draft interface to specify which reached parts remain held at playback end',holdQuote);
  const last=tasks.at(-1);
  requirements.push(requirement('final_state',last.part,last.name,{state:'hold',quote:holdQuote.trim()}));
  normalization.push({rule:'bailian-stage-reached-ending-1',part:last.part,task:last.name,quote:holdQuote.trim()});
 }
 const end=holdQuote?'hold':'standby';
 // Standby remains the default end pose. A shared return event is only a
 // user lock if the original request actually calls for returning.
 if(scopedStageReturn){
  const shared=scopedReturn(text,needsReturn,returnParticipants,stagedTracks);
  if(shared&&scopedHold&&!/(?:头|脑袋)/u.test(shared.quote))shared.parts=shared.parts.filter(part=>part!=='head');
  if(shared?.parts.length>=2||shared?.eyeChannels?.length>1){
   const authored=shared.parts.flatMap(part=>{
    const latest=schedule.findLast(row=>lanes(row.part).includes(part));
    const planned=authoredReturns.findLast(row=>row.parts.includes(part)&&row.index===latest?.index);
    return planned?[planned.anchor]:[];
   });
   const selected=shared.eyeChannels?shared.parts.flatMap(part=>eyeParts.includes(part)?
    shared.eyeChannels.map(track=>{
     const returned=authoredReturns.findLast(row=>row.parts.includes(part)&&row.track===track);
     if(!returned)fail('plan.stages','An explicitly named eye track must move away from its resting value before returning. Put the named gaze and eyelid returns in the same stage.',
      {quote:shared.quote,part,missing_return_track:track});
     return returned;
    }):authoredReturns.filter(row=>row.parts.includes(part)).slice(-1)):[];
   const anchors=selected.length?selected.map(row=>row.anchor):authored;
   const first=anchors[0]??previous;
   const sameStart=first&&anchors.every(ref=>ref?.task===first.task&&ref.event===first.event);
   if(!sameStart)fail('plan.stages','Place only the named return tracks at the same stage and preserve their common trigger.',
    {quote:shared.quote,parts:shared.parts,observed_start:anchors});
   const names=[...new Set(selected.map(row=>row.name))];
   if(names.length)normalization.push({rule:'bailian-return-on-named-eye-tracks-1',tasks:names,quote:shared.quote});
   const scope={kind:'interval',from:first};
   if(shared.parts.length===1){
    for(const name of names)requirements.push(requirement('starts_at_event',shared.parts[0],name,
     {quote:shared.quote,scope,value:0,unit:'seconds'}));
   }else requirements.push({origin:'user_explicit',predicate:'return_together',quote:shared.quote,parts:shared.parts,
    ...(names.length?{tasks:names}:{}),scope});
  }
 }else if(needsReturn.size>=2&&(!returnProvenance||ending==='standby'||/(?:回|复位|还原|回复|恢复|收起)/u.test(text??'')))
  requirements.push({origin:'user_explicit',predicate:'return_together',parts:[...needsReturn],scope:{kind:'interval',from:previous}});
 normalization.push({rule:'bailian-staged-motion-plan-1',stages:stages.length,semantic_change:false});
 if(freelyDesigned){
  if(!tasks.length&&!eyes.length)fail('plan.stages','Design at least one supported body or eye movement',plan.stages);
  const directedArms=requirements.filter(row=>row.predicate==='direction')
   .map(row=>({...row,origin:'system_design'}));
  const goal={origin:'user_explicit',predicate:'design_intent',label:freelyDesigned};
  normalization.push({rule:'r15-quick-staged-creative-details-1',goal:freelyDesigned,
   optional:requirements.filter(row=>row.predicate!=='direction'),required_arm_directions:directedArms});
  return {...raw,intent:{requirements:[goal,...directedArms],design_freedom:{time_scaling:true,extend_final_hold:true}},
   plan:{operation:'create',end:'standby',tasks,eyes}};
 }
 if(clarified){
  const used=new Set(schedule.flatMap(row=>lanes(row.part)));
  if(!used.has(clarified.part))fail('plan.stages','Use the body part already confirmed in the dialogue',
   {confirmed:clarified.part,authored:[...used]});
  for(const row of requirements)Object.assign(row,{quote:clarified.original.text,source_turn_id:clarified.original.id});
  normalization.push({rule:'bailian-staged-clarified-source-1',part:clarified.part,source_turn_id:clarified.original.id,semantic_change:false});
  return {...raw,task_relation:'continue',intent:{requirements},plan:{operation:'create',end,tasks,eyes}};
 }
 return {...raw,intent:{requirements},plan:{operation:'create',end,tasks,eyes}};
}

const PROMPT=[
 '你是Migo动作助手。用顺序阶段设计新动作，程序编译实际身体和眼部曲线。输出一个 JSON。明确委托直接生成。指代中的“那只”若无真实侧别，不可任选；用户允许任选时可自主选。'+require('./r15-bailian-dialogue.cjs').TERMINALS,
 '新动作格式为 {"action":"draft","task_relation":"new_commission","plan":{"operation":"create","stages":[{"do":[动作,动作]}]}}。每阶段 do 内的动作同时开始；等本阶段所有动作到位并完成 hold_s，才进入下一阶段。各部位之间保持已经到位的姿势。用户需要停留才填 hold_s。全部阶段末自动同时开始回待机。不写回位动作，不填任何任务名、触发器、requirements 或曲线。',
 '动作的 part/motion/target 可用：',
 '头部用 part:"head"。向左转 motion:"left"，向右转 motion:"right"；向左歪 motion:"tilt_left"，向右歪 motion:"tilt_right"。抬头用 up，低头用 down。手臂写 {"part":"left_arm","motion":"outward"}，也可选 right_arm 或 arms。眼部写 {"part":"eyes","motion":"gaze","target":"left_down"}；部位可选 left_eye、right_eye、eyes，方向可选 left/right/up/down/left_up/right_up/left_down/right_down/center。eyelid 和 smile 的 target 为 0 到 1。blink 不填 target，可给 cycles 整数。方位按机器人自身。',
 '每个动作还可选填 seconds（移动耗时），未指定则省略。A 到位后 B 和 C 同时做，就先一阶段只放 A，再一阶段同时放 B 和 C。别在 A 那阶段提前启动 B 或 C。保持不动和已到位不变的部位省略。到位后停多少秒，hold_s 写在那个动作的阶段。如果确实写了最后回位阶段，只写需要复位的 part 和 motion:"return"，由程序回到待机。不要用一次反向绝对姿态来替代回位。',
 '只在原话可以完整用该阶段接口表达时采用它。用户指定精确绝对开始、交叠但不同步、持续摆动、特殊到位、末态保持或局部编辑时，用 {"action":"design","operation":"create"} 或 {"action":"design","operation":"modify"} 进入完整设计。不得删掉原话要求以适配阶段。'
].join('\n');

const stageEconomy='同一阶段双眼的动作、目标和时长一致时只写一项 part:"eyes"；双臂一致时只写一项 part:"arms"。只有左右不同才分别写。未指定的细节选最能表达目的的动作，勿给每一拍叠加所有部位。每份草稿眼部事件最多 8 项。需要更多且是用户明确要求时，进入完整设计；不能省略明确要求。';
function prompt(armDirections,blinkDwell,{sceneBudget=false,ordinary=false,startPoseReturn=false,dashengStage=false,dashengGaze=false,originalPose=false,stageClock=false,scopedStageReturn=false,stageReturnLanes=false,stagePauseBinding=false}={}){
 const instructions=scopedStageReturn?PROMPT.replace('全部阶段末自动同时开始回待机。不写回位动作，','没有指定回位时，各部位在结尾回待机。若用户指定某部位在另一动作之后才回位，写在独立阶段。只有明确说同时回位的部位，才把它们放到同一回位阶段。'):PROMPT;
 const base=armDirections?instructions.replace('也可选 right_arm 或 arms。','也可选 right_arm 或 arms。手臂向上用 up，向下用 down，向内用 inward；最终回到待机属于回位，省略或填 return。'):instructions;
 const guide=blinkDwell?base+'\n只眨眼时，保持睁开的另一只眼和静止的身体都省略。blink 的用时填 seconds，次数填 cycles；hold_s 只有用户想在睁眼后再停一会儿时才写。':base;
 const budget=sceneBudget?'\n'+stageEconomy+(ordinary?' 复合动作优先表现清楚的先后、动作衔接和用户明确的末态。':''):'';
 const returnGuide=startPoseReturn?'\n“落回最初姿势”“转回起初朝向”等都是回初始位置，省略回位阶段或用 return。把用户另外要求的反向动作作为独立阶段，不能把回位写成一个反向动作。':'';
 return guide+budget+returnGuide+(dashengStage?'\n'+Dasheng.STAGED_GUIDE:'')+(dashengGaze?'\n'+fixedEyeGuide:'')+
  (originalPose?'\n“带回原来的位置或朝向”是回到动作开始姿态，不能写成绝对反向运动。单个部位明确要求到位后就在该位置结束时，省略回位动作，程序保留末态。多部位要分别指定哪些回位、哪些保持时，使用完整设计。':'')+
  (stageClock?'\n单独点头并给出从开始到回正的总时长时，将原话的秒数填在该 nod 的 seconds。保持现有的视线方向无需新建 gaze。':'')+
  (stageReturnLanes?'\n某部位到位以后另一部位才动时，分成两段，眨眼也一样。点头和眨眼本身已回到动作前姿势，无需再填回位。一直不动的部位也不填回位。':'')+
  (stagePauseBinding?'\n睁眼后、下一动作前的停留，写在眨眼阶段的 hold_s。程序从重新睁开的时刻计时。随后另写回位或下一动作。':'');
}
function creativePrompt(rhythms=false,scene=false,{sceneBudget=false,ordinary=false,eyeOpeningAlias=false,scenePause=false,dashengStage=false,dashengGaze=false,stageClock=false}={}){
 return [
  '你是Migo动作助手。根据本轮给出的感觉，即兴设计一小段能看出该感觉的动作。主动作清楚即可，部位、幅度、节奏由你决定。只输出 JSON。',
  '格式 {"action":"draft","task_relation":"new_commission","plan":{"operation":"create","stages":[{"do":[动作]}]}}。通常一到两段，每段挑一两种最能表达感觉的动作；需要明确变化时再增加。段内同时开始，到位后自动接下段。省略秒数、任务名和验收项，末尾自动回正。',
  rhythms?
   '头部例 {"part":"head","motion":"up"}，也可用 left、right、down、tilt_left、tilt_right，摇头用 shake，点头用 nod。手臂例 {"part":"arms","motion":"outward"}，可用 left_arm 或 right_arm，方向用 outward、inward、up、down。眼部例 {"part":"eyes","motion":"smile","target":0.7}，可用 left_eye、right_eye，gaze 填方向，eyelid 填开合 0 到 1。眨两下写 {"part":"eyes","motion":"blink","cycles":2}。左右按机器人自身。':
   '头部例 {"part":"head","motion":"up"}，方向可用 left、right、up、down、tilt_left、tilt_right。手臂例 {"part":"arms","motion":"outward"}，可用 left_arm 或 right_arm，方向用 outward、inward、up、down。眼部例 {"part":"eyes","motion":"smile","target":0.7}，可用 left_eye、right_eye，gaze 填方向，eyelid 填开合 0 到 1，blink 可填 cycles。左右按机器人自身。',
  '只使用上述头、臂、眼部。笑意用眼部 smile，看正前方用 gaze 的 center。每段只写上面示范的字段。同一眼的视线和眨眼可以同时做，眨眼和开合分阶段。',
  ...(scene?['情境里发生的解释、变化或反应是角色表演背景。按原话表现情绪变化，默认自动回正。模型任选的动作时间省略；阶段只用 do 数组，按需加一个阶段。']:[]),
  ...(sceneBudget?[stageEconomy,ordinary?
   '按原话区分重要情绪阶段，选有辨识度的姿态和表情，转场自然。若原话给了情绪先后，实际编排必须表现先后，不能只做其中一种。':
   '单一情绪通常一至两段；有情绪变化时每个重要变化用一段。不要只表演最后一种情绪。']:[]),
  ...(eyeOpeningAlias?['眼睛睁到最大写 motion:"eyelid",target:1。默认通常已睁到这一水平，想表现惊讶还可以用明确的头部动作或视线变化。只使用列出的动作。']:[]),
  ...(scenePause?['需要短暂停顿时，在到位的阶段填 hold_s。若表演从静止停顿开始，首阶段可写 {"hold_s":0.25}，随后还要有可见动作。']:[]),
  ...(dashengStage?[Dasheng.STAGED_GUIDE]:[]),
  ...(dashengGaze?[fixedEyeGuide]:[]),
  ...(stageClock?['视线已在某方向时，要继续看同一方向就沿用，不重复 gaze。用少量可见节拍和表情表现情绪。']:[])
 ].join('\n');
}
module.exports={hasStages,expand,PROMPT,prompt,creativePrompt};
