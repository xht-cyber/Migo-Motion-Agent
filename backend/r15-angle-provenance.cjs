'use strict';

const POLICY='r15-verified-angle-source-1';
const ANGLES={heading_deg:'heading',elevation_deg:'elevation',roll_deg:'roll'};
const numberText='(?:[+−-]?\\d+(?:\\.\\d+)?|(?:正|负)?[零〇一二两三四五六七八九十百]+(?:点[零〇一二三四五六七八九]+)?)';
const degrees='(?:\\s*(?:°|度|degrees?\\b|deg\\b))';
const approximate=/约|大概|差不多|左右|上下|about|approx/iu;
const limits=/至少|至多|最多|不超过|不低于|以上|以下|at least|at most/iu;
const slightRise=/(?:稍(?:微|稍)?|轻轻)(?:向上|往上|上)?(?:抬|举)|(?:抬|举)(?:高|起|上)?(?:一)?点/u;
const clearAngleAction=/歪头|(?:左|右)(?:歪|倾|转)|侧倾|转头|点头|抬头|低头|俯仰|仰角|抬(?:起|高|到)?(?:手|臂)|(?:手|臂).{0,8}(?:抬|举|摆|转|落)|\b(?:tilt|rotate|turn|pitch|roll|elevat\w*|yaw)\b/iu;
const descriptiveAngle=/原来|原本|之前|原先|原有|父版|从|保持原|问题|是几|多少|是否|有没有|角速度|每秒|per second|(?:°|度|deg)\s*\/\s*s/iu;

function parseNumber(value){
 const text=value.replace('−','-').replace('负','-').replace('正','+').replaceAll('〇','零');
 if(Number.isFinite(Number(text)))return Number(text);
 const sign=text.startsWith('-')?-1:1;
 const [whole,fraction]=text.replace(/^[+-]/,'').split('点');
 const number=require('./r12-plan.cjs').number;
 const decimal=fraction?Number('0.'+[...fraction].map(number).join('')):0;
 return sign*(number(whole)+decimal);
}

function sourceAngles(text){
 const pattern=new RegExp('('+numberText+')(?:'+degrees+'?\\s*(?:到|至|~|～|–|—|-)\\s*('+numberText+'))?'+degrees,'giu');
 const actual=text.normalize('NFKC');
 const matches=[...actual.matchAll(pattern)];
 if(!matches.length){
  const short=new RegExp('^\\s*('+numberText+')\\s*[。！!]?\\s*$','u').exec(text);
  if(!short)return [];
  matches.push(short);
 }
 return matches.flatMap(match=>{
  const local=actual.slice(Math.max(0,match.index-8),match.index+match[0].length+3);
  return [match[1],match[2]].filter(Boolean).map(token=>({
   value:parseNumber(token),signed:/^[+−正负-]/u.test(token),
   approximate:approximate.test(local),bounded:limits.test(local),token
  })).filter(row=>Number.isFinite(row.value));
 });
}

const numericTarget=r=>r.predicate==='arrival_target'&&['angles','angle_change'].includes(r.endpoint?.kind);
function values(e){
 if(e.kind==='angles')return Object.keys(ANGLES).filter(key=>Number.isFinite(e[key])).map(key=>e[key]);
 return e.range_deg||[e.delta_deg];
}
const matches=(source,value)=>Math.abs(source.value-(source.signed?value:Math.abs(value)))<1e-6;
const angleDirection=value=>value>0?'positive':value<0?'negative':'neutral';

function directionFromQuotedAngle(quote){
 const clauses=quote.split(/[，,。！？!?；;\n]+/u).filter(t=>sourceAngles(t).length);
 if(clauses.length!==1)return null;
 const [source]=clauses;
 const left=/(?:向|朝|往)左|左(?:歪|倾|转)|\b(?:leftward|to the left)\b/iu.test(source);
 const right=/(?:向|朝|往)右|右(?:歪|倾|转)|\b(?:rightward|to the right)\b/iu.test(source);
 const up=/(?:向|朝|往)上|抬高|仰角|\bupward\b/iu.test(source);
 const down=/(?:向|朝|往)下|压低|俯角|\bdownward\b/iu.test(source);
 return {...(left!==right?{heading:left?1:-1,roll:left?1:-1}:{}),
  ...(up!==down?{elevation:up?1:-1}:{})};
}

function typedAxes(target){
 return target.kind==='angles'?Object.entries(ANGLES).filter(([key])=>Number.isFinite(target[key]))
  .map(([key,axis])=>[axis,[target[key]]]):[[target.axis,values(target)]];
}

function directionalEndpoint(r){
 const e=r.endpoint,event=e.event===undefined?{}:{event:e.event};
 if(e.kind==='angles')return {kind:'angle_direction',axes:Object.fromEntries(Object.entries(ANGLES)
  .filter(([field])=>Number.isFinite(e[field])).map(([field,axis])=>[axis,angleDirection(e[field])])),...event};
 const angles=values(e);
 if(!angles.every(Number.isFinite)||angles.some(angle=>angle===0)||angles.some(angle=>Math.sign(angle)!==Math.sign(angles[0])))return null;
 // An unanchored roll request describes the side of the resulting tilt.
 // Explicit links and other motion-delta axes retain their relative reference.
 const reference=e.reference||(r.other_tasks?.length?'previous_arrival':e.axis==='roll'?null:'motion_start');
 return {kind:'angle_direction',axes:{[e.axis]:angleDirection(angles[0])},...(reference?{reference}:{}),...event};
}

function supportsDegree(source,target,value){
 if(matches(source,value))return true;
 if(target.kind!=='angle_change'||!target.range_deg)return false;
 if(source.approximate&&Math.abs(Math.abs(value)-Math.abs(source.value))<=3)return true;
 // These are domain endpoints, leaving the explicitly quoted other bound intact.
 return source.bounded&&Math.abs(value)===180&&target.range_deg.some(bound=>matches(source,bound));
}

function bind(candidate,{text,semanticContext,normalization,fail}){
 if(!['create','modify'].includes(candidate.operation))return;
 const requirements=candidate.intent_contract.requirements;
 const targets=requirements.filter(r=>numericTarget(r)&&r.origin!=='inherited');
 const sources=new Map([['current',text],...semanticContext.map(t=>[t.id,t.text])]);
 const items=targets.map(r=>{
  const actual=sources.get(r.source_turn_id)||text;
  const quoted=typeof r.quote==='string'&&actual.includes(r.quote)?r.quote:actual;
  const proof=sourceAngles(quoted);
  const expected=values(r.endpoint);
  return {r,expected,proof,matched:expected.map(v=>proof.filter(s=>supportsDegree(s,r.endpoint,v)))};
 });
 const account=(turn,ignore)=>items.filter(i=>i!==ignore&&i.r.source_turn_id===turn&&i.matched.every(rows=>rows.length))
  .flatMap(i=>i.matched.flat());
 const diagnostics=[];
 for(const item of items){
  const {r,expected,matched,proof}=item;
  if(!expected.length||!expected.every(Number.isFinite))continue;
  if(r.endpoint.kind==='angle_change'&&r.endpoint.range_deg&&
     (expected[0]>expected[1]||expected.some(v=>v===0)||Math.sign(expected[0])!==Math.sign(expected[1])))continue;
  if(matched.every(rows=>rows.length)){
   const direction=directionFromQuotedAngle(r.quote);
   const disagree=direction&&typedAxes(r.endpoint).filter(([axis,angles])=>direction[axis]&&
    angles.some(angle=>angle&&Math.sign(angle)!==direction[axis]));
   if(disagree?.length){
    diagnostics.push({path:'intent_contract.requirements.'+r.id+'.endpoint',requirement_id:r.id,quote:r.quote,
     proposed:r.endpoint,axes:disagree.map(([axis])=>axis),
     allowed_fix:'The signed angle must agree with the direction attached to the quoted user value. Positive heading/roll is robot-left, and positive elevation is up.'});
    continue;
   }
   if(r.origin==='system_design'){
    r.origin='user_explicit';
   }
   normalization.push({rule:POLICY,requirement_id:r.id,kind:'verified_user_angle',source_turn_id:r.source_turn_id,
    source_angles:[...new Set(matched.flat().map(s=>s.value))],semantic_change:false});
   continue;
  }
  // Zero can encode a qualitative neutral or level pose on the existing calibrated axis.
  if(r.endpoint.kind==='angles'&&expected.every(v=>v===0)&&!proof.some(s=>s.value===0)&&r.origin==='user_explicit')continue;
  const accounted=account(r.source_turn_id,item);
  const unresolved=proof.filter(s=>!accounted.some(a=>a.value===s.value));
  if(matched.some(rows=>rows.length)||unresolved.length){
   diagnostics.push({path:'intent_contract.requirements.'+r.id+'.endpoint',requirement_id:r.id,quote:r.quote,
    proposed:r.endpoint,user_angles_deg:unresolved.map(s=>s.value),
    allowed_fix:'Keep angles actually given by the user with an exact quote. For other axes use qualitative angle_direction or put design-only numbers in the pose.'});
   continue;
  }
  const before=structuredClone(r.endpoint);
  if(r.origin==='system_design'){
   r.predicate='design_intent';
   delete r.endpoint;
   delete r.other_tasks;
   normalization.push({rule:POLICY,requirement_id:r.id,kind:'design_angle_not_a_release_condition',before,after:r.predicate});
  }else{
   const {ARMS,SLIGHT_RISE}=require('./r15-arm-elevation.cjs');
   const e=r.endpoint;
   const calibratedSlightRise=e.kind==='angle_change'&&e.axis==='elevation'&&expected.every(v=>v>0)&&
    r.parts.every(part=>ARMS.includes(part))&&r.other_tasks?.length&&
    (!e.reference||e.reference==='previous_arrival')&&slightRise.test(r.quote);
   const after=calibratedSlightRise?{kind:'angle_change',axis:'elevation',range_deg:[...SLIGHT_RISE],
    reference:'previous_arrival',...(e.event===undefined?{}:{event:e.event})}:directionalEndpoint(r);
   if(!after)continue;
   r.endpoint=after;
   normalization.push({rule:POLICY,requirement_id:r.id,kind:calibratedSlightRise?'qualitative_slight_rise':'unquoted_angle_kept_as_direction',before,after,
    source_turn_id:r.source_turn_id,quote:r.quote,pose_changed:false});
  }
 }
 // Only literal angles stated as present action commands participate in
 // this omission check. Descriptions of the parent, questions and
 // comparative reference values still go through the model's interpretation.
 if(!diagnostics.length){
  const clauses=text.split(/[，,。！？!?；;\n]+/u).filter(c=>clearAngleAction.test(c)&&!descriptiveAngle.test(c));
  const grounded=items.filter(item=>item.r.source_turn_id==='current'&&item.matched.every(rows=>rows.length));
  const missing=clauses.flatMap(clause=>sourceAngles(clause).filter(source=>!grounded.some(({r,expected})=>
   (r.quote.includes(clause)||clause.includes(r.quote))&&expected.some(value=>matches(source,value))))
   .map(source=>({quote:clause,value:source.value})));
  if(missing.length)diagnostics.push({path:'intent_contract.requirements',missing_angles_deg:missing,
   allowed_fix:'Retain the degree values in the user’s current action commands, with the correct axis, direction and task.'});
 }
 if(diagnostics.length)fail('DESIGN','到位角度需要与用户提供的数值对应，未给角度的方向保持定性验收',{diagnostics});
}

module.exports={POLICY,bind};
