'use strict';
const C=require('../desktop/dialogue-context.cjs');
const blocked=/^(?:Curves|Segments|Vertices|Weights|api_?key|access_?token|authorization|password|credential_workbook|raw_response|messages_raw)$/i;
function clean(value,max=120000){return C.clean(value,max).replace(/\b(?:AKIA|LTAI)[A-Z0-9]{12,}\b/g,'[凭证已隐藏]');}
function sanitize(value,depth=0){if(depth>16)return'[层级已截短]';if(typeof value==='string'){try{const v=JSON.parse(value);if(v&&typeof v==='object')return JSON.stringify(sanitize(v,depth+1));}catch{}return clean(value);}if(Array.isArray(value))return value.slice(0,300).map(v=>sanitize(v,depth+1));if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>!blocked.test(k)).map(([k,v])=>[k,sanitize(v,depth+1)]));return value;}
function payload(p){return{...p,messages:p.messages?.map(m=>({...m,content:sanitize(m.content)}))};}
// Historical payload() remains byte-compatible for verification of old receipts.
// Current executable dialogue requests must retain all non-private semantics:
// they may redact secrets, but they must never silently truncate a source chain,
// an array or a long string and then claim the receipt describes a complete plan.
const EXECUTABLE_POLICY=Object.freeze({id:'migo-executable-wire-1',max_depth:64,max_nodes:100000,max_array_length:10000,max_string_chars:500000,max_payload_bytes:4*1024*1024,silent_truncation:false});
// These two values are program-issued interpretation decisions, never HTTP
// credentials. Only their original prior-interpretation field may be sent.
function interpretationRevision(field,key,value){
 return key==='authorization'&&
  /\.interpretation_context\.prior\.(?:revoked|superseded)_requirements\[\d+\]$/.test(field)&&
  ['current_user_words_require_independent_confirmation','machine_interpretation_revision_requires_independent_confirmation'].includes(value);
}
function executablePayload(p){const s={nodes:0,blocked_fields_removed:0,strings_redacted:0},ancestors=new Set();
 const fail=(field,actual,maximum,unit)=>{throw Object.assign(Error('模型请求资料超过可完整发送的上限；未截短内容，也未发送请求。'),{code:'MODEL_PAYLOAD_LIMIT',details:{field,error_type:'payload_'+unit+'_limit',actual,maximum,unit,policy:EXECUTABLE_POLICY.id,sent:false,allowed_action:'Reduce redundant context/source nesting without dropping active user requirements; then retry the original task.'}});};
 function visit(value,depth,field){s.nodes++;if(s.nodes>EXECUTABLE_POLICY.max_nodes)fail(field,s.nodes,EXECUTABLE_POLICY.max_nodes,'nodes');if(depth>EXECUTABLE_POLICY.max_depth)fail(field,depth,EXECUTABLE_POLICY.max_depth,'levels');
  if(typeof value==='string'){let parsed;try{parsed=JSON.parse(value);}catch{}if(parsed&&typeof parsed==='object')return JSON.stringify(visit(parsed,depth+1,field+'<json>'));if(value.length>EXECUTABLE_POLICY.max_string_chars)fail(field,value.length,EXECUTABLE_POLICY.max_string_chars,'characters');const safe=clean(value,Number.MAX_SAFE_INTEGER);if(safe!==value)s.strings_redacted++;return safe;}
  if(value&&typeof value==='object'){if(ancestors.has(value))throw Object.assign(Error('模型请求资料包含循环引用，未发送请求。'),{code:'MODEL_PAYLOAD_FORMAT',details:{field,sent:false}});ancestors.add(value);try{if(Array.isArray(value)){if(value.length>EXECUTABLE_POLICY.max_array_length)fail(field,value.length,EXECUTABLE_POLICY.max_array_length,'items');return value.map((v,i)=>visit(v,depth+1,field+'['+i+']'));}const out={};for(const [key,v]of Object.entries(value)){if(blocked.test(key)&&!interpretationRevision(field,key,v)){s.blocked_fields_removed++;continue;}out[key]=visit(v,depth+1,field+'.'+key);}return out;}finally{ancestors.delete(value);}}
  return value;
 }
 const result={...p,messages:p.messages?.map((m,i)=>({...m,content:visit(m.content,0,'messages['+i+'].content')}))},bytes=Buffer.byteLength(JSON.stringify(result));if(bytes>EXECUTABLE_POLICY.max_payload_bytes)fail('payload',bytes,EXECUTABLE_POLICY.max_payload_bytes,'bytes');return{payload:result,audit:{policy:EXECUTABLE_POLICY.id,limits:EXECUTABLE_POLICY,...s,payload_bytes:bytes,complete_non_private_content:true}};
}
const policy={version:1,cloud:['当前文字','本会话最近文字；会话偏好仅在单独勾选授权后发送','素材名称、部位、时长、操作说明','MotionSpec参数','精简错误码和检查结论'],excluded:['密钥','本机或网络路径','曲线控制点','视频','工作日志','其他聊天'],retention:{conversations:'保留至用户删除；删除包括本会话偏好、任务状态、最近备份及相关任务回复缓存',results:'删除对话后仍保留动作、原需求、配方和检查；可从结果管理单独删除',jobs:'仅脱敏状态、用量及错误摘要；完整任务记录默认保留30天；关联动作的最小验收状态随动作保留',interrupted:'私有暂存目录默认保留7天',migration_backups:'本地迁移备份保留至用户手动删除'}};
module.exports={clean,sanitize,payload,policy,executablePayload,EXECUTABLE_POLICY};
