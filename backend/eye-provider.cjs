'use strict';
const fs=require('fs'),path=require('path'),B=require('./evaluation-baseline.cjs'),P=require('./eye-plan.cjs'),X=require('./execution-context.cjs');
async function plan(input,selected){X.check();const previous=selected.eyePlan||null,requirements=P.extract(input,previous),file=process.env.MIGO_EYE_MODEL_FIXTURE;let answer,provider;
 if(file){if(process.env.MIGO_OFFLINE_TEST!=='1'||!path.isAbsolute(file))throw Object.assign(Error('眼部固定回复仅允许明确离线模式与绝对路径'),{code:'EYE_PROVIDER'});const impl=require(file);answer=await impl.respond({input,requirements,previous_plan:previous,body_events:require('./eye-events.cjs').events(selected.bodyItem||selected),output_schema:require('./eye-protocol.cjs').schema});provider={kind:'EXPLICIT_OFFLINE_EYE_MODEL_REPLY',file,sha256:B.sha(fs.readFileSync(file)),company_model_calls:0};}
 else if(X.current().bodyGroupProduct&&process.env.MIGO_EYE_PROVIDER_MODE!=='local'){
  const Model=require('./eye-model.cjs'),ctx=X.current();if(requirements.unsupported.length)P.fail('眼部要求暂未执行：'+requirements.unsupported.join('；'),requirements);let candidate=null,failure=null;
  for(let attempt=0;attempt<2;attempt++)try{const payload={...Model.context(input,selected),...(failure?{repair:{original_request:input,failed_candidate:candidate,actual_failure:failure,required_kind:requirements.mode,instruction:'仅纠正具体违规；保留用户次数、目标眼、禁止、事件和未修改内容，返回同类完整结果。'}}:{})};ctx.modelPhase=attempt?'eye_repair':'eye_plan';ctx.groupPlannerInput=payload;const reply=await require('./model.cjs').parseModel(JSON.stringify(payload),null,{system:Model.SYSTEM});candidate=reply.decision;const result=P.prepare(input,selected,candidate);require('./eye-compiler.cjs').compile(result);return{plan:result,source:require('./eye-source.cjs').create(reply,input,selected,result)};
  }catch(e){if(attempt||!candidate||!['EYE_REQUIREMENT','EYE_EVENT_BINDING','EYE_CURVE_CHECK','BODY_PLAN_INVALID'].includes(e.code))throw e;failure={code:e.code,message:e.message,details:e.details||null};ctx.afterDesignFeedback?.({original_request:input,failed_candidate:candidate,actual_failure:failure});}
 }
 else{answer=P.proposal(requirements,previous);provider={kind:'LOCAL_BOUNDED_EYE_RULE_PLANNER',company_model_calls:0,version:'eye-language-2'};}
 X.check();const result=P.prepare(input,selected,answer);return{plan:result,source:{schema:'eye-plan-source-2',original_input:input,requirements,answer,provider,plan_sha256:require('./plan-version.cjs').hash(result),real_model:false}};
}
module.exports={plan};
