'use strict';

function scope(c,selected,successful,explicit,currentTurn,work,latestRun=successful.at(-1)?.result.run_id){
 if(!explicit||!selected||latestRun===selected.record.run_id)return null;
 const run=selected.record.run_id,version=selected.record.plan_version.version_id,plan=selected.r12Plan;
 const anchor=successful.find(m=>m.result.run_id===run);
 if(!anchor)return null;
 const prior=work?.selected_parent_scope;
 const continuation=prior?.version_id===version?work:null;
 const start=(c.messages||[]).findIndex(m=>m.id===anchor.id);
 const parentInput=(c.messages||[]).slice(0,start).findLast(m=>m.role==='user'&&m.text===plan.original_input);
 const ids=new Set([...(plan.active_interpretation?.original_turn_ids||[]),...(plan.semantic_context||[]).map(t=>t.id),parentInput?.id,
  ...(continuation?prior.turn_ids:[])]);
 const user_turns=(c.messages||[]).filter(m=>m.role==='user'&&m.id!==currentTurn&&ids.has(m.id)).map(m=>({id:m.id,text:m.text}));
 const binding={policy:'r15-selected-parent-branch-1',run_id:run,version_id:version};
 const checkpoint={...binding,turn_ids:[...(continuation?prior.turn_ids:[]),currentTurn].filter(Boolean)};
 return {binding,checkpoint,continuation,user_turns,anchor:anchor.id,original_input:plan.original_input};
}

function context(fork,base){
 if(!fork)return base;
 return {pending_message_id:fork.anchor,user_turns:fork.user_turns,question:fork.continuation?.pending_question||null,
  status:fork.continuation?.status||'SELECTED_PARENT',original_commission:fork.original_input};
}

module.exports={scope,context};
