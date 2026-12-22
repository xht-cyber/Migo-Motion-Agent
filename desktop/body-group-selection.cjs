'use strict';
const A=require('../backend/artifact-store.cjs');
function successful(c){return(c.messages||[]).filter(m=>m.role==='assistant'&&m.status!=='error'&&m.status!=='cancelled'&&m.parsed?.body_group&&A.pass(m.result?.status)&&!m.task_cancelled);}
function resolve(c,text,{baseRunId=null,newRequest=false}={}){
 if(newRequest)return{run_id:null,message:null,reason:'explicit_new'};const rows=successful(c);let textual=null;
 const version=text.match(/第([一二三四五六七八九十\d]+)(?:个)?版/);if(version){const n=require('../backend/motion-semantics.cjs').number(version[1]);textual=rows[n-1]?.result.run_id;if(!textual)return{question:'没有找到第'+n+'个成功版本，请选择列表中已有的版本。'};}
 const named=require('./task-state.cjs').selectedOperation(text,c.messages);if(named.explicit){if(!named.record||!rows.includes(named.record))return{question:'点名的制作记录不是已成功的身体动作组版本，请重新选择。'};if(textual&&textual!==named.record.result.run_id)return{question:'文字中指定了两个不同版本，请明确选哪一版。'};textual=named.record.result.run_id;}
 if(baseRunId&&textual&&baseRunId!==textual)return{question:'按钮选中的版本与文字指定的版本不同，请明确选哪一版。'};
 const stored=c.taskStore?.selected_group_run,run=baseRunId||textual||stored?.run_id||rows.at(-1)?.result.run_id||null;
 if(run&&!rows.some(m=>m.result.run_id===run))return{question:'所选基准不属于当前会话的成功版本，请重新选择。'};
 return{run_id:run,message:rows.find(m=>m.result.run_id===run)||null,reason:baseRunId?'button':textual?'text':stored?.explicit?'persisted_button':'latest_success'};
}
function select(c,runId,results){const m=successful(c).find(m=>m.result.run_id===runId);if(!m)throw Object.assign(Error('只能选择本会话已成功的身体动作组版本'),{code:'BODY_GROUP_BASE_REQUIRED'});A.inspect(results,runId);require('./task-store.cjs').ensure(c).selected_group_run={run_id:runId,explicit:true,at:new Date().toISOString()};return m;}
function requested(text,decision,c){if(require('../backend/eye-plan.cjs').requested(text))return false;const L=require('../backend/body-group-language.cjs');if(!['new','revise','rewrite'].includes(decision.primary))return false;if(decision.primary!=='new'&&L.isEdit(text)&&successful(c).length)return true;return L.requested(text)&&/接着|随后|然后|换一边|交换两|第[一二三四五\d]+段|叉腰|腰侧|腰部/.test(text);}
module.exports={successful,resolve,select,requested};
