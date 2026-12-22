'use strict';
const W=require('./advice-workflow.cjs'),T=require('./task-state.cjs');
const matches=t=>/(?:入口|进入|起始).{0,8}(?:连接|过渡)/.test(t)&&/删|去掉|取消|不要|缩短|改.{0,6}秒|设.{0,6}秒/.test(t)&&!/(?:不要|别)(?:删|取消|改|去掉)/.test(t);
function base(messages,text){
 const state=T.state(messages);if(state.cancelled||state.awaitingNew)return null;
 const selected=T.selectedOperation(text,messages),list=selected.explicit?[selected.record]:messages.slice(Math.max(0,state.boundary));
 for(const m of [...list].reverse()){
  if(!m||m.status==='error'||m.task_cancelled)continue;
  if(m.result&&['PASS','PASS_WITH_WARNINGS'].includes(m.result.status)&&m.result.spec?.schema_version==='0.3.0')return{spec:m.result.spec,parent:m.result.plan_version||null,id:m.id};
  if(m.answer?.motion_advice?.version===2){const a=m.answer.motion_advice;return{spec:a.plan_version.effective_spec,parent:a.plan_version,id:m.id};}
 }
 return null;
}
async function reply(text,{messages=[]}={}){
 if(!matches(text))return null;
 const previous=base(messages,text);if(!previous)return{topic:'连接修改',text:'可以检查入口是否能删除。当前会话没有可核对的已生成动作或已试算方案；请在包含该动作的对话中提出修改。',followups:[]};
 const spec=structuredClone(previous.spec),parts=require('./edit-intent.cjs').parts(text),stageText=text.match(/第([一二三四五六七八\d]+)阶段/),stage=stageText?({'一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8}[stageText[1]]||Number(stageText[1]))-1:null;
 const targets=spec.stages.flatMap((s,i)=>s.tracks.map((t,j)=>({t,i,j}))).filter(x=>(stage===null||x.i===stage)&&(!parts.length||parts.includes(x.t.part))&&x.t.action.kind!=='hold_current');
 if(targets.length!==1)return{topic:'连接修改',text:'这份方案中有'+targets.length+'条可能对应的入口，请指定阶段和部位，例如“第一阶段右臂的入口连接”。',followups:[]};
 const x=targets[0],before=x.t.entry.duration_s,n=text.match(/(?:改为|改成|设为|缩短到)\s*(\d+(?:\.\d+)?)\s*秒/),requested=n?Number(n[1]):0;
 if(requested===before)return{topic:'连接修改',text:'该入口已经是'+before+'秒，无需重复修改。',followups:[]};
 const attempts=[];let accepted=null;
 // First evaluate exactly what the user asked. Only then offer a clearly marked
 // alternative; do not alter the source timing, other tracks or start offsets.
 const options=[requested,...(requested===0?[.3,.45,before].filter(v=>v>0&&v!==requested):[])];
 for(const duration of [...new Set(options)]){
  x.t.entry.duration_s=duration;
  try{const c=W.render(spec),checked=W.fullCheck(c);attempts.push({entry_s:duration,status:checked.pass?checked.status:'REJECTED',failure:checked.failure||null});if(checked.pass){accepted={c,checked,duration};break;}}
  catch(e){attempts.push({entry_s:duration,status:'REJECTED',failure:W.failure(e)});}
 }
 if(!accepted)return{topic:'入口连接试算',text:'已试算你要求的入口修改，但没有取得通过的版本。'+attempts.map(a=>a.entry_s+'秒：'+a.failure?.message).join('；')+'。原动作仍保留。',entry_trials:attempts,followups:[]};
 const {c,checked,duration}=accepted,alternative=duration!==requested;
 const answer=require('./action-advice.cjs').checkedAnswer(c,checked,{original:text,parent:previous.parent,changes:duration===before?[]:[{stage:x.i+1,part:x.t.part,parameter:'入口连接秒数',before,after:duration,reason:alternative?'零入口端点不匹配；这是试算后的替代建议，尚未接受或发布':'用户要求并通过真实试算'}]});
 answer.text=(alternative?'直接删除到0秒未通过：'+attempts[0].failure.message+'。入口把上一姿态接到素材首态；零连接要求位置、速度和加速度都匹配。\n下面是通过检查的替代建议，入口为'+duration+'秒；点击带入创作模式才会采用。':'已按要求试算入口'+duration+'秒。')+'\n\n'+answer.text;
 answer.entry_trials=attempts;answer.motion_advice.entry_trials=attempts;answer.motion_advice.requested_change_fulfilled=!alternative;
 return answer;
}
module.exports={matches,reply,base};
