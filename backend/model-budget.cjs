'use strict';
const X=require('./execution-context.cjs'),crypto=require('crypto');
const defaults={max_calls:12,max_tokens:null,timeout_ms:120000,daily_calls:200,daily_tokens:3000000,max_cost:10,input_per_million:null,output_per_million:null};
function normalize(v={}){
 const out={...defaults};
 const ranges=[
  ['max_calls',1],['timeout_ms',1000,2147483647],['daily_calls',1],['daily_tokens',1000],
  ['max_cost',.01],['max_tokens',1000,1000000],['remaining_daily_tokens',0]
 ];
 for(const [key,min,max=Number.MAX_SAFE_INTEGER]of ranges){
  const value=v[key];
  if(value===undefined)continue;
  if(value!==null&&(!Number.isFinite(value)||key!=='max_cost'&&!Number.isSafeInteger(value)||value<min||value>max))
   throw Error('预算参数不合法：'+key);
  out[key]=value;
 }
 for(const key of ['input_per_million','output_per_million']){
  const value=v[key];
  if(value===undefined)continue;
  if(value!==null&&(!Number.isFinite(value)||value<0||value>10000))throw Error('价格参数不合法');
  out[key]=value;
 }
 return out;
}
function state(){const c=X.current();return c.meter||(c.meter={calls:0,prompt_tokens:0,completion_tokens:0,charged_tokens:0,reserved_tokens:0,estimated_cost:null,usage_complete:true,requests:[],degraded:[]});}
function inputReservation(bytes,model,requests,calibrate){
 const observed=calibrate?requests.filter(r=>r.model===model&&r.usage?.prompt_tokens>0&&r.input_utf8_bytes>=Math.max(1024,bytes/4)) :[];
 if(!observed.length)return {tokens:bytes,method:'utf8_conservative_bound'};
 // The gateway does not return a preflight token count. Estimate using usage
 // from comparable requests in this job, with headroom for a different mix.
 const ratio=Math.max(...observed.map(r=>r.usage.prompt_tokens/r.input_utf8_bytes));
 return {tokens:Math.min(bytes,Math.ceil(bytes*ratio*1.3)+128),method:'same_model_job_usage_estimate'};
}
function start(payload){X.check();const c=X.current(),limits=normalize(c.limits),s=state(),bytes=Buffer.byteLength(JSON.stringify(payload.messages||[])),output=payload.max_completion_tokens??payload.max_tokens??6000;
 const calibrate=payload.model==='qwen-plus'&&c.groupPlannerInput?.dialogue_protocol==='migo-dialogue-3'&&s.usage_complete;
 const input=inputReservation(bytes,payload.model,s.requests,calibrate),reserve=input.tokens+output;
 const fallbackReserve=bytes+output;
 const cost=limits.input_per_million===null||limits.output_per_million===null?null:(bytes*limits.input_per_million+output*limits.output_per_million)/1e6;
 const reason=limits.max_calls!==null&&s.calls>=limits.max_calls?'calls':limits.max_tokens!==null&&s.charged_tokens+s.reserved_tokens+reserve>limits.max_tokens?'tokens':
  limits.remaining_daily_tokens!=null&&s.charged_tokens+s.reserved_tokens+reserve>limits.remaining_daily_tokens?'daily_tokens':
  limits.max_cost!==null&&cost!==null&&(s.charged_cost_upper_bound||0)+cost>limits.max_cost?'cost':null;
 if(reason)throw Object.assign(Error('已达到本任务模型调用、用量或费用预算；保留现有结果并停止追加调用'),{code:'MODEL_BUDGET',details:{reason,sent:false,
  calls:s.calls,max_calls:limits.max_calls,charged_tokens:s.charged_tokens,reserved_tokens:s.reserved_tokens,max_tokens:limits.max_tokens,remaining_daily_tokens:limits.remaining_daily_tokens??null,
  request_input_utf8_bytes:bytes,request_input_tokens_estimate:input.tokens,request_output_tokens_limit:output,reservation_method:input.method}});
 // The STEP01 stage budget reserves only after task limits pass, immediately before transport.
 // An application block must not appear as a real request or reset a task counter.
 const stageRequestId=c.beforeModelRequest?.({model:String(payload.model||''),messages:payload.messages});
 s.calls++;s.charged_cost_upper_bound=(s.charged_cost_upper_bound||0)+(cost||0);s.reserved_tokens+=reserve;const request={index:s.calls,...(payload.reasoning_effort?{reasoning_effort:payload.reasoning_effort}:{}),...(typeof payload.enable_thinking==='boolean'?{enable_thinking:payload.enable_thinking}:{}),model:String(payload.model||''),prompt_sha256:crypto.createHash('sha256').update(JSON.stringify(payload.messages||[])).digest('hex'),started_at:new Date().toISOString(),reserve,input_utf8_bytes:bytes,input_tokens_estimate:input.tokens,reservation_method:input.method,latency_ms:0,status:'RUNNING',...(typeof stageRequestId==='string'?{stage_request_id:stageRequestId,...(c.bodyGroupProduct?{request_id:stageRequestId}:{})}:{})};s.requests.push(request);const persistence=c.onMetric?.(structuredClone(s));persistence?.catch?.(()=>{});return{request,reserve,fallbackReserve,cost,at:Date.now(),persistence};
}
function finish(t,result,error){if(t.finished)return;t.finished=true;const c=X.current(),s=state();s.reserved_tokens-=t.reserve;let usage;try{const body=JSON.parse(result?.text||'{}');usage=body.usage;t.request.resolved_model=body.model||null;}catch{}const a=usage?.prompt_tokens,b=usage?.completion_tokens,known=Number.isFinite(a)&&a>=0&&Number.isFinite(b)&&b>=0;s.prompt_tokens+=known?a:0;s.completion_tokens+=known?b:0;s.charged_tokens+=known?a+b:(t.fallbackReserve??t.reserve);s.usage_complete&&=known;const l=normalize(c.limits);if(s.usage_complete&&known&&l.input_per_million!==null&&l.output_per_million!==null)s.estimated_cost=(s.estimated_cost||0)+(a*l.input_per_million+b*l.output_per_million)/1e6;else s.estimated_cost=null;
 Object.assign(t.request,{latency_ms:Date.now()-t.at,status:error?'FAILED':result.status>=200&&result.status<300?'DONE':'HTTP_ERROR',http_status:result?.status||null,usage:known?{prompt_tokens:a,completion_tokens:b}:null,error_code:error?.code||null,...((result?.response_timing||error?.response_timing)?{response_timing:result?.response_timing||error.response_timing}:{}),...((result?.connection_diagnostic||error?.connection_diagnostic)?{connection_diagnostic:result?.connection_diagnostic||error?.connection_diagnostic}:{})});c.afterModelRequest?.({request:t.request,error,result});const persistence=c.onMetric?.(structuredClone(s));persistence?.catch?.(()=>{});return persistence;
}
function degraded(reason){const c=X.current();state().degraded.push(String(reason).slice(0,100));const p=c.onMetric?.(structuredClone(state()));p?.catch?.(()=>{});return p;}
module.exports={defaults,normalize,start,finish,state,degraded};
