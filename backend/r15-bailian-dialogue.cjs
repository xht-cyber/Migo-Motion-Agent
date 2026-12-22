'use strict';

const GUIDE='先决定如何回应本轮。明确的动作委托已经授权制作，包括用户在失败后重新发完整动作需求。直接交草稿，或用 design 进入设计，不再复述并征求制作同意。generation_confirmed 表示已核对同一条待生成要求已获授权；结合其 original_request 执行。征求建议、比较、问原因时用 {action:"answer",text:"直接回答"}；单纯回答时不要承诺已开始制作。用户同意前，前文建议只是参考。关键对象无法确定、要求矛盾或必须放宽目标时，问一个简短的 ask_user(text,reason,choice_kind)。普通幅度、速度和次数自行设计。只有真实的待答问题才用短答续接，已回答的选择不再问。';
const ANSWER='只讨论或解释时直接返回 {"action":"answer","text":"给用户的自然语言答复"}。答复中不写程序字段、内部标识或未测的精确数值。';
const TERMINALS=ANSWER+'缺关键对象时返回 {"action":"ask_user","text":"只问这一点","choice_kind":"subject"}。';
const READ_ONLY_GUIDE='用自然语言直接回答用户。只根据提供的实测和记录描述已生成的动作。当前动作工具支持头、双臂和眼部，不能走路、移动车身或主动让手臂沿前后轴移动；提出替代时使用已有能力。'+ANSWER;

// Recover only a complete read-only answer with a typographic JSON terminator.
// Preserve the literal answer body and never recover a draft or a truncated answer.
function recoverAnswer(content){
 const match=/^\s*\{\s*"action"\s*:\s*"answer"\s*,\s*"text"\s*:\s*"([^"\\\r\n{}]+?)[”"＂]\s*\}\s*[\s\p{Extended_Pictographic}\uFE0F]*$/u.exec(content);
 return match?{action:'answer',text:match[1]}:null;
}

function readOnlyRequest(text){
 const pause=/(?:^|[。！？!?；;，,]\s*)(?:现在|这次|暂时|先|就)?\s*(?:别|不要|不必|不用|不需要|不)\s*(?:再|先|立即)?\s*(?:生成(?:动作(?:文件)?|文件)?|做(?:动作|文件)|制作(?:动作|文件)?|改(?:动作|文件)|修改(?:动作|文件)?)[。！？!?；;，,\s]*(?:$|(?:我(?:想)?|请)?(?:先)?(?:聊|说|讲|问|确认|讨论|解释|分析|回答|说明))/u;
 return pause.test(text)&&!/(?:然后|随后|之后|接着)\s*(?:请|就|再)?\s*(?:帮我)?(?:生成|制作|开始做|修改)/u.test(text);
}

function approvesProposal(text){
 if(/[？?]|如果|假如|是不是|会怎样|能不能|别做|不要做|先别|暂时不/u.test(text))return false;
 const clauses=text.split(/[，,。！!；;\n]/u).map(clause=>clause.trim()).filter(Boolean);
 const approval=clauses.find(clause=>!/^(?:好(?:的|啊|吧)?|行|可以|没问题|同意|确定)$/u.test(clause));
 return /^(?:那就|那么|就|请|麻烦你|我想|我决定)?\s*[照按](?:你(?:刚才|刚刚)?说的(?:方案)?|你(?:刚才|刚刚)?推荐的(?:方案)?|你(?:刚才|刚刚)的方案|这个(?:方案)?|那个(?:方案)?|刚(?:才|刚)(?:说的(?:方案)?|的(?:方案)?|那个)|(?:方案)?[甲乙丙丁A-DＡ-Ｄ]|第[一二三四1234](?:个|种|套)(?:方案)?)(?:(?:来|去)?(?:做出来|做|生成|试|执行|制作)(?:一下|一版|一遍|吧)?|来(?:吧)?)$/iu.test(approval??'');
}

const namedProposalHead={低头:['ParamAngleY',1],点头:['ParamAngleY',1],抬头:['ParamAngleY',-1],仰头:['ParamAngleY',-1],
 摇头:['ParamAngleX',0],转头:['ParamAngleX',0],歪头:['ParamAngleZ',0]};

function proposalHeadRequirement(discussion,confirmation){
 const source=discussion?.user;
 if(!source?.text||/(?:只(?:让|用|要|做)(?:左眼|右眼|双眼|眼睛)|(?:头部|头)(?:继续|全程|保持)?(?:不动|静止)|(?:不|别|无需)(?:再)?(?:低头|点头|抬头|仰头|摇头|转头|歪头)|(?:改|换)成[^，。]*(?:低头|点头|抬头|仰头|摇头|转头|歪头))/u.test(confirmation))return null;
 const clause=source.text.split(/[，。？?；;]/u).find(text=>/(?:用|靠|让)[^，。？?；;]{0,26}(?:低头|点头|抬头|仰头|摇头|转头|歪头)/u.test(text));
 if(!clause||/不做|不用|不靠|不要|并非|别(?:再)?(?:低头|点头|抬头|仰头|摇头|转头|歪头)|或者|还是/u.test(clause))return null;
 const goals=[...new Set(clause.match(/低头|点头|抬头|仰头|摇头|转头|歪头/gu))];
 if(goals.length!==1)return null;
 const [motion]=goals,[channel,sign]=namedProposalHead[motion];
 return {part:'head',motion,channel,sign,quote:clause,source_turn_id:source.id};
}

function proposalHeadProof(requirement,facts){
 if(!requirement)return null;
 const channel=facts?.parts?.head?.channels_observed?.find(row=>row.id===requirement.channel);
 const first=channel?.monotone_legs?.find(leg=>Math.abs(leg.to-leg.from)>1e-6);
 const sign=first?Math.sign(first.to-first.from):0;
 return {requirement,first_motion:first??null,pass:!!(sign&&(!requirement.sign||sign===requirement.sign))};
}

function proposalEyeRequirement(text){
 const clauses=text.split(/[，,。！？!?；;\n]/u).map(x=>x.trim()).filter(Boolean);
 const blink=/^(?:请)?(?:只让|只用|只|让|用|留|保留)?([左右])眼(?:睛)?(?:只|轻轻|轻|再|快速|慢慢)*眨\s*(1[0-2]|[1-9]|十[一二]?|[一二两三四五六七八九])\s*(?:次|下|回)$/u;
 const open=/^(?:请)?(?:让)?([左右])眼(?:睛)?(?:一直|始终|全程|保持|都|继续|从头到尾)*(?:睁着|睁开)$/u;
 const blinks=clauses.map(x=>blink.exec(x)).filter(Boolean),opens=clauses.map(x=>open.exec(x)).filter(Boolean);
 if(blinks.length!==1||opens.length!==1||blinks[0][1]===opens[0][1])return null;
 const [quote,side,count]=blinks[0],cycles={一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10,十一:11,十二:12}[count]??Number(count);
 return {side:side==='左'?'left':'right',open_side:side==='左'?'right':'left',cycles,quote,open_quote:opens[0][0]};
}

function proposalEyeProof(requirement,facts){
 if(!requirement)return null;
 const actual=facts?.eyes?.[requirement.side]?.blinks??null;
 const open=facts?.eyes?.[requirement.open_side];
 return {requirement,actual_count:actual,other_count:open?.blinks??null,other_min_open:open?.open_range?.min??null,
  pass:actual===requirement.cycles&&open?.blinks===0&&open?.open_range?.min>=1-1e-6};
}

function repeatsResolvedSide(decision,selected){
 if(decision?.action!=='ask_user'||!selected?.part)return false;
 const stem=(decision.text??'').trim().replace(/[？?。]+$/u,'');
 const side=selected.part.startsWith('left')?'左':'右';
 const focus=new RegExp('^(?:请问)?(?:你(?:指的是|说的是|指的是用|选的是)|是|你是说)?(?:机器人(?:自己的|自身的|的))?'+side+'(?:手臂|胳膊|臂|手)(?:吗|对吗|对不对)?$','u');
 return focus.test(stem)||stem===(selected.question??'').trim().replace(/[？?。]+$/u,'');
}

function unavailableSuggestion(text){
 const alternatives=/(?:躯干|身体|腰部)(?:轻微|微微|稍微|缓慢|向前|向后|小幅)*[前后]倾|(?:髋部|底盘)(?:微调|转动|移动|前移)|(?:双臂|两臂|手臂|左臂|右臂)[^，。；：]{0,10}(?:前摆|后摆|前伸|后伸|向前伸|向后伸)/u;
 for(const clause of (text??'').split(/[，,。！？!?；;：:\n（）()]/u)){
  const hit=alternatives.exec(clause);
  if(hit&&!/(?:不能|无法|不支持|不要|避免|而非|没有|不必|无需|无须|不用|不需)/u.test(clause.slice(0,hit.index)))return hit[0];
 }
 return null;
}

function technicalAnswer(text){
 return /\b(?:Param(?:Angle\w*|\d+)|evidence_refs|run_id|(?:eye|task|beat)_\d+(?:_\d+)*)\b|\b(?:requirements|target|motion|pose|side|blink)\s*[:=]|(?:角度|关节|眼睑|左眼|右眼)参数|参数(?:恒为|值为|全为)/u.test(text??'');
}

function bindBlinkEdit(raw,parentEyes,normalization=[]){
 if(raw?.action!=='draft'||raw.plan?.operation!=='modify'||raw.plan.edits?.length!==1||
    !Array.isArray(raw.intent?.requirements))return raw;
 const source=raw.plan.edits[0];
 const value=source?.value;
 if(source?.kind!=='replace_eyes'||source.eyes!==undefined||value?.kind!=='blink'||
    !['left','right'].includes(value.side)||!Number.isInteger(value.cycles)||value.cycles<1||value.cycles>12)return raw;
 const selected=(parentEyes??[]).filter(e=>[e.id,e.name].includes(source.target?.task));
 if(selected.length!==1||selected[0].kind!=='blink'||!['left','right'].includes(selected[0].side)||selected[0].side===value.side)return raw;
 const timingKeys=['close_s','closed_s','open_s','gap_s'];
 if(Object.keys(value).some(k=>!['kind','name','side','cycles','at_s',...timingKeys].includes(k)))return raw;
 const outgoing=selected[0].side+'_eye',incoming=value.side+'_eye';
 const stop=raw.intent.requirements.find(r=>r?.origin==='user_explicit'&&r.predicate==='no_blink'&&
  r.parts?.length===1&&r.parts[0]===outgoing&&!r.tasks?.length&&[undefined,0].includes(r.value));
 const start=raw.intent.requirements.find(r=>r?.origin==='user_explicit'&&r.predicate==='blink'&&
  r.parts?.length===1&&r.parts[0]===incoming&&[undefined,value.cycles].includes(r.value)&&
  (!r.tasks?.length||r.tasks.length===1&&r.tasks[0]===value.name));
 if(!stop||!start)return raw;
 const draft=structuredClone(raw),edit=draft.plan.edits[0];
 const timing=Object.fromEntries(timingKeys.filter(k=>value[k]!==undefined).map(k=>[k,value[k]]));
 const {at_s,close_s,closed_s,open_s,gap_s,...eye}=edit.value;
 edit.eyes=[{...eye,...(at_s===undefined?{}:{at:{at_s}}),...(Object.keys(timing).length?{timing}:{})}];
 delete edit.value;
 Object.assign(draft.intent.requirements[raw.intent.requirements.indexOf(stop)],{predicate:'blink_count',value:0,unit:'count'});
 Object.assign(draft.intent.requirements[raw.intent.requirements.indexOf(start)],{predicate:'blink_count',value:value.cycles,unit:'count',
  ...(start.tasks?.length?{tasks:[selected[0].id]}:{})});
 for(const r of draft.intent.requirements)if(r?.predicate==='preserve_body'&&r.parts?.includes('head')&&r.parts.includes('arms')&&
   r.parts.every(part=>['head','arms','torso','legs'].includes(part)))r.parts=['head','left_arm','right_arm'];
 normalization.push({rule:'bailian-selected-blink-edit-value-alias-1',prior_event_id:selected[0].id,from:outgoing,to:incoming,semantic_change:false});
 return draft;
}
const RETURN_GUIDE='新建动作从默认待机姿势开始。未明确指定其他目标时，“回位”“复位”“回正”按各部位的默认待机姿势执行，无需再问。多部位“同时开始回位”说的是同一启动事件，可以直接设计；确有不同的历史或中间姿势需要用户选择时才提问。';

function duplicateReturnChoice(decision,originalRequest,work){
 if(decision?.action!=='ask_user'||decision.choice_kind!=='reference'||!originalRequest)return false;
 const draft=work?.draft;
 if(!draft||draft.operation!=='create'||draft.parent||draft.end!=='standby'||draft.end_scope||
    draft.original_input!==originalRequest)return false;
 const text=typeof decision.text==='string'?decision.text.trim().replace(/[？?]$/u,''):'';
 const options=text.split(/还是|或者|或是/u);
 if(options.length!==2||options.some(option=>/[？?；;。]|中途|中间|上次|上一|刚才|指定|保持|留在|不回/u.test(option)))return false;
 const defaultPose=/回(?:到|至)?(?:机器人(?:的)?|它们(?:的)?|各部位(?:的)?)?(?:(?:默认|初始|起始|原始)?待机|初始|起始|默认|原始)(?:的)?(?:位置|姿态|姿势|状态|位)?[，,\s]*$/u;
 const startOfFirstMove=/(?:各自|分别|各部位|每个部位)[^，,。]{0,24}(?:动作|运动)(?:开始|启动)?前(?:的)?(?:初始|起始|原来)?(?:位置|姿态|姿势|状态)[，,\s]*$/u;
 return defaultPose.test(options[0])&&startOfFirstMove.test(options[1])||defaultPose.test(options[1])&&startOfFirstMove.test(options[0]);
}

function checkReturnQuestion(decision,confirmation,work){
 if(!duplicateReturnChoice(decision,confirmation?.original_request,work))return;
 // Reopen design with the actual default and original commission. Leave the
 // model reply untouched so a later design decision retains its real source.
 require('./r15-contract.cjs').fail('DIALOGUE','新建动作的回位目标已有默认待机姿势，请直接设计。',{
  question:decision.text,return_target:'configured_standby',
  allowed_change:'Use design/create for the already confirmed request. Use the common return event. Ask only if the original request genuinely specifies a different pose whose identity cannot be determined.'
 });
}


function checkInitialReturnQuestion(decision,{text,selected,work}){
 if(decision?.action!=='ask_user'||selected||work?.published_run_id||work?.parent_run_id||
    work?.pending_question||!text||decision.choice_kind&&!['reference'].includes(decision.choice_kind))return;
 const reason=typeof decision.reason==='string'?decision.reason:'',question=typeof decision.text==='string'?decision.text:'';
 const dependency=/共同(?:回位|回正|复位)(?:的)?(?:开始|启动|起点)|(?:起始|初始|默认|标准)(?:的)?(?:待机|姿态|姿势|位)/u;
 if(!dependency.test(reason)||!/(?:回位|复位|回到|回正|起始状态|开始)/u.test(question)||
    !/(?:(?:初始|默认|起始|最开始|标准)(?:的)?(?:待机|姿态|姿势|方向)|(?:当前|中间)姿势)/u.test(question)||
    !/(?:还是|或是|或者)/u.test(question))return;
 // Keep actual non-default references and questions with missing subjects or
 // permissions in the dialogue path. The check supplies only runtime defaults.
 if(/[?？]|(?:某个|特定|指定|之前的|上一次|中间|上一段|第一段|第二段|上一版|当前的|现在的)(?:动作|姿态|姿势|位置|版本)|回到[^，。；]{0,18}(?:时的|结束时)|(?:保持|留在)[^，。；]{0,16}(?:末态|最终姿势)|要(?:左还是右|哪只)/u.test(text)||
    /(?:左臂|右臂|左手|右手|单眼|双眼)[， ]*(?:还是|或是|或者)[， ]*(?:左臂|右臂|左手|右手|单眼|双眼)|(?:超出|机械|权限|可不可|要不要保留)/u.test(question))return;
 require('./r15-contract.cjs').fail('DIALOGUE','新建动作已有默认起姿和回位目标，无需重复向用户确认',{
  question,initial_pose:'configured_standby',return_target:'configured_standby',
  shared_return:'Use the request’s event as the common starting instant, without requiring identical finish times.',
  allowed_fix:'Continue designing this original new action. Only ask a different question when a real choice is still missing.'});
}

const priorReference=/[？?]|[照按依]着|依照|参照|基于|接续|接下来|延续|沿用|现有|前一|原先|刚刚|上一|替换|原动作|这版|这一版|同款/u;
function detachedCommissionLead(text,{separateClause=false}={}){
 const clauses=text.trim().split(/[。！？!?；;，,：:\n]/u).map(clause=>clause.trim()).filter(Boolean);
 const lead=/^(?:(?:接下来|下面|这次|这一回)\s*)?(?:请\s*)?(?:是|做|生成|设计|另做|另起|新建)?\s*(?:一[个组段套])?(?:全新|独立)(?:的)?(?:一[个组段套])?(?:新)?动作$/u;
 const excludes=/^(?:不|不要|不用|别|无需|不必)(?:再)?(?:延用|沿用|接着做|延续|参考|继承|接续)(?:刚才|此前|之前|上(?:一[个次版]|个|次|版)|前一个|原来)(?:的)?(?:动作|那个|版本)?$/u;
 const separate=/^(?:(?:接下来|下面|这次|这一回)\s*)?(?:请\s*)?(?:再另做|另做|另外做|另起|新建)\s*一[份个组段套](?:新的?)?(?:动作)?$/u;
 const unrelated=/^(?:跟|和|与)(?:刚才|之前|前面|前一个|上(?:一?[个次版段组条轮份])|[这那][个版段组条轮份])[^，。]{0,10}(?:无关|没关系|不相关)$/u;
 if(/[？?]/u.test(text))return false;
 let start=1;
 if(!lead.test(clauses[0]??'')){
  if(!separateClause||!separate.test(clauses[0]??'')||!unrelated.test(clauses[1]??''))return false;
  start=2;
 }
 const request=clauses.slice(start).filter(clause=>!excludes.test(clause));
 return request.length>0&&request.every(clause=>!priorReference.test(clause)&&!/(?:参考|利用|保留|照旧|刚才|之前|前面)/u.test(clause));
}

function independentCommission(text,work,{explicitDetachment=false,detachedLead=false,separateClause=false}={}){
 if(!work?.original_commission||work.original_commission.trim()===text.trim())return false;
 if(detachedLead&&detachedCommissionLead(text,{separateClause}))return true;
 const {independentInvitation}=require('./r15-open-expression.cjs');
 const different=/^(?:请\s*)?(?:再(?:做|设计|生成|来)|换)(?:一[个组段套]|个)[^。！？；，,]{0,3}(?:不同|全新|独立|新的)(?:的)?(?:动作)?(?:[。！；，,:：\s]|$)/u;
 const detached=explicitDetachment&&/^(?:请\s*)?(?:另起|另做|另外做|新建|重新做|再做)(?:一[个组段套])?(?:跟|与)(?:刚才|前面|上[一个次版]|原(?:来|版))(?:的动作|的版本|那个)?(?:无关|没关系|不相关)的?(?:新)?动作(?:[。！；，,:：\s]|$)/u.test(text.trim());
 return (detached||independentInvitation(text.trim())||different.test(text.trim()))&&
  !priorReference.test(text);
}

function checkAbandonedDraft(raw,work){
 const body=plan=>Array.isArray(plan?.tasks)?plan.tasks.filter(t=>t&&['arms','left_arm','right_arm','head'].includes(t.part)):[];
 const candidate=body(raw?.plan),prior=body(work?.draft?.model_candidate?.plan);
 if(candidate.length<2||candidate.length!==prior.length)return;
 const comparable=task=>Object.fromEntries(['name','part','tool','start','duration_s','hold_s','cycles'].map(key=>[key,task[key]??null]));
 if(!candidate.every((task,i)=>require('node:util').isDeepStrictEqual(comparable(task),comparable(prior[i]))))return;
 require('./r15-contract.cjs').fail('DESIGN','新动作草稿重复用了上一项委托的整条身体编排，请根据本轮原话重新设计。',{
  stage:'independent_commission_isolation',copied_body_tasks:candidate.length,
  allowed_change:'Design a fresh body or eye action from the current request only. No previous draft or parent is authorized for this new commission.'
 });
}

function terminal(raw){
 const answerEnvelope=raw?.answer==='text'&&typeof raw.content==='string'&&raw.content.trim()&&
  Object.keys(raw).length===2;
 if(answerEnvelope)return {decision:{action:'answer',text:raw.content},normalization:[
  {rule:'bailian-terminal-answer-envelope-1',semantic_change:false}]};
 const aliases=raw?.action==='ask_user'?['question','message','content']:raw?.action==='answer'?['answer','message','content']:[];
 if(!aliases.length)return {decision:raw,normalization:[]};
 const fields=['text',...aliases].filter(field=>Object.hasOwn(raw,field));
 if(!fields.length||fields.some(field=>typeof raw[field]!=='string'||!raw[field].trim()))
  return {decision:raw,normalization:[]};
 const text=raw[fields[0]];
 if(fields.some(field=>raw[field].trim()!==text.trim()))
  require('./r15-contract.cjs').fail('DIALOGUE_FORMAT','回复中有不同的对话文本，请保留唯一的文本。',{
   fields,allowed_fix:'Return the same intended user-facing response once, in text. Do not generate a motion draft.'
  });
 const decision={...raw,text},normalization=[];
 for(const field of fields.filter(field=>field!=='text')){
  delete decision[field];
  normalization.push({rule:'bailian-terminal-text-1',from:field,to:'text',semantic_change:false});
 }
 if(decision.action==='ask_user'&&decision.reason===undefined){
  decision.reason=text;
  normalization.push({rule:'bailian-terminal-question-reason-1',from:'text',to:'reason',semantic_change:false});
 }
 return {decision:normalization.length?decision:raw,normalization};
}

const references=[
 {part:'arm',reference:/那(?:只|个|一只|一边的|边的)(?:手(?:臂)?|胳膊|臂)/u,sided:/[左右](?:边|侧|边的|侧的)?(?:那)?(?:只|条)?(?:手(?:臂)?|胳膊|臂)/u,label:'左臂还是右臂'},
 {part:'eye',reference:/那(?:只|个|一只|一边的|边的)(?:眼睛|眼)/u,sided:/[左右](?:边|侧|边的|侧的)?(?:那)?(?:只)?(?:眼睛|眼)/u,label:'左眼还是右眼'}
];
const sideReferences={
 arm:/那(?:一)?(?:侧|边|只|条)的?(?:手(?:臂)?|胳膊|臂)/u,
 eye:/那(?:一)?(?:侧|边|只)的?(?:眼睛|眼)/u
};
const sideSubjects={arm:/(?:单臂|手臂|胳膊|手)/u,eye:/(?:单眼|眼睛|眼)/u};
const userChooses=/(?:哪(?:只|边|个|侧)|左右)(?:用哪(?:只|边|侧)|由|按|等|让我|我)(?:由|按|等|我|来|稍后|一会儿?|之后|再|自己|选|决定){1,16}(?:选|决定)/u;
const userReservesSide=/(?:哪(?:一)?(?:只|条|边|侧)(?<object>手臂|胳膊|眼睛|手|臂|眼)?|左右(?:侧)?)(?:都?由|交给|交由|留给|等|让我)?\s*我\s*(?:自己|亲自|来|稍后|回头|再|之后|一会儿?){0,5}\s*(?:决定|选定|选择|挑选|指定|做主|定|选|挑)/u;

function unresolvedSubject(decision,{text,selected,clarification,dialogue,quickFlex=false,reservedChoice=false,canonicalSideQuestion=false}){
 const askedSide=canonicalSideQuestion&&decision?.action==='ask_user'&&decision.choice_kind==='subject'&&
  /(?:左[^？?。；]{0,16}(?:还是|或者|或)\s*右|右[^？?。；]{0,16}(?:还是|或者|或)\s*左)/u.test(decision.text||'');
 if(!['design','draft','tool'].includes(decision?.action)&&!askedSide||clarification?.question)return null;
 const reserved=reservedChoice?text.match(userReservesSide):null;
 if(!reserved&&/随便|任意|任选|哪(?:只|边)都|你(?:来)?选/u.test(text))return null;
 const choice=reserved??(quickFlex?text.match(userChooses):null);
 if(selected&&!choice)return null;
 const choiceSubject=choice?text.slice(0,choice.index).split(/[，,。；;\n]/u).map(x=>x.trim()).filter(Boolean).at(-1)??'':'';
 const chosenSubject=reserved?.groups.object??choiceSubject;
 const previous=(dialogue?.turns??[]).filter(t=>!t.failure&&!t.unverified_failure_explanation).map(t=>t.text);
 const missing=references.flatMap(r=>{
  const match=text.match(r.reference)??(quickFlex?text.match(sideReferences[r.part]):null);
  if(choice&&(chosenSubject==='臂'?r.part==='arm':sideSubjects[r.part].test(chosenSubject))&&!r.sided.test(text))
   return [{...r,referenceText:choice[0]}];
  return match&&![text,...previous].some(t=>r.sided.test(t??''))?[{...r,referenceText:match[0]}]:[];
 });
 if(missing.length!==1)return null;
 const [target]=missing;
 return {decision:{action:'ask_user',choice_kind:'subject',text:'你指的是机器人自己的'+target.label+'？',
  reason:'当前对话没有唯一指明这个部位'},subjectEvidence:{policy:'r15-unresolved-subject-1',part:target.part,reference:target.referenceText}};
}

function recentDiscussion(messages,currentTurn,dialogue){
 const current=messages.findLastIndex(m=>m.id===currentTurn);
 const turns=new Map((dialogue?.turns||[]).map(turn=>[turn.id,turn]));
 const discussion=[];
 // Carry advice across clarification, up to the preceding generation,
 // failure or cancellation. Use only persisted, visible messages.
 for(let i=current-1;i>0&&discussion.length<3;i-=2){
  const reply=messages[i],user=messages[i-1];
  const u=turns.get(user.id),a=turns.get(reply.id);
  if(user.role!=='user'||reply.role!=='assistant'||reply.status!=='done'||
    reply.result||reply.task_cancelled||reply.turn_decision?.primary==='cancel'||
    reply.parsed?.r12_plan?.operation==='cancel'||!u?.text||!a?.text||a.unverified_failure_explanation)break;
  if(reply.parsed?.r12_plan?.operation==='clarify')continue;
  if(reply.type!=='explanation')break;
  discussion.unshift({user:{id:u.id,text:u.text},assistant:{id:a.id,text:a.text}});
 }
 return discussion;
}

function reviewContext(dialogue){
 if(!Array.isArray(dialogue?.turns))return dialogue;
 return {...dialogue,turns:dialogue.turns.filter(turn=>turn.role==='user'||!turn.failure&&!turn.unverified_failure_explanation)};
}

function localEditContext(dialogue){
 if(!dialogue?.turns?.length)return null;
 // A fresh API request needs enough conversation to resolve follow-up
 // references. The selected parent's evidence is provided separately.
 const turns=dialogue.turns.filter(turn=>turn.text&&!turn.unverified_failure_explanation&&
  !turn.failure&&!turn.published_run_id).slice(-6).map(({id,role,text})=>({id,role,text}));
 return turns.length?{schema:dialogue.schema,turns,rule:dialogue.rule}:null;
}

function confirmedRetry(messages,currentTurn){
 const current=messages.findLastIndex(m=>m.id===currentTurn&&m.role==='user');
 const work=messages[current+1]?.working_task_before;
 if(!['RECOVERABLE_FAILURE','WAITING_USER'].includes(work?.status)||work.published_run_id)return null;
 const original=work.user_turns?.find(t=>t.text===work.original_commission);
 if(!original||!messages.slice(0,current).some(m=>m.role==='user'&&m.id===original.id&&m.text===original.text))return null;
 const text=messages[current].text;
 const explicitConfirmation=/^(?:开始生成|直接生成|生成动作)(?:吧)?[。！!]?$/u.test(text);
 const restated=text===original.text;
 if(work.pending_question){
  const pending={action:'ask_user',text:work.pending_question,choice_kind:work.pending_choice_kind};
  return restated&&duplicateReturnChoice(pending,original.text,work)?
   {original_request:original.text,source_turn_id:original.id,kind:'repeated_commission',stale_return_question:work.pending_question}:null;
 }
 if(work.status!=='RECOVERABLE_FAILURE')return null;
 if(!restated&&!(explicitConfirmation&&messages[current-2]?.text===original.text&&
    messages[current-1]?.type==='explanation'&&messages[current-1]?.status==='done'))return null;
 return {original_request:original.text,source_turn_id:original.id,kind:restated?'repeated_commission':'confirmed_commission'};
}

module.exports={GUIDE,TERMINALS,READ_ONLY_GUIDE,RETURN_GUIDE,checkReturnQuestion,checkInitialReturnQuestion,independentCommission,checkAbandonedDraft,terminal,readOnlyRequest,approvesProposal,repeatsResolvedSide,unavailableSuggestion,technicalAnswer,recoverAnswer,bindBlinkEdit,unresolvedSubject,recentDiscussion,localEditContext,confirmedRetry,reviewContext,proposalHeadRequirement,proposalHeadProof,proposalEyeRequirement,proposalEyeProof};
