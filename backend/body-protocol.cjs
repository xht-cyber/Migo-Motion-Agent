'use strict';
// Shared field/type declarations for model output and the local validator.
const obj=(properties,required=[])=>({type:'object',additionalProperties:false,properties,required}),str=(maxLength=1000)=>({type:'string',maxLength}),enumeration=values=>({type:'string',enum:values});
const source=obj({kind:enumeration(['user_explicit','system_design']),quote:{...str(),minLength:1},start:{type:'integer',minimum:0},basis:str(),reason:str()},['kind']);
source.allOf=[{if:{properties:{kind:{const:'user_explicit'}}},then:{required:['quote','start']}}];
const requirement=obj({field:enumeration(['cycles','amplitude_m']),value:{type:'number'},source},['field','value','source']);
const task=obj({id:{...str(41),pattern:'^[a-z][a-z0-9_]{0,40}$'},kind:enumeration(['near_region','oscillate_region']),part:enumeration(['left_arm','right_arm']),hand:enumeration(['left_hand','right_hand']),region:enumeration(['left_head_side','right_head_side','left_waist_side','right_waist_side']),cycles:{type:'integer',minimum:1,maximum:6},amplitude_m:{type:'number',exclusiveMinimum:0,maximum:.006},source,requirements:{type:'array',items:requirement}},['id','kind','part','hand','region','source']);
const relation=obj({kind:enumeration(['parallel','hold_until']),from:{...str(41),description:'Reference tasks[].id, never a body-part name'},until:{...str(41),description:'Reference another tasks[].id'},until_phase:enumeration(['approach_end','body_end']),source},['kind','from','until','source']);
relation.allOf=[{if:{properties:{kind:{const:'hold_until'}}},then:{required:['until_phase']}},{if:{properties:{kind:{const:'parallel'}}},then:{not:{required:['until_phase']}}}];
const system_design=obj({head_adjustment:{type:'boolean'},cycles_source:str(),amplitude_source:str(),timing_source:str(),return_source:str(),selected_head_side:str()});
const performance=obj({goal:str(200),source,design:str()},['goal','source']);
const plan=obj({schema:enumeration(['body-task-plan-1','body-task-plan-2']),original_input:str(16000),tasks:{type:'array',minItems:1,maxItems:2,items:task},relations:{type:'array',maxItems:4,items:relation},fixed_parts:{type:'array',items:enumeration(Object.keys(require('./runtime-v04/compiler.cjs').parts)),uniqueItems:true},system_design,performance,unresolved:{type:'array',items:str()}},['schema','original_input','tasks']);
const declarations={plan,task,relation,source,requirement,system_design,performance};
function output(){const p=structuredClone(plan);p.properties.schema={type:'string',const:'body-task-plan-2'};p.required=['schema','original_input','tasks','relations','fixed_parts','system_design','unresolved'];return obj({plan:p},['plan']);}
function fail(path,s,v,reason,extra={}){throw Object.assign(Error('身体计划字段或类型不符合协议：'+path),{code:'BODY_PLAN_INVALID',details:{path,expected_type:s.type,received_type:v===null?'null':Array.isArray(v)?'array':typeof v,allowed_fields:Object.keys(s.properties||{}),...(s.enum?{allowed_values:s.enum}:{}),reason,...extra}});}
function shape(v,s=plan,path='plan'){
 if(s.oneOf){const matches=[],errors=[];for(const branch of s.oneOf){try{shape(v,branch,path);matches.push(branch);}catch(e){if(e.code!=='BODY_PLAN_INVALID')throw e;errors.push(e.details);}}if(matches.length!==1)fail(path,s,v,'oneOf: exactly one declared variant required',{variants:errors});return v;}
 const type=Array.isArray(v)?'array':v===null?'null':typeof v;
 if(s.type==='integer'?!Number.isInteger(v):s.type==='number'?!Number.isFinite(v):type!==s.type)fail(path,s,v,'type');
 if(s.enum&&!s.enum.includes(v)||s.const!==undefined&&v!==s.const)fail(path,s,v,'enum');
 if(type==='object'){const unknown=Object.keys(v).filter(k=>!Object.hasOwn(s.properties,k));if(unknown.length)fail(path,s,v,'unknown fields: '+unknown.join(','));for(const k of s.required||[])if(!Object.hasOwn(v,k))fail(path,s,v,'missing '+k);for(const condition of s.allOf||[])if(Object.entries(condition.if.properties).every(([k,test])=>v[k]===test.const)){for(const k of condition.then.required||[])if(!Object.hasOwn(v,k))fail(path,s,v,'missing conditional '+k);if(condition.then.not?.required.every(k=>Object.hasOwn(v,k)))fail(path,s,v,'forbidden conditional field');}for(const [k,x]of Object.entries(v))shape(x,s.properties[k],path+'.'+k);}
 if(type==='array'){if(s.minItems!==undefined&&v.length<s.minItems||s.maxItems!==undefined&&v.length>s.maxItems||s.uniqueItems&&new Set(v.map(x=>JSON.stringify(x))).size!==v.length)fail(path,s,v,'array bounds/uniqueness');v.forEach((x,i)=>shape(x,s.items,path+'.'+i));}
 if(type==='string'&&(s.maxLength!==undefined&&v.length>s.maxLength||s.minLength!==undefined&&v.length<s.minLength||s.pattern&&!new RegExp(s.pattern).test(v)))fail(path,s,v,'string bounds/pattern');
 if((type==='number')&&(s.minimum!==undefined&&v<s.minimum||s.exclusiveMinimum!==undefined&&v<=s.exclusiveMinimum||s.maximum!==undefined&&v>s.maximum))fail(path,s,v,'number bounds');return v;
}
// Bounded multi-error diagnostics over the SAME declaration. shape remains the final,
// fail-fast validator used by historical plans; diagnostics never modifies a candidate.
function diagnose(v,s=plan,path='plan',limit=48){
 const issues=[];const add=(at,rule,value,reason,extra={})=>{if(issues.length<limit)issues.push({path:at,expected_type:rule.type,received_type:value===null?'null':Array.isArray(value)?'array':typeof value,reason,...extra});};
 function walk(value,rule,at){if(issues.length>=limit)return;
  if(rule.oneOf){const matches=rule.oneOf.filter(branch=>{try{shape(value,branch,at);return true;}catch{return false;}});if(matches.length===1)return;
   const selected=value&&typeof value==='object'&&!Array.isArray(value)?rule.oneOf.filter(branch=>Object.entries(branch.properties||{}).some(([k,p])=>(p.enum||p.const!==undefined)&&Object.hasOwn(value,k)&&(p.const!==undefined?value[k]===p.const:p.enum.includes(value[k])))):[];
   if(matches.length===0&&selected.length===1){walk(value,selected[0],at);return;}add(at,rule,value,'oneOf: exactly one declared variant required');return;}
  const type=Array.isArray(value)?'array':value===null?'null':typeof value;
  if(rule.type==='integer'?!Number.isInteger(value):rule.type==='number'?!Number.isFinite(value):type!==rule.type){add(at,rule,value,'type');return;}
  if(rule.enum&&!rule.enum.includes(value)||rule.const!==undefined&&value!==rule.const)add(at,rule,value,'enum',{allowed_values:rule.enum||[rule.const]});
  if(type==='object'){for(const k of Object.keys(value))if(!Object.hasOwn(rule.properties,k))add(at+'.'+k,rule,value[k],'unknown field');for(const k of rule.required||[])if(!Object.hasOwn(value,k))add(at+'.'+k,rule.properties[k]||{},undefined,'missing required field');for(const c of rule.allOf||[])if(Object.entries(c.if.properties).every(([k,t])=>value[k]===t.const)){for(const k of c.then.required||[])if(!Object.hasOwn(value,k))add(at+'.'+k,rule.properties[k]||{},undefined,'missing conditional field');if(c.then.not?.required.every(k=>Object.hasOwn(value,k)))add(at,rule,value,'forbidden conditional field');}for(const [k,x]of Object.entries(value))if(rule.properties[k])walk(x,rule.properties[k],at+'.'+k);}
  if(type==='array'){if(rule.minItems!==undefined&&value.length<rule.minItems||rule.maxItems!==undefined&&value.length>rule.maxItems||rule.uniqueItems&&new Set(value.map(x=>JSON.stringify(x))).size!==value.length)add(at,rule,value,'array bounds/uniqueness');value.forEach((x,i)=>walk(x,rule.items,at+'.'+i));}
  if(type==='string'&&(rule.maxLength!==undefined&&value.length>rule.maxLength||rule.minLength!==undefined&&value.length<rule.minLength||rule.pattern&&!new RegExp(rule.pattern).test(value)))add(at,rule,value,'string bounds/pattern');
  if(type==='number'&&(rule.minimum!==undefined&&value<rule.minimum||rule.exclusiveMinimum!==undefined&&value<=rule.exclusiveMinimum||rule.maximum!==undefined&&value>rule.maximum))add(at,rule,value,'number bounds',{minimum:rule.minimum,maximum:rule.maximum});
 }
 walk(v,s,path);return issues;
}
module.exports={declarations,allowed:name=>Object.keys(declarations[name].properties),output,shape,diagnose};
