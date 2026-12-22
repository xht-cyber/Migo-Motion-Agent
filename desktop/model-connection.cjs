'use strict';
const fs=require('node:fs');
const {atomic}=require('./job-records.cjs');
const {validOpenAIKey}=require('../backend/model.cjs');
const {modes}=require('../backend/gpt-effort.cjs');
const Reasoning=require('../backend/model-reasoning.cjs');

function read(file){
 return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
}

function setEffort(config,effort){
 if(!modes.includes(effort))throw Error('请选择有效的 GPT 推理档位。');
 config.gpt_effort=effort;
}

function saveReasoning(file,{provider,model,value}={},active){
 const config=read(file);
 if(provider!==active.provider||model!==active.model)throw Error('当前模型已切换，请重新选择推理档位。');
 const reasoning=Reasoning.describe(config,provider,model);
 if(reasoning.options.length<2||!reasoning.options.some(option=>option.value===value))
  throw Error('请选择当前模型支持的推理档位。');
 setEffort(config,value);
 atomic(file,config);
 return {...reasoning,value};
}

function loadKey(file,storage){
 delete process.env.MIGO_OPENAI_SESSION_KEY;
 const {provider,openai_key_encrypted:encrypted}=read(file);
 if(provider!=='openai'||!encrypted||!storage.isEncryptionAvailable())return;
 try{
  const key=storage.decryptString(Buffer.from(encrypted,'base64'));
  if(validOpenAIKey(key))process.env.MIGO_OPENAI_SESSION_KEY=key;
 }catch{
  // A key encrypted by another Windows user must be entered again.
 }
}

function save(file,storage,input){
 const provider=input?.provider;
 if(!['codex','openai','bailian'].includes(provider))throw Error('请选择有效的模型服务。');
 if(input.key!==undefined&&typeof input.key!=='string')throw Error('OpenAI API Key 格式不正确。');
 const config=read(file);
 if(provider!=='bailian'&&input.gpt_effort!==undefined)setEffort(config,input.gpt_effort);
 if(provider==='openai'){
  const key=(input.key||'').trim();
  if(key){
   if(!validOpenAIKey(key))throw Error('OpenAI API Key 格式不正确。');
   if(!storage.isEncryptionAvailable())throw Error('本机加密不可用，请通过 OPENAI_API_KEY 环境变量配置。');
   config.openai_key_encrypted=storage.encryptString(key).toString('base64');
  }
 }
 config.provider=provider;
 atomic(file,config);
 loadKey(file,storage);
 const configured=validOpenAIKey(process.env.MIGO_OPENAI_SESSION_KEY||process.env.OPENAI_API_KEY);
 return{message:provider==='codex'?'本机 Codex 模型设置已保存。':provider==='bailian'?'已切换到阿里云百炼。':configured?'已选择 OpenAI GPT，可发送一条动作描述试用。':'已选择 OpenAI GPT，请填写 API Key。'};
}

module.exports={loadKey,save,saveReasoning};
