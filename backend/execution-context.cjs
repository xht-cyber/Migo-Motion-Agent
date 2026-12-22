'use strict';
const {AsyncLocalStorage}=require('async_hooks'),store=new AsyncLocalStorage();
const current=()=>store.getStore()||{};
function cancelled(){const c=current();return !!(c.signal?.aborted||c.cancelBuffer&&Atomics.load(new Int32Array(c.cancelBuffer),0));}
function check(){if(cancelled())throw Object.assign(Error('任务已取消'),{code:'CANCELLED'});const c=current();if(c.deadline&&Date.now()>c.deadline)throw Object.assign(Error('任务超过总时限'),{code:'JOB_TIMEOUT'});}
function finishTiming(timings,key,start){
 const previous=timings[key]||{ms:0,count:0};
 timings[key]={ms:previous.ms+performance.now()-start,count:previous.count+1};
}
function measure(key,work){
 const timings=current().stageTimings;
 if(!timings)return work();
 const start=performance.now();
 try{return work();}finally{finishTiming(timings,key,start);}
}
async function measureAsync(key,work){
 const timings=current().stageTimings;
 if(!timings)return work();
 const start=performance.now();
 try{return await work();}finally{finishTiming(timings,key,start);}
}
module.exports={current,check,cancelled,measure,measureAsync,run:(c,f)=>store.run(c,f),enter:c=>store.enterWith(c)};
