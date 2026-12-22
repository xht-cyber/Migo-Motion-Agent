'use strict';
// A second, independent contract: legal curves must also cover the user's
// registered motions and explicit delayed-parallel relation. No curve is made here.
const {catalog}=require('./parts-catalog.cjs');
const wave=id=>/^W_(LEFT|RIGHT)$/.test(id),family=id=>wave(id)?'wave':id;
const number=s=>({一:1,二:2,两:2,三:3,四:4,五:5,六:6,半:.5,零:0})[s]??Number(s);
function mentions(text){
 const candidates=[];
 for(const s of catalog)for(const word of [s.id,s.name,...s.aliases]){let at=-1;while((at=text.indexOf(word,at+1))>=0)candidates.push({id:s.id,family:family(s.id),word,start:at,end:at+word.length});}
 for(const m of text.matchAll(/(?:[左右](?:手|臂)|双手|双臂|两只手|两条手臂|两手|一只手|单手|手臂)?(?:挥手|挥摆)/g))candidates.push({id:/左/.test(m[0])?'W_LEFT':/右/.test(m[0])?'W_RIGHT':null,both:/双手|双臂|两只手|两条手臂|两手/.test(m[0]),family:'wave',word:m[0],start:m.index,end:m.index+m[0].length});
 const selected=[];for(const m of candidates.sort((a,b)=>(b.end-b.start)-(a.end-a.start)||a.start-b.start))if(!selected.some(s=>m.start<s.end&&m.end>s.start))selected.push(m);
 return selected.sort((a,b)=>a.start-b.start).filter(m=>{const before=text.slice(0,m.start).split(/[，,；;。\n]/).at(-1);
  // In delegated design, an emotion label is a style goal, not an implicit source lock.
  // Explicit IDs, full gesture names and "使用开心" aliases keep their existing meaning.
  if(m.word==='打招呼'&&/抬|向[左右]/.test(text))return false;
  if(['开心','兴奋'].includes(m.word)&&/设计|回应|表现/.test(text)&&!/(?:使用|用|选|素材)(?:一个)?\s*$/.test(before))return false;
  return !(['开心','高兴','疑惑','困惑'].includes(m.word)&&/^(?:地|的)?(?:打招呼|问好|欢迎)/.test(text.slice(m.end)))&&text.slice(m.end,m.end+2)!=='部位'&&!/(?:不要|不做|不需要|取消|去掉|删掉|不用)(?:再)?[^，,；;。\n]{0,8}$/.test(before)&&!/(?:保持|沿用)[^，,；;。\n]{0,14}$/.test(before)&&!/(?:末态|结束时的姿态|结束后的姿态)/.test(text.slice(m.end,m.end+10));});
}
function delayed(text){
 if(!/(?:并行|同时|一边|继续.{0,8}(?:挥手|挥摆|点头|转头|歪头)|持续.{0,8}(?:挥手|挥摆)|不停)/.test(text))return null;
 const all=mentions(text),re=/(?:延迟\s*|(?:从开始起|从开始|开始后)?\s*)([一二两三四五六半零]|\d+(?:\.\d+)?)\s*秒(?:钟)?\s*(?:之?后|后再|开始连接|开始|启动|再)/g;
 for(const m of text.matchAll(re)){const target=all.find(x=>x.start>=m.index+m[0].length),prior=[...all].reverse().find(x=>x.end<=m.index);
  // An end-of-track timing field describes that track. Do not bind its number
  // to a motion beyond a track/stage delimiter (e.g. "延迟0秒开始连接；同时...").
  if(target&&/开始连接$/.test(m[0])&&/[；;。\n]/.test(text.slice(m.index+m[0].length,target.start)))continue;
  if(target&&prior&&prior.family!==target.family)return{first:prior.family,delayed:target.family,offset_s:number(m[1]),quote:m[0]};}
 return null;
}
function waveChoices(text){const amendment=text.lastIndexOf('补充要求（后说的选择优先，其余动作与时间关系保留）：'),all=mentions(text),ids=m=>m.both?['W_LEFT','W_RIGHT']:m.id?[m.id]:[];if(amendment>=0){const latest=[...all].reverse().find(m=>m.family==='wave'&&ids(m).length&&m.start>=amendment);if(latest)return ids(latest);}return[...new Set(all.filter(m=>m.family==='wave').flatMap(ids))];}
function durationRequests(text){
 const out=[],all=mentions(text);
 for(const m of text.matchAll(/(?:持续|时长)\s*([一二两三四五六半零]|\d+(?:\.\d+)?)\s*秒/g)){
  const prefix=text.slice(0,m.index),clause=prefix.split(/[；;。\n]/).at(-1);
  if(/(?:连接|过渡|入口|收稳|保持|阶段|总|回待机)[^，,；;。\n]{0,8}$/.test(prefix))continue;
  const last=[...all].reverse().find(x=>x.end<=m.index&&x.start>=m.index-clause.length);
  if(last)out.push({family:last.family,seconds:number(m[1]),quote:m[0]});
 }
 return out;
}
function audit(text,spec,{schedule=null}={}){
 const ms=mentions(text),families=[...new Set(ms.map(m=>m.family))],flat=spec.stages.flatMap((s,i)=>s.tracks.filter(t=>t.action.kind==='source').map(t=>({...t,stage:i})));
 const problems=[];
 if(schedule)for(const d of durationRequests(text)){
  const found=schedule.stages.flatMap(s=>s.tracks).filter(t=>t.action.kind==='source'&&family(t.action.source_id)===d.family);
  // Multiple occurrences are ambiguous; do not silently claim any is compliant.
  const expected=d.family==='wave'?Math.max(1,waveChoices(text).length):1;
  if(found.length!==expected||found.some(t=>Math.abs(t.global_content_interval_s[1]-t.global_content_interval_s[0]-d.seconds)>.001))problems.push({kind:'explicit_duration',motion:d.family,requested_s:d.seconds,actual_s:found.map(t=>t.global_content_interval_s[1]-t.global_content_interval_s[0]),message:'明确的运动持续时长未满足，不能以末态保持代替。'});
 }
 // Only affirmative movement mentions form required motions. Held references do not.
 for(const f of families)if(!flat.some(t=>family(t.action.source_id)===f))problems.push({kind:'missing_motion',motion:f});
 const sides=waveChoices(text);for(const side of sides)if(!flat.some(t=>t.action.source_id===side))problems.push({kind:'wrong_side',expected:side});if(sides.length===1&&flat.some(t=>wave(t.action.source_id)&&t.action.source_id!==sides[0]))problems.push({kind:'wrong_side',expected:sides[0]});
 const relation=delayed(text);
 if(relation){const a=flat.filter(t=>family(t.action.source_id)===relation.first),b=flat.filter(t=>family(t.action.source_id)===relation.delayed),count=f=>f==='wave'?Math.max(1,sides.length):1,valid=a.length===count(relation.first)&&b.length===count(relation.delayed)&&[...a,...b].every(t=>t.stage===a[0]?.stage);if(!valid)problems.push({kind:'parallel_relation',expected:'single stage, one continuous track per moving part'});else for(const x of a)for(const y of b){if(Math.abs((y.start_s||0)-(x.start_s||0)-relation.offset_s)>1e-8)problems.push({kind:'start_offset',part:y.part,expected_s:relation.offset_s});
  if(schedule){const tracks=schedule.stages[x.stage].tracks,first=tracks.find(t=>t.id===x.id),later=tracks.find(t=>t.id===y.id);if(first&&later&&(!(later.global_content_interval_s[0]<first.global_content_interval_s[1]-1e-8)||later.global_content_interval_s[1]>first.global_content_interval_s[1]+1e-8))problems.push({kind:'motion_does_not_cover_parallel_interval',part:x.part,message:'先启动的素材运动未覆盖后启动动作；不能把末姿态保持说成仍在运动。'});}}
 }
 if(problems.length)throw Object.assign(Error('方案未完整保留原需求中的动作或并行时间关系；这是解析方案遗漏，不能把缺项说成用户未说明。'),{code:'MODEL_COVERAGE',details:{problems}});
 return{status:'PASS',required_motions:families,delayed_parallel:relation,actual_sources:flat.map(t=>t.action.source_id)};
}
module.exports={mentions,delayed,audit,family,waveChoices,durationRequests};
