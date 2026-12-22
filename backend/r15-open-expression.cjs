'use strict';

// This is a transport/prompt optimization. It never selects a pose, changes a
// requested constraint, or decides whether a conversational turn may publish.
const POLICY='quick-create-1';
const creativeInvitation=/^(?:(?:请|帮我|给我|给机器人|想要|想做)\s*)?(?:生成|设计|创作|做|来|想要|新建|另做|另起)?\s*(?:一[个组段套]|个|点儿?)/u;
const colloquialInvitation=/^(?:(?:请|帮我|给我)\s*)?(?:来|做|生成|设计|创作)\s*[段组套]/u;
const shortInvitation=/^(?:(?:请|帮我|给我)\s*)?(?:来|做|生成|设计|创作)\s*一?(?:小|短)[段组套个]/u;
const delegatedInvitation=/^(?:(?:请|麻烦|帮我|给我|给机器人)\s*)*(?:(?:我)?(?:想要|想|希望|要)\s*)?(?:(?:做|来|生成|设计|创作|新建)\s*)?(?:一(?:[小短]?[段组套个]|次)|(?:小|短)[段组套]|个)\s*/u;
const actionCourtesy=/^(?:能不能|能否|能|可不可以|可以)(?:请你|帮我|给我|麻烦你)\s*(?=(?:做|来|生成|设计|创作|新建))/u;
// Qualify the optional-details path only when the user delegates the whole
// performance. A concrete action, restriction, relation or old version
// reference keeps the measured contract, even when the request names a mood.
function flexibleGoal(text,{rhythms=true,sequence=true,scene=false,typedScene=false,sceneEntry=false,actionRequest=false,directQuestion=false,sceneBudget=false}={}){
 if(typeof text!=='string')return null;
 const goal=text.trim();
 const polite=actionRequest?actionCourtesy.exec(goal):null;
 const questionEnding=directQuestion?/(?:[吗么]呢?[？?]?|[？?])\s*$/u:/(?:吗|么)[呢]?[？?]?\s*$/u;
 const requestBody=polite?goal.slice(polite[0].length).replace(questionEnding,''):goal;
 const acting=scene&&/^(?:(?:请|麻烦|帮我)\s*)*(?:(?:表演|演绎)(?:一下|一[段组]|个)?|演(?:一下|一[段组]|个))\s*/u.exec(requestBody);
 const invitation=sceneEntry?delegatedInvitation.exec(requestBody)||acting:null;
 const requested=invitation?requestBody.slice(invitation[0].length):requestBody;
 // In a delegated story, sentence-final “一下” can mark an informal reaction.
 // Concrete gestures, other counts and timing still use the measured path.
 const colloquialBeat=sceneBudget&&!/(?:甩|摆|点|拍|晃|转|扭|瞥|颔首|鞠躬)一下/u.test(requested);
 // Narrative idioms contain a body word without asking for any body movement.
 const literal=acting?requested.replace(/摸不着头脑|一头雾水|没头没脑/gu,''):requested;
 const constraints=colloquialBeat?literal.replace(/(?<![零〇一二两三四五六七八九十百\d])一下(?=[，,。！!、\s]|然后|随后|再|$)/gu,'')
  .replace(/(?<=[、，,])\s*一下(?=[\p{Script=Han}])/gu,''):literal;
 const prohibition=rhythms?
  /别(?:再)?(?:动|做|改|碰|加|换|把|让|转|升|降|回|跟|开|太|超过|走|摆|眨|闭|有|看)|(?:不能|不得)(?:再)?(?:超过|改|动|碰|加|用|省|停止)/u:
  /别|不能|不得/u;
 const asksForExplanation=scene?
  /(?:^|[，,。；;])\s*(?:(?:还要|并|请|先|再|顺便|给我|帮我)\s*)*(?:解释|讨论|说明|分析|告诉我)(?:一下|下|为什么|怎么|这个|原因)/u.test(goal):
  /解释|讨论/u.test(goal);
 if(!goal||[...goal].length>80||!(invitation||creativeInvitation.test(goal)||scene&&colloquialInvitation.test(goal)||typedScene&&shortInvitation.test(goal))||
    (!acting&&!/动作|表现|表情/u.test(goal))||prohibition.test(goal)||
    (!sequence?/先/u.test(goal):!scene&&/(?<!原|事|预|优|领|争|首)先/u.test(goal))||
    (!scene&&/随后|之后|然后/u.test(goal))||asksForExplanation||
    /[？?；;\n\d０-９]|[零〇一二两三四五六七八九十百半几]+\s*(?:次|下|拍|秒|度|回合|遍)|左|右|头|脑袋|臂|胳膊|手|肩|腰|眼|视线|目光|眼皮|嘴|眉|脸|脚|腿|身体|抬|举|挥|眨|睁|闭|眯|歪|仰|蹲|俯身|转向|转身|旋转|跨|滑动|推开|拉开|伸出|缩回|走|跑|跳|位移|移动|前进|后退|回位|回正|回到|复位|同时|同步|一起|依次|到位|保持|停住|停顿|放下|不要|不做|不动|只用|只让|只动|只做|必须|但要|尽量|越快|幅度|速度|节奏|修改|替换|照旧|沿用|参考|原来|上次|刚才|之前|当前|父版|上一版|上一稿|上一轮|原版|这版|为什么|怎么|能否|能不能/u.test(constraints))return null;
 return goal;
}
function profile(text,{compact=false}={}){
 if(typeof text!=='string')return null;
 const line=text.trim().replace(/^(?:请)?(?:另起|新建|另做)(?:一个|一组|一段)?(?:新)?动作[，,：:。]\s*/u,'').replace(/[。！!.]+$/u,'');
 if(!line||[...line].length>38||/[，,；;。！？?!\n]|(?:秒|回合|度|期间)|然后|再|随后|同时|直到|之前|之后|保持|别动|不要|只能|除了|不能|不许|先|回位/u.test(line))return null;
 // Positive invitation to invent an expression, with no named track or spatial
 // target. Other short requests retain the ordinary complete action vocabulary.
 if(!/[0-9０-９]|[零一二两三四五六七八九十]+(?:下|次|拍|遍)|[？?]|怎么|为什么|说明|解释|讨论|不要|不动|不变|但|必须|只用|只让|头|臂|眼|手|肩|腰|视线|[左右上下前后]方|向[左右上下前后]|到位/u.test(line)&&
    (/表达|表现|显得|显出|流露|情绪|心情|看起来|看上去|展现|庆祝|欢呼/u.test(line)||
     compact&&independentInvitation(line)&&line.endsWith('动作')&&
     !/脚|腿|身体|转身|转圈|走|跑|跳|停|持续|同步|动作幅度|角度|节拍|左右|上下|前后|各|只/u.test(line)))return 'expression';
 return 'short';
}
const guide=[
 '你是Migo动作助手。先读原话。如果只给情绪、氛围或风格，直接即兴设计一段看得出这种感觉的短动作，自选部位、姿态、幅度、节奏和组合，每次可换设计。不要询问这些自由细节。只输出紧凑 JSON。',
 '新建用 {action:"draft",task_relation:"new_commission",intent:{requirements:[{origin:"user_explicit",predicate:"design_intent",label:"原话里的情绪"}]},plan:{operation:"create",tasks:[],eyes:[]}}。填至少一条有明显变化的轨道。身体用 {name,part,tool:"move",pose,duration_s}；part 为 head/arms/left_arm/right_arm，头 yaw/pitch/roll 与臂 upper/lower 用 −1..1。pose 只填需要动的轴。往返可加 round_trip:true,cycles:1。眼部可用 {name,side:"both",kind:"smile",level:0.8,at:{at_s:0}} 或 gaze/direction、blink/cycles。默认回待机。',
 '无指定时间时，同一部位的连续 move 按先后顺序写，省略 start；要停顿就写 hold_s。单次动作优先用少量清楚的动作和表情。',
 '只有本轮确实委托制作才提交草稿。如果原话另有具体条件，务必全部保留；需要详细设计可交 {action:"design",operation:"create"}。解释用 answer/text，关键选择缺失才 ask_user/text/reason，修改已有版用 design/modify。'
].join('\n');
const compactInstruction=({implicitMove=false,actionList=false}={})=>[
 '你是Migo动作助手。用户委托制作时直接设计简短、清楚的情绪或场景动作，自选部位、幅度和节奏。只输出一个 JSON。',
 '格式 {action:"draft",task_relation:"new_commission",intent:{requirements:[{predicate:"design_intent",label:"原话的创作目标"}]},plan:{operation:"create",tasks:[]'+(actionList?'':',eyes:[]')+'}}。'+
 (actionList?'身体动作和眼部事件都放在 tasks，每项只写一次。':'')+
 '定性目标可省略 origin。明确的方向、次数、部位或时序必须保留；短接口表达不了就答 {action:"design",operation:"create"}。',
 (implicitMove?
  '身体 move 填 name,part,pose,duration_s，可省 tool。部位 head/arms/left_arm/right_arm。按机器人自身方向，头 yaw 正左、pitch 负仰、roll 正左歪，臂 upper/lower。角轴用 −1..1。 ':
  '身体 move 填 name,part,pose,duration_s。部位 head/arms/left_arm/right_arm，头 yaw/pitch/roll、臂 upper/lower 用 −1..1，只填动的轴。 ')+
  '往返用 round_trip:true,cycles；duration_s 是全部往返的运动时间。无指定时间时同部位依次衔接，停顿用 hold_s。',
 '眼部用 name,side,kind,at；side 为 left/right/both，at 为 {at_s:0} 或 {task,event}。笑眼 smile 和眼睑 eyelid 用 level:0..1；视线 gaze 用 direction，眨眼 blink 用 cycles。默认回待机。普通提问用 answer/text，确需选择用 ask_user/text/reason，修改用 design/modify。'
].join('\n');
const compactGuide=compactInstruction(),firstPassGuide=compactInstruction({implicitMove:true});
const bailianShapeInstruction=({actionList=false}={})=>[
 '以下只示范字段。动作、幅度和节奏按用户原话设计。'+(actionList?'身体动作':'tasks 的每项')+'直接放 name、part、tool、pose、duration_s。',
 '头部示例 {"name":"抬头","part":"head","tool":"move","pose":{"pitch":-0.2},"duration_s":0.4}。',
 '双臂示例 {"name":"打开双臂","part":"arms","tool":"move","pose":{"upper":0.5,"lower":0.3},"duration_s":0.8}。upper 和 lower 各填一个数字，物理方向是设计目标，不能填成关节数值里的对象。',
 '笑眼示例 {"name":"笑眼","side":"both","kind":"smile","level":0.8,"at":{"at_s":0}}。eyelid 同样填数字 level；blink 只填整数 cycles。'
].join('\n');
const bailianShapeGuide=bailianShapeInstruction();
const bailianActionGuide=compactInstruction({implicitMove:true,actionList:true})+'\n'+bailianShapeInstruction({actionList:true});
function independentInvitation(text){
 return /^(?:请|帮我)?(?:生成|设计|创作|新建|另做|另起)(?:一个|一组|一段|一套)/u.test(text)&&
  !/上次|之前|原来|上一个|原版|当前|照旧|它|基础上|接着|保留|改为|改成|类似|相同|刚才|这个|那个/u.test(text);
}
function freeDesign(text,requirements,{compact=false,flexible=false,rhythms=false,sequence=false,scene=false,typedScene=false,sceneEntry=false,actionRequest=false,directQuestion=false,sceneBudget=false}={}){
 const relevant=requirements.filter(r=>r?.origin!=='system_design');
 const goals=compact&&!flexible?requirements:relevant;
 return (profile(text,{compact})==='expression'||flexible&&flexibleGoal(text,{rhythms,sequence,scene,typedScene,sceneEntry,actionRequest,directQuestion,sceneBudget}))&&
  (flexible?requirements.some(r=>r?.predicate==='design_intent'):goals.length>0)&&
  goals.every(r=>r?.predicate==='design_intent'&&r.origin!=='inherited');
}
module.exports={POLICY,profile,flexibleGoal,guide,compactGuide,firstPassGuide,bailianShapeGuide,bailianActionGuide,independentInvitation,freeDesign};
