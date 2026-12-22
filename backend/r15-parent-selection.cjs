'use strict';

function versions(conversation){
 const seen=new Set();
 return (conversation.messages||[]).filter(message=>{
  const result=message.result;
  if(message.role!=='assistant'||['error','cancelled','pending'].includes(message.status)||message.task_cancelled||
     !message.parsed?.r12_plan||!result?.run_id||!result.plan_version?.version_id||
     !['PASS','PASS_WITH_WARNINGS'].includes(result.status)||seen.has(result.run_id))return false;
  seen.add(result.run_id);
  return true;
 });
}

function publicationTime(message){
 const stamp=/^N_(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d{3})_[a-f0-9]+$/.exec(message.result.run_id);
 if(stamp){
  const [,year,month,day,hour,minute,second,ms]=stamp;
  const time=Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}.${ms}Z`);
  if(Number.isFinite(time))return time;
 }
 return Date.parse(message.result.published_at||message.created_at)||0;
}

function latest(accepted){
 return accepted.reduce((last,row)=>!last||publicationTime(row)>=publicationTime(last)?row:last,null);
}

function reference(text,accepted,newest){
 const runIds=new Set(text.match(/\bN_\d+_[a-f0-9]+\b/g)||[]);
 for(const match of text.matchAll(/(倒数\s*)?第\s*([零一二两三四五六七八九十\d]+)\s*(?:个)?(?:版本|版)/gu)){
  const position=require('./motion-semantics.cjs').number(match[2]);
  const row=Number.isInteger(position)&&position>0?accepted[match[1]?accepted.length-position:position-1]:null;
  if(!row)return {question:'没有找到所指的成功版本，请从结果卡选择一版。'};
  runIds.add(row.result.run_id);
 }
 if(/(?:最初(?:那|的|一)?版|初版)/u.test(text))runIds.add(accepted[0]?.result.run_id||null);
 if(/(?:按|用|基于|从|以)\s*(?:最新(?:的)?(?:成功)?(?:版本|版)|最近(?:一次)?成功(?:的)?(?:版本|版))/u.test(text))
  runIds.add(newest?.result.run_id||null);
 if(runIds.size>1)return {question:'这次提到了几个不同的版本，请指定要在哪一版上修改。'};
 const runId=runIds.values().next().value;
 if(runIds.size&&!accepted.some(row=>row.result.run_id===runId))
  return {question:'所指版本不在当前对话的成功结果里，请从结果卡选择。'};
 return {run_id:runId};
}

function resolve(conversation,text='',baseRunId=null){
 const accepted=versions(conversation),newest=latest(accepted),latestId=newest?.result.run_id??null;
 const target=reference(text,accepted,newest);
 const result={accepted,latest_run_id:latestId,run_id:null,source:'none'};
 if(target.question)return {...result,question:target.question};
 if(baseRunId&&!accepted.some(row=>row.result.run_id===baseRunId))
  return {...result,question:'指定的父稿不是当前对话的成功版本，请重新选择。'};
 if(baseRunId&&target.run_id&&baseRunId!==target.run_id)
  return {...result,question:'文字和本次选择指定了不同的版本，请明确使用哪一版。'};
 if(target.run_id||baseRunId)return {...result,run_id:target.run_id||baseRunId,source:target.run_id?'text':'request'};

 const selected=conversation.taskStore?.selected_eye_run;
 const selectedAt=Date.parse(selected?.at);
 if(selected?.explicit&&accepted.some(row=>row.result.run_id===selected.run_id)&&
    (!Number.isFinite(selectedAt)||selectedAt>=publicationTime(newest)))
  return {...result,run_id:selected.run_id,source:'selection'};

 const work=conversation.working_task,branch=work?.selected_parent_scope;
 if(work?.status==='WAITING_USER'&&work.pending_question&&branch?.policy==='r15-selected-parent-branch-1'&&
    accepted.some(row=>row.result.run_id===branch.run_id&&row.result.plan_version.version_id===branch.version_id))
  return {...result,run_id:branch.run_id,source:'clarification'};
 return {...result,run_id:latestId,source:latestId?'latest':'none'};
}

function forDisplay(conversation){
 const {accepted,latest_run_id,run_id,source}=resolve(conversation);
 return {latest_run_id,run_id,source,versions:accepted.map(row=>row.result.run_id)};
}

module.exports={resolve,forDisplay};
