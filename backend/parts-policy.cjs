'use strict';
function preflight(text){
 if(/与.{0,15}(?:前一|上一|第[一二两三四五六七八\d]+)(?:个)?阶段.{0,12}(?:并行|重叠)|阶段.{0,12}结束前\s*(?:\d+(?:\.\d+)?|[一二两三四五六半])\s*秒.{0,8}(?:开始|启动)/.test(text))return{decision:'unsupported',message:'当前各阶段按顺序执行，不能让后一阶段在前一阶段结束前启动。不同部位的并行应放在同一个阶段。',question:'可以改为上一阶段完成后再开始，或把需要同时执行的部位放到同一阶段；请明确选择后再制作。',suggestions:[],patch:{},evidence:[],spec:null,stages:[],notes:[],defaults_applied:[],input:text,failure_kind:'capability_limit',validation_error:{code:'UNSUPPORTED_STAGE_OVERLAP',message:'要求跨阶段重叠，当前制作工具只支持阶段内按部位并行。'}};
 return null;
}
function metadataEvidence(raw,text){
 if(!Array.isArray(raw?.evidence))return{decision:raw,ignored:[]};
 const copy=structuredClone(raw),ignored=[];
 copy.evidence=copy.evidence.filter(e=>{if(!/^stages\.\d+\.(?:text|tracks\.\d+\.text)$/.test(e?.field||''))return true;const value=e.field.split('.').reduce((o,k)=>o?.[k],copy.patch);if(typeof value!=='string'||typeof e.quote!=='string'||!e.quote.trim()||!text.includes(e.quote)||!value.includes(e.quote))return true;ignored.push(e.field);return false;});
 return{decision:copy,ignored};
}
function folded(s){const chars=[],offsets=[];for(let i=0;i<s.length;i++){const c=s[i];if(/\s/.test(c)){const next=s.slice(i).match(/^\s*(.)/)?.[1];if(/[\d.]/.test(chars.at(-1)||'')&&/[\d.]/.test(next||'')){chars.push(' ');offsets.push(i);}continue;}chars.push(({'，':',','：':':','；':';','“':'"','”':'"','‘':"'",'’':"'"})[c]||c);offsets.push(i);}return{text:chars.join(''),offsets};}
function exactSpan(original,quote){
 if(typeof quote!=='string'||!quote.trim())return null;if(original.includes(quote))return quote;
 const a=folded(original),b=folded(quote),at=a.text.indexOf(b.text);if(at<0||a.text.indexOf(b.text,at+1)>=0)return null;
 // Repair presentation differences only; no synonyms, omitted words, number
 // changes, reordered clauses or disjoint fragments are accepted.
 return original.slice(a.offsets[at],a.offsets[at+b.text.length-1]+1);
}
function prepareEvidence(raw,text){
 const d=structuredClone(raw),adjustments=[];if(!Array.isArray(d?.patch?.stages)||!Array.isArray(d.evidence))return{decision:d,adjustments};
 // A literal final return command is an end transition, not a hold of the
 // previous pose. Resolve this only for a pure, zero-extra-time return phase.
 const lastIndex=d.patch.stages.length-1,final=d.patch.stages[lastIndex],partGroups=require('./parts-catalog.cjs').parts;
 const finalText=typeof final?.text==='string'&&exactSpan(text,final.text),returnTime=finalText&&finalText.match(/(?:用时|时长|连接时长|衔接时间|过渡时间)(?:为)?\s*(\d+(?:\.\d+)?)\s*秒/);
 const pureReturn=finalText&&/(?:回到|回归|回|过渡至|恢复到).{0,6}(?:统一待机|P_STANDBY)/.test(finalText)&&!/再做|然后做|停顿|停留|保持(?:上一|当前|末态|末帧)|保持\s*\d|重复|挥|摇|点头|歪头|转头|叉腰/.test(finalText);
 const finalEnd=d.patch.end_pose||final?.end_pose,seconds=Number(returnTime?.[1]);
 const endMatches=e=>!e||e.mode==='configured_standby'&&e.transition_s===seconds&&Object.keys(e).every(k=>['mode','transition_s'].includes(k));
 if(lastIndex>0&&pureReturn&&returnTime&&endMatches(d.patch.end_pose)&&endMatches(final.end_pose)){
  const coverage=(final.tracks||[]).flatMap(t=>partGroups[t.part]||[]);
  const emptyHold=Object.keys(final).every(k=>['text','tracks','end_pose','tail_hold_s'].includes(k))&&!(final.tail_hold_s>0)&&final.tracks?.length&&final.tracks.every(t=>t.action?.kind==='hold_current'&&Object.keys(t.action).length===1&&Object.keys(t).every(k=>['text','part','action'].includes(k)))&&coverage.length===8&&new Set(coverage).size===8;
  if(emptyHold){d.patch.end_pose={mode:'configured_standby',transition_s:seconds};d.patch.stages.pop();d.evidence=d.evidence.filter(e=>!e.field.startsWith(`stages.${lastIndex}.`));d.evidence.push({field:'end_pose',quote:finalText});adjustments.push({field:'end_pose',kind:'explicit_final_return_not_hold'});}
  else if(finalEnd&&d.patch.end_pose){for(const e of d.evidence)if(e.field===`stages.${lastIndex}.end_pose`||e.field.startsWith(`stages.${lastIndex}.end_pose.`)){const q=exactSpan(finalText,e.quote);if(q){e.field=e.field.slice(`stages.${lastIndex}.`.length);e.quote=q;adjustments.push({field:e.field,kind:'explicit_final_return_reference'});}}}
 }
 // Entry belongs to a track, not its action. Move only an identical,
 // unambiguous object; timing evidence and numeric validation still apply.
 for(const[i,s]of d.patch.stages.entries())for(const[j,t]of(s.tracks||[]).entries()){
  const entry=t.action?.entry;if(!entry||typeof entry!=='object'||Array.isArray(entry)||Object.keys(entry).some(k=>k!=='duration_s')||!Number.isFinite(entry.duration_s))continue;
  if(t.entry!==undefined&&JSON.stringify(t.entry)!==JSON.stringify(entry))continue;
  t.entry=entry;delete t.action.entry;const old=`stages.${i}.tracks.${j}.action.entry`,next=`stages.${i}.tracks.${j}.entry`;
  for(const e of d.evidence)if(e.field===old||e.field.startsWith(old+'.'))e.field=next+e.field.slice(old.length);
  adjustments.push({field:next,kind:'entry_schema_location'});
 }
 // Equivalent schema correction: a final pure return-to-standby instruction
 // may be mistakenly nested as stage.end_pose. It is the global final return,
 // not a zero-duration hold stage. Extra movements/holds/timing are never lost.
 const n=d.patch.stages.length-1,tail=d.patch.stages[n],end=tail?.end_pose,groups=require('./parts-catalog.cjs').parts;
 const endTime=end&&typeof tail.text==='string'&&[...tail.text.matchAll(/(?:时长|连接|过渡)(?:为)?\s*(\d+(?:\.\d+)?)\s*秒/g)].some(m=>Number(m[1])===end.transition_s);
 const coverage=(tail?.tracks||[]).flatMap(t=>groups[t.part]||[]);
 if(n>0&&!d.patch.end_pose&&end?.mode==='configured_standby'&&Object.keys(end).every(k=>['mode','transition_s'].includes(k))&&endTime&&/P_STANDBY|统一待机/.test(tail.text)&&Object.keys(tail).every(k=>['text','tracks','end_pose'].includes(k))&&tail.tracks?.length&&tail.tracks.every(t=>t.action?.kind==='hold_current'&&Object.keys(t.action).length===1&&Object.keys(t).every(k=>['text','part','action'].includes(k)))&&coverage.length===8&&new Set(coverage).size===8){
  d.patch.end_pose=end;d.patch.stages.pop();const prefix='stages.'+n+'.';d.evidence=d.evidence.flatMap(e=>e.field.startsWith(prefix+'end_pose')?[{...e,field:e.field.slice(prefix.length)}]:e.field.startsWith(prefix)?[]:[e]);adjustments.push({field:'end_pose',kind:'final_standby_schema_location'});
 }
 for(const [i,s]of d.patch.stages.entries()){
  if(typeof s.text==='string'){const q=exactSpan(text,s.text);if(q&&q!==s.text){s.text=q;adjustments.push({field:'stages.'+i+'.text',kind:'presentation_span'});}}
  if(!Array.isArray(s.tracks))continue;
  for(const[j,t]of s.tracks.entries())if(typeof t.text==='string'&&typeof s.text==='string'){const q=exactSpan(s.text,t.text);if(q&&q!==t.text){t.text=q;adjustments.push({field:'stages.'+i+'.tracks.'+j+'.text',kind:'presentation_span'});}}
 }
 for(const e of d.evidence){const m=e?.field?.match(/^stages\.(\d+)\./),area=m&&d.patch.stages[Number(m[1])]?.text||text;if(typeof area!=='string')continue;const q=exactSpan(area,e.quote);if(q&&q!==e.quote){e.quote=q;adjustments.push({field:e.field,kind:'presentation_quote'});}}
 // Explicit words in each track are independent evidence. Missing model
 // bookkeeping does not make the user's named body part ambiguous.
 const partWords={head:/头部|\bhead\b/,arms:/双臂|双手|两只手|\barms\b/,left_arm:/左臂|左手|\bleft_arm\b/,right_arm:/右臂|右手|\bright_arm\b/,head_yaw:/左右转头|左右转动|\bhead_yaw\b/,head_pitch:/俯仰|\bhead_pitch\b/,head_roll:/歪头|\bhead_roll\b/,head_lift:/升降|\bhead_lift\b/};
 for(const[i,s]of d.patch.stages.entries())for(const[j,t]of(s.tracks||[]).entries()){
  if(typeof t.text!=='string'||!s.text?.includes(t.text))continue;const p=`stages.${i}.tracks.${j}`;
  if(!d.evidence.some(e=>e.field===p+'.part')&&partWords[t.part]?.test(t.text)){d.evidence.push({field:p+'.part',quote:t.text});adjustments.push({field:p+'.part',kind:'explicit_part_reference'});}
  if(t.action?.kind==='hold_current'&&/保持|沿用|仍|继续|不动/.test(t.text)&&/上一|末态|末帧|当前|结束.{0,5}姿态/.test(t.text)&&!d.evidence.some(e=>(e.field===p+'.action'||e.field===p+'.action.kind')&&/保持|沿用|仍|继续|不动/.test(e.quote))){d.evidence.push({field:p+'.action.kind',quote:t.text});adjustments.push({field:p+'.action.kind',kind:'explicit_hold_reference'});}
 }
 // Shared source sentences often apply the same labeled parameters to several
 // part tracks. Copy missing references from each track's own literal text;
 // numeric validation still verifies the chosen value against that text.
 for(const[i,s]of d.patch.stages.entries())for(const[j,t]of(s.tracks||[]).entries())if(typeof t.text==='string'&&s.text.includes(t.text)&&t.action?.kind==='source'){
  for(const[key,re]of Object.entries({amplitude:/幅度\s*(?:调到|调整到|设为|缩小到|减小到|放大到|增大到|变为原来的|变为|为|缩小|减小|增大|放大|提高|降低)?\s*\d+(?:\.\d+)?\s*(?:倍|%|％)?/,tempo:/节奏(?:倍数)?\s*(?:放慢到|加快到|调到|调整到|为|是|设为)?\s*\d+(?:\.\d+)?\s*(?:倍)?/,repeat:/(?:重复|播放|做)\s*(?:总共|完整|连续)?\s*(?:[一二两三四]|\d+)\s*(?:组|遍)?/})){
   const field=`stages.${i}.tracks.${j}.action.${key}`;if(t.action[key]===undefined||d.evidence.some(e=>e.field===field||field.startsWith(e.field+'.')))continue;const match=t.text.match(re);if(match){d.evidence.push({field,quote:match[0]});adjustments.push({field,kind:'explicit_labeled_parameter_reference'});}
  }
 }
 for(const[i,s]of d.patch.stages.entries())for(const[j,t]of(s.tracks||[]).entries()){
  const p='stages.'+i+'.tracks.'+j,a=t.action;if(!a||d.evidence.some(e=>e.field===p+'.action'||e.field===p+'.action.kind'))continue;
  let quote=null;
  if(a.kind==='source'||a.kind==='pose'){
   const key=a.kind==='source'?'source_id':'pose_id',id=a[key];
   const candidates=d.evidence.filter(e=>e.field===p+'.action.'+key&&typeof e.quote==='string'&&typeof s.text==='string'&&s.text.includes(e.quote));
   const catalog=require('./parts-catalog.cjs'),item=(a.kind==='source'?catalog.catalog:catalog.poses).find(x=>x.id===id);
   quote=item&&candidates.find(e=>[item.id,item.name,...(item.aliases||[])].some(name=>e.quote.includes(name)))?.quote;
  }else if(a.kind==='hold_current'&&typeof t.text==='string'&&s.text.includes(t.text)&&/保持|沿用|仍|继续|不动/.test(t.text)&&/上一|末态|末帧|当前|结束.{0,5}姿态/.test(t.text))quote=t.text;
  if(quote){d.evidence.push({field:p+'.action.kind',quote});adjustments.push({field:p+'.action.kind',kind:'derived_from_explicit_action_reference'});}
 }
 // A final pure-standby phase with an explicit transition duration must not
 // silently use the 0.6-second default. Only copy an unambiguous literal time.
 const last=d.patch.stages.at(-1),i=d.patch.stages.length-1;
 if(last?.tracks?.length&&last.tracks.every(t=>t.action?.kind==='pose'&&t.action.pose_id==='P_STANDBY')&&/收稳|过渡|回.{0,4}待机/.test(last.text)&&!/停顿|停留|保持\s*\d/.test(last.text)){
  const times=[...last.text.matchAll(/(?:时长|连接|过渡)(?:为)?\s*(\d+(?:\.\d+)?)\s*(?:秒)?(?=[，,。；;\s]|$)/g)];
  if(times.length===1)for(const[j,t]of last.tracks.entries())if(t.entry===undefined){t.entry={duration_s:Number(times[0][1])};const field=`stages.${i}.tracks.${j}.entry.duration_s`;d.evidence.push({field,quote:times[0][0]});adjustments.push({field,kind:'explicit_final_transition_time'});}
 }
 return{decision:d,adjustments};
}
function checkCapabilityClaim(d){
 if(d?.decision==='unsupported'||d?.decision==='clarify'&&/不支持|禁止|超出.{0,8}范围|不可.{0,10}hold_current|必须.{0,10}end_pose|不能.{0,8}(?:引用|保持|输入|使用)/i.test((d.message||'')+' '+(d.question||'')))throw Object.assign(Error('模型尚未给出可执行方案；其“不支持”解释未经本地能力确认。已登记的中文名/ID、部位独立控制和上一阶段末态保持均可解析。不能把解析失败说成引擎不支持，请按能力目录重新整理；确有歧义则只询问具体缺项。'),{code:'MODEL_CAPABILITY_UNCONFIRMED'});
}
module.exports={preflight,metadataEvidence,prepareEvidence,exactSpan,checkCapabilityClaim};
