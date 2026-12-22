'use strict';
const assert=require('assert/strict'),V=require('./plan-version.cjs');
const S3='在刚才生成的迎接动作基础上，把左臂挥手次数增加一次，左臂完成后保持1秒，并把整体节奏放慢一些。其他动作内容尽量保持不变。';
const S4='保持刚才这组迎接动作的身体部分完全不变，只把眼部改为左眼眨一次，右眼保持睁开。';
const CASES=[require('./action-acceptance.cjs').CASES[1],{id:'S3',input:S3,parent:'S2'},{id:'S4',input:S4,parent:'S2'},require('./action-acceptance.cjs').CASES[0]];
function derive(item,id){const parent={run_id:item.record.run_id,version_id:item.record.plan_version.version_id,body_sha256:item.record.output_sha256},stages=require('./action-tools.cjs').normalizedTasks(item.orchestration).filter(s=>s.kind==='action');let target;
 if(id==='S3'){const choices=stages.flatMap((s,i)=>s.tasks.filter(t=>t.part==='left_arm'&&t.motion==='wave'&&t.cycles.value>0&&t.cycles.value<6).map(t=>({s,t,i})));if(choices.length!==1)throw Object.assign(Error('本次S2没有唯一且可再增加一次的左臂挥手任务，未虚构或减少次数'),{code:'B3_REFERENCE_CLARIFICATION'});const {s,t,i}=choices[0];target={stage_id:s.id,task_id:t.id,ordinal:i+1,before:t.cycles.value,after:t.cycles.value+1,hold_after_task:t.id};}
 else{const blinks=item.eyePlan.actions.filter(a=>a.kind==='blink'&&a.source?.kind!=='runtime_policy');if(blinks.length!==1)throw Object.assign(Error('本次S2眼部没有唯一可用的眨眼任务，不能用旧产物或隐去其他眨眼来冒充修改'),{code:'B3_REFERENCE_CLARIFICATION'});target={id:blinks[0].id,kind:'blink',eyes:'left',cycles:1};}
 const c=CASES.find(c=>c.id===id);assert(c);return{input:c.input,sha256:V.hash(c.input),parent,target,policy_sha256:V.hash(c),request_policy:'R7',derived_from:'R7 fixed user wording; target bound to actual selected successful S2; no invented model plan'};
}
module.exports={CASES,derive};
