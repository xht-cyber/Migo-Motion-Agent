'use strict';

function track({timeout,preflight=0,now=()=>performance.now(),onEvent=()=>{}}){
 const started=now();
 const milestones={process_spawn_ms:null,first_event_ms:null,turn_started_ms:null,
  first_agent_message_ms:null,first_agent_text_ms:null,last_agent_message_ms:null,turn_completed_ms:null,process_exit_ms:null};
 const elapsed=()=>Math.max(0,Math.round(now()-started));
 const mark=key=>{milestones[key]??=elapsed();};
 let pending='',thread=false,turn=false,failed=false,lastText=null,terminal=false;
 function event(line){
  const trimmed=line.trim();
  if(!trimmed.startsWith('{'))return;
  let data;
  try{data=JSON.parse(trimmed);}catch{return;}
  if(typeof data?.type!=='string')return;
  mark('first_event_ms');
  if(data.type==='turn.started')mark('turn_started_ms');
  if(data.item?.type==='agent_message'){
   if(['item.started','item.updated'].includes(data.type)&&typeof data.item.text==='string'&&data.item.text.length)
    mark('first_agent_text_ms');
   if(data.type==='item.completed'){
    mark('first_agent_message_ms');
    milestones.last_agent_message_ms=elapsed();
   }
  }
  if(data.type==='turn.completed')mark('turn_completed_ms');
  onEvent(data);
  if(data.type==='thread.started')thread=!!require('./codex-session.cjs').uuid(data.thread_id);
  if(data.type==='turn.started'){
   if(turn)failed=true;
   turn=true;
  }
  if(data.type==='turn.failed'||data.type==='error')failed=true;
  if(data.type==='item.completed'&&data.item?.type==='agent_message')lastText=data.item.text;
  if(data.type==='turn.completed'&&thread&&turn&&!failed&&typeof lastText==='string'){
   const usage=data.usage;
   if(![usage?.input_tokens,usage?.output_tokens].every(n=>Number.isSafeInteger(n)&&n>=0))return;
   try{
    const value=JSON.parse(lastText.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/,'$1'));
    terminal=value!==null&&typeof value==='object'&&!Array.isArray(value);
   }catch{}
  }
 }
 return {
  canDeliver:()=>terminal&&!failed&&!pending.trim(),
  spawned:()=>mark('process_spawn_ms'),
  lines(chunk){
   const lines=(pending+chunk).split('\n');
   pending=lines.pop();
   for(const line of lines)event(line);
  },
  exited(){event(pending);pending='';mark('process_exit_ms');},
  finish(){return {transport:'codex_exec',preflight_ms:preflight,timeout_ms:timeout,...milestones,elapsed_ms:elapsed()};}
 };
}

module.exports={track};
