'use strict';
// Only actual saved user turns may supply clarification sources. No lexical
// reconstruction, assistant paraphrase or failed draft is an accepted parent.
function pending(c){const w=require('../desktop/working-task.cjs').context(c);if(w&&w.user_turns.length){const current=(c.messages||[]).filter(m=>m.role==='user').at(-1);const turns=w.user_turns.filter(t=>t.id!==current?.id);if(turns.length)return{pending_message_id:w.last_message_id,user_turns:turns,question:w.pending_question||null,status:w.status,original_commission:w.original_commission,last_feedback:w.last_feedback||null};return null;}const messages=c.messages||[],last=[...messages].reverse().find(m=>m.role==='assistant'&&m.status!=='pending'&&(m.context_kind!=='explain'||m.turn_decision?.primary==='cancel'));if(!last||last.status==='error'||last.task_cancelled||last.parsed?.r12_plan?.operation!=='clarify')return null;const x=require('./execution-context.cjs').current();if(x.dataDir&&last.job_id){try{if(require('../desktop/job-records.cjs').readJob(x.dataDir,last.job_id).state!=='SUCCEEDED')return null;}catch{return null;}}const index=messages.indexOf(last),user=messages.slice(0,index).reverse().find(m=>m.role==='user');if(!user)return null;const turns=[...(last.parsed.r12_plan.semantic_context||[]),{id:user.id,text:user.text}],seen=new Set(),verified=[];for(const t of turns){if(seen.has(t.id))continue;const actual=messages.find(m=>m.id===t.id&&m.role==='user');if(!actual||actual.text!==t.text)throw Object.assign(Error('澄清上下文与实际用户记录不一致'),{code:'R15_SOURCE'});seen.add(t.id);verified.push({id:actual.id,text:actual.text});}return{pending_message_id:last.id,user_turns:verified,question:last.parsed.question||last.parsed.r12_plan.question};}
function answeredQuestion(c,workingTask,question){
 const resolution=workingTask?.clarification_resolutions?.at(-1);
 if(!resolution?.answer||typeof resolution.question!=='string')return null;
 const actual=(c.messages||[]).find(m=>m.role==='user'&&m.id===resolution.answer.id);
 if(!actual||actual.text!==resolution.answer.text)return null;
 const clauses=value=>value.normalize('NFKC').trim().split(/[?？。！!\n]+/).map(clause=>clause.trim()).filter(Boolean);
 const repeated=clauses(question).some(part=>clauses(resolution.question).some(previous=>
  part===previous||Math.min(part.length,previous.length)>=6&&(part.endsWith(previous)||previous.endsWith(part))));
 return repeated?{question:resolution.question,answer:{id:actual.id,text:actual.text}}:null;
}
function forModel(context){
 if(!context)return context;
 const {last_feedback,...view}=context;
 // This path supplies user turns and the pending/resolved clarification.
 // Current repair evidence has a separately bounded feedback payload.
 return view;
}
module.exports={pending,answeredQuestion,forModel};
