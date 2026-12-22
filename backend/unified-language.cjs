'use strict';
// Clause ownership is derived from the original text, before either planner responds.
const V=require('./plan-version.cjs'),Eye=require('./eye-plan.cjs'),Body=require('./body-group-language.cjs'),N=require('./motion-semantics.cjs').number;
const fail=(message,details)=>{throw Object.assign(Error(message),{code:'UNIFIED_REQUIREMENT',details});};
const bodyAction=s=>/(?:左手|右手|双手|两手|手臂|左臂|右臂|头部|头).{0,12}(?:挠|叉腰|腰侧|头侧|抬|放|转|挥|点头|摇头)|换一边|交换两手|第[一二两三四五六七八九十\d]+段.{0,12}(?:停留|停顿)/.test(s)&&!/(?:身体动作|头部|双手|两手).{0,8}(?:照旧|不变)$/.test(s);
function selectedMessage(c,run){const rows=(c.messages||[]).filter(m=>m.role==='assistant'&&['PASS','PASS_WITH_WARNINGS'].includes(m.result?.status)&&!m.task_cancelled&&!['error','cancelled'].includes(m.status));return rows.find(m=>m.result.run_id===(run||c.taskStore?.selected_eye_run?.run_id))||rows.at(-1);}
function candidate(text,c={},baseRunId){const prior=selectedMessage(c,baseRunId),combo=!!(prior?.parsed?.eye_plan||prior?.parsed?.unified_plan||prior?.result?.eye_summary);return Eye.requested(text)&&bodyAction(text)||combo&&Body.isEdit(text)&&bodyAction(text)||!!prior?.parsed?.unified_plan&&(Eye.requested(text)||bodyAction(text))&&!/解释|为什么|取消|停止|说明一下/.test(text);}
function split(input,{hasParent=false}={}){
 const clauses=[],unresolved=[];let ordinal=1;
 for(const m of input.matchAll(/[^，,；;。！？]+/g)){
  const text=m[0].trim(),leading=m[0].indexOf(text),source={quote:text,start:m.index+leading},explicit=text.match(/第([一二两三四五六七八九十\d]+)(?:段|阶段)/);if(explicit)ordinal=N(explicit[1]);else if(/接着|随后|然后/.test(text)&&/换一边|交换两手|下一段/.test(text))ordinal++;
  if(!text)continue;if(/^(?:基于|使用|选中|以)?第[一二三四五六七八九十\d]+(?:个)?版$/.test(text)){clauses.push({source,owner:'version_selection',normalized:text,stage_ordinal:null});continue;}const keep=/不变|照旧|保留|保持原样/.test(text)&&!/(?:改|增加|减少|少做)/.test(text)&&!/(?:总时长|整个动作|完整动作).*[\d一二两三四五六七八九十半]+秒/.test(text),eye=Eye.requested(text),body=bodyAction(text);
  if(keep){clauses.push({source,owner:'shared_preservation',stage_ordinal:explicit?ordinal:null,normalized:'其他不变'});continue;}
  if(/声音|发声|说话|真实接触|实际接触|必须接触|发光|颜色|红色|蓝色|绿色|变色|情绪评分/.test(text)||eye&&!/眨|看向|望向|注视|视线/.test(text)){unresolved.push({...source,reason:'当前组合仅包含既有身体工具与逻辑眨眼、视线，不能完成此附加要求'});continue;}
  const time=/(?:总时长|整个动作|完整动作).*[\d一二两三四五六七八九十半]+秒/.test(text),fixed=/不动|固定|不要点头|禁止点头/.test(text);
  if(time){clauses.push({source,owner:'shared_duration',normalized:text,stage_ordinal:null});continue;}
  if(eye&&body){const at=text.search(/眨|看向|望向|视线|注视|(?:双眼|左眼|右眼|眼睛)/),left=text.slice(0,at).replace(/(?:并且|同时|并|且|时)+$/,'');if(at<=0||!left||!bodyAction(left))unresolved.push({...source,reason:'同一片段的身体与眼部责任无法唯一分开，请用逗号说明动作及同步关系'});else{clauses.push({source:{quote:left,start:source.start},owner:'body',normalized:left,stage_ordinal:ordinal});clauses.push({source,owner:'eye',normalized:'第'+ordinal+'段'+(/挠头时/.test(text)?'开始挠头时':'')+text.slice(at),stage_ordinal:ordinal,derived_prefix:true});}continue;}
  if(eye){clauses.push({source,owner:'eye',stage_ordinal:ordinal,normalized:explicit?text:'第'+ordinal+'段'+text,derived_prefix:!explicit});continue;}
  if(body||fixed||/回(?:到)?待机|回位|回正|中途不要回待机|疑惑|拿不定主意|接着换一边|随后换一边/.test(text)){clauses.push({source,owner:'body',normalized:text,stage_ordinal:ordinal});continue;}
  unresolved.push({...source,reason:'尚不能定位该实质要求属于身体、眼部或保留约束'});
 }
 const shared=clauses.filter(x=>x.owner.startsWith('shared')),body=clauses.filter(x=>x.owner==='body'),eye=clauses.filter(x=>x.owner==='eye');
 const edit=hasParent&&(Body.isEdit(input)||/只把|照旧|其他不变|其它不变|保留/.test(input))&&!/新建|重新创作|另做|新的动作/.test(input);
 const request=xs=>xs.length?[...xs.map(c=>c.normalized),...shared.map(c=>c.normalized)].join('，')+'。':null;
 const r={schema:'unified-requirements-1',original_input:input,mode:edit?'modify':'create',clauses,body_request:request(body),eye_request:request(eye),body_operation:body.length?(edit?'modify':'create'):'preserve',eye_operation:eye.length?(edit?'modify':'create'):'preserve',shared_constraints:shared,unresolved};
 if(r.mode==='create'&&!r.body_request&&hasParent)r.mode='add_eyes';if(!r.body_request&&!r.eye_request)r.unresolved.push({quote:input,start:0,reason:'没有可执行的身体或眼部要求'});
 if(r.mode==='create'&&r.body_operation==='create')r.eye_operation=eye.length?'create':'preserve';
 r.identity_sha256=V.hash({...r});return r;
}
function verify(r,input){const expected=split(input,{hasParent:r.mode!=='create'});if(V.hash(r)!==V.hash(expected))fail('完整原话拆分账本不一致');for(const row of r.clauses)if(input.slice(row.source.start,row.source.start+row.source.quote.length)!==row.source.quote)fail('子请求原话引用不能定位',row);if(r.unresolved.length)fail('完整组合尚有未处理要求：'+r.unresolved.map(r=>r.reason+'：'+r.quote).join('；'),r);return r;}
module.exports={candidate,split,verify,bodyAction,selectedMessage,fail};
