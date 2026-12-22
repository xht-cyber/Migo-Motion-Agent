'use strict';
const aliases={head_yaw:['head_yaw','左右转头','转头'],head_pitch:['head_pitch','俯仰'],head_roll:['head_roll','歪头'],head_lift:['head_lift','升降'],right_arm:['right_arm','右臂','右手'],left_arm:['left_arm','左臂','左手'],arms:['arms','双臂','双手','两只手'],head:['head','头部']};
const label={head_yaw:'转头',head_pitch:'俯仰',head_roll:'歪头',head_lift:'升降',right_arm:'右臂',left_arm:'左臂',arms:'双臂',head:'头部',all:'全部部位'};
const parameters={amplitude:'幅度',tempo:'节奏',repeat:'重复'};
function parts(text){return Object.keys(aliases).filter(k=>aliases[k].some(a=>/^[a-z_]+$/.test(a)?new RegExp('\\b'+a+'\\b').test(text):text.includes(a)));}
function isEdit(t){if(require('./task-state.cjs').isExplanation(t))return false;t=t.split(/[，,；;。]/).filter(c=>!/(?:幅度|节奏|参数).{0,8}(?:不能改|不要改|不变|保留)|(?:其余|其他).{0,12}(?:不变|保持)/.test(c)).join('；');return /(?:再|更)(?:快|慢)|幅度|节奏|重复|[0-9.]\s*倍|[一二两三四\d]\s*组/.test(t)&&/改|调|设|降|增|减|缩|放|快|慢|不对|还是|不要|只要|仍为/.test(t);}
function resolve(text,base,{focus=null}={}){
 if(/(?:全部|所有|每个|各)(?:个)?(?:阶段|段)/.test(text))return null; // Explicit multi-stage scope belongs to the full revision parser.
 if(text.split(/[，,；;。]/).some(c=>/不变|不改|不要改|不能改|保留|保持原/.test(c)&&/改成|改为|改到|设为|调到/.test(c)&&!/其余|其他/.test(c)))return{blocked:true,question:'同一项同时要求保持和修改，请确认最终采用哪项要求。'};
 const parameter=Object.keys(parameters).filter(k=>text.includes(parameters[k]));
 const correction=/不对|说错|不是|改口|还是|改成|改为|调到|设为/.test(text);
 const param=parameter.length===1?parameter[0]:/(?:再|更)(?:快|慢)/.test(text)?'tempo':parameter.length===0&&correction?focus?.parameter:null;
 if(!param||parameter.length>1)return null;
 const p=parts(text);if(p.length>1)return null;
 let part=p[0]||(/它|那个|刚才|上面|还是|改成|改为|不对|说错|再快|再慢|更快|更慢/.test(text)?focus?.part:null);
 const ns={'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8};
 const numericStage=text.match(/第\s*([+＋\-−－]?(?:\d+(?:\.\d*)?|\.\d+))\s*(?:个)?(?:阶段|段)/);if(numericStage&&(!/^\d+$/.test(numericStage[1])||Number(numericStage[1])<1))return{blocked:true,question:'阶段编号必须是从1开始的整数，请确认要修改哪一阶段。'};
 const ss=[...text.matchAll(/第\s*([一二两三四五六七八\d]+)\s*(?:个)?(?:阶段|段)/g)].map(m=>ns[m[1]]||Number(m[1]));if(ss.length>1)return null;
 let stage=ss[0]||((!p.length||p[0]===focus?.part)&&focus?.stage||null);
 const matches=t=>t.action.kind==='source'&&(!part||t.part===part||part==='head'&&t.part.startsWith('head_')||part==='arms'&&['left_arm','right_arm'].includes(t.part));
 if(base.schema_version!=='0.3.0')return null;
 if(!stage){const candidates=base.stages.map((s,i)=>s.tracks.some(matches)?i+1:null).filter(Boolean);if(candidates.length===1)stage=candidates[0];else return{blocked:true,question:'要修改第几阶段'+(part?'的'+label[part]:'')+'？可选阶段：'+candidates.join('、')+'。',pending:true};}
 if(!base.stages[stage-1])return{blocked:true,question:'方案中没有第'+stage+'阶段，请确认阶段编号。'};
 const tracks=base.stages[stage-1].tracks.filter(matches);
 if(!part){if(tracks.length===1)part=tracks[0].part;else if(/全部部位|所有部位|整体/.test(text)||ss.length)part='all';else return{blocked:true,question:'第'+stage+'阶段有多个运动部位，要修改哪一个？',pending:true};}
 const selected=part==='all'?tracks:tracks.filter(matches);if(!selected.length)return{blocked:true,question:'该阶段没有'+label[part]+'的独立运动轨道；保持姿态不能直接调幅或变速。请指定已有轨道，或提供新的完整编排。'};
 let valueText=text;
 // Only explicit retraction selects the later number. Bare contradictions clarify.
 if(/(?:不对|说错了?|改口|还是)/.test(text))valueText=text.split(/不对|说错了?|改口|还是/).at(-1);
 // Never extract the positive tail from a negative, fraction or exponent.
 if(/[-−－+＋]\s*(?:\d|\.\d)|\d\s*[\/／]\s*\d|\d(?:\.\d+)?\s*[eE]\s*[+-]?\d|\d+\.\d*\.\d+/.test(valueText)||param==='repeat'&&/\d*\.\d+\s*(?:组|遍)/.test(valueText))return{blocked:true,question:'这次数字写法不能直接用于修改。请使用明确的正数小数（例如0.5倍）和整数重复次数；不会截取其中一部分数字执行。',pending:true,focus:{stage,part,parameter:param}};
 const re=param==='repeat'?/([一二两三四]|\d+)\s*(?:组|遍)/g:/(?<![\d.])(\d+(?:\.\d+)?|\.\d+)\s*(倍|%|％)/g;
 const values=[...valueText.matchAll(re)].map(m=>param==='repeat'?(ns[m[1]]||Number(m[1])):Number(m[1])/(m[2]==='倍'?1:100));
 if(values.length!==1)return{blocked:true,question:values.length>1?'这句话出现多个数值，请确认'+parameters[param]+'最终采用多少'+(param==='repeat'?'组':'倍')+'。':'希望第'+stage+'阶段'+label[part]+parameters[param]+'最终设为多少'+(param==='repeat'?'组':'倍')+'？“快一点”等程度不自动换算成倍数。',pending:true,focus:{stage,part,parameter:param}};
 const finalTarget=/(?:增加|减少|提高|降低|增大|减小|放大|缩小|快|慢)\s*(?:到|至|为)/.test(valueText);
 const relative=!finalTarget&&/%|％/.test(valueText)&&/(?:再|更)(?:快|慢)|(?:当前|现有|现在|此基础).{0,16}(?:增加|减少|提高|降低|增大|减小|放大|缩小)|(?:再)(?:增加|减少|提高|降低|增大|减小)/.test(valueText);
 let value=values[0],calculation=null;
 if(relative){
  const decrease=/再慢|更慢|减少|降低|减小|缩小/.test(valueText),increase=/再快|更快|增加|提高|增大|放大/.test(valueText);
  if(decrease===increase)return{blocked:true,question:'这项相对修改同时包含增加和减少，请确认方向及最终数值。',pending:true,focus:{stage,part,parameter:param}};
  const baselines=[...new Set(selected.map(t=>t.action[param]??1))];
  if(baselines.length!==1||typeof baselines[0]!=='number')return{blocked:true,question:'这些轨道当前数值不同，请分别指定最终倍数，或明确要改哪个部位。',pending:true,focus:{stage,part,parameter:param}};
  value=Number((baselines[0]*(1+(decrease?-1:1)*value)).toFixed(10));calculation={before:baselines[0],relative_percent:values[0]*100,direction:decrease?'decrease':'increase',after:value};
 }else if(/(?:缩小|减小|降低|放大|增大|提高)\s*\d/.test(valueText)&&/%|％/.test(valueText))return null;
 else if(/增加|减少|加快|放慢|提高|降低|增大|减小|放大|缩小|再快|再慢|更快|更慢/.test(valueText)&&!/(?:到|至|为)\s*(?:\d|\.\d)/.test(valueText))return{blocked:true,question:'请确认这是相对当前数值增减，还是最终设定值。可以说“在当前基础上增加20%”或“最终改为1.2倍”。',pending:true,focus:{stage,part,parameter:param}};
 if(!Number.isFinite(value)||value<=0)return{blocked:true,question:'计算后的数值必须大于0，请重新指定最终倍数或重复次数。',pending:true,focus:{stage,part,parameter:param}};
 const resolved='第'+stage+'阶段'+label[part]+parameters[param]+'改为'+value+(param==='repeat'?'组':'倍');
 const mode=param==='repeat'?(/连续/.test(text)?'continuous':/完整/.test(text)?'full_motion':null):null;
 if(mode)return null; // Preserve repetition semantics through the full revision validator.
 const decision={decision:'ready',changes:[{stage,part,parameter:param,value,quote:resolved}],message:'按明确数值及已定位的部位修改',question:''};
 return{resolved,decision,focus:{stage,part,parameter:param},binding:{original:text,resolved,basis:calculation?'当前已确认值'+calculation.before+' × (1 '+(calculation.direction==='increase'?'+':'−')+' '+calculation.relative_percent+'%) = '+value:ss.length?'本次阶段及部位':focus?'当前方案最近明确的修改目标':'当前方案中唯一匹配的运动阶段',...(calculation?{calculation}:{})}};
}
module.exports={isEdit,parts,resolve};
