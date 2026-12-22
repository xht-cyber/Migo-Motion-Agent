'use strict';

const POLICY='r15-event-dwell-2';
const supports=policy=>policy===POLICY||policy==='r15-event-dwell-1';
const RULE='source-dwell-after-return-1';
const TIME=1e-5,EPS=1e-7;
const near=(a,b)=>Math.abs(a-b)<=TIME;
const arrival=/(?:等|待)?(?:都|全部|全都|已经)?(?:到位|就位|抵达|到达|抬稳|转稳|伸稳|到达目标|完成)(?:以后|之后|后|时|再|就)?$/u;
const returnCue=/(?:回(?:到|至)(?:机器人(?:自己|自身)?的)?(?:待机(?:位|位置|姿势|状态)?|初始(?:位|位置|姿势|状态)?|默认(?:位|位置|姿势|状态)?|原位|正中|正前(?:方)?)|回位|回正|归位|复位|恢复(?:到)?(?:待机|原位))/u;
const dwellCue=/(?:停(?:留|住|顿)?|暂停|静止|稍等|等候|等待|定住|稳住|保持(?:静止|不动|在(?:原地|待机位)|末态|原姿势|这个姿势)?|维持(?:姿势|不动)?|留在(?:原地|待机位)?)\s*$/u;
const negated=/(?:不要|别|不得|无需|不用|不必|没有|禁止|不(?:留|停)|或(?:者|是)|如果|假如)/u;
const delimiters=/[，,。；;！？!?\n]/u;
const nextReturn=/^(?:然后|随后|接着|之后|以后|再|才|就|最后|双臂|两臂|左臂|右臂|头部?|双眼|眼睛|视线|同时|一起|都|缓缓|慢慢|开始|\s)*((?:[收放转看降摆望]?回|复位|归位|恢复)[^，,。；;！？!?\n]{0,35})/u;
const nextMotion=/^(?:再|然后|接着|随后|继续|等.{0,15}(?:后|才)|最后)(?![一并起]?(?:结束|收尾))[^。！？!?]*(?:抬|伸|摆|转|歪|眨|看|望|扫|张|睁|点头|摇头|动作)/u;

function source(text,policy=POLICY){
 const pauses=[],unknown=[];
 const times=require('./r15-independent-acceptance.cjs').literals(text).filter(t=>t.unit==='seconds');
 for(const t of times){
  const before=text.slice(0,t.start),after=text.slice(t.end),clause=before.split(delimiters).at(-1);
  const cue=dwellCue.exec(clause);
  if(!cue||negated.test(clause))continue;
  const anchor=before.slice(0,t.start-clause.length+cue.index).replace(/[，,；;。\s]*(?:再|还|就|并|先)?\s*$/u,'');
  const anchorClauses=anchor.split(delimiters),prior=anchorClauses.at(-1)?.trim()||anchorClauses.at(-2)?.trim()||'';
  const next=after.replace(/^[，,；;。\s]*/u,'');
  const afterReturn=returnCue.test(prior)&&!/(?:开始|启动).{0,5}(?:回|复位|归位)|(?:回到|回位|回正|归位|复位).{0,6}(?:前|之前)/u.test(prior);
  let phase=null;
  if(afterReturn&&!nextReturn.test(next)&&!nextMotion.test(next))phase='post_return';
  else if(!afterReturn&&(arrival.test(prior)||nextReturn.test(next)))phase='arrival';
  const precise=!/^(?:左右|上下|以上|以下|以内|到|至|多)/u.test(after.trim())&&t.value>0&&t.value<=30;
  const quote=text.slice(Math.max(0,t.start-clause.length-(prior&&cue.index===0?prior.length+1:0)),t.end).trim();
  const row={quote,seconds:t.value,phase,returnsNext:nextReturn.test(next)};
  if(!phase||!precise)unknown.push(row);else pauses.push(row);
 }
 if(policy===POLICY&&!pauses.some(row=>row.phase==='post_return')){
  const brief=new RegExp(returnCue.source+'(?:完成|到位)?(?:之后|以后|后)?\\s*[，,、\\s]*(?:再|并)?\\s*(?:稍停(?:一下)?|(?:停|静待|停留|等待)(?:一小会儿?|一会儿?|一下|片刻|一拍))','gu');
  for(const match of text.matchAll(brief)){
   const head=text.slice(0,match.index).split(delimiters).at(-1);
   const tail=text.slice(match.index+match[0].length).replace(/^[，,；;。\s]*/u,'');
   if(!negated.test(head)&&!/(?:开始|启动)\s*$/u.test(head)&&!nextMotion.test(tail)&&!nextReturn.test(tail))
    pauses.push({phase:'post_return',quote:match[0],seconds:null});
  }
 }
 const before=pauses.filter(row=>row.phase==='arrival'),after=pauses.filter(row=>row.phase==='post_return');
 // A terminal post-return pause may accompany a distinct pre-return pause.
 // An unrecognized numerical pause must never be moved or removed by the adapter.
 const anyDwell=text.split(delimiters).some(clause=>!negated.test(clause)&&
  /(?:停顿|停留|停住|暂停|稍停|停一下|停一会|停一拍|等一下|保持.{0,10}(?:秒|片刻|一会|姿势))/u.test(clause));
 return {before,after,unknown,hasPause:anyDwell||pauses.length>0||unknown.length>0};
}

const role=r=>r?.predicate==='hold'&&r.scope?.kind==='interval'&&r.scope.from?.task==='group'&&
 r.scope.from?.event==='return_end'&&r.scope.to?.event==='group_end'&&!r.scope.from.offset_s&&!r.scope.to.offset_s;
function requested(plan){
 if(plan.operation!=='create'||!supports(plan.event_dwell_policy))return null;
 const requirement=plan.semantic_contract.requirements.find(role);
 if(requirement)return requirement;
 const choice=plan.normalization.find(r=>r.rule===RULE&&r.duration_origin==='system_design');
 return choice?{origin:'system_design',parts:choice.parts,quote:choice.quote,value:choice.seconds,unit:'seconds'}:null;
}

function bind(raw,text,normalization,fail,policy=POLICY){
 if(raw?.action!=='draft'||raw.plan?.operation!=='create'||!Array.isArray(raw.plan.tasks??[])||
    !Array.isArray(raw.intent?.requirements))return raw;
 const demands=source(text,policy);
 if(!demands.after.length)return raw;
 if(demands.after.length!==1||demands.unknown.length)
  fail('TIME','末段停留缺少唯一的回位完成事件',{pauses:demands});
 const [post]=demands.after,draft=structuredClone(raw);
 const {plan,intent:{requirements}}=draft;
 if(plan.end==='hold')fail('TIME','回位后停留需要先完成回待机',{quote:post.quote,actual:plan.end});
 const postRows=requirements.filter(r=>r.predicate==='hold'&&r.scope?.from?.event==='return_end');
 const authoredChoice=normalization.findLast(row=>row.rule==='staged-post-return-dwell-choice-1')?.seconds;
 const seconds=post.seconds??(Number.isFinite(authoredChoice)&&authoredChoice>=.1&&authoredChoice<=1?authoredChoice:.35);
 if(post.seconds!==null&&postRows.some(r=>r.value!==undefined&&!near(r.value,seconds)))
  fail('TIME','回位后停留秒数与原话冲突',{quote:post.quote,expected:post.seconds,actual:postRows.map(r=>r.value)});
 const preSeconds=new Set(demands.before.map(row=>row.seconds));
 const moves=[...(plan.tasks??[]),...(plan.eyes??[])];
 // A single known final pause is sometimes attached to the reached pose.
 // Move only that exact unambiguous duplicate. Preserve other requested pauses.
 if(post.seconds!==null&&!preSeconds.has(seconds)){
  for(const node of moves.filter(n=>near(n.hold_s,seconds))){
   const owner=normalization.some(row=>row.rule==='source-explicit-arrival-dwell-1'&&row.task===node.name);
   if(owner)continue;
   delete node.hold_s;
   const rows=requirements.filter(r=>r.predicate==='hold'&&r.tasks?.length===1&&r.tasks[0]===node.name&&near(r.value,seconds));
   for(const row of rows)requirements.splice(requirements.indexOf(row),1);
   normalization.push({rule:'source-rebind-duplicated-return-dwell-1',task:node.name,quote:post.quote,seconds});
  }
 }
 const parts=[...new Set(moves.flatMap(t=>t.part==='arms'?['left_arm','right_arm']:t.part?[t.part]:
  t.side==='both'?['left_eye','right_eye']:t.side?[t.side+'_eye']:[]))];
 if(!parts.length)fail('TIME','回位后停留缺少可测的动作部位',{quote:post.quote});
 for(const row of postRows)if(requirements.includes(row))requirements.splice(requirements.indexOf(row),1);
 if(post.seconds!==null)requirements.push({origin:'user_explicit',predicate:'hold',quote:post.quote,parts,value:seconds,unit:'seconds',
  scope:{kind:'interval',from:{task:'group',event:'return_end'},to:{event:'group_end'}}});
 normalization.push({rule:RULE,quote:post.quote,parts,seconds,...(post.seconds===null?{duration_origin:'system_design'}:{})});
 return draft;
}

function curves(body,eyes){
 const {models}=require('./r15-facts.cjs');
 return [...models(body),...models(eyes)];
}

function lastMotion(models,end){
 const {intervals}=require('./r15-facts.cjs');
 return intervals(models,models.map(m=>m.id),0,end).findLast(span=>span.moving)?.end??null;
}

function observe(body,eyes,requirement){
 const {M,standby}=require('./runtime-v04/core.cjs');
 const models=curves(body,eyes),end=body.Meta.Duration,start=lastMotion(models,end);
 if(!Number.isFinite(start)||end-start<=TIME)return {event:'return_end',interval_s:[start,end],expected_s:requirement.value,
  observed_s:Number.isFinite(start)?end-start:0,pass:false};
 const channels=models.map(model=>{
  const {min,max}=M.analyzeModel(M.clipModel(model,start,end)),target=standby[model.id]??(model.id.endsWith('.open')?1:0);
  return {id:model.id,min,max,target,pass:Math.abs(min-target)<=EPS&&Math.abs(max-target)<=EPS};
 });
 return {event:'return_end',interval_s:[start,end],expected_s:requirement.value,observed_s:end-start,channels,
  pass:near(end-start,requirement.value)&&channels.length>0&&channels.every(channel=>channel.pass)};
}

module.exports={POLICY,supports,source,bind,role,requested,curves,lastMotion,observe};
