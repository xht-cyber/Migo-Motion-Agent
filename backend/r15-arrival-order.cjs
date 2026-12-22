'use strict';

const lanes={
 头:['head'],头部:['head'],脑袋:['head'],
 左臂:['left_arm'],左手臂:['left_arm'],左手:['left_arm'],左胳膊:['left_arm'],
 右臂:['right_arm'],右手臂:['right_arm'],右手:['right_arm'],右胳膊:['right_arm'],
 双臂:['left_arm','right_arm'],两臂:['left_arm','right_arm'],双手:['left_arm','right_arm'],两条手臂:['left_arm','right_arm'],
 左眼:['left_eye'],右眼:['right_eye'],
 双眼:['left_eye','right_eye'],两眼:['left_eye','right_eye'],眼睛:['left_eye','right_eye'],两只眼睛:['left_eye','right_eye']
};
const actors=Object.keys(lanes).sort((a,b)=>b.length-a.length).join('|');
const subject=new RegExp('^(?:请|先|让|把|等到|等|待|直到|在|\u5b83)?('+actors+')','u');
const allActors=new RegExp(actors,'gu');
const completion=new RegExp('^(?:必须)?(等到|等待|等|待|直到|在)?('+actors+
 '|视线|目光|它们|它)?\\s*(?:先|都|一|刚|完全|轻轻|慢慢|稍微)*(?:(?:朝|向|往)(?:机器人(?:自己|自身)?的)?[左右上下](?:边|侧|肩)?)?(?:(抬头|低头|转头|歪头)|(?:(?:抬|转|歪|低|举|看|移|张|展|伸|打开|展开)(?:到)?)*)' +
 '(到位|就位|看稳|看定|转稳|抬稳|摆好|张开后|展开后)(?:了)?'+
 '(的?(?:同一时刻|同一刻|同一瞬间|那一刻|这一刻|那一瞬间|瞬间|当下)|以后|之后|后|时)?(.*)$','u');
const action=new RegExp('^(?:才|再|就|立即|立刻|然后|随后|接着|同时|同步|开始|让|把|只让|只动|才让|再让)*('+actors+')(.+)$','u');
const motion=/抬|举|低头|转|歪|看|望|瞄|移|眨|睁|合眼|闭眼|半睁|眯|打开|张开|展开|摆|放|伸|回位|回正/u;
const forbidden=/如果|假如|或者|而不是|已经|早已|不要|不必|不再|无需|不用|别/u;
const startCue=/^(?:才|再|就|立即|立刻|然后|随后|接着|让|把|只让)|^(?:[^，。]{1,8})(?:才|再|开始)/u;
const headAction=/^(?:才|再|就|立即|立刻|然后|随后|接着|开始|轻轻|慢慢)*(低头|抬头|歪头|转头|点头)/u;
const sharedStart=new RegExp('^(?:并)?(?:同时|同步|一同|一起)|^(?:'+actors+')(?:也)?(?:同时|同步|一同|一起)','u');

function moves(clause){
 const act=action.exec(clause);
 if(act&&motion.test(act[2])&&!/^\s*(?:还|仍|照旧|保持|继续保持|不要|不动)/u.test(act[2]))
  return {parts:lanes[act[1]],returning:/回(?:到|原|位|正|中)|收回|复位/u.test(act[2])};
 return headAction.test(clause)?{parts:lanes.头,returning:false}:null;
}

function extract(text){
 const phrases=[...(text??'').matchAll(/[^，,。！？!?；;：:\n]+/gu)].map(part=>({
  text:part[0].trim(),start:part.index+part[0].search(/\S|$/u),end:part.index+part[0].trimEnd().length
 }));
 const relations=[];
 for(const [index,clause] of phrases.entries()){
  if(forbidden.test(clause.text))continue;
  const hit=completion.exec(clause.text);
  if(!hit)continue;
  const [,lead,named,head,reached,boundary,rest]=hit;
  const prior=phrases[index-1];
  const priorNamed=prior&&subject.exec(prior.text)?.[1];
  const priorMotion=priorNamed&&!forbidden.test(prior.text)&&motion.test(prior.text)&&[...prior.text.matchAll(allActors)].length===1;
  const implied=!lanes[named]&&!head;
  if(implied&&(!priorMotion||['视线','目光'].includes(named)&&!priorNamed.includes('眼')))continue;
  const source=lanes[named]??(head?lanes.头:lanes[priorNamed]);
  const nextIndex=rest.trim()?index:index+1;
  const next=nextIndex===index?rest.trim():phrases[nextIndex]?.text;
  if(!next||forbidden.test(next)||!boundary&&!lead&&!reached.endsWith('后')&&!startCue.test(next))continue;
  const act=moves(next);
  if(!act)continue;
  const follower=new Set(act.parts),exact=/同一|一刻|瞬间|当下/u.test(boundary??'')||
   /^(?:就|立即|立刻)/u.test(next)&&/一(?:抬|转|歪|到|看|就位)/u.test(clause.text);
  if(source.some(lane=>follower.has(lane)))continue;
  let last=nextIndex;
  for(const coupled of phrases.slice(nextIndex+1)){
   const movement=sharedStart.test(coupled.text)&&!forbidden.test(coupled.text)&&moves(coupled.text);
   if(!movement||movement.returning!==act.returning||movement.parts.some(part=>source.includes(part)))break;
   movement.parts.forEach(part=>follower.add(part));
   last++;
  }
  const quote=text.slice((implied?prior:clause).start,phrases[last].end);
  relations.push({source,follower:[...follower],quote,exact,returning:act.returning,...(last>nextIndex?{concurrent:true}:{}),
   completion_subject:'explicit_arrival'});
 }
 return relations;
}

const expandPart=p=>p==='arms'?lanes.双臂:p==='eyes'?lanes.双眼:[p];
const nodeLanes=node=>node.part?expandPart(node.part):['both','left','right'].includes(node.side)?
 expandPart(node.side==='both'?'eyes':node.side+'_eye'):[];
const sameParts=(left,right)=>left.length===right.length&&left.every(part=>right.includes(part));
function matchRoles(requirement,relation,names){
 const read=refs=>{
  if(!refs?.length||refs.some(name=>!names.get(name)))return [];
  return [...new Set(refs.flatMap(name=>nodeLanes(names.get(name))))];
 };
 return sameParts(read(requirement.tasks),relation.source)&&sameParts(read(requirement.other_tasks),relation.follower);
}
function isReturn(node){
 if(node.kind==='gaze')return node.direction==='center';
 if(node.kind==='eyelid'||node.kind==='smile')return node.level===require('./eye-expression.cjs').neutral(node.kind);
 if(node.tool!=='move'||!Object.keys(node.pose??{}).length)return false;
 const {axes}=require('./r12-compile.cjs'),{standby}=require('./runtime-v04/core.cjs');
 return nodeLanes(node).every(part=>Object.entries(node.pose).every(([axis,value])=>
  axes[part]?.[axis]&&value===standby[axes[part][axis]]));
}

function bind(raw,relations,log,fail){
 if(raw?.plan?.operation!=='create'||!Array.isArray(raw?.intent?.requirements)||!relations.length)return raw;
 const draft=structuredClone(raw),{plan,intent:{requirements}}=draft;
 const nodes=[...(plan.tasks??[]),...(plan.eyes??[])].filter(node=>typeof node?.name==='string'&&node.tool!=='hold');
 const names=new Map(nodes.map(node=>[node.name,node]));
 const nextOf=node=>node.part?node.start?.after:node.at?.task;
 const unique=parties=>parties.map(part=>nodes.filter(node=>nodeLanes(node).includes(part)&&!isReturn(node)));
 const seen=new Set();
 for(const relation of relations){
  if(relation.returning)continue;
  const bound=requirements.find(r=>r.predicate==='before'&&r.quote===relation.quote&&
   r.first_event==='arrival'&&r.tasks?.length&&r.other_tasks?.length);
  if(bound){
   if(!matchRoles(bound,relation,names))fail('TIME','声明中的到位方和启动方与原话不一致',{
    quote:relation.quote,expected_source:relation.source,expected_follower:relation.follower,
    source_tasks:bound.tasks,follower_tasks:bound.other_tasks
   });
   continue;
  }
  const from=unique(relation.source),to=unique(relation.follower);
  if([...from,...to].some(matches=>matches.length!==1)){
   const matches=requirements.filter(r=>r.predicate==='before'&&r.first_event==='arrival'&&matchRoles(r,relation,names));
   const explicit=matches.length===1?matches[0]:matches.find(r=>r.quote===relation.quote);
   if(explicit){explicit.quote=relation.quote;continue;}
   fail('TIME','到位后的启动关系缺少唯一动作段',{
    quote:relation.quote,source_candidates:from.map(group=>group.map(node=>node.name)),
    follower_candidates:to.map(group=>group.map(node=>node.name)),
    allowed_fix:'Name the specific source arrival and following motion using before with first_event:arrival, or return an unambiguous sequence of stages.'
   });
  }
  const first=[...new Set(from.flat())],second=[...new Set(to.flat())];
  const key=JSON.stringify([first.map(node=>node.name),second.map(node=>node.name)]);
  if(seen.has(key))continue;
  seen.add(key);
  const proof={origin:'user_explicit',predicate:'before',first_event:'arrival',quote:relation.quote,
   parts:[...relation.source,...relation.follower],tasks:first.map(node=>node.name),other_tasks:second.map(node=>node.name)};
  requirements.push(proof);
  if(first.length===1)for(const node of second){
   const field=node.part?'start':'at',old=node[field],source=first[0];
   const locked=requirements.some(r=>r.origin==='user_explicit'&&['starts_at','starts_at_event'].includes(r.predicate)&&
    r.tasks?.includes(node.name)&&(r.value!==undefined||r.scope));
   if(locked||old?.after||old?.task||old?.at_s>0)continue;
   const visited=new Set([node.name]);
   for(let ancestor=source;ancestor;ancestor=names.get(nextOf(ancestor))){
    if(visited.has(ancestor.name))fail('TIME','到位触发关系形成循环',{quote:relation.quote,source:source.name,follower:node.name});
    visited.add(ancestor.name);
   }
   node[field]={...(node.part?{after:source.name}:{task:source.name}),event:'arrival'};
   log.push({rule:'source-arrival-trigger-1',quote:relation.quote,task:node.name,before:old??null,after:node[field],semantic_change:false});
  }
 }
 return draft;
}

function matchingRoles(relation,sources,followers){
 const read=entries=>[...new Set(entries.flatMap(entry=>expandPart(entry.part)))];
 return sameParts(read(sources),relation.source)&&sameParts(read(followers),relation.follower);
}

module.exports={extract,bind,matchingRoles};
