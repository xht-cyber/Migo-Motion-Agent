'use strict';

const GPT=require('./gpt-effort.cjs');
const gptLabels={auto:'自动',low:'固定 low',medium:'固定 medium'};

function describe(config,provider,model){
 if(provider==='codex'||provider==='openai')return {
  provider,model,value:GPT.modes.includes(config.gpt_effort)?config.gpt_effort:'auto',
  options:GPT.modes.map(value=>({value,label:gptLabels[value]}))
 };
 if(provider==='bailian')return {
  provider,model,value:'direct',options:[{value:'direct',label:'直接回答'}]
 };
 return {provider,model,value:'default',options:[{value:'default',label:'模型默认'}]};
}

module.exports={describe};
